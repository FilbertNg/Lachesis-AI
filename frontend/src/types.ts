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

export interface LoadConversationMessage {
  type: "load_conversation";
  conversation_id: string;
}

export interface NewConversationMessage {
  type: "new_conversation";
}

export interface ResetSessionMessage {
  type: "reset_session";
}

export type ClientMessage =
  | TextMessage
  | AudioMessage
  | SwitchCharacterMessage
  | GetCharactersMessage
  | ClearHistoryMessage
  | LoadConversationMessage
  | NewConversationMessage
  | ResetSessionMessage;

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

export interface RawTextMessage {
  type: "raw_text";
  text: string;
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

// ── Chat history (unified user + assistant messages) ──────────────────────

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;         // Raw text for user, EMO:...|JP:...|EN:... for assistant
  emotion?: string;
  japanese?: string;
  english?: string;
  /** True while the LLM is still streaming raw text for this message. */
  isStreaming?: boolean;
}

// ── VRM Model types ──────────────────────────────────────────────────────────

export interface VRMModelInfo {
  /** Filename within /vrm/ directory (e.g. "hana_default.vrm"). */
  file: string;
  /** Human-readable display name. */
  name: string;
  /** Character IDs that use this as their default model. */
  characters: string[];
}

// ── Conversation types ──────────────────────────────────────────────────────

export interface ConversationInfo {
  id: string;
  display_name: string;
  character_id: string;
  message_count: number;
  created_at: string;
  last_message: string | null;
}

export interface ConversationCreatedMessage {
  type: "conversation_created";
  conversation_id: string;
  display_name: string;
}

export interface ConversationLoadedMessage {
  type: "conversation_loaded";
  conversation_id: string;
  display_name: string;
  character_id: string;
  messages: { role: string; content: string; emotion?: string | null }[];
}

export type ServerMessage =
  | SentenceMessage
  | EmotionMessage
  | AudioChunkMessage
  | TranscriptionMessage
  | DoneMessage
  | RawTextMessage
  | ErrorMessage
  | CharacterChangedMessage
  | CharactersListMessage
  | HistoryClearedMessage
  | ConversationCreatedMessage
  | ConversationLoadedMessage;
