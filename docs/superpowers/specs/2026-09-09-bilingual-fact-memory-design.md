# Bilingual Fact Memory — Design

**Date**: 2026-09-09
**Status**: Design (awaiting plan)
**Author**: brainstorming session with Lachesis

## Context

Semantic memory has never recorded anything. Verified against the live database
at `backend/data/lachesis.db`:

| Layer | Mechanism | Rows |
|-------|-----------|------|
| Working messages (`conversation_log`) | direct log | 24 |
| Session summaries (`session_summary`) | **LLM** | 18 |
| Semantic facts (`semantic_memory`) | English regex | **0** |
| Episodic moments (`episodic_memory`) | English keywords | **0** |

`memory/extractor.py::_FACT_PATTERNS` is 13 English regexes — `I like X`,
`I live in X`, `I have a X named Y`. Confirmed by running `extract_facts()`
directly:

```
EN  I like ramen              -> ['[preference] Likes ramen']
EN  I have a cat named Mochi  -> ['[relationship] Has a cat named Mochi']
JP  ラーメンが好きです           -> (nothing extracted)
JP  モチという猫を飼っています     -> (nothing extracted)
JP  私はエンジニアです            -> (nothing extracted)
```

The user's logged history is 3 Japanese messages to 9 Latin, so both languages
are in real use and one of them records nothing. The pattern across the four
layers is that the LLM-based layer works in both languages and the rule-based
layers do not.

### A rejected approach, recorded so it is not retried

An earlier proposal was to add character-bigram scoring to `get_relevant_facts`
so Japanese messages could match stored facts. It was implemented and measured
against a seeded database: output for Japanese messages was **byte-identical**
to the existing code. Stored facts are Latin script and Japanese messages are
kana — two strings in different writing systems share no character bigrams.
Bigram scoring also added noise to English ranking (`"ramen tonight?"` surfaced
`"Likes late night coding"` on an accidental substring).

Bigrams only become useful once Japanese text exists in the fact row, which is
what `said_as` below provides. They must stay script-gated.

## Goals

1. Facts are extracted from Japanese **and** English input.
2. A fact stated in one language is recalled when asked in the other —
   one memory, not two parallel sets.
3. Extraction never touches the response critical path.
4. Extraction cost stays proportionate: a handful of calls per conversation,
   not one per message.
5. The character can echo the user's original phrasing back naturally.

## Non-goals

- **Episodic memory stays as-is.** Its `_EPISODE_TRIGGER_WORDS` sets are
  English-only and it also holds 0 rows, but it is out of scope by decision.
  Record the gap in CLAUDE.md rather than widening this change.
- No embedding-based fact retrieval. It would put a network round-trip on the
  pre-stream window that the cold-turn filler exists to mask.
- No change to session summaries, which already work in both languages.
- No new UI. Facts remain invisible to the user, as today.

## Core mechanism

Replace regex extraction with a single LLM pass that runs on a rolling window,
writes a canonical English key plus the user's original phrasing, and let the
ranking match against whichever field shares the message's script.

```
every 10 messages (and once on disconnect)
   |  background task — asyncio.create_task, never awaited by the response
get_recent_messages(session_id, limit=20)
   |
LLM: extract personal facts -> JSON [{category, fact_en, said_as}, ...]
   |
validate category in VALID_CATEGORIES; drop unknown
   |
upsert_fact(...)  ->  UNIQUE(user_id, category, key_fact) dedupes on English
```

### Why every 10 messages

`MAX_HISTORY = 20` in `websocket.py`, counting **both** roles — roughly ten
exchanges. Within that window the LLM already sees every message verbatim, so
extraction is not what makes a fact usable *now*; its job is to capture a fact
**before it scrolls out of the window**.

Extracting every 10 messages over a 20-message window therefore gives 2x safety
margin: a fact is always extracted while still visible. It also means:

- **Small windows.** Each extraction sees at most 20 messages, avoiding the
  lost-in-the-middle failure of summarising a 100-message transcript at once.
