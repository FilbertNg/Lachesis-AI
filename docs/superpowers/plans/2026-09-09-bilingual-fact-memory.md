# Bilingual Fact Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make semantic memory record facts from Japanese *and* English input, storing one canonical row per fact so a thing said in either language is recalled in the other.

**Architecture:** Replace 13 English regexes with a single LLM extraction pass that runs in the existing background task every 10 messages over a rolling 20-message window. Each fact stores a canonical English `key_fact` (the dedupe key) plus the user's original phrasing in a new `said_as` column. Retrieval scoring becomes script-aware: whole-word overlap against the English key always, character-bigram overlap against `said_as` only when the message contains kana or kanji.

**Tech Stack:** Python 3.13, FastAPI, SQLite (stdlib `sqlite3`), `langchain-openai` via `app.llm.provider.get_llm()`, pytest + pytest-asyncio, `uv` for dependency and script running.

**Spec:** [docs/superpowers/specs/2026-09-09-bilingual-fact-memory-design.md](../specs/2026-09-09-bilingual-fact-memory-design.md)

## Global Constraints

- Run everything through `uv` from the `backend/` directory: `cd backend && uv run pytest`.
- No new dependencies. `get_llm()` and the existing provider chain are the only LLM access.
- All extraction runs inside `asyncio.create_task` and **must never raise** into the caller. Catch broad exceptions, log a warning, return.
- No network calls in the test suite. Mock `app.llm.provider.get_llm` in every test that touches extraction.
- Tests that touch the database **must** use the `tmp_db` fixture from `backend/tests/conftest.py`, or they will write to the real `backend/data/lachesis.db`.
- `FACT_EXTRACTION_INTERVAL = 10` and the extraction window `limit=20` are module constants, not inline literals.
- Fact text stays within 3–200 characters, matching the bound the deleted regex extractor enforced.
- Conventional commit messages. End every commit message with:
  `Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>`
- The baseline before any task is **127 tests passing**. Every task must leave the suite green.

---

## File Structure

**Create**
- `backend/app/memory/fact_extraction.py` — the LLM extraction unit: prompt, JSON parsing, category validation, persistence. Sole responsibility: turn a transcript into validated `semantic_memory` rows. Kept out of `extractor.py` so that file does not grow while absorbing a new concern.
- `backend/tests/test_fact_extraction.py` — extraction unit tests.
- `backend/tests/test_fact_ranking.py` — script-aware retrieval tests.

**Modify**
- `backend/app/memory/models.py` — `SemanticFact.said_as`; restore `VALID_CATEGORIES`.
- `backend/app/memory/database.py` — idempotent `ALTER TABLE` migration; add `said_as` to the `CREATE TABLE`.
- `backend/app/memory/store.py` — `upsert_fact` / `get_all_facts` carry `said_as`; `get_relevant_facts` gains script-aware scoring.
- `backend/app/memory/prompt_builder.py` — `_format_facts` renders `said_as`.
- `backend/app/memory/extractor.py` — delete `_FACT_PATTERNS` and `extract_facts`.
- `backend/app/memory/__init__.py` — export `extract_facts_llm`, drop `extract_facts`.
- `backend/app/websocket.py` — `SessionState.last_fact_extraction_count`; watermark trigger in `_run_extraction`.
- `backend/app/main.py` — seed the watermark on `load_conversation`.
- `backend/tests/test_provider.py` — no change expected; listed only because it imports from `app.llm.provider`.
- `CLAUDE.md` — replace the stale fact-relevance gotcha; note episodic memory is still English-only.

---

## Task 1: Schema — `said_as` column and migration

**Files:**
- Modify: `backend/app/memory/database.py:29-39` (the `semantic_memory` CREATE TABLE), and the `init_db` path
- Test: `backend/tests/test_fact_extraction.py` (create)

**Interfaces:**
- Consumes: nothing.
- Produces: `app.memory.database.ensure_schema_migrations() -> None` — idempotent, called from `init_db`. Column `semantic_memory.said_as TEXT` exists after `init_db()`.

- [ ] **Step 1: Write the failing test**

Create `backend/tests/test_fact_extraction.py`:

```python
"""Tests for LLM-based bilingual fact extraction."""

from __future__ import annotations

import pytest

from app.memory.database import get_db


class TestSchemaMigration:
    def test_said_as_column_exists(self, tmp_db):
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(semantic_memory)")}
        assert "said_as" in cols

    def test_migration_is_idempotent(self, tmp_db):
        """Running the migration twice must not raise (duplicate column error)."""
        from app.memory.database import ensure_schema_migrations

        ensure_schema_migrations()
        ensure_schema_migrations()
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(semantic_memory)")}
        assert "said_as" in cols
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py -v`
Expected: FAIL — `ImportError: cannot import name 'ensure_schema_migrations'`, and `assert "said_as" in cols` fails.

- [ ] **Step 3: Add the column to the CREATE TABLE**

In `backend/app/memory/database.py`, inside `_SCHEMA_SQL`, change the `semantic_memory` table so it reads:

```sql
CREATE TABLE IF NOT EXISTS semantic_memory (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    category    TEXT NOT NULL,
    key_fact    TEXT NOT NULL,
    said_as     TEXT,
    confidence  REAL NOT NULL DEFAULT 1.0,
    source      TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, category, key_fact)
);
```

Note the UNIQUE constraint is unchanged and deliberately does **not** include `said_as` — that is what makes the same fact in two languages converge on one row.

- [ ] **Step 4: Add the idempotent migration**

Still in `backend/app/memory/database.py`, add this function immediately above `def get_db()`:

```python
def ensure_schema_migrations() -> None:
    """Apply additive schema changes to databases created before them.

    `_SCHEMA_SQL` uses CREATE TABLE IF NOT EXISTS, so a column added to an
    existing table never reaches a database that already has that table.
    Each migration here must be idempotent — it runs on every startup.
    """
    db = get_db()
    cols = {r["name"] for r in db.query_all("PRAGMA table_info(semantic_memory)")}
    if "said_as" not in cols:
        db.execute("ALTER TABLE semantic_memory ADD COLUMN said_as TEXT")
        db.commit()
        logger.info("Migration: added semantic_memory.said_as")
```

- [ ] **Step 5: Call it from `init_db`**

In `backend/app/memory/database.py`, `init_db` currently reads:

```python
def init_db(db_path: Path | str | None = None) -> MemoryDatabase:
    """Initialize the global database (call once at app startup)."""
    global _db
    if _db is not None:
        _db.close()
    _db = MemoryDatabase(db_path)
    _db.connect()
    return _db
```

Add the migration call between `_db.connect()` and `return _db`:

```python
    _db.connect()
    ensure_schema_migrations()
    return _db
```

`connect()` runs `_SCHEMA_SQL` and `_SEED_SQL`, so the tables exist by this point.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py -v`
Expected: PASS — 2 passed.

- [ ] **Step 7: Run the full suite**

Run: `cd backend && uv run pytest -q`
Expected: `129 passed` (127 baseline + 2 new).

- [ ] **Step 8: Commit**

```bash
git add backend/app/memory/database.py backend/tests/test_fact_extraction.py
git commit -m "feat(memory): add semantic_memory.said_as with idempotent migration

