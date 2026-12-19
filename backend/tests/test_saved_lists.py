from unittest.mock import AsyncMock, MagicMock

import pytest
from backend.app.core.config import Settings
from backend.app.core.exceptions import AppError, ConflictError, NotFoundError, UnauthorizedError
from backend.app.core.rate_limit import InMemoryRateLimiter, get_saved_list_rate_limiter
from backend.app.core.security import create_access_token
from backend.app.infrastructure.database.session import get_db_session
from backend.app.main import create_app
from backend.app.modules.catalog.repository import BranchCollegeInfo
from backend.app.modules.saved_lists.repository import SavedListRepository
from backend.app.modules.saved_lists.schemas import (
    SavedListBulkCreateRequest,
    SavedListCreateRequest,
    SavedListItemOut,
    SavedListReorderRequest,
)
from backend.app.modules.saved_lists.service import MAX_SAVED_LIST_ITEMS, SavedListService
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError


def test_reorder_schema_rejects_duplicate_ids() -> None:
    with pytest.raises(ValidationError):
        SavedListReorderRequest(ordered_list=[1, 1, 2])


async def test_saved_list_create_allocates_rank_and_handles_duplicates() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()
    catalog_repo.get_branch_with_college.return_value = BranchCollegeInfo(
        college_code="06271",
        college_name="COEP",
        branch_name="Computer Engineering",
    )
    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (2, 2)
    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    res = await service.create_item(session, user_id=5, branch_code="0627124510")
    assert res.message == "Item saved successfully."
    repo.lock_user_for_update.assert_awaited_once_with(session, 5)
    repo.create_item.assert_awaited_once_with(
        session,
        user_id=5,
        college_code="06271",
        branch_code="0627124510",
        college_name="COEP",
        branch_name="Computer Engineering",
        sort_order=3,
    )
    session.commit.assert_awaited_once()

    # Duplicate save -> ConflictError (409) + rollback
    session.reset_mock()
    repo.create_item.side_effect = IntegrityError("INSERT", {}, Exception("Duplicate entry"))
    with pytest.raises(ConflictError) as exc_info:
        await service.create_item(session, user_id=5, branch_code="0627124510")
    assert exc_info.value.status_code == 409
    session.rollback.assert_awaited_once()

    # Non-duplicate IntegrityError (e.g. FK failure) -> AppError (400), NOT 409
    session.reset_mock()
    repo.create_item.side_effect = IntegrityError(
        "INSERT", {}, Exception("Cannot add or update a child row")
    )
    with pytest.raises(AppError) as fk_exc:
        await service.create_item(session, user_id=5, branch_code="0627124510")
    assert fk_exc.value.status_code == 400
    assert not isinstance(fk_exc.value, ConflictError)
    session.rollback.assert_awaited_once()


async def test_saved_list_enforces_max_items_and_user_existence() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()
    catalog_repo.get_branch_with_college.return_value = BranchCollegeInfo(
        college_code="06271",
        college_name="COEP",
        branch_name="Computer Engineering",
    )
    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    repo.lock_user_for_update.return_value = False
    with pytest.raises(UnauthorizedError):
        await service.create_item(session, user_id=5, branch_code="0627124510")

    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (MAX_SAVED_LIST_ITEMS, MAX_SAVED_LIST_ITEMS)
    with pytest.raises(AppError, match="limit"):
        await service.create_item(session, user_id=5, branch_code="0627124510")


async def test_saved_list_delete_enforces_ownership() -> None:
    repo = AsyncMock()
    repo.lock_user_for_update.return_value = True
    repo.delete_item.return_value = 0
    session = AsyncMock()
    service = SavedListService(repository=repo)

    with pytest.raises(NotFoundError):
        await service.delete_item(session, user_id=5, item_id=99)
    session.rollback.assert_awaited_once()
    session.commit.assert_not_awaited()


