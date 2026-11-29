from collections.abc import Iterable

from sqlalchemy import ColumnElement, or_
from sqlalchemy.orm import InstrumentedAttribute

INSTITUTE_TYPE_FILTERS: tuple[str, ...] = (
    "Government",
    "Autonomous",
    "Un-Aided",
    "Minority",
    "University",
)


def matches_institute_type(status: str, institute_type: str) -> bool:
    """Return True when a college status string belongs to *institute_type*."""
    if institute_type == "Government":
        return "Government" in status
    if institute_type == "Autonomous":
        return "Autonomous" in status
    if institute_type == "Un-Aided":
        return "Un-Aided" in status
    if institute_type == "Minority":
        return "Minority" in status
    if institute_type == "University":
        return status.startswith("University") or "Deemed to be University" in status
    raise ValueError(f"Unsupported institute_type: {institute_type!r}")


def extract_available_institute_types(statuses: Iterable[str]) -> list[str]:
    """Return canonical institute type buckets present across *statuses*."""
    status_list = [s for s in statuses if s]
    return [
        bucket
        for bucket in INSTITUTE_TYPE_FILTERS
        if any(matches_institute_type(status, bucket) for status in status_list)
    ]


def build_institute_type_filter_clause(
    column: InstrumentedAttribute[str | None] | ColumnElement[str | None],
    institute_type: str,
) -> ColumnElement[bool]:
    """Build a parameterized SQLAlchemy filter clause for *institute_type*."""
    if institute_type == "Government":
        return column.like("%Government%")
    if institute_type == "Autonomous":
        return column.like("%Autonomous%")
    if institute_type == "Un-Aided":
        return column.like("%Un-Aided%")
    if institute_type == "Minority":
        return column.like("%Minority%")
    if institute_type == "University":
        return or_(column.like("University%"), column.like("%Deemed to be University%"))
    raise ValueError(f"Unsupported institute_type: {institute_type!r}")