Stores the user's original phrasing alongside the canonical English fact.
The UNIQUE constraint deliberately stays on (user_id, category, key_fact)
so the same fact stated in Japanese and English converges on one row.

_SCHEMA_SQL uses CREATE TABLE IF NOT EXISTS, which never reaches an
existing table, so the column is also added via a guarded ALTER on startup.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Model — `said_as` field and enforced `VALID_CATEGORIES`

**Files:**
- Modify: `backend/app/memory/models.py`
- Modify: `backend/app/memory/store.py` (`upsert_fact`, `get_all_facts`)
- Test: `backend/tests/test_fact_extraction.py`

**Interfaces:**
- Consumes: `semantic_memory.said_as` from Task 1.
- Produces:
  - `app.memory.models.VALID_CATEGORIES: tuple[str, ...]`
  - `app.memory.models.SemanticFact.said_as: str | None`
  - `app.memory.store.upsert_fact(category: str, key_fact: str, said_as: str | None = None, confidence: float = 1.0, source: str = "extracted", user_id: int = DEFAULT_USER_ID) -> int`

- [ ] **Step 1: Write the failing test**

Append to `backend/tests/test_fact_extraction.py`:

```python
class TestSaidAsPersistence:
    def test_upsert_stores_said_as(self, tmp_db):
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")
        facts = get_all_facts()
        assert len(facts) == 1
        assert facts[0].key_fact == "Likes ramen"
        assert facts[0].said_as == "ラーメンが好き"

    def test_said_as_defaults_to_none(self, tmp_db):
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen")
        assert get_all_facts()[0].said_as is None

    def test_same_fact_in_two_languages_is_one_row(self, tmp_db):
        """The whole point: English then Japanese must not create a duplicate."""
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen")
        upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")

        facts = get_all_facts()
        assert len(facts) == 1
        assert facts[0].said_as == "ラーメンが好き"

    def test_upsert_does_not_wipe_said_as_with_none(self, tmp_db):
        """A later English mention must not erase the Japanese phrasing."""
        from app.memory.store import get_all_facts, upsert_fact

        upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")
        upsert_fact(category="preference", key_fact="Likes ramen", said_as=None)

        assert get_all_facts()[0].said_as == "ラーメンが好き"
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py::TestSaidAsPersistence -v`
Expected: FAIL — `TypeError: upsert_fact() got an unexpected keyword argument 'said_as'`.

- [ ] **Step 3: Add the field and restore the category constant**

In `backend/app/memory/models.py`, add above the `SemanticFact` dataclass:

```python
# Categories the extractor is allowed to assign. Enforced in
# fact_extraction.py — an LLM-supplied category outside this set is dropped.
VALID_CATEGORIES: tuple[str, ...] = (
    "identity",
    "preference",
    "interest",
    "personality",
    "schedule",
    "relationship",
    "skill",
    "achievement",
)
```

Then add the field to `SemanticFact`, after `key_fact`:

```python
    key_fact: str = ""
    said_as: str | None = None   # original phrasing, when it was not English
```

- [ ] **Step 4: Thread `said_as` through the store**

In `backend/app/memory/store.py`, replace `upsert_fact` with:

```python
def upsert_fact(
    category: str,
    key_fact: str,
    said_as: str | None = None,
    confidence: float = 1.0,
    source: str = "extracted",
    user_id: int = DEFAULT_USER_ID,
) -> int:
    """Insert or update a semantic fact. Returns the row ID.

    `key_fact` is the canonical English form and the dedupe key, so the same
    fact stated in either language updates one row. `said_as` carries the
    user's original phrasing; passing None leaves any stored phrasing intact
    rather than erasing it.
    """
    db = get_db()
    now = _now()
    if said_as is None:
        cur = db.execute(
            """UPDATE semantic_memory
               SET confidence = ?, source = ?, updated_at = ?
               WHERE user_id = ? AND category = ? AND key_fact = ?""",
            (confidence, source, now, user_id, category, key_fact),
        )
    else:
        cur = db.execute(
            """UPDATE semantic_memory
               SET confidence = ?, source = ?, updated_at = ?, said_as = ?
               WHERE user_id = ? AND category = ? AND key_fact = ?""",
            (confidence, source, now, said_as, user_id, category, key_fact),
        )
    if cur.rowcount == 0:
        cur = db.execute(
            """INSERT INTO semantic_memory (user_id, category, key_fact, said_as, confidence, source)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (user_id, category, key_fact, said_as, confidence, source),
        )
    db.commit()
    return cur.lastrowid  # type: ignore[return-value]
```

- [ ] **Step 5: Return `said_as` from `get_all_facts`**

In the same file, in `get_all_facts`, change the SELECT column list and the `SemanticFact(...)` construction:

```python
    rows = db.query_all(
        """SELECT id, user_id, category, key_fact, said_as, confidence, source, created_at, updated_at
           FROM semantic_memory
           WHERE user_id = ?
           ORDER BY category, updated_at DESC""",
        (user_id,),
    )
    return [
        SemanticFact(
            id=row["id"],
            user_id=row["user_id"],
            category=row["category"],
            key_fact=row["key_fact"],
            said_as=row["said_as"],
            confidence=row["confidence"],
            source=row["source"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )
        for row in rows
    ]
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py -v`
Expected: PASS — 6 passed.

- [ ] **Step 7: Run the full suite**

Run: `cd backend && uv run pytest -q`
Expected: `133 passed`.

- [ ] **Step 8: Commit**

```bash
git add backend/app/memory/models.py backend/app/memory/store.py backend/tests/test_fact_extraction.py
git commit -m "feat(memory): carry said_as through SemanticFact and upsert_fact

Restores VALID_CATEGORIES, removed as dead in the cleanup audit with the
note 'delete or enforce' — fact_extraction.py enforces it in the next task.

upsert_fact treats said_as=None as 'leave alone' rather than 'clear', so a
later English mention of a fact first stated in Japanese does not erase the
original phrasing.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: The extraction module

**Files:**
- Create: `backend/app/memory/fact_extraction.py`
- Test: `backend/tests/test_fact_extraction.py`

**Interfaces:**
- Consumes: `upsert_fact(..., said_as=...)` and `VALID_CATEGORIES` from Task 2; `store.get_recent_messages(session_id, limit, user_id) -> list[ConversationMessage]` (existing).
- Produces:
  - `app.memory.fact_extraction.EXTRACTION_WINDOW: int` (= 20)
  - `app.memory.fact_extraction.has_japanese(text: str) -> bool`
  - `app.memory.fact_extraction.parse_facts_response(content: str) -> list[dict]`
  - `async app.memory.fact_extraction.extract_facts_llm(session_id: str, user_id: int = 1) -> int | None` — returns the number of facts stored on success (0 means 'nothing worth remembering'), or `None` when the call itself failed. Never raises. The None/0 distinction is what lets the Task 6 watermark advance only on success.

- [ ] **Step 1: Write the failing tests**

Append to `backend/tests/test_fact_extraction.py`:

```python
from unittest.mock import AsyncMock, MagicMock, patch


