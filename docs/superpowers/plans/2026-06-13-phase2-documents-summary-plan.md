# Phase 2 — Documents (Upload + Summary Mode) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user upload PDF/DOCX/TXT/MD documents into a global library, auto-generate a condensed summary (+ section map), and activate documents per-conversation in **`summary` mode** — injecting the summary into the system prompt's stable prefix. (Embeddings, `full`, and `rag` modes come in Phase 3.)

**Architecture:** New `documents` + `conversation_documents` tables. New `app/knowledge/` module: `extract.py` (pymupdf4llm / python-docx / plain-text), `summarize.py` (one LLM call → summary + section map), `store.py` (CRUD + activation), `pipeline.py` (orchestrates extract → summarize → store as a background task). The Phase 1 assembler (`app/context/assemble.py`) receives summary-mode docs via `stable_extra`. REST endpoints + a Documents tab in the existing Knowledge panel.

**Tech Stack:** Python 3.13, FastAPI, SQLite, `pymupdf4llm` (PDF→markdown), `python-docx` (DOCX), `uv` for deps. pytest on the backend; React + TypeScript on the frontend (`tsc --noEmit` + manual).

**READ FIRST (cold-start agent):**
1. **Spec:** `docs/superpowers/specs/2026-06-13-user-info-and-document-knowledge-design.md` — "Data Model", "Document Knowledge Pipeline", "Per-Conversation Selection".
2. **Phase 1 must be complete:** `app/context/assemble.py` (`assemble_system_prompt(..., stable_extra="", ...)`), `app/memory/database.py` schema pattern, `app/memory/store.py` CRUD pattern, `backend/tests/conftest.py` `tmp_db` fixture, the Knowledge panel shell (`frontend/src/components/KnowledgePanel.tsx`).
3. **Existing upload pattern:** `backend/app/main.py` `upload_vrm_model` / `upload_vrma_animation` (multipart `UploadFile`, sanitize filename, save under a data dir).
4. **LLM call pattern:** `backend/app/memory/extractor.py` `generate_session_summary()` (builds a prompt, `await llm.ainvoke(...)`, parses JSON). Mirror this.

**Scope of THIS phase:** Upload + extract + summarize + `summary` retrieval mode only. `full`/`rag` modes, embeddings, fillers, and teaching instruction are Phase 3. Produces working software: upload a doc, it summarizes, toggle it active per-conversation, the character's replies reflect its summary.

**Schema refinement vs. spec:** the `documents` table adds two columns not in the spec's sketch — `content` (extracted markdown/full text, needed to generate the summary now and to feed `full` mode + chunking in Phase 3) and `file_path` (raw uploaded file, for reprocessing). `document_chunks` is deferred to Phase 3.

---

## File Structure (this phase)

| File | Responsibility | Action |
|------|----------------|--------|
| `backend/app/memory/database.py` | Add `documents` + `conversation_documents` tables | Modify |
| `backend/app/knowledge/__init__.py` | Package marker | Create |
| `backend/app/knowledge/models.py` | `Document` dataclass | Create |
| `backend/app/knowledge/extract.py` | `extract_text(path, doc_type)` → (markdown, section_map) | Create |
| `backend/app/knowledge/summarize.py` | `summarize_content(content, title)` → (summary, section_map) | Create |
| `backend/app/knowledge/store.py` | Document CRUD + activation | Create |
| `backend/app/knowledge/pipeline.py` | `process_document(doc_id)` async orchestrator | Create |
| `backend/app/main.py` | Upload/list/get/delete + activation endpoints | Modify |
| `backend/app/websocket.py` | Feed summary-mode docs into `stable_extra` | Modify |
| `backend/tests/test_knowledge.py` | Extract/summarize/store/pipeline tests | Create |
| `frontend/src/hooks/useDocuments.ts` | Upload/list/delete + activation state | Create |
| `frontend/src/components/DocumentsTab.tsx` | Upload, library list, per-convo toggle, status, mode (summary) | Create |
| `frontend/src/components/KnowledgePanel.tsx` | Enable the Documents tab | Modify |
| `frontend/src/styles/knowledge.css` | Add document styles | Modify |

---

## Task 2.1: Add dependencies

**Files:** `backend/pyproject.toml` (via `uv`)

- [ ] **Step 1: Install the libraries**

Run: `cd backend && uv add pymupdf4llm python-docx`
Expected: both added to `[project.dependencies]` and installed. pymupdf4llm pulls in PyMuPDF (AGPL — already accepted for this personal/opensource project).

- [ ] **Step 2: Verify import**

Run: `cd backend && uv run python -c "import pymupdf4llm, docx; print('ok')"`
Expected: prints `ok`.

- [ ] **Step 3: Commit**

```bash
git add backend/pyproject.toml backend/uv.lock
git commit -m "build(knowledge): add pymupdf4llm and python-docx"
```

---

## Task 2.2: DB schema — `documents` + `conversation_documents`

**Files:**
- Modify: `backend/app/memory/database.py` (`_SCHEMA_SQL`)
- Test: `backend/tests/test_knowledge.py`

- [ ] **Step 1: Add the tables**

In `backend/app/memory/database.py` `_SCHEMA_SQL`, after the `user_info` block (added in Phase 1), add:

