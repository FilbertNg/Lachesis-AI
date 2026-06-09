# Session Management: Lazy Creation + Conversation Deletion

**Date**: 2026-06-09
**Status**: Approved

## Problem

1. Every frontend page load immediately creates a new conversation in the database, even if the user never chats. This clutters the sidebar with empty sessions.
2. There is no way to delete conversations from the frontend.
3. Loading an existing conversation and chatting should append to it, not create a new session.

## Design

### Lazy Session Creation

**Current flow**: WebSocket connect → `create_conversation()` in DB → send `conversation_created` to frontend.

**New flow**: WebSocket connect → in-memory `SessionState` only (no DB record). Conversation is created on first chat message.

#### SessionState changes (`websocket.py`)

Add a `conversation_created: bool = False` flag to `SessionState`.

New helper `_ensure_conversation()`:
```python
async def _ensure_conversation(websocket, session):
    if not session.conversation_created:
        conv = create_conversation(session.session_id, session.character.id, session.user_id)
        session.conversation_created = True
        await websocket.send_json({
            "type": "conversation_created",
            "conversation_id": conv["id"],
            "display_name": conv["display_name"],
        })
```

Called at the top of `handle_text_chat` and `handle_audio_chat` before LLM processing.

#### WebSocket endpoint changes (`main.py`)

- **On connect**: Create `SessionState` but do NOT call `create_conversation()`. Do NOT send `conversation_created`.
- **On `text` / `audio`**: `_ensure_conversation()` runs first, then LLM proceeds. SQLite INSERT takes <1ms vs seconds of LLM streaming — zero perceptible delay.
- **On `load_conversation`**: Sets `session.session_id = loaded_id`, `session.conversation_created = True`, loads messages as before.
- **On `new_conversation`**: Creates conversation immediately (explicit user action), sets `conversation_created = True`.
- **On disconnect**: If `session.conversation_created == False`, skip `update_conversation_count()` and `finalize_session()`. Nothing to finalize.

#### Frontend changes (`useWebSocket.ts`)

- Remove auto-session expectation from `ws.onopen`. `activeConversationId` starts `null`.
- `conversation_created` handler already sets `activeConversationId` — fires when first message triggers lazy creation.
- Add `deleteConversation(id)` function: `DELETE /conversations/{id}`, then refresh list. If deleted ID was active, emit a `conversation_deleted` state reset.

### Conversation Deletion

**Backend**: Already has `DELETE /conversations/{id}` and `delete_conversation()` in store. No changes needed.

**Frontend (`ConversationSidebar.tsx`)**:

- Add a trash icon (🗑️) button on each conversation row, right-aligned, visible on hover.
- Clicking trash shows a small confirmation popover below the button: "Delete this conversation?" with "Cancel" and "Delete" options.
- On confirm: call `onDelete(id)` prop, which triggers `deleteConversation()` in `useWebSocket`.

**Deleting the active conversation** (`App.tsx` / `useWebSocket.ts`):
- If deleted conversation was the active one:
  - Clear `activeConversationId` to `null`
  - Clear `chatHistory` to `[]`
  - Send `reset_session` WebSocket message so backend generates a new `session_id` and sets `conversation_created = False`
  - Next message from user will create a fresh conversation

#### New WebSocket message: `reset_session`

Backend handler:
```python
elif msg_type == "reset_session":
    session.session_id = uuid.uuid4().hex[:16]
    session.conversation_created = False
    session.history.clear()
```

No response needed — frontend already cleared its own state.

## Files Changed

| File | Change |
|------|--------|
| `backend/app/websocket.py` | Add `conversation_created` flag, `_ensure_conversation()` helper |
| `backend/app/main.py` | Remove auto-creation on connect. Add `_ensure_conversation` calls in text/audio. Skip finalize when no conversation. Add `reset_session` handler. |
| `frontend/src/hooks/useWebSocket.ts` | Add `deleteConversation()`. No auto-session on connect. Handle active-deleted state. Add `resetSession()`. |
| `frontend/src/components/ConversationSidebar.tsx` | Trash icon per row, confirmation popover, `onDelete` prop |
| `frontend/src/App.tsx` | Wire `deleteConversation`, handle "deleted active" reset |

## Edge Cases

- **Load conversation → chat**: `conversation_created = True`, session_id set to loaded ID. Messages append to loaded conversation. No new conversation created.
- **Load conversation → delete it**: Frontend clears state, sends `reset_session`. Next chat creates fresh conversation.
- **New Chat button**: Explicitly creates a new conversation immediately (existing behavior preserved).
- **Disconnect without chatting**: No empty conversation in DB. No finalize/summary attempted.
