# Phase 1 — User Info Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a structured, user-authored User Info layer with a global default (no cold-start) and per-conversation overrides, injected into the LLM system prompt as a cacheable stable-prefix block — separate from the existing AI-extracted `semantic_memory`.

**Architecture:** New `user_info` table (key/value, empty-string `conversation_id` = global sentinel). New `app/memory/user_info.py` (field schema + store + merge + prompt formatter). New `app/context/assemble.py` (orders the system prompt as stable-prefix + dynamic-suffix for implicit caching — Phases 2–3 extend this). REST endpoints + a "Knowledge & Profile" frontend panel (Profile tab only this phase; Documents tab comes in Phase 2).

**Tech Stack:** Python 3.13, FastAPI, SQLite (`backend/app/memory/database.py`), pytest. React 19 + TypeScript (frontend, verified with `tsc --noEmit` + manual check — no JS test runner in the project).

**READ FIRST (cold-start agent — you did not author this):**
1. **Spec:** `docs/superpowers/specs/2026-06-13-user-info-and-document-knowledge-design.md` — the authoritative design. Read the "Data Model", "User Info", and "Architecture: The Prompt Assembler" sections before starting.
2. **Existing memory layer:** `backend/app/memory/store.py` (CRUD pattern to mirror), `backend/app/memory/models.py` (dataclass style), `backend/app/memory/prompt_builder.py` (how memory is formatted + injected), `backend/app/memory/__init__.py` (export pattern).
3. **Prompt injection site:** `backend/app/websocket.py` `handle_text_chat()` ~lines 242–252 (where `system_prompt` is built and memory is appended).
4. **REST pattern:** `backend/app/main.py` (e.g. `/tts/pacing` GET/PUT, `/characters` POST) — mirror for new endpoints.
5. **Frontend panel pattern:** `frontend/src/hooks/useSettingsPanel.ts`, `frontend/src/components/SettingsOverlay.tsx`, `frontend/src/pages/ChatPage.tsx` ~lines 130, 216–227, 318–344.

**Scope of THIS phase:** User Info only (no documents, no embeddings, no fillers). Produces working, testable software: the user can set/edit profile info globally and per-conversation, and the character uses it in replies.

---

## File Structure (this phase)

| File | Responsibility | Action |
|------|----------------|--------|
| `backend/app/memory/database.py` | Add `user_info` table to `_SCHEMA_SQL` | Modify |
| `backend/tests/conftest.py` | `tmp_db` fixture (isolated SQLite for store tests) | Create |
| `backend/app/memory/user_info.py` | Field schema, encode/decode, store CRUD, merge, prompt formatter | Create |
| `backend/app/memory/__init__.py` | Re-export user_info public API | Modify |
| `backend/app/context/__init__.py` | Package marker | Create |
| `backend/app/context/assemble.py` | `assemble_system_prompt()` stable/dynamic ordering | Create |
| `backend/app/websocket.py` | Call assembler in `handle_text_chat` | Modify |
| `backend/app/main.py` | 4 User Info REST endpoints | Modify |
| `backend/tests/test_user_info.py` | Store + formatter + assembler tests | Create |
| `backend/tests/test_context_assemble.py` | Assembler ordering tests | Create |
| `frontend/src/hooks/useSettingsPanel.ts` | Add `"knowledge"` to panel union | Modify |
| `frontend/src/components/SettingsOverlay.tsx` | Add knowledge title | Modify |
| `frontend/src/pages/ChatPage.tsx` | Add knowledge toggle button + overlay branch | Modify |
| `frontend/src/hooks/useUserInfo.ts` | Fetch/set User Info (global + per-convo) | Create |
| `frontend/src/components/KnowledgePanel.tsx` | Panel shell with Profile tab | Create |
| `frontend/src/components/UserInfoForm.tsx` | Editable User Info form + scope toggle | Create |
| `frontend/src/styles/knowledge.css` | Panel styles | Create |

---

## Task 1.1: Add `user_info` table + test DB fixture

**Files:**
- Modify: `backend/app/memory/database.py` (append to `_SCHEMA_SQL`)
- Create: `backend/tests/conftest.py`
- Create: `backend/tests/test_user_info.py`

- [ ] **Step 1: Add the table to the schema**

In `backend/app/memory/database.py`, inside the `_SCHEMA_SQL` string (after the `active_context` or `conversations` block, before the indexes), add:

```sql
-- Structured User Info: global default (conversation_id='') + per-conversation overrides
CREATE TABLE IF NOT EXISTS user_info (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES user_profile(id),
    conversation_id TEXT NOT NULL DEFAULT '',   -- '' = global default; otherwise a conversation id
    field_key       TEXT NOT NULL,
    field_value     TEXT NOT NULL,              -- JSON for list-typed fields
    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, conversation_id, field_key)
);
CREATE INDEX IF NOT EXISTS idx_user_info_user_conv ON user_info(user_id, conversation_id);
```

