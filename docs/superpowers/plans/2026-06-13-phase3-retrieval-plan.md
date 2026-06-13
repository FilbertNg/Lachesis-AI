# Phase 3 — Retrieval, Modes, Fillers & Teaching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the document-knowledge system: Gemini embeddings + chunked retrieval (`rag` mode), full-document stuffing with a context budget (`full` mode), latency-masking fillers (template on cache-cold turns, model-led bridge on warm turns), and a per-conversation response style with natural-language, no-symbol teaching.

**Architecture:** Adds `document_chunks` + `conversation_settings` tables. New `app/knowledge/embeddings.py` (Gemini embeddings, lazy local fallback, summary-only degradation), `app/knowledge/retriever.py` (eager multi-query cosine retrieval + relevance gate), `app/knowledge/budget.py` (context-budget guard for `full` mode), `app/conversation/fillers.py` (per-character filler pool + bridge instruction). The Phase 2 pipeline gains chunk+embed steps. `handle_text_chat` now builds full `stable_extra` (full docs + summary docs, budget-guarded) and `dynamic_extra` (rag chunks), tracks `prefix_dirty` on `SessionState`, and emits a filler on cold turns.

**Tech Stack:** Python 3.13, `langchain-google-genai` (already a dep — Gemini embeddings), numpy (cosine), FastAPI, SQLite. Optional `sentence-transformers` for offline fallback. React + TS frontend.

**READ FIRST (cold-start agent):**
1. **Spec:** `docs/superpowers/specs/2026-06-13-user-info-and-document-knowledge-design.md` — "Document Knowledge Pipeline" (retrieval modes, multi-query, budget guard, pre-warm), "Fillers", "Response Style & Teaching Instruction", "Caching strategy".
2. **Phases 1 & 2 must be complete:** `app/context/assemble.py` (`assemble_system_prompt` with `stable_extra`/`dynamic_extra`), `app/knowledge/{extract,summarize,store,pipeline,prompt}.py`, the `documents`/`conversation_documents` tables, the Knowledge panel.
3. **Prompt site:** `backend/app/websocket.py` `handle_text_chat` (assembly block), and `backend/app/llm/prompt.py` `PROMPT_TEMPLATE` (has a hardcoded "Keep responses concise (2-4 sentences typically)" line we will relocate).
4. **Sentence/router pipeline:** `backend/app/websocket.py` `_dispatch_sentences` + `SentenceRouter` (a filler is just a `ParsedSentence` dispatched before the LLM stream). Read `backend/app/llm/parser.py` for the `ParsedSentence` shape.

**Scope of THIS phase:** embeddings, `full` + `rag` modes, fillers, response-style + teaching instruction. After this, all spec features are implemented.

---

## File Structure (this phase)

| File | Responsibility | Action |
|------|----------------|--------|
| `backend/app/memory/database.py` | Add `document_chunks` + `conversation_settings` tables | Modify |
| `backend/app/knowledge/embeddings.py` | Embed text (Gemini → optional local → raise) | Create |
| `backend/app/knowledge/chunk.py` | Chunk extracted text (~500 tok, overlap) | Create |
| `backend/app/knowledge/pipeline.py` | Add chunk+embed steps | Modify |
| `backend/app/knowledge/store.py` | Chunk store + activation mode helpers | Modify |
| `backend/app/knowledge/retriever.py` | Eager multi-query cosine retrieval + threshold | Create |
| `backend/app/knowledge/budget.py` | Context-budget guard for `full` mode | Create |
| `backend/app/knowledge/prompt.py` | `build_full_block` + (extend) `build_summary_block` | Modify |
| `backend/app/conversation/__init__.py` | Package marker | Create |
| `backend/app/conversation/fillers.py` | Filler pool + bridge instruction + picker | Create |
| `backend/app/conversation/settings.py` | `conversation_settings` store (response_style) | Create |
| `backend/app/llm/prompt.py` | Remove hardcoded conciseness line | Modify |
| `backend/app/websocket.py` | `prefix_dirty` + full/rag/fillers/response-style wiring | Modify |
| `backend/app/main.py` | settings endpoint | Modify |
| `backend/tests/test_knowledge.py` | embeddings/chunk/retriever/budget tests | Modify |
| `backend/tests/test_fillers.py` | filler + bridge tests | Create |
| `frontend/src/components/DocumentsTab.tsx` | Enable full/rag mode options | Modify |
| `frontend/src/components/KnowledgePanel.tsx` | Response-style selector | Modify |

---

## Task 3.1: DB schema — `document_chunks` + `conversation_settings`

**Files:** Modify `backend/app/memory/database.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Add tables** to `_SCHEMA_SQL` (after the `conversation_documents` block):

```sql
-- Embedded chunks for rag retrieval
CREATE TABLE IF NOT EXISTS document_chunks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    text        TEXT NOT NULL,
    embedding   TEXT,                           -- JSON array of floats
    UNIQUE(document_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id);

-- Per-conversation settings (response style, etc.)
CREATE TABLE IF NOT EXISTS conversation_settings (
    conversation_id TEXT NOT NULL,
    setting_key     TEXT NOT NULL,
    setting_value   TEXT NOT NULL,
    PRIMARY KEY (conversation_id, setting_key)
);
```

- [ ] **Step 2: Test + commit**

Append to `backend/tests/test_knowledge.py`:

```python
class TestPhase3Schema:
    def test_document_chunks_table(self, tmp_db):
        from app.memory.database import get_db
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(document_chunks)")}
        for c in ("id", "document_id", "chunk_index", "text", "embedding"):
            assert c in cols

    def test_conversation_settings_table(self, tmp_db):
        from app.memory.database import get_db
        cols = {r["name"] for r in get_db().query_all("PRAGMA table_info(conversation_settings)")}
        for c in ("conversation_id", "setting_key", "setting_value"):
            assert c in cols
