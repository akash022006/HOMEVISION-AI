"""SQLite database persistence, authentication storage, and legacy file migration utilities."""

from .database import DatabaseStore, LEGACY_USER_ID
from .migrate import create_sqlite_backup, run_legacy_migration

__all__ = [
    "DatabaseStore",
    "LEGACY_USER_ID",
    "create_sqlite_backup",
    "run_legacy_migration",
]
