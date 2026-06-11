import { useState, useCallback, useEffect, useRef, type KeyboardEvent } from "react";

interface TextInputProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  /** External value to inject (e.g. live speech transcript). */
  externalValue?: string;
  /** Whether the mic is actively listening (controls append vs overwrite). */
  isListening?: boolean;
  /** Current voice input language (e.g. "en-US" or "ja-JP"). */
  voiceLang: string;
  /** Callback when user toggles voice language. */
  onVoiceLangChange: (lang: string) => void;
  /** Callback when user toggles mic on/off. */
  onMicToggle: () => void;
  /** Whether speech recognition is available. */
  isMicAvailable: boolean;
}

export function TextInput({
  onSend,
  disabled,
  externalValue,
  isListening,
  voiceLang,
  onVoiceLangChange,
  onMicToggle,
  isMicAvailable,
}: TextInputProps) {
  const [text, setText] = useState("");
  // Remember what was in the box before the mic started listening,
  // so we APPEND the transcript instead of overwriting user-typed text.
  const baseRef = useRef("");

  // When mic starts listening, snapshot the current text as the base
  useEffect(() => {
    if (isListening) {
      baseRef.current = text;
    }
  }, [isListening]); // eslint-disable-line react-hooks/exhaustive-deps

  // Append live transcript to the saved base text
  useEffect(() => {
    if (externalValue !== undefined && isListening) {
      setText(baseRef.current + externalValue);
    }
  }, [externalValue, isListening]);

  const handleSend = useCallback(() => {
    if (!text.trim()) return;
    onSend(text.trim());
    setText("");
  }, [text, onSend]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  return (
    <div className="text-input-row">
      {/* Language pill toggle */}
      <button
        className={`lang-pill ${voiceLang === "ja-JP" ? "jp-active" : ""}`}
        onClick={() => onVoiceLangChange(voiceLang === "en-US" ? "ja-JP" : "en-US")}
        title={voiceLang === "en-US" ? "Switch to Japanese" : "Switch to English"}
        disabled={isListening}
      >
        {voiceLang === "en-US" ? "EN" : "JP"}
      </button>

      {/* Text area */}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Type or speak a message... (Enter to send)"
        disabled={disabled}
        rows={2}
      />

      {/* Mic button */}
      <button
        className={`mic-btn-inline ${isListening ? "recording" : ""}`}
        onClick={onMicToggle}
        disabled={disabled || !isMicAvailable}
        title={isListening ? "Stop listening" : "Start voice input"}
      >
        {isListening ? "⏹" : "🎤"}
      </button>

      {/* Send button */}
      <button
        className="send-btn"
        onClick={handleSend}
        disabled={disabled || !text.trim()}
        title="Send message"
      >
        ➤
      </button>
    </div>
  );
}
