# Phase 0 — LLM Provider Priority Reorder

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Gemini the primary LLM provider (currently OpenRouter is first), keeping OpenRouter and Groq as fallbacks.

**Architecture:** Single one-line reorder of the `PROVIDER_CHAIN` list in `provider.py`. The rest of the system reads this list, so no other changes are needed for routing.

**Tech Stack:** Python 3.13, langchain-openai, existing provider chain in `backend/app/llm/provider.py`.

**Spec reference:** `docs/superpowers/specs/2026-06-13-user-info-and-document-knowledge-design.md` → "Config Changes" section.

---

### Task 0.1: Reorder PROVIDER_CHAIN so Gemini is first

**Files:**
- Modify: `backend/app/llm/provider.py:74-78` (the `PROVIDER_CHAIN` list)
- Verify: `backend/tests/test_provider.py` (may assert order — update if so)

- [ ] **Step 1: Read the current chain and the provider test**

Read `backend/app/llm/provider.py` lines 72–95 and `backend/tests/test_provider.py` in full. Note any test that asserts the order or first element of `PROVIDER_CHAIN` / behavior of `get_llm()`.

- [ ] **Step 2: Change the chain order**

In `backend/app/llm/provider.py`, replace the `PROVIDER_CHAIN` definition:

```python
PROVIDER_CHAIN: list[tuple[str, str, object]] = [
    ("OPENROUTER_API_KEY", "OpenRouter", get_openrouter_llm),
    ("GROQ_API_KEY", "Groq", get_groq_llm),
    ("GOOGLE_API_KEY", "Gemini", get_gemini_llm),
]
```

with:

```python
PROVIDER_CHAIN: list[tuple[str, str, object]] = [
    ("GOOGLE_API_KEY", "Gemini", get_gemini_llm),
    ("OPENROUTER_API_KEY", "OpenRouter", get_openrouter_llm),
    ("GROQ_API_KEY", "Groq", get_groq_llm),
]
```

- [ ] **Step 3: Add/adjust a test asserting the new order**

In `backend/tests/test_provider.py`, ensure there is a test pinning the order. If one already exists, update its expectation; otherwise add:

```python
def test_provider_chain_gemini_first():
    """Gemini must be the primary provider, then OpenRouter, then Groq."""
    from app.llm.provider import PROVIDER_CHAIN

    names = [name for _env, name, _factory in PROVIDER_CHAIN]
    assert names == ["Gemini", "OpenRouter", "Groq"]
```

- [ ] **Step 4: Run the provider tests**

Run: `cd backend && uv run pytest tests/test_provider.py -v`
Expected: PASS (all provider tests, including the new/updated order test).

- [ ] **Step 5: Run the full suite to confirm nothing else broke**

Run: `cd backend && uv run pytest -q`
Expected: all previously-passing tests still pass.

- [ ] **Step 6: Commit**

```bash
git add backend/app/llm/provider.py backend/tests/test_provider.py
git commit -m "feat(llm): prioritize Gemini over OpenRouter/Groq"
```

---

## Notes for the executing agent

- This change is intentionally tiny and independent — safe to ship on its own before any other phase.
- `get_llm()` and `stream_with_fallback()` iterate `PROVIDER_CHAIN` in order, so reordering the list is sufficient; do not add branching logic.
- If `GOOGLE_API_KEY` is not set in `.env`, `get_llm()` falls through to the next configured provider automatically — no error.
- Do not change the Ollama last-resort fallback behavior.