```sql
-- Document library (global, per user)
CREATE TABLE IF NOT EXISTS documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    filename    TEXT NOT NULL,
    title       TEXT NOT NULL,
    doc_type    TEXT NOT NULL,                  -- pdf|docx|txt|md
    category    TEXT NOT NULL DEFAULT 'other',  -- teaching|worldbuilding|notes|other
    content     TEXT,                           -- extracted markdown/full text
    summary     TEXT,                           -- LLM-condensed summary
    section_map TEXT,                           -- JSON: [{heading, page, snippet}]
    chunk_count INTEGER NOT NULL DEFAULT 0,
    char_count  INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'processing',  -- processing|ready|failed
    error       TEXT,
    file_path   TEXT,                           -- raw uploaded file (for reprocessing)
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id);

-- Per-conversation activation + retrieval mode
CREATE TABLE IF NOT EXISTS conversation_documents (
    conversation_id TEXT NOT NULL,
    document_id     INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    retrieval_mode  TEXT NOT NULL DEFAULT 'summary',  -- summary|full|rag (full/rag in Phase 3)
    enabled         INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (conversation_id, document_id)
);
```

- [ ] **Step 2: Write a failing schema test**

Create `backend/tests/test_knowledge.py`:

```python
"""Tests for the document knowledge system."""

from __future__ import annotations

import pytest

from app.memory.database import get_db


class TestKnowledgeSchema:
    def test_documents_table(self, tmp_db):
        db = get_db()
        cols = {r["name"] for r in db.query_all("PRAGMA table_info(documents)")}
        for c in ("id", "user_id", "filename", "doc_type", "category", "content",
                  "summary", "section_map", "status", "file_path"):
            assert c in cols

    def test_conversation_documents_table(self, tmp_db):
        db = get_db()
        cols = {r["name"] for r in db.query_all("PRAGMA table_info(conversation_documents)")}
        for c in ("conversation_id", "document_id", "retrieval_mode", "enabled"):
            assert c in cols
```

- [ ] **Step 3: Run and commit**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestKnowledgeSchema -v` → PASS.

```bash
git add backend/app/memory/database.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): documents + conversation_documents tables"
```

---

## Task 2.3: Document models

**Files:** Create `backend/app/knowledge/__init__.py`, `backend/app/knowledge/models.py`

- [ ] **Step 1: Create package + dataclass**

Create `backend/app/knowledge/__init__.py`:

```python
"""Document knowledge system."""
```

Create `backend/app/knowledge/models.py`:

```python
"""Data models for the document knowledge system."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class Document:
    """An uploaded document and its processed artifacts."""
    id: int | None = None
    user_id: int = 1
    filename: str = ""
    title: str = ""
    doc_type: str = ""           # pdf|docx|txt|md
    category: str = "other"      # teaching|worldbuilding|notes|other
    content: str = ""            # extracted markdown/full text
    summary: str = ""
    section_map: list[dict[str, Any]] = field(default_factory=list)
    chunk_count: int = 0
    char_count: int = 0
    status: str = "processing"
    error: str = ""
    file_path: str = ""
    created_at: str = ""

    def to_api_dict(self, include_content: bool = False) -> dict[str, Any]:
        """Serialize for REST. Omits full content by default (can be large)."""
        d = {
            "id": self.id,
            "filename": self.filename,
            "title": self.title,
            "doc_type": self.doc_type,
            "category": self.category,
            "summary": self.summary,
            "section_map": self.section_map,
            "chunk_count": self.chunk_count,
            "char_count": self.char_count,
            "status": self.status,
            "error": self.error,
            "created_at": self.created_at,
        }
        if include_content:
            d["content"] = self.content
        return d
```

- [ ] **Step 2: Commit**

```bash
git add backend/app/knowledge/__init__.py backend/app/knowledge/models.py
git commit -m "feat(knowledge): Document dataclass"
```

---

## Task 2.4: Text extractor (`extract.py`)

**Files:** Create `backend/app/knowledge/extract.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Write failing tests**

Append to `backend/tests/test_knowledge.py`:

```python
class TestExtract:
    def test_txt_extraction(self, tmp_path):
        from app.knowledge.extract import extract_text
        f = tmp_path / "notes.txt"
        f.write_text("Hello world.\n\nSecond paragraph.", encoding="utf-8")
        text, sections = extract_text(str(f), "txt")
        assert "Hello world" in text
        assert isinstance(sections, list)

    def test_md_extraction_splits_headings(self, tmp_path):
        from app.knowledge.extract import extract_text
        f = tmp_path / "doc.md"
        f.write_text("# Intro\nbody one\n## Details\nbody two", encoding="utf-8")
        text, sections = extract_text(str(f), "md")
        headings = [s["heading"] for s in sections]
        assert "Intro" in headings and "Details" in headings

    def test_unknown_type_raises(self, tmp_path):
        from app.knowledge.extract import extract_text
        with pytest.raises(ValueError):
            extract_text("x.xyz", "xyz")

    def test_dispatch_uses_pymupdf_for_pdf(self, monkeypatch):
        """PDF path delegates to pymupdf4llm (mocked so no real PDF needed)."""
        from app.knowledge import extract as extract_mod
        called = {}
        def fake_to_markdown(path, page_chunks=True):
            called["path"] = path
            return [{"metadata": {"page_number": 1, "title": "T"}, "text": "pdf body"}]
        monkeypatch.setattr(extract_mod.pymupdf4llm, "to_markdown", fake_to_markdown)
        text, _ = extract_mod.extract_text("fake.pdf", "pdf")
        assert "pdf body" in text
```

- [ ] **Step 2: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestExtract -v` → FAIL (`ModuleNotFoundError`).

- [ ] **Step 3: Implement the extractor**

Create `backend/app/knowledge/extract.py`:

```python
"""Text extraction: PDF (pymupdf4llm) / DOCX (python-docx) / TXT & MD (direct).

