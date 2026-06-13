# User Info & Document Knowledge — Lachesis AI

**Date**: 2026-06-13
**Status**: Approved (brainstorming phase) — ready for implementation planning
**Scope**: Two related features that enrich the companion's context — (1) a structured, user-authored **User Info** profile layer, and (2) a **Document Knowledge** system (upload PDF/TXT/DOCX → preprocess → retrieve/inject). Both share one pattern: *global store + per-conversation activation/override*.

---

## Problem Statement

The companion today knows the user only through **auto-extracted `semantic_memory`** (regex-based, uneditable, free-text, single-user `user_id=1`). There is no way for the user to *explicitly tell* the AI who they are and what they want, and no way to feed the AI external material (study notes, lore, reference). Two gaps:

1. **No persistent, user-owned profile** — the AI can forget or mis-extract core facts (name, goals, languages), and the user can't correct or seed them. Cold starts on every new conversation.
2. **No document knowledge** — the AI can't teach from uploaded material, reference a knowledge base, or embody richer worldbuilding.

Goal: deepen personalization, eliminate cold starts, and open up **teaching and roleplay** modes — without bloating context (only the relevant knowledge is loaded per companion).

---

## Goals & Non-Goals

**Goals**
- Structured User Info: global default (no cold start) + per-conversation overrides; user-authored, editable, separate from AI-extracted memory.
- Document Knowledge: upload PDF/DOCX/TXT/MD → extract → summarize → embed → retrieve; three retrieval modes chosen per active document.
- Per-conversation knowledge selection (saved per conversation) so each companion loads only what it needs.
- Latency-conscious: exploit Gemini's **implicit prefix caching** via a stable-prefix/dynamic-suffix prompt structure; mask unavoidable cache-cold turns with in-character fillers.
- Teaching-quality replies: longer, natural-language, in-character explanations with no symbols/markdown in spoken content.

**Non-Goals (explicitly out of scope for this spec)**
- Multi-user / auth (stays single-user `user_id=1`; schema is user-scoped for future migration).
- A heavy external vector DB (Chroma/FAISS) — embeddings live in SQLite; `sqlite-vec` is a future upgrade only.
- Large-corpus reference quoting (50+ page exact-quote retrieval) — not a chosen use case; the `rag` mode handles oversized docs best-effort.
- Real-time collaborative editing / sharing of documents.

---

## Chosen Use Cases (from brainstorming)

The document feature targets three scenarios (large reference quoting was **not** selected):
- **Teaching / tutoring** — study notes & textbook chapters (~10–50 pages). Needs topic synthesis across material.
- **Character worldbuilding** — small lore/wiki docs that enrich the character's own context, always-on.
- **Casual memory aid** — short notes/lists (1–5 pages) referenced naturally.

---

## Architecture: The Prompt Assembler

Every chat turn assembles the system message as a **stable prefix** (cached by Gemini) followed by a **dynamic suffix** (changes per turn). Ordering is by **stability** so cache invalidation is minimized when something changes:

```
SYSTEM MESSAGE
┌─ STABLE PREFIX (implicit-cached when ≥1024 tokens & identical) ────────┐
│  1. Character prompt            ← changes only on character switch     │
│  2. User Info block (merged)    ← changes on User Info edit            │
│  3. full-mode docs (full text)  ← changes when active doc set changes  │
│  4. summary-mode doc summaries  ← changes when active doc set changes  │
│  + base teaching/voice instruction                                      │
├─ DYNAMIC SUFFIX (never cached) ────────────────────────────────────────┤
│  5. Memory block (existing facts/summary/episodes)                     │
│  6. rag-mode retrieved chunks (## Relevant knowledge)                  │
│  + bridge/response-style instruction                                    │
└────────────────────────────────────────────────────────────────────────┘
then: conversation history (last 20) + current user message
```

**Why this ordering:** character switch invalidates all; User Info edit invalidates from (2) down (character stays cached); toggling a doc invalidates from (3) down (character + User Info stay cached). This is the optimal arrangement for cache reuse.

**Caching facts (grounded via Gemini docs):**
- Gemini **Free Tier includes context caching** (input/output/caching all free).
- **Implicit** caching is automatic — stable prefix ≥ **1024 tokens** (Flash) is cached with no manual code.
- Cache-cold turn (prefix changed, or first turn of a session) re-processes the prefix: **free on free tier, but slower TTFT**. Re-caches on the next stable turn.
- Explicit cache objects (5-min default TTL, storage billing) are **not** used — overkill.
- **To verify during implementation:** the active model `gemini-3.1-flash-lite` inherits the 1024-token implicit threshold; large-prefix (100K+ token) caching behavior on free tier.

