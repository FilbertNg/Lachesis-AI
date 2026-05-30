import { useRef, useEffect, useCallback, useState } from "react";
import type { CharacterInfo, SentenceMessage, ServerMessage } from "../types";

const WS_URL = "ws://localhost:8000/ws";

export interface UseWebSocketReturn {
  /** All sentences received in the current response cycle. */
  sentences: SentenceMessage[];
  /** Whether the WebSocket is currently connected. */
  isConnected: boolean;
  /** Whether the AI is currently streaming a response. */
  isStreaming: boolean;
  /** Send a text message to the backend. */
  sendText: (text: string, useAgent?: boolean) => void;
  /** Send raw data (audio chunks, etc.) to the backend. */
  send: (data: object) => void;
  /** Current emotion from the latest message. */
  currentEmotion: string;
  /** Latest STT transcription text. */
  lastTranscription: string | null;
  /** Latest audio chunk (base64 WAV) for AudioPlayer. */
  audioChunk: string | null;
  /** Currently active character info. */
  activeCharacter: CharacterInfo | null;
  /** All available characters. */
  characters: CharacterInfo[];
  /** Switch to a different character. */
  switchCharacter: (characterId: string) => void;
  /** Clear conversation history. */
  clearHistory: () => void;
}

export function useWebSocket(url: string = WS_URL): UseWebSocketReturn {
  const wsRef = useRef<WebSocket | null>(null);
  const [sentences, setSentences] = useState<SentenceMessage[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [currentEmotion, setCurrentEmotion] = useState("neutral");
  const [lastTranscription, setLastTranscription] = useState<string | null>(null);
  const [audioChunk, setAudioChunk] = useState<string | null>(null);
  const [activeCharacter, setActiveCharacter] = useState<CharacterInfo | null>(null);
  const [characters, setCharacters] = useState<CharacterInfo[]>([]);

  useEffect(() => {
    const ws = new WebSocket(url);

    ws.onopen = () => {
      setIsConnected(true);
      console.log("[WS] Connected to", url);
      // Request character list on connect
      ws.send(JSON.stringify({ type: "get_characters" }));
    };

    ws.onclose = () => {
      setIsConnected(false);
      setIsStreaming(false);
      console.log("[WS] Disconnected");
    };

    ws.onerror = (event) => {
      console.error("[WS] Error:", event);
    };

    ws.onmessage = (event) => {
      const data: ServerMessage = JSON.parse(event.data);

      switch (data.type) {
        case "sentence":
          setCurrentEmotion(data.emotion);
          setSentences((prev) => [...prev, data]);
          break;

        case "emotion":
          setCurrentEmotion(data.emotion);
          break;

        case "transcription":
          setLastTranscription(data.text);
          break;

        case "audio":
          setAudioChunk(data.data);
          break;

        case "done":
          setIsStreaming(false);
          break;

        case "error":
          console.error("[WS] Server error:", data.message);
          setIsStreaming(false);
          break;

        case "characters_list":
          setCharacters(data.characters);
          // Set active character from server state
          const active = data.characters.find((c) => c.id === data.active);
          if (active) setActiveCharacter(active);
          break;

        case "character_changed":
          setActiveCharacter(data.character);
          // Clear subtitle overlay on character switch
          setSentences([]);
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          console.log("[WS] Character changed to:", data.character.name);
          break;

        case "history_cleared":
          console.log("[WS] History cleared");
          break;
      }
    };

    wsRef.current = ws;

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [url]);

  const sendText = useCallback((text: string, useAgent: boolean = false) => {
    if (!text.trim()) return;
    setSentences([]); // Clear previous response
    setCurrentEmotion("neutral");
    setLastTranscription(null);
    setAudioChunk(null);
    setIsStreaming(true);
    wsRef.current?.send(JSON.stringify({ type: "text", text, agent: useAgent }));
  }, []);

  const send = useCallback((data: object) => {
    wsRef.current?.send(JSON.stringify(data));
  }, []);

  const switchCharacter = useCallback((characterId: string) => {
    wsRef.current?.send(JSON.stringify({ type: "switch_character", character_id: characterId }));
  }, []);

  const clearHistory = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ type: "clear_history" }));
  }, []);

  return {
    sentences,
    isConnected,
    isStreaming,
    sendText,
    send,
    currentEmotion,
    lastTranscription,
    audioChunk,
    activeCharacter,
    characters,
    switchCharacter,
    clearHistory,
  };
}