Returns (markdown_text, section_map) where section_map is a list of
{heading, page, snippet}. Falls back across extractors on failure.
"""

from __future__ import annotations

import logging
import re
from pathlib import Path
from typing import Any

import pymupdf4llm

logger = logging.getLogger(__name__)

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")


def _split_md_headings(text: str) -> list[dict[str, Any]]:
    sections: list[dict[str, Any]] = []
    current_heading = ""
    current_body: list[str] = []
    for line in text.splitlines():
        m = _HEADING_RE.match(line)
        if m:
            if current_heading or current_body:
                sections.append({
                    "heading": current_heading,
                    "page": 1,
                    "snippet": " ".join(current_body)[:160],
                })
            current_heading = m.group(2).strip()
            current_body = []
        else:
            if line.strip():
                current_body.append(line.strip())
    if current_heading or current_body:
        sections.append({
            "heading": current_heading,
            "page": 1,
            "snippet": " ".join(current_body)[:160],
        })
    return sections


def _extract_pdf(path: str) -> tuple[str, list[dict[str, Any]]]:
    chunks = pymupdf4llm.to_markdown(path, page_chunks=True)
    text_parts: list[str] = []
    sections: list[dict[str, Any]] = []
    for ch in chunks:
        meta = ch.get("metadata", {}) if isinstance(ch, dict) else {}
        body = ch.get("text", "") if isinstance(ch, dict) else str(ch)
        page = meta.get("page_number", 1)
        title = meta.get("title") or ""
        text_parts.append(body)
        sections.append({"heading": title, "page": page, "snippet": body.strip()[:160]})
    return "\n\n".join(text_parts), sections


def _extract_docx(path: str) -> tuple[str, list[dict[str, Any]]]:
    import docx  # python-docx
    doc = docx.Document(path)
    text_parts: list[str] = []
    sections: list[dict[str, Any]] = []
    current_heading = ""
    current_body: list[str] = []
    for para in doc.paragraphs:
        txt = para.text.strip()
        if not txt:
            continue
        is_heading = para.style and para.style.name.startswith("Heading")
        if is_heading:
            if current_heading or current_body:
                sections.append({"heading": current_heading, "page": 1, "snippet": " ".join(current_body)[:160]})
            current_heading = txt
            text_parts.append(f"\n# {txt}\n")
            current_body = []
        else:
            current_body.append(txt)
            text_parts.append(txt)
    if current_heading or current_body:
        sections.append({"heading": current_heading, "page": 1, "snippet": " ".join(current_body)[:160]})
    return "\n".join(text_parts), sections


def _extract_plain(path: str, is_md: bool) -> tuple[str, list[dict[str, Any]]]:
    text = Path(path).read_text(encoding="utf-8", errors="replace")
    sections = _split_md_headings(text) if is_md else []
    return text, sections


def extract_text(path: str, doc_type: str) -> tuple[str, list[dict[str, Any]]]:
    """Extract (markdown_text, section_map) for a document."""
    dt = doc_type.lower()
    try:
        if dt == "pdf":
            return _extract_pdf(path)
        if dt == "docx":
            return _extract_docx(path)
        if dt in ("txt", "md"):
            return _extract_plain(path, is_md=(dt == "md"))
    except Exception as e:
        logger.warning("Primary extraction failed for %s (%s): %s", path, dt, e)
        # Last-resort: try reading as plain text
        try:
            return _extract_plain(path, is_md=False)
        except Exception:
            raise ValueError(f"Could not extract {doc_type} file: {e}") from e
    raise ValueError(f"Unsupported doc_type: {doc_type}")
```

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestExtract -v` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/knowledge/extract.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): text extractor (pymupdf4llm/docx/txt/md)"
```

---

## Task 2.5: Summarizer (`summarize.py`)

**Files:** Create `backend/app/knowledge/summarize.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Write failing test (LLM mocked)**

Append to `backend/tests/test_knowledge.py`:

```python
class TestSummarize:
    @pytest.mark.asyncio
    async def test_summarize_parses_json(self, monkeypatch):
        from app.knowledge import summarize as summ

        class FakeResp:
            content = '{"summary": "A short summary.", "sections": [{"heading": "Intro", "snippet": "s"}]}'

        async def fake_ainvoke(messages):
            return FakeResp()

        monkeypatch.setattr(summ, "_get_llm", lambda: type("L", (), {"ainvoke": fake_ainvoke})())
        summary, sections = await summ.summarize_content("long content", "My Doc")
        assert summary == "A short summary."
        assert sections[0]["heading"] == "Intro"

    @pytest.mark.asyncio
    async def test_summarize_truncates_input(self, monkeypatch):
        from app.knowledge import summarize as summ
        captured = {}
        class FakeResp:
            content = '{"summary": "ok", "sections": []}'
        async def fake_ainvoke(messages):
            captured["prompt"] = messages[0]["content"]
            return FakeResp()
        monkeypatch.setattr(summ, "_get_llm", lambda: type("L", (), {"ainvoke": fake_ainvoke})())
        huge = "x " * 20000
        await summ.summarize_content(huge, "Big")
        assert len(captured["prompt"]) < len(huge)   # was truncated before sending
```

- [ ] **Step 2: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestSummarize -v` → FAIL.

- [ ] **Step 3: Implement the summarizer**

Create `backend/app/knowledge/summarize.py`:

```python
"""Summarize extracted content into a condensed summary + section map (one LLM call)."""

from __future__ import annotations

import json
import logging
import re
from typing import Any

logger = logging.getLogger(__name__)

_MAX_CONTENT_CHARS = 12000   # truncate very long docs before the summarizer LLM call

_SUMMARY_PROMPT = """\
Summarize the following document for an AI companion that may reference it in conversation.
Produce a CONCISE summary (200-400 words) capturing the key concepts, plus a section map
of the main headings with a one-line snippet each.

