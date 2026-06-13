import { useEffect, useRef } from "react";
import type { ChatMessage } from "../types";

/** Emotion → color mapping. */
const EMOTION_COLORS: Record<string, string> = {
  happy: "#fbbf24",
  sad: "#60a5fa",
  thinking: "#a78bfa",
  angry: "#ef4444",
  surprise: "#f97316",
  shy: "#f472b6",
  neutral: "#9ca3af",
};

interface ChatBoxProps {
  chatHistory: ChatMessage[];
  isStreaming: boolean;
}

export function ChatBox({ chatHistory, isStreaming }: ChatBoxProps) {
  const chatBoxRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new messages.
  // Uses scrollTo on the chat-box element directly instead of scrollIntoView
  // on a child ref — scrollIntoView propagates up through ALL ancestor scroll
  // containers (including overflow:hidden ones), which was scrolling the
  // split-layout parent and creating a gap at the bottom.
  useEffect(() => {
    const el = chatBoxRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [chatHistory]);

  if (chatHistory.length === 0 && !isStreaming) {
    return (
      <div className="chat-box empty">
        <p className="chat-placeholder">Send a message to start chatting 💬</p>
      </div>
    );
  }

  return (
    <div className="chat-box" ref={chatBoxRef}>
      {chatHistory.map((msg, i) => {
        if (msg.role === "user") {
          return (
            <div key={i} className="chat-bubble user-bubble">
              <p className="bubble-text">{msg.content}</p>
            </div>
          );
        }

        // Assistant message
        const color = EMOTION_COLORS[msg.emotion || "neutral"] ?? EMOTION_COLORS.neutral;

        // Pending TTS: show typing indicator until audio starts playing
        if (msg.isPending) {
          return (
            <div key={i} className="chat-bubble assistant-bubble fade-in" style={{ borderLeftColor: color }}>
              {msg.emotion && (
                <span className="emotion-tag" style={{ color }}>
                  [{msg.emotion}]
                </span>
              )}
              <div className="typing-indicator">
                <span className="typing-dot" />
                <span className="typing-dot" />
                <span className="typing-dot" />
              </div>
            </div>
          );
        }

        // Streaming raw text: show with typing cursor
        if (msg.isStreaming) {
          return (
            <div key={i} className="chat-bubble assistant-bubble streaming" style={{ borderLeftColor: color }}>
              <p className="bubble-text streaming-text">
                {msg.content}<span className="streaming-cursor" />
              </p>
            </div>
          );
        }

        // Fully parsed sentence (revealed after TTS starts playing)
        return (
          <div key={i} className="chat-bubble assistant-bubble fade-in" style={{ borderLeftColor: color }}>
            {msg.emotion && (
              <span className="emotion-tag" style={{ color }}>
                [{msg.emotion}]{msg.animation ? ` (ANIM:${msg.animation})` : ""}{msg.action ? ` (Action: ${msg.action})` : msg.wink ? " (Action: wink)" : ""}
              </span>
            )}
            {msg.japanese && <p className="bubble-jp">{msg.japanese}</p>}
            {msg.english && <p className="bubble-en">{msg.english}</p>}
          </div>
        );
      })}
      {isStreaming && chatHistory.length > 0 &&
        chatHistory[chatHistory.length - 1]?.role === "user" && (
          <div className="chat-bubble assistant-bubble fade-in">
            <div className="typing-indicator">
              <span className="typing-dot" />
              <span className="typing-dot" />
              <span className="typing-dot" />
            </div>
          </div>
        )}
    </div>
  );
}
