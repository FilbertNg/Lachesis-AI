# User Info Redesign — Identity, Bubble Preferences, Free-Text Fields

**Date**: 2026-06-14
**Status**: Approved → executing

## Goal

Restructure the Knowledge & Profile → "About You" (User Info) form so it reads as
clean identity + bubble preferences + free-text sections, and improve its UI.
Edit frontend, backend, and the LLM prompt block; remove dropped fields thoroughly.

## Field changes

| Section | Field | Control | Status |
|---------|-------|---------|--------|
| Identity | nickname | short text | keep |
| Identity | pronouns | short text | keep |
| Identity | **background** | **textarea (free big text)** | **NEW** (absorbs occupation + removed identity fields) |
| Preferences | interests | ListEditor (bubble list) | keep, control change |
| Preferences | likes | ListEditor | keep, control change |
| Preferences | dislikes | ListEditor | keep, control change |
| Goals & Relationship | goal | textarea (free big text) | keep, control change |
| Goals & Relationship | relationship_to_character | textarea (free big text) | keep, control change |
| Notes | notes | textarea (free big text) | keep, control change |
| Notes | focus | textarea (free big text) | keep, control change |

**Removed thoroughly**: `age_range`, `region`, `timezone`, `native_language`,
`languages_learning`, `communication_style`, `occupation`.

**Background** placeholder/hint (free text — Enter = newline):
> "Tell the character about yourself — your age, occupation, where you're from,
> anything that shapes who you are."

## Data model

Schema is key/value rows (`user_info` table) → **no schema migration**. Changes are
code-level only:

- `backend/app/memory/user_info.py`
  - `USER_INFO_FIELDS`: drop 7 removed keys, add `background: "str"`.
  - `_GROUPS`: mirror the 4 sections (Identity, Preferences, Goals & Relationship, Notes).
  - `format_user_info_block`: unchanged logic (already skips empty keys), just renders the new set.
- `backend/tests/test_user_info.py`: drop refs to removed keys; update the "known field keys" assertion.
- Frontend `UserInfoForm.tsx`: new `FIELD_GROUPS` with per-field control types
  (`text` | `textarea` | `list`); render accordingly, reusing `ListEditor`.
- Old DB rows for removed keys are harmless dead data (reads only iterate known
  keys), but to be **thorough**, add a one-time purge of removed keys at module import
  / DB init.

## UI design

- Reuse `frontend/src/components/CharacterForm/ListEditor.tsx` (pill/bubble list —
  text + Add button, Enter to add, × to remove) for interests/likes/dislikes. Same
  visual language as the character creator.
- Identity: nickname + pronouns in a 2-col row; Background as a wide textarea below.
- Goal / Relationship / Notes / Focus: multi-row textareas (Enter = newline).
- Section cards: subtle border, icon + title header, tighter spacing. Existing
  midnight-blush CSS variables (`--surface`, `--border`, `--accent`, etc.).
- Keep the Global / This-conversation scope toggle + Save button.

New `UserInfoFieldControl` type: `"text" | "textarea" | "list"`. `fieldsToDraft` /
`draftToFields` generalized to handle `textarea` like `text` (plain string).

## Scope (not changing)

- `useUserInfo.ts` (already field-agnostic).
- `assemble.py`, `websocket.py` wiring (already call `format_user_info_block`).
- `main.py` endpoints (already validate against `USER_INFO_FIELDS`).
- Documents tab, response-style selector.

## Verification

- `cd backend && uv run pytest` (update `test_user_info.py`).
- `cd frontend && npx tsc --noEmit`.
- Manual: open About You, confirm fields/controls, type multiline text (Enter newlines),
  add/remove preference pills, save in both scopes.