```

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestPhase3Schema -v` → PASS.

```bash
git add backend/app/memory/database.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): document_chunks + conversation_settings tables"
```

---

## Task 3.2: Embeddings module (Gemini, with verification)

**Files:** Create `backend/app/knowledge/embeddings.py`; test in `backend/tests/test_knowledge.py`

> **The user explicitly asked to be told whether Gemini embeddings work on the free tier.** Task 3.2 Step 6 runs a live check and records the result — surface it in your final report and in the commit message.

- [ ] **Step 1: Ensure numpy is available**

Run: `cd backend && uv run python -c "import numpy; print(numpy.__version__)"`
If it errors: `cd backend && uv add numpy`.

- [ ] **Step 2: Write failing tests**

Append to `backend/tests/test_knowledge.py`:

```python
class TestEmbeddings:
    def test_embed_text_returns_float_vector(self, monkeypatch):
        from app.knowledge import embeddings as emb
        monkeypatch.setattr(emb, "_embed_via_gemini", lambda texts: [[0.1, 0.2, 0.3]] * len(texts))
        vec = emb.embed_text("hello")
        assert isinstance(vec, list) and all(isinstance(x, float) for x in vec)

    def test_embed_batch_returns_one_per_input(self, monkeypatch):
        from app.knowledge import embeddings as emb
        monkeypatch.setattr(emb, "_embed_via_gemini", lambda texts: [[0.0] * 4 for _ in texts])
        out = emb.embed_texts(["a", "b", "c"])
        assert len(out) == 3

    def test_cosine_similarity(self):
        from app.knowledge.embeddings import cosine_similarity
        assert cosine_similarity([1, 0, 0], [1, 0, 0]) > 0.999
        assert cosine_similarity([1, 0, 0], [0, 1, 0]) < 0.01
```

- [ ] **Step 3: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestEmbeddings -v` → FAIL.

- [ ] **Step 4: Implement the embeddings module**

Create `backend/app/knowledge/embeddings.py`:

```python
"""Text embeddings: Gemini primary, optional local fallback, else raise.

Gemini embedding is verified at first use; on failure we try a local
sentence-transformers model (if installed), then raise so callers can
degrade to summary-only.
"""

from __future__ import annotations

import logging
import os
from typing import Any

logger = logging.getLogger(__name__)

GEMINI_EMBED_MODEL = "gemini-embedding-001"
_embedding_backend: str | None = None  # cached decision: "gemini" | "local"


def _embed_via_gemini(texts: list[str]) -> list[list[float]]:
    """Embed a batch via langchain-google-genai. Raises on failure."""
    from langchain_google_genai import GoogleGenerativeAIEmbeddings

    emb = GoogleGenerativeAIEmbeddings(
        model=f"models/{GEMINI_EMBED_MODEL}",
        google_api_key=os.getenv("GOOGLE_API_KEY"),
    )
    # embed_documents returns one vector per input
    return [list(map(float, v)) for v in emb.embed_documents(texts)]


def _embed_via_local(texts: list[str]) -> list[list[float]]:
    """Optional offline fallback. Only used if sentence-transformers installed."""
    from sentence_transformers import SentenceTransformer  # type: ignore

    model = SentenceTransformer("all-MiniLM-L6-v2")
    return [list(map(float, v)) for v in model.encode(texts).tolist()]


def _embed_batch(texts: list[str]) -> list[list[float]]:
    """Embed with cached backend selection. Raises if no backend works."""
    global _embedding_backend
    if _embedding_backend is None or _embedding_backend == "gemini":
        try:
            vecs = _embed_via_gemini(texts)
            _embedding_backend = "gemini"
            return vecs
        except Exception as e:
            logger.warning("Gemini embedding failed (%s); trying local fallback", e)
            _embedding_backend = "local-attempt"
    if _embedding_backend in ("local", "local-attempt"):
        try:
            vecs = _embed_via_local(texts)
            _embedding_backend = "local"
            return vecs
        except Exception as e:
            logger.error("Local embedding unavailable: %s", e)
            _embedding_backend = None
    raise RuntimeError("No embedding backend available (Gemini failed and no local model)")


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts:
        return []
    return _embed_batch(texts)


def embed_text(text: str) -> list[float]:
    return embed_texts([text])[0]


def cosine_similarity(a: list[float], b: list[float]) -> float:
    import numpy as np

    va, vb = np.array(a), np.array(b)
    na, nb = np.linalg.norm(va), np.linalg.norm(vb)
    if na == 0 or nb == 0:
        return 0.0
    return float(np.dot(va, vb) / (na * nb))
```

- [ ] **Step 5: Run tests to verify pass**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestEmbeddings -v` → PASS.

- [ ] **Step 6: Live free-tier verification (report the result to the user)**

Run:

```bash
cd backend && uv run python -c "
import os
from app.knowledge.embeddings import embed_text
try:
    v = embed_text('greedy algorithm')
    print(f'GEMINI_EMBED_OK dim={len(v)} model=gemini-embedding-001')
except Exception as e:
    print(f'GEMINI_EMBED_FAIL {type(e).__name__}: {e}')
"
```

Record the printed line (`GEMINI_EMBED_OK ...` or `GEMINI_EMBED_FAIL ...`) — this is the answer to the user's question. Put it in the commit message.

- [ ] **Step 7: Commit**

```bash
git add backend/app/knowledge/embeddings.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): Gemini embeddings (verify: <paste OK/FAIL line here>)"
```

---

## Task 3.3: Chunker

