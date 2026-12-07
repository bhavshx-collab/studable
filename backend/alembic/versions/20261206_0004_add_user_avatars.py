"""Add user_avatars table for persistent profile image storage.

Revision ID: 0004_add_user_avatars
Revises: 0003_add_age_verification
Create Date: 2026-12-06 16:25:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

revision: str = "0004_add_user_avatars"
down_revision: Union[str, None] = "0003_add_age_verification"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    if not sa.inspect(bind).has_table("user_avatars"):
        op.create_table(
            "user_avatars",
            sa.Column(
                "user_id",
                UUID(as_uuid=False),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            sa.Column("content_type", sa.String(length=64), nullable=False),
            sa.Column("data", sa.LargeBinary(), nullable=False),
            sa.Column("size_bytes", sa.Integer(), nullable=False),
            sa.Column("sha256", sa.String(length=64), nullable=False),
            sa.Column(
                "updated_at",
                sa.DateTime(timezone=True),
                server_default=sa.func.now(),
                nullable=False,
            ),
        )


def downgrade() -> None:
    bind = op.get_bind()
    if sa.inspect(bind).has_table("user_avatars"):
        op.drop_table("user_avatars")
