/** WebSocket message types shared between frontend and backend. */

// ── Client → Server ────────────────────────────────────────────────────────

export interface TextMessage {
  type: "text";
  text: string;
  /** Enable LangGraph agent with tool calling */
  agent?: boolean;
}

export interface AudioMessage {
  type: "audio";
  data: string; // base64-encoded audio chunk
  sampleRate: number;
}

export interface SwitchCharacterMessage {
  type: "switch_character";
  character_id: string;
}

export interface GetCharactersMessage {
  type: "get_characters";
}

export interface ClearHistoryMessage {
  type: "clear_history";
}

export type ClientMessage =
  | TextMessage
  | AudioMessage
  | SwitchCharacterMessage
  | GetCharactersMessage
  | ClearHistoryMessage;

// ── Server → Client ────────────────────────────────────────────────────────

export interface CharacterInfo {
  id: string;
  name: string;
  name_en: string;
  tagline: string;
  emoji: string;
  color: string;
  age: number;
  appearance: string;
  traits: string[];
  likes: string[];
  dislikes: string[];
  catchphrases: string[];
  first_impression: string;
  model_url: string;
}

export interface SentenceMessage {
  type: "sentence";
  emotion: string;
  japanese: string;
  english: string;
}

export interface EmotionMessage {
  type: "emotion";
  emotion: string;
}

export interface AudioChunkMessage {
  type: "audio";
  data: string; // base64-encoded WAV
}

export interface TranscriptionMessage {
  type: "transcription";
  text: string;
}

export interface DoneMessage {
  type: "done";
}

export interface ErrorMessage {
  type: "error";
  message: string;
}

export interface CharacterChangedMessage {
  type: "character_changed";
  character: CharacterInfo;
}

export interface CharactersListMessage {
  type: "characters_list";
  characters: CharacterInfo[];
  active: string;
}

export interface HistoryClearedMessage {
  type: "history_cleared";
}

export type ServerMessage =
  | SentenceMessage
  | EmotionMessage
  | AudioChunkMessage
  | TranscriptionMessage
  | DoneMessage
  | ErrorMessage
  | CharacterChangedMessage
  | CharactersListMessage
  | HistoryClearedMessage;