---

## Data Model

New tables added to `backend/app/memory/database.py` `_SCHEMA_SQL` (idempotent `IF NOT EXISTS`, no migration framework needed).

```sql
-- Structured User Info: global default (conversation_id NULL) + per-conversation overrides
CREATE TABLE IF NOT EXISTS user_info (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES user_profile(id),
    conversation_id TEXT,                       -- NULL = global default; set = per-conversation override
    field_key       TEXT NOT NULL,              -- e.g. 'nickname', 'languages_learning', 'goal'
    field_value     TEXT NOT NULL,              -- JSON for list fields
    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, conversation_id, field_key)
);
CREATE INDEX IF NOT EXISTS idx_user_info_user_conv ON user_info(user_id, conversation_id);

-- Document library (global, per user)
CREATE TABLE IF NOT EXISTS documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    filename    TEXT NOT NULL,                  -- sanitized original name
    title       TEXT NOT NULL,                  -- display title (editable)
    doc_type    TEXT NOT NULL,                  -- pdf|docx|txt|md
    category    TEXT DEFAULT 'other',           -- teaching|worldbuilding|notes|other (default-mode hint)
    summary     TEXT,                           -- LLM-condensed 200–400 token summary
    section_map TEXT,                           -- JSON: [{heading, page, snippet}]
    chunk_count INTEGER NOT NULL DEFAULT 0,
    char_count  INTEGER NOT NULL DEFAULT 0,
    status      TEXT NOT NULL DEFAULT 'processing', -- processing|ready|failed
    error       TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id);

-- Embedded chunks
CREATE TABLE IF NOT EXISTS document_chunks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    text        TEXT NOT NULL,
    embedding   TEXT,                           -- JSON array of floats
    UNIQUE(document_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id);

-- Per-conversation document activation + retrieval mode
CREATE TABLE IF NOT EXISTS conversation_documents (
    conversation_id TEXT NOT NULL,
    document_id     INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    retrieval_mode  TEXT NOT NULL DEFAULT 'summary',  -- full|summary|rag
    enabled         INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (conversation_id, document_id)
);

-- Per-conversation settings (response style, etc.) — avoids ALTER on conversations
CREATE TABLE IF NOT EXISTS conversation_settings (
    conversation_id TEXT NOT NULL,
    setting_key     TEXT NOT NULL,
    setting_value   TEXT NOT NULL,
    PRIMARY KEY (conversation_id, setting_key)
);
```

**Rationale for key choices:**
- `user_info` is key/value (with JSON values for lists) so the field set is flexible; the known field schema is enforced in code, not DDL.
- `conversation_settings` (key/value) holds `response_style` (`concise` | `detailed`) and future per-conversation settings without schema migrations.
- Embeddings stored as JSON arrays in SQLite; cosine similarity computed in numpy. Adequate for thousands of chunks (tens of ms).
- `prefix_dirty` (cache-cold signal) is **not** persisted — it lives in `SessionState` (in-memory), since cache warmth matters for consecutive turns within an active connection.

---

## Document Knowledge Pipeline

New module: `backend/app/knowledge/`.

### Upload → preprocess (`pipeline.py`, runs as async background task)

1. **Extract** — `pymupdf4llm.to_markdown(path, page_chunks=True)` for PDF (layout-aware, tables→markdown, heading hierarchy, page metadata, OCR fallback). DOCX → `python-docx`; TXT/MD → direct read. **pymupdf4llm chosen** (AGPL accepted for personal/opensource use); `pdfplumber` kept as a fallback if extraction fails.
2. **Summarize** — one LLM call → 200–400 token summary + `section_map` (headings + snippets). This is the cacheable, always-on artifact.
3. **Chunk** — ~500-token overlapping chunks (pymupdf4llm page-chunks feed this; long pages split, short pages merged to ~target size).
4. **Embed** — `gemini-embedding-001` via `langchain-google-genai` (`GoogleGenerativeAIEmbeddings`). **Must verify free-tier support on the project's key during implementation and report back.** Fallback chain: Gemini → local `sentence-transformers` (CPU) → degrade to `summary`-only (doc still usable, no chunk retrieval).
5. **Store** — summary/section_map → `documents`; chunks+embeddings → `document_chunks`; `status` → `ready` (or `failed` with `error`).

