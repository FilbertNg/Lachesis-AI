# Session Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement lazy session creation (no auto-session on connect), conversation deletion UI, and proper session reset when deleting the active conversation.

**Architecture:** Backend gains a `conversation_created` flag on `SessionState` and a `_ensure_conversation()` helper that lazily creates the DB record on first chat. Frontend gains a delete button per conversation row in the sidebar with confirmation popover, and a `resetSession` WebSocket message for when the active conversation is deleted.

**Tech Stack:** Python/FastAPI (backend), React/TypeScript (frontend), SQLite (storage)

---

### Task 1: Add `conversation_created` flag and `_ensure_conversation()` to backend

**Files:**
- Modify: `backend/app/websocket.py:44-72` (SessionState + new helper)

- [ ] **Step 1: Add `conversation_created` flag to `SessionState.__init__`**

In `backend/app/websocket.py`, add the flag to the `__init__` method of `SessionState`:

```python
class SessionState:
    """Per-WebSocket-connection session state."""

    def __init__(self) -> None:
        self.character: CharacterProfile = get_character()
        self.history: list[dict] = []  # [{role, content}, ...]
        self.session_id: str = uuid.uuid4().hex[:16]  # Short unique session ID
        self.user_id: int = 1  # Default user for now
        self.conversation_created: bool = False  # Lazy: True after first chat creates DB record
```

- [ ] **Step 2: Add `_ensure_conversation()` helper function**

Add this async helper after the `SessionState` class (around line 73), before `_dispatch_sentences`:

```python
async def _ensure_conversation(
    websocket: WebSocket,
    session: SessionState,
) -> None:
    """Lazily create a conversation record in DB on first chat message.

    If the conversation was already created (or loaded from history), this is a no-op.
    """
    if session.conversation_created:
        return
    from app.memory import create_conversation
    conv = create_conversation(session.session_id, session.character.id, session.user_id)
    session.conversation_created = True
    await websocket.send_json({
        "type": "conversation_created",
        "conversation_id": conv["id"],
        "display_name": conv["display_name"],
    })
```

- [ ] **Step 3: Commit**

```bash
git add backend/app/websocket.py
git commit -m "feat(session): add conversation_created flag and _ensure_conversation helper"
```

---

### Task 2: Wire lazy creation into `handle_text_chat` and `handle_audio_chat`

**Files:**
- Modify: `backend/app/websocket.py:153-160` (handle_text_chat)
- Modify: `backend/app/websocket.py:290-324` (handle_audio_chat)

- [ ] **Step 1: Add `_ensure_conversation` call to `handle_text_chat`**

At the top of `handle_text_chat`, right after the docstring, add the call before any LLM work:

```python
async def handle_text_chat(
    websocket: WebSocket,
    user_message: str,
    session: SessionState,
    tts_engine: TTSEngine | None = None,
    use_agent: bool = False,
) -> None:
    """Handle a text chat message: send to LLM or agent, stream parsed sentences back.

    Uses the session's character for the system prompt and the session's
    conversation history for memory. Logs all messages to persistent memory.
    """
    # Lazy-create conversation record on first chat
    await _ensure_conversation(websocket, session)

    character = session.character
    # ... rest unchanged
```

- [ ] **Step 2: Add `_ensure_conversation` call to `handle_audio_chat`**

In `handle_audio_chat`, add the call right before the STT transcription is fed to `handle_text_chat`:

```python
async def handle_audio_chat(
    websocket: WebSocket,
    audio_data_b64: str,
    session: SessionState,
    stt_engine: WhisperEngine,
    tts_engine: TTSEngine | None = None,
    use_agent: bool = False,
) -> None:
    """Handle an audio chat message: decode → STT → LLM/agent → stream sentences."""
    try:
        # Lazy-create conversation record on first audio chat
        await _ensure_conversation(websocket, session)

        # Decode base64 audio
        audio_bytes = base64.b64decode(audio_data_b64)
        # ... rest unchanged
```

- [ ] **Step 3: Commit**

```bash
git add backend/app/websocket.py
git commit -m "feat(session): lazy-create conversation on first chat message"
```

---

### Task 3: Update WebSocket endpoint — remove auto-creation, add reset_session, guard finalize

**Files:**
- Modify: `backend/app/main.py:268-403` (websocket_endpoint)

- [ ] **Step 1: Remove auto `create_conversation` on connect**

In `backend/app/main.py`, in the `websocket_endpoint` function, remove the conversation creation block that runs immediately on connect. The current code (lines 274-285) is:

```python
    # Per-session state: character + conversation memory
    session = SessionState()

    # Create a new conversation record in DB
    conv = create_conversation(session.session_id, session.character.id, session.user_id)
    await websocket.send_json({
        "type": "conversation_created",
        "conversation_id": conv["id"],
        "display_name": conv["display_name"],
    })

    logger.info("WebSocket client connected (default character: %s, conversation: %s)",
                session.character.name, conv["display_name"])
```