> **Why empty-string sentinel, not SQL NULL:** SQLite treats NULLs as *distinct* in a UNIQUE constraint, so multiple global rows for the same field could coexist. Empty string compares equal, so the upsert dedupes correctly. The Python API still exposes `conversation_id=None` to mean "global"; the store translates `None`→`""`.

- [ ] **Step 2: Create the test DB fixture**

Create `backend/tests/conftest.py`:

```python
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
```

- [ ] **Step 3: Write a failing schema test**

Create `backend/tests/test_user_info.py`:

```python
"""Tests for the User Info system."""

from __future__ import annotations

from app.memory.database import get_db


class TestUserInfoSchema:
    def test_user_info_table_exists(self, tmp_db):
        """The user_info table is created with expected columns."""
        db = get_db()
        row = db.query_one("PRAGMA table_info(user_info)")
        assert row is not None
        cols = {
            r["name"]
            for r in db.query_all("PRAGMA table_info(user_info)")
        }
        for expected in ("id", "user_id", "conversation_id", "field_key", "field_value", "updated_at"):
            assert expected in cols, f"missing column {expected}"
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd backend && uv run pytest tests/test_user_info.py -v`
Expected: PASS (the table is created by the schema change in Step 1).

- [ ] **Step 5: Commit**

```bash
git add backend/app/memory/database.py backend/tests/conftest.py backend/tests/test_user_info.py
git commit -m "feat(user-info): add user_info table and test fixture"
```

---

## Task 1.2: Field schema + encode/decode helpers

**Files:**
- Create: `backend/app/memory/user_info.py` (begin — schema + helpers only)
- Test: `backend/tests/test_user_info.py` (add class)

- [ ] **Step 1: Write failing tests for encode/decode**

Append to `backend/tests/test_user_info.py`:

```python
class TestUserInfoCodecs:
    def test_encode_list_field_as_json(self):
        from app.memory.user_info import _encode
        assert _encode("interests", ["ramen", "gaming"]) == '["ramen", "gaming"]'

    def test_decode_list_field(self):
        from app.memory.user_info import _decode
        assert _decode("interests", '["ramen", "gaming"]') == ["ramen", "gaming"]

    def test_encode_str_field_plain(self):
        from app.memory.user_info import _encode
        assert _encode("nickname", "Ren") == "Ren"

    def test_decode_str_field_plain(self):
        from app.memory.user_info import _decode
        assert _decode("nickname", "Ren") == "Ren"

    def test_decode_garbage_list_returns_empty(self):
        from app.memory.user_info import _decode
        assert _decode("interests", "not json") == []

    def test_known_field_keys_present(self):
        from app.memory.user_info import USER_INFO_FIELDS
        for k in ("nickname", "languages_learning", "goal", "notes", "focus"):
            assert k in USER_INFO_FIELDS
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoCodecs -v`
Expected: FAIL (`ModuleNotFoundError: app.memory.user_info`).

- [ ] **Step 3: Create the module with schema + codecs**

Create `backend/app/memory/user_info.py`:

```python
"""User Info — structured, user-authored profile layer.

Two scopes share one table:
- Global default (conversation_id='')  → applied to every new conversation (no cold start)
- Per-conversation override             → field-by-field override for one conversation

Merged at read time: get_effective_user_info() = global ⊕ conversation overrides.
This layer is SEPARATE from semantic_memory (AI-extracted). Never merge them.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from app.memory.database import get_db
from app.memory.store import DEFAULT_USER_ID

logger = logging.getLogger(__name__)

# field_key -> "str" | "list"
USER_INFO_FIELDS: dict[str, str] = {
    # Identity & language
    "nickname": "str",
    "pronouns": "str",
    "age_range": "str",
    "region": "str",
    "timezone": "str",
    "native_language": "str",
    "languages_learning": "list",   # e.g. ["ja:N3", "en:fluent"]
    # Preferences & personality
    "interests": "list",
    "likes": "list",
    "dislikes": "list",
    "communication_style": "str",
    # Goals & relationship
    "goal": "str",
    "occupation": "str",
    "relationship_to_character": "str",
    # Free notes (global) + per-conversation focus
    "notes": "str",
    "focus": "str",
}

_GLOBAL_SENTINEL = ""   # conversation_id value meaning "global default"


def _is_list_field(field_key: str) -> bool:
    return USER_INFO_FIELDS.get(field_key) == "list"


def _encode(field_key: str, value: Any) -> str:
    if _is_list_field(field_key):
        lst = value if isinstance(value, list) else [value]
        return json.dumps(lst, ensure_ascii=False)
    return "" if value is None else str(value)


def _decode(field_key: str, raw: str) -> Any:
    if _is_list_field(field_key):
        try:
            decoded = json.loads(raw)
            return decoded if isinstance(decoded, list) else []
        except (json.JSONDecodeError, TypeError):
            return []
    return raw
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoCodecs -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/memory/user_info.py backend/tests/test_user_info.py
git commit -m "feat(user-info): field schema and list/str codecs"
```

---

## Task 1.3: Store CRUD + effective merge