### Retrieval modes (per active document, in `conversation_documents.retrieval_mode`)

| Mode | Behavior | In prompt | Best for |
|------|----------|-----------|----------|
| **`full`** | Entire doc text stuffed into the **stable prefix** | Stable (cached) | Teaching/study docs that fit the context budget |
| **`summary`** | Condensed summary in the stable prefix | Stable (cached) | Worldbuilding lore; safe default |
| **`rag`** | Eager top-k chunk retrieval into the dynamic suffix | Dynamic | Oversized docs that don't fit |

**Default mode on activation** (user can override):
- `category=worldbuilding` → `summary`
- `category=teaching`/`notes` → `full` if it fits the conversation's remaining context budget, else `rag`
- `category=other` → `summary`

### Eager retrieval (`retriever.py`)

Called from `handle_text_chat` **before** the LLM call (retrieval is cheap, ~tens of ms, hidden behind generation — no agent round-trip):

1. Load the conversation's `enabled` docs.
2. `full` / `summary` docs → their text/summary goes into the stable prefix (assembled once).
3. `rag` docs → embed the user's message, **multi-query retrieval**: generate 2–3 sub-queries (rule-based + optional cheap LLM), retrieve top-k per sub-query across those docs, union + dedupe, keep global top-k. Inject as `## Relevant knowledge` in the dynamic suffix.
4. **Relevance gate:** if top cosine score < threshold (e.g., 0.30) → inject nothing (avoids noise on off-topic messages like "hi").
5. **Graceful degradation:** if the embedding API is down → skip `rag` retrieval (summaries/full text still present). Companion keeps working.

### Context budget guard

A per-conversation budget (default **~200K tokens** of stuffed `full` docs, leaving headroom in the ~1M window for character + User Info + memory + history + output). If activating another `full` doc would exceed it → the API **warns** and suggests switching that doc to `summary` or `rag`. Prevents blowing the window and keeps caching efficient.

### Cache pre-warm (optional optimization)

When a `full`-mode doc set is activated for a conversation, fire a cheap background priming request so the big prefix is cached **before** the user's first real question → first question is fast instead of slow.

---

## User Info

New module: `backend/app/memory/user_info.py`.

### Field schema (4 groups)

| Group | Fields |
|-------|--------|
| **Identity & language** | `nickname`, `pronouns`, `age_range`, `region`, `timezone`, `native_language`, `languages_learning` (list + proficiency) |
| **Preferences & personality** | `interests` (list), `likes` (list), `dislikes` (list), `communication_style` |
| **Goals & relationship** | `goal` (why they use this companion), `occupation`, `relationship_to_character` |
| **Free notes + focus** | `notes` (free-form "always remember"), per-conversation `focus` note |

The known-key set is defined in code (`USER_INFO_FIELDS` with types) for validation + formatting; `user_info.field_value` holds JSON for list fields.

### Two scopes, one table

- **Global default** rows (`conversation_id = NULL`) → the no-cold-start baseline applied to every new conversation.
- **Per-conversation override** rows (`conversation_id` set) → field-by-field overrides for that companion.
- **Merge at read time:** `get_effective_user_info(conversation_id)` = global defaults ⊕ conversation overrides (conversation wins on conflict).
- **Both viewable + editable** via REST and the UI.

### Prompt injection

A new `### About the person you're talking to` block, injected into the **stable prefix** (position 2, after the character prompt) so it's cached and the character always knows the user. It sits **above** the existing auto-extracted memory block (which remains in the dynamic suffix) — User Info is the high-trust, user-owned layer; `semantic_memory` remains the AI-inferred layer. **The two never merge** (prevents the AI overwriting explicit facts, and keeps duplicate/bloat concerns isolated).

### Optional: extractor hardening (orthogonal improvement)

The existing `semantic_memory` extractor dedups *exact* facts (`UNIQUE(user_id, category, key_fact)`) but not *near*-duplicates. Optional hardening: semantic-similarity check before insert, and/or periodic LLM consolidation pass. Tracked as an optional task, not required for these features.

### Optional: AI-suggests (not auto-writes) profile updates

The AI may notice a durable fact and *suggest* adding it to User Info (a UI toast), but **never auto-writes** — keeping the user in control and avoiding bloat.

---

## Per-Conversation Selection (the bloat-avoidance centerpiece)

