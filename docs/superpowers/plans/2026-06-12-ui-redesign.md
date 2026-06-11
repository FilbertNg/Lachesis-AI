# UI/UX Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the Lachesis AI frontend with a midnight blush color palette, character select landing page, settings overlay system, avatar subtitles, chat streaming animation, and CSS modularization.

**Architecture:** The settings panels (Animations, Models, Voice & Display) swap into the chat panel's space via a mutually exclusive state variable. The avatar panel stays always visible. Character Select becomes the landing page at `/`, with chat at `/chat`. CSS is split into modular files by concern.

**Tech Stack:** React 19, React Router 7, TypeScript, Three.js, @pixiv/three-vrm, pure CSS (no Tailwind)

**Spec:** `docs/superpowers/specs/2026-06-12-ui-redesign-design.md`

---

## File Structure

### New Files
- `frontend/src/styles/variables.css` — Color palette + shared tokens
- `frontend/src/styles/base.css` — Reset, body, typography
- `frontend/src/styles/character-select.css` — Landing page styles
- `frontend/src/styles/chat.css` — Chat messages, input, streaming animation
- `frontend/src/styles/settings.css` — Settings overlay panels, unsaved modal
- `frontend/src/styles/avatar.css` — Avatar panel, subtitle bar
- `frontend/src/styles/sidebar.css` — Conversation sidebar
- `frontend/src/styles/components.css` — Buttons, toggles, cards, badges
- `frontend/src/pages/CharacterSelectPage.tsx` — Character selection landing page
- `frontend/src/components/AvatarSubtitleBar.tsx` — TTS-synced subtitles over avatar
- `frontend/src/components/VoiceDisplayPanel.tsx` — Merged Voice & Display settings
- `frontend/src/components/SettingsOverlay.tsx` — Wrapper that swaps into chat panel
- `frontend/src/components/UnsavedChangesModal.tsx` — Discard/Save/Back dialog
- `frontend/src/hooks/useSettingsPanel.ts` — Mutually exclusive panel state management
- `frontend/src/hooks/useSubtitleSettings.ts` — Subtitle preferences (localStorage)

### Modified Files
- `frontend/src/main.tsx` — Import new CSS files instead of index.css
- `frontend/src/App.tsx` — Add `/` → CharacterSelectPage, `/chat` → ChatPage routes
- `frontend/src/pages/ChatPage.tsx` — Major restructure: header, settings overlay, input, subtitles
- `frontend/src/components/ChatBox.tsx` — Per-sentence fade-in animation, fix bugs
- `frontend/src/components/TextInput.tsx` — Integrate mic button + language toggle
- `frontend/src/components/ModelSelector.tsx` — Remove floating panel, become inline settings content
- `frontend/src/components/AnimationPanel.tsx` — Remove floating panel, become inline settings content
- `frontend/src/components/TtsPacingPanel.tsx` — Remove floating panel, merge into VoiceDisplayPanel
- `frontend/src/components/CharacterSelector.tsx` — Remove (replaced by CharacterSelectPage)
- `frontend/src/components/ConversationSidebar.tsx` — "New Chat" → navigate to `/`
- `frontend/src/hooks/useWebSocket.ts` — Add character ID param to newConversation
- `frontend/src/types.ts` — Add subtitle settings types

### Deleted Files
- `frontend/src/index.css` — Replaced by modular CSS files

---

## Phase 1: Foundation (CSS + Types + Routing)

### Task 1: Create CSS variable tokens

**Files:**
- Create: `frontend/src/styles/variables.css`

- [ ] **Step 1: Create the variables file with the new midnight blush palette**

```css
/* ── Midnight Blush Color Palette ─────────────────────────────────────── */
:root {
  --bg: #090812;
  --surface: #141221;
  --surface-hover: #1f1c30;
  --text: #e0def4;
  --text-muted: #7e7896;
  --accent: #ea9a97;
  --accent-hover: #d48683;
  --border: #2b273f;
  --radius: 12px;
  --font: "Segoe UI", system-ui, -apple-system, sans-serif;

  /* Semantic tokens */
  --shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.4);
  --shadow-md: 0 4px 12px rgba(0, 0, 0, 0.5);
  --shadow-lg: 0 8px 24px rgba(0, 0, 0, 0.6);
  --transition-fast: 150ms ease;
  --transition-normal: 250ms ease;

  /* Z-index layers */
  --z-sidebar: 50;
  --z-header: 40;
  --z-settings: 30;
  --z-overlay: 60;
  --z-modal: 70;
}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/styles/variables.css
git commit -m "feat(ui): add midnight blush color palette as CSS variables"
```

---

### Task 2: Create base CSS + component CSS shells

**Files:**
- Create: `frontend/src/styles/base.css`
- Create: `frontend/src/styles/components.css`

- [ ] **Step 1: Create base.css with reset and global styles**

Extract the reset and body/html/#root rules from the current `index.css`. Replace all `var(--bg)`, `var(--surface)`, etc. references with the new palette values. The file should contain:
- Box-sizing reset
- html/body height + font
- #root height
- Scrollbar styling
- Animation keyframes (fadeIn, slideIn, etc.)
- Link and button base resets

- [ ] **Step 2: Create components.css with shared UI patterns**

Extract shared button, badge, card, toggle styles from current index.css. Key classes:
- `.badge`, `.badge-active`, `.badge-default`
- Button base styles (`.sidebar-toggle`, various button patterns)
- Upload zone styles (`.vrm-upload-zone`)
- Loading/error states

- [ ] **Step 3: Commit**

```bash
git add frontend/src/styles/base.css frontend/src/styles/components.css
git commit -m "feat(ui): add base reset and shared component CSS"
```

---

### Task 3: Split remaining CSS into modular files

**Files:**
- Create: `frontend/src/styles/chat.css`
- Create: `frontend/src/styles/avatar.css`
- Create: `frontend/src/styles/settings.css`
- Create: `frontend/src/styles/sidebar.css`
- Create: `frontend/src/styles/character-select.css`

- [ ] **Step 1: Extract all chat-related CSS into chat.css**

Move from index.css: `.app-layout`, `.main-content`, `.app-header`, `.status-bar`, `.split-layout`, `.avatar-panel`, `.chat-panel`, `.chat-box`, `.chat-bubble`, `.text-input`, `.streaming-*`, `.typing-*`, `.mic-*`, `.lang-*`, `.conversation-name-bar`, `.panel-resize-handle`. Update all color references to use the new palette variables.

- [ ] **Step 2: Extract all avatar/VRM CSS into avatar.css**

