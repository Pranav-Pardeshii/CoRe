"""Extend recommender covering indexes to include merit_rank.

Revision ID: 0005_covering_index_merit_rank
Revises: 0004_production_hardening
Create Date: 2026-11-29

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0005_covering_index_merit_rank"
down_revision: str | Sequence[str] | None = "0004_production_hardening"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Include merit_rank in recommender covering indexes to avoid heap lookups."""
    op.drop_index("ix_admission_cutoffs_recommender", table_name="admission_cutoffs")
    op.create_index(
        "ix_admission_cutoffs_recommender",
        "admission_cutoffs",
        [
            "admission_stage",
            "category",
            "admission_year",
            "branch_code",
            "percentile",
            "merit_rank",
        ],
    )

    op.drop_index("ix_admission_cutoffs_stage_year_branch", table_name="admission_cutoffs")
    op.create_index(
        "ix_admission_cutoffs_stage_year_branch",
        "admission_cutoffs",
        ["admission_stage", "admission_year", "branch_code", "percentile", "merit_rank"],
    )


def downgrade() -> None:
    """Revert covering indexes back to 0004 column lists."""
    op.drop_index("ix_admission_cutoffs_stage_year_branch", table_name="admission_cutoffs")
    op.create_index(
        "ix_admission_cutoffs_stage_year_branch",
        "admission_cutoffs",
        ["admission_stage", "admission_year", "branch_code", "percentile"],
    )

    op.drop_index("ix_admission_cutoffs_recommender", table_name="admission_cutoffs")
    op.create_index(
        "ix_admission_cutoffs_recommender",
        "admission_cutoffs",
        ["admission_stage", "category", "admission_year", "branch_code", "percentile"],
    )
