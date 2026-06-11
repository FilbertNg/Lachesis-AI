import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const API_URL = `http://localhost:${backendPort}`;

interface CharacterCard {
  id: string;
  name: string;
  name_en: string;
  tagline: string;
  emoji: string;
  color: string;
}

export function CharacterSelectPage() {
  const navigate = useNavigate();
  const [characters, setCharacters] = useState<CharacterCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/characters`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        setCharacters(data.characters ?? data);
        setLoading(false);
      })
      .catch((err) => {
        console.error("[CharacterSelect] Failed to fetch characters:", err);
        setError(err instanceof Error ? err.message : "Failed to load characters");
        setLoading(false);
      });
  }, []);

  const handleSelect = (characterId: string) => {
    navigate(`/chat?character=${characterId}`);
  };

  return (
    <div className="character-select-page">
      <div>
        <h1 className="character-select-title">Lachesis AI</h1>
        <p className="character-select-subtitle">Choose your companion</p>
      </div>

      <div className="character-cards">
        {loading && (
          <p style={{ color: "var(--text-muted)" }}>Loading characters…</p>
        )}

        {error && (
          <p style={{ color: "var(--accent)" }}>Failed to load characters: {error}</p>
        )}

        {!loading &&
          characters.map((char) => (
            <div
              key={char.id}
              className="character-card"
              onClick={() => handleSelect(char.id)}
            >
              <div
                className="character-card-portrait"
                style={{ background: `${char.color}20` }}
              >
                {char.emoji}
              </div>
              <div className="character-card-name">{char.name}</div>
              <div className="character-card-name-en">{char.name_en}</div>
              <div className="character-card-tagline">{char.tagline}</div>
            </div>
          ))}

        {/* Create character card */}
        <div
          className="character-card character-card-create"
          onClick={() => navigate("/create")}
        >
          <div
            className="character-card-portrait"
            style={{
              background: "transparent",
              border: "2px dashed var(--border)",
              borderRadius: "50%",
            }}
          >
            ＋
          </div>
          <div className="character-card-name" style={{ color: "var(--text-muted)" }}>
            Create Character
          </div>
          <div className="character-card-tagline">Design your own companion</div>
        </div>
      </div>
    </div>
  );
}
