import asyncio
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import pytest
from backend.app.core.config import Settings
from backend.app.core.exceptions import AppError
from backend.app.infrastructure.database.session import get_db_session
from backend.app.main import create_app
from backend.app.modules.catalog.repository import CatalogRepository, clear_catalog_cache
from backend.app.modules.recommendations.repository import (
    RecommendationsRepository,
    _escape_like_pattern,
    clear_recommendations_cache,
)
from backend.app.modules.recommendations.schemas import RecommenderQuery
from backend.app.modules.recommendations.service import RecommendationsService
from backend.app.modules.trends.schemas import TrendsQuery
from backend.app.modules.trends.service import TrendsService
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.dialects import mysql
from sqlalchemy.exc import OperationalError


def test_recommender_query_accepts_decimal_and_validates_bounds() -> None:
    q = RecommenderQuery(
        percentile=Decimal("99.1234567"),
        category="All",
        branch="All",
        division="All",
        search="  COEP  ",
        institute_type="Autonomous",
        sort_by="closest_match",
    )
    assert q.percentile == Decimal("99.1234567")
    assert q.search == "COEP"
    assert q.institute_type == "Autonomous"
    assert q.sort_by == "closest_match"
    assert q.page == 1
    assert q.page_size == 10

    blank_search = RecommenderQuery(
        percentile=Decimal("0"),
        category="All",
        branch="All",
        division="All",
        search="   ",
    )
    assert blank_search.search is None

    for bad_percentile in ("-0.1", "100.1", "NaN", "Infinity", "-Infinity"):
        with pytest.raises(ValidationError):
            RecommenderQuery(
                percentile=Decimal(bad_percentile),
                category="All",
                branch="All",
                division="All",
            )

    with pytest.raises(ValidationError):
        RecommenderQuery.model_validate_json(
            '{"percentile":"50","category":"All","branch":"All","division":"All","page_size":4}'
        )

    with pytest.raises(ValidationError):
        RecommenderQuery(
            percentile=Decimal("50"),
            category="All",
            branch="All",
            division="All",
            institute_type="InvalidBucket",
        )

    with pytest.raises(ValidationError):
        RecommenderQuery(
            percentile=Decimal("50"),
            category="All",
            branch="All",
            division="All",
            level="BOGUS",
        )


async def test_recommendations_service_maps_all_filters_and_pagination(
    test_settings: Settings,
) -> None:
    repo = AsyncMock()
    repo.find_eligible_colleges.return_value = ([], 0)
    service = RecommendationsService(repository=repo)
    session = AsyncMock()

    result = await service.get_recommendations(
        session,
        RecommenderQuery(
            percentile=Decimal("95.5000000"),
            category="All",
            branch="Computer Engineering",
            division="All",
            level="HU_HU",
            search="Pune",
            institute_type="Government",
            sort_by="min_cutoff_desc",
            page=2,
            page_size=15,
        ),
        settings=test_settings,
    )

    assert result.count == 0
    assert result.eligible_colleges == []
    repo.find_eligible_colleges.assert_awaited_once_with(
        session,
        percentile=Decimal("95.5000000"),
        category=None,
        branch="Computer Engineering",
        division=None,
        categories=None,
        branches=None,
        level="HU_HU",
        search="Pune",
        institute_type="Government",
        sort_by="min_cutoff_desc",
        limit=15,
        offset=15,
        years=test_settings.RECOMMENDER_YEARS,
    )


