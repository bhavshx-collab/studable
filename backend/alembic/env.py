"""
Alembic environment configuration — Studable API.

Loads DATABASE_URL from environment and registers all SQLAlchemy models.
"""

from __future__ import annotations

import os
import sys
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

# Make the app package importable from backend/
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
os.environ.setdefault("STUDABLE_ALEMBIC_RUNNING", "1")

from app.core.database import Base  # noqa: E402
from app.core.config import settings  # noqa: E402

# Import ALL models so their tables appear in Base.metadata
import app.models  # noqa: E402, F401  — triggers __init__.py imports

config = context.config
config.set_main_option("sqlalchemy.url", settings.DATABASE_URL.replace("%", "%%"))

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