- **Self-healing.** Consecutive windows overlap by 10 messages, so a transient
  LLM failure is retried on the next cycle with no marker to reset.
- **Crash-tolerant.** At most 10 messages of facts are lost if the process dies.
- **Bounded cost.** A 40-message conversation costs 4 extraction calls, versus
  20 for per-message extraction.

### Trigger: a watermark, not a modulo

`store.get_session_message_count(session_id)` already exists and counts
`conversation_log` rows across both roles. `handle_text_chat` calls
`log_message` **before** `asyncio.create_task(_run_extraction(...))`, so the
count already includes the current turn by the time the trigger is evaluated.

The obvious `count % 10 == 0` is wrong. A turn that errors logs only the user
message — `log_message` for the assistant is guarded by `if assistant_text:` —
so the count can step 9 -> 11 and skip the multiple entirely, and every
subsequent trigger for that session is off by one.

Use a watermark on `SessionState` instead:

```python
# SessionState
last_fact_extraction_count: int = 0

# trigger
if count - session.last_fact_extraction_count >= FACT_EXTRACTION_INTERVAL:
    await extract_facts_llm(session_id, user_id)
    session.last_fact_extraction_count = count
```

This fires on any increment pattern and never drifts. The watermark advances
only after a **successful** extraction, so a failed call is naturally retried on
the next turn rather than waiting a full cycle.

On `load_conversation`, initialise the watermark to the loaded conversation's
current message count. Without this, resuming a 200-message conversation would
immediately trigger an extraction over a window that has already been processed.

A final sweep runs from `finalize_session` on disconnect to cover the remainder
(a session ending at message 27 leaves messages 21-27 unextracted).

## Schema

One nullable column, added idempotently:

```sql
ALTER TABLE semantic_memory ADD COLUMN said_as TEXT;
```

Dedupe stays on `UNIQUE(user_id, category, key_fact)` where `key_fact` is the
**English** canonical form. This is the mechanism that satisfies goal 2: saying
"I like ramen" on Monday and 「ラーメンが好き」 on Friday updates one row rather
than creating two. Encoding the phrasing into `key_fact` instead would make the
UNIQUE constraint see distinct strings and defeat the whole design.

`said_as` is populated **only when the original phrasing is not already Latin
script**, so an English-only conversation costs nothing against the 800-character
memory budget.

There is no migration mechanism in `memory/database.py` — the schema is applied
with `CREATE TABLE IF NOT EXISTS` only. Add a guarded `ALTER` run from the
existing `lifespan` startup path, in the style of `purge_removed_user_info_fields`:

```python
def _ensure_said_as_column() -> None:
    """Idempotent: add semantic_memory.said_as if an older DB predates it."""
    cols = {r["name"] for r in db.query_all("PRAGMA table_info(semantic_memory)")}
    if "said_as" not in cols:
        db.execute("ALTER TABLE semantic_memory ADD COLUMN said_as TEXT")
        db.commit()
```

Migration risk is nil on the author's machine — `semantic_memory` has 0 rows —
but the guard keeps it safe on any database that does have rows.

## Ranking

`get_relevant_facts` currently scores `len(set(message.split()) & set(fact.split()))`.
With `said_as` there is finally Japanese text in the row to match against:

```
word overlap   vs  key_fact  -> always
bigram overlap vs  said_as   -> only when the message contains kana/kanji
```

Script-gating is what makes bigrams safe here. They never touch English text, so
the noise measured in the rejected approach cannot recur. Weighting keeps
whole-word matches dominant, with `updated_at` as the tiebreak, preserving
today's English behaviour exactly.

Because `upsert_fact` refreshes `updated_at` on every re-extraction, a fact
mentioned repeatedly across overlapping windows naturally ranks higher on the
recency tiebreak. This is a desirable side effect, not an accident to design out.

## Prompt injection

`prompt_builder._format_facts` renders `said_as` inline when present:

```
### What You Know About Them
Preference: • Likes ramen — said as 「ラーメンが好き」
Relationship: • Has a cat named Mochi — said as 「モチという猫」
Identity: • Lives in Jakarta
```

The English half is what the character reasons over — matching the rest of the
prompt, which is English. The quoted original lets it echo the user's own words
back in Japanese rather than translating them afresh.

The existing 800-character budget and 15-fact cap are unchanged. `said_as`
lengthens rows only for facts stated in Japanese; the existing trim loop already
handles overflow by dropping the lowest-ranked facts.

## Files touched

**New**

- `backend/app/memory/fact_extraction.py` (~120 lines) — extraction prompt,
  JSON parsing, category validation, upsert. Kept separate so `extractor.py`
  does not grow while absorbing a new responsibility.
- `backend/tests/test_fact_extraction.py` — see Testing.

**Modified**

- `memory/extractor.py` — delete `_FACT_PATTERNS` and `extract_facts`
  (~110 lines). Keeps episode detection and session summaries.
- `memory/models.py` — `SemanticFact` gains `said_as: str | None = None`.
  Restore `VALID_CATEGORIES`, this time **enforced** on LLM output. (The
  2026-09-09 cleanup audit removed it as dead with the note "delete or enforce";
  this enforces it.)
- `memory/store.py` — `upsert_fact` and `get_all_facts` carry `said_as`;
  `get_relevant_facts` gains script-aware scoring.
- `memory/database.py` — the guarded `ALTER TABLE`.
- `memory/prompt_builder.py` — `_format_facts` renders `said_as`.
- `memory/__init__.py` — export the new extraction entry point.
- `websocket.py` — `SessionState` gains `last_fact_extraction_count`;
  `_run_extraction` gates fact extraction on the watermark above; episode
  detection stays per-turn as today. `load_conversation` seeds the watermark.
- `CLAUDE.md` — replace the "fact relevance is whitespace overlap" gotcha;
  record that episodic memory remains English-only.

## Error handling

- **LLM unavailable or failing.** Log a warning and return. The next 10-message
  cycle retries over an overlapping window; the disconnect sweep is a second
  chance. Facts are lost only if every attempt covering a message fails before
  it scrolls past 20. `stream_with_fallback`'s provider chain
  (Gemini -> OpenRouter -> Groq -> Ollama) already applies.
- **Malformed JSON.** Parse defensively — the response may be markdown-wrapped,
  as `extractor.py`'s summary parser already assumes. On failure, log and drop
  the batch. Never raise into the background task.
- **Unknown category.** Drop that fact rather than the batch, and log it.
- **Absurd facts.** Keep the existing 3-200 character bound on fact text.
- **Empty window.** Skip when there are fewer than 2 messages, matching
  `generate_session_summary`.

Every path is inside `asyncio.create_task`, so no failure can reach the user's
response.

## Testing

Unit, with a mocked LLM — no network in the suite:

1. Well-formed JSON produces the expected `upsert_fact` calls.
2. Markdown-wrapped JSON parses.
3. Malformed JSON logs and drops without raising.
4. An unknown category drops one fact, not the batch.
5. **Convergence**: an English statement and its Japanese equivalent produce
   **one row**, with `said_as` set on the Japanese pass.
6. `said_as` stays NULL for Latin-only input.
7. Script-aware ranking: a Japanese message retrieves a fact whose `said_as` is
   Japanese; an English message still ranks by whole-word overlap and is
   unaffected by any bigram scoring.
8. The `ALTER TABLE` guard is idempotent across two runs.
9. **Watermark**: a turn that logs only a user message (assistant errored)
   still triggers extraction on the following turn — the 9 -> 11 case does not
   skip a cycle, and a failed extraction does not advance the watermark.

Ranking tests reuse the seeded-database harness built for the Decision 4
investigation.

## Effort

Roughly +240 lines, -110 lines, one schema column, eight new tests.

## Open questions

None. Cross-language recall, extraction cadence, and storage language were all
settled during the brainstorming session.