**Files:**
- Modify: `backend/app/memory/user_info.py` (append store functions)
- Modify: `backend/app/memory/__init__.py` (re-export)
- Test: `backend/tests/test_user_info.py` (add class)

- [ ] **Step 1: Write failing store tests**

Append to `backend/tests/test_user_info.py`:

```python
class TestUserInfoStore:
    def test_set_and_get_global(self, tmp_db):
        from app.memory.user_info import set_user_info, get_global_user_info
        set_user_info("nickname", "Ren")
        info = get_global_user_info()
        assert info["nickname"] == "Ren"

    def test_global_dedupes_on_overwrite(self, tmp_db):
        from app.memory.database import get_db
        from app.memory.user_info import set_user_info, get_global_user_info
        set_user_info("nickname", "Ren")
        set_user_info("nickname", "Renji")
        assert get_global_user_info()["nickname"] == "Renji"
        rows = get_db().query_all("SELECT * FROM user_info WHERE conversation_id=''")
        assert len(rows) == 1   # overwrite, not duplicate

    def test_list_field_roundtrip(self, tmp_db):
        from app.memory.user_info import set_user_info, get_global_user_info
        set_user_info("interests", ["ramen", "gaming"])
        assert get_global_user_info()["interests"] == ["ramen", "gaming"]

    def test_per_conversation_override(self, tmp_db):
        from app.memory.user_info import (
            set_user_info, get_effective_user_info, get_conversation_user_info,
        )
        set_user_info("nickname", "Ren")                          # global
        set_user_info("nickname", "Ren-kun", conversation_id="convA")
        assert get_conversation_user_info("convA")["nickname"] == "Ren-kun"
        # effective = override wins
        assert get_effective_user_info("convA")["nickname"] == "Ren-kun"
        # other conversation sees the global
        assert get_effective_user_info("convB")["nickname"] == "Ren"

    def test_effective_merges_partial_override(self, tmp_db):
        from app.memory.user_info import set_user_info, get_effective_user_info
        set_user_info("nickname", "Ren")                          # global
        set_user_info("goal", "Learn Japanese", conversation_id="convA")  # override only goal
        eff = get_effective_user_info("convA")
        assert eff["nickname"] == "Ren"          # from global
        assert eff["goal"] == "Learn Japanese"   # from override

    def test_clear_override_falls_back_to_global(self, tmp_db):
        from app.memory.user_info import (
            set_user_info, clear_user_info_field, get_effective_user_info,
        )
        set_user_info("nickname", "Ren")
        set_user_info("nickname", "Ren-kun", conversation_id="convA")
        clear_user_info_field("nickname", conversation_id="convA")
        assert get_effective_user_info("convA")["nickname"] == "Ren"

    def test_empty_when_nothing_set(self, tmp_db):
        from app.memory.user_info import get_effective_user_info
        assert get_effective_user_info("convA") == {}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoStore -v`
Expected: FAIL (`ImportError: cannot import name 'set_user_info'`).

- [ ] **Step 3: Implement the store functions**

Append to `backend/app/memory/user_info.py`:

```python
# ── Store CRUD ──────────────────────────────────────────────────────────────


def _conv_sentinel(conversation_id: str | None) -> str:
    """None or '' means global default."""
    return _GLOBAL_SENTINEL if not conversation_id else conversation_id


def set_user_info(
    field_key: str,
    value: Any,
    conversation_id: str | None = None,
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Upsert one User Info field (global if conversation_id is None/'')."""
    if field_key not in USER_INFO_FIELDS:
        raise ValueError(f"Unknown User Info field: {field_key}")
    db = get_db()
    cid = _conv_sentinel(conversation_id)
    encoded = _encode(field_key, value)
    db.execute(
        """INSERT INTO user_info (user_id, conversation_id, field_key, field_value)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, conversation_id, field_key) DO UPDATE SET
               field_value = excluded.field_value,
               updated_at = datetime('now')""",
        (user_id, cid, field_key, encoded),
    )
    db.commit()


def clear_user_info_field(
    field_key: str,
    conversation_id: str | None = None,
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Delete one field (use to remove a per-conversation override)."""
    db = get_db()
    db.execute(
        "DELETE FROM user_info WHERE user_id=? AND conversation_id=? AND field_key=?",
        (user_id, _conv_sentinel(conversation_id), field_key),
    )
    db.commit()


def _load_scope(conversation_id: str | None, user_id: int) -> dict[str, Any]:
    db = get_db()
    rows = db.query_all(
        """SELECT field_key, field_value FROM user_info
           WHERE user_id=? AND conversation_id=?""",
        (user_id, _conv_sentinel(conversation_id)),
    )
    return {r["field_key"]: _decode(r["field_key"], r["field_value"]) for r in rows}


def get_global_user_info(user_id: int = DEFAULT_USER_ID) -> dict[str, Any]:
    return _load_scope(None, user_id)


def get_conversation_user_info(conversation_id: str, user_id: int = DEFAULT_USER_ID) -> dict[str, Any]:
    return _load_scope(conversation_id, user_id)


def get_effective_user_info(conversation_id: str | None, user_id: int = DEFAULT_USER_ID) -> dict[str, Any]:
    """Merge global default with per-conversation overrides (override wins)."""
    merged = get_global_user_info(user_id)
    if conversation_id:
        merged.update(get_conversation_user_info(conversation_id, user_id))
    return merged
```