Replace with:

```python
    # Per-session state: character + conversation memory (no DB record until first chat)
    session = SessionState()

    logger.info("WebSocket client connected (default character: %s)", session.character.name)
```

- [ ] **Step 2: Add `reset_session` message handler**

Add a new `elif` block in the message loop, right after the `load_conversation` handler (before the `else` clause for unknown types):

```python
            elif msg_type == "reset_session":
                # Reset session state after deleting active conversation
                session.session_id = uuid.uuid4().hex[:16]
                session.conversation_created = False
                session.history.clear()
                logger.info("Session reset — new session_id: %s", session.session_id[:8])
```

- [ ] **Step 3: Guard finalize on disconnect**

Replace the `WebSocketDisconnect` handler (lines 393-400):

```python
    except WebSocketDisconnect:
        logger.info("WebSocket client disconnected [%s]", session.character.id)
        # Only finalize if a conversation was actually created
        if session.conversation_created:
            try:
                update_conversation_count(session.session_id, session.user_id)
                await finalize_session(session.session_id, session.user_id)
            except Exception as e:
                logger.warning("Failed to finalize session %s: %s", session.session_id[:8], e)
```

- [ ] **Step 4: Also guard in `new_conversation` handler**

The `new_conversation` handler currently does `update_conversation_count` before creating a new session. Guard it:

```python
            elif msg_type == "new_conversation":
                # Save current conversation count before switching (if one exists)
                if session.conversation_created:
                    update_conversation_count(session.session_id, session.user_id)
                # Create fresh session state
                old_char_id = session.character.id
                session.history.clear()
                session.session_id = uuid.uuid4().hex[:16]
                # Restore character (stay on same character)
                session.character = CHARACTERS.get(old_char_id, CHARACTERS["hana"])
                # Create new conversation record (explicit user action)
                conv = create_conversation(session.session_id, session.character.id, session.user_id)
                session.conversation_created = True
                await websocket.send_json({
                    "type": "conversation_created",
                    "conversation_id": conv["id"],
                    "display_name": conv["display_name"],
                })
                logger.info("New conversation: %s", conv["display_name"])
```

- [ ] **Step 5: Also guard in `load_conversation` handler**

The `load_conversation` handler also does `update_conversation_count` before switching. Guard it too:

```python
            elif msg_type == "load_conversation":
                conversation_id = data.get("conversation_id", "")
                conv_data = get_conversation(conversation_id, session.user_id)
                if conv_data is None:
                    await websocket.send_json({
                        "type": "error",
                        "message": f"Conversation not found: {conversation_id}",
                    })
                    continue
                # Save current conversation count before switching (if one exists)
                if session.conversation_created:
                    update_conversation_count(session.session_id, session.user_id)
                # Switch to loaded conversation
                session.session_id = conversation_id
                session.conversation_created = True
                session.history.clear()
                # Switch character if different
                conv_char_id = conv_data["character_id"]
                if conv_char_id in CHARACTERS and conv_char_id != session.character.id:
                    session.character = CHARACTERS[conv_char_id]
                    await websocket.send_json({
                        "type": "character_changed",
                        "character": session.character.to_api_dict(),
                    })
                # Load messages into session history
                messages = conv_data.get("messages", [])
                for msg in messages[-20:]:
                    session.history.append({"role": msg["role"], "content": msg["content"]})
                # Send loaded messages to frontend
                await websocket.send_json({
                    "type": "conversation_loaded",
                    "conversation_id": conversation_id,
                    "display_name": conv_data["display_name"],
                    "character_id": conv_data["character_id"],
                    "messages": messages,
                })
                logger.info("Loaded conversation: %s (%d messages)",
                            conv_data["display_name"], len(messages))
```

- [ ] **Step 6: Remove unused import**

Remove `create_conversation` from the import at line 18 if it's only used in the websocket_endpoint. Actually, it IS still used in `new_conversation` handler, so keep it. But `uuid` is needed in the `reset_session` handler — it's already imported via the `import uuid` in websocket.py. In main.py, the `new_conversation` handler uses `__import__("uuid").uuid4().hex[:16]` — update to use `uuid` properly. Add `import uuid` to main.py's top-level imports (it's not there currently). Then replace the inline import:

In the `new_conversation` handler, replace:
```python
                session.session_id = __import__("uuid").uuid4().hex[:16]
```
with:
```python
                session.session_id = uuid.uuid4().hex[:16]
```

And add `import uuid` near the top of main.py (after `import logging`).

- [ ] **Step 7: Commit**

