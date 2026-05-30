import { useState, useCallback, useEffect, type KeyboardEvent } from "react";

interface TextInputProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  /** External value to inject (e.g. live speech transcript). */
  externalValue?: string;
}

export function TextInput({ onSend, disabled, externalValue }: TextInputProps) {
  const [text, setText] = useState("");

  // Sync external value (speech transcript) into the input
  useEffect(() => {
    if (externalValue !== undefined) {
      setText(externalValue);
    }
  }, [externalValue]);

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