- [ ] **Step 4: Re-export from the memory package**

In `backend/app/memory/__init__.py`, add to the `from app.memory.store import (...)`-adjacent imports a new import line and `__all__` entries. Add after the existing `from app.memory.extractor import ...` line:

```python
from app.memory.user_info import (
    USER_INFO_FIELDS,
    set_user_info,
    clear_user_info_field,
    get_global_user_info,
    get_conversation_user_info,
    get_effective_user_info,
    format_user_info_block,
)
```

(Also add each of these names to the `__all__` list. `format_user_info_block` is added in Task 1.4 — leave the import referencing it; it will exist by the end of this phase. If the linter complains mid-task, it resolves in Task 1.4.)

- [ ] **Step 5: Run the store tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoStore -v`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add backend/app/memory/user_info.py backend/app/memory/__init__.py backend/tests/test_user_info.py
git commit -m "feat(user-info): store CRUD with global/per-conversation merge"
```

---

## Task 1.4: Prompt formatter

**Files:**
- Modify: `backend/app/memory/user_info.py` (append `format_user_info_block`)
- Test: `backend/tests/test_user_info.py` (add class)

- [ ] **Step 1: Write failing formatter tests**

Append to `backend/tests/test_user_info.py`:

```python
class TestUserInfoFormatter:
    def test_empty_info_returns_empty(self):
        from app.memory.user_info import format_user_info_block
        assert format_user_info_block({}) == ""

    def test_renders_section_and_values(self):
        from app.memory.user_info import format_user_info_block
        out = format_user_info_block(
            {"nickname": "Ren", "goal": "Learn Japanese"},
            character_name="Yuki",
        )
        assert "About the person you're talking to" in out
        assert "Ren" in out
        assert "Learn Japanese" in out
        assert "Yuki" in out

    def test_list_values_joined(self):
        from app.memory.user_info import format_user_info_block
        out = format_user_info_block({"interests": ["ramen", "gaming"]})
        assert "ramen" in out and "gaming" in out

    def test_skips_empty_values(self):
        from app.memory.user_info import format_user_info_block
        out = format_user_info_block({"nickname": "", "goal": "x"})
        assert "Goal" in out
        assert "Nickname" not in out
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoFormatter -v`
Expected: FAIL (`ImportError: format_user_info_block`).

- [ ] **Step 3: Implement the formatter**

Append to `backend/app/memory/user_info.py`:

```python
# ── Prompt formatting ───────────────────────────────────────────────────────

_GROUPS: list[tuple[str, list[str]]] = [
    ("Identity & language", [
        "nickname", "pronouns", "age_range", "region", "timezone",
        "native_language", "languages_learning",
    ]),
    ("Preferences", ["interests", "likes", "dislikes", "communication_style"]),
    ("Goals & relationship", ["goal", "occupation", "relationship_to_character"]),
    ("Notes", ["notes", "focus"]),
]


def format_user_info_block(info: dict[str, Any], character_name: str = "") -> str:
    """Render effective User Info into a prompt block.

    Returns '' if nothing meaningful is set. Goes in the STABLE prefix
    (position 2, after the character prompt).
    """
    if not info:
        return ""

    lines = [f"\n## About the person you're talking to (as {character_name or 'you'})"]
    rendered_any = False
    for title, keys in _GROUPS:
        present = [(k, info[k]) for k in keys if info.get(k) not in (None, "", [])]
        if not present:
            continue
        rendered_any = True
        items = []
        for k, v in present:
            label = k.replace("_", " ").title()
            val = ", ".join(v) if isinstance(v, list) else str(v)
            items.append(f"{label}: {val}")
        lines.append(f"### {title}\n" + "; ".join(items))

    if not rendered_any:
        return ""
    lines.append("\nUse this to personalize your responses naturally. "
                 "Don't recite it back unless relevant.")
    return "\n".join(lines) + "\n"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoFormatter -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/memory/user_info.py backend/tests/test_user_info.py
git commit -m "feat(user-info): prompt formatter for stable-prefix injection"
```

---

## Task 1.5: Prompt assembler (`app/context/assemble.py`)

**Files:**
- Create: `backend/app/context/__init__.py`
- Create: `backend/app/context/assemble.py`
- Create: `backend/tests/test_context_assemble.py`

> This module is the architectural centerpiece. It orders the system prompt so the **stable prefix** (character + User Info + [later: full/summary docs]) is cached, and the **dynamic suffix** (memory + [later: rag chunks]) follows. Phases 2–3 pass more arguments; Phase 1 leaves `stable_extra` and `dynamic_extra` empty.

- [ ] **Step 1: Write failing assembler tests**

Create `backend/tests/test_context_assemble.py`:

```python
"""Tests for the system-prompt assembler (stable/dynamic ordering)."""

from __future__ import annotations


class TestAssembleSystemPrompt:
    def test_basic_order(self):
        from app.context.assemble import assemble_system_prompt
        out = assemble_system_prompt(
            character_prompt="CHAR",
            user_info_block="UI",
            memory_block="MEM",
        )
        # stable prefix first, dynamic after
        assert out.index("CHAR") < out.index("UI") < out.index("MEM")

    def test_stable_prefix_identical_when_only_dynamic_changes(self):
        """Cacheability: changing the dynamic suffix must not alter the stable prefix bytes."""
        from app.context.assemble import assemble_system_prompt
        a = assemble_system_prompt(character_prompt="CHAR", user_info_block="UI", memory_block="MEM_A")
        b = assemble_system_prompt(character_prompt="CHAR", user_info_block="UI", memory_block="MEM_B")
        stable = "CHAR" + "UI"
        assert a.startswith(stable)
        assert b.startswith(stable)   # same cached prefix
        assert a != b                  # only dynamic differs

    def test_empty_sections_ok(self):
        from app.context.assemble import assemble_system_prompt
        assert assemble_system_prompt(character_prompt="CHAR") == "CHAR"

    def test_stable_extra_before_memory(self):
        """Phase 2/3: stable_extra (doc text) sits in the stable prefix, before memory."""
        from app.context.assemble import assemble_system_prompt
        out = assemble_system_prompt(
            character_prompt="CHAR",
            user_info_block="UI",
            stable_extra="DOCS",
            memory_block="MEM",
            dynamic_extra="RAG",
        )
        assert out.index("DOCS") < out.index("MEM")
        assert out.index("MEM") < out.index("RAG")
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_context_assemble.py -v`
Expected: FAIL (`ModuleNotFoundError: app.context.assemble`).

- [ ] **Step 3: Create the assembler**

Create `backend/app/context/__init__.py`:

```python
"""Prompt context assembly (stable-prefix / dynamic-suffix ordering)."""
```

Create `backend/app/context/assemble.py`:

```python
"""Assemble the LLM system prompt with cache-friendly ordering.

Gemini implicitly caches the longest identical prefix (>=1024 tokens on Flash).
We therefore put everything STABLE first and everything DYNAMIC last:

    [character prompt][user info][stable_extra]  |  [memory][dynamic_extra]
    ------------------- stable (cached) ----------------  ------- dynamic -------

- character prompt : changes only on character switch
- user info        : changes only on User Info edit
- stable_extra     : full-mode doc text + summary-mode summaries (Phases 2/3)
- memory           : auto-extracted facts/summary/episodes (changes per turn)
- dynamic_extra    : rag retrieved chunks (Phase 3)
"""

from __future__ import annotations


def assemble_system_prompt(
    character_prompt: str,
    user_info_block: str = "",
    stable_extra: str = "",
    memory_block: str = "",
    dynamic_extra: str = "",
) -> str:
    """Return the ordered system prompt string."""
    stable = character_prompt + user_info_block + stable_extra
    dynamic = memory_block + dynamic_extra
    return stable + dynamic
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_context_assemble.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/context/__init__.py backend/app/context/assemble.py backend/tests/test_context_assemble.py
git commit -m "feat(context): stable/dynamic system-prompt assembler"
```

---

## Task 1.6: Wire User Info into `handle_text_chat`

**Files:**
- Modify: `backend/app/websocket.py` (in `handle_text_chat`, ~lines 242–252)
- Test: manual (WS handler is integration-level; logic is covered by Tasks 1.3–1.5)

- [ ] **Step 1: Read the current injection site**

Read `backend/app/websocket.py` lines 222–252. Currently it does:

```python
character = session.character
system_prompt = build_system_prompt(character, palette=session.vrm_palette, has_wink=session.vrm_has_wink)
timer.mark("build_prompt")

memory_text = get_memory_prompt_text(user_message, session.user_id, character_name=character.name)
if memory_text:
    system_prompt += memory_text
timer.mark("memory_inject")
```

- [ ] **Step 2: Replace with assembler-based assembly**

Replace that block with:

```python
character = session.character
character_prompt = build_system_prompt(
    character, palette=session.vrm_palette, has_wink=session.vrm_has_wink,
)
timer.mark("build_prompt")

# User Info: stable-prefix block (global default + per-conversation override)
from app.memory.user_info import format_user_info_block, get_effective_user_info
user_info_text = format_user_info_block(
    get_effective_user_info(session.session_id, session.user_id),
    character_name=character.name,
)
timer.mark("user_info_load")

# Memory: dynamic suffix (existing layer, AI-extracted)
memory_text = get_memory_prompt_text(
    user_message, session.user_id, character_name=character.name,
)
timer.mark("memory_inject")

# Stable prefix = character + user info; dynamic suffix = memory.
# (stable_extra / dynamic_extra are empty in Phase 1; Phases 2/3 fill them.)
from app.context.assemble import assemble_system_prompt
system_prompt = assemble_system_prompt(
    character_prompt=character_prompt,
    user_info_block=user_info_text,
    memory_block=memory_text,
)
```

