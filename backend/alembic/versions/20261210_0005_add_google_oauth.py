"""Add Google OAuth / OIDC columns and nullable password_hash on users.

Revision ID: 0005_add_google_oauth
Revises: 0004_add_user_avatars
Create Date: 2026-12-10 09:35:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0005_add_google_oauth"
down_revision: Union[str, None] = "0004_add_user_avatars"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_cols = {col["name"] for col in inspector.get_columns("users")}
    existing_indexes = {idx["name"] for idx in inspector.get_indexes("users")}

    with op.batch_alter_table("users") as batch_op:
        batch_op.alter_column(
            "password_hash",
            existing_type=sa.String(length=255),
            nullable=True,
        )
        if "google_sub" not in existing_cols:
            batch_op.add_column(sa.Column("google_sub", sa.String(length=255), nullable=True))
        if "auth_provider" not in existing_cols:
            batch_op.add_column(
                sa.Column(
                    "auth_provider",
                    sa.String(length=32),
                    nullable=False,
                    server_default="local",
                )
            )
        if "onboarding_completed" not in existing_cols:
            batch_op.add_column(
                sa.Column(
                    "onboarding_completed",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("true"),
                )
            )

    if "ix_users_google_sub" not in existing_indexes:
        op.create_index("ix_users_google_sub", "users", ["google_sub"], unique=True)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_cols = {col["name"] for col in inspector.get_columns("users")}
    existing_indexes = {idx["name"] for idx in inspector.get_indexes("users")}

    if "ix_users_google_sub" in existing_indexes:
        op.drop_index("ix_users_google_sub", table_name="users")

    with op.batch_alter_table("users") as batch_op:
        if "onboarding_completed" in existing_cols:
            batch_op.drop_column("onboarding_completed")
        if "auth_provider" in existing_cols:
            batch_op.drop_column("auth_provider")
        if "google_sub" in existing_cols:
            batch_op.drop_column("google_sub")
        batch_op.alter_column(
            "password_hash",
            existing_type=sa.String(length=255),
            nullable=False,
        )
