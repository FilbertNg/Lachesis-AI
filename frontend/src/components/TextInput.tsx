import { useState, useCallback, useEffect, useRef, type KeyboardEvent } from "react";

interface TextInputProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  /** External value to inject (e.g. live speech transcript). */
  externalValue?: string;
  /** Whether the mic is actively listening (controls append vs overwrite). */
  isListening?: boolean;
}

export function TextInput({ onSend, disabled, externalValue, isListening }: TextInputProps) {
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
    <div className="text-input">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Type or speak a message... (Enter to send)"
        disabled={disabled}
        rows={2}
      />
      <button onClick={handleSend} disabled={disabled || !text.trim()}>
        Send
      </button>
    </div>
  );
}