Also add `format_user_info_block` / `get_effective_user_info` usage is local (imported inline above), so no top-of-file import change is strictly required — but for cleanliness you may move the two inline imports to the top-of-file `from app.memory import (...)` block. If you do, also export them from `app.memory` (already done in Task 1.3 Step 4).

- [ ] **Step 3: Run the full backend test suite**

Run: `cd backend && uv run pytest -q`
Expected: all tests pass (no regressions; the WS change isn't unit-tested but imports must resolve).

- [ ] **Step 4: Smoke-test manually**

Start the backend (`cd backend && uv run python -m app.main`) and frontend. In the chat, set a nickname via the UI (Task 1.8) or directly via REST (`PUT /user-info` body `{"fields": {"nickname": "Ren"}}`), then chat. Confirm the character addresses you by the nickname. (If UI isn't ready yet, exercise the endpoint with curl.)

- [ ] **Step 5: Commit**

```bash
git add backend/app/websocket.py
git commit -m "feat(user-info): inject User Info into system prompt via assembler"
```

---

## Task 1.7: REST endpoints

**Files:**
- Modify: `backend/app/main.py` (add 4 endpoints near the conversation endpoints, ~line 700)
- Test: `backend/tests/test_user_info.py` (add endpoint tests)

> Endpoint handlers are plain `async def` returning dicts. Tests call them directly (with the `tmp_db` fixture active) to avoid the heavy FastAPI lifespan/TTS startup.

- [ ] **Step 1: Write failing endpoint tests**

Append to `backend/tests/test_user_info.py`:

```python
class TestUserInfoEndpoints:
    @pytest.mark.asyncio
    async def test_get_global_empty(self, tmp_db):
        from app.main import get_user_info
        res = await get_user_info()
        assert res == {"fields": {}}

    @pytest.mark.asyncio
    async def test_put_then_get_global(self, tmp_db):
        from app.main import get_user_info, put_user_info
        await put_user_info({"fields": {"nickname": "Ren", "interests": ["ramen"]}})
        res = await get_user_info()
        assert res["fields"]["nickname"] == "Ren"
        assert res["fields"]["interests"] == ["ramen"]

    @pytest.mark.asyncio
    async def test_put_rejects_unknown_field(self, tmp_db):
        from fastapi.responses import JSONResponse
        from app.main import put_user_info
        res = await put_user_info({"fields": {"bogus": "x"}})
        assert isinstance(res, JSONResponse) and res.status_code == 422

    @pytest.mark.asyncio
    async def test_conversation_override_endpoint(self, tmp_db):
        from app.main import put_user_info, put_convo_user_info, get_convo_user_info
        await put_user_info({"fields": {"nickname": "Ren"}})                 # global
        await put_convo_user_info("convA", {"fields": {"nickname": "Ren-kun"}})
        res = await get_convo_user_info("convA")
        assert res["effective"]["nickname"] == "Ren-kun"      # override wins
        assert res["overrides"]["nickname"] == "Ren-kun"

    @pytest.mark.asyncio
    async def test_clear_override_via_null(self, tmp_db):
        from app.main import put_user_info, put_convo_user_info, get_convo_user_info
        await put_user_info({"fields": {"nickname": "Ren"}})
        await put_convo_user_info("convA", {"fields": {"nickname": "Ren-kun"}})
        await put_convo_user_info("convA", {"fields": {"nickname": None}})   # null clears
        res = await get_convo_user_info("convA")
        assert res["effective"]["nickname"] == "Ren"          # back to global
        assert "nickname" not in res["overrides"]
```

Add `import pytest` at the top of `backend/tests/test_user_info.py` if not present (it is, via conftest? no — add it explicitly).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoEndpoints -v`
Expected: FAIL (`ImportError: cannot import name 'get_user_info' from app.main`).

- [ ] **Step 3: Add the endpoints**

In `backend/app/main.py`, just before the `@app.websocket("/ws")` line, add:

```python
# ── User Info endpoints ──────────────────────────────────────────────────────


@app.get("/user-info")
async def get_user_info() -> dict:
    """Return the global default User Info."""
    from app.memory.user_info import get_global_user_info
    return {"fields": get_global_user_info()}


@app.put("/user-info")
async def put_user_info(body: dict) -> dict:
    """Set global default User Info fields. Body: {"fields": {key: value}}."""
    from fastapi.responses import JSONResponse
    from app.memory.user_info import USER_INFO_FIELDS, set_user_info, get_global_user_info

    fields = body.get("fields", {})
    for key, value in fields.items():
        if key not in USER_INFO_FIELDS:
            return JSONResponse(status_code=422, content={"detail": f"Unknown field: {key}"})
        set_user_info(key, value)
    return {"status": "saved", "fields": get_global_user_info()}


@app.get("/conversations/{conversation_id}/user-info")
async def get_convo_user_info(conversation_id: str) -> dict:
    """Return effective (merged) + raw per-conversation overrides."""
    from app.memory.user_info import get_effective_user_info, get_conversation_user_info
    return {
        "effective": get_effective_user_info(conversation_id),
        "overrides": get_conversation_user_info(conversation_id),
    }


@app.put("/conversations/{conversation_id}/user-info")
async def put_convo_user_info(conversation_id: str, body: dict) -> dict:
    """Set per-conversation User Info overrides. null value clears the override."""
    from fastapi.responses import JSONResponse
    from app.memory.user_info import (
        USER_INFO_FIELDS, set_user_info, clear_user_info_field, get_conversation_user_info,
    )

    fields = body.get("fields", {})
    for key, value in fields.items():
        if key not in USER_INFO_FIELDS:
            return JSONResponse(status_code=422, content={"detail": f"Unknown field: {key}"})
        if value is None:
            clear_user_info_field(key, conversation_id=conversation_id)
        else:
            set_user_info(key, value, conversation_id=conversation_id)
    return {"status": "saved", "overrides": get_conversation_user_info(conversation_id)}
```

- [ ] **Step 4: Run endpoint tests to verify they pass**

Run: `cd backend && uv run pytest tests/test_user_info.py::TestUserInfoEndpoints -v`
Expected: PASS.

> If `pytest.mark.asyncio` is not configured, ensure `pytest-asyncio` is installed (it is in dev deps) and add `asyncio_mode = "auto"` or mark config. If tests are skipped, add to `backend/pyproject.toml` `[tool.pytest.ini_options]` → `asyncio_mode = "auto"`.

- [ ] **Step 5: Commit**

```bash
git add backend/app/main.py backend/tests/test_user_info.py
git commit -m "feat(user-info): REST endpoints for global + per-conversation profile"
```

---

## Task 1.8: Frontend — Knowledge & Profile panel (Profile tab)

**Files:**
- Modify: `frontend/src/hooks/useSettingsPanel.ts`
- Modify: `frontend/src/components/SettingsOverlay.tsx`
- Modify: `frontend/src/pages/ChatPage.tsx`
- Create: `frontend/src/hooks/useUserInfo.ts`
- Create: `frontend/src/components/KnowledgePanel.tsx`
- Create: `frontend/src/components/UserInfoForm.tsx`
- Create: `frontend/src/styles/knowledge.css`

> **No JS test runner in this project** — verify with `cd frontend && npx tsc --noEmit` and a manual click-through. Mirror the existing fetch base-URL convention from `frontend/src/hooks/useModels.ts` (the app already calls REST endpoints like `/models`, `/tts/pacing` — reuse the same origin/port helper).

- [ ] **Step 1: Add the panel type**

In `frontend/src/hooks/useSettingsPanel.ts`, change the union:

```ts
export type SettingsPanel = "animations" | "models" | "voice-display" | "knowledge" | null;
```

- [ ] **Step 2: Add the title**

In `frontend/src/components/SettingsOverlay.tsx`, add to the `titles` record:

```ts
const titles: Record<string, string> = {
  animations: "🎬 Animations",
  models: "🎭 Avatar Models",
  "voice-display": "🎙️ Voice & Display",
  knowledge: "🧠 Knowledge & Profile",
};
```

- [ ] **Step 3: Create the data hook**

Create `frontend/src/hooks/useUserInfo.ts`. Use the same base-URL pattern as `useModels.ts` (read that file first; typically `const BASE = import.meta.env.VITE_BACKEND_BASE ?? ""` or similar). Skeleton:

```ts
import { useState, useEffect, useCallback } from "react";

// Mirror the base-URL helper used in useModels.ts (e.g. import { apiBase } from "../lib/api")
// If no helper exists, define: const BASE = import.meta.env.VITE_BACKEND_BASE ?? "";
import { apiBase } from "../lib/api"; // <-- adjust to match the real export in useModels.ts

export interface UserInfoFields {
  [key: string]: string | string[] | null;
}

export function useUserInfo(conversationId: string | null) {
  const [globalInfo, setGlobalInfo] = useState<UserInfoFields>({});
  const [overrides, setOverrides] = useState<UserInfoFields>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [g, c] = await Promise.all([
      fetch(`${apiBase}/user-info`).then((r) => r.json()),
      conversationId
        ? fetch(`${apiBase}/conversations/${conversationId}/user-info`).then((r) => r.json())
        : Promise.resolve({ overrides: {} }),
    ]);
    setGlobalInfo(g.fields ?? {});
    setOverrides((c as { overrides?: UserInfoFields }).overrides ?? {});
    setLoading(false);
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveGlobal = useCallback(async (fields: UserInfoFields) => {
    await fetch(`${apiBase}/user-info`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields }),
    });
    await load();
  }, [load]);

  const saveOverride = useCallback(async (fields: UserInfoFields) => {
    if (!conversationId) return;
    await fetch(`${apiBase}/conversations/${conversationId}/user-info`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields }),
    });
    await load();
  }, [conversationId, load]);

  return { globalInfo, overrides, loading, saveGlobal, saveOverride, reload: load };
}
```

> If `apiBase` doesn't exist as shown, replicate whatever `useModels.ts` uses for the fetch origin. Do not invent a new env var — reuse the existing one.

- [ ] **Step 4: Create the form component**

Create `frontend/src/components/UserInfoForm.tsx` (a controlled form over the fields; scope toggle between "Global default" and "This conversation"). Render grouped fields (identity, preferences, goals, notes) as text inputs; list fields (`interests`, `likes`, `dislikes`, `languages_learning`) as comma-separated text inputs parsed to arrays. On save, call `saveGlobal` or `saveOverride` depending on the scope toggle. Keep styling minimal and import `knowledge.css`. (Match the structure/className conventions of `VoiceDisplayPanel.tsx`.)

- [ ] **Step 5: Create the panel shell**

Create `frontend/src/components/KnowledgePanel.tsx`:

```tsx
import { useState } from "react";
import { UserInfoForm } from "./UserInfoForm";
import { useUserInfo } from "../hooks/useUserInfo";

