"""Chunked idempotent MySQL loader for CoRe ETL."""

from __future__ import annotations

import logging
from collections.abc import Iterator, Sequence
from decimal import Decimal
from pathlib import Path
from typing import Any

import mysql.connector

from etl.config import DatabaseConfig, load_db_config
from etl.transform import read_csv_strings
from etl.validate import ValidationError, format_validation_summary, validate_rows

logger = logging.getLogger(__name__)

REQUIRED_TABLES: frozenset[str] = frozenset(
    {
        "alembic_version",
        "colleges",
        "branches",
        "admission_cutoffs",
        "branch_cutoff_summary",
    }
)
DEFAULT_BATCH_SIZE = 2000

REBUILD_SUMMARY_DELETE_SQL = "DELETE FROM branch_cutoff_summary"

REBUILD_SUMMARY_INSERT_SQL = """
INSERT INTO branch_cutoff_summary (
    admission_stage,
    admission_year,
    category,
    level,
    branch_code,
    min_cutoff,
    max_cutoff,
    best_merit_rank,
    closing_merit_rank,
    round_count
)
SELECT
    admission_stage,
    admission_year,
    category,
    level,
    branch_code,
    MIN(percentile),
    MAX(percentile),
    MIN(merit_rank),
    MAX(merit_rank),
    COUNT(DISTINCT cap_round)
FROM admission_cutoffs
GROUP BY admission_stage, admission_year, category, level, branch_code
"""

UPSERT_COLLEGES_SQL = """
INSERT INTO colleges (college_code, college_name, status, division)
VALUES (%s, %s, %s, %s)
ON DUPLICATE KEY UPDATE
    college_name = VALUES(college_name),
    status = VALUES(status),
    division = VALUES(division)
"""

UPSERT_BRANCHES_SQL = """
INSERT INTO branches (branch_code, branch_name, college_code)
VALUES (%s, %s, %s)
ON DUPLICATE KEY UPDATE
    branch_name = VALUES(branch_name),
    college_code = VALUES(college_code)
"""

UPSERT_CUTOFFS_SQL = """
INSERT INTO admission_cutoffs (
    branch_code,
    admission_year,
    cap_round,
    level,
    admission_stage,
    category,
    merit_rank,
    percentile
)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
ON DUPLICATE KEY UPDATE
    merit_rank = VALUES(merit_rank),
    percentile = VALUES(percentile)
"""


def chunked[T](items: Sequence[T], size: int) -> Iterator[Sequence[T]]:
    """Yield successive chunks of length *size* from *items*."""
    if size <= 0:
        raise ValueError(f"batch_size must be positive, got {size}")
    for start in range(0, len(items), size):
        yield items[start : start + size]


def _status_tie_break_key(status: str) -> tuple[int, str]:
    """Prefer statuses mentioning 'Autonomous', then break ties lexicographically."""
    return (0 if "autonomous" in status.lower() else 1, status)


def prepare_records(
    rows: list[dict[str, str]],
) -> tuple[
    list[tuple[str, str, str, str]],
    list[tuple[str, str, str]],
    list[tuple[str, int, int, str, str, str, int, Decimal]],
]:
    """Build deduplicated college/branch tuples (from latest year/round) and cutoff tuples."""
    colleges: dict[str, tuple[tuple[int, int], tuple[str, str, str, str]]] = {}
    branches: dict[str, tuple[tuple[int, int], tuple[str, str, str]]] = {}
    cutoffs: list[tuple[str, int, int, str, str, str, int, Decimal]] = []
    warned_conflicts: set[tuple[str, tuple[int, int], tuple[str, str]]] = set()

    for row in rows:
        college_code = row["college_code"].strip()
        branch_code = row["branch_code"].strip()
        year_val = int((row.get("admission_year") or row["year"]).strip())
        round_val = int((row.get("cap_round") or row["round"]).strip())
        freshness_key = (year_val, round_val)
        new_status = row["status"].strip()
        new_college_record = (
            college_code,
            row["college_name"].strip(),
            new_status,
            row["division"].strip(),
        )

        existing_college = colleges.get(college_code)
        if existing_college is None or freshness_key > existing_college[0]:
            colleges[college_code] = (freshness_key, new_college_record)
        elif freshness_key == existing_college[0]:
            existing_status = existing_college[1][2]
            if new_status != existing_status:
                conflict_pair = (
                    min(existing_status, new_status),
                    max(existing_status, new_status),
                )
                conflict_key = (college_code, freshness_key, conflict_pair)
                if conflict_key not in warned_conflicts:
                    warned_conflicts.add(conflict_key)
                    winner = (
                        new_status
                        if _status_tie_break_key(new_status)
                        < _status_tie_break_key(existing_status)
                        else existing_status
                    )
                    logger.warning(
                        "Conflicting status for college %s at %d R%d: %r vs %r; choosing %r",
                        college_code,
                        year_val,
                        round_val,
                        existing_status,
                        new_status,
                        winner,
                    )
                if _status_tie_break_key(new_status) < _status_tie_break_key(existing_status):
                    colleges[college_code] = (freshness_key, new_college_record)

        existing_branch = branches.get(branch_code)
        if existing_branch is None or freshness_key > existing_branch[0]:
            branches[branch_code] = (
                freshness_key,
                (
                    branch_code,
                    row["branch_name"].strip(),
                    college_code,
                ),
            )

        stage_val = (row.get("admission_stage") or row["stage"]).strip()
        rank_val = int((row.get("merit_rank") or row["rank"]).strip())

        cutoffs.append(
            (
                branch_code,
                year_val,
                round_val,
                row["level"].strip(),
                stage_val,
                row["category"].strip(),
                rank_val,
                Decimal(row["percentile"].strip()),
            )
        )

    return (
        [record for _key, record in colleges.values()],
        [record for _key, record in branches.values()],
        cutoffs,
    )