async def test_recommender_multi_categories_and_branches_validation_and_sql(
    test_settings: Settings,
) -> None:
    q = RecommenderQuery(
        percentile=Decimal("96.4"),
        category="GOPENS",
        categories=[" GOBCH ", "", "GOBCS", "GOBCH"],
        branch="All",
        branches=["Computer Engineering", "  ", "Information Technology", "Computer Engineering"],
        division="Pune Division",
    )
    assert q.categories == ["GOBCH", "GOBCS"]
    assert q.branches == ["Computer Engineering", "Information Technology"]

    blank_lists = RecommenderQuery(
        percentile=Decimal("90"),
        category="All",
        categories=["", "   "],
        branch="All",
        branches=["  "],
        division="All",
    )
    assert blank_lists.categories is None
    assert blank_lists.branches is None

    with pytest.raises(ValidationError, match="at most 10"):
        RecommenderQuery(
            percentile=Decimal("90"),
            category="All",
            categories=[f"CAT{i}" for i in range(11)],
            branch="All",
            division="All",
        )

    with pytest.raises(ValidationError, match="at most 10"):
        RecommenderQuery(
            percentile=Decimal("90"),
            category="All",
            branch="All",
            branches=[f"Branch {i}" for i in range(11)],
            division="All",
        )

    stmt = RecommendationsRepository._build_filtered_grouped_query(
        years=[2025, 2024],
        percentile=Decimal("96.4"),
        category="GOPENS",
        branch="Mechanical Engineering",
        division="Pune Division",
        categories=["GOBCH", "GOBCS"],
        branches=["Computer Engineering", "Information Technology"],
    )
    compiled = str(stmt.compile(dialect=mysql.dialect()))
    assert "branch_cutoff_summary.category IN" in compiled
    assert "branches.branch_name IN" in compiled

    all_stmt = RecommendationsRepository._build_filtered_grouped_query(
        years=[2025, 2024],
        percentile=Decimal("96.4"),
        category="GOPENS",
        branch="Mechanical Engineering",
        division="All",
        categories=["All", "GOBCH"],
        branches=["All", "Computer Engineering"],
    )
    all_compiled = str(all_stmt.compile(dialect=mysql.dialect()))
    assert "branch_cutoff_summary.category IN" not in all_compiled
    assert "branch_cutoff_summary.category =" not in all_compiled
    assert "branches.branch_name IN" not in all_compiled
    assert "branches.branch_name =" not in all_compiled

    repo = AsyncMock()
    repo.find_eligible_colleges.return_value = ([], 0)
    service = RecommendationsService(repository=repo)
    session = AsyncMock()
    await service.get_recommendations(session, q, settings=test_settings)
    repo.find_eligible_colleges.assert_awaited_once_with(
        session,
        percentile=Decimal("96.4"),
        category=None,
        branch=None,
        division="Pune Division",
        categories=["GOBCH", "GOBCS"],
        branches=["Computer Engineering", "Information Technology"],
        level=None,
        search=None,
        institute_type=None,
        sort_by="max_cutoff_desc",
        limit=10,
        offset=0,
        years=test_settings.RECOMMENDER_YEARS,
    )


def test_recommendations_query_escapes_like_wildcards_and_supports_sort_modes() -> None:
    assert _escape_like_pattern(r"100%_test\x") == r"%100\%\_test\\x%"

    stmt = RecommendationsRepository._build_filtered_grouped_query(
        years=[2025, 2024],
        percentile=Decimal("99.1234567"),
        category="GOPENS",
        branch=None,
        division=None,
        level="SL",
        search="100%_COEP",
        institute_type="University",
    )
    compiled = str(stmt.compile(dialect=mysql.dialect()))
    assert "branch_cutoff_summary" in compiled
    assert "group_concat" in compiled.lower()
    assert "branch_cutoff_summary.level =" in compiled
    assert "ESCAPE '\\\\'" in compiled or "ESCAPE '\\'" in compiled
    assert "University" in compiled or "colleges.status LIKE" in compiled


async def test_trends_service_defaults_all_category_to_gopens() -> None:
    repo = AsyncMock()
    repo.get_branch_trends.return_value = []
    service = TrendsService(repository=repo)
    session = AsyncMock()

    result = await service.get_trends(
        session,
        TrendsQuery(branch_code="0627124510", category="All", level="SL"),
    )

    assert result.branch_code == "0627124510"
    assert result.count == 0
    repo.get_branch_trends.assert_awaited_once_with(
        session,
        branch_code="0627124510",
        category="GOPENS",
        level="SL",
    )


