/**
 * CharacterCreatePage — Full-page character creation form.
 *
 * Sticky header with navigation, scrollable form area,
 * and sticky footer with submit/reset buttons.
 */
import { useNavigate } from "react-router-dom";
import { CharacterForm } from "../components/CharacterForm/CharacterForm";
import { useCharacterCreate } from "../hooks/useCharacterCreate";

export function CharacterCreatePage() {
  const navigate = useNavigate();
  const ctx = useCharacterCreate();

  const handleSubmit = async () => {
    const success = await ctx.submit();
    if (success) {
      navigate("/");
    }
  };

  return (
    <div className="create-page">
      {/* ── Sticky Header ──────────────────────────────────────────────── */}
      <header className="create-header">
        <div className="create-header-left">
          <button
            className="create-back-btn"
            onClick={() => navigate("/")}
            title="Back to chat"
          >
            ← Back to Chat
          </button>
        </div>
        <h1 className="create-title">✨ Create Character</h1>
        <div className="create-header-right">
          {/* Spacer for centering */}
        </div>
      </header>

      {/* ── Scrollable Form Area ───────────────────────────────────────── */}
      <main className="create-content">
        <CharacterForm ctx={ctx} />
      </main>

      {/* ── Sticky Footer ──────────────────────────────────────────────── */}
      <footer className="create-footer">
        {ctx.submitError && (
          <div className="create-submit-error">
            ⚠️ {ctx.submitError}
          </div>
        )}
        <div className="create-footer-actions">
          <button
            type="button"
            className="create-reset-btn"
            onClick={ctx.reset}
            disabled={ctx.submitting}
          >
            Reset
          </button>
          <button
            type="button"
            className="create-submit-btn"
            onClick={handleSubmit}
            disabled={ctx.submitting}
          >
            {ctx.submitting ? "Creating…" : "✨ Create Character"}
          </button>
        </div>
      </footer>
    </div>
  );
}