Document title: {title}

Document content:
{content}

Respond as JSON ONLY:
{{"summary": "...", "sections": [{{"heading": "...", "snippet": "..."}}, ...]}}"""


def _get_llm():
    """Lazy LLM getter (patchable in tests)."""
    from app.llm.provider import get_llm
    return get_llm()


async def summarize_content(content: str, title: str) -> tuple[str, list[dict[str, Any]]]:
    """Return (summary, section_map). Degrades gracefully on parse failure."""
    truncated = content[:_MAX_CONTENT_CHARS]
    prompt = _SUMMARY_PROMPT.format(title=title, content=truncated)

    try:
        llm = _get_llm()
        response = await llm.ainvoke([{"role": "user", "content": prompt}])
        raw = response.content if hasattr(response, "content") else str(response)
    except Exception as e:
        logger.warning("Summarizer LLM call failed: %s", e)
        return _fallback_summary(content, title), []

    match = re.search(r"\{.*\}", raw, re.DOTALL)
    if not match:
        return _fallback_summary(content, title), []
    try:
        data = json.loads(match.group())
    except json.JSONDecodeError:
        return _fallback_summary(content, title), []

    summary = str(data.get("summary", "")).strip() or _fallback_summary(content, title)
    sections = data.get("sections", []) if isinstance(data.get("sections"), list) else []
    return summary, sections


def _fallback_summary(content: str, title: str) -> str:
    """First-paragraph fallback if the LLM call/parse fails."""
    first_para = content.strip().split("\n\n")[0][:400]
    return f"{title}: {first_para}"
```

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestSummarize -v` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/knowledge/summarize.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): LLM summarizer with JSON parse + fallback"
```

---

## Task 2.6: Document store CRUD + activation (`store.py`)

**Files:** Create `backend/app/knowledge/store.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Write failing store tests**

Append to `backend/tests/test_knowledge.py`:

```python
class TestKnowledgeStore:
    def test_create_and_get_document(self, tmp_db):
        from app.knowledge.store import create_document, get_document
        did = create_document(filename="a.pdf", title="A", doc_type="pdf", category="teaching", file_path="/tmp/a.pdf")
        doc = get_document(did)
        assert doc["title"] == "A"
        assert doc["status"] == "processing"

    def test_update_document_after_processing(self, tmp_db):
        from app.knowledge.store import create_document, update_document, get_document
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a.txt")
        update_document(did, content="c", summary="s", section_map=[{"heading": "H"}], char_count=2, status="ready")
        doc = get_document(did)
        assert doc["status"] == "ready"
        assert doc["summary"] == "s"
        assert doc["section_map"] == [{"heading": "H"}]

    def test_list_documents(self, tmp_db):
        from app.knowledge.store import create_document, list_documents
        create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        create_document(filename="b.txt", title="B", doc_type="txt", file_path="/tmp/b")
        assert len(list_documents()) == 2

    def test_delete_document_cascades_activation(self, tmp_db):
        from app.knowledge.store import (
            create_document, delete_document, set_active_documents, get_active_documents,
        )
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "summary"}])
        delete_document(did)
        assert get_active_documents("convA") == []   # cascade removed the activation

    def test_default_mode_by_category(self, tmp_db):
        from app.knowledge.store import create_document, default_retrieval_mode
        did_world = create_document(filename="w.txt", title="W", doc_type="txt", category="worldbuilding", file_path="/tmp/w")
        did_teach = create_document(filename="t.txt", title="T", doc_type="txt", category="teaching", file_path="/tmp/t")
        assert default_retrieval_mode(did_world) == "summary"
        assert default_retrieval_mode(did_teach) in ("full", "rag")  # Phase 3 picks; Phase 2 uses summary

    def test_set_and_get_active_documents(self, tmp_db):
        from app.knowledge.store import create_document, set_active_documents, get_active_documents
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "summary", "enabled": True}])
        active = get_active_documents("convA")
        assert active[0]["document_id"] == did
        assert active[0]["retrieval_mode"] == "summary"
```

- [ ] **Step 2: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestKnowledgeStore -v` → FAIL.

- [ ] **Step 3: Implement the store**

Create `backend/app/knowledge/store.py`:

```python
"""CRUD for documents and per-conversation activation."""

from __future__ import annotations

import json
import logging
from typing import Any

from app.memory.database import get_db
from app.memory.store import DEFAULT_USER_ID

logger = logging.getLogger(__name__)

# Default retrieval mode by document category.
# Phase 2 only INJECTS summary-mode docs; full/rag activate functionally in Phase 3.
_CATEGORY_DEFAULT_MODE = {
    "worldbuilding": "summary",
    "teaching": "full",     # downgraded to 'summary' at injection time until Phase 3
    "notes": "full",
    "other": "summary",
}


def create_document(
    filename: str,
    title: str,
    doc_type: str,
    category: str = "other",
    file_path: str = "",
    user_id: int = DEFAULT_USER_ID,
) -> int:
    db = get_db()
    cur = db.execute(
        """INSERT INTO documents (user_id, filename, title, doc_type, category, status, file_path)
           VALUES (?, ?, ?, ?, ?, 'processing', ?)""",
        (user_id, filename, title, doc_type, category, file_path),
    )
    db.commit()
    return cur.lastrowid


def get_document(document_id: int, user_id: int = DEFAULT_USER_ID) -> dict[str, Any] | None:
    db = get_db()
    row = db.query_one(
        """SELECT * FROM documents WHERE id=? AND user_id=?""",
        (document_id, user_id),
    )
    return _row_to_dict(row) if row else None


def list_documents(user_id: int = DEFAULT_USER_ID) -> list[dict[str, Any]]:
    db = get_db()
    rows = db.query_all(
        "SELECT * FROM documents WHERE user_id=? ORDER BY created_at DESC",
        (user_id,),
    )
    return [_row_to_dict(r) for r in rows]


def update_document(document_id: int, **fields: Any) -> None:
    """Update mutable columns. section_map accepts a list (JSON-encoded)."""
    allowed = {"content", "summary", "section_map", "chunk_count", "char_count", "status", "error", "title", "category"}
    sets: list[str] = []
    vals: list[Any] = []
    for k, v in fields.items():
        if k not in allowed:
            continue
        if k == "section_map" and isinstance(v, list):
            v = json.dumps(v, ensure_ascii=False)
        sets.append(f"{k} = ?")
        vals.append(v)
    if not sets:
        return
    vals.append(document_id)
    db = get_db()
    db.execute(f"UPDATE documents SET {', '.join(sets)} WHERE id=?", vals)
    db.commit()


def delete_document(document_id: int, user_id: int = DEFAULT_USER_ID) -> bool:
    db = get_db()
    cur = db.execute("DELETE FROM documents WHERE id=? AND user_id=?", (document_id, user_id))
    db.commit()
    return cur.rowcount > 0


def default_retrieval_mode(document_id: int) -> str:
    db = get_db()
    row = db.query_one("SELECT category FROM documents WHERE id=?", (document_id,))
    category = row["category"] if row else "other"
    return _CATEGORY_DEFAULT_MODE.get(category, "summary")


# ── Per-conversation activation ──────────────────────────────────────────────


def set_active_documents(
    conversation_id: str,
    selections: list[dict[str, Any]],
    user_id: int = DEFAULT_USER_ID,
) -> None:
    """Replace the active set for a conversation.

    selections: [{"document_id": int, "retrieval_mode": str, "enabled": bool}, ...]
    """
    db = get_db()
    db.execute("DELETE FROM conversation_documents WHERE conversation_id=?", (conversation_id,))
    for sel in selections:
        db.execute(
            """INSERT INTO conversation_documents (conversation_id, document_id, retrieval_mode, enabled)
               VALUES (?, ?, ?, ?)""",
            (
                conversation_id,
                sel["document_id"],
                sel.get("retrieval_mode", "summary"),
                1 if sel.get("enabled", True) else 0,
            ),
        )
    db.commit()


def get_active_documents(conversation_id: str) -> list[dict[str, Any]]:
    db = get_db()
    rows = db.query_all(
        """SELECT cd.document_id, cd.retrieval_mode, cd.enabled, d.status
           FROM conversation_documents cd
           JOIN documents d ON d.id = cd.document_id
           WHERE cd.conversation_id=? AND cd.enabled=1""",
        (conversation_id,),
    )
    return [
        {"document_id": r["document_id"], "retrieval_mode": r["retrieval_mode"], "enabled": bool(r["enabled"])}
        for r in rows
    ]


def _row_to_dict(row) -> dict[str, Any]:
    d = dict(row)
    raw = d.get("section_map")
    if isinstance(raw, str) and raw:
        try:
            d["section_map"] = json.loads(raw)
        except json.JSONDecodeError:
            d["section_map"] = []
    elif d.get("section_map") is None:
        d["section_map"] = []
    return d
```

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestKnowledgeStore -v` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/knowledge/store.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): document CRUD + per-conversation activation"
```

---

## Task 2.7: Processing pipeline (`pipeline.py`)

**Files:** Create `backend/app/knowledge/pipeline.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Write failing test**

Append to `backend/tests/test_knowledge.py`:

```python
class TestPipeline:
    @pytest.mark.asyncio
    async def test_process_document_happy_path(self, tmp_db, tmp_path, monkeypatch):
        from app.knowledge import pipeline as pl
        from app.knowledge.store import create_document, get_document

        f = tmp_path / "n.txt"
        f.write_text("Some content to summarize.", encoding="utf-8")
        did = create_document(filename="n.txt", title="N", doc_type="txt", file_path=str(f))

        async def fake_summ(content, title):
            return "SUM", [{"heading": "H", "snippet": "s"}]
        monkeypatch.setattr(pl, "summarize_content", fake_summ)

        await pl.process_document(did)
        doc = get_document(did)
        assert doc["status"] == "ready"
        assert doc["summary"] == "SUM"
        assert doc["char_count"] > 0

    @pytest.mark.asyncio
    async def test_process_document_marks_failed(self, tmp_db, monkeypatch):
        from app.knowledge import pipeline as pl
        from app.knowledge.store import create_document, get_document

        did = create_document(filename="x.txt", title="X", doc_type="txt", file_path="/nonexistent/x.txt")
        await pl.process_document(did)
        doc = get_document(did)
        assert doc["status"] == "failed"
        assert doc["error"]  # non-empty
```

- [ ] **Step 2: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestPipeline -v` → FAIL.

- [ ] **Step 3: Implement the pipeline**

Create `backend/app/knowledge/pipeline.py`:

```python
"""Background document processing: extract → summarize → store."""

from __future__ import annotations

import logging

from app.knowledge.extract import extract_text
from app.knowledge.summarize import summarize_content
from app.knowledge.store import get_document, update_document

logger = logging.getLogger(__name__)


async def process_document(document_id: int) -> None:
    """Extract text, summarize, and mark the document ready (or failed)."""
    doc = get_document(document_id)
    if not doc:
        logger.warning("process_document: document %s not found", document_id)
        return

    try:
        content, section_map = extract_text(doc["file_path"], doc["doc_type"])
        if len(content.strip()) < 50:
            raise ValueError("Extracted text too short (possible empty/scan-only document)")
        summary, summary_sections = await summarize_content(content, doc["title"])
        sections = summary_sections or section_map
        update_document(
            document_id,
            content=content,
            summary=summary,
            section_map=sections,
            char_count=len(content),
            status="ready",
        )
        logger.info("Document %s processed (%d chars)", document_id, len(content))
    except Exception as e:
        logger.error("Document %s processing failed: %s", document_id, e, exc_info=True)
        update_document(document_id, status="failed", error=str(e))
```

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestPipeline -v` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/knowledge/pipeline.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): background processing pipeline"
```

---

## Task 2.8: Upload + library REST endpoints

**Files:** Modify `backend/app/main.py`; test in `backend/tests/test_knowledge.py`

> Handlers are tested by calling them directly. For upload we pass a tiny fake `UploadFile`.

- [ ] **Step 1: Write failing endpoint tests**

Append to `backend/tests/test_knowledge.py`:

```python
class FakeUploadFile:
    def __init__(self, filename: str, data: bytes):
        self.filename = filename
        self._data = data
    async def read(self):
        return self._data


class TestDocumentEndpoints:
    @pytest.mark.asyncio
    async def test_upload_creates_processing_doc(self, tmp_db, tmp_path, monkeypatch):
        from app.main import upload_document, list_documents_endpoint
        # Avoid real background processing in this test
        async def noop(doc_id):
            pass
        monkeypatch.setattr("app.main.process_document", noop, raising=False)
        # If process_document is imported under a different path, patch app.knowledge.pipeline too
        import app.knowledge.pipeline as pl
        monkeypatch.setattr(pl, "process_document", noop)

        f = FakeUploadFile("notes.txt", b"hello world")
        res = await upload_document(f)
        assert res["status"] == "uploaded"
        listing = await list_documents_endpoint()
        assert any(d["filename"] == "notes.txt" for d in listing["documents"])

    @pytest.mark.asyncio
    async def test_upload_rejects_bad_type(self, tmp_db):
        from app.main import upload_document
        from fastapi.responses import JSONResponse
        res = await upload_document(FakeUploadFile("x.xyz", b"data"))
        assert isinstance(res, JSONResponse) and res.status_code == 400

    @pytest.mark.asyncio
    async def test_delete_endpoint(self, tmp_db):
        from app.knowledge.store import create_document
        from app.main import delete_document_endpoint, list_documents_endpoint
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        await delete_document_endpoint(did)
        listing = await list_documents_endpoint()
        assert listing["documents"] == []
```

- [ ] **Step 2: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestDocumentEndpoints -v` → FAIL.

- [ ] **Step 3: Add the endpoints**

In `backend/app/main.py`, import at top (near other imports):

```python
from app.knowledge.pipeline import process_document
from app.knowledge import store as knowledge_store
```

Add these endpoints before `@app.websocket("/ws")`:

```python
# ── Document endpoints ───────────────────────────────────────────────────────

UPLOAD_DIR = Path(__file__).parent.parent / "data" / "uploads"
ALLOWED_DOC_TYPES = {"pdf", "docx", "txt", "md"}
MAX_UPLOAD_BYTES = 20 * 1024 * 1024   # 20 MB


@app.post("/documents")
async def upload_document(file: UploadFile) -> dict:
    """Upload a document; extraction+summarization run as a background task."""
    import re
    from fastapi.responses import JSONResponse

    if not file.filename:
        return JSONResponse(status_code=400, content={"detail": "Filename required"})
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in ALLOWED_DOC_TYPES:
        return JSONResponse(status_code=400, content={"detail": f"Unsupported type: {ext}"})

    title = Path(file.filename).stem
    did = knowledge_store.create_document(
        filename=file.filename, title=title, doc_type=ext, category="other",
    )
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^\w.\-]", "_", file.filename)
    dest = UPLOAD_DIR / f"{did}_{safe}"
    contents = await file.read()
    if len(contents) > MAX_UPLOAD_BYTES:
        knowledge_store.delete_document(did)
        return JSONResponse(status_code=413, content={"detail": "File too large (max 20 MB)"})
    dest.write_bytes(contents)
    knowledge_store.update_document(did, file_path=str(dest))

    # Fire-and-forget processing (non-blocking)
    import asyncio
    asyncio.create_task(process_document(did))

    return {"status": "uploaded", "id": did, "filename": file.filename, "title": title}


@app.get("/documents")
async def list_documents_endpoint() -> dict:
    return {"documents": [d for d in knowledge_store.list_documents()]}


@app.get("/documents/{document_id}")
async def get_document_endpoint(document_id: int) -> dict:
    from fastapi.responses import JSONResponse
    doc = knowledge_store.get_document(document_id)
    if not doc:
        return JSONResponse(status_code=404, content={"detail": "Not found"})
    return doc


@app.delete("/documents/{document_id}")
async def delete_document_endpoint(document_id: int) -> dict:
    knowledge_store.delete_document(document_id)
    return {"status": "deleted", "id": document_id}


@app.put("/conversations/{conversation_id}/documents")
async def set_active_documents_endpoint(conversation_id: str, body: dict) -> dict:
    """Body: {"selections": [{"document_id":1,"retrieval_mode":"summary","enabled":true}, ...]}"""
    selections = body.get("selections", [])
    knowledge_store.set_active_documents(conversation_id, selections)
    return {"status": "saved", "active": knowledge_store.get_active_documents(conversation_id)}


@app.get("/conversations/{conversation_id}/documents")
async def get_active_documents_endpoint(conversation_id: str) -> dict:
    return {"active": knowledge_store.get_active_documents(conversation_id)}
```

Ensure `from pathlib import Path` and `from fastapi import UploadFile` are imported (UploadFile already is).

- [ ] **Step 4: Run endpoint tests to verify pass**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestDocumentEndpoints -v` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/main.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): upload + library + activation endpoints"
```

---

## Task 2.9: Inject summary-mode docs into the system prompt

**Files:**
- Modify: `backend/app/context/assemble.py` (no change needed — `stable_extra` already exists)
- Create: `backend/app/knowledge/prompt.py` (builds the stable-extra block from active summary docs)
- Modify: `backend/app/websocket.py` (`handle_text_chat`)
- Test: `backend/tests/test_knowledge.py`

- [ ] **Step 1: Write failing test for the summary block builder**

Append to `backend/tests/test_knowledge.py`:

```python
class TestSummaryBlock:
    def test_builds_block_from_active_summaries(self, tmp_db):
        from app.knowledge.store import create_document, update_document, set_active_documents
        from app.knowledge.prompt import build_summary_block
        did = create_document(filename="a.txt", title="Algorithms", doc_type="txt", category="teaching", file_path="/tmp/a")
        update_document(did, summary="Greedy algorithms pick locally optimal steps.", status="ready")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "summary"}])
        block = build_summary_block("convA")
        assert "Algorithms" in block
        assert "Greedy algorithms" in block

    def test_empty_when_nothing_ready(self, tmp_db):
        from app.knowledge.prompt import build_summary_block
        assert build_summary_block("convA") == ""
```

- [ ] **Step 2: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestSummaryBlock -v` → FAIL.

- [ ] **Step 3: Create the block builder**

Create `backend/app/knowledge/prompt.py`:

```python
"""Build the stable-extra prompt block from active summary-mode documents."""

from __future__ import annotations

import json
import logging

from app.memory.database import get_db

logger = logging.getLogger(__name__)


def build_summary_block(conversation_id: str) -> str:
    """Return a '## Reference Knowledge' block from active summary-mode docs.

    Only docs with status='ready' and a non-empty summary are included.
    Returns '' if there is nothing to inject. (full/rag modes are Phase 3.)
    """
    db = get_db()
    rows = db.query_all(
        """SELECT d.title, d.summary
           FROM conversation_documents cd
           JOIN documents d ON d.id = cd.document_id
           WHERE cd.conversation_id=? AND cd.enabled=1
             AND cd.retrieval_mode='summary'
             AND d.status='ready' AND d.summary IS NOT NULL AND d.summary != ''""",
        (conversation_id,),
    )
    if not rows:
        return ""
    lines = ["\n## Reference Knowledge (from your documents)"]
    for r in rows:
        lines.append(f"### {r['title']}\n{r['summary']}")
    lines.append("\nDraw on this knowledge when relevant. Quote naturally; don't dump it.")
    return "\n".join(lines) + "\n"
```

- [ ] **Step 4: Run tests to verify pass**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestSummaryBlock -v` → PASS.

- [ ] **Step 5: Wire into handle_text_chat**

In `backend/app/websocket.py` `handle_text_chat`, update the assembly block (from Phase 1) to pass `stable_extra`:

```python
from app.knowledge.prompt import build_summary_block
from app.context.assemble import assemble_system_prompt
from app.memory.user_info import format_user_info_block, get_effective_user_info

character_prompt = build_system_prompt(
    character, palette=session.vrm_palette, has_wink=session.vrm_has_wink,
)
timer.mark("build_prompt")

user_info_text = format_user_info_block(
    get_effective_user_info(session.session_id, session.user_id),
    character_name=character.name,
)
timer.mark("user_info_load")

summary_block = build_summary_block(session.session_id)
timer.mark("knowledge_load")

memory_text = get_memory_prompt_text(
    user_message, session.user_id, character_name=character.name,
)
timer.mark("memory_inject")

system_prompt = assemble_system_prompt(
    character_prompt=character_prompt,
    user_info_block=user_info_text,
    stable_extra=summary_block,      # ← NEW: summary-mode docs
    memory_block=memory_text,
)
```

- [ ] **Step 6: Run full suite + manual smoke**

Run: `cd backend && uv run pytest -q` → all pass.

Manual: upload a short TXT, wait for `status=ready`, `PUT /conversations/{id}/documents` to activate it (`summary`), then chat about its topic — confirm the character references it.

- [ ] **Step 7: Commit**

```bash
git add backend/app/knowledge/prompt.py backend/app/websocket.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): inject summary-mode docs into stable prefix"
```

---

## Task 2.10: Frontend — Documents tab

**Files:**
- Create: `frontend/src/hooks/useDocuments.ts`
- Create: `frontend/src/components/DocumentsTab.tsx`
- Modify: `frontend/src/components/KnowledgePanel.tsx`
- Modify: `frontend/src/styles/knowledge.css`

- [ ] **Step 1: Create the documents hook**

Create `frontend/src/hooks/useDocuments.ts` (mirror the `apiBase` import from `useModels.ts`):

```ts
import { useState, useEffect, useCallback } from "react";
import { apiBase } from "../lib/api"; // <-- match useModels.ts

export interface DocItem {
  id: number;
  filename: string;
  title: string;
  doc_type: string;
  category: string;
  summary: string;
  status: "processing" | "ready" | "failed";
  error?: string;
  created_at: string;
}

export interface ActiveSel {
  document_id: number;
  retrieval_mode: "summary" | "full" | "rag";
  enabled: boolean;
}

export function useDocuments(conversationId: string | null) {
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [active, setActive] = useState<ActiveSel[]>([]);

  const load = useCallback(async () => {
    const lib = await fetch(`${apiBase}/documents`).then((r) => r.json());
    setDocs(lib.documents ?? []);
    if (conversationId) {
      const a = await fetch(`${apiBase}/conversations/${conversationId}/documents`).then((r) => r.json());
      setActive(a.active ?? []);
    } else {
      setActive([]);
    }
  }, [conversationId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while any doc is still processing
  useEffect(() => {
    if (!docs.some((d) => d.status === "processing")) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [docs, load]);

  const upload = useCallback(async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    await fetch(`${apiBase}/documents`, { method: "POST", body: form });
    await load();
  }, [load]);

  const remove = useCallback(async (id: number) => {
    await fetch(`${apiBase}/documents/${id}`, { method: "DELETE" });
    await load();
  }, [load]);

  const setActiveSelections = useCallback(async (selections: ActiveSel[]) => {
    if (!conversationId) return;
    await fetch(`${apiBase}/conversations/${conversationId}/documents`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selections }),
    });
    await load();
  }, [conversationId, load]);

  return { docs, active, upload, remove, setActiveSelections, reload: load };
}
```

- [ ] **Step 2: Create the Documents tab component**

Create `frontend/src/components/DocumentsTab.tsx`:
- An upload dropzone (`<input type="file" accept=".pdf,.docx,.txt,.md" />`) calling `upload(file)`.
- A library list: each doc shows title, type badge, status (processing spinner / ready / failed w/ error), and a per-conversation **active** checkbox + **mode** `<select>`. In Phase 2, only `summary` is functional — render `full`/`rag` options disabled with a "Phase 3" hint.
- Checking the active box calls `setActiveSelections(...)` with the full current selections (enabled docs + their modes).
- A delete button per doc.

Read `conversationId` from props. If null (no active conversation), show a hint "Start or open a conversation to select documents."

- [ ] **Step 3: Enable the tab in the panel**

In `frontend/src/components/KnowledgePanel.tsx`, remove the `disabled` on the Documents tab and render `<DocumentsTab conversationId={conversationId} />` instead of the placeholder:

```tsx
{tab === "documents" && <DocumentsTab conversationId={conversationId} />}
```

Add the import: `import { DocumentsTab } from "./DocumentsTab";` and `import { useDocuments } from "../hooks/useDocuments";` as needed (DocumentsTab owns its own hook).

- [ ] **Step 4: Add styles**

Append document-specific classes (`.doc-item`, `.doc-status`, `.doc-mode-select`, `.upload-dropzone`) to `frontend/src/styles/knowledge.css`, reusing theme variables.

- [ ] **Step 5: Type-check + manual verify**

Run: `cd frontend && npx tsc --noEmit` → clean.

Manual: open 🧠 Knowledge → Documents, upload a small TXT, watch status go processing→ready, tick it active, chat about its content — the character references it. Untick → it no longer does.

- [ ] **Step 6: Commit**

```bash
git add frontend/src/hooks/useDocuments.ts frontend/src/components/DocumentsTab.tsx frontend/src/components/KnowledgePanel.tsx frontend/src/styles/knowledge.css
git commit -m "feat(frontend): Documents tab — upload, library, per-conversation activation"
```

---

## Phase 2 Done — Definition of Done

- `documents` + `conversation_documents` tables exist.
- Upload (PDF/DOCX/TXT/MD) → background extract → LLM summary → `status=ready` (or `failed`).
- Per-conversation activation; `summary` mode injects doc summaries into the stable prefix via `assemble_system_prompt(stable_extra=...)`.
- REST: `/documents` (POST/GET), `/documents/{id}` (GET/DELETE), `/conversations/{id}/documents` (PUT/GET).
- Frontend Documents tab: upload, status polling, per-convo toggle, summary-mode select, delete.
- `cd backend && uv run pytest -q` green; `cd frontend && npx tsc --noEmit` clean.

**Coming in Phase 3 (separate plan):** Gemini embeddings + `document_chunks`; `full` mode (stuff + cache + budget guard + pre-warm); `rag` mode (eager + multi-query); `prefix_dirty` + template/model-bridge fillers; response-style (`detailed`) + no-symbol teaching instruction; `conversation_settings` table.

Update `CLAUDE.md` (Documentation + Change Log) after the final commit of this phase.
