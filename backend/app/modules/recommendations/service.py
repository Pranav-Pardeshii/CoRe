from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import Settings
from backend.app.core.exceptions import AppError
from backend.app.modules.recommendations.repository import RecommendationsRepository
from backend.app.modules.recommendations.schemas import (
    RecommenderQuery,
    RecommenderResponse,
)

_MYSQL_QUERY_TIMEOUT_ERRNO = 3024


def _is_query_timeout_error(exc: OperationalError) -> bool:
    orig = getattr(exc, "orig", None)
    args = getattr(orig, "args", None)
    return bool(args and args[0] == _MYSQL_QUERY_TIMEOUT_ERRNO)


class RecommendationsService:
    """Business logic for filtering and paginating college recommendations."""

    def __init__(self, repository: RecommendationsRepository | None = None) -> None:
        self._repository = repository or RecommendationsRepository()

    async def get_recommendations(
        self,
        session: AsyncSession,
        filters: RecommenderQuery,
        *,
        settings: Settings | None = None,
    ) -> RecommenderResponse:
        division = None if filters.division == "All" else filters.division
        if filters.categories:
            categories = None if "All" in filters.categories else filters.categories
            category = None
        else:
            categories = None
            category = None if filters.category == "All" else filters.category

        if filters.branches:
            branches = None if "All" in filters.branches else filters.branches
            branch = None
        else:
            branches = None
            branch = None if filters.branch == "All" else filters.branch

        level = None if filters.level == "All" else filters.level
        institute_type = None if filters.institute_type == "All" else filters.institute_type
        limit = filters.page_size
        offset = (filters.page - 1) * limit
        years = settings.RECOMMENDER_YEARS if settings is not None else None

        try:
            college_records, total_count = await self._repository.find_eligible_colleges(
                session,
                percentile=filters.percentile,
                category=category,
                branch=branch,
                division=division,
                categories=categories,
                branches=branches,
                level=level,
                search=filters.search,
                institute_type=institute_type,
                sort_by=filters.sort_by,
                limit=limit,
                offset=offset,
                years=years,
            )
        except OperationalError as exc:
            if _is_query_timeout_error(exc):
                raise AppError(
                    "Search took too long. Narrow your category, branch, "
                    "or division and try again.",
                    status_code=503,
                ) from exc
            raise
        return RecommenderResponse(eligible_colleges=college_records, count=total_count)
