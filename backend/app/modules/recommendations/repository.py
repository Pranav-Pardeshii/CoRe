import asyncio
import time
from decimal import Decimal
from weakref import WeakKeyDictionary

from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Select

from backend.app.modules.catalog.institute_types import build_institute_type_filter_clause
from backend.app.modules.catalog.models import Branch, BranchCutoffSummary, College
from backend.app.modules.recommendations.schemas import (
    EligibleCollegeOut,
    RecommenderSortBy,
)

_YEARS_CACHE_TTL_SECONDS = 600.0
_years_cache: dict[int, tuple[float, list[int]]] = {}
_years_locks: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Lock] = WeakKeyDictionary()
_RECOMMENDER_MAX_EXECUTION_TIME_HINT = "/*+ MAX_EXECUTION_TIME(3000) */"


def _get_years_lock() -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    lock = _years_locks.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        _years_locks[loop] = lock
    return lock


def clear_recommendations_cache() -> None:
    """Clear the cached latest admission years (primarily for test isolation)."""
    _years_cache.clear()
    _years_locks.clear()


def _escape_like_pattern(term: str) -> str:
    """Escape SQL LIKE wildcards so literal %, _, and \\ search safely."""
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _parse_levels_csv(raw_levels: object) -> list[str]:
    """Parse GROUP_CONCAT seat levels into a sorted, deduplicated list."""
    if raw_levels is None:
        return []
    decoded = (
        raw_levels.decode("utf-8")
        if isinstance(raw_levels, (bytes, bytearray))
        else str(raw_levels)
    )
    return sorted({part.strip() for part in decoded.split(",") if part.strip()})