Move from index.css: `.vrm-canvas-wrapper`, `.avatar-fallback`, `.camera-reset-btn`, loading overlay styles.

- [ ] **Step 3: Extract all settings panel CSS into settings.css**

Move from index.css: `.tts-pacing-wrapper`, `.pacing-panel`, `.pacing-*`, `.model-selector-wrapper`, `.model-selector-panel`, `.model-selector-*`, `.model-grid`, `.model-card`, `.model-actions`. Update to use new palette.

- [ ] **Step 4: Extract sidebar CSS into sidebar.css**

Move from index.css: `.conversation-sidebar`, `.sidebar-*`, `.new-chat-btn`, `.conversation-list`, `.conversation-item`, `.conv-*`.

- [ ] **Step 5: Create character-select.css with new landing page styles**

New styles for the Character Select page:
```css
.character-select-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: var(--bg);
  background-image: radial-gradient(ellipse at center, var(--surface) 0%, var(--bg) 70%);
  padding: 40px 20px;
  gap: 40px;
}

.character-select-title {
  font-size: 2.5rem;
  font-weight: 700;
  color: var(--accent);
  letter-spacing: -0.5px;
}

.character-select-subtitle {
  font-size: 1.1rem;
  color: var(--text-muted);
  margin-top: 4px;
}

.character-cards {
  display: flex;
  gap: 24px;
  flex-wrap: wrap;
  justify-content: center;
  max-width: 900px;
}

.character-card {
  width: 220px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 24px 20px;
  cursor: pointer;
  transition: transform var(--transition-normal), box-shadow var(--transition-normal), border-color var(--transition-normal);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  text-align: center;
}

.character-card:hover {
  transform: translateY(-4px);
  border-color: var(--accent);
  box-shadow: 0 0 20px rgba(234, 154, 151, 0.15);
}

.character-card-portrait {
  width: 80px;
  height: 80px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 2.5rem;
  background: var(--surface-hover);
}

.character-card-name {
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--text);
}

.character-card-name-en {
  font-size: 0.85rem;
  color: var(--text-muted);
}

.character-card-tagline {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-style: italic;
}

.character-card-voice {
  font-size: 0.75rem;
  color: var(--accent);
  opacity: 0.7;
}

.character-card-create {
  border: 2px dashed var(--border);
  background: transparent;
}

.character-card-create:hover {
  border-color: var(--accent);
  background: rgba(234, 154, 151, 0.05);
}
```

- [ ] **Step 6: Update main.tsx to import new CSS files**

Replace the single `import "./index.css"` with:
```typescript
import "./styles/variables.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/chat.css";
import "./styles/avatar.css";
import "./styles/settings.css";
import "./styles/sidebar.css";
import "./styles/character-select.css";
```

- [ ] **Step 7: Verify the app compiles and looks correct with the new palette**

Run: `cd frontend && npx tsc --noEmit`
Expected: No type errors

Run: `cd frontend && npm run dev`
Expected: App loads with new midnight blush colors, all existing functionality still works.

- [ ] **Step 8: Delete the old index.css**

Delete `frontend/src/index.css` now that all styles are in the modular files.

- [ ] **Step 9: Commit**

```bash
git add frontend/src/styles/ frontend/src/main.tsx
git rm frontend/src/index.css
git commit -m "feat(ui): modularize CSS into separate files with new color palette"
```

---

### Task 4: Update routing — Character Select as landing page

**Files:**
- Modify: `frontend/src/App.tsx`
- Create: `frontend/src/pages/CharacterSelectPage.tsx`
- Modify: `frontend/src/hooks/useWebSocket.ts`
- Modify: `frontend/src/types.ts`

- [ ] **Step 1: Add subtitle settings types to types.ts**

Add at the end of `frontend/src/types.ts`:
```typescript
// ── Subtitle Settings ────────────────────────────────────────────────────

export interface SubtitleSettings {
  /** Whether subtitles are shown on the avatar panel. */
  enabled: boolean;
  /** Which text to display: "jp", "en", or "both". */
  languageMode: "jp" | "en" | "both";
  /** Font size in pixels. */
  fontSize: number;
}
```

- [ ] **Step 2: Create CharacterSelectPage.tsx**

