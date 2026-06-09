/**
 * ColorPicker — Color swatch + hex text input.
 *
 * Wraps native <input type="color"> with a styled swatch circle
 * and a manual hex text input.
 */
import { useState, useEffect, useRef } from "react";

interface ColorPickerProps {
  /** Current hex color value (e.g. "#7c3aed"). */
  value: string;
  /** Callback when color changes. */
  onChange: (color: string) => void;
}

export function ColorPicker({ value, onChange }: ColorPickerProps) {
  const [text, setText] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);

  // Sync text with prop changes
  useEffect(() => {
    setText(value);
  }, [value]);

  const handleSwatchChange = (newColor: string) => {
    setText(newColor);
    onChange(newColor);
  };

  const handleTextChange = (newText: string) => {
    setText(newText);
    // Only propagate if valid hex
    if (/^#[0-9a-fA-F]{6}$/.test(newText)) {
      onChange(newText);
    }
  };

  const handleTextBlur = () => {
    // Reset to last valid value if invalid
    if (!/^#[0-9a-fA-F]{6}$/.test(text)) {
      setText(value);
    }
  };

  return (
    <div className="color-picker">
      <div
        className="color-swatch"
        style={{ background: value }}
        onClick={() => inputRef.current?.click()}
        title="Pick color"
      >
        <input
          ref={inputRef}
          type="color"
          value={value}
          onChange={(e) => handleSwatchChange(e.target.value)}
          tabIndex={-1}
        />
      </div>
      <input
        ref={textRef}
        type="text"
        className="form-input color-hex-input"
        value={text}
        onChange={(e) => handleTextChange(e.target.value)}
        onBlur={handleTextBlur}
        maxLength={7}
        placeholder="#7c3aed"
      />
    </div>
  );
}