```bash
git add backend/app/main.py
git commit -m "feat(session): lazy session creation, reset_session msg, guard finalize"
```

---

### Task 4: Add `deleteConversation` and `resetSession` to frontend WebSocket hook

**Files:**
- Modify: `frontend/src/hooks/useWebSocket.ts`
- Modify: `frontend/src/types.ts`

- [ ] **Step 1: Add new types to `types.ts`**

Add a `ResetSessionMessage` to the client messages and ensure the `ServerMessage` union is updated if needed. In `frontend/src/types.ts`, add after the `NewConversationMessage`:

```typescript
export interface ResetSessionMessage {
  type: "reset_session";
}

export type ClientMessage =
  | TextMessage
  | AudioMessage
  | SwitchCharacterMessage
  | GetCharactersMessage
  | ClearHistoryMessage
  | LoadConversationMessage
  | NewConversationMessage
  | ResetSessionMessage;
```

- [ ] **Step 2: Add `deleteConversation` and `resetSession` to the hook's return interface**

In `frontend/src/hooks/useWebSocket.ts`, add to `UseWebSocketReturn` interface:

```typescript
  /** Delete a conversation by ID. */
  deleteConversation: (id: string) => void;
  /** Reset backend session (new session_id, no DB record). */
  resetSession: () => void;
```

- [ ] **Step 3: Implement `deleteConversation`**

Add the callback inside `useWebSocket()`, after `newConversation`:

```typescript
  const deleteConversation = useCallback((id: string) => {
    fetch(`${API_URL}/conversations/${id}`, { method: "DELETE" })
      .then((r) => {
        if (!r.ok) throw new Error(`Delete failed: ${r.status}`);
        // If deleted the active conversation, reset state
        if (id === activeConversationId) {
          setActiveConversationId(null);
          setActiveConversationName("");
          setChatHistory([]);
          setSentences([]);
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          // Tell backend to reset its session too
          wsRef.current?.send(JSON.stringify({ type: "reset_session" }));
        }
        fetchConversations();
      })
      .catch((err) => console.error("[API] Failed to delete conversation:", err));
  }, [activeConversationId, fetchConversations]);
```