```tsx
/**
 * CharacterSelectPage — Landing page for choosing a character.
 *
 * Shows all available character cards. Clicking one navigates to /chat
 * and starts a new conversation with that character.
 * Also shows a "Create Character" card.
 */
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

const API_BASE = import.meta.env.VITE_API_URL || "";
const WS_BASE = `ws://localhost:${import.meta.env.VITE_BACKEND_PORT || "8000"}`;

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

  useEffect(() => {
    fetch(`${API_BASE}/characters`)
      .then((r) => r.json())
      .then((data) => {
        setCharacters(data.characters ?? data);
        setLoading(false);
      })
      .catch((err) => {
        console.error("[CharacterSelect] Failed to fetch characters:", err);
        setLoading(false);
      });
  }, []);

  const handleSelect = (characterId: string) => {
    // Navigate to chat with the selected character
    navigate(`/chat?character=${characterId}`);
  };

  return (
    <div className="character-select-page">
      <div>
        <h1 className="character-select-title">Lachesis AI</h1>
        <p className="character-select-subtitle">Choose your companion</p>
      </div>

      <div className="character-cards">
        {loading && <p style={{ color: "var(--text-muted)" }}>Loading characters…</p>}

        {characters.map((char) => (
          <div
            key={char.id}
            className="character-card"
            onClick={() => handleSelect(char.id)}
            style={{ "--card-color": char.color } as React.CSSProperties}
          >
            <div className="character-card-portrait" style={{ background: `${char.color}20` }}>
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
          <div className="character-card-portrait" style={{ background: "transparent", border: "2px dashed var(--border)", borderRadius: "50%" }}>
            ＋
          </div>
          <div className="character-card-name" style={{ color: "var(--text-muted)" }}>Create Character</div>
          <div className="character-card-tagline">Design your own companion</div>
        </div>
      </div>
    </div>
  );
}
```

Note: Add `import { useState } from "react"` at the top alongside `useEffect`.

- [ ] **Step 3: Update App.tsx routing**

```tsx
import { Routes, Route } from "react-router-dom";
import { CharacterSelectPage } from "./pages/CharacterSelectPage";
import { ChatPage } from "./pages/ChatPage";
import { CharacterCreatePage } from "./pages/CharacterCreatePage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<CharacterSelectPage />} />
      <Route path="/chat" element={<ChatPage />} />
      <Route path="/create" element={<CharacterCreatePage />} />
      <Route path="/edit/:id" element={<CharacterCreatePage />} />
    </Routes>
  );
}
```

- [ ] **Step 4: Update useWebSocket to accept initial character ID**

In `useWebSocket.ts`, modify the hook signature to accept an optional `characterId`:
```typescript
export function useWebSocket(url: string = WS_URL, initialCharacterId?: string): UseWebSocketReturn {
```

In the `ws.onopen` handler, after `ws.send(JSON.stringify({ type: "get_characters" }))`, add:
```typescript
if (initialCharacterId) {
  ws.send(JSON.stringify({ type: "switch_character", character_id: initialCharacterId }));
}
```

Update `newConversation` to accept an optional character ID:
```typescript
const newConversation = useCallback((characterId?: string) => {
  const msg: Record<string, unknown> = { type: "new_conversation" };
  if (characterId) msg.character_id = characterId;
  wsRef.current?.send(JSON.stringify(msg));
}, []);
```

Update the return type interface to reflect this:
```typescript
newConversation: (characterId?: string) => void;
```

- [ ] **Step 5: Update ChatPage to read character from URL params**

In `ChatPage.tsx`, add URL search params handling:
```typescript
import { useNavigate, useSearchParams } from "react-router-dom";

// Inside the component:
const [searchParams] = useSearchParams();
const initialCharacterId = searchParams.get("character") || undefined;

// Pass to useWebSocket:
const { ... } = useWebSocket(WS_URL, initialCharacterId);
```

Also update `newConversation` calls to pass character ID where applicable. The sidebar "New Chat" should navigate to `/` (Character Select) instead of calling `newConversation()`.

- [ ] **Step 6: Update ConversationSidebar "New Chat" to navigate to landing page**

In `ConversationSidebar.tsx`, change the `onNew` callback prop to navigate to `/`:
```typescript
// In ChatPage.tsx, change the onNew prop:
onNew={() => {
  setSidebarOpen(false);
  navigate("/");
}}
```

Remove the inline `newConversation()` call — the user picks a character on the landing page.

- [ ] **Step 7: Verify type-check passes**

Run: `cd frontend && npx tsc --noEmit`
Expected: No type errors

- [ ] **Step 8: Commit**

```bash
git add frontend/src/
git commit -m "feat(ui): add Character Select landing page, update routing to / → select, /chat → chat"
```

---

## Phase 2: Settings Overlay System

### Task 5: Create useSettingsPanel hook (mutual exclusion)

**Files:**
- Create: `frontend/src/hooks/useSettingsPanel.ts`

- [ ] **Step 1: Create the hook**

```typescript
import { useState, useCallback } from "react";

export type SettingsPanel = "animations" | "models" | "voice-display" | null;

export interface UseSettingsPanelReturn {
  /** Currently open settings panel (null = chat visible). */
  activePanel: SettingsPanel;
  /** Open a specific panel (closes any other). */
  openPanel: (panel: SettingsPanel) => void;
  /** Close the current panel (return to chat). */
  closePanel: () => void;
  /** Toggle a panel — open if closed, close if already open. */
  togglePanel: (panel: Exclude<SettingsPanel, null>) => void;
  /** Whether there are unsaved changes in the current panel. */
  isDirty: boolean;
  /** Mark the current panel as having unsaved changes. */
  setDirty: (dirty: boolean) => void;
}

export function useSettingsPanel(): UseSettingsPanelReturn {
  const [activePanel, setActivePanel] = useState<SettingsPanel>(null);
  const [isDirty, setDirty] = useState(false);

  const openPanel = useCallback((panel: SettingsPanel) => {
    setActivePanel(panel);
    setDirty(false);
  }, []);

  const closePanel = useCallback(() => {
    setActivePanel(null);
    setDirty(false);
  }, []);

  const togglePanel = useCallback((panel: Exclude<SettingsPanel, null>) => {
    setActivePanel((prev) => {
      if (prev === panel) {
        setDirty(false);
        return null;
      }
      setDirty(false);
      return panel;
    });
  }, []);

  return { activePanel, openPanel, closePanel, togglePanel, isDirty, setDirty };
}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/hooks/useSettingsPanel.ts
git commit -m "feat(ui): add useSettingsPanel hook for mutually exclusive settings panels"
```

---

### Task 6: Create UnsavedChangesModal component

**Files:**
- Create: `frontend/src/components/UnsavedChangesModal.tsx`

- [ ] **Step 1: Create the modal**

```tsx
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
        <h3 className="unsaved-modal-title">Your changes haven't been saved</h3>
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
```

- [ ] **Step 2: Add modal styles to settings.css**

```css
.unsaved-modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: var(--z-modal);
}

.unsaved-modal {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 32px;
  max-width: 360px;
  width: 100%;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.unsaved-modal-icon { font-size: 2rem; }
.unsaved-modal-title { font-size: 1.1rem; color: var(--text); }

.unsaved-modal-actions {
  display: flex;
  gap: 12px;
  justify-content: center;
}

.unsaved-btn {
  padding: 8px 20px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-hover);
  color: var(--text);
  cursor: pointer;
  font-size: 0.9rem;
  transition: all var(--transition-fast);
}

.unsaved-btn:hover { background: var(--border); }
.unsaved-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.unsaved-btn-save { background: var(--accent); color: var(--bg); border-color: var(--accent); }
.unsaved-btn-save:hover { background: var(--accent-hover); }
```

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/UnsavedChangesModal.tsx frontend/src/styles/settings.css
git commit -m "feat(ui): add UnsavedChangesModal component"
```

---

### Task 7: Create useSubtitleSettings hook

**Files:**
- Create: `frontend/src/hooks/useSubtitleSettings.ts`

- [ ] **Step 1: Create the hook**

```typescript
import { useState, useEffect, useCallback } from "react";
import type { SubtitleSettings } from "../types";

const STORAGE_KEY = "lachesis-subtitle-settings";

const DEFAULT_SETTINGS: SubtitleSettings = {
  enabled: true,
  languageMode: "both",
  fontSize: 16,
};

export function useSubtitleSettings() {
  const [settings, setSettings] = useState<SubtitleSettings>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored ? { ...DEFAULT_SETTINGS, ...JSON.parse(stored) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  });

  const updateSettings = useCallback((patch: Partial<SubtitleSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_SETTINGS));
  }, []);

  return { settings, updateSettings, resetSettings };
}
```

- [ ] **Step 2: Commit**