def _mock_llm(content: str):
    """Patch get_llm so ainvoke returns `content`. Returns the patch context."""
    fake = MagicMock()
    fake.ainvoke = AsyncMock(return_value=MagicMock(content=content))
    return patch("app.llm.provider.get_llm", return_value=fake)


def _seed_messages(session_id: str, pairs: list[tuple[str, str]]) -> None:
    from app.memory.store import log_message

    for role, content in pairs:
        log_message(session_id, role, content)


class TestHasJapanese:
    def test_detects_hiragana_katakana_kanji(self):
        from app.memory.fact_extraction import has_japanese

        assert has_japanese("ラーメンが好き")
        assert has_japanese("私は猫を飼っています")
        assert has_japanese("I like ラーメン")

    def test_latin_only_is_false(self):
        from app.memory.fact_extraction import has_japanese

        assert not has_japanese("I like ramen")
        assert not has_japanese("")


class TestParseFactsResponse:
    def test_parses_plain_json_array(self):
        from app.memory.fact_extraction import parse_facts_response

        out = parse_facts_response('[{"category":"preference","fact_en":"Likes ramen","said_as":"ラーメンが好き"}]')
        assert out == [{"category": "preference", "fact_en": "Likes ramen", "said_as": "ラーメンが好き"}]

    def test_parses_markdown_wrapped_json(self):
        from app.memory.fact_extraction import parse_facts_response

        raw = '```json\n[{"category":"identity","fact_en":"Lives in Jakarta","said_as":null}]\n```'
        out = parse_facts_response(raw)
        assert len(out) == 1
        assert out[0]["fact_en"] == "Lives in Jakarta"

    def test_malformed_json_returns_empty(self):
        from app.memory.fact_extraction import parse_facts_response

        assert parse_facts_response("sorry, I could not do that") == []

    def test_non_list_json_returns_empty(self):
        from app.memory.fact_extraction import parse_facts_response

        assert parse_facts_response('{"category":"identity"}') == []


