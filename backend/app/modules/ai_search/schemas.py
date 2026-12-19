from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.modules.recommendations.schemas import RecommenderSortBy

AiParseSource = Literal["ai", "cache", "basic"]


class AiParseQueryRequest(BaseModel):
    """Single-turn natural-language search parsing request."""

    query: str = Field(min_length=2, max_length=300)

    @field_validator("query", mode="before")
    @classmethod
    def strip_query(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip()
        return value


class ParsedSearchFilters(BaseModel):
    """Catalog-grounded filters compatible with GET /recommender/."""

    percentile: float | None = Field(default=None, ge=0.0, le=100.0)
    categories: list[str] = Field(default_factory=list)
    branches: list[str] = Field(default_factory=list)
    division: str | None = None
    level: str | None = None
    institute_type: str | None = None
    search: str | None = None
    sort_by: RecommenderSortBy = "max_cutoff_desc"


class AiParseQueryResponse(BaseModel):
    """Validated filter extraction response returned by POST /ai/parse-query."""

    parsed: ParsedSearchFilters
    clarifications: list[str] = Field(default_factory=list)
    source: AiParseSource
    raw_matched_fields: list[str] = Field(default_factory=list)


class RawAiExtraction(BaseModel):
    """Unverified structured output from Groq before deterministic catalog grounding."""

    model_config = ConfigDict(extra="forbid")

    percentile: float | None = None
    categories: list[str] = Field(default_factory=list)
    branch_terms: list[str] = Field(default_factory=list)
    division: str | None = None
    level: str | None = None
    institute_type: str | None = None
    college_search: str | None = None
    sort_by: str | None = None
    clarifications: list[str] = Field(default_factory=list)
