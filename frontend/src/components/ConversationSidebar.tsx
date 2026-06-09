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
                🗑️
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
