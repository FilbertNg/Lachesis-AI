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
  const bottomRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory]);

  if (chatHistory.length === 0 && !isStreaming) {
    return (
      <div className="chat-box empty">
        <p className="chat-placeholder">Send a message to start chatting 💬</p>
      </div>
    );
  }

  return (
    <div className="chat-box">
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

        // Fully parsed sentence
        return (
          <div key={i} className="chat-bubble assistant-bubble fade-in" style={{ borderLeftColor: color }}>
            {msg.emotion && (
              <span className="emotion-tag" style={{ color }}>
                [{msg.emotion}]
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
      <div ref={bottomRef} />
    </div>
  );
}