@pytest.mark.asyncio
class TestExtractFactsLLM:
    async def test_stores_valid_facts(self, tmp_db):
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "ラーメンが好きです"), ("assistant", "いいですね")])
        payload = '[{"category":"preference","fact_en":"Likes ramen","said_as":"ラーメンが好き"}]'
        with _mock_llm(payload):
            n = await extract_facts_llm("s1")

        assert n == 1
        facts = get_all_facts()
        assert facts[0].key_fact == "Likes ramen"
        assert facts[0].said_as == "ラーメンが好き"

    async def test_drops_unknown_category_not_the_batch(self, tmp_db):
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        payload = (
            '[{"category":"bogus","fact_en":"Nonsense","said_as":null},'
            ' {"category":"identity","fact_en":"Lives in Jakarta","said_as":null}]'
        )
        with _mock_llm(payload):
            n = await extract_facts_llm("s1")

        assert n == 1
        assert [f.key_fact for f in get_all_facts()] == ["Lives in Jakarta"]

    async def test_drops_said_as_when_not_japanese(self, tmp_db):
        """An English original adds nothing over key_fact — don't spend budget on it."""
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "I like ramen"), ("assistant", "nice")])
        payload = '[{"category":"preference","fact_en":"Likes ramen","said_as":"I like ramen"}]'
        with _mock_llm(payload):
            await extract_facts_llm("s1")

        assert get_all_facts()[0].said_as is None

    async def test_enforces_length_bounds(self, tmp_db):
        from app.memory.fact_extraction import extract_facts_llm
        from app.memory.store import get_all_facts

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        payload = (
            '[{"category":"identity","fact_en":"ab","said_as":null},'
            f' {{"category":"identity","fact_en":"{"x" * 201}","said_as":null}},'
            ' {"category":"identity","fact_en":"Lives in Jakarta","said_as":null}]'
        )
        with _mock_llm(payload):
            n = await extract_facts_llm("s1")

        assert n == 1
        assert get_all_facts()[0].key_fact == "Lives in Jakarta"

    async def test_llm_failure_returns_none_and_does_not_raise(self, tmp_db):
        """None, not 0 — the caller must be able to tell failure from 'no facts'."""
        from app.memory.fact_extraction import extract_facts_llm

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        fake = MagicMock()
        fake.ainvoke = AsyncMock(side_effect=RuntimeError("provider down"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            assert await extract_facts_llm("s1") is None

    async def test_no_facts_found_returns_zero_not_none(self, tmp_db):
        """An empty result is a successful pass — the watermark should advance."""
        from app.memory.fact_extraction import extract_facts_llm

        _seed_messages("s1", [("user", "hi"), ("assistant", "hello")])
        with _mock_llm("[]"):
            assert await extract_facts_llm("s1") == 0

    async def test_skips_when_too_few_messages(self, tmp_db):
        """One message is not worth an LLM call — it must not be made at all."""
        from app.memory.fact_extraction import extract_facts_llm

        _seed_messages("s1", [("user", "hi")])
        fake = MagicMock()
        fake.ainvoke = AsyncMock(return_value=MagicMock(content="[]"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            assert await extract_facts_llm("s1") == 0
        fake.ainvoke.assert_not_called()
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py -v`
Expected: FAIL — `ModuleNotFoundError: No module named 'app.memory.fact_extraction'`.

- [ ] **Step 3: Write the module**

Create `backend/app/memory/fact_extraction.py`:

```python
"""LLM-based bilingual fact extraction.

Replaces the English-only regex extractor. Runs over a rolling window of
recent messages and writes one row per fact: a canonical English `key_fact`
that acts as the dedupe key, plus the user's original phrasing in `said_as`
when it was not already English.

Everything here is called from a background task and must never raise.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

# Import the submodule directly, NOT `from app.memory import store`.
# `app/memory/__init__.py` imports this module, so `from app.memory import store`
# would need `store` to already be bound as an attribute of a package that is
# still mid-initialisation — it works only if the __init__ happens to import
# store first. `from app.memory.store import ...` has no such ordering
# dependency. models.py imports nothing from the package, so it is always safe.
from app.memory.models import VALID_CATEGORIES
from app.memory.store import DEFAULT_USER_ID, get_recent_messages, upsert_fact

logger = logging.getLogger(__name__)

# How many recent messages each extraction pass sees. MAX_HISTORY in
# websocket.py is 20 across both roles, so this covers the whole window the
# LLM can still see verbatim — a fact is captured before it scrolls out.
EXTRACTION_WINDOW = 20

# Minimum messages before extraction is worth a call, matching
# generate_session_summary.
MIN_MESSAGES = 2

# Same bound the deleted regex extractor enforced.
_MIN_FACT_LEN = 3
_MAX_FACT_LEN = 200

_JAPANESE_RE = re.compile(r"[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]")

EXTRACTION_PROMPT = """Extract durable personal facts about the USER from this conversation.

Rules:
- Only facts about the user, not the assistant. Ignore small talk and questions.
- Only durable facts (preferences, identity, relationships, skills, schedule).
  Skip anything momentary like "I'm tired right now".
- Write `fact_en` in English, short and declarative: "Likes ramen",
  "Has a cat named Mochi", "Lives in Jakarta". This is a database key, so
  phrase the same fact the same way every time.
- Set `said_as` to the user's own words when they wrote in Japanese; use null
  when they wrote in English.
- `category` must be exactly one of: {categories}
- Return [] if there are no durable facts.

Conversation:
{messages}

Output ONLY a JSON array, no prose:
[{{"category": "preference", "fact_en": "Likes ramen", "said_as": "ラーメンが好き"}}]"""


def has_japanese(text: str) -> bool:
    """True if the text contains hiragana, katakana, or kanji."""
    return bool(_JAPANESE_RE.search(text or ""))


def parse_facts_response(content: str) -> list[dict[str, Any]]:
    """Parse the LLM's JSON array, tolerating markdown fences and prose.

    Returns [] on anything unparseable — callers treat that as "no facts".
    """
    if not content:
        return []
    match = re.search(r"\[.*\]", content, re.DOTALL)
    if not match:
        return []
    try:
        parsed = json.loads(match.group())
    except (json.JSONDecodeError, ValueError):
        logger.warning("Fact extraction returned unparseable JSON")
        return []
    if not isinstance(parsed, list):
        return []
    return [item for item in parsed if isinstance(item, dict)]


def _clean(item: dict[str, Any]) -> tuple[str, str, str | None] | None:
    """Validate one extracted item. Returns (category, fact_en, said_as) or None."""
    category = str(item.get("category", "")).strip().lower()
    if category not in VALID_CATEGORIES:
        logger.info("Dropping fact with unknown category %r", category)
        return None

    fact_en = str(item.get("fact_en") or "").strip()
    if not (_MIN_FACT_LEN <= len(fact_en) <= _MAX_FACT_LEN):
        logger.info("Dropping fact with out-of-range length: %r", fact_en[:60])
        return None

    said_as_raw = item.get("said_as")
    said_as = str(said_as_raw).strip() if said_as_raw else ""
    # Only keep the original phrasing when it adds something the English
    # key does not — i.e. when it is actually Japanese.
    if not said_as or not has_japanese(said_as) or len(said_as) > _MAX_FACT_LEN:
        said_as = ""

    return category, fact_en, (said_as or None)


async def extract_facts_llm(
    session_id: str,
    user_id: int = DEFAULT_USER_ID,
) -> int | None:
    """Extract facts from the recent window and store them.

    Returns the number of facts stored, or None if the call failed. The
    distinction matters: 0 means "nothing worth remembering" (a success), so
    the caller can advance its watermark; None means the window was never
    processed and must be retried.

    Never raises — this runs in a background task.
    """
    try:
        messages = get_recent_messages(
            session_id, limit=EXTRACTION_WINDOW, user_id=user_id,
        )
        if len(messages) < MIN_MESSAGES:
            return 0

        conv = "\n".join(
            f"{'User' if m.role == 'user' else 'Assistant'}: {m.content[:300]}"
            for m in messages
        )
        prompt = EXTRACTION_PROMPT.format(
            categories=", ".join(VALID_CATEGORIES),
            messages=conv,
        )

        from app.llm.provider import get_llm

        llm = get_llm()
        response = await llm.ainvoke([{"role": "user", "content": prompt}])
        content = response.content if hasattr(response, "content") else str(response)

        stored = 0
        for item in parse_facts_response(content):
            cleaned = _clean(item)
            if cleaned is None:
                continue
            category, fact_en, said_as = cleaned
            upsert_fact(
                category=category,
                key_fact=fact_en,
                said_as=said_as,
                confidence=0.8,
                source="extracted",
                user_id=user_id,
            )
            stored += 1

        if stored:
            logger.info("Extracted %d facts from session %s", stored, session_id[:8])
        return stored

    except Exception as e:
        logger.warning("Fact extraction failed for session %s: %s", session_id[:8], e)
        return None
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py -v`
Expected: PASS — 19 passed (2 schema + 4 persistence + 13 extraction).

Note on the mock target: `extract_facts_llm` does `from app.llm.provider import get_llm` **inside** the function body, so patching `app.llm.provider.get_llm` (the definition site) is correct. Patching `app.memory.fact_extraction.get_llm` would fail — the name is never bound at module level.

- [ ] **Step 5: Run the full suite**

Run: `cd backend && uv run pytest -q`
Expected: `146 passed`.

- [ ] **Step 6: Commit**

```bash
git add backend/app/memory/fact_extraction.py backend/tests/test_fact_extraction.py
git commit -m "feat(memory): LLM-based bilingual fact extraction

Extracts durable user facts from a rolling window in both Japanese and
English, writing a canonical English key plus the original phrasing when it
was Japanese. Categories are validated against VALID_CATEGORIES; an unknown
category drops that fact, not the batch.

Never raises: it runs in a background task, and a failed call is retried by
the next overlapping window.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Script-aware ranking

**Files:**
- Modify: `backend/app/memory/store.py` (`get_relevant_facts`)
- Test: `backend/tests/test_fact_ranking.py` (create)

**Interfaces:**
- Consumes: `SemanticFact.said_as` (Task 2), `has_japanese` (Task 3).
- Produces: `get_relevant_facts(current_message: str = "", limit: int = 15, user_id: int = DEFAULT_USER_ID) -> list[SemanticFact]` — same signature, script-aware scoring.

**Why bigrams are gated:** measured against a seeded database, ungated bigram scoring dragged unrelated facts into the top 5 for English messages (`"ramen tonight?"` surfaced `"Likes late night coding"`). Bigrams must only ever touch `said_as`, and only when the message itself contains Japanese.

- [ ] **Step 1: Write the failing tests**

Create `backend/tests/test_fact_ranking.py`:

```python
"""Script-aware fact ranking: English matches the key, Japanese matches said_as."""

from __future__ import annotations

import pytest

from app.memory.store import get_relevant_facts, upsert_fact


@pytest.fixture
def seeded(tmp_db):
    """A realistic fact set — some bilingual, some English-only."""
    upsert_fact(category="identity", key_fact="Name is Filbert")
    upsert_fact(category="identity", key_fact="Lives in Jakarta", said_as="ジャカルタに住んでいる")
    upsert_fact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き")
    upsert_fact(category="preference", key_fact="Likes late night coding")
    upsert_fact(category="relationship", key_fact="Has a cat named Mochi", said_as="モチという猫を飼っている")
    upsert_fact(category="skill", key_fact="Plays guitar")
    return tmp_db


class TestEnglishRankingUnchanged:
    def test_english_message_ranks_matching_fact_first(self, seeded):
        top = get_relevant_facts("should I make ramen tonight?", limit=3)
        assert top[0].key_fact == "Likes ramen"

    def test_english_message_is_not_polluted_by_bigrams(self, seeded):
        """The regression this design exists to avoid: 'tonight' must not pull
        in 'Likes late night coding' above the real match."""
        top = get_relevant_facts("should I make ramen tonight?", limit=2)
        assert top[0].key_fact == "Likes ramen"

    def test_english_cat_question(self, seeded):
        top = get_relevant_facts("is the cat okay?", limit=3)
        assert top[0].key_fact == "Has a cat named Mochi"


class TestJapaneseRanking:
    def test_japanese_message_retrieves_via_said_as(self, seeded):
        top = get_relevant_facts("今夜ラーメンを作ろうかな？", limit=3)
        assert top[0].key_fact == "Likes ramen"

    def test_japanese_cat_question(self, seeded):
        top = get_relevant_facts("モチは元気にしてる？", limit=3)
        assert top[0].key_fact == "Has a cat named Mochi"

    def test_japanese_location_question(self, seeded):
        top = get_relevant_facts("ジャカルタは暑いですか？", limit=3)
        assert top[0].key_fact == "Lives in Jakarta"


class TestFallbacks:
    def test_empty_message_returns_by_recency(self, seeded):
        assert len(get_relevant_facts("", limit=15)) == 6

    def test_limit_is_respected(self, seeded):
        assert len(get_relevant_facts("ramen", limit=2)) == 2

    def test_no_facts_returns_empty(self, tmp_db):
        assert get_relevant_facts("anything") == []
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_fact_ranking.py -v`
Expected: FAIL — the three `TestJapaneseRanking` tests fail because Japanese messages currently score 0 against everything and fall back to recency.

- [ ] **Step 3: Implement script-aware scoring**

In `backend/app/memory/store.py`, replace `get_relevant_facts` with:

```python
# A whole-word hit is worth more than any number of incidental bigram hits,
# so word matches always outrank bigram-only matches.
_WORD_MATCH_WEIGHT = 10


def _bigrams(text: str) -> set[str]:
    """Character bigrams, whitespace stripped. Japanese has no word breaks."""
    t = "".join(ch for ch in text.lower() if not ch.isspace())
    return {t[i:i + 2] for i in range(len(t) - 1)}


def get_relevant_facts(
    current_message: str = "",
    limit: int = 15,
    user_id: int = DEFAULT_USER_ID,
) -> list[SemanticFact]:
    """Get semantic facts ranked by relevance to the current message.

    Scoring is script-aware, because facts are stored with an English key and
    (when the user spoke Japanese) the original phrasing in `said_as`:

    - Whole-word overlap against `key_fact` — always.
    - Character-bigram overlap against `said_as` — only when the message
      itself contains Japanese.

    The gate matters: ungated bigrams pollute English ranking, matching on
    incidental substrings such as "to*night*" / "late *night* coding".
    Whole-word hits are weighted to stay dominant, with `updated_at` breaking
    ties so repeatedly-mentioned facts surface first.
    """
    from app.memory.fact_extraction import has_japanese

    all_facts = get_all_facts(user_id)
    if not all_facts:
        return []

    msg_words = set(current_message.lower().split()) if current_message else set()
    msg_is_japanese = has_japanese(current_message)
    msg_bigrams = _bigrams(current_message) if msg_is_japanese else set()

    def _score(fact: SemanticFact) -> tuple[int, str]:
        if not current_message:
            return (0, fact.updated_at or "")
        word_hits = len(msg_words & set(fact.key_fact.lower().split()))
        bigram_hits = 0
        if msg_bigrams and fact.said_as:
            bigram_hits = len(msg_bigrams & _bigrams(fact.said_as))
        return (word_hits * _WORD_MATCH_WEIGHT + bigram_hits, fact.updated_at or "")

    scored = sorted(all_facts, key=_score, reverse=True)
    return scored[:limit]
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_fact_ranking.py -v`
Expected: PASS — 9 passed.

- [ ] **Step 5: Run the full suite**

Run: `cd backend && uv run pytest -q`
Expected: `155 passed`.

- [ ] **Step 6: Commit**

```bash
git add backend/app/memory/store.py backend/tests/test_fact_ranking.py
git commit -m "feat(memory): script-aware fact ranking

Whole-word overlap against the English key always; character-bigram overlap
against said_as only when the message contains kana or kanji.

The gate is the point. Ungated bigrams were measured to pollute English
ranking on incidental substrings ('ramen tonight' pulling in 'Likes late
night coding'), which is why an earlier bigram-only proposal was rejected.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Render `said_as` in the prompt

**Files:**
- Modify: `backend/app/memory/prompt_builder.py:34-47` (`_format_facts`)
- Test: `backend/tests/test_fact_ranking.py`

**Interfaces:**
- Consumes: `SemanticFact.said_as` (Task 2).
- Produces: no signature change. `_format_facts` output gains `— said as 「...」` for facts with `said_as`.

- [ ] **Step 1: Write the failing test**

Append to `backend/tests/test_fact_ranking.py`:

```python
class TestPromptRendering:
    def test_said_as_is_rendered_when_present(self):
        from app.memory.models import SemanticFact
        from app.memory.prompt_builder import _format_facts

        out = _format_facts([
            SemanticFact(category="preference", key_fact="Likes ramen", said_as="ラーメンが好き"),
        ])
        assert "Likes ramen — said as 「ラーメンが好き」" in out

    def test_english_only_fact_renders_bare(self):
        from app.memory.models import SemanticFact
        from app.memory.prompt_builder import _format_facts

        out = _format_facts([SemanticFact(category="skill", key_fact="Plays guitar")])
        assert "• Plays guitar" in out
        assert "said as" not in out
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_fact_ranking.py::TestPromptRendering -v`
Expected: FAIL — `assert "Likes ramen — said as 「ラーメンが好き」" in out`.

- [ ] **Step 3: Implement**

In `backend/app/memory/prompt_builder.py`, replace `_format_facts` with:

```python
def _format_facts(facts: list) -> str:
    """Format semantic facts into a compact section.

    A fact stated in Japanese carries the user's own phrasing, so the
    character can echo it back rather than re-translating the English key.
    """
    if not facts:
        return ""

    by_category: dict[str, list[str]] = {}
    for fact in facts:
        said_as = getattr(fact, "said_as", None)
        line = f"• {fact.key_fact} — said as 「{said_as}」" if said_as else f"• {fact.key_fact}"
        by_category.setdefault(fact.category, []).append(line)

    lines = ["### What You Know About Them"]
    for category, items in by_category.items():
        lines.append(f"{category.title()}: {'; '.join(items)}")
    return "\n".join(lines) + "\n"
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_fact_ranking.py -v`
Expected: PASS — 11 passed.

- [ ] **Step 5: Run the full suite**

Run: `cd backend && uv run pytest -q`
Expected: `157 passed`.

- [ ] **Step 6: Commit**

```bash
git add backend/app/memory/prompt_builder.py backend/tests/test_fact_ranking.py
git commit -m "feat(memory): render original phrasing in the memory block

A fact stated in Japanese now reads 'Likes ramen — said as 「ラーメンが好き」',
so the character can echo the user's own words instead of re-translating the
English key. English-only facts render unchanged and cost no extra budget.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Watermark trigger and removal of the regex extractor

**Files:**
- Modify: `backend/app/websocket.py:73-86` (`SessionState.__init__`), `:371-388` (`_run_extraction` and its call site), and the `extract_facts` import
- Modify: `backend/app/memory/extractor.py` (delete `_FACT_PATTERNS` and `extract_facts`)
- Modify: `backend/app/memory/__init__.py`
- Modify: `backend/app/main.py` (`load_conversation` branch)
- Modify: `backend/tests/test_fillers.py` — check for `extract_facts` imports before deleting
- Test: `backend/tests/test_fact_extraction.py`

**Interfaces:**
- Consumes: `extract_facts_llm(session_id, user_id)` (Task 3); `store.get_session_message_count(session_id, user_id) -> int` (existing).
- Produces:
  - `app.websocket.FACT_EXTRACTION_INTERVAL: int` (= 10)
  - `app.websocket.SessionState.last_fact_extraction_count: int`
  - `app.websocket.should_extract_facts(message_count: int, watermark: int) -> bool`

**Why a watermark and not `count % 10`:** `handle_text_chat` logs the assistant message behind `if assistant_text:`, so a turn whose LLM call errored logs only one message. The count then steps 9 → 11, skipping the multiple, and every later trigger for that session is off by one.

- [ ] **Step 1: Write the failing tests**

Append to `backend/tests/test_fact_extraction.py`:

```python
class TestExtractionTrigger:
    def test_fires_when_interval_reached(self):
        from app.websocket import FACT_EXTRACTION_INTERVAL, should_extract_facts

        assert FACT_EXTRACTION_INTERVAL == 10
        assert should_extract_facts(10, 0)
        assert should_extract_facts(20, 10)

    def test_does_not_fire_before_interval(self):
        from app.websocket import should_extract_facts

        assert not should_extract_facts(9, 0)
        assert not should_extract_facts(19, 10)

    def test_survives_a_skipped_count(self):
        """A turn that errored logs only the user message: 9 -> 11 must still fire."""
        from app.websocket import should_extract_facts

        assert should_extract_facts(11, 0)

    def test_new_session_starts_at_zero_watermark(self):
        from app.websocket import SessionState

        assert SessionState().last_fact_extraction_count == 0


@pytest.mark.asyncio
class TestWatermarkAdvancement:
    async def test_watermark_holds_when_extraction_fails(self, tmp_db):
        """A failed call must leave the watermark so the next turn retries."""
        from app.websocket import SessionState, _run_extraction

        session = SessionState()
        session.session_id = "s1"
        _seed_messages("s1", [("user", f"m{i}") for i in range(12)])

        fake = MagicMock()
        fake.ainvoke = AsyncMock(side_effect=RuntimeError("provider down"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            await _run_extraction("m11", "reply", session)

        assert session.last_fact_extraction_count == 0

    async def test_watermark_advances_on_empty_but_successful_extraction(self, tmp_db):
        from app.websocket import SessionState, _run_extraction

        session = SessionState()
        session.session_id = "s1"
        _seed_messages("s1", [("user", f"m{i}") for i in range(12)])

        with _mock_llm("[]"):
            await _run_extraction("m11", "reply", session)

        assert session.last_fact_extraction_count == 12
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py::TestExtractionTrigger -v`
Expected: FAIL — `ImportError: cannot import name 'FACT_EXTRACTION_INTERVAL'`.

- [ ] **Step 3: Add the constant, the field, and the predicate**

In `backend/app/websocket.py`, near `MAX_HISTORY = 20` (line ~50), add:

```python
# Extract facts every N logged messages (both roles counted). MAX_HISTORY is
# 20, so a fact is always captured while still inside the window the LLM can
# see verbatim, with 2x margin.
FACT_EXTRACTION_INTERVAL = 10
```

In `SessionState.__init__`, after `self._last_prefix_signature: str = ""`, add:

```python
        # Message count at the last successful fact extraction. A watermark
        # rather than `count % N` because a turn whose LLM call failed logs
        # only the user message, so the count can step 9 -> 11 and skip a
        # multiple permanently.
        self.last_fact_extraction_count: int = 0
```

Add this module-level function immediately above `async def _run_extraction`:

```python
def should_extract_facts(message_count: int, watermark: int) -> bool:
    """True when enough new messages have accumulated since the last extraction."""
    return message_count - watermark >= FACT_EXTRACTION_INTERVAL
```

- [ ] **Step 4: Rewrite `_run_extraction` and its call site**

Replace `_run_extraction` in `backend/app/websocket.py` with:

```python
async def _run_extraction(
    user_message: str,
    assistant_text: str,
    session: SessionState,
) -> None:
    """Background memory work: episode detection every turn, facts on interval.

    Fact extraction costs an LLM call, so it runs on a rolling window rather
    than per message. The watermark advances only on success, so a failed call
    is retried on the next turn instead of waiting a full interval.
    """
    session_id, user_id = session.session_id, session.user_id
    try:
        detect_episode(user_message, assistant_text, session_id, user_id)
    except Exception as e:
        logger.warning("Episode detection failed: %s", e)

    try:
        count = get_session_message_count(session_id, user_id)
        if should_extract_facts(count, session.last_fact_extraction_count):
            stored = await extract_facts_llm(session_id, user_id)
            # None means the call failed and the window was never processed —
            # leave the watermark so the next turn retries it. 0 is a success.
            if stored is not None:
                session.last_fact_extraction_count = count
    except Exception as e:
        logger.warning("Fact extraction failed: %s", e)
```

Update the call site (was `websocket.py:371`) to pass the session object:

```python
    asyncio.create_task(_run_extraction(user_message, assistant_text, session))
```

Update the imports at the top of `backend/app/websocket.py`: remove `extract_facts` and add what this needs. Find the existing `from app.memory import (...)` block and make it import `detect_episode`, `log_message` and the others it already used, then add:

```python
from app.memory.fact_extraction import extract_facts_llm
from app.memory.store import get_session_message_count
```

- [ ] **Step 5: Delete the regex extractor**

In `backend/app/memory/extractor.py`, delete the entire `_FACT_PATTERNS` list (the `_FACT_PATTERNS: list[tuple[re.Pattern, str, str]] = [ ... ]` block, ~28 lines) and the entire `def extract_facts(...)` function (~34 lines). Update the module docstring's first line to describe what remains:

```python
"""Memory extractor — episode detection and session summaries.

Fact extraction lives in fact_extraction.py, which handles both Japanese and
English via the LLM. The rule-based patterns that used to live here were
English-only and never matched a Japanese message.
"""
```

Leave `re` imported — `generate_session_summary` still uses it for JSON extraction. Verify with:

Run: `cd backend && grep -n "re\." app/memory/extractor.py`
Expected: at least one hit inside `generate_session_summary`. If there are none, remove the `import re` line.

- [ ] **Step 6: Update the package exports**

In `backend/app/memory/__init__.py`:
- Change `from app.memory.extractor import extract_facts, detect_episode, finalize_session` to `from app.memory.extractor import detect_episode, finalize_session`
- Add `from app.memory.fact_extraction import extract_facts_llm` **on the line immediately after the existing `from app.memory.extractor import ...`** — i.e. below the `from app.memory.store import (...)` block, never above it.
- In the docstring's API list, replace the `extract_facts()` line with `- extract_facts_llm()          — LLM fact extraction (JP + EN)`
- In `__all__`, replace `"extract_facts",` with `"extract_facts_llm",`
- Confirm `get_session_message_count` is imported from `app.memory.store` and listed in `__all__` — Task 6 Step 7 needs it in `main.py`. Add it to both if absent.

Import ordering matters here. `app/memory/__init__.py` currently imports `database`, `prompt_builder`, `store`, `extractor`, `user_info` in that order. Task 3 deliberately gives `fact_extraction.py` direct submodule imports (`from app.memory.store import ...`) so it is order-independent, but keeping the new line low in the file matches the existing convention and avoids surprises.

Verify no cycle was introduced:

Run: `cd backend && uv run python -c "import app.memory; print('memory package OK')"`
Expected: `memory package OK` — an `ImportError: cannot import name 'store' from partially initialized module` means the ordering rule above was not followed.

- [ ] **Step 7: Seed the watermark on `load_conversation`**

In `backend/app/main.py`, inside the `elif msg_type == "load_conversation":` branch, after the line `session.conversation_created = True`, add:

```python
                # Seed the fact-extraction watermark to the loaded conversation's
                # current length. Without this, resuming a long conversation
                # would immediately re-extract an already-processed window.
                session.last_fact_extraction_count = get_session_message_count(
                    conversation_id, session.user_id,
                )
```

Add the import to the existing `from app.memory import (...)` block at the top of `main.py`:

```python
    get_session_message_count,
```

Verify it is exported: `cd backend && grep -n "get_session_message_count" app/memory/__init__.py`
If it is absent, add it to both the import block and `__all__` in `app/memory/__init__.py`.

- [ ] **Step 8: Check for stale references**

Run: `cd backend && grep -rn "extract_facts\b" app tests --include="*.py"`
Expected: no hits for the bare `extract_facts` (only `extract_facts_llm`). Fix any that remain.

- [ ] **Step 9: Run the full suite**

Run: `cd backend && uv run pytest -q`
Expected: `163 passed`. (Verified: no existing test imports `extract_facts`, so deleting it removes none.)

- [ ] **Step 10: Verify the app still imports**

Run: `cd backend && uv run python -c "import app.main; print('ok')"`
Expected: `ok`

- [ ] **Step 11: Commit**

```bash
git add backend/app/websocket.py backend/app/memory/extractor.py backend/app/memory/__init__.py backend/app/main.py backend/tests/
git commit -m "feat(memory): wire LLM fact extraction on a watermark trigger

Fact extraction now runs every FACT_EXTRACTION_INTERVAL (10) logged
messages over the 20-message window, rather than per message. Within the
window the LLM already sees every message verbatim, so extraction's job is
to capture a fact before it scrolls out — 10 gives 2x margin.

The trigger is a watermark, not count % 10: handle_text_chat logs the
assistant message behind 'if assistant_text', so an errored turn logs one
message, the count steps 9 -> 11, and a modulo would skip that cycle and
every later one. The watermark advances only on success, so a failed call
retries next turn. load_conversation seeds it so resuming a long
conversation does not immediately re-extract.

Deletes _FACT_PATTERNS and extract_facts — 13 English-only regexes that
had recorded 0 rows against 24 logged messages.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Session-end sweep

**Files:**
- Modify: `backend/app/memory/extractor.py` (`finalize_session`)
- Test: `backend/tests/test_fact_extraction.py`

**Interfaces:**
- Consumes: `extract_facts_llm` (Task 3).
- Produces: no signature change to `finalize_session(session_id, user_id)`.

**Why:** a session ending at message 27 leaves messages 21–27 never extracted, because the watermark sits at 20.

- [ ] **Step 1: Write the failing test**

Append to `backend/tests/test_fact_extraction.py`:

```python
@pytest.mark.asyncio
class TestSessionEndSweep:
    async def test_finalize_session_extracts_facts(self, tmp_db):
        from app.memory.extractor import finalize_session
        from app.memory.store import get_all_facts

        _seed_messages("s9", [("user", "ラーメンが好きです"), ("assistant", "いいですね")])
        payload = '[{"category":"preference","fact_en":"Likes ramen","said_as":"ラーメンが好き"}]'
        with _mock_llm(payload):
            await finalize_session("s9")

        assert any(f.key_fact == "Likes ramen" for f in get_all_facts())

    async def test_finalize_session_survives_extraction_failure(self, tmp_db):
        """A failed sweep must not prevent the session summary from being saved."""
        from app.memory.extractor import finalize_session

        _seed_messages("s9", [("user", "hi"), ("assistant", "hello")])
        fake = MagicMock()
        fake.ainvoke = AsyncMock(side_effect=RuntimeError("provider down"))
        with patch("app.llm.provider.get_llm", return_value=fake):
            await finalize_session("s9")   # must not raise
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py::TestSessionEndSweep -v`
Expected: FAIL — `test_finalize_session_extracts_facts` fails; no fact is stored.

- [ ] **Step 3: Implement the sweep**

In `backend/app/memory/extractor.py`, in `finalize_session`, immediately after the `msg_count < 2` early return and before `first_time = ...`, add:

```python
    # Final sweep: the watermark trigger fires every N messages, so the tail of
    # the conversation since the last extraction has never been processed.
    try:
        from app.memory.fact_extraction import extract_facts_llm

        await extract_facts_llm(session_id, user_id)
    except Exception as e:
        logger.warning("Session-end fact sweep failed: %s", e)
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_fact_extraction.py -v`
Expected: PASS — 27 passed.

- [ ] **Step 5: Run the full suite**

Run: `cd backend && uv run pytest -q`
Expected: `165 passed`.

- [ ] **Step 6: Commit**

```bash
git add backend/app/memory/extractor.py backend/tests/test_fact_extraction.py
git commit -m "feat(memory): sweep facts once more at session end

The watermark trigger fires every 10 messages, so a session ending at
message 27 leaves 21-27 unprocessed. finalize_session now runs a final
extraction. Wrapped so a failure cannot stop the session summary being
saved.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: Documentation

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:** none.

- [ ] **Step 1: Replace the stale fact-relevance gotcha**

In `CLAUDE.md`, find this line and delete it:

```
- **Fact "relevance" is whitespace-token overlap** — `get_relevant_facts` ranks by word overlap, so Japanese input (no spaces) scores 0 across the board and it degrades to recency. Works, but don't trust it as semantic retrieval.
```

Replace it with:

```
- **Facts are bilingual, ranking is script-aware** — [memory/fact_extraction.py](backend/app/memory/fact_extraction.py) extracts via LLM every 10 logged messages over the 20-message window (watermark on `SessionState`, not `% 10` — an errored turn logs one message and would skip the cycle), plus a sweep in `finalize_session`. Each fact stores a canonical English `key_fact` (the dedupe key, so JP and EN converge on one row) and `said_as` (original phrasing, JP only). `get_relevant_facts` scores whole words against `key_fact` always, character bigrams against `said_as` only when the message contains kana/kanji — **never ungate the bigrams**, they pollute English ranking on incidental substrings.
- **⚠ Episodic memory is still English-only** — `_EPISODE_TRIGGER_WORDS` in [memory/extractor.py](backend/app/memory/extractor.py) is English keyword sets, and `episodic_memory` holds 0 rows. Known gap, deliberately out of scope for the 2026-09-09 fact work.
```

- [ ] **Step 2: Update the memory architecture line**

Find the `- **Persistent memory** — 4-layer SQLite ...` bullet and change `semantic facts (rule-based extraction)` to `semantic facts (LLM extraction, JP+EN)`.

- [ ] **Step 3: Update the project structure block**

In the `backend/app/` tree, change:

```
  memory/{database,store,extractor,prompt_builder,user_info,models}.py  # 4-layer + user info
```

to:

```
  memory/{database,store,extractor,fact_extraction,prompt_builder,user_info,models}.py
```

- [ ] **Step 4: Add the milestone**

Under `## Recent Milestones`, immediately after the `Newest first. Full history: \`git log\`.` line, add:

```
- **2026-09-09**: Bilingual fact memory. `semantic_memory` had **0 rows** — the 13 fact regexes were English-only. Replaced with LLM extraction every 10 messages (+ session-end sweep), canonical English `key_fact` + `said_as` for the original phrasing, and script-aware ranking. Episodic memory has the same defect and remains unfixed.
```

- [ ] **Step 5: Update the date and verify links**

Change `**Last updated**: 2026-09-09` if it differs. Then:

Run: `cd "c:/Main Storage/Programming/Lachesis_AI" && grep -oE '\]\(([a-zA-Z0-9_./-]+)\)' CLAUDE.md | sed 's/](//;s/)//' | sort -u | while read f; do [ -e "$f" ] || echo "MISSING: $f"; done`
Expected: no output.

- [ ] **Step 6: Check the line budget**

Run: `wc -l CLAUDE.md`
Expected: under 180. If over, condense the oldest milestone entries.

- [ ] **Step 7: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: record bilingual fact memory and the episodic gap

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Task 9: End-to-end verification

**Files:** none modified — this task only runs and reports.

**Interfaces:** none.

- [ ] **Step 1: Full suite**

Run: `cd backend && uv run pytest -q`
Expected: `165 passed`.

- [ ] **Step 2: Confirm the migration applies to the real database**

The real `backend/data/lachesis.db` predates the column. Back it up first, then let startup migrate it:

```bash
cp backend/data/lachesis.db backend/data/lachesis.db.bak
cd backend && uv run python -c "
from app.memory.database import init_db, get_db, shutdown_db
init_db()
cols = {r['name'] for r in get_db().query_all('PRAGMA table_info(semantic_memory)')}
print('said_as present:', 'said_as' in cols)
shutdown_db()
"
```

Expected: `said_as present: True`
(`*.bak` is already gitignored.)

- [ ] **Step 3: Live round-trip, both languages**

Start the TTS container and backend, open the frontend, then in one conversation:

1. Send, in English: `I have a cat named Mochi`
2. Send nine more short messages so the count crosses 10.
3. Confirm in the backend log: `Extracted N facts from session ...`
4. Ask, in Japanese: `モチは元気？`

Then inspect what was stored:

```bash
cd backend && uv run python -c "
from app.memory.database import init_db, shutdown_db
from app.memory.store import get_all_facts, get_relevant_facts
init_db()
for f in get_all_facts():
    print(f'{f.category:14} {f.key_fact!r:45} said_as={f.said_as!r}')
print('--- ranked for モチは元気？ ---')
for f in get_relevant_facts('モチは元気？', limit=3):
    print(' ', f.key_fact)
shutdown_db()
"
```

Expected: at least one row exists, and the Japanese query ranks the cat fact first if that fact has a Japanese `said_as`. A fact stated only in English will have `said_as=None` and will not be retrieved by a Japanese query — that is the known limit of this design, and the reason the LLM is instructed to fill `said_as` whenever the user writes in Japanese.

- [ ] **Step 4: Confirm no latency regression**

In the backend log for a turn that triggers extraction, confirm the `⏱ LLM time-to-first-token` line is unchanged from a non-extraction turn. Extraction runs in `asyncio.create_task` and must not appear before the stream starts.

- [ ] **Step 5: Report**

Summarise: facts stored, whether cross-language retrieval worked, TTFT before/after, and the final test count.

---

## Self-Review

**Spec coverage**

| Spec section | Task |
|---|---|
| Goal 1 — JP + EN extraction | 3 |
| Goal 2 — one memory, cross-language | 1 (UNIQUE key), 2 (upsert semantics), 3 (canonical `fact_en`) |
| Goal 3 — off the critical path | 6 (background task), 9 step 4 (verified) |
| Goal 4 — proportionate cost | 6 (interval), 7 (sweep) |
| Goal 5 — echo original phrasing | 2 (`said_as`), 5 (rendering) |
| Schema + guarded ALTER | 1 |
| Watermark, not modulo | 6 |
| `load_conversation` seeding | 6 step 7 |
| Script-aware ranking | 4 |
| Rejected bigram approach documented | 4 (docstring + commit), 8 (CLAUDE.md) |
| `VALID_CATEGORIES` enforced | 2 (restore), 3 (`_clean`) |
| Delete regex extractor | 6 step 5 |
| Error handling — all five cases | 3 (`extract_facts_llm` try/except, `_clean`, `parse_facts_response`, `MIN_MESSAGES`) |
| Testing — all nine cases | 1, 2, 3, 4, 6, 7 |
| Non-goal — episodic untouched | 6 (episode detection left per-turn), 8 (documented) |

No gaps.

**Placeholder scan:** none. Every code step carries complete code; every run step carries an exact command and expected output.

**Type consistency:**
- `upsert_fact(category, key_fact, said_as, confidence, source, user_id)` — defined Task 2, used Tasks 3 and 4 fixtures with the same argument names.
- `extract_facts_llm(session_id, user_id) -> int` — defined Task 3, called Tasks 6 and 7 with matching arity.
- `has_japanese(text) -> bool` — defined Task 3, imported in Task 4.
- `should_extract_facts(message_count, watermark) -> bool` — defined Task 6, tested Task 6.
- `SemanticFact.said_as: str | None` — defined Task 2, read in Tasks 4 and 5.
- `VALID_CATEGORIES` lives in `models.py` (Task 2) and is imported by `fact_extraction.py` (Task 3) — no circular import, since `models.py` imports nothing from the package.
- Test counts chain consistently: 127 (baseline, verified) → 129 (T1 +2) → 133 (T2 +4)
  → 146 (T3 +13) → 155 (T4 +9) → 157 (T5 +2) → 163 (T6 +6) → 165 (T7 +2).
  Verified that no existing test imports `extract_facts`, so Task 6's deletion
  removes none.
