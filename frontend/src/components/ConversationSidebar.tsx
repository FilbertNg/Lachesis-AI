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
  hana: "🌸",
  yuki: "❄️",
  ren: "🗡️",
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
        <span>💬 Conversations</span>
        <button className="sidebar-close" onClick={onClose} title="Close sidebar">
          ✕
        </button>
      </div>
      <button className="new-chat-btn" onClick={onNew}>
        ＋ New Chat
      </button>
      <div className="conversation-list">
        {conversations.length === 0 ? (
          <p className="sidebar-empty">No conversations yet</p>
        ) : (
          conversations.map((conv) => (
            <div key={conv.id} className="conversation-row">
              {/* Normal state — conversation item + delete icon */}
              <button
                className={`conversation-item ${conv.id === activeId ? "active" : ""}`}
                onClick={() => {
                  if (confirmDeleteId !== conv.id) onSelect(conv.id);
                }}
                title={conv.display_name}
                style={{ display: confirmDeleteId === conv.id ? "none" : undefined }}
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
                <span
                  className="conv-delete-trigger"
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteId(conv.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.stopPropagation();
                      setConfirmDeleteId(conv.id);
                    }
                  }}
                  title="Delete conversation"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                    <path d="M2 4h10M5 4V2.5A.5.5 0 0 1 5.5 2h3a.5.5 0 0 1 .5.5V4M6 6.5v3M8 6.5v3M3.5 4l.5 7.5a1 1 0 0 0 1 .5h4a1 1 0 0 0 1-.5L10.5 4" />
                  </svg>
                </span>
              </button>

              {/* Confirm-delete state — replaces the row content */}
              {confirmDeleteId === conv.id && (
                <div className="conv-delete-confirm">
                  <span className="conv-delete-label">Delete this chat?</span>
                  <div className="conv-delete-actions">
                    <button
                      className="conv-btn-delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(conv.id);
                        setConfirmDeleteId(null);
                      }}
                    >
                      Delete
                    </button>
                    <button
                      className="conv-btn-cancel"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteId(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
