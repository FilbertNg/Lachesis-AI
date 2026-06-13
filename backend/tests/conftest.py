"""Shared pytest fixtures."""

from __future__ import annotations

import pytest

from app.memory.database import init_db, shutdown_db


@pytest.fixture
def tmp_db(tmp_path):
    """Initialize an isolated SQLite DB and reset it after the test.

    Store/function tests should depend on this so they never touch the real
    data/lachesis.db.
    """
    db_path = tmp_path / "test.db"
    init_db(db_path)
    yield db_path
    shutdown_db()
