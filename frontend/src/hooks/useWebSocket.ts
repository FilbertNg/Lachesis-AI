import { useRef, useEffect, useCallback, useState } from "react";
import type { CharacterInfo, SentenceMessage, ServerMessage, ConversationInfo } from "../types";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const WS_URL = `ws://localhost:${backendPort}/ws`;
const API_URL = `http://localhost:${backendPort}`;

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
  /** All past conversations. */
  conversations: ConversationInfo[];
  /** Active conversation ID. */
  activeConversationId: string | null;
  /** Active conversation display name. */
  activeConversationName: string;
  /** Load a past conversation. */
  loadConversation: (id: string) => void;
  /** Start a new fresh conversation. */
  newConversation: () => void;
  /** Refresh conversation list from server. */
  fetchConversations: () => void;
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

  // Conversation state
  const [conversations, setConversations] = useState<ConversationInfo[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeConversationName, setActiveConversationName] = useState("");

  const fetchConversations = useCallback(() => {
    fetch(`${API_URL}/conversations`)
      .then((r) => r.json())
      .then((data: ConversationInfo[]) => setConversations(data))
      .catch((err) => console.error("[API] Failed to fetch conversations:", err));
  }, []);

  useEffect(() => {
    const ws = new WebSocket(url);

    ws.onopen = () => {
      setIsConnected(true);
      console.log("[WS] Connected to", url);
      // Request character list on connect
      ws.send(JSON.stringify({ type: "get_characters" }));
      // Fetch conversation list
      fetchConversations();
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
          // Refresh conversations list after each exchange
          fetchConversations();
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

        case "conversation_created":
          setActiveConversationId(data.conversation_id);
          setActiveConversationName(data.display_name);
          setSentences([]);
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          console.log("[WS] New conversation:", data.display_name);
          fetchConversations();
          break;

        case "conversation_loaded":
          setActiveConversationId(data.conversation_id);
          setActiveConversationName(data.display_name);
          // Convert loaded messages to sentence format for subtitle display
          const loadedSentences: SentenceMessage[] = data.messages
            .filter((m) => m.role === "assistant" && m.content)
            .flatMap((m) => {
              // Parse EMO:...|JP:...|EN:... lines from the content
              const lines = m.content.split("\n").filter((l: string) => l.startsWith("EMO:"));
              return lines.map((line: string) => {
                const parts = line.split("|");
                const emotion = parts[0]?.replace("EMO:", "") || "neutral";
                const japanese = parts[1]?.replace("JP:", "") || "";
                const english = parts[2]?.replace("EN:", "") || "";
                return { type: "sentence" as const, emotion, japanese, english };
              });
            });
          setSentences(loadedSentences);
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          console.log("[WS] Loaded conversation:", data.display_name, `(${data.messages.length} messages)`);
          break;
      }
    };

    wsRef.current = ws;

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [url, fetchConversations]);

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

  const loadConversation = useCallback((id: string) => {
    wsRef.current?.send(JSON.stringify({ type: "load_conversation", conversation_id: id }));
  }, []);

  const newConversation = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ type: "new_conversation" }));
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
    conversations,
    activeConversationId,
    activeConversationName,
    loadConversation,
    newConversation,
    fetchConversations,
  };
}
