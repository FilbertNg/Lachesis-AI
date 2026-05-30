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

export type ClientMessage = TextMessage | AudioMessage;

// ── Server → Client ────────────────────────────────────────────────────────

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
  data: string; // base64-encoded WAV audio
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

export type ServerMessage =
  | SentenceMessage
  | EmotionMessage
  | AudioChunkMessage
  | TranscriptionMessage
  | DoneMessage
  | ErrorMessage;