- Conversations are already 1:1 with a character. The user's "study companion" = a conversation (tutor-flavored character) + teaching docs active; "worldbuilding companion" = another conversation + lore docs active. Each saves its own selection in `conversation_documents`.
- **Live-editable mid-conversation:** the user can toggle docs / change modes at any time. The change takes effect on the next reply.
- **Lazy-creation wrinkle:** since conversations are created on first chat, opening the Knowledge panel for a brand-new session **eagerly creates** the conversation record (flips `conversation_created`) so selections have somewhere to save.
- On WebSocket connect / `load_conversation`, the backend loads the active doc set + effective User Info + response style for the current conversation.

---

## Fillers (latency masking)

Two complementary mechanisms, **mutually exclusive per turn**, chosen by a `prefix_dirty` flag on `SessionState`:

| Mechanism | Masks | When fired | Source |
|-----------|-------|------------|--------|
| **Template filler** | TTFT gap (cache-cold turn) | `prefix_dirty` is true | Per-character pool (catchphrases + voice-appropriate "thinking" lines), randomized |
| **Model-led bridge** | Composition gap (warm turn) | `prefix_dirty` is false | Model's first generated sentence (via prompt instruction) |

**`prefix_dirty` is set when:** the active doc set changes, User Info changes, response style changes, or it's the first turn of a conversation with `full`-mode docs. Cleared after one turn.