**Files:** Create `backend/app/knowledge/chunk.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Failing test**

Append:

```python
class TestChunker:
    def test_chunks_respect_target_size(self):
        from app.knowledge.chunk import chunk_text
        text = ("Sentence one. " * 200)   # ~1800 words
        chunks = chunk_text(text, target_words=100, overlap_words=20)
        assert len(chunks) > 1
        assert all(len(c.split()) <= 140 for c in chunks)   # target + overlap slack

    def test_short_text_one_chunk(self):
        from app.knowledge.chunk import chunk_text
        assert chunk_text("short text", target_words=100) == ["short text"]

    def test_empty_returns_empty(self):
        from app.knowledge.chunk import chunk_text
        assert chunk_text("") == []
```

- [ ] **Step 2: Implement**

Create `backend/app/knowledge/chunk.py`:

```python
"""Split extracted text into overlapping word chunks for embedding."""

from __future__ import annotations


def chunk_text(text: str, target_words: int = 500, overlap_words: int = 75) -> list[str]:
    """Word-based chunking with overlap. Returns [] for empty input."""
    words = text.split()
    if not words:
        return []
    chunks: list[str] = []
    step = max(1, target_words - overlap_words)
    for start in range(0, len(words), step):
        chunk = words[start : start + target_words]
        chunks.append(" ".join(chunk))
        if start + target_words >= len(words):
            break
    return chunks
```

- [ ] **Step 3: Run + commit**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestChunker -v` → PASS.

```bash
git add backend/app/knowledge/chunk.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): word-based overlapping chunker"
```

---

## Task 3.4: Chunk store + extend pipeline to chunk & embed

**Files:** Modify `backend/app/knowledge/store.py`; Modify `backend/app/knowledge/pipeline.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Add chunk store functions** to `backend/app/knowledge/store.py`:

```python
# ── Document chunks ──────────────────────────────────────────────────────────


def store_chunks(document_id: int, chunks: list[str], embeddings: list[list[float]] | None = None) -> None:
    """Replace a document's chunks (and optional embeddings)."""
    db = get_db()
    db.execute("DELETE FROM document_chunks WHERE document_id=?", (document_id,))
    for i, text in enumerate(chunks):
        emb = None
        if embeddings and i < len(embeddings):
            import json as _json
            emb = _json.dumps(embeddings[i])
        db.execute(
            """INSERT INTO document_chunks (document_id, chunk_index, text, embedding)
               VALUES (?, ?, ?, ?)""",
            (document_id, i, text, emb),
        )
    update_document(document_id, chunk_count=len(chunks))
    db.commit()


def get_chunks(document_ids: list[int]) -> list[dict]:
    """Return chunks (with embeddings) for the given docs, for retrieval."""
    if not document_ids:
        return []
    db = get_db()
    placeholders = ",".join("?" * len(document_ids))
    rows = db.query_all(
        f"""SELECT id, document_id, chunk_index, text, embedding
            FROM document_chunks
            WHERE document_id IN ({placeholders})
              AND embedding IS NOT NULL""",
        tuple(document_ids),
    )
    import json as _json
    out = []
    for r in rows:
        try:
            emb = _json.loads(r["embedding"]) if r["embedding"] else None
        except _json.JSONDecodeError:
            emb = None
        out.append({"id": r["id"], "document_id": r["document_id"], "text": r["text"], "embedding": emb})
    return out


def get_document_content(document_id: int) -> str:
    """Full extracted content for `full`-mode stuffing."""
    db = get_db()
    row = db.query_one("SELECT content FROM documents WHERE id=?", (document_id,))
    return row["content"] if row else ""
```

- [ ] **Step 2: Extend the pipeline** — in `backend/app/knowledge/pipeline.py`, after the summary succeeds, chunk + embed. Replace the success branch:

```python
        summary, summary_sections = await summarize_content(content, doc["title"])
        sections = summary_sections or section_map

        # Chunk + embed (best-effort; rag mode degrades to summary-only if this fails)
        from app.knowledge.chunk import chunk_text
        chunks = chunk_text(content)
        embeddings = None
        if chunks:
            try:
                from app.knowledge.embeddings import embed_texts
                embeddings = embed_texts(chunks)
            except Exception as e:
                logger.warning("Embedding failed for doc %s — rag disabled, summary-only: %s", document_id, e)
                embeddings = None

        from app.knowledge.store import store_chunks
        store_chunks(document_id, chunks, embeddings)

        update_document(
            document_id,
            content=content,
            summary=summary,
            section_map=sections,
            char_count=len(content),
            status="ready",
        )
```

- [ ] **Step 3: Test** — append:

```python
class TestChunkStore:
    def test_store_and_get_chunks(self, tmp_db):
        from app.knowledge.store import create_document, store_chunks, get_chunks
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        store_chunks(did, ["one", "two"], [[0.1, 0.2], [0.3, 0.4]])
        chunks = get_chunks([did])
        assert len(chunks) == 2
        assert chunks[0]["embedding"] == [0.1, 0.2]
```

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestChunkStore -v` → PASS.

> **Update the Phase 2 pipeline test too:** `TestPipeline.test_process_document_happy_path` (in the same file) now reaches the embedding step. Add a monkeypatch so it doesn't make a real network call:

```python
        # inside test_process_document_happy_path, alongside fake_summ:
        from app.knowledge import pipeline as pl
        monkeypatch.setattr(pl, "embed_texts", lambda texts: [[0.1] * 8 for _ in texts])
```

Re-run: `cd backend && uv run pytest tests/test_knowledge.py -v` → all green (incl. the updated Phase 2 pipeline test).

- [ ] **Step 4: Commit**

```bash
git add backend/app/knowledge/store.py backend/app/knowledge/pipeline.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): chunk + embed documents in pipeline"
```

---

## Task 3.5: Retriever (eager, multi-query, threshold)

