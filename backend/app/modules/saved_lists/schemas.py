from pydantic import BaseModel, Field, field_validator


class SavedListCreateRequest(BaseModel):
    """Request payload for saving a branch to the user's list."""

    branch_code: str


class SavedListReorderRequest(BaseModel):
    """Request payload for reordering the user's saved list."""

    ordered_list: list[int]

    @field_validator("ordered_list")
    @classmethod
    def validate_unique_ids(cls, value: list[int]) -> list[int]:
        """Reject duplicate item IDs before hitting the database."""
        if len(value) != len(set(value)):
            raise ValueError("ordered_list must not contain duplicate IDs.")
        return value


class SavedListItemOut(BaseModel):
    """Saved list item returned to the client."""

    id: int
    college_code: str
    branch_code: str
    college_name: str
    branch_name: str


class SavedListResponse(BaseModel):
    """Ordered list of saved items for the authenticated user."""

    saved_list: list[SavedListItemOut]


class SavedListMessageResponse(BaseModel):
    """Generic message response for saved-list mutations."""

    message: str


class SavedListBulkCreateRequest(BaseModel):
    """Request payload for bulk-importing guest local draft branch codes."""

    branch_codes: list[str] = Field(min_length=1, max_length=100)

    @field_validator("branch_codes")
    @classmethod
    def deduplicate_and_strip(cls, value: list[str]) -> list[str]:
        """Strip whitespace, drop blank strings, and deduplicate preserving first-seen order."""
        seen: set[str] = set()
        result: list[str] = []
        for code in value:
            stripped = code.strip()
            if stripped and stripped not in seen:
                seen.add(stripped)
                result.append(stripped)
        if not result:
            raise ValueError("branch_codes must contain at least one non-blank code.")
        return result


class SavedListBulkCreateResponse(BaseModel):
    """Summary of a bulk import operation."""

    imported: int
    skipped_duplicates: int
    skipped_limit: int
    invalid_codes: int
