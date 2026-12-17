"""Shared DB bootstrap for plugin self-tests.

CI runs these against a fresh (empty) SQLite database, so make sure the
tables the plugin audit log depends on exist before any test touches them.
"""
import app.models  # noqa: F401  (registers core tables referenced by FKs)
import app.models.plugin  # noqa: F401
from app.core.database import Base, engine


def ensure_tables() -> None:
    Base.metadata.create_all(bind=engine)
