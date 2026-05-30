import { useState } from "react";
import type { CharacterInfo } from "../types";

interface CharacterSelectorProps {
  characters: CharacterInfo[];
  activeCharacter: CharacterInfo | null;
  onSelect: (characterId: string) => void;
  disabled?: boolean;
}

export function CharacterSelector({
  characters,
  activeCharacter,
  onSelect,
  disabled,
}: CharacterSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (!activeCharacter || characters.length === 0) {
    return (
      <button className="character-btn" disabled>
        Loading...
      </button>
    );
  }

  return (
    <div className="character-selector">
      <button
        className="character-btn"
        onClick={() => setIsOpen(!isOpen)}
        disabled={disabled}
        title={`${activeCharacter.name} (${activeCharacter.name_en}) — click to switch`}
      >
        {activeCharacter.emoji} {activeCharacter.name_en}
      </button>

      {isOpen && (
        <>
          <div className="character-overlay" onClick={() => setIsOpen(false)} />
          <div className="character-dropdown">
            <div className="character-dropdown-header">Choose a character</div>
            {characters.map((char) => (
              <button
                key={char.id}
                className={`character-option ${char.id === activeCharacter.id ? "active" : ""}`}
                onClick={() => {
                  if (char.id !== activeCharacter.id) {
                    onSelect(char.id);
                  }
                  setIsOpen(false);
                }}
                disabled={disabled}
              >
                <span className="character-option-emoji">{char.emoji}</span>
                <span className="character-option-info">
                  <span className="character-option-name">{char.name}</span>
                  <span className="character-option-tagline">{char.tagline}</span>
                </span>
                {char.id === activeCharacter.id && (
                  <span className="character-option-check">✓</span>
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