class RecommendationsRepository:
    """SQLAlchemy queries for MHT-CET college eligibility recommendations."""

    async def get_latest_years(self, session: AsyncSession, limit: int = 2) -> list[int]:
        """Return the latest distinct admission years with an in-process 600s TTL cache."""
        now = time.monotonic()
        cached = _years_cache.get(limit)
        if cached is not None and (now - cached[0]) < _YEARS_CACHE_TTL_SECONDS:
            return list(cached[1])

        async with _get_years_lock():
            now = time.monotonic()
            cached = _years_cache.get(limit)
            if cached is not None and (now - cached[0]) < _YEARS_CACHE_TTL_SECONDS:
                return list(cached[1])

            stmt = (
                select(BranchCutoffSummary.admission_year)
                .distinct()
                .order_by(BranchCutoffSummary.admission_year.desc())
                .limit(limit)
            )
            result = await session.execute(stmt)
            years = [int(row[0]) for row in result.all()]
            if years:
                _years_cache[limit] = (time.monotonic(), years)
            return list(years)

    @staticmethod
    def _build_filtered_grouped_query(
        *,
        years: list[int],
        percentile: Decimal,
        category: str | None,
        branch: str | None,
        division: str | None,
        categories: list[str] | None = None,
        branches: list[str] | None = None,
        level: str | None = None,
        search: str | None = None,
        institute_type: str | None = None,
    ) -> Select[str, str, str, str, str | None, str | None, Decimal, Decimal, int, int, str]:
        levels_expr = func.group_concat(
            text("DISTINCT branch_cutoff_summary.level ORDER BY branch_cutoff_summary.level")
        ).label("levels_csv")

        stmt = (
            select(
                College.college_name,
                College.college_code,
                Branch.branch_name,
                BranchCutoffSummary.branch_code,
                College.division,
                College.status,
                func.min(BranchCutoffSummary.min_cutoff).label("min_cutoff"),
                func.max(BranchCutoffSummary.max_cutoff).label("max_cutoff"),
                func.min(BranchCutoffSummary.best_merit_rank).label("best_merit_rank"),
                func.max(BranchCutoffSummary.closing_merit_rank).label("closing_merit_rank"),
                levels_expr,
            )
            .join(Branch, BranchCutoffSummary.branch_code == Branch.branch_code)
            .join(College, Branch.college_code == College.college_code)
            .where(
                BranchCutoffSummary.admission_year.in_(years),
                BranchCutoffSummary.admission_stage == "I",
            )
        )
        if branches and "All" not in branches:
            stmt = stmt.where(Branch.branch_name.in_(branches))
        elif branch is not None and not branches:
            stmt = stmt.where(Branch.branch_name == branch)
        if categories and "All" not in categories:
            stmt = stmt.where(BranchCutoffSummary.category.in_(categories))
        elif category is not None and not categories:
            stmt = stmt.where(BranchCutoffSummary.category == category)
        if level is not None:
            stmt = stmt.where(BranchCutoffSummary.level == level)
        if division is not None:
            stmt = stmt.where(College.division == division)
        if institute_type is not None:
            stmt = stmt.where(build_institute_type_filter_clause(College.status, institute_type))
        if search is not None:
            pattern = _escape_like_pattern(search)
            stmt = stmt.where(
                or_(
                    College.college_name.ilike(pattern, escape="\\"),
                    College.college_code.ilike(pattern, escape="\\"),
                    BranchCutoffSummary.branch_code.ilike(pattern, escape="\\"),
                )
            )

        return stmt.group_by(
            College.college_name,
            College.college_code,
            Branch.branch_name,
            BranchCutoffSummary.branch_code,
            College.division,
            College.status,
        ).having(func.min(BranchCutoffSummary.min_cutoff) <= percentile)

    async def find_eligible_colleges(
        self,
        session: AsyncSession,
        *,
        percentile: Decimal,
        category: str | None,
        branch: str | None,
        division: str | None,
        categories: list[str] | None = None,
        branches: list[str] | None = None,
        level: str | None = None,
        search: str | None = None,
        institute_type: str | None = None,
        sort_by: RecommenderSortBy = "max_cutoff_desc",
        limit: int,
        offset: int,
        years: list[int] | None = None,
    ) -> tuple[list[EligibleCollegeOut], int]:
        target_years = years if years is not None else await self.get_latest_years(session, limit=2)
        if not target_years:
            return [], 0

        base_stmt = self._build_filtered_grouped_query(
            years=target_years,
            percentile=percentile,
            category=category,
            branch=branch,
            division=division,
            categories=categories,
            branches=branches,
            level=level,
            search=search,
            institute_type=institute_type,
        )

        if sort_by == "min_cutoff_desc":
            order_clauses = (
                func.min(BranchCutoffSummary.min_cutoff).desc(),
                BranchCutoffSummary.branch_code.asc(),
            )
        elif sort_by == "closest_match":
            order_clauses = (
                func.abs(func.max(BranchCutoffSummary.max_cutoff) - percentile).asc(),
                func.max(BranchCutoffSummary.max_cutoff).desc(),
                BranchCutoffSummary.branch_code.asc(),
            )
        else:
            order_clauses = (
                func.max(BranchCutoffSummary.max_cutoff).desc(),
                BranchCutoffSummary.branch_code.asc(),
            )

        windowed_stmt = (
            base_stmt.add_columns(func.count().over().label("total_count"))
            .prefix_with(_RECOMMENDER_MAX_EXECUTION_TIME_HINT, dialect="mysql")
            .order_by(*order_clauses)
            .limit(limit)
            .offset(offset)
        )
        query_result = await session.execute(windowed_stmt)
        rows = query_result.all()

        if not rows:
            if offset == 0:
                return [], 0
            count_stmt = (
                select(func.count())
                .prefix_with(_RECOMMENDER_MAX_EXECUTION_TIME_HINT, dialect="mysql")
                .select_from(base_stmt.subquery())
            )
            total_count = int((await session.execute(count_stmt)).scalar_one())
            return [], total_count

        total_count = int(rows[0][11])
        college_records = [
            EligibleCollegeOut(
                college=row[0],
                college_code=row[1],
                branch=row[2],
                branch_code=row[3],
                division=row[4],
                status=row[5],
                min_cutoff=float(row[6]),
                max_cutoff=float(row[7]),
                best_merit_rank=int(row[8]) if row[8] is not None else None,
                closing_merit_rank=int(row[9]) if row[9] is not None else None,
                levels=_parse_levels_csv(row[10]),
            )
            for row in rows
        ]
        return college_records, total_count