**Template filler mechanics:** emitted **instantly** as the first sentence (valid `EMO/JP/EN` line, emotion from the character's primary emotions). Its TTS plays **in parallel with** the main generation warming up — not additive latency. Mutually exclusive with the model bridge (no double-acknowledge).

---

## Response Style & Teaching Instruction

### Response style (per conversation, in `conversation_settings`)

- `concise` (default) — current behavior (2–4 sentences).
- `detailed` / teaching — relaxes the length cap; allows long step-by-step explanations.

Default leans `detailed` when teaching-category docs are active; user can override. **Note:** `max_tokens=8192` (output cap) already allows ~6,000 words — the limiter today is the prompt's "2–4 sentences" instruction ([prompt.py:44](backend/app/llm/prompt.py#L44)), not the token cap. Longer replies = more sentence-lines (each JP ≤100 chars), not bigger lines; the streaming protocol already supports arbitrary line counts. More sentences = more TTS = longer audio (expected for study sessions).

### Natural-language, in-character, no-symbol teaching instruction

Added to the prompt (base version always; emphasized under `detailed`):

> *Teach like a human tutor in your own voice — flowing natural sentences, never bullet lists, markdown, `**bold**`, code fences, or `•` symbols in what you SAY. Weave explanations through your personality with analogies and step-by-step narration as natural speech.*

**Distinction encoded:** the protocol markers (`EMO:`/`JP:`/`EN:`/`|`) are structural and stay; the ban is on symbols **inside the spoken content**. Applies to both JP and EN lines.

---

## Config Changes

1. **LLM priority → Gemini → OpenRouter → Groq.** Reorder `PROVIDER_CHAIN` in [provider.py:74](backend/app/llm/provider.py#L74) (Gemini first). *(User confirmed "grok" = Groq.)*
2. **Embeddings → Gemini free embedding** (`gemini-embedding-001` via `langchain-google-genai`), local `sentence-transformers` fallback, summary-only degradation. Verify free-tier support during implementation.

---

## API Surface (REST, mirrors existing `/tts/pacing`, `/models/upload`)

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/documents` | Upload (multipart) → triggers background processing |
| `GET` | `/documents` | List the user's library |
| `DELETE` | `/documents/{id}` | Delete doc + its chunks + remove from all conversations |
| `GET` | `/documents/{id}` | Doc detail (summary, section map, status) |
| `PUT` | `/conversations/{id}/documents` | Set active docs + retrieval modes (full payload) |
| `GET` | `/conversations/{id}/documents` | Get the active set + modes |
| `GET` / `PUT` | `/user-info` | Global default User Info |
| `GET` / `PUT` | `/conversations/{id}/user-info` | Per-conversation overrides |
| `GET` / `PUT` | `/conversations/{id}/settings` | Per-conversation settings (response style) |

The WebSocket stays **chat-only**; it reads the active set + effective User Info + response style from the DB at chat time and sets `prefix_dirty` when it detects a change since the last turn.

---

## Frontend

New **"🧠 Knowledge & Profile" panel** in the existing mutually-exclusive settings system ([useSettingsPanel.ts](frontend/src/hooks/useSettingsPanel.ts)) — alongside Animations / Models / Voice & Display. Avatar stays visible (per existing pattern).

**Tabs:**
- **Documents** — upload (drag/drop, progress, status), library list, per-conversation activation toggle + retrieval-mode selector (`full`/`summary`/`rag`), context-budget warning, delete. Live-editable.
- **About You** — edit User Info with a scope toggle: **"Global default"** vs **"This conversation"**; shows the effective merged values per conversation.

New components: `KnowledgePanel.tsx`, `DocumentList.tsx`, `UserInfoForm.tsx`. CSS in a new `styles/knowledge.css` (modular, matching the 8-file convention). New hooks: `useDocuments.ts`, `useUserInfo.ts`.

---

## Error Handling & Edge Cases

- **Bad/encrypted PDF, corrupt DOCX** → `status=failed`, `error` surfaced in UI; extraction falls back to `pdfplumber`/`pypdf` before failing.
- **Empty/too-short extraction** (<50 chars) → reject upload with a message.
- **Size cap** (e.g., 20 MB) → reject early.
- **Embedding API down** → summary-only degradation; `rag` retrieval silently skipped.
- **Retrieval returns nothing relevant** (below threshold) → inject nothing; no hallucinated grounding.
- **Context budget exceeded** → API warns + suggests mode change; refuses to over-stuff.
- **Doc deleted while active in a conversation** → `ON DELETE CASCADE` removes the `conversation_documents` row; next turn just doesn't see it.
- **Conversation not yet created when panel opened** → eagerly create it.
- **`rag` chunk missing embedding** (e.g., embedding failed at upload) → skip that chunk in retrieval.

---

## Privacy Considerations

Free-tier Gemini data **"may be used to improve Google products."** Uploaded documents and personal User Info flow through Gemini. Mitigations:
- Surface a **privacy note** in the upload UI.
- The existing **Ollama local fallback** in the provider chain remains available for privacy-sensitive operation (switch LLM priority or run offline).

---

## Testing (extends existing pytest, currently 45)

- **Unit:** doc extractors per type (PDF/DOCX/TXT), chunker sizing, summarizer prompt, cosine retriever (known query → expected chunk ranks), relevance-gate threshold, multi-query union/dedupe.
- **Store CRUD:** `user_info` merge logic (global ⊕ override, override-wins), `conversation_documents` activation/mode, `conversation_settings`.
- **Prompt assembler:** stable prefix is **byte-identical across turns** when nothing changes (cacheability test); dynamic suffix changes when memory/retrieval updates; ordering correctness (User Info before memory).
- **Mode logic:** default-mode suggestion by category + budget; budget guard refusal.
- **Endpoints:** upload (happy + bad file + oversize), selection set/get, user-info get/put (both scopes), settings get/put.
- **Manual/Playwright:** upload a sample PDF, set it `full`, chat, verify it's used; switch to `rag`, verify retrieval; toggle off, verify it's gone; edit User Info mid-conversation, verify the character uses it next turn.

---

## Phasing

- **Phase 0 — Config change:** LLM priority reorder (Gemini first). Small, independent, immediate.
- **Phase 1 — User Info:** schema, store, merge, prompt injection (stable prefix), REST, UI panel ("About You" tab). Smallest, high value, no heavy deps.
- **Phase 2 — Documents: upload + summary + `summary` mode:** `pymupdf4llm` extraction, summarizer, `documents`/`document_chunks` tables (no embeddings yet), per-conversation selection UI, `summary` injection into stable prefix.
- **Phase 3 — Retrieval:** Gemini embeddings (verify + report), `full` mode (stuff + cache + pre-warm + budget guard), `rag` mode (eager + multi-query + relevance gate), template/model-bridge fillers, response-style + teaching instruction.

Optional/parallel: extractor-hardening for `semantic_memory`; AI-suggests-profile-updates.

---

## Open Items to Verify During Implementation

1. **Gemini embeddings on free tier** — confirm `gemini-embedding-001` works with the project's API key/free tier (user explicitly asked to be told the result).
2. **`gemini-3.1-flash-lite` implicit caching** — confirm it inherits the 1024-token threshold and that large (100K+ token) prefixes cache on free tier.
3. **pymupdf4llm install** on the project's Python 3.13 / Windows / `uv` setup (pre-built wheels expected).
4. **`langchain-google-genai` embeddings class** — current API (`GoogleGenerativeAIEmbeddings` model name param).
5. Exact **relevance threshold** and **top-k** values — tune empirically with a sample teaching doc.