**Files:** Create `backend/app/knowledge/retriever.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Failing test**

Append:

```python
class TestRetriever:
    def test_retrieve_ranks_relevant_chunk_first(self, tmp_db, monkeypatch):
        from app.knowledge import retriever as rt
        from app.knowledge.store import create_document, store_chunks, set_active_documents

        did = create_document(filename="a.txt", title="Algorithms", doc_type="txt", category="teaching", file_path="/tmp/a")
        # query embedding ~ chunk0 embedding (high sim); chunk1 orthogonal
        store_chunks(did, ["greedy picks local optimum", "cooking ramen recipe"],
                     [[1.0, 0.0], [0.0, 1.0]])
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "rag"}])

        # stub embed_texts: query "greedy" embeds near [1,0]
        monkeypatch.setattr(rt, "embed_texts", lambda texts: [[0.99, 0.01]] * len(texts))
        hits = rt.retrieve("convA", "explain greedy")
        assert hits and "greedy" in hits[0]["text"]

    def test_below_threshold_returns_empty(self, tmp_db, monkeypatch):
        from app.knowledge import retriever as rt
        from app.knowledge.store import create_document, store_chunks, set_active_documents
        did = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        store_chunks(did, ["unrelated"], [[1.0, 0.0]])
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "rag"}])
        monkeypatch.setattr(rt, "embed_texts", lambda texts: [[0.0, 1.0]])   # orthogonal
        assert rt.retrieve("convA", "hello", threshold=0.9) == []
```

- [ ] **Step 2: Implement**

Create `backend/app/knowledge/retriever.py`:

```python
"""Eager retrieval over active rag-mode documents.

Multi-query: the original message plus a keyword-stripped variant are both
embedded; hits are unioned by chunk id, scored by max similarity, and filtered
by a relevance threshold. No LLM round-trip — runs before generation.
"""

from __future__ import annotations

import logging
import re

from app.knowledge.embeddings import cosine_similarity, embed_texts
from app.knowledge.store import get_chunks
from app.memory.database import get_db

logger = logging.getLogger(__name__)

_STOPWORDS = {"the", "a", "an", "is", "are", "to", "of", "and", "in", "on", "for", "how", "what", "why", "explain", "you", "i"}


def _sub_queries(message: str) -> list[str]:
    """Original message + a keyword-only variant (lightweight multi-query)."""
    qs = [message]
    keywords = [w for w in re.findall(r"\w+", message.lower()) if w not in _STOPWORDS]
    if keywords and " ".join(keywords) != message.lower():
        qs.append(" ".join(keywords))
    return qs


def _active_rag_doc_ids(conversation_id: str) -> list[int]:
    db = get_db()
    rows = db.query_all(
        """SELECT document_id FROM conversation_documents
           WHERE conversation_id=? AND enabled=1 AND retrieval_mode='rag'""",
        (conversation_id,),
    )
    return [r["document_id"] for r in rows]


def retrieve(
    conversation_id: str,
    message: str,
    top_k: int = 5,
    threshold: float = 0.30,
) -> list[dict]:
    """Return top-k relevant chunks across active rag-mode docs. [] if none/failed."""
    doc_ids = _active_rag_doc_ids(conversation_id)
    if not doc_ids:
        return []
    chunks = get_chunks(doc_ids)
    if not chunks:
        return []

    try:
        query_vecs = embed_texts(_sub_queries(message))
    except Exception as e:
        logger.warning("Retrieval skipped (embedding failed): %s", e)
        return []

    scored: dict[int, dict] = {}   # chunk_id -> best hit
    for qvec in query_vecs:
        for ch in chunks:
            if not ch["embedding"]:
                continue
            score = cosine_similarity(qvec, ch["embedding"])
            prev = scored.get(ch["id"])
            if prev is None or score > prev["_score"]:
                scored[ch["id"]] = {**ch, "_score": score}

    hits = [h for h in scored.values() if h["_score"] >= threshold]
    hits.sort(key=lambda h: h["_score"], reverse=True)
    for h in hits:
        h.pop("_score", None)
    return hits[:top_k]


def format_retrieved_block(hits: list[dict]) -> str:
    """Format retrieved chunks into the dynamic-suffix '## Relevant knowledge' block."""
    if not hits:
        return ""
    lines = ["\n## Relevant Knowledge (retrieved for this question)"]
    for i, h in enumerate(hits, 1):
        lines.append(f"[{i}] {h['text'].strip()}")
    lines.append("\nUse this to answer accurately. Quote naturally; don't dump it.")
    return "\n".join(lines) + "\n"
```

- [ ] **Step 3: Run + commit**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestRetriever -v` → PASS.

```bash
git add backend/app/knowledge/retriever.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): eager multi-query cosine retriever with threshold"
```

---

## Task 3.6: Context-budget guard (`budget.py`)

**Files:** Create `backend/app/knowledge/budget.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Failing test**

Append:

```python
class TestBudget:
    def test_all_full_fit(self, tmp_db):
        from app.knowledge import budget as bg
        from app.knowledge.store import create_document, update_document
        d1 = create_document(filename="a.txt", title="A", doc_type="txt", file_path="/tmp/a")
        update_document(d1, content="x" * 100, status="ready")
        ids = bg.filter_full_within_budget([d1], budget_tokens=10_000)
        assert ids == [d1]

    def test_exceeds_budget_drops_last(self, tmp_db):
        from app.knowledge import budget as bg
        from app.knowledge.store import create_document, update_document
        big = create_document(filename="big.txt", title="Big", doc_type="txt", file_path="/tmp/big")
        update_document(big, content="y" * 100_000, status="ready")   # ~25k tokens
        small = create_document(filename="s.txt", title="S", doc_type="txt", file_path="/tmp/s")
        update_document(small, content="z" * 100, status="ready")
        ids = bg.filter_full_within_budget([big, small], budget_tokens=10_000)
        assert big not in ids   # too big alone
        assert small in ids