Note: We need to use a ref for `activeConversationId` in the callback to avoid stale closures, or include it in the dependency array. The simpler approach is to use the state value directly since React will re-create the callback when `activeConversationId` changes (it's in the dependency array).

- [ ] **Step 4: Implement `resetSession`**

```typescript
  const resetSession = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ type: "reset_session" }));
    setActiveConversationId(null);
    setActiveConversationName("");
    setChatHistory([]);
    setSentences([]);
    setCurrentEmotion("neutral");
    setAudioChunk(null);
  }, []);
```

- [ ] **Step 5: Add both to the return object**

Add to the return statement:

```typescript
    deleteConversation,
    resetSession,
```

- [ ] **Step 6: Commit**

```bash
git add frontend/src/types.ts frontend/src/hooks/useWebSocket.ts
git commit -m "feat(frontend): add deleteConversation and resetSession to WS hook"
```

---

### Task 5: Add delete button with confirmation to ConversationSidebar

**Files:**
- Modify: `frontend/src/components/ConversationSidebar.tsx`
- Modify: `frontend/src/index.css` (sidebar styles)

- [ ] **Step 1: Update ConversationSidebar props and component**

Replace the entire `ConversationSidebar.tsx` with:

```tsx
import { useState } from "react";
import type { ConversationInfo } from "../types";

interface ConversationSidebarProps {
  conversations: ConversationInfo[];
  activeId: string | null;
  isOpen: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  characterEmojis?: Record<string, string>;
}

/** Character ID → emoji fallback map. */
const CHAR_EMOJIS: Record<string, string> = {
  hana: "\u{1F338}",
  yuki: "❄️",
  ren: "\u{1F5E1}️",
};

export function ConversationSidebar({
  conversations,
  activeId,
  isOpen,
  onSelect,
  onNew,
  onDelete,
  onClose,
  characterEmojis = {},
}: ConversationSidebarProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (!isOpen) return null;

  const emojis = { ...CHAR_EMOJIS, ...characterEmojis };

  return (
    <aside className="conversation-sidebar">
      <div className="sidebar-header">
        <span>{"💬"} Conversations</span>
        <button className="sidebar-close" onClick={onClose} title="Close sidebar">
          {"✕"}
        </button>
      </div>
      <button className="new-chat-btn" onClick={onNew}>
        {"\u+FF0B"} New Chat
      </button>
      <div className="conversation-list">
        {conversations.length === 0 ? (
          <p className="sidebar-empty">No conversations yet</p>
        ) : (
          conversations.map((conv) => (
            <div key={conv.id} className="conversation-row">
              <button
                className={`conversation-item ${conv.id === activeId ? "active" : ""}`}
                onClick={() => onSelect(conv.id)}
                title={conv.display_name}
              >
                <span className="conv-emoji">{emojis[conv.character_id] || "💬"}</span>
                <div className="conv-info">
                  <span className="conv-name">{conv.display_name}</span>
                  {conv.last_message && (
                    <span className="conv-preview">
                      {conv.last_message.length > 50
                        ? conv.last_message.slice(0, 50) + "…"
                        : conv.last_message}
                    </span>
                  )}
                  <span className="conv-meta">
                    {conv.message_count} msg{conv.message_count !== 1 ? "s" : ""}
                  </span>
                </div>
              </button>
              <button
                className="conv-delete-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteId(conv.id);
                }}
                title="Delete conversation"
              >
                {"🗑️"}
              </button>
              {confirmDeleteId === conv.id && (
                <div className="conv-delete-confirm">
                  <span>Delete?</span>
                  <button
                    className="confirm-yes"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(conv.id);
                      setConfirmDeleteId(null);
                    }}
                  >
                    Delete
                  </button>
                  <button
                    className="confirm-no"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteId(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
```

- [ ] **Step 2: Add CSS for delete button and confirmation popover**

Add these styles to `frontend/src/index.css`, after the existing `.conv-meta` styles (around line 783):

```css
/* ── Conversation Delete ──────────────────────────────────────────────── */

.conversation-row {
  position: relative;
  display: flex;
  align-items: flex-start;
}

.conversation-row .conversation-item {
  flex: 1;
  min-width: 0;
}

.conv-delete-btn {
  position: absolute;
  top: 10px;
  right: 6px;
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 0.8rem;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
  opacity: 0;
  transition: opacity 0.15s, color 0.15s;
  z-index: 1;
}

.conversation-row:hover .conv-delete-btn {
  opacity: 0.6;
}

.conv-delete-btn:hover {
  opacity: 1 !important;
  color: #e74c3c;
}

.conv-delete-confirm {
  position: absolute;
  top: 50%;
  right: 30px;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: 4px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
  z-index: 2;
  font-size: 0.72rem;
  white-space: nowrap;
}

.conv-delete-confirm span {
  color: var(--text-muted);
  font-size: 0.7rem;
}

.confirm-yes {
  background: #e74c3c;
  color: white;
  border: none;
  border-radius: 4px;
  padding: 3px 8px;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.confirm-yes:hover {
  background: #c0392b;
}

.confirm-no {
  background: var(--surface-hover);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 3px 8px;
  font-size: 0.7rem;
  cursor: pointer;
}

.confirm-no:hover {
  background: var(--border);
}
```

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/ConversationSidebar.tsx frontend/src/index.css
git commit -m "feat(frontend): add delete button with confirmation to conversation sidebar"
```

---

### Task 6: Wire delete handler in App.tsx

**Files:**
- Modify: `frontend/src/App.tsx:21-37,104-117`

- [ ] **Step 1: Destructure `deleteConversation` from useWebSocket**

In `frontend/src/App.tsx`, update the destructuring to include `deleteConversation`:

```typescript
  const {
    chatHistory,
    isConnected,
    isStreaming,
    sendText,
    currentEmotion,
    audioChunk,
    activeCharacter,
    characters,
    switchCharacter,
    conversations,
    activeConversationId,
    activeConversationName,
    loadConversation,
    newConversation,
    deleteConversation,
  } = useWebSocket();
```

- [ ] **Step 2: Pass `onDelete` prop to ConversationSidebar**

Update the `<ConversationSidebar>` JSX:

```tsx
      <ConversationSidebar
        conversations={conversations}
        activeId={activeConversationId}
        isOpen={sidebarOpen}
        onSelect={(id) => {
          loadConversation(id);
          setSidebarOpen(false);
        }}
        onNew={() => {
          newConversation();
          setSidebarOpen(false);
        }}
        onDelete={deleteConversation}
        onClose={() => setSidebarOpen(false)}
      />
```

- [ ] **Step 3: Commit**

```bash
git add frontend/src/App.tsx
git commit -m "feat(frontend): wire deleteConversation to sidebar in App"
```

---

### Task 7: Run type-check and test

**Files:** None (verification only)

- [ ] **Step 1: Run TypeScript type-check**

```bash
cd frontend && npx tsc --noEmit
```

Expected: No errors. If there are errors related to the new `onDelete` prop or missing types, fix them.

- [ ] **Step 2: Run backend tests**

```bash
cd backend && uv run pytest
```

Expected: All 40 tests pass. If any fail, investigate and fix.

- [ ] **Step 3: Final commit if any fixes were needed**

```bash
git add -A
git commit -m "fix: resolve type-check or test issues from session management changes"
```
