/**
 * ListEditor — Editable list of string items displayed as removable pills.
 *
 * Used for: traits, catchphrases, likes, dislikes, emotional tendencies.
 * Enter to add, click X to remove, Backspace on empty input removes last item.
 */
import { useState, type KeyboardEvent } from "react";

interface ListEditorProps {
  /** Current list of strings. */
  items: string[];
  /** Callback when the list changes. */
  onChange: (items: string[]) => void;
  /** Placeholder text for the input. */
  placeholder?: string;
}

export function ListEditor({ items, onChange, placeholder = "Type and press Enter to add…" }: ListEditorProps) {
  const [input, setInput] = useState("");

  const addItem = () => {
    const trimmed = input.trim();
    if (trimmed && !items.includes(trimmed)) {
      onChange([...items, trimmed]);
      setInput("");
    }
  };

  const removeItem = (index: number) => {
    onChange(items.filter((_, i) => i !== index));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addItem();
    } else if (e.key === "Backspace" && input === "" && items.length > 0) {
      removeItem(items.length - 1);
    }
  };

  return (
    <div className="list-editor">
      <div className="list-pills">
        {items.map((item, i) => (
          <span key={i} className="list-pill">
            {item}
            <button
              type="button"
              className="list-pill-remove"
              onClick={() => removeItem(i)}
              title={`Remove "${item}"`}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="list-input-row">
        <input
          type="text"
          className="form-input list-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
        />
        <button
          type="button"
          className="list-add-btn"
          onClick={addItem}
          disabled={!input.trim()}
        >
          Add
        </button>
      </div>
    </div>
  );
}