```bash
git add frontend/src/hooks/useSubtitleSettings.ts
git commit -m "feat(ui): add useSubtitleSettings hook with localStorage persistence"
```

---

### Task 8: Create AvatarSubtitleBar component

**Files:**
- Create: `frontend/src/components/AvatarSubtitleBar.tsx`
- Modify: `frontend/src/styles/avatar.css`

- [ ] **Step 1: Create the subtitle bar**

```tsx
import type { SubtitleSettings } from "../types";

interface AvatarSubtitleBarProps {
  /** The TTS sentence currently being played (null when idle). */
  currentText: { japanese: string; english: string } | null;
  /** User's subtitle preferences. */
  settings: SubtitleSettings;
  /** Toggle subtitle visibility (quick toggle). */
  onToggleVisibility: () => void;
}

export function AvatarSubtitleBar({ currentText, settings, onToggleVisibility }: AvatarSubtitleBarProps) {
  if (!settings.enabled || !currentText) return null;

  const showJp = settings.languageMode === "jp" || settings.languageMode === "both";
  const showEn = settings.languageMode === "en" || settings.languageMode === "both";

  return (
    <div className="avatar-subtitle-bar" style={{ fontSize: `${settings.fontSize}px` }}>
      <button
        className="subtitle-toggle-btn"
        onClick={onToggleVisibility}
        title="Hide subtitles"
      >
        👁
      </button>
      <div className="subtitle-text">
        {showJp && currentText.japanese && (
          <p className="subtitle-jp">{currentText.japanese}</p>
        )}
        {showEn && currentText.english && (
          <p className="subtitle-en">{currentText.english}</p>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Add subtitle bar styles to avatar.css**

```css
.avatar-subtitle-bar {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: rgba(9, 8, 18, 0.7);
  backdrop-filter: blur(4px);
  padding: 12px 16px;
  display: flex;
  gap: 8px;
  align-items: flex-start;
  z-index: 5;
}

.subtitle-toggle-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 14px;
  padding: 2px;
  opacity: 0.6;
  transition: opacity var(--transition-fast);
  flex-shrink: 0;
}

.subtitle-toggle-btn:hover { opacity: 1; }

.subtitle-text {
  flex: 1;
  color: var(--text);
  line-height: 1.4;
  max-height: 4.2em;
  overflow: hidden;
}

.subtitle-jp { margin: 0 0 4px; }
.subtitle-en { margin: 0; opacity: 0.8; font-size: 0.9em; }
```

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/AvatarSubtitleBar.tsx frontend/src/styles/avatar.css
git commit -m "feat(ui): add AvatarSubtitleBar component with language mode and font size"
```

---

## Phase 3: Voice & Display Panel

### Task 9: Create VoiceDisplayPanel (merged subtitles + pacing)

**Files:**
- Create: `frontend/src/components/VoiceDisplayPanel.tsx`
- Modify: `frontend/src/hooks/usePacingSettings.ts` — add custom pacing toggle + reset
- Modify: `frontend/src/types.ts` — already done in Task 4

- [ ] **Step 1: Add custom pacing toggle to usePacingSettings**

In `usePacingSettings.ts`, add:

```typescript
const [customPacingEnabled, setCustomPacingEnabled] = useState(true);

const toggleCustomPacing = useCallback(async (enabled: boolean) => {
  setCustomPacingEnabled(enabled);
  if (!enabled) {
    // Send reset values (1x multiplier, 0 deviation) to backend
    const resetSettings: PacingSettings = {};
    for (const emotion of Object.keys(settings)) {
      resetSettings[emotion] = {
        description: settings[emotion].description,
        length_add: 0,
        sdp_add: 0,
        style_mult: 1.0,
      };
    }
    setSettings(resetSettings);
    await savePacingSettings(resetSettings);
    setDirty(false);
  }
}, [settings]);

const resetToDefaults = useCallback(async () => {
  // Reset to character baseline (0 deviation from baseline = 1x multiplier)
  const defaults: PacingSettings = {};
  for (const emotion of Object.keys(settings)) {
    defaults[emotion] = {
      description: settings[emotion].description,
      length_add: 0,
      sdp_add: 0,
      style_mult: 1.0,
    };
  }
  setSettings(defaults);
  setDirty(true);
}, [settings]);
```

Add to the return: `customPacingEnabled, toggleCustomPacing, resetToDefaults`

- [ ] **Step 2: Create VoiceDisplayPanel.tsx**

This panel contains two sections: Subtitle settings (top) and Voice Pacing (bottom), with a single Save button.

