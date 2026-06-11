interface UnsavedChangesModalProps {
  onDiscard: () => void;
  onSave: () => void;
  onBack: () => void;
  isSaving?: boolean;
}

export function UnsavedChangesModal({ onDiscard, onSave, onBack, isSaving }: UnsavedChangesModalProps) {
  return (
    <div className="unsaved-modal-overlay" onClick={onBack}>
      <div className="unsaved-modal" onClick={(e) => e.stopPropagation()}>
        <div className="unsaved-modal-icon">⚠️</div>
        <h3 className="unsaved-modal-title">Your changes haven&apos;t been saved</h3>
        <div className="unsaved-modal-actions">
          <button className="unsaved-btn unsaved-btn-discard" onClick={onDiscard}>
            Discard
          </button>
          <button className="unsaved-btn unsaved-btn-save" onClick={onSave} disabled={isSaving}>
            {isSaving ? "Saving…" : "Save"}
          </button>
          <button className="unsaved-btn unsaved-btn-back" onClick={onBack}>
            Back
          </button>
        </div>
      </div>
    </div>
  );
}
