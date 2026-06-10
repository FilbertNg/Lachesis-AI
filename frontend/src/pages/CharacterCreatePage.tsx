/**
 * CharacterCreatePage — Full-page character creation/editing form.
 *
 * Sticky header with navigation, scrollable form area,
 * and sticky footer with submit/reset buttons.
 *
 * In edit mode (URL: /edit/:id), loads existing character data.
 */
import { useParams, useNavigate } from "react-router-dom";
import { CharacterForm } from "../components/CharacterForm/CharacterForm";
import { useCharacterCreate } from "../hooks/useCharacterCreate";

export function CharacterCreatePage() {
  const navigate = useNavigate();
  const { id: editId } = useParams<{ id: string }>();
  const ctx = useCharacterCreate(editId);

  const handleSubmit = async () => {
    const success = await ctx.submit();
    if (success) {
      navigate("/");
    }
  };

  const pageTitle = ctx.isEditMode
    ? `✏️ Edit: ${ctx.form.name_en || ctx.editId}`
    : "✨ Create Character";
  const submitLabel = ctx.isEditMode
    ? "Save Changes"
    : "✨ Create Character";

  if (ctx.loading) {
    return (
      <div className="create-page">
        <header className="create-header">
          <div className="create-header-left">
            <button className="create-back-btn" onClick={() => navigate("/")}>
              ← Back to Chat
            </button>
          </div>
          <h1 className="create-title">Loading character…</h1>
          <div className="create-header-right" />
        </header>
        <main className="create-content" style={{ alignItems: "center", justifyContent: "center" }}>
          <div style={{ fontSize: 48 }}>⏳</div>
          <p style={{ color: "var(--text-muted)" }}>Loading character data…</p>
        </main>
      </div>
    );
  }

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
        <h1 className="create-title">{pageTitle}</h1>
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
            {ctx.submitting ? "Saving…" : submitLabel}
          </button>
        </div>
      </footer>
    </div>
  );
}