```tsx
import { usePacingSettings, type EmotionDelta } from "../hooks/usePacingSettings";
import type { SubtitleSettings } from "../types";

// Reuse the existing EmotionCard and PARAM_META from TtsPacingPanel
// ... (copy the EmotionCard component and constants from TtsPacingPanel.tsx)

interface VoiceDisplayPanelProps {
  subtitleSettings: SubtitleSettings;
  onSubtitleChange: (patch: Partial<SubtitleSettings>) => void;
  onClose: () => void;
}

export function VoiceDisplayPanel({ subtitleSettings, onSubtitleChange, onClose }: VoiceDisplayPanelProps) {
  const { settings, loading, saving, error, dirty, save, updateEmotion, customPacingEnabled, toggleCustomPacing, resetToDefaults } = usePacingSettings();
  const [expandedEmotion, setExpandedEmotion] = useState<string | null>(null);

  const orderedEmotions = EMOTION_ORDER.filter((e) => e in settings);

  const handleSave = async () => {
    await save();
  };

  return (
    <div className="settings-panel-content">
      <div className="settings-panel-header">
        <h3>🎙️ Voice & Display</h3>
      </div>

      {/* ── Subtitle Settings ─────────────────────────────────── */}
      <section className="settings-section">
        <h4 className="settings-section-title">Subtitles</h4>

        <div className="setting-row">
          <label>Show Subtitles</label>
          <button
            className={`toggle-btn ${subtitleSettings.enabled ? "active" : ""}`}
            onClick={() => onSubtitleChange({ enabled: !subtitleSettings.enabled })}
          >
            {subtitleSettings.enabled ? "ON" : "OFF"}
          </button>
        </div>

        <div className="setting-row">
          <label>Language</label>
          <div className="lang-mode-selector">
            {(["jp", "en", "both"] as const).map((mode) => (
              <button
                key={mode}
                className={`lang-mode-btn ${subtitleSettings.languageMode === mode ? "active" : ""}`}
                onClick={() => onSubtitleChange({ languageMode: mode })}
              >
                {mode === "jp" ? "日本語" : mode === "en" ? "English" : "Both"}
              </button>
            ))}
          </div>
        </div>

        <div className="setting-row">
          <label>Font Size: {subtitleSettings.fontSize}px</label>
          <input
            type="range"
            min={12}
            max={24}
            step={1}
            value={subtitleSettings.fontSize}
            onChange={(e) => onSubtitleChange({ fontSize: parseInt(e.target.value) })}
            className="pacing-slider"
          />
        </div>
      </section>

      {/* ── Voice Pacing ──────────────────────────────────────── */}
      <section className="settings-section">
        <div className="settings-section-header">
          <h4 className="settings-section-title">Voice Pacing</h4>
          <div className="setting-row-inline">
            <label>Custom Pacing</label>
            <button
              className={`toggle-btn ${customPacingEnabled ? "active" : ""}`}
              onClick={() => toggleCustomPacing(!customPacingEnabled)}
            >
              {customPacingEnabled ? "ON" : "OFF"}
            </button>
          </div>
        </div>

        {!customPacingEnabled && (
          <p className="pacing-disabled-note">
            Custom pacing is off. Using default voice settings (1× speed, baseline expression).
          </p>
        )}

        {loading && <div className="pacing-status">Loading settings…</div>}
        {error && <div className="pacing-error">{error}</div>}

        <div className={`pacing-emotions ${!customPacingEnabled ? "disabled" : ""}`}>
          {orderedEmotions.map((emotion) => (
            <EmotionCard
              key={emotion}
              emotion={emotion}
              delta={settings[emotion]}
              isExpanded={expandedEmotion === emotion}
              onToggle={() => setExpandedEmotion((prev) => prev === emotion ? null : emotion)}
              onChange={updateEmotion}
            />
          ))}
        </div>

        <div className="pacing-actions">
          <button
            className="pacing-reset-btn"
            onClick={resetToDefaults}
            disabled={!customPacingEnabled}
          >
            Reset to Defaults
          </button>
        </div>
      </section>

      {/* ── Save Button ───────────────────────────────────────── */}
      <div className="settings-save-bar">
        <button
          className="settings-save-btn"
          onClick={handleSave}
          disabled={!dirty || saving}
        >
          {saving ? "Saving…" : dirty ? "💾 Save & Apply" : "✓ Up to date"}
        </button>
      </div>
    </div>
  );
}
```

Add CSS for the new elements to `settings.css`:
```css
.settings-panel-content {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow-y: auto;
  padding: 20px;
}

.settings-panel-header h3 {
  font-size: 1.2rem;
  margin-bottom: 20px;
  color: var(--text);
}

.settings-section {
  margin-bottom: 24px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--border);
}

.settings-section-title {
  font-size: 1rem;
  color: var(--text);
  margin-bottom: 12px;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  gap: 12px;
}

.setting-row label { color: var(--text-muted); font-size: 0.9rem; }

.toggle-btn {
  padding: 4px 16px;
  border-radius: 20px;
  border: 1px solid var(--border);
  background: var(--surface-hover);
  color: var(--text-muted);
  cursor: pointer;
  font-size: 0.85rem;
  transition: all var(--transition-fast);
}

.toggle-btn.active {
  background: var(--accent);
  color: var(--bg);
  border-color: var(--accent);
}

.lang-mode-selector {
  display: flex;
  gap: 4px;
}

.lang-mode-btn {
  padding: 4px 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface-hover);
  color: var(--text-muted);
  cursor: pointer;
  font-size: 0.8rem;
}

.lang-mode-btn.active {
  background: var(--accent);
  color: var(--bg);
  border-color: var(--accent);
}

.pacing-emotions.disabled { opacity: 0.4; pointer-events: none; }
.pacing-disabled-note { color: var(--text-muted); font-size: 0.85rem; padding: 8px 0; }

.settings-save-bar {
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.settings-save-btn {
  width: 100%;
  padding: 10px;
  border-radius: 8px;
  border: none;
  background: var(--accent);
  color: var(--bg);
  font-size: 0.95rem;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.settings-save-btn:hover { background: var(--accent-hover); }
.settings-save-btn:disabled { opacity: 0.5; cursor: not-allowed; }
```

- [ ] **Step 3: Commit**

```bash
git add frontend/src/components/VoiceDisplayPanel.tsx frontend/src/hooks/usePacingSettings.ts frontend/src/styles/settings.css
git commit -m "feat(ui): add VoiceDisplayPanel — merged subtitles + voice pacing with custom pacing toggle"
```

---

## Phase 4: ChatPage Restructure

### Task 10: Restructure ChatPage — header, settings overlay, input, subtitles

**Files:**
- Modify: `frontend/src/pages/ChatPage.tsx`
- Modify: `frontend/src/components/ConversationSidebar.tsx`
- Remove: `frontend/src/components/CharacterSelector.tsx` (no longer used)

This is the largest task. It restructures ChatPage to use the new settings overlay pattern.

- [ ] **Step 1: Rewrite ChatPage.tsx header and layout**

Key changes to ChatPage:
1. Replace the three floating panel buttons with settings overlay toggle buttons
2. Remove CharacterSelector import (no longer in header)
3. Remove TtsPacingPanel, AnimationPanel, ModelSelector imports (they become settings panel content)
4. Add SettingsOverlay wrapper that conditionally renders chat or settings
5. Move mic button from `.mic-area` into TextInput
6. Add AvatarSubtitleBar to avatar panel
7. Simplify VOICE_LANGUAGES to only EN and JP

The new header structure:
```tsx
<header className="app-header">
  <div className="header-left">
    <button className="sidebar-toggle" onClick={() => setSidebarOpen(!sidebarOpen)}>
      📋
    </button>
    <h1 className="app-title" style={{ backgroundImage: `linear-gradient(135deg, ${charColor}, var(--accent))` }}>
      Lachesis AI
    </h1>
  </div>
  <div className="header-center">
    <span className={`status-dot ${isConnected ? "connected" : "disconnected"}`} />
    <span className="active-character-name">{activeCharacter?.emoji} {activeCharacter?.name_en}</span>
  </div>
  <div className="header-right">
    <button
      className={`settings-toggle-btn ${activePanel === "animations" ? "active" : ""}`}
      onClick={() => togglePanel("animations")}
      title="Animations"
    >🎬</button>
    <button
      className={`settings-toggle-btn ${activePanel === "models" ? "active" : ""}`}
      onClick={() => togglePanel("models")}
      title="Models"
    >🎭</button>
    <button
      className={`settings-toggle-btn ${activePanel === "voice-display" ? "active" : ""}`}
      onClick={() => togglePanel("voice-display")}
      title="Voice & Display"
    >🎙️</button>
    {activeCharacter && (
      <button className="nav-create-btn" onClick={() => navigate(`/edit/${activeCharacter.id}`)}>
        ✏️
      </button>
    )}
  </div>
</header>
```

