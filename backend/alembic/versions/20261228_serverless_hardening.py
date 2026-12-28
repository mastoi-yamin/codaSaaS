"""Persist rate-limit counters and leave attachments for serverless deployments.

Revision ID: 20261228_srvless
Revises: 14e54d5e53fb
Create Date: 2026-12-28
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "20261228_srvless"
down_revision: Union[str, None] = "14e54d5e53fb"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("leave_applications", sa.Column("document_data", sa.LargeBinary(), nullable=True))
    op.create_table(
        "rate_limit_attempts",
        sa.Column("key", sa.String(length=512), primary_key=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("window_started_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("rate_limit_attempts")
    op.drop_column("leave_applications", "document_data")