```

- [ ] **Step 2: Implement**

Create `backend/app/knowledge/budget.py`:

```python
"""Context-budget guard for `full`-mode stuffing.

Estimates tokens (~4 chars/token) and keeps only the set of full-mode docs
that fit under the per-conversation budget, in the order given. Docs that
don't fit are dropped (caller should suggest switching them to summary/rag).
"""

from __future__ import annotations

from app.memory.database import get_db

DEFAULT_BUDGET_TOKENS = 200_000   # headroom under Gemini's ~1M window


def _tokens(text: str) -> int:
    return max(1, len(text) // 4)


def filter_full_within_budget(document_ids: list[int], budget_tokens: int = DEFAULT_BUDGET_TOKENS) -> list[int]:
    """Return the subset of full-mode doc ids whose content fits the budget."""
    if not document_ids:
        return []
    db = get_db()
    placeholders = ",".join("?" * len(document_ids))
    rows = db.query_all(
        f"SELECT id, content FROM documents WHERE id IN ({placeholders}) AND status='ready'",
        tuple(document_ids),
    )
    content_by_id = {r["id"]: (r["content"] or "") for r in rows}
    kept: list[int] = []
    used = 0
    for did in document_ids:
        text = content_by_id.get(did, "")
        t = _tokens(text)
        if used + t <= budget_tokens:
            kept.append(did)
            used += t
    return kept
```

- [ ] **Step 3: Run + commit**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestBudget -v` → PASS.

```bash
git add backend/app/knowledge/budget.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): context-budget guard for full-mode stuffing"
```

---

## Task 3.7: `full` + extended summary prompt blocks

**Files:** Modify `backend/app/knowledge/prompt.py`; test in `backend/tests/test_knowledge.py`

- [ ] **Step 1: Failing test**

Append:

```python
class TestFullBlock:
    def test_full_block_stuffs_content(self, tmp_db):
        from app.knowledge import prompt as kp
        from app.knowledge.store import create_document, update_document, set_active_documents
        did = create_document(filename="a.txt", title="Notes", doc_type="txt", category="teaching", file_path="/tmp/a")
        update_document(did, content="Greedy algorithms choose the local optimum at each step.", summary="s", status="ready")
        set_active_documents("convA", [{"document_id": did, "retrieval_mode": "full"}])
        block = kp.build_knowledge_stable_block("convA")
        assert "local optimum" in block     # full content present
```

- [ ] **Step 2: Add `build_knowledge_stable_block`** to `backend/app/knowledge/prompt.py` (it supersedes the Phase-2-only `build_summary_block` by also handling `full`, budget-guarded). Add this function (keep `build_summary_block` for compatibility, but route through the new one):

```python
from app.knowledge.budget import filter_full_within_budget


def build_knowledge_stable_block(conversation_id: str) -> str:
    """Build the stable-prefix knowledge block: full docs (budget-guarded) + summary docs."""
    db = get_db()
    rows = db.query_all(
        """SELECT cd.document_id, cd.retrieval_mode, d.title, d.summary, d.content, d.status
           FROM conversation_documents cd
           JOIN documents d ON d.id = cd.document_id
           WHERE cd.conversation_id=? AND cd.enabled=1 AND d.status='ready'""",
        (conversation_id,),
    )
    if not rows:
        return ""

    full_ids = [r["document_id"] for r in rows if r["retrieval_mode"] == "full"]
    full_fit = set(filter_full_within_budget(full_ids))

    lines = ["\n## Reference Knowledge (from your documents)"]
    for r in rows:
        mode = r["retrieval_mode"]
        if mode == "full" and r["document_id"] in full_fit and r["content"]:
            lines.append(f"### {r['title']} (full)\n{r['content']}")
        elif r["summary"]:
            # summary mode, OR a full doc that didn't fit the budget (fall back to its summary)
            tag = "" if mode == "summary" else " (summary — too large for full)"
            lines.append(f"### {r['title']}{tag}\n{r['summary']}")
    lines.append("\nDraw on this knowledge when relevant. Quote naturally; don't dump it.")
    return "\n".join(lines) + "\n"
```

- [ ] **Step 3: Run + commit**

Run: `cd backend && uv run pytest tests/test_knowledge.py::TestFullBlock -v` → PASS.

```bash
git add backend/app/knowledge/prompt.py backend/tests/test_knowledge.py
git commit -m "feat(knowledge): full-mode (budget-guarded) + summary stable block"
```

---

## Task 3.8: Fillers + bridge instruction

**Files:** Create `backend/app/conversation/__init__.py`, `backend/app/conversation/fillers.py`; Create `backend/tests/test_fillers.py`

- [ ] **Step 1: Failing test**

Create `backend/tests/test_fillers.py`:

```python
"""Tests for fillers and the model-led bridge instruction."""

from __future__ import annotations

import pytest

from app.conversation.fillers import pick_filler, build_bridge_instruction


class TestFillers:
    def test_pick_filler_returns_sentence(self):
        from app.llm.parser import ParsedSentence
        s = pick_filler(vrm_palette=["neutral", "happy"])
        assert isinstance(s, ParsedSentence)
        assert s.japanese and s.english

    def test_pick_filler_varies(self):
        # over many picks, more than one distinct filler appears
        picks = {pick_filler().english for _ in range(40)}
        assert len(picks) > 1

    def test_pick_filler_palette_emotion(self):
        s = pick_filler(vrm_palette=["happy"])
        assert s.emotion == "happy"

    def test_bridge_instruction_when_warm(self):
        out = build_bridge_instruction(prefix_dirty=False)
        assert "interesting" in out.lower() or "let me" in out.lower()

    def test_no_bridge_when_cold(self):
        # cold turn already emitted a template filler; suppress the model bridge
        assert build_bridge_instruction(prefix_dirty=True) == ""
```

- [ ] **Step 2: Run to verify failure**

Run: `cd backend && uv run pytest tests/test_fillers.py -v` → FAIL.

- [ ] **Step 3: Check ParsedSentence shape**

Read `backend/app/llm/parser.py` and note the `ParsedSentence` constructor fields (emotion, japanese, english, animation, wink — confirm exact names). The filler must produce a valid one.

- [ ] **Step 4: Implement fillers**

Create `backend/app/conversation/__init__.py`:

```python
"""Conversation-time helpers (fillers, bridge, response style)."""
```

Create `backend/app/conversation/fillers.py`:

```python
"""Latency-masking fillers + model-led bridge instruction.

- Cold turn (prefix_dirty): emit a template filler from a per-character-aware
  pool, instantly, so the user sees something during the long cache-cold TTFT.
- Warm turn: instead instruct the model to open with a short in-character bridge.

Mutually exclusive per turn (cold suppresses the bridge) to avoid double-ack.
"""

from __future__ import annotations

import random

from app.llm.parser import ParsedSentence

# (japanese, english) acknowledgment lines, voice-agnostic but natural.
_FILLER_POOL: list[tuple[str, str]] = [
    ("うーん、少し考えさせて……", "Hmm, let me think on that for a moment…"),
    ("面白い質問ね。", "That's an interesting question."),
    ("ちょっと待ってね、確認するから。", "Give me just a second, let me check."),
    ("ええと、どこから話そうかしら。", "Let me see, where should I start…"),
    ("いいね、一緒に考えてみよう。", "Alright, let's think it through together."),
]

_BRIDGE_INSTRUCTION = (
    "\n## Opening Acknowledgment\n"
    "When your reply draws on the provided knowledge, you MAY open with ONE short, "
    "natural in-character acknowledgment (e.g. \"That's an interesting question—\" or "
    "\"Hmm, let me think…\") before the substance. Vary it. One line only. "
    "Skip it for trivial replies."
)


def pick_filler(vrm_palette: list[str] | None = None) -> ParsedSentence:
    """Pick a random template filler sentence (for cold turns)."""
    jp, en = random.choice(_FILLER_POOL)
    palette = vrm_palette or ["neutral"]
    emotion = "neutral" if "neutral" in palette else palette[0]
    return ParsedSentence(emotion=emotion, japanese=jp, english=en, animation=None, wink=None)


def build_bridge_instruction(prefix_dirty: bool) -> str:
    """Return the model-led bridge instruction for WARM turns; '' on cold turns."""
    return "" if prefix_dirty else _BRIDGE_INSTRUCTION
```

> If `ParsedSentence`'s constructor differs (e.g. uses different keyword names), adjust the `ParsedSentence(...)` call to match the real signature found in Step 3.

- [ ] **Step 5: Run + commit**

Run: `cd backend && uv run pytest tests/test_fillers.py -v` → PASS.

```bash
git add backend/app/conversation/__init__.py backend/app/conversation/fillers.py backend/tests/test_fillers.py
git commit -m "feat(conversation): template fillers + model-led bridge instruction"
```

---

## Task 3.9: Conversation settings store (response_style)

**Files:** Create `backend/app/conversation/settings.py`; Modify `backend/app/main.py`; test in `backend/tests/test_fillers.py`

- [ ] **Step 1: Failing test**

Append to `backend/tests/test_fillers.py`:

```python
class TestConversationSettings:
    def test_default_is_concise(self, tmp_db):
        from app.conversation.settings import get_response_style
        assert get_response_style("convA") == "concise"

    def test_set_and_get(self, tmp_db):
        from app.conversation.settings import set_response_style, get_response_style
        set_response_style("convA", "detailed")
        assert get_response_style("convA") == "detailed"

    def test_invalid_rejected(self, tmp_db):
        import pytest
        from app.conversation.settings import set_response_style
        with pytest.raises(ValueError):
            set_response_style("convA", "verbose")
```

- [ ] **Step 2: Implement**

Create `backend/app/conversation/settings.py`:

```python
"""Per-conversation settings stored as key/value (response style, etc.)."""

from __future__ import annotations

from app.memory.database import get_db

VALID_STYLES = ("concise", "detailed")


def get_response_style(conversation_id: str) -> str:
    db = get_db()
    row = db.query_one(
        "SELECT setting_value FROM conversation_settings WHERE conversation_id=? AND setting_key='response_style'",
        (conversation_id,),
    )
    return row["setting_value"] if row else "concise"


def set_response_style(conversation_id: str, style: str) -> None:
    if style not in VALID_STYLES:
        raise ValueError(f"Invalid response style: {style}")
    db = get_db()
    db.execute(
        """INSERT INTO conversation_settings (conversation_id, setting_key, setting_value)
           VALUES (?, 'response_style', ?)
           ON CONFLICT(conversation_id, setting_key) DO UPDATE SET setting_value=excluded.setting_value""",
        (conversation_id, style),
    )
    db.commit()
```

- [ ] **Step 3: Add endpoint** in `backend/app/main.py`:

```python
@app.get("/conversations/{conversation_id}/settings")
async def get_convo_settings(conversation_id: str) -> dict:
    from app.conversation.settings import get_response_style
    return {"response_style": get_response_style(conversation_id)}


@app.put("/conversations/{conversation_id}/settings")
async def put_convo_settings(conversation_id: str, body: dict) -> dict:
    from fastapi.responses import JSONResponse
    from app.conversation.settings import set_response_style, get_response_style
    try:
        if "response_style" in body:
            set_response_style(conversation_id, body["response_style"])
    except ValueError as e:
        return JSONResponse(status_code=422, content={"detail": str(e)})
    return {"status": "saved", "response_style": get_response_style(conversation_id)}
```

- [ ] **Step 4: Run + commit**

Run: `cd backend && uv run pytest tests/test_fillers.py -v` → PASS.

```bash
git add backend/app/conversation/settings.py backend/app/main.py backend/tests/test_fillers.py
git commit -m "feat(conversation): per-conversation response-style setting + endpoint"
```

---

## Task 3.10: Voice/teaching instruction + remove hardcoded conciseness

**Files:** Modify `backend/app/llm/prompt.py`; Create `app/conversation/voice.py`; test in `backend/tests/test_fillers.py`

- [ ] **Step 1: Remove the hardcoded conciseness bullet**

In `backend/app/llm/prompt.py` `PROMPT_TEMPLATE`, delete the line:

```
- Keep responses concise (2-4 sentences typically)
```

(Length control now lives in the per-conversation voice instruction.)

- [ ] **Step 2: Create the voice instruction builder**

Create `backend/app/conversation/voice.py`:

```python
"""Build the voice/teaching instruction appended to the stable prefix.

Always: speak in natural language, no symbols/markdown in spoken content.
detailed: allow long step-by-step teaching. concise: keep replies short.
"""

from __future__ import annotations

_BASE = (
    "\n## Voice & Style\n"
    "Speak in natural, flowing language. NEVER use bullet points, markdown "
    "(*, #, -), code fences, or symbols in what you SAY — only natural sentences. "
    "The protocol markers (EMO:/JP:/EN:/|) are structural and remain."
)

_DETAILED = (
    " You may give longer, step-by-step explanations when teaching. Teach like a "
    "human tutor in your own voice — use analogies and narration as natural speech."
)

_CONCISE = " Keep replies concise (2-4 sentences typically)."


def build_voice_instruction(response_style: str) -> str:
    if response_style == "detailed":
        return _BASE + _DETAILED
    return _BASE + _CONCISE
```

- [ ] **Step 3: Failing test**

Append to `backend/tests/test_fillers.py`:

```python
class TestVoiceInstruction:
    def test_base_no_symbols_rule_always(self):
        from app.conversation.voice import build_voice_instruction
        for style in ("concise", "detailed"):
            out = build_voice_instruction(style)
            assert "natural" in out
            assert "symbols" in out

    def test_detailed_enables_longer(self):
        from app.conversation.voice import build_voice_instruction
        assert "step-by-step" in build_voice_instruction("detailed")

    def test_concise_keeps_short(self):
        from app.conversation.voice import build_voice_instruction
        assert "concise" in build_voice_instruction("concise")
```

- [ ] **Step 4: Run + commit**

Run: `cd backend && uv run pytest tests/test_fillers.py -v` → PASS.

```bash
git add backend/app/llm/prompt.py backend/app/conversation/voice.py backend/tests/test_fillers.py
git commit -m "feat(conversation): per-style voice/teaching instruction; drop hardcoded conciseness"
```

---

## Task 3.11: Wire everything into `handle_text_chat` + `prefix_dirty`

**Files:** Modify `backend/app/websocket.py` (SessionState + handle_text_chat); manual/integration verification

This is the integration task that connects full/rag/fillers/voice/response-style. Logic is covered by prior unit tests; here we assemble + smoke-test.

- [ ] **Step 1: Add `prefix_dirty` + change tracking to SessionState**

In `backend/app/websocket.py` `SessionState.__init__`, add:

```python
        self.prefix_dirty: bool = True   # first turn of a connection is always cold
        self._last_prefix_signature: str = ""
```

- [ ] **Step 2: Replace the assembly block in `handle_text_chat`**

Replace the Phase-2 assembly block with:

```python
from app.context.assemble import assemble_system_prompt
from app.memory.user_info import format_user_info_block, get_effective_user_info
from app.knowledge.prompt import build_knowledge_stable_block
from app.knowledge.retriever import retrieve, format_retrieved_block
from app.conversation.settings import get_response_style
from app.conversation.voice import build_voice_instruction
from app.conversation.fillers import build_bridge_instruction

character_prompt = build_system_prompt(
    character, palette=session.vrm_palette, has_wink=session.vrm_has_wink,
)
timer.mark("build_prompt")

# Stable-prefix pieces
user_info_text = format_user_info_block(
    get_effective_user_info(session.session_id, session.user_id),
    character_name=character.name,
)
knowledge_stable = build_knowledge_stable_block(session.session_id)
response_style = get_response_style(session.session_id)
voice_instruction = build_voice_instruction(response_style)
bridge_instruction = build_bridge_instruction(session.prefix_dirty)   # '' on cold turns

# Detect prefix change vs last turn → keep prefix_dirty honest
import hashlib
_sig = hashlib.md5(
    (voice_instruction + user_info_text + knowledge_stable).encode("utf-8")
).hexdigest()
if _sig == session._last_prefix_signature:
    session.prefix_dirty = False
session._last_prefix_signature = _sig

# Dynamic-suffix pieces
memory_text = get_memory_prompt_text(
    user_message, session.user_id, character_name=character.name,
)
rag_hits = retrieve(session.session_id, user_message)
rag_block = format_retrieved_block(rag_hits)
timer.mark("context_load")

system_prompt = assemble_system_prompt(
    character_prompt=character_prompt + voice_instruction + bridge_instruction,
    user_info_block=user_info_text,
    stable_extra=knowledge_stable,
    memory_block=memory_text,
    dynamic_extra=rag_block,
)
```

> Rationale for ordering: `voice_instruction` + `bridge_instruction` are appended to the character prompt (still stable within a conversation). User Info + knowledge-stable follow. Memory + rag are dynamic. On a cold turn, `bridge_instruction` is `''` and we emit a template filler (Step 3) — no double-ack.

- [ ] **Step 3: Emit a template filler on cold turns, before the LLM stream**

Still in `handle_text_chat`, after the router is created and **before** the LLM call, add:

```python
    # Mask cache-cold TTFT with an instant in-character filler
    if session.prefix_dirty and router:
        from app.conversation.fillers import pick_filler
        try:
            await router.dispatch(pick_filler(session.vrm_palette))
        except Exception as e:
            logger.warning("Filler dispatch failed: %s", e)
    session.prefix_dirty = False   # consume; subsequent turns are warm unless prefix changes
```

Place this right before `assistant_text = ""` / the `try:` that runs the LLM.

- [ ] **Step 4: Mark prefix dirty on related REST changes (optional hardening)**

Because doc activation, User Info edits, and response-style changes happen via REST (not the WS), the WS detects them next turn via the signature diff in Step 2 — so no extra wiring is strictly required. (The signature comparison already flips `prefix_dirty` when the prefix content changes.) No code change needed beyond Step 2; this step is a note confirming that behavior.

- [ ] **Step 5: Full suite + manual smoke**

Run: `cd backend && uv run pytest -q` → all pass.

Manual smoke:
1. Upload a teaching PDF/TXT → wait `ready`. Activate it as `full` on a conversation → first reply emits a filler, then explains the topic (detailed style, natural language, no bullets).
2. Switch it to `rag` → ask a question whose answer is in one chunk → character quotes it naturally.
3. Toggle the doc off → character no longer references it.
4. Edit User Info mid-conversation → next reply emits a filler (cold), then uses the new info.

- [ ] **Step 6: Commit**

```bash
git add backend/app/websocket.py
git commit -m "feat(context): wire full/rag modes, fillers, response-style into chat pipeline"
```

---

## Task 3.12: Frontend — enable full/rag modes + response-style selector

**Files:** Modify `frontend/src/components/DocumentsTab.tsx`; Modify `frontend/src/components/KnowledgePanel.tsx`; (optional) `frontend/src/hooks/useDocuments.ts`

- [ ] **Step 1: Enable mode options**

In `frontend/src/components/DocumentsTab.tsx`, change the retrieval-mode `<select>` so `full` and `rag` are enabled (remove the `disabled` "Phase 3" hint from Phase 2). When `full` is chosen for a doc whose size exceeds the budget, the backend will fall back to summary automatically (Task 3.7) — optionally show a small note, but it is not required.

- [ ] **Step 2: Add a response-style selector**

In `frontend/src/components/KnowledgePanel.tsx` (or a small `ResponseStyleSelect` inside it), add a `<select>` with options `concise` / `detailed` that `PUT /conversations/{id}/settings` with `{ "response_style": "..." }`. Load the current value from `GET /conversations/{id}/settings` on panel open.

- [ ] **Step 3: Type-check + manual verify**

Run: `cd frontend && npx tsc --noEmit` → clean.

Manual: set response style `detailed`, activate a teaching doc as `full`, ask for an explanation → long, natural, in-character, no-symbol reply. Switch to `concise` → short replies return.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/DocumentsTab.tsx frontend/src/components/KnowledgePanel.tsx
git commit -m "feat(frontend): enable full/rag modes + response-style selector"
```

---

## Task 3.13 (optional): Cache pre-warm

**Files:** Modify `backend/app/main.py` (activation endpoint)

- [ ] **Step 1: Fire a priming request on full-mode activation**

In the `PUT /conversations/{id}/documents` handler, after `set_active_documents`, if any newly-active doc is `full`, fire a background priming call so Gemini caches the big prefix before the user's first question:

```python
import asyncio

async def _prewarm(conversation_id: str):
    try:
        from app.context.assemble import assemble_system_prompt
        from app.knowledge.prompt import build_knowledge_stable_block
        from app.llm.prompt import build_system_prompt
        from app.llm.provider import get_llm
        # Minimal priming prompt with the full knowledge block
        stable = build_knowledge_stable_block(conversation_id)
        prompt = assemble_system_prompt(
            character_prompt="Priming.", stable_extra=stable,
        )
        llm = get_llm()
        await llm.ainvoke([{"role": "system", "content": prompt},
                           {"role": "user", "content": "(ready)"}])
    except Exception:
        pass   # best-effort

# in the handler, after set_active_documents:
if any(s.get("retrieval_mode") == "full" for s in selections):
    asyncio.create_task(_prewarm(conversation_id))
```

- [ ] **Step 2: Manual verify + commit**

Manual: activate a `full` doc, then immediately ask a question — first answer should be faster than without pre-warm.

```bash
git add backend/app/main.py
git commit -m "feat(knowledge): cache pre-warm on full-mode activation"
```

---

## Phase 3 Done — Definition of Done

- Gemini embeddings verified (result recorded in the Task 3.2 commit message and reported to the user).
- `rag` mode: eager multi-query cosine retrieval with threshold, injected as `dynamic_extra`.
- `full` mode: budget-guarded stuffing into the stable prefix, with cache pre-warm.
- `prefix_dirty` detection via prefix signature; template filler on cold turns, model-led bridge on warm turns (mutually exclusive).
- Per-conversation response style (`concise`/`detailed`) + no-symbol natural-language teaching instruction; hardcoded conciseness removed.
- `document_chunks` + `conversation_settings` tables.
- `cd backend && uv run pytest -q` green; `cd frontend && npx tsc --noEmit` clean.

**All spec features now implemented.** Update `CLAUDE.md` (Documentation + Change Log) after the final commit. Consider the optional `semantic_memory` extractor-hardening (spec: "optional extractor-hardening") as a follow-up.