- [ ] **Step 2: Replace chat panel with conditional settings/chat rendering**

The right panel now conditionally renders either chat content or settings:
```tsx
<div className="chat-panel">
  {activePanel ? (
    <SettingsOverlay
      activePanel={activePanel}
      onClose={closePanel}
      isDirty={isDirty}
      setDirty={setDirty}
      // Pass relevant props to each settings panel
      animations={<AnimationPanelContent currentAnimation={currentAnimation} />}
      models={<ModelSelectorContent ... />}
      voiceDisplay={<VoiceDisplayPanel ... />}
    />
  ) : (
    <>
      <ChatBox chatHistory={chatHistory} isStreaming={isStreaming} />
      <TextInput
        onSend={handleSend}
        disabled={!isConnected}
        externalValue={transcript}
        isListening={isListening}
        voiceLang={voiceLang}
        onVoiceLangChange={setVoiceLang}
        onMicToggle={handleMicToggle}
        isMicAvailable={speechAvailable}
      />
    </>
  )}
</div>
```

- [ ] **Step 3: Create SettingsOverlay wrapper component**

```tsx
// frontend/src/components/SettingsOverlay.tsx
import type { ReactNode } from "react";
import type { SettingsPanel } from "../hooks/useSettingsPanel";

interface SettingsOverlayProps {
  activePanel: SettingsPanel;
  onClose: () => void;
  isDirty: boolean;
  setDirty: (dirty: boolean) => void;
  animations: ReactNode;
  models: ReactNode;
  voiceDisplay: ReactNode;
}

export function SettingsOverlay({
  activePanel, onClose, isDirty, setDirty, animations, models, voiceDisplay,
}: SettingsOverlayProps) {
  const titles: Record<string, string> = {
    animations: "🎬 Animations",
    models: "🎭 Avatar Models",
    "voice-display": "🎙️ Voice & Display",
  };

  return (
    <div className="settings-overlay">
      <div className="settings-overlay-top">
        <button className="back-to-chat-btn" onClick={onClose}>
          ← Back to Chat
        </button>
        <h2 className="settings-overlay-title">{titles[activePanel!]}</h2>
      </div>
      <div className="settings-overlay-content">
        {activePanel === "animations" && animations}
        {activePanel === "models" && models}
        {activePanel === "voice-display" && voiceDisplay}
      </div>
    </div>
  );
}
```

Add to `settings.css`:
```css
.settings-overlay {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.settings-overlay-top {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--border);
}

.back-to-chat-btn {
  background: none;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  cursor: pointer;
  padding: 6px 14px;
  font-size: 0.85rem;
  transition: all var(--transition-fast);
}

.back-to-chat-btn:hover {
  background: var(--surface-hover);
  border-color: var(--accent);
}

.settings-overlay-title { font-size: 1rem; color: var(--text); }

.settings-overlay-content {
  flex: 1;
  overflow-y: auto;
}
```

- [ ] **Step 4: Convert AnimationPanel and ModelSelector to inline content**

Create `AnimationPanelContent` (the inner content of AnimationPanel without the floating wrapper):
- Remove the outer `<div className="model-selector-wrapper">` wrapper
- Remove the toggle button
- Remove the `{open && ...}` conditional
- Keep just the inner panel content (upload zone, animation list)

Same for `ModelSelectorContent` — remove the wrapper and toggle, keep the model grid.

- [ ] **Step 5: Add AvatarSubtitleBar to the avatar panel**

In ChatPage, the avatar panel becomes:
```tsx
<div className="avatar-panel" style={{ width: avatarWidth, position: "relative" }}>
  <AudioPlayer audioChunk={audioChunk} onAmplitude={setAmplitude} />
  <VRMCanvas
    modelUrl={modelUrl}
    emotion={currentEmotion}
    amplitude={amplitude}
    rotationY={activeCharacter?.rotation_y}
    animation={currentAnimation || testAnimation}
  />
  <AvatarSubtitleBar
    currentText={currentSubtitle}
    settings={subtitleSettings.settings}
    onToggleVisibility={() => subtitleSettings.updateSettings({ enabled: !subtitleSettings.settings.enabled })}
  />
</div>
```

Where `currentSubtitle` is derived from the latest TTS audio sentence:
```typescript
const currentSubtitle = useMemo(() => {
  if (!audioChunk) return null; // No audio playing = no subtitle
  const lastSentence = sentences[sentences.length - 1];
  if (!lastSentence) return null;
  return { japanese: lastSentence.japanese, english: lastSentence.english };
}, [audioChunk, sentences]);
```

- [ ] **Step 6: Update TextInput to include mic button and language toggle**

Modify `TextInput.tsx` to accept new props and render the input row:
```tsx
interface TextInputProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  externalValue?: string;
  isListening?: boolean;
  voiceLang: string;
  onVoiceLangChange: (lang: string) => void;
  onMicToggle: () => void;
  isMicAvailable: boolean;
}
```

The render:
```tsx
<div className="text-input-row">
  <button
    className={`lang-pill ${voiceLang === "en-US" ? "active" : ""}`}
    onClick={() => onVoiceLangChange(voiceLang === "en-US" ? "ja-JP" : "en-US")}
    title={`Switch to ${voiceLang === "en-US" ? "Japanese" : "English"}`}
  >
    {voiceLang === "en-US" ? "EN" : "JP"}
  </button>
  <textarea ... />
  <button
    className={`mic-btn-inline ${isListening ? "recording" : ""}`}
    onClick={onMicToggle}
    disabled={disabled || !isMicAvailable}
  >
    {isListening ? "⏹" : "🎤"}
  </button>
  <button className="send-btn" onClick={handleSend} disabled={disabled || !text.trim()}>
    ➤
  </button>
</div>
```

