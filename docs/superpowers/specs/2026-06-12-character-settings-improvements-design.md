# Character Settings Improvements

**Date**: 2026-06-12
**Status**: Approved

## Overview

Four improvements to the character creation/editing system:
1. TTS Model dropdown with auto-detection from running TTS server
2. Remove emotion→TTS style mapping from frontend (keep in backend JSON)
3. Remove unused camera_offset field (form + backend)
4. Create agent guide for character creation

## Task 1: TTS Model Dropdown

### Backend
- New endpoint `GET /tts/models` in `main.py`
- Queries TTS Docker server at `http://localhost:5000/models/info`
- Returns `[{name: string, styles: string[]}]` — list of loaded models with available styles
- Graceful degradation: returns `[]` if TTS server unreachable

### Frontend
- Replace `<input list="tts-models">` + `<datalist>` with `<select>` dropdown
- Fetch `/tts/models` on component mount
- Show "No TTS models detected (TTS server offline?)" if empty
- Selected model name written to `tts.model_name`

## Task 2: Remove Emotion Map from Frontend

### Changes
- Remove `EmotionMapEditor` import/usage from `CharacterForm.tsx`
- Remove `emotion_map` from `CharacterFormData.tts` type and `DEFAULT_FORM`
- Remove `emotion_map` from `updateTts` flow in `useCharacterCreate.ts`
- Delete or keep `EmotionMapEditor.tsx` file (unused)

### Preserved
- Backend still reads `emotion_map` from character JSON if present
- Default `EMOTION_STYLE_MAP` in `bert_vits.py` remains as fallback
- Advanced users can edit JSON manually

## Task 3: Remove Camera Offset

### Frontend
- Remove `camera_offset` from `CharacterFormData.vrm` type
- Remove `updateCameraOffset` from `useCharacterCreate.ts`
- Remove Camera Offset field group from CharacterForm section 6

### Backend
- Remove `camera_offset` from `_build_and_validate_character()` defaults
- Existing JSON files retain the field (ignored by rendering)

### Kept
- `display.color` (used in character cards + header)
- `rotation_y` (used by VRMCanvas)

## Task 4: Agent Character Creation Guide

### Deliverable
`docs/agent-create-character-guide.md`

### Contents
- Full list of required/optional fields with descriptions
- Recommended TTS pacing per personality archetype
- Research workflow for game/story characters
- Sentiment alignment question (protagonist-aligned vs custom)
- Step-by-step agent workflow