def test_recommender_trends_and_catalog_http_contracts(test_settings: Settings) -> None:
    app = create_app(
        settings=test_settings,
        database_url_override="mysql+asyncmy://u:p@localhost:3306/core_test",
    )
    mock_session = AsyncMock()

    async def override_db():
        yield mock_session

    app.dependency_overrides[get_db_session] = override_db

    with TestClient(app) as client:
        years_res = MagicMock()
        years_res.all.return_value = [(2025,), (2024,)]
        rows_res = MagicMock()
        rows_res.all.return_value = [
            (
                "Pune Institute of Computer Technology",
                "06271",
                "Computer Engineering",
                "0627124510",
                "Pune Division",
                "Un-Aided Autonomous",
                Decimal("99.1234567"),
                Decimal("99.5000000"),
                412,
                590,
                "SL,HU_HU",
                1,
            )
        ]
        mock_session.execute.side_effect = [years_res, rows_res]

        rec_resp = client.get(
            "/recommender/",
            params={
                "percentile": "99.1234567",
                "category": "All",
                "branch": "All",
                "division": "All",
            },
        )
        assert rec_resp.status_code == 200
        assert rec_resp.headers["Cache-Control"] == "public, max-age=3600"
        assert rec_resp.json() == {
            "eligible_colleges": [
                {
                    "college": "Pune Institute of Computer Technology",
                    "college_code": "06271",
                    "branch": "Computer Engineering",
                    "branch_code": "0627124510",
                    "division": "Pune Division",
                    "status": "Un-Aided Autonomous",
                    "min_cutoff": 99.1234567,
                    "max_cutoff": 99.5,
                    "best_merit_rank": 412,
                    "closing_merit_rank": 590,
                    "levels": ["HU_HU", "SL"],
                }
            ],
            "count": 1,
        }

        bad_type_resp = client.get(
            "/recommender/",
            params={
                "percentile": "95",
                "category": "All",
                "branch": "All",
                "division": "All",
                "institute_type": "BogusType",
            },
        )
        assert bad_type_resp.status_code == 422

        trends_res = MagicMock()
        trends_res.all.return_value = [(2024, 1, "SL", 98.5), (2025, 1, "SL", 99.1)]
        mock_session.execute.side_effect = None
        mock_session.execute.return_value = trends_res

        tr_resp = client.get(
            "/trends/",
            params={"branch_code": "0627124510", "category": "All"},
        )
        assert tr_resp.status_code == 200
        assert tr_resp.headers["Cache-Control"] == "public, max-age=3600"
        assert tr_resp.json() == {
            "branch_code": "0627124510",
            "count": 2,
            "trends": [
                {"year": 2024, "round": 1, "level": "SL", "percentile": 98.5},
                {"year": 2025, "round": 1, "level": "SL", "percentile": 99.1},
            ],
        }

        yr_res = MagicMock()
        yr_res.all.return_value = [(2025,), (2024,)]
        cat_res = MagicMock()
        cat_res.all.return_value = [("GOPENS",), ("TFWS",)]
        br_res = MagicMock()
        br_res.all.return_value = [("Computer Engineering",)]
        lvl_res = MagicMock()
        lvl_res.all.return_value = [("SL",)]
        div_res = MagicMock()
        div_res.all.return_value = [("Pune Division",)]
        status_res = MagicMock()
        status_res.all.return_value = [("Government Autonomous",), ("Un-Aided",)]
        mock_session.execute.side_effect = [yr_res, cat_res, br_res, lvl_res, div_res, status_res]

        filters_resp = client.get("/catalog/filters")
        assert filters_resp.status_code == 200
        assert filters_resp.headers["Cache-Control"] == "public, max-age=3600"
        assert filters_resp.json() == {
            "categories": ["GOPENS", "TFWS"],
            "branches": ["Computer Engineering"],
            "divisions": ["Pune Division"],
            "years": [2025, 2024],
            "levels": ["SL"],
            "institute_types": ["Government", "Autonomous", "Un-Aided"],
        }