Add CSS for the new input row layout to `chat.css`:
```css
.text-input-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--border);
  background: var(--surface);
}

.lang-pill {
  padding: 6px 12px;
  border-radius: 20px;
  border: 1px solid var(--border);
  background: var(--surface-hover);
  color: var(--text-muted);
  cursor: pointer;
  font-size: 0.8rem;
  font-weight: 600;
  flex-shrink: 0;
  transition: all var(--transition-fast);
}

.lang-pill.active {
  background: var(--accent);
  color: var(--bg);
  border-color: var(--accent);
}

.text-input-row textarea {
  flex: 1;
  resize: none;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 12px;
  color: var(--text);
  font-family: var(--font);
  font-size: 0.9rem;
  line-height: 1.4;
  outline: none;
  min-height: 40px;
  max-height: 120px;
}

.text-input-row textarea:focus {
  border-color: var(--accent);
}

.mic-btn-inline {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: none;
  background: var(--surface-hover);
  color: var(--text);
  cursor: pointer;
  font-size: 1.1rem;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all var(--transition-fast);
}

.mic-btn-inline.recording {
  background: var(--accent);
  color: var(--bg);
  animation: mic-pulse 1.5s infinite;
}

.send-btn {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  border: none;
  background: var(--accent);
  color: var(--bg);
  cursor: pointer;
  font-size: 1.1rem;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: all var(--transition-fast);
}

.send-btn:hover { background: var(--accent-hover); }
.send-btn:disabled { opacity: 0.4; cursor: not-allowed; }
```

- [ ] **Step 7: Update ConversationSidebar**

Change the "New Chat" button to navigate to `/` (Character Select):
- Remove the `onNew` callback prop
- Replace with `onNavigateToSelect: () => void`
- The button calls `onNavigateToSelect()` instead of `onNew()`

- [ ] **Step 8: Verify type-check**

Run: `cd frontend && npx tsc --noEmit`
Expected: No type errors

- [ ] **Step 9: Commit**

```bash
git add frontend/src/
git commit -m "feat(ui): restructure ChatPage — settings overlay, inline input, subtitles, new header"
```

---

## Phase 5: Chat Streaming Animation + Bug Fixes

### Task 11: Implement per-sentence fade-in animation

**Files:**
- Modify: `frontend/src/components/ChatBox.tsx`
- Modify: `frontend/src/styles/chat.css`

- [ ] **Step 1: Add fade-in animation to chat messages**

In ChatBox, each assistant message should fade in with a per-sentence reveal. The current flow:
1. `raw_text` arrives → creates a streaming message with `isStreaming: true`
2. `sentence` arrives → replaces the streaming message with a parsed sentence
3. Multiple sentences arrive → each becomes its own message

The animation approach:
- When a new assistant message appears, it fades in with a CSS animation
- Between sentences (while waiting for the next one), show a "typing..." indicator
- The typing indicator uses three bouncing dots

Update the ChatBox render for assistant messages:
```tsx
// For non-streaming, fully parsed assistant messages:
<div
  key={`${i}-${msg.content}`}
  className="chat-bubble assistant-bubble fade-in"
  style={{ borderLeftColor: color }}
>
  {msg.emotion && (
    <span className="emotion-tag" style={{ color }}>{msg.emotion}</span>
  )}
  {msg.english && <p className="bubble-en">{msg.english}</p>}
</div>
```

- [ ] **Step 2: Add CSS for fade-in animation**

Add to `chat.css`:
```css
@keyframes messageFadeIn {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.chat-bubble.fade-in {
  animation: messageFadeIn 0.3s ease forwards;
}

/* Typing indicator between sentences */
.typing-indicator {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 12px;
}

.typing-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  animation: typingBounce 1.4s ease-in-out infinite;
}

.typing-dot:nth-child(2) { animation-delay: 0.2s; }
.typing-dot:nth-child(3) { animation-delay: 0.4s; }

@keyframes typingBounce {
  0%, 60%, 100% { transform: translateY(0); opacity: 0.4; }
  30% { transform: translateY(-6px); opacity: 1; }
}
```

- [ ] **Step 3: Update the typing indicator in ChatBox**

Replace the current `●●●` typing dots with the new styled indicator:
```tsx
{isStreaming && chatHistory.length > 0 &&
  chatHistory[chatHistory.length - 1]?.role === "user" && (
    <div className="chat-bubble assistant-bubble fade-in">
      <div className="typing-indicator">
        <span className="typing-dot" />
        <span className="typing-dot" />
        <span className="typing-dot" />
      </div>
    </div>
  )}
```

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/ChatBox.tsx frontend/src/styles/chat.css
git commit -m "feat(ui): add per-sentence fade-in animation with styled typing indicator"
```

---

### Task 12: Fix Bug — First user message disappears

**Files:**
- Modify: `frontend/src/hooks/useWebSocket.ts`

- [ ] **Step 1: Investigate and fix the first message disappearing bug**

The issue: In `sendText`, the user message is added via `setChatHistory((prev) => [...prev, { role: "user", content: text }])`. But the `ws.onmessage` handler for `raw_text` may replace it if the streaming response arrives very fast.

Root cause: The `raw_text` handler checks `if (last && last.role === "assistant" && last.isStreaming)` — if it's the first message and the user message was just added, the first `raw_text` chunk creates a new assistant message. But there's a timing issue where the state update from `sendText` might not have been processed before `raw_text` arrives, causing the user message to be lost.

Fix: Add a `messageId` counter to ensure user messages are never lost:
```typescript
const msgIdRef = useRef(0);

const sendText = useCallback((text: string, useAgent: boolean = false) => {
  if (!text.trim()) return;
  const id = ++msgIdRef.current;
  setChatHistory((prev) => [...prev, { role: "user" as const, content: text, _id: id }]);
  // ... rest of sendText
}, []);
```

And in the `raw_text` handler, don't replace user messages — only append to or create assistant messages. The current logic already does this correctly via the `last.role === "assistant"` check, but the batched React state update may cause a race.

More robust fix: Use a ref to track pending user messages and ensure they're always included:
```typescript
const pendingUserMsgs = useRef<ChatMessage[]>([]);

const sendText = useCallback((text: string, useAgent: boolean = false) => {
  if (!text.trim()) return;
  const userMsg: ChatMessage = { role: "user", content: text };
  pendingUserMsgs.current.push(userMsg);
  setChatHistory((prev) => [...prev, userMsg]);
  // ... rest unchanged
}, []);
```

Then in the `raw_text` handler, prepend any pending user messages:
```typescript
case "raw_text":
  setChatHistory((prev) => {
    // Ensure pending user messages are included
    let current = prev;
    if (pendingUserMsgs.current.length > 0) {
      const pending = pendingUserMsgs.current;
      pendingUserMsgs.current = [];
      const pendingIds = new Set(pending);
      // Only add pending messages that aren't already in prev
      const missing = pending.filter((m) => !prev.includes(m));
      if (missing.length > 0) current = [...prev, ...missing];
    }
    const last = current[current.length - 1];
    // ... rest of the raw_text logic using `current` instead of `prev`
  });
  break;