interface KnowledgePanelProps {
  conversationId: string | null;
}

export function KnowledgePanel({ conversationId }: KnowledgePanelProps) {
  const [tab, setTab] = useState<"profile" | "documents">("profile");
  const userInfo = useUserInfo(conversationId);

  return (
    <div className="knowledge-panel">
      <div className="knowledge-tabs">
        <button
          className={`knowledge-tab ${tab === "profile" ? "active" : ""}`}
          onClick={() => setTab("profile")}
        >
          👤 About You
        </button>
        <button
          className={`knowledge-tab ${tab === "documents" ? "active" : ""}`}
          onClick={() => setTab("documents")}
          disabled
          title="Documents arrive in Phase 2"
        >
          📄 Documents
        </button>
      </div>
      {tab === "profile" && <UserInfoForm conversationId={conversationId} userInfo={userInfo} />}
      {tab === "documents" && <p className="knowledge-placeholder">Documents (Phase 2)</p>}
    </div>
  );
}
```

- [ ] **Step 6: Create the stylesheet**

Create `frontend/src/styles/knowledge.css` with classes for `.knowledge-panel`, `.knowledge-tabs`, `.knowledge-tab`, `.knowledge-field-group`, `.knowledge-scope-toggle`, `.knowledge-placeholder`. Reuse the CSS variables from `frontend/src/styles/variables.css` (`--surface`, `--accent`, `--text`, `--border`, `--radius`) to match the Midnight Blush theme.

- [ ] **Step 7: Wire the toggle button + overlay branch**

In `frontend/src/pages/ChatPage.tsx`:
- Near the existing settings toggle buttons (~line 216–227), add a button:

```tsx
<button
  className={`settings-toggle-btn ${activePanel === "knowledge" ? "active" : ""}`}
  onClick={() => togglePanel("knowledge")}
