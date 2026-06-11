# UI/UX Redesign — Lachesis AI

**Date**: 2026-06-12
**Status**: Approved (brainstorming phase)
**Scope**: Frontend UI overhaul — layout, panels, color palette, animations, new pages

---

## Problem Statement

The current UI has four floating panels (Character Selector, Model Selector, Animation Panel, TTS Pacing) that all use `position: absolute` and overlap each other. The header bar is crowded with toggle buttons. The 2,300+ line CSS file has no separation of concerns. There is no proper landing flow — the app dumps the user directly into a chat with a default character.

---

## Color Palette — "Midnight Blush"

Deep midnight with a warm blush pink accent. Not the previous bright purple aesthetic — the purple is only a subtle undertone.

```css
:root {
  --bg: #090812;           /* True midnight, deep purple undertone */
  --surface: #141221;      /* Dark indigo for cards */
  --surface-hover: #1f1c30; /* Subtle lift */
  --text: #e0def4;         /* Rosy white, soft on eyes */
  --text-muted: #7e7896;   /* Dusty lavender */
  --accent: #ea9a97;       /* Anime blush pink */
  --accent-hover: #d48683; /* Deeper blush */
  --border: #2b273f;       /* Whisper borders */
  --radius: 12px;
  --font: "Segoe UI", system-ui, -apple-system, sans-serif;
}
```

---

## App Flow & Pages

Three distinct views:

| View | Trigger | Purpose |
|------|---------|---------|
| **Character Select** | Landing page, "New Conversation" | Pick or create a character |
| **Chat** | After selecting a character | Talk, see avatar, read subtitles |
| **Settings Overlay** | Toggle from header buttons | Tweak animations, models, voice & display |

### Navigation

- Character Select → Chat: click a character card
- Chat → Character Select: "New Conversation" button in sidebar
- Chat ↔ Settings: header toggle buttons swap chat panel content; avatar stays visible
- Settings → Chat: "← Back to Chat" button or toggle the same header button again

---

## 1. Character Select Screen (Landing Page)

The first thing users see. No avatar, no chat — just character selection.

**Layout:**
- Centered content, vertically and horizontally
- **Top**: "Lachesis AI" title in accent color, subtitle "Choose your companion"
- **Middle**: Character cards in a horizontal row (scrollable if many characters)
  - Each card: portrait area (gradient placeholder or character image), name in JP + EN, one-line personality tagline, small voice descriptor
  - Hover: card lifts with accent border glow (`#ea9a97` box-shadow)
  - Click: transitions to chat with that character
- **End of row**: "Create Character" card — dashed border, `+` icon, matches card size

**Styling:**
- Background: `var(--bg)` with a subtle radial gradient (slightly lighter center)
- Cards: `var(--surface)` background, `var(--border)` border, `var(--radius)` rounded corners
- Entrance animation: cards fade in with staggered delay

**Route:** `/` (replaces current direct-to-chat behavior)

---

## 2. Chat View

### Overall Layout

Same two-column split retained, cleaned up:

```
┌─────────────────────────────────────────────────────┐
│ [≡] Lachesis AI    ● Character Name    🎬 🎭 🎙️ ✏️ │  ← Header
├──────────────┬──┬───────────────────────────────────┤
│              │↔ │                                    │
│   Avatar     │  │         Chat Messages              │
│   Panel      │  │                                    │
│              │  │                                    │
│  [subtitles] │  │                                    │
├──────────────┤  ├───────────────────────────────────┤
│              │  │ [🌐 EN/JP] [text...] [🎤] [➤ Send]│  ← Input
└──────────────┴──┴───────────────────────────────────┘
```

- **Avatar panel** (left): VRM canvas + subtitle bar at bottom. Resizable via divider (280–700px).
- **Chat panel** (right): Messages + input area. Content swaps with settings when toggled.
- **Divider**: Draggable, same range as current.

### Header Bar

Simplified from current cluttered state:

- **Left**: Sidebar toggle (hamburger) + "Lachesis AI" title
- **Center**: Active character name with small accent-colored dot (e.g., "● Hana")
- **Right**:
  - Connection status dot (green/red)
  - Three settings toggle buttons (icon only):
    - 🎬 Animations (most used, first position)
    - 🎭 Models
    - 🎙️ Voice & Display (combined subtitles + pacing)
  - Edit current character button (pencil icon)

**Settings button behavior:**
- Only one setting can be open at a time — clicking one closes others
- Active button gets accent color (`#ea9a97`)
- Chat panel content swaps to the selected settings panel
- Avatar panel remains visible and interactive at all times
- Clicking the active button again = close settings, restore chat

### Chat Input Area

Single row at bottom of chat panel:

```
[ 🌐 EN/JP ] [ Text input field ........................ ] [ 🎤 Mic ] [ ➤ Send ]
```

- **Language toggle** (left): Small pill button, click to swap EN ↔ JP. No dropdown.
- **Text input**: Fills available space. Multiline: Enter sends, Shift+Enter for newline.
- **Mic button**: Next to send. Pulses with accent color while recording. Click to start/stop.
- **Send button**: Accent colored, disabled when input is empty and not recording.
- **Mic behavior**: Appends recognized text to input field (doesn't overwrite). Punctuation accepted as-is from browser.

### Chat Message Streaming Animation

Per-sentence fade-in with "typing..." indicator between sentences:

```
[User sends message]
    ↓
💬 "typing..." indicator (three bouncing dots in accent color)
    ↓
💬 First sentence fades in character-by-character (word-chunked for performance)
    ↓
💬 "typing..." indicator reappears (~300-500ms natural pause)
    ↓
💬 Second sentence fades in
    ↓
    ... (repeats per sentence) ...
    ↓
✅ Message solidifies — no more animation
```

- **User messages**: Appear instantly, no animation.
- **System messages**: Simple fade-in, no typewriter effect.
- **Performance**: Reveal text in small chunks (word-by-word or every 2-3 characters) using interval timer, not per-character DOM elements.

### Avatar Subtitle Bar

Overlaid at the bottom of the avatar panel, on top of the 3D canvas.

**Behavior:**
- Shows text currently being spoken by TTS
- Replaces when next sentence plays
- Disappears completely when TTS finishes and no more sentences are queued
- Semi-transparent dark background for readability: `rgba(9, 8, 18, 0.7)`
- Text: `var(--text)` color
- Text wraps to avatar panel width (dynamic — responds to divider position)
- Max 3-4 lines, truncate with ellipsis beyond that

**Quick toggle:** Small eye icon on the subtitle bar itself for quick hide/show without opening settings.

**Subtitle settings** (in Voice & Display panel — see below):
- Language mode: JP only / EN only / Both (JP on top, EN below)
- Font size: adjustable slider
- On/Off toggle

Settings persist in `localStorage`. Changes apply after Save.

---

## 3. Settings Overlay

When a settings button is clicked, the **chat panel content is replaced** by the settings panel. Avatar panel stays visible and interactive.

**Layout:**
```
┌──────────────┬──┬───────────────────────────────────┐
│              │↔ │ ← Back to Chat                     │
│   Avatar     │  │                                     │
│   (always    │  │    [Settings content here]          │
│    visible)  │  │                                     │
│              │  │              [Save]  [Reset]        │
└──────────────┴──┴───────────────────────────────────┘
```

- **Top**: "← Back to Chat" button + section title
- **Content**: Settings UI for the active section
- **Bottom**: Save/Reset buttons (where applicable)
- **Responsive**: Panel width follows divider position, same as chat panel

### 3a. Animations Panel 🎬

Most frequently used panel. Browse and test VRMA animations.

- **No save needed** — testing animations is read-only/playback only
- **No unsaved changes guard** — free to leave at any time
- Content: animation list with play buttons, upload area (same as current AnimationPanel functionality)

### 3b. Models Panel 🎭

VRM model selection and switching.

- **No save guard needed** — model switching is immediate (select = apply). No pending state to guard.
- Content: model grid with preview cards. Clicking a model immediately loads it on the avatar.
- No unsaved changes warning — free to leave at any time

### 3c. Voice & Display Panel 🎙️

Combined subtitle settings + voice pacing. Two sections stacked vertically:

| Section | Contents |
|---------|----------|
| **Subtitles** (top) | On/Off toggle · Language mode (JP / EN / Both) · Font size slider |
| **Voice Pacing** (bottom) | Custom Pacing on/off toggle · Per-emotion sliders · Reset to defaults button |

**Save behavior:**
- One Save button at the bottom for the entire panel
- Saving pushes subtitle preferences to `localStorage` AND pacing values to backend (`PUT /tts/pacing`)
- Both update immediately on save
- Unsaved changes warning when navigating away

**Custom Pacing toggle:**
- On: sliders are active, custom values applied
- Off: all values snap to 1× multiplier / 0 deviation, sliders greyed out
- **This is a real backend effect** — not just visual. Toggling off sends default values to the backend endpoint. The backend uses defaults on next TTS call.

**Reset button:** Sets all pacing sliders back to character baseline defaults from the character JSON profile.

---

## 4. Unsaved Changes Guard

Applies to **Voice & Display panel** only. Animations and Models panels are exempt (immediate apply, no pending state).

**Trigger:** User presses "← Back to Chat" or clicks a different settings button while there are unsaved changes.

**Modal dialog:**
```
⚠ Your changes haven't been saved

[ Discard ]  [ Save ]  [ Back ]
```

- **Discard**: Revert to last saved state, proceed to destination
- **Save**: Persist changes, then proceed to destination
- **Back**: Cancel navigation, stay in current panel

**Change detection:** Track dirty state per panel by comparing current values against last-saved snapshot.

---

## 5. Conversation Sidebar

Mostly unchanged. Key improvement:

- **"New Conversation"** button at the top navigates to Character Select screen (not instant new chat)
- Conversation history list below (character name + first message preview + timestamp)
- Slide-out drawer from left, 280px width
- Click outside or toggle to close

---

## 6. Bugs to Fix

Two existing chat bugs must be resolved during implementation:

### Bug 1: First user message disappears
The first message a user sends disappears from the chat panel, though the LLM receives and responds to it correctly. Likely a state management issue — possibly the streaming response handler or scroll-to-bottom call triggers a re-render that loses the initial message. May be a race condition between WebSocket connection setup and first message send.

### Bug 2: Phantom/halted English text
Sometimes the English text in a response gets truncated, appearing as a partial extra chat bubble. This is likely a sentence parsing issue — the protocol parser may split an `EN:` field across two lines or create an empty/partial entry at a sentence boundary.

Both should be investigated and fixed as part of the chat message rendering rebuild.

---

## 7. CSS Organization

Split the current 2,300+ line `index.css` into modular files:

```
frontend/src/styles/
  variables.css          — Color palette, shared tokens
  base.css               — Reset, body, typography
  character-select.css   — Landing page, character cards
  chat.css               — Chat messages, input area, streaming animation
  settings.css           — Settings overlay panels, unsaved changes modal
  avatar.css             — Avatar panel, subtitle bar
  sidebar.css            — Conversation sidebar
  components.css         — Shared UI components (buttons, toggles, cards)
```

All files import from `variables.css`. Import order managed in `main.tsx` or a root `index.css` using `@import`.

---

## Implementation Notes

- **Character switching backend has been updated by another agent.** Before implementing any UI that touches character selection/switching, review the current state of `backend/app/websocket.py`, `backend/app/characters/__init__.py`, and the WebSocket protocol to understand the new flow. Align the frontend implementation with whatever the backend now expects.
- **Character Selector in header may no longer be needed** as a mid-conversation switcher. The other agent's changes likely moved character switching to a "new conversation" flow. Verify before building UI for it.

---

## Out of Scope

- Mobile responsive design (future consideration)
- Character creation flow (already exists, just moved to landing page)
- Karaoke-style word highlighting in subtitles (nice-to-have, deferred)
