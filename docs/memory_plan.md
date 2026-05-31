# Lachesis AI — Memory Architecture Plan

> **Status**: Phase 1 ✅ Implemented — Phase 2-4 pending
>
> **Goal**: Give Lachesis persistent, natural-feeling memory across sessions so the character genuinely *remembers* the user — conversations, feelings, shared moments, and ongoing context.

---

## Table of Contents

1. [Memory Types](#1-memory-types)
2. [Recommended Architecture](#2-recommended-architecture)
3. [Database Choice](#3-database-choice)
4. [Schema Design](#4-schema-design)
5. [Memory Lifecycle](#5-memory-lifecycle)
6. [Prompt Integration](#6-prompt-integration)
7. [Alternative Approaches](#7-alternative-approaches)
8. [What the Agent Remembers](#8-what-the-agent-remembers)
9. [Implementation Roadmap](#9-implementation-roadmap)

---

## 1. Memory Types

Based on cognitive science (Tulving, 1972) and current agent memory research ([Mem0](https://mem0.ai/blog/long-term-memory-ai-agents), [LangMem](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/), [Multi-Layer Memory Framework](https://arxiv.org/abs/2603.29194)), Lachesis needs **four layers**:

| Layer | Analogy | What It Stores | Retention | Size |
|-------|---------|----------------|-----------|------|
| **Working Memory** | "What's being said right now" | Current conversation turns (last N messages) | Session only | ~20 messages |
| **Session Summary** | "What happened today" | Compressed summary of the current/last session | Until consolidated | ~500 tokens |
| **Long-Term Semantic** | "Facts I know about you" | User name, preferences, recurring topics, personality traits | Permanent | ~100 entries |
| **Long-Term Episodic** | "Memorable moments we shared" | Key emotional moments, milestones, funny events | Decays over time | ~50 entries |

### Why These Four?

- **Working Memory** feeds directly into the LLM context window as the conversation history. No magic — just the last N messages.
- **Session Summary** is generated at end-of-session (or when context gets long). It's the bridge between "raw conversation" and "permanent facts."
- **Semantic Memory** is the user's profile — things that don't change often. "Your name is Filbert. You like Persona. You're learning Japanese."
- **Episodic Memory** is the emotional glue — moments that make the character feel alive. "Last week we talked about your cat for the first time and you were really happy."

---

## 2. Recommended Architecture

```
┌─────────────────────────────────────────────────────┐
│                    USER MESSAGE                      │
└──────────────────────┬──────────────────────────────┘
                       ▼
┌─────────────────────────────────────────────────────┐
│              MEMORY RETRIEVAL                        │
│                                                      │
│  1. Load User Profile (semantic memory)              │
│  2. Load Recent Episodes (episodic memory, top 5-10) │
│  3. Load Last Session Summary                        │
│  4. Keep working memory (recent messages)            │
│                                                      │
│  → Inject all into SYSTEM_PROMPT as "memory block"   │
└──────────────────────┬──────────────────────────────┘
                       ▼
┌─────────────────────────────────────────────────────┐
│           LLM GENERATES RESPONSE                     │
│         (with full context in prompt)                │
└──────────────────────┬──────────────────────────────┘
                       ▼
┌─────────────────────────────────────────────────────┐
│              MEMORY EXTRACTION (post-response)       │
│                                                      │
│  1. Append to Working Memory (conversation log)      │
│  2. Extract new facts → Semantic Memory              │
│  3. Detect memorable moments → Episodic Memory       │
│  4. If session ending → generate Session Summary     │
└─────────────────────────────────────────────────────┘
```

### The Core Loop

**On session start:**
1. Load user profile from `semantic_memory` table
2. Load top recent episodes from `episodic_memory` (last 7 days, scored by relevance)
3. Load last session summary
4. Build the memory block and prepend to system prompt
5. Begin conversation

**During conversation:**
1. Maintain working memory (last ~20 messages in sliding window)
2. After each assistant response, run lightweight extraction:
   - Any new user facts? → upsert semantic memory
   - Any emotionally significant moment? → insert episodic memory

**On session end** (or periodically for long sessions):
1. Generate session summary via LLM
2. Store in `session_summaries` table
3. Consolidate: merge session facts into semantic memory

---

## 3. Database Choice

### ❓ RECOMMENDATION: SQLite (with justification below)

| Factor | SQLite | PostgreSQL | JSON Files |
|--------|--------|------------|------------|
| **Setup** | Zero — just a file | Requires server + config | Just file I/O |
| **For this project** | ✅ Perfect — single user, personal app | ⚠️ Overkill for single user | ⚠️ Gets messy at scale |
| **Performance** | Fast enough for thousands of entries | Overkill performance | Slow with many entries |
| **Backup** | Copy the `.db` file | `pg_dump` or managed backup | Copy directory |
| **Migrations** | Manual or use Alembic | Alembic / Django migrations | Schema drift nightmare |
| **Query power** | Full SQL — joins, aggregations | Full SQL + extensions | None (linear scan) |
| **Concurrency** | Single writer (fine for 1 user) | Multi-writer | File locks |
| **Future scaling** | Can migrate to Postgres later | Already there | Painful migration |

### Why NOT Postgres (for now)?

Lachesis is a **personal companion app**. You're the only user. Postgres adds:
- A server process to manage
- Connection pooling complexity
- Docker dependency (or local install)
- No meaningful benefit for single-user workloads

**SQLite is the right choice until you have a reason to switch.** The schema is designed so migration to Postgres later would be trivial (standard SQL, no SQLite-specific features).

### Why NOT JSON files?

They work for quick prototypes but lack:
- Querying (you'll want "find all episodes about music" or "latest summary")
- Atomic writes (crash = corrupted file)
- De-duplication (upserting facts becomes manual)

---

## 4. Schema Design

```sql
-- Core user profile (one row per user, expand to multi-user later)
CREATE TABLE user_profile (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    username    TEXT NOT NULL UNIQUE,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Semantic memory: facts about the user
-- "User's name is Filbert", "User likes Persona", "User is learning Japanese"
CREATE TABLE semantic_memory (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    category    TEXT NOT NULL,          -- 'identity', 'preference', 'interest', 'personality', 'schedule'
    key_fact    TEXT NOT NULL,          -- The actual fact, e.g. "User's favorite anime is Persona 5"
    confidence  REAL NOT NULL DEFAULT 1.0,  -- How confident we are (0.0-1.0)
    source      TEXT,                   -- 'extracted', 'user_stated', 'inferred'
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, category, key_fact)  -- Prevent duplicate facts
);

-- Episodic memory: memorable moments
-- "User was excited about passing JLPT N3", "We had a funny misunderstanding about cats"
CREATE TABLE episodic_memory (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES user_profile(id),
    summary         TEXT NOT NULL,           -- Short description of the moment
    emotion_tag     TEXT,                    -- 'happy', 'funny', 'touching', 'surprising', 'sad'
    related_topics  TEXT,                    -- JSON array: ['music', 'Persona']
    session_id      TEXT,                    -- Links to the session it happened in
    importance      REAL NOT NULL DEFAULT 0.5,  -- 0.0-1.0, how memorable
    accessed_at     TEXT,                    -- Last time this was recalled
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Conversation log (raw messages, for context and re-processing)
CREATE TABLE conversation_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    session_id  TEXT NOT NULL,
    role        TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content     TEXT NOT NULL,
    emotion     TEXT,                   -- For assistant messages: the emotion tag
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Session summaries
CREATE TABLE session_summary (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES user_profile(id),
    session_id      TEXT NOT NULL,
    summary         TEXT NOT NULL,          -- LLM-generated summary of the session
    topics          TEXT,                   -- JSON array of main topics
    sentiment       TEXT,                   -- Overall sentiment: 'positive', 'neutral', 'negative'
    message_count   INTEGER NOT NULL,
    started_at      TEXT NOT NULL,
    ended_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Active context: what's happening RIGHT NOW (replaces each session)
-- "User is studying for exams", "We were discussing Persona 5 music"
CREATE TABLE active_context (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES user_profile(id),
    context_key TEXT NOT NULL,              -- 'current_activity', 'current_topic', 'mood_today'
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, context_key)
);

-- Indexes for common queries
CREATE INDEX idx_semantic_user_category ON semantic_memory(user_id, category);
CREATE INDEX idx_episodic_user_date ON episodic_memory(user_id, created_at DESC);
CREATE INDEX idx_episodic_user_importance ON episodic_memory(user_id, importance DESC);
CREATE INDEX idx_conversation_session ON conversation_log(user_id, session_id);
CREATE INDEX idx_session_summary_user ON session_summary(user_id, ended_at DESC);
```

### Schema Design Principles

- **`user_id` on every table** — even though it's single-user now, this makes multi-user trivial later
- **`session_id` is a TEXT UUID** — generated on each WebSocket connection, groups all messages in a session
- **`category` on semantic memory** — enables targeted retrieval ("give me all preferences" vs "give me all identity facts")
- **`importance` on episodic memory** — enables priority-based retrieval and decay
- **`emotion_tag` on episodic memory** — ties into Lachesis's existing emotion system (happy/sad/etc.)

---

## 5. Memory Lifecycle

### 5.1 Memory Creation

**Working Memory** — Automatic. Every message goes into `conversation_log`.

**Semantic Memory Extraction** — After each assistant turn, run a *lightweight LLM call* (or rule-based extraction):

```
Given the conversation:
User: "I just passed my JLPT N3!"
Assistant: "EMO:happy|JP:おめでとう！すごいね！|EN:Congratulations! That's amazing!"

Extract any NEW facts about the user. Output JSON:
{"facts": [{"category": "achievement", "key_fact": "User passed JLPT N3", "source": "extracted"}]}
```

This can be done with a cheap/fast model (e.g., Groq free tier) to avoid cost.

**Episodic Memory Creation** — Triggered by emotional significance:

```
Was this conversation moment emotionally significant?
Consider: strong emotions, first-time topics, milestones, humor, vulnerability.

If yes, output: {"significant": true, "summary": "...", "emotion_tag": "happy", "importance": 0.8}
If no, output: {"significant": false}
```

### 5.2 Memory Consolidation (Maintenance)

This is the key to preventing memory from becoming a "junk drawer" ([Towards Data Science](https://towardsdatascience.com/a-practical-guide-to-memory-for-autonomous-llm-agents/)):

**Daily / On session start:**
1. **Deduplicate semantic memory** — merge overlapping facts ("User likes music" + "User listens to J-Pop" → "User listens to J-Pop")
2. **Decay episodic memory** — reduce `importance` by a factor over time:
   ```
   new_importance = importance * 0.95 ^ days_since_accessed
   ```
   Episodes below 0.1 importance are candidates for consolidation into session summaries.
3. **Refresh accessed_at** — when an episode is recalled, set `accessed_at = now()` (rehearsal strengthens memory, just like human memory).

**Weekly / On demand:**
1. **Summarize old sessions** — If there are sessions without summaries, generate them.
2. **Consolidate episodes** — Group low-importance episodes into a single summary episode.
3. **Validate semantic facts** — Are any facts contradictory? (e.g., "User is a student" vs "User graduated") — flag for LLM to resolve.

### 5.3 Memory Retrieval

**On each user message:**

```python
async def get_memory_context(user_id: int, current_message: str) -> str:
    # 1. User profile facts (always included, compact)
    facts = db.query("SELECT category, key_fact FROM semantic_memory WHERE user_id = ?")

    # 2. Recent episodes (top 5-10 by importance + recency)
    episodes = db.query("""
        SELECT summary, emotion_tag, created_at
        FROM episodic_memory
        WHERE user_id = ? AND importance > 0.3
        ORDER BY importance * recency_score DESC
        LIMIT 10
    """)

    # 3. Last session summary
    last_summary = db.query("""
        SELECT summary FROM session_summary
        WHERE user_id = ? ORDER BY ended_at DESC LIMIT 1
    """)

    # 4. Active context
    context = db.query("SELECT context_key, value FROM active_context WHERE user_id = ?")

    # 5. Working memory (recent messages, last 10-20)
    recent = db.query("""
        SELECT role, content FROM conversation_log
        WHERE user_id = ? AND session_id = ?
        ORDER BY created_at DESC LIMIT 20
    """)

    return format_memory_block(facts, episodes, last_summary, context, recent)
```

**Relevance scoring for episodes** (simple but effective):

```python
import math
from datetime import datetime

def episode_score(episode, current_message: str) -> float:
    """Score an episode for retrieval relevance."""
    # Recency component (exponential decay)
    days_old = (datetime.now() - episode.created_at).days
    recency = math.exp(-0.05 * days_old)  # Half-life ~14 days

    # Importance component
    importance = episode.importance

    # Topic overlap component (simple keyword match)
    topic_overlap = len(set(episode.related_topics) & extract_keywords(current_message))
    topic_score = min(topic_overlap / 3.0, 1.0)  # Cap at 1.0

    # Weighted combination
    return 0.3 * recency + 0.4 * importance + 0.3 * topic_score
```

---

## 6. Prompt Integration

The memory block is injected into the system prompt. Here's how it fits with the existing `SYSTEM_PROMPT`:

```python
MEMORY_TEMPLATE = """
## Your Memories of {username}

### What You Know About Them
{semantic_facts}

### Recent Shared Moments
{recent_episodes}

### Last Time You Talked
{last_session_summary}

### What's Happening Now
{active_context}

### How You Feel About Them
{relationship_state}

Remember: These are YOUR memories. Reference them naturally in conversation when relevant.
Don't force references — only bring up memories when they naturally fit.
"""

# Final system prompt construction:
system_prompt = SYSTEM_PROMPT + "\n\n" + memory_block
```

### Token Budget Management

The total context window is limited. Allocate wisely:

| Component | Token Budget | Priority |
|-----------|-------------|----------|
| System prompt (character) | ~400 tokens | Fixed |
| Memory block | ~600 tokens | High |
| Working memory (recent msgs) | ~1500 tokens | High |
| Current response | ~500 tokens | Variable |
| **Total** | **~3000 tokens** | — |

If memory exceeds budget, trim in this order:
1. Reduce episode count (keep only top 5)
2. Condense session summary
3. Truncate working memory to last 10 messages
4. Summarize older semantic facts into fewer sentences

---

## 7. Custom SQLite vs LangMem SDK — Full Trade-Off Analysis

> This section replaces the previous "Alternative Approaches" with an in-depth comparison
> between the **recommended Custom SQLite** approach and the **LangMem SDK** approach,
> since these are the two most viable options for Lachesis.

### 7.1 How Each Approach Works

#### Custom SQLite — "Background Memory Manager"

```
User sends message
       │
       ▼
┌──────────────────────┐
│  Memory Retrieval    │ ← Direct SQL queries to SQLite
│  (your custom code)  │    Score-based: recency + importance + topic
└──────────┬───────────┘
           ▼
┌──────────────────────┐
│  Build system prompt │ ← Inject memory block as static text
│  (prompt_builder.py) │    into SYSTEM_PROMPT
└──────────┬───────────┘
           ▼
┌──────────────────────┐
│  LLM generates       │ ← No extra LLM calls for memory
│  response             │    Memory is passive context
└──────────┬───────────┘
           ▼
┌──────────────────────┐
│  Post-response       │ ← Optional: 1 lightweight LLM call
│  extraction          │    for fact/episode extraction
│  (background task)   │    (can use free Groq model)
└──────────────────────┘
```

**Key trait**: Memory is managed by YOUR code. The LLM never decides what to remember — extraction is a deterministic background process. Memory is always in the system prompt, the LLM doesn't need to "search" for it.

#### LangMem SDK — "Agent-Managed Memory via Tools"

```
User sends message
       │
       ▼
┌──────────────────────┐
│  Agent decides:      │ ← LLM chooses to call memory tools
│  "Should I remember  │    manage_memory or search_memory
│   or search?"        │    as part of ReAct loop
└──────────┬───────────┘
           ▼
┌──────────────────────┐
│  Tool execution      │ ← manage_memory → store.put()
│  (LangMem internals) │    search_memory → embedding similarity search
│                      │    Uses LangGraph BaseStore
└──────────┬───────────┘
           ▼
┌──────────────────────┐
│  LLM generates       │ ← Memory retrieved via tools,
│  response             │    injected as tool results
└──────────┬───────────┘
           ▼
┌──────────────────────┐
│  Agent decides:      │ ← LLM may call manage_memory again
│  "Should I save      │    to save new facts it learned
│   something?"        │    (another LLM round-trip)
└──────────────────────┘
```

**Key trait**: Memory is managed by the LLM itself via tool calls. The agent decides what to remember and when to search. Memory is retrieved on-demand via semantic search (embeddings).

---

### 7.2 Head-to-Head Comparison

#### A. Storage & Persistence

| Dimension | Custom SQLite | LangMem SDK |
|-----------|--------------|-------------|
| **Storage backend** | SQLite file (`lachesis.db`) | LangGraph `BaseStore` |
| **Survives restart?** | ✅ Yes — it's a file on disk | ⚠️ `InMemoryStore` = **NO** (lost on restart!) |
| **Persistent option** | Built-in | Requires `PostgresStore` → **must run Postgres** |
| **Backup** | Copy the `.db` file | `pg_dump` (if Postgres) or lose everything |
| **Multi-user ready** | Yes (via `user_id`) | Yes (via namespaces) |

> **⚠️ Critical finding**: LangMem's `InMemoryStore` does NOT persist across restarts.
> For a companion that remembers you, you'd need `PostgresStore` — which means
> **LangMem forces you into Postgres**, the very thing we chose SQLite to avoid.

**Winner**: Custom SQLite — persistence without infrastructure.

#### B. Memory Extraction (How memories are created)

| Dimension | Custom SQLite | LangMem SDK |
|-----------|--------------|-------------|
| **Who decides what to remember?** | Your code (deterministic) | The LLM (via `manage_memory` tool call) |
| **When does extraction happen?** | Post-response, background | During the agent loop (tool call round-trip) |
| **Cost per extraction** | 1 lightweight LLM call (can use free Groq) | 1+ agent tool calls (full model, more tokens) |
| **Reliability** | High — you control the prompt and schema | Medium — LLM may forget to call the tool |
| **Schema control** | Full — structured categories, confidence, emotion tags | Limited — flat `{"content": "..."}` items |
| **Episodic memory structure** | Custom: summary + emotion_tag + importance + topics | Generic: just text content in the item |
| **Semantic memory structure** | Custom: category + key_fact + confidence + source | Generic: just text content in the item |

> **Key insight**: With LangMem, if the LLM forgets to call `manage_memory` during a conversation,
> that memory is **permanently lost**. With Custom SQLite, your code always runs extraction —
> it's deterministic, not dependent on LLM judgment.

**Winner**: Custom SQLite — deterministic extraction with structured data.

#### C. Memory Retrieval (How memories are found)

| Dimension | Custom SQLite | LangMem SDK |
|-----------|--------------|-------------|
| **How retrieval works** | SQL queries + custom scoring function | Embedding-based semantic search |
| **Requires embeddings API?** | ❌ No | ✅ Yes (e.g., `openai:text-embedding-3-small`) |
| **Embedding cost** | $0 | ~$0.02/1K memories/month (small but recurring) |
| **Relevance scoring** | Your formula: `0.3*recency + 0.4*importance + 0.3*topic` | Cosine similarity of embeddings |
| **Can filter by category?** | ✅ `WHERE category = 'preference'` | ⚠️ Only via namespace tricks |
| **Can filter by emotion?** | ✅ `WHERE emotion_tag = 'happy'` | ❌ Not built-in |
| **Can sort by importance?** | ✅ `ORDER BY importance DESC` | ❌ No importance concept |
| **Always in context?** | ✅ Injected into every system prompt | ⚠️ Only if agent calls `search_memory` |
| **Latency** | ~1-5ms (local SQLite) | ~50-200ms (embedding API call) |

> **Key insight**: LangMem retrieval is *semantic* (finds conceptually similar things) but lacks
> the *structural* filters you need for roleplay ("show me all happy episodes" or "what are the
> user's preferences?"). Custom SQL gives you both semantic keyword matching AND structural filtering.
> Also, the agent must *choose* to search — if it doesn't call `search_memory`, it has no memories.

**Winner**: Custom SQLite — faster, structured, and always available (not dependent on agent choosing to search).

#### D. Integration with Current Codebase

| Dimension | Custom SQLite | LangMem SDK |
|-----------|--------------|-------------|
| **Changes to existing code** | New module, inject into `SYSTEM_PROMPT` | Change agent architecture significantly |
| **Fits current `stream_with_fallback`?** | ✅ Yes — memory is just prompt text | ⚠️ Must add memory tools to agent |
| **Fits current `SYSTEM_PROMPT`?** | ✅ Append memory block | ⚠️ Memory comes via tool results, not prompt |
| **Fits current LLM providers?** | ✅ Any provider (OpenRouter, Groq, etc.) | ⚠️ Need compatible ChatModel for tool calls |
| **Fits free model usage?** | ✅ Extraction can use free Groq | ⚠️ Agent tool calls use main model (costly) |
| **Dependency additions** | `sqlite3` (stdlib) only | `langmem` + `langgraph-store` + embedding provider |
| **Lines of code changed** | ~200-300 (new module) | ~100 (but changes agent loop) |

> **Current codebase context**: Lachesis uses `ChatOpenAI` from `langchain-openai` with a
> custom fallback chain. The agent in `graph.py` uses `create_react_agent`. LangMem would
> require adding `store=store` to the agent, adding memory tools to `ALL_TOOLS`, and ensuring
> the LLM provider supports tool calling for memory operations.

**Winner**: Custom SQLite — less invasive, works with existing architecture and free models.

#### E. Maintenance & Memory Lifecycle

| Dimension | Custom SQLite | LangMem SDK |
|-----------|--------------|-------------|
| **Memory decay** | ✅ Your formula: `importance * 0.95^days` | ❌ No built-in decay |
| **Deduplication** | ✅ `UNIQUE(user_id, category, key_fact)` + merge logic | ⚠️ Agent may create duplicates |
| **Consolidation** | ✅ Merge old episodes into summaries | ❌ No built-in consolidation |
| **Session summaries** | ✅ Dedicated table + LLM generation | ❌ Not a concept in LangMem |
| **Active context** | ✅ `active_context` table for "what's happening now" | ❌ Not a concept in LangMem |
| **Relationship tracking** | ✅ Custom fields (closeness, trust, etc.) | ❌ Not built-in |
| **Admin inspection** | ✅ SQL queries, easy debugging | ⚠️ Need to inspect LangGraph store |
| **Manual correction** | ✅ `UPDATE semantic_memory SET ...` | ⚠️ Must go through agent or API |

> **Key insight**: LangMem provides creation and search. It does NOT provide decay, consolidation,
> deduplication, or structured maintenance. You'd still need to build all of that yourself — on top
> of LangMem's abstractions. For a companion that needs months of coherent memory, maintenance
> is the hard part, and LangMem doesn't solve it.

**Winner**: Custom SQLite — full lifecycle control built into the schema.

#### F. Developer Experience

| Dimension | Custom SQLite | LangMem SDK |
|-----------|--------------|-------------|
| **Time to MVP** | ~3-5 days (full memory system) | ~1-2 days (basic remember/recall) |
| **Time to production-quality** | ~2 weeks (with consolidation) | ~3+ weeks (must add maintenance yourself) |
| **Debugging** | SQL queries, direct inspection | LangGraph store internals, tool call traces |
| **Documentation quality** | Your code + this doc | [LangMem docs](https://langchain-ai.github.io/langmem/) (good but evolving) |
| **Community support** | N/A (your code) | LangChain community, examples |
| **Breaking changes risk** | None (your code) | Medium (LangMem is young, APIs may change) |
| **Learning curve** | SQL + your architecture | LangMem API + LangGraph store concepts |

**Winner**: Tie — Custom SQLite is more upfront work but less hidden complexity.

---

### 7.3 The Verdict

| Category | Custom SQLite | LangMem SDK |
|----------|:------------:|:-----------:|
| **Storage & Persistence** | ✅ | ❌ (needs Postgres) |
| **Memory Extraction** | ✅ | ⚠️ |
| **Memory Retrieval** | ✅ | ⚠️ |
| **Codebase Integration** | ✅ | ⚠️ |
| **Maintenance Lifecycle** | ✅ | ❌ |
| **Developer Experience** | ~ | ~ |
| **Cost (money)** | ✅ ($0 with free models) | ⚠️ (embedding API costs) |
| **Cost (latency)** | ✅ (~5ms SQLite) | ❌ (~100ms+ embedding calls) |

### Recommendation: **Custom SQLite**

For Lachesis specifically, LangMem solves a problem you don't have (generic memory for generic agents) while creating problems you don't want (Postgres dependency, embedding costs, no decay, no structured categories). The custom approach gives you exactly the roleplay-specific memory system you need with zero infrastructure.

### When LangMem WOULD Be the Right Choice

- You're building a **multi-user SaaS product** and need battle-tested memory infrastructure
- You already run **Postgres** for other parts of the app
- You want **embedding-based semantic search** across thousands of users' memories
- You're building a **generic agent framework**, not a specialized companion
- Your team is already deeply invested in the **LangGraph ecosystem**

### 7.4 Other Alternatives (Brief)

| Approach | One-Line Summary | When to Use |
|----------|-----------------|-------------|
| **Letta/MemGPT** | Agent self-edits its own memory blocks via tool calls | Research-grade, premium feel, high cost |
| **Simple JSON** | Single JSON file + LLM summarization | 1-hour prototype, refine later |
| **Mem0** | Managed memory API (cloud service) | Don't want to manage storage at all |
| **Zep** | Temporal knowledge graph for long-term memory | Need time-aware relationship tracking |

---

## 8. What the Agent Remembers

### Semantic Memory Categories

| Category | Examples |
|----------|----------|
| `identity` | Name, age, nationality, occupation |
| `preference` | Favorite music, food, anime, games |
| `interest` | Hobbies, topics they enjoy discussing |
| `personality` | Communication style, humor type, introvert/extrovert |
| `schedule` | "Has classes on weekdays", "Usually online at night" |
| `relationship` | "Has a cat named Mochi", "Close with their sister" |
| `skill` | "Learning Japanese (N3 level)", "Plays guitar" |

### Episodic Memory Triggers

Not every conversation is memorable. Create episodes when:
- User shares something **personal** (first time talking about family, fears, dreams)
- Strong **emotion** detected (user was very happy, sad, frustrated)
- **Milestone** events (passed exam, got a job, birthday)
- **First time** discussing a topic (first time talking about anime, first time using Japanese)
- **Humor** or **shared jokes** emerge ("we started calling the cat 'the boss'")
- User **corrects** the character ("actually I don't like coffee, I prefer tea")

### Relationship State

Track the evolving relationship as a simple state:

```json
{
    "closeness": 0.7,          // 0.0 (stranger) to 1.0 (close friend)
    "trust_level": 0.6,        // How open the user is
    "last_interaction": "2026-05-31T22:00:00",
    "interaction_count": 42,
    "preferred_topics": ["anime", "music", "Japanese"],
    "communication_style": "casual, uses English and Japanese mix"
}
```

This is stored in `active_context` and updated over time.

---

## 9. Implementation Roadmap

### Phase 1: Foundation (MVP Memory)

**Goal**: Lachesis remembers basic facts across sessions.

1. Create `backend/app/memory/` module
2. Set up SQLite database with schema above
3. Implement `conversation_log` writing (every message)
4. Implement session summary generation (on WebSocket disconnect)
5. Implement basic semantic memory extraction (keyword/rule-based first, LLM later)
6. Inject memory block into system prompt

**Deliverable**: After restarting the app, Lachesis knows your name and what you talked about last time.

### Phase 2: Episodic Memory

**Goal**: Lachesis remembers specific moments emotionally.

1. Add episodic memory extraction (LLM-based detection of memorable moments)
2. Implement relevance-based episode retrieval
3. Add importance decay and consolidation cron job
4. Wire episodes into the memory block

**Deliverable**: "Remember when we talked about your cat for the first time? You were so happy!"

### Phase 3: Smart Maintenance

**Goal**: Memory stays clean and relevant without manual management.

1. Implement automatic deduplication of semantic facts
2. Add episodic memory consolidation (merge old episodes)
3. Implement token budget management (trim memory when context is too long)
4. Add `/memory` admin commands (view, edit, delete memories from chat)

**Deliverable**: Self-maintaining memory that doesn't degrade over months of use.

### Phase 4: Advanced (Optional)

- **Topic-based retrieval**: Use embeddings to find semantically relevant episodes
- **Relationship evolution**: Track how closeness/trust changes over time
- **Memory rehearsal**: Periodically reference old memories to strengthen them (like human recall)
- **Export/import**: Backup and restore memories
- **Multi-user support**: Already designed for it via `user_id`

---

## File Structure (Proposed)

```
backend/app/memory/
    __init__.py
    database.py          # SQLite connection, schema initialization
    models.py            # Dataclasses for memory entries
    store.py             # CRUD operations (save_message, get_facts, etc.)
    extractor.py         # LLM-based fact + episode extraction
    retrieval.py         # Score-based memory retrieval for prompt
    consolidation.py     # Decay, dedup, summary generation
    prompt_builder.py    # Build the memory block for system prompt
```

---

## Key References

- [Multi-Layered Memory Architectures for LLM Agents](https://arxiv.org/abs/2603.29194) — Academic paper on working/episodic/semantic layers
- [LangMem Conceptual Guide](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/) — LangChain's memory SDK
- [Mem0: Long-Term Memory for AI Agents](https://mem0.ai/blog/long-term-memory-ai-agents) — Three types of long-term memory
- [Letta/MemGPT Patterns](https://github.com/NirDiamant/Agent_Memory_Techniques) — Self-editing memory blocks
- [Redis: Long-Term Memory Architectures](https://redis.io/blog/long-term-memory-architectures-ai-agents/) — Practical architecture guide
- [Practical Guide to Memory for Autonomous LLM Agents](https://towardsdatascience.com/a-practical-guide-to-memory-for-autonomous-llm-agents/) — Memory curation best practices