```

- [ ] **Step 2: Test the fix**

Manually test: Send a message immediately after connecting. Verify the user message stays visible in the chat while the assistant response streams in.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/hooks/useWebSocket.ts
git commit -m "fix(ui): prevent first user message from disappearing during fast streaming"
```

---

### Task 13: Fix Bug — Phantom/halted English text

**Files:**
- Modify: `frontend/src/hooks/useWebSocket.ts`

- [ ] **Step 1: Investigate and fix phantom chat bubble bug**

The issue: Sometimes English text appears truncated, creating what looks like an extra empty or partial chat bubble.

Root cause: When `raw_text` accumulates text and then `sentence` replaces it, the replacement logic checks `if (last && last.role === "assistant" && last.isStreaming)`. But if two sentences arrive very quickly, the second `sentence` handler adds a new message instead of replacing, potentially leaving a partial state.

Fix: Ensure the `sentence` handler properly handles the case where multiple sentences arrive in quick succession. The current `raw_text` message should be replaced by the first sentence, and subsequent sentences should be appended:

```typescript
case "sentence":
  setCurrentEmotion(data.emotion);
  if (data.animation) setCurrentAnimation(data.animation);
  setSentences((prev) => [...prev, data]);
  setChatHistory((prev) => {
    const last = prev[prev.length - 1];
    if (last && last.role === "assistant" && last.isStreaming) {
      // Replace the streaming message with the parsed sentence
      return [
        ...prev.slice(0, -1),
        {
          role: "assistant" as const,
          content: `EMO:${data.emotion}|JP:${data.japanese}|EN:${data.english}`,
          emotion: data.emotion,
          japanese: data.japanese,
          english: data.english,
          isStreaming: false,
        },
      ];
    }
    // No streaming message to replace — just append
    return [
      ...prev,
      {
        role: "assistant" as const,
        content: `EMO:${data.emotion}|JP:${data.japanese}|EN:${data.english}`,
        emotion: data.emotion,
        japanese: data.japanese,
        english: data.english,
        isStreaming: false,
      },
    ];
  });
  break;
```

Also add a guard to prevent empty/partial messages:
```typescript
// In the raw_text handler, only create a new message if there's actual content
case "raw_text":
  if (!data.text || !data.text.trim()) break;
  // ... rest of handler
```

And in the `done` handler, clean up any remaining streaming messages properly:
```typescript
case "done":
  setChatHistory((prev) => {
    // Remove any lingering empty streaming messages
    const cleaned = prev.filter((msg) => {
      if (msg.role === "assistant" && msg.isStreaming && !msg.content.trim()) {
        return false; // Remove empty streaming messages
      }
      return true;
    });
    // Finalize the last streaming message
    const last = cleaned[cleaned.length - 1];
    if (last && last.role === "assistant" && last.isStreaming) {
      return [...cleaned.slice(0, -1), { ...last, isStreaming: false }];
    }
    return cleaned;
  });
  setIsStreaming(false);
  setCurrentAnimation(null);
  fetchConversations();
  break;
```

- [ ] **Step 2: Test the fix**

Manually test: Have a long conversation and verify that:
1. All sentences appear as complete messages
2. No phantom/empty bubbles appear
3. The streaming message is properly replaced by parsed sentences

- [ ] **Step 3: Commit**

```bash
git add frontend/src/hooks/useWebSocket.ts
git commit -m "fix(ui): prevent phantom chat bubbles from partial streaming state"
```

---

## Phase 6: Backend — Custom Pacing Endpoint Enhancement

### Task 14: Backend support for custom pacing toggle

**Files:**
- Modify: `backend/app/tts/emotion_modulation.py` (or equivalent)

- [ ] **Step 1: Ensure the pacing endpoint handles reset values**

When the frontend sends the reset values (all `length_add: 0, sdp_add: 0, style_mult: 1.0`), the backend should use them as-is. Verify that `PUT /tts/pacing` with these values works correctly and produces unmodulated TTS output.

The existing endpoint should already handle this since it just saves whatever values are sent. The key is that when `style_mult: 1.0` and `length_add: 0`, the modulation effectively becomes identity (no change from character baseline).

- [ ] **Step 2: Test the endpoint**

```bash
curl -X PUT http://localhost:8000/tts/pacing \
  -H "Content-Type: application/json" \
  -d '{"happy": {"description": "test", "length_add": 0, "sdp_add": 0, "style_mult": 1.0}}'
```

Expected: 200 OK, settings saved.

- [ ] **Step 3: Commit**

```bash
git add backend/
git commit -m "verify(ui): confirm backend pacing endpoint handles reset values correctly"
```

---

## Phase 7: Integration & Polish

### Task 15: Full integration test and cleanup

**Files:**
- All modified files

- [ ] **Step 1: Run type checker**

Run: `cd frontend && npx tsc --noEmit`
Expected: No errors

- [ ] **Step 2: Run dev server and manually test the full flow**

1. Open `http://localhost:5173/` → should show Character Select page
2. Click a character card → navigates to `/chat?character=xxx`
3. Chat with the character → messages stream in with fade-in animation
4. Avatar shows subtitles at the bottom
5. Click 🎬 → chat panel swaps to Animations settings
6. Click 🎭 → chat panel swaps to Models settings (animations closes)
7. Click 🎙️ → chat panel swaps to Voice & Display settings
8. Modify a pacing slider → click "Back to Chat" → unsaved changes modal appears
9. Toggle subtitle language/font size → saves apply correctly
10. Click "New Chat" in sidebar → navigates back to Character Select
11. First user message stays visible in chat

- [ ] **Step 3: Fix any issues found during testing**

- [ ] **Step 4: Final commit**

```bash
git add frontend/src/
git commit -m "feat(ui): complete UI/UX redesign — midnight blush, character select, settings overlay, subtitles, streaming animation"
```

---

### Task 16: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update the changelog and any relevant sections**

Update the change log with:
```
- **2026-06-12**: UI/UX redesign — Midnight blush color palette. Character Select landing page. Settings overlay (animations, models, voice & display swap into chat panel). Avatar subtitle bar with language/font settings. Per-sentence fade-in chat animation with typing indicator. Chat input redesigned (mic + language toggle inline). CSS modularized into 8 files. Fixed first message disappearing bug. Fixed phantom chat bubble bug. Custom pacing toggle with backend support.
```

Update the project structure section to reflect new file organization.

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: update CLAUDE.md with UI redesign changes"
```