>
  🧠 Knowledge
</button>
```

- Inside the `<SettingsOverlay>` block (~line 318–344), add a branch:

```tsx
{activePanel === "knowledge" && (
  <KnowledgePanel conversationId={currentConversationId} />
)}
```

Add the import at the top: `import { KnowledgePanel } from "../components/KnowledgePanel";`. Use whatever variable holds the active conversation id in ChatPage (look for where `conversation_created` / `conversation_id` state lives — pass it as `currentConversationId`; if no such state exists yet, pass `null` for now and wire the real id where conversation state is tracked).

- [ ] **Step 8: Type-check and verify manually**

Run: `cd frontend && npx tsc --noEmit`
Expected: no errors.

Manual: open the app, click 🧠 Knowledge, set a nickname under "Global default", switch scope to "This conversation" and override it, then chat — confirm the character uses the right name per conversation.

- [ ] **Step 9: Commit**

```bash
git add frontend/src/hooks/useSettingsPanel.ts frontend/src/components/SettingsOverlay.tsx frontend/src/pages/ChatPage.tsx frontend/src/hooks/useUserInfo.ts frontend/src/components/KnowledgePanel.tsx frontend/src/components/UserInfoForm.tsx frontend/src/styles/knowledge.css
git commit -m "feat(frontend): Knowledge & Profile panel with User Info tab"
```

---

## Phase 1 Done — Definition of Done

- `user_info` table exists; store CRUD with global/per-conversation merge is tested.
- `format_user_info_block` + `assemble_system_prompt` are tested (stable prefix is byte-identical across dynamic-only changes).
- `handle_text_chat` injects User Info into the stable prefix, before memory.
- 4 REST endpoints work (`/user-info`, `/conversations/{id}/user-info` GET+PUT).
- Frontend "🧠 Knowledge & Profile" panel's "About You" tab edits global + per-conversation info.
- `cd backend && uv run pytest -q` all green; `cd frontend && npx tsc --noEmit` clean.

**Next phases (separate plan files):**
- Phase 2 adds the Documents tab + upload/summary + `summary` retrieval mode.
- Phase 3 adds embeddings + `full`/`rag` modes + fillers + teaching instruction.

Update `CLAUDE.md` (Documentation + Change Log) after committing the final task of this phase.
