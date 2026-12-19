"""Add pre-aggregated branch_cutoff_summary table and backfill from admission_cutoffs.

Revision ID: 0006_branch_cutoff_summary
Revises: 0005_covering_index_merit_rank
Create Date: 2026-12-19

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import context, op

# revision identifiers, used by Alembic.
revision: str = "0006_branch_cutoff_summary"
down_revision: str | Sequence[str] | None = "0005_covering_index_merit_rank"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BACKFILL_SQL = """
INSERT INTO branch_cutoff_summary (
    admission_stage,
    admission_year,
    category,
    level,
    branch_code,
    min_cutoff,
    max_cutoff,
    best_merit_rank,
    closing_merit_rank,
    round_count
)
SELECT
    admission_stage,
    admission_year,
    category,
    level,
    branch_code,
    MIN(percentile),
    MAX(percentile),
    MIN(merit_rank),
    MAX(merit_rank),
    COUNT(DISTINCT cap_round)
FROM admission_cutoffs
GROUP BY admission_stage, admission_year, category, level, branch_code
"""


def upgrade() -> None:
    """Create branch_cutoff_summary and backfill it immediately in online mode."""
    op.create_table(
        "branch_cutoff_summary",
        sa.Column("admission_stage", sa.String(length=5), nullable=False),
        sa.Column("admission_year", sa.SmallInteger(), nullable=False),
        sa.Column("category", sa.String(length=20), nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("branch_code", sa.String(length=15), nullable=False),
        sa.Column("min_cutoff", sa.Numeric(precision=10, scale=7), nullable=False),
        sa.Column("max_cutoff", sa.Numeric(precision=10, scale=7), nullable=False),
        sa.Column("best_merit_rank", sa.Integer(), nullable=False),
        sa.Column("closing_merit_rank", sa.Integer(), nullable=False),
        sa.Column("round_count", sa.SmallInteger(), nullable=False),
        sa.CheckConstraint(
            "min_cutoff >= 0 AND min_cutoff <= 100 "
            "AND max_cutoff >= min_cutoff AND max_cutoff <= 100",
            name=op.f("ck_branch_cutoff_summary_cutoff_range"),
        ),
        sa.ForeignKeyConstraint(
            ["branch_code"],
            ["branches.branch_code"],
            name=op.f("fk_branch_cutoff_summary_branch_code_branches"),
        ),
        sa.PrimaryKeyConstraint(
            "admission_stage",
            "admission_year",
            "category",
            "level",
            "branch_code",
            name=op.f("pk_branch_cutoff_summary"),
        ),
    )
    op.create_index(
        "ix_branch_cutoff_summary_stage_year_level",
        "branch_cutoff_summary",
        ["admission_stage", "admission_year", "level", "branch_code"],
        unique=False,
    )

    if not context.is_offline_mode():
        op.execute(sa.text(_BACKFILL_SQL))


def downgrade() -> None:
    """Drop branch_cutoff_summary and its secondary index."""
    op.drop_index(
        "ix_branch_cutoff_summary_stage_year_level",
        table_name="branch_cutoff_summary",
    )
    op.drop_table("branch_cutoff_summary")