def verify_alembic_tables(cursor: Any) -> None:
    """Ensure Alembic-managed tables exist before loading."""
    cursor.execute("SHOW TABLES")
    existing_tables = {row[0] for row in cursor.fetchall()}
    missing_tables = sorted(REQUIRED_TABLES - existing_tables)
    if missing_tables:
        raise RuntimeError(
            f"Database schema is not initialized for Alembic (missing: {missing_tables}). "
            "Run 'uv run alembic -c backend/alembic.ini upgrade head' before running ETL."
        )


def _execute_chunked_upsert(
    cursor: Any,
    connection: Any,
    sql: str,
    records: Sequence[tuple[Any, ...]],
    batch_size: int,
    label: str,
) -> None:
    total = len(records)
    for batch_num, batch in enumerate(chunked(records, batch_size), start=1):
        cursor.executemany(sql, list(batch))
        connection.commit()
        logger.info("Upserted %s batch %d (%d rows)", label, batch_num, len(batch))
    logger.info("Completed %s upsert: %d total records processed", label, total)


def rebuild_branch_cutoff_summary(cursor: Any, connection: Any) -> None:
    """Atomically rebuild branch_cutoff_summary from admission_cutoffs in one transaction."""
    cursor.execute(REBUILD_SUMMARY_DELETE_SQL)
    cursor.execute(REBUILD_SUMMARY_INSERT_SQL)
    connection.commit()
    logger.info("Rebuilt branch_cutoff_summary from admission_cutoffs")


def _analyze_tables(cursor: Any) -> None:
    """Refresh optimizer statistics after a successful load; warn if lacking privilege."""
    try:
        cursor.execute("ANALYZE TABLE colleges, branches, admission_cutoffs, branch_cutoff_summary")
        cursor.fetchall()
        logger.info(
            "Completed ANALYZE TABLE on colleges, branches, admission_cutoffs, "
            "branch_cutoff_summary"
        )
    except mysql.connector.Error as exc:
        logger.warning(
            "Skipping ANALYZE TABLE due to database error (possibly missing privilege): %s",
            exc,
        )


def _log_table_counts(cursor: Any) -> dict[str, int]:
    counts: dict[str, int] = {}
    for table_name in (
        "colleges",
        "branches",
        "admission_cutoffs",
        "branch_cutoff_summary",
    ):
        cursor.execute(f"SELECT COUNT(*) FROM {table_name}")
        row = cursor.fetchone()
        count = int(row[0]) if row else 0
        counts[table_name] = count
        logger.info("Post-load count %-22s: %d", table_name, count)
    return counts


def load_csv_to_db(
    csv_path: Path,
    *,
    db_config: DatabaseConfig | None = None,
    batch_size: int = DEFAULT_BATCH_SIZE,
    dry_run: bool = False,
    skip_validation: bool = False,
) -> dict[str, int]:
    """Validate *csv_path* and load colleges, branches, and admission_cutoffs in chunks."""
    if batch_size <= 0:
        raise ValueError(f"batch_size must be positive, got {batch_size}")
    if not csv_path.exists():
        raise FileNotFoundError(f"CSV file not found: {csv_path}")

    rows = read_csv_strings(csv_path)
    if not skip_validation:
        report = validate_rows(rows)
        logger.info("\n%s", format_validation_summary(report))
        if not report.is_valid:
            raise ValidationError(report)

    colleges, branches, cutoffs = prepare_records(rows)
    logger.info(
        "Prepared %d colleges, %d branches, %d admission_cutoffs (batch_size=%d)",
        len(colleges),
        len(branches),
        len(cutoffs),
        batch_size,
    )

    if dry_run:
        logger.info("Dry-run enabled: skipping MySQL connection and writes.")
        return {
            "colleges": len(colleges),
            "branches": len(branches),
            "admission_cutoffs": len(cutoffs),
        }

    cfg = db_config or load_db_config()
    connection = mysql.connector.connect(**cfg.to_connector_kwargs())
    cursor = connection.cursor()
    try:
        verify_alembic_tables(cursor)
        _execute_chunked_upsert(
            cursor, connection, UPSERT_COLLEGES_SQL, colleges, batch_size, "colleges"
        )
        _execute_chunked_upsert(
            cursor, connection, UPSERT_BRANCHES_SQL, branches, batch_size, "branches"
        )
        _execute_chunked_upsert(
            cursor, connection, UPSERT_CUTOFFS_SQL, cutoffs, batch_size, "admission_cutoffs"
        )
        rebuild_branch_cutoff_summary(cursor, connection)
        _analyze_tables(cursor)
        return _log_table_counts(cursor)
    except Exception:
        connection.rollback()
        raise
    finally:
        cursor.close()
        connection.close()
