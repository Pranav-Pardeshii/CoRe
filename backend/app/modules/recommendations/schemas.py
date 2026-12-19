from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from backend.app.modules.catalog.institute_types import INSTITUTE_TYPE_FILTERS

RecommenderSortBy = Literal["max_cutoff_desc", "min_cutoff_desc", "closest_match"]
ALLOWED_SEAT_LEVELS: tuple[str, ...] = ("SL", "HU_HU", "HU_OHU", "OHU_HU", "OHU_OHU")


MAX_MULTI_FILTER_ITEMS = 10


def _normalize_multi_filter(value: list[str] | None, *, field_name: str) -> list[str] | None:
    """Strip blanks, deduplicate preserving order, and cap multi-value filter lists at 10."""
    if value is None:
        return None
    deduped: list[str] = []
    seen: set[str] = set()
    for item in value:
        cleaned = item.strip()
        if not cleaned:
            continue
        if len(cleaned) > 200:
            raise ValueError(f"Each value in {field_name} must be at most 200 characters.")
        if cleaned not in seen:
            seen.add(cleaned)
            deduped.append(cleaned)
    if not deduped:
        return None
    if len(deduped) > MAX_MULTI_FILTER_ITEMS:
        raise ValueError(f"{field_name} accepts at most {MAX_MULTI_FILTER_ITEMS} values.")
    return deduped


class RecommenderQuery(BaseModel):
    """Query parameters for college recommendations."""

    percentile: Decimal = Field(ge=Decimal("0"), le=Decimal("100"))
    category: str
    categories: list[str] | None = None
    branch: str
    branches: list[str] | None = None
    division: str
    level: str = Field(default="All", max_length=20)
    search: str | None = Field(default=None, max_length=100)
    institute_type: str = Field(default="All", max_length=50)
    sort_by: RecommenderSortBy = "max_cutoff_desc"
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=10, ge=5, le=30)

    @field_validator("categories", mode="after")
    @classmethod
    def normalize_categories(cls, value: list[str] | None) -> list[str] | None:
        return _normalize_multi_filter(value, field_name="categories")

    @field_validator("branches", mode="after")
    @classmethod
    def normalize_branches(cls, value: list[str] | None) -> list[str] | None:
        return _normalize_multi_filter(value, field_name="branches")

    @field_validator("percentile", mode="after")
    @classmethod
    def validate_finite_percentile(cls, value: Decimal) -> Decimal:
        """Reject non-finite Decimal inputs such as NaN or Infinity."""
        if not value.is_finite():
            raise ValueError("percentile must be a finite decimal number.")
        return value

    @field_validator("search", mode="after")
    @classmethod
    def normalize_search(cls, value: str | None) -> str | None:
        """Strip whitespace and treat blank strings as no search filter."""
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("institute_type", mode="after")
    @classmethod
    def validate_institute_type(cls, value: str) -> str:
        """Allow 'All' or a canonical institute type filter."""
        cleaned = value.strip()
        if cleaned == "All" or cleaned in INSTITUTE_TYPE_FILTERS:
            return cleaned
        raise ValueError(
            f"institute_type must be 'All' or one of: {', '.join(INSTITUTE_TYPE_FILTERS)}."
        )

    @field_validator("level", mode="after")
    @classmethod
    def validate_level(cls, value: str) -> str:
        """Allow 'All' or a canonical seat allocation level code."""
        cleaned = value.strip()
        if cleaned == "All" or cleaned in ALLOWED_SEAT_LEVELS:
            return cleaned
        raise ValueError(f"level must be 'All' or one of: {', '.join(ALLOWED_SEAT_LEVELS)}.")


class EligibleCollegeOut(BaseModel):
    """Aggregated eligible college/branch recommendation item."""

    college: str
    college_code: str
    branch: str
    branch_code: str
    division: str | None = None
    status: str | None = None
    min_cutoff: float
    max_cutoff: float
    best_merit_rank: int | None = None
    closing_merit_rank: int | None = None
    levels: list[str] = Field(default_factory=list)


class RecommenderResponse(BaseModel):
    """Paginated recommendation response."""

    eligible_colleges: list[EligibleCollegeOut]
    count: int