async def test_catalog_and_years_caches_prevent_concurrent_stampede() -> None:
    clear_catalog_cache()
    clear_recommendations_cache()

    catalog_session = AsyncMock()
    catalog_calls = 0

    async def slow_catalog_execute(*_args: object, **_kwargs: object) -> MagicMock:
        nonlocal catalog_calls
        catalog_calls += 1
        await asyncio.sleep(0.01)
        res = MagicMock()
        res.all.return_value = [(2025,)] if catalog_calls == 1 else []
        return res

    catalog_session.execute.side_effect = slow_catalog_execute
    catalog_repo = CatalogRepository()
    r1, r2, r3 = await asyncio.gather(
        catalog_repo.get_filter_options(catalog_session),
        catalog_repo.get_filter_options(catalog_session),
        catalog_repo.get_filter_options(catalog_session),
    )
    assert catalog_calls == 6  # Only one set of 6 queries executed across all concurrent callers.
    assert r1 == r2 == r3

    # Distinct years parameter uses an isolated cache key.
    await catalog_repo.get_filter_options(catalog_session, years=[2024])
    assert catalog_calls == 12

    years_session = AsyncMock()
    years_calls = 0

    async def slow_years_execute(*_args: object, **_kwargs: object) -> MagicMock:
        nonlocal years_calls
        years_calls += 1
        await asyncio.sleep(0.01)
        res = MagicMock()
        res.all.return_value = [(2025,), (2024,)]
        return res

    years_session.execute.side_effect = slow_years_execute
    rec_repo = RecommendationsRepository()
    y1, y2, y3 = await asyncio.gather(
        rec_repo.get_latest_years(years_session, limit=2),
        rec_repo.get_latest_years(years_session, limit=2),
        rec_repo.get_latest_years(years_session, limit=2),
    )
    assert years_calls == 1
    assert y1 == y2 == y3 == [2025, 2024]


async def test_recommendations_applies_max_execution_time_hint_and_maps_errno_3024() -> None:
    session = AsyncMock()
    captured_sql: list[str] = []

    async def capture_execute(stmt: object) -> MagicMock:
        compiled = stmt.compile(dialect=mysql.dialect())  # type: ignore[attr-defined]
        captured_sql.append(str(compiled))
        res = MagicMock()
        res.all.return_value = []
        return res

    session.execute.side_effect = capture_execute
    repo = RecommendationsRepository()
    rows, total = await repo.find_eligible_colleges(
        session,
        percentile=Decimal("95.0"),
        category="GOPENS",
        branch=None,
        division=None,
        limit=10,
        offset=0,
        years=[2025, 2024],
    )
    assert rows == []
    assert total == 0
    assert "/*+ MAX_EXECUTION_TIME(3000) */" in captured_sql[0]

    # Service maps MySQL errno 3024 to HTTP 503 AppError.
    failing_repo = AsyncMock()
    failing_repo.find_eligible_colleges.side_effect = OperationalError(
        "SELECT",
        {},
        Exception(
            3024,
            "Query execution was interrupted, maximum statement execution time exceeded",
        ),
    )
    service = RecommendationsService(repository=failing_repo)
    with pytest.raises(AppError) as exc_info:
        await service.get_recommendations(
            session,
            RecommenderQuery(
                percentile=Decimal("95.0"),
                category="GOPENS",
                branch="All",
                division="All",
            ),
        )
    assert exc_info.value.status_code == 503
    assert (
        exc_info.value.detail
        == "Search took too long. Narrow your category, branch, or division and try again."
    )

    # Non-3024 OperationalError, missing orig, and empty args must be re-raised unchanged.
    for raw_orig in (None, Exception(), Exception(2006, "MySQL server has gone away")):
        non_timeout_exc = OperationalError("SELECT", {}, raw_orig)  # type: ignore[arg-type]
        failing_repo.find_eligible_colleges.side_effect = non_timeout_exc
        with pytest.raises(OperationalError) as reraised:
            await service.get_recommendations(
                session,
                RecommenderQuery(
                    percentile=Decimal("95.0"),
                    category="GOPENS",
                    branch="All",
                    division="All",
                ),
            )
        assert reraised.value is non_timeout_exc
