"""Repeatable 277K-row MySQL 8.0 EXPLAIN ANALYZE and async HTTP load benchmark."""

from __future__ import annotations

import asyncio
import json
import os
import socket
import statistics
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import httpx
import mysql.connector
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CSV_PATH = REPO_ROOT / "cutoffs_flat.csv"


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _percentile(sorted_values: list[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    if len(sorted_values) == 1:
        return sorted_values[0]
    rank = (pct / 100.0) * (len(sorted_values) - 1)
    low = int(rank)
    high = min(low + 1, len(sorted_values) - 1)
    weight = rank - low
    return sorted_values[low] * (1.0 - weight) + sorted_values[high] * weight


def _reset_and_migrate_bench_db(
    *,
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
) -> None:
    # Fail-closed guard: refuse to DROP DATABASE on non-loopback hosts or non-bench databases.
    loopback_hosts = {"localhost", "127.0.0.1", "::1"}
    if host not in loopback_hosts:
        raise RuntimeError(
            f"DROP DATABASE refused: host '{host}' is not a loopback host ({loopback_hosts})."
        )
    if database != "core_bench" and not database.endswith("_bench"):
        raise RuntimeError(
            f"DROP DATABASE refused: database '{database}' is not 'core_bench' "
            "and does not end with '_bench'."
        )

    conn = mysql.connector.connect(host=host, port=port, user=user, password=password)
    try:
        cur = conn.cursor()
        cur.execute(f"DROP DATABASE IF EXISTS `{database}`")
        cur.execute(
            f"CREATE DATABASE `{database}` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
        )
        conn.commit()
    finally:
        conn.close()

    alembic_ini = REPO_ROOT / "backend" / "alembic.ini"
    cfg = Config(str(alembic_ini))
    async_url = f"mysql+asyncmy://{user}:{password}@{host}:{port}/{database}"
    cfg.set_main_option("sqlalchemy.url", async_url)
    command.upgrade(cfg, "head")


def _load_full_csv_with_etl(
    *,
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
    csv_path: Path,
) -> dict[str, Any]:
    env = os.environ.copy()
    env.update(
        {
            "CORE_DB_HOST": host,
            "CORE_DB_PORT": str(port),
            "CORE_DB_USER": user,
            "CORE_DB_PASS": password,
            "CORE_DB_NAME": database,
            "CORE_DB_SSL_CA": "",
            "DB_SSL_CA": "",
            "CORE_DB_UNIX_SOCKET": "",
            "DB_UNIX_SOCKET": "",
        }
    )
    started = time.perf_counter()
    proc = subprocess.run(
        [sys.executable, "-m", "etl", "load", "--csv-path", str(csv_path), "--batch-size", "2000"],
        cwd=REPO_ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    elapsed_s = time.perf_counter() - started

    conn = mysql.connector.connect(
        host=host, port=port, user=user, password=password, database=database
    )
    try:
        cur = conn.cursor()
        cur.execute("ANALYZE TABLE colleges, branches, admission_cutoffs")
        cur.fetchall()
        counts: dict[str, int] = {}
        for table in ("colleges", "branches", "admission_cutoffs"):
            cur.execute(f"SELECT COUNT(*) FROM {table}")
            row = cur.fetchone()
            counts[table] = int(row[0]) if row else 0
        cur.execute(
            "SELECT branch_code, COUNT(*) AS cnt FROM admission_cutoffs "
            "WHERE admission_stage = 'I' AND category = 'GOPENS' "
            "GROUP BY branch_code ORDER BY cnt DESC LIMIT 1"
        )
        top_branch_row = cur.fetchone()
        top_branch_code = str(top_branch_row[0]) if top_branch_row else "0600729310"
    finally:
        conn.close()

    total_rows = counts["admission_cutoffs"]
    return {
        "etl_seconds": round(elapsed_s, 3),
        "etl_rows_per_sec": round(total_rows / elapsed_s, 1) if elapsed_s > 0 else 0.0,
        "table_counts": counts,
        "sample_trend_branch_code": top_branch_code,
        "etl_stdout_tail": proc.stdout.strip().splitlines()[-3:] if proc.stdout else [],
    }


def _time_query_warm(
    conn: mysql.connector.MySQLConnection,
    sql: str,
    params: tuple[Any, ...] = (),
    runs: int = 5,
) -> dict[str, Any]:
    # 1 warmup run + N timed runs
    cur = conn.cursor()
    cur.execute(sql, params)
    rows = cur.fetchall()

    timings_ms: list[float] = []
    for _ in range(runs):
        t0 = time.perf_counter()
        cur.execute(sql, params)
        rows = cur.fetchall()
        timings_ms.append((time.perf_counter() - t0) * 1000.0)

    cur.execute(f"EXPLAIN ANALYZE {sql}", params)
    explain_lines = [str(r[0]) for r in cur.fetchall()]
    cur.close()
    return {
        "median_ms": round(statistics.median(timings_ms), 2),
        "min_ms": round(min(timings_ms), 2),
        "max_ms": round(max(timings_ms), 2),
        "rows_returned": len(rows),
        "explain_analyze": "\n".join(explain_lines),
    }


def _run_explain_benchmarks(
    *,
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
    trend_branch_code: str,
) -> dict[str, Any]:
    conn = mysql.connector.connect(
        host=host, port=port, user=user, password=password, database=database
    )
    try:
        q1_indexed = """
            SELECT c.college_name, c.college_code, b.branch_name, ac.branch_code,
                   c.division, c.status,
                   MIN(ac.percentile) AS min_cutoff, MAX(ac.percentile) AS max_cutoff,
                   MIN(ac.merit_rank) AS best_merit_rank, MAX(ac.merit_rank) AS closing_merit_rank,
                   COUNT(*) OVER() AS total_count
            FROM admission_cutoffs ac
            JOIN branches b ON ac.branch_code = b.branch_code
            JOIN colleges c ON b.college_code = c.college_code
            WHERE ac.admission_year IN (2025, 2024)
              AND ac.admission_stage = 'I'
              AND ac.category = 'GOPENS'
              AND c.division = 'Pune Division'
            GROUP BY c.college_name, c.college_code, b.branch_name,
                     ac.branch_code, c.division, c.status
            HAVING MIN(ac.percentile) <= 95.0000000
            ORDER BY MAX(ac.percentile) DESC, ac.branch_code ASC
            LIMIT 20 OFFSET 0
        """
        q1_unindexed = (
            q1_indexed.replace(
                "FROM admission_cutoffs ac",
                "FROM admission_cutoffs ac IGNORE INDEX ("
                "ix_admission_cutoffs_recommender, "
                "ix_admission_cutoffs_stage_year_branch, "
                "ix_admission_cutoffs_trends, "
                "uq_admission_cutoffs_composite)",
            )
            .replace(
                "JOIN branches b",
                "JOIN branches b IGNORE INDEX "
                "(ix_branches_college_code, ix_branches_branch_name_college_code)",
            )
            .replace(
                "JOIN colleges c",
                "JOIN colleges c IGNORE INDEX (ix_colleges_division)",
            )
        )

        q2_indexed = """
            SELECT c.college_name, c.college_code, b.branch_name, ac.branch_code,
                   c.division, c.status,
                   MIN(ac.percentile) AS min_cutoff, MAX(ac.percentile) AS max_cutoff,
                   MIN(ac.merit_rank) AS best_merit_rank, MAX(ac.merit_rank) AS closing_merit_rank,
                   COUNT(*) OVER() AS total_count
            FROM admission_cutoffs ac
            JOIN branches b ON ac.branch_code = b.branch_code
            JOIN colleges c ON b.college_code = c.college_code
            WHERE ac.admission_year IN (2025, 2024)
              AND ac.admission_stage = 'I'
            GROUP BY c.college_name, c.college_code, b.branch_name,
                     ac.branch_code, c.division, c.status
            HAVING MIN(ac.percentile) <= 95.0000000
            ORDER BY MAX(ac.percentile) DESC, ac.branch_code ASC
            LIMIT 20 OFFSET 0
        """
        q2_unindexed = q2_indexed.replace(
            "FROM admission_cutoffs ac",
            "FROM admission_cutoffs ac IGNORE INDEX ("
            "ix_admission_cutoffs_stage_year_branch, "
            "ix_admission_cutoffs_recommender, "
            "uq_admission_cutoffs_composite)",
        )

        q3_indexed = """
            SELECT admission_year, cap_round, level, percentile
            FROM admission_cutoffs
            WHERE branch_code = %s
              AND admission_stage = 'I'
              AND category = 'GOPENS'
            ORDER BY admission_year ASC, cap_round ASC, level ASC
        """
        q3_unindexed = q3_indexed.replace(
            "FROM admission_cutoffs",
            "FROM admission_cutoffs IGNORE INDEX ("
            "ix_admission_cutoffs_trends, "
            "ix_admission_cutoffs_recommender, "
            "ix_admission_cutoffs_stage_year_branch, "
            "uq_admission_cutoffs_composite)",
        )

        # Q4: Single-query COUNT(*) OVER() vs 2-query pagination
        q4_page_only = """
            SELECT c.college_name, b.branch_name, ac.branch_code,
                   MIN(ac.percentile) AS min_cutoff, MAX(ac.percentile) AS max_cutoff
            FROM admission_cutoffs ac
            JOIN branches b ON ac.branch_code = b.branch_code
            JOIN colleges c ON b.college_code = c.college_code
            WHERE ac.admission_year IN (2025, 2024)
              AND ac.admission_stage = 'I'
              AND ac.category = 'GOPENS'
              AND c.division = 'Pune Division'
            GROUP BY c.college_name, b.branch_name, ac.branch_code
            HAVING MIN(ac.percentile) <= 95.0000000
            ORDER BY MAX(ac.percentile) DESC, ac.branch_code ASC
            LIMIT 20 OFFSET 0
        """
        q4_count_only = """
            SELECT COUNT(*) FROM (
                SELECT ac.branch_code
                FROM admission_cutoffs ac
                JOIN branches b ON ac.branch_code = b.branch_code
                JOIN colleges c ON b.college_code = c.college_code
                WHERE ac.admission_year IN (2025, 2024)
                  AND ac.admission_stage = 'I'
                  AND ac.category = 'GOPENS'
                  AND c.division = 'Pune Division'
                GROUP BY ac.branch_code
                HAVING MIN(ac.percentile) <= 95.0000000
            ) sub
        """

        cur = conn.cursor()
        # Warmup and time 2-query approach
        two_query_timings: list[float] = []
        for _ in range(6):
            t0 = time.perf_counter()
            cur.execute(q4_page_only)
            cur.fetchall()
            cur.execute(q4_count_only)
            cur.fetchall()
            two_query_timings.append((time.perf_counter() - t0) * 1000.0)
        cur.close()
        two_query_warm = two_query_timings[1:]

        return {
            "q1_recommender_cat_div_indexed": _time_query_warm(conn, q1_indexed),
            "q1_recommender_cat_div_unindexed": _time_query_warm(conn, q1_unindexed),
            "q2_recommender_wildcard_indexed": _time_query_warm(conn, q2_indexed),
            "q2_recommender_wildcard_unindexed": _time_query_warm(conn, q2_unindexed),
            "q3_trends_indexed": _time_query_warm(conn, q3_indexed, (trend_branch_code,)),
            "q3_trends_unindexed": _time_query_warm(conn, q3_unindexed, (trend_branch_code,)),
            "q4_two_query_pagination_median_ms": round(statistics.median(two_query_warm), 2),
        }
    finally:
        conn.close()


async def _load_test_endpoint(
    client: httpx.AsyncClient,
    url: str,
    *,
    total_requests: int = 250,
    concurrency: int = 25,
) -> dict[str, Any]:
    semaphore = asyncio.Semaphore(concurrency)
    latencies_ms: list[float] = []
    errors = 0

    async def hit() -> None:
        nonlocal errors
        async with semaphore:
            t0 = time.perf_counter()
            try:
                resp = await client.get(url)
                if resp.status_code != 200:
                    errors += 1
            except Exception:
                errors += 1
            finally:
                latencies_ms.append((time.perf_counter() - t0) * 1000.0)

    wall_start = time.perf_counter()
    await asyncio.gather(*(hit() for _ in range(total_requests)))
    wall_s = time.perf_counter() - wall_start

    latencies_ms.sort()
    return {
        "requests": total_requests,
        "concurrency": concurrency,
        "errors": errors,
        "error_rate_pct": round((errors / total_requests) * 100.0, 2),
        "throughput_rps": round(total_requests / wall_s, 1) if wall_s > 0 else 0.0,
        "p50_ms": round(_percentile(latencies_ms, 50.0), 2),
        "p95_ms": round(_percentile(latencies_ms, 95.0), 2),
        "p99_ms": round(_percentile(latencies_ms, 99.0), 2),
    }


async def _run_http_load_benchmarks(
    *,
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
    trend_branch_code: str,
) -> dict[str, Any]:
    api_port = _find_free_port()
    base_url = f"http://127.0.0.1:{api_port}"
    env = os.environ.copy()
    env.update(
        {
            "CORE_ENVIRONMENT": "development",
            "CORE_LOG_LEVEL": "WARNING",
            "CORE_DB_HOST": host,
            "CORE_DB_PORT": str(port),
            "CORE_DB_USER": user,
            "CORE_DB_PASS": password,
            "CORE_DB_NAME": database,
            "CORE_DB_SSL_CA": "",
            "CORE_DB_UNIX_SOCKET": "",
            "CORE_DB_POOL_SIZE": "2",
            "CORE_DB_MAX_OVERFLOW": "3",
            "CORE_SECRET_KEY": "benchmark-secret-key-at-least-32-chars",
            "CORE_PUBLIC_RATE_LIMIT_MAX_REQUESTS": "100000",
            "CORE_PUBLIC_RATE_LIMIT_WINDOW_SECONDS": "60",
        }
    )

    server = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "backend.main:create_app",
            "--factory",
            "--host",
            "127.0.0.1",
            "--port",
            str(api_port),
            "--workers",
            "1",
            "--no-access-log",
        ],
        cwd=REPO_ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    try:
        async with httpx.AsyncClient(base_url=base_url, timeout=15.0) as client:
            for _ in range(40):
                try:
                    ready = await client.get("/health/ready")
                    if ready.status_code == 200:
                        break
                except Exception:
                    await asyncio.sleep(0.25)
            else:
                raise RuntimeError("Uvicorn benchmark server failed to become ready.")

            # Warm caches before concurrent measurements
            for path in (
                "/catalog/filters",
                "/recommender/?percentile=95.5000000&category=GOPENS&branch=All&division=Pune%20Division&page=1&page_size=20",
                "/recommender/?percentile=95.5000000&category=GOPENS&branch=All&division=All&search=Pune&institute_type=Autonomous&page=1&page_size=20",
                f"/trends/?branch_code={trend_branch_code}&category=GOPENS",
            ):
                warm_resp = await client.get(path)
                warm_resp.raise_for_status()

            return {
                "catalog_filters_warm": await _load_test_endpoint(client, "/catalog/filters"),
                "recommender_cat_div": await _load_test_endpoint(
                    client,
                    "/recommender/?percentile=95.5000000&category=GOPENS&branch=All&division=Pune%20Division&page=1&page_size=20",
                ),
                "recommender_search_type": await _load_test_endpoint(
                    client,
                    "/recommender/?percentile=95.5000000&category=GOPENS&branch=All&division=All&search=Pune&institute_type=Autonomous&page=1&page_size=20",
                ),
                "trends_branch": await _load_test_endpoint(
                    client,
                    f"/trends/?branch_code={trend_branch_code}&category=GOPENS",
                ),
            }
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()


def main() -> None:
    host = os.getenv("BENCH_DB_HOST", "127.0.0.1")
    port = int(os.getenv("BENCH_DB_PORT", "13306"))
    user = os.getenv("BENCH_DB_USER", "root")
    password = os.getenv("BENCH_DB_PASS", "testpass")
    database = os.getenv("BENCH_DB_NAME", "core_bench")
    csv_path = Path(os.getenv("BENCH_CSV_PATH", str(DEFAULT_CSV_PATH)))

    if not csv_path.exists():
        raise FileNotFoundError(f"Benchmark CSV not found: {csv_path}")

    _reset_and_migrate_bench_db(
        host=host, port=port, user=user, password=password, database=database
    )
    etl_info = _load_full_csv_with_etl(
        host=host,
        port=port,
        user=user,
        password=password,
        database=database,
        csv_path=csv_path,
    )

    sync_engine = create_engine(
        f"mysql+mysqlconnector://{user}:{password}@{host}:{port}/{database}"
    )
    try:
        with sync_engine.connect() as conn:
            mysql_version = str(conn.execute(text("SELECT VERSION()")).scalar_one())
    finally:
        sync_engine.dispose()

    explain_results = _run_explain_benchmarks(
        host=host,
        port=port,
        user=user,
        password=password,
        database=database,
        trend_branch_code=etl_info["sample_trend_branch_code"],
    )
    http_results = asyncio.run(
        _run_http_load_benchmarks(
            host=host,
            port=port,
            user=user,
            password=password,
            database=database,
            trend_branch_code=etl_info["sample_trend_branch_code"],
        )
    )

    report = {
        "mysql_version": mysql_version,
        "etl": etl_info,
        "explain_analyze": explain_results,
        "http_load_25c_250r": http_results,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