async def test_saved_list_reorder_uses_bulk_update_and_validates_membership() -> None:
    repo = AsyncMock()
    repo.lock_user_for_update.return_value = True
    repo.get_owned_ids_for_update.return_value = {1, 2}
    session = AsyncMock()
    service = SavedListService(repository=repo)

    # Duplicate IDs rejected
    with pytest.raises(AppError):
        await service.reorder(session, user_id=5, ordered_list=[1, 1, 2])

    # Foreign / missing ID rejected
    with pytest.raises(AppError):
        await service.reorder(session, user_id=5, ordered_list=[1, 3])
    session.rollback.assert_awaited()

    # Exact permutation succeeds with a single bulk update
    session.reset_mock()
    res = await service.reorder(session, user_id=5, ordered_list=[2, 1])
    assert res.message == "Saved list reordered successfully."
    repo.bulk_update_sort_orders.assert_awaited_once_with(
        session,
        user_id=5,
        ordered_list=[2, 1],
    )
    session.commit.assert_awaited_once()


def test_saved_list_endpoints_require_auth(test_settings: Settings) -> None:
    app = create_app(
        settings=test_settings,
        database_url_override="mysql+asyncmy://u:p@localhost:3306/core_test",
    )
    mock_session = AsyncMock()

    async def override_db():
        yield mock_session

    app.dependency_overrides[get_db_session] = override_db

    with TestClient(app) as client:
        assert client.get("/saved-lists/").status_code == 401
        assert client.post("/saved-lists/", json={"branch_code": "X"}).status_code == 401
        assert client.put("/saved-lists/", json={"ordered_list": [1]}).status_code == 401
        assert client.delete("/saved-lists/1").status_code == 401

        # Authenticated duplicate reorder payload is rejected with 422
        token = create_access_token({"sub": "5"}, secret_key=test_settings.SECRET_KEY)
        resp = client.put(
            "/saved-lists/",
            json={"ordered_list": [1, 1]},
            headers={"Authorization": f"Bearer {token}"},
        )
        assert resp.status_code == 422
        assert resp.headers.get("Cache-Control") == "no-store"

        # Authenticated GET /saved-lists/ includes college_code and branch_code
        mock_result = MagicMock()
        mock_result.all.return_value = [
            (7, "06271", "0627124510", "PICT", "Computer Engineering"),
        ]
        mock_session.execute.return_value = mock_result
        get_resp = client.get(
            "/saved-lists/",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert get_resp.status_code == 200
        assert get_resp.json() == {
            "saved_list": [
                {
                    "id": 7,
                    "college_code": "06271",
                    "branch_code": "0627124510",
                    "college_name": "PICT",
                    "branch_name": "Computer Engineering",
                }
            ]
        }


async def test_saved_list_repository_list_items_maps_codes() -> None:
    session = AsyncMock()
    mock_result = MagicMock()
    mock_result.all.return_value = [
        (10, "03012", "0301219110", "VJTI", "Civil Engineering"),
    ]
    session.execute.return_value = mock_result

    items = await SavedListRepository().list_items(session, user_id=5)
    assert items == [
        SavedListItemOut(
            id=10,
            college_code="03012",
            branch_code="0301219110",
            college_name="VJTI",
            branch_name="Civil Engineering",
        )
    ]


def test_saved_list_rate_limit_enforces_per_user_budget(test_settings: Settings) -> None:
    limited_settings = test_settings.model_copy(
        update={"SAVED_LIST_RATE_LIMIT_MAX_REQUESTS": 3, "SAVED_LIST_RATE_LIMIT_WINDOW_SECONDS": 60}
    )
    app = create_app(
        settings=limited_settings,
        database_url_override="mysql+asyncmy://u:p@localhost:3306/core_test",
    )
    mock_session = AsyncMock()
    mock_result = MagicMock()
    mock_result.all.return_value = []
    mock_session.execute.return_value = mock_result

    async def override_db():
        yield mock_session

    saved_list_limiter = InMemoryRateLimiter()
    app.dependency_overrides[get_db_session] = override_db
    app.dependency_overrides[get_saved_list_rate_limiter] = lambda: saved_list_limiter

    user_token = create_access_token({"sub": "11"}, secret_key=limited_settings.SECRET_KEY)
    other_token = create_access_token({"sub": "12"}, secret_key=limited_settings.SECRET_KEY)

    with TestClient(app) as client:
        for _ in range(3):
            resp = client.get("/saved-lists/", headers={"Authorization": f"Bearer {user_token}"})
            assert resp.status_code == 200

        blocked = client.get("/saved-lists/", headers={"Authorization": f"Bearer {user_token}"})
        assert blocked.status_code == 429

        # Separate user still has an independent budget
        other_resp = client.get("/saved-lists/", headers={"Authorization": f"Bearer {other_token}"})
        assert other_resp.status_code == 200


async def test_bulk_create_items_order_duplicates_cap_invalid() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()

    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (0, None)
    repo.get_owned_branch_codes.return_value = {"0627124510"}  # already owned

    catalog_repo.get_branches_with_colleges.return_value = {
        "0627124610": BranchCollegeInfo(
            college_code="06271", college_name="COEP", branch_name="Mechanical"
        ),
    }

    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    # codes: 0627124510 (dup), 0627124610 (valid), NOTINCATALOG (invalid)
    result = await service.bulk_create_items(
        session,
        user_id=5,
        branch_codes=["0627124510", "0627124610", "NOTINCATALOG"],
    )

    assert result.imported == 1
    assert result.skipped_duplicates == 1
    assert result.invalid_codes == 1
    assert result.skipped_limit == 0
    repo.create_item.assert_awaited_once_with(
        session,
        user_id=5,
        college_code="06271",
        branch_code="0627124610",
        college_name="COEP",
        branch_name="Mechanical",
        sort_order=1,
    )
    session.commit.assert_awaited_once()


async def test_bulk_create_items_enforces_100_item_cap() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()

    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (99, 99)
    repo.get_owned_branch_codes.return_value = set()

    # Provide 2 valid codes but cap is 100; only 1 slot left
    catalog_repo.get_branches_with_colleges.return_value = {
        "CODE_A": BranchCollegeInfo(college_code="06271", college_name="COEP", branch_name="CSE"),
        "CODE_B": BranchCollegeInfo(college_code="06271", college_name="COEP", branch_name="IT"),
    }

    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    result = await service.bulk_create_items(session, user_id=5, branch_codes=["CODE_A", "CODE_B"])

    assert result.imported == 1
    assert result.skipped_limit == 1
    assert repo.create_item.await_count == 1
    session.commit.assert_awaited_once()


async def test_bulk_create_items_user_lock_verified() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()
    repo.lock_user_for_update.return_value = False  # user not found
    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    with pytest.raises(UnauthorizedError):
        await service.bulk_create_items(session, user_id=99, branch_codes=["CODE_A"])
    session.rollback.assert_awaited_once()


def test_bulk_endpoint_requires_auth(test_settings: Settings) -> None:
    app = create_app(
        settings=test_settings,
        database_url_override="mysql+asyncmy://u:p@localhost:3306/core_test",
    )
    mock_session = AsyncMock()

    async def override_db():
        yield mock_session

    app.dependency_overrides[get_db_session] = override_db

    with TestClient(app) as client:
        # Unauthenticated -> 401
        resp = client.post("/saved-lists/bulk", json={"branch_codes": ["0627124510"]})
        assert resp.status_code == 401


def test_saved_list_bulk_schema_deduplication() -> None:
    req = SavedListBulkCreateRequest(branch_codes=["A", " B ", "A", "C", "B"])
    assert req.branch_codes == ["A", "B", "C"]


def test_saved_list_bulk_schema_rejects_all_blank() -> None:
    with pytest.raises(ValidationError):
        SavedListBulkCreateRequest(branch_codes=["  ", ""])


def test_saved_list_create_schema_strips_and_rejects_blank() -> None:
    assert SavedListCreateRequest(branch_code="  0627124510  ").branch_code == "0627124510"
    with pytest.raises(ValidationError):
        SavedListCreateRequest(branch_code="   ")
    with pytest.raises(ValidationError):
        SavedListCreateRequest(branch_code="")


async def test_bulk_create_items_returns_exact_invalid_and_limit_lists() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()
    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (MAX_SAVED_LIST_ITEMS, MAX_SAVED_LIST_ITEMS)
    repo.get_owned_branch_codes.return_value = set()
    catalog_repo.get_branches_with_colleges.return_value = {
        "CODE_AT_CAP": BranchCollegeInfo(
            college_code="06271", college_name="PICT", branch_name="Computer Engineering"
        ),
    }

    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    result = await service.bulk_create_items(
        session,
        user_id=5,
        branch_codes=["INVALID999", "CODE_AT_CAP"],
    )

    assert result.imported == 0
    assert result.skipped_duplicates == 0
    assert result.invalid_codes == 1
    assert result.skipped_limit == 1
    assert result.invalid_branch_codes == ["INVALID999"]
    assert result.skipped_limit_branch_codes == ["CODE_AT_CAP"]
    repo.create_item.assert_not_awaited()
    session.commit.assert_awaited_once()


async def test_bulk_create_items_handles_case_variant_duplicates_and_canonical_code() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()
    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (0, None)
    repo.get_owned_branch_codes.return_value = set()
    catalog_repo.get_branches_with_colleges.return_value = {
        "0627124510A": BranchCollegeInfo(
            college_code="06271", college_name="PICT", branch_name="Computer Engineering"
        ),
    }

    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    result = await service.bulk_create_items(
        session,
        user_id=5,
        branch_codes=["0627124510a", "0627124510A"],
    )

    assert result.imported == 1
    assert result.skipped_duplicates == 1
    assert result.invalid_codes == 0
    assert result.skipped_limit == 0
    assert result.invalid_branch_codes == []
    assert result.skipped_limit_branch_codes == []
    repo.create_item.assert_awaited_once_with(
        session,
        user_id=5,
        college_code="06271",
        branch_code="0627124510A",
        college_name="PICT",
        branch_name="Computer Engineering",
        sort_order=1,
    )
    session.commit.assert_awaited_once()

    # Already-owned uppercase branch code skips lowercase variant without attempting INSERT
    repo.reset_mock()
    session.reset_mock()
    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (1, 1)
    repo.get_owned_branch_codes.return_value = {"0627124510A"}
    dup_result = await service.bulk_create_items(
        session,
        user_id=5,
        branch_codes=["0627124510a"],
    )
    assert dup_result.imported == 0
    assert dup_result.skipped_duplicates == 1
    repo.create_item.assert_not_awaited()


async def test_bulk_create_items_catches_integrity_error_and_rolls_back() -> None:
    repo = AsyncMock()
    catalog_repo = AsyncMock()
    repo.lock_user_for_update.return_value = True
    repo.get_count_and_max_sort_order.return_value = (0, None)
    repo.get_owned_branch_codes.return_value = set()
    catalog_repo.get_branches_with_colleges.return_value = {
        "0627124510": BranchCollegeInfo(
            college_code="06271", college_name="PICT", branch_name="Computer Engineering"
        ),
    }
    session = AsyncMock()
    service = SavedListService(repository=repo, catalog_repository=catalog_repo)

    repo.create_item.side_effect = IntegrityError("INSERT", {}, Exception("Duplicate entry"))
    with pytest.raises(ConflictError) as dup_exc:
        await service.bulk_create_items(session, user_id=5, branch_codes=["0627124510"])
    assert dup_exc.value.status_code == 409
    session.rollback.assert_awaited_once()

    session.reset_mock()
    repo.create_item.side_effect = IntegrityError(
        "INSERT", {}, Exception("Cannot add or update a child row")
    )
    with pytest.raises(AppError) as fk_exc:
        await service.bulk_create_items(session, user_id=5, branch_codes=["0627124510"])
    assert fk_exc.value.status_code == 400
    assert not isinstance(fk_exc.value, ConflictError)
    session.rollback.assert_awaited_once()
