import { useRef, useEffect, useCallback, useState } from "react";
import type { CharacterInfo, SentenceMessage, ServerMessage, ConversationInfo, ChatMessage } from "../types";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const WS_URL = `ws://localhost:${backendPort}/ws`;
const API_URL = `http://localhost:${backendPort}`;

export interface UseWebSocketReturn {
  /** Full chat history (user + assistant messages). */
  chatHistory: ChatMessage[];
  /** Sentences from the current streaming response (for emotion/avatar). */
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
  /** Delete a conversation by ID. Resets state if it was the active one. */
  deleteConversation: (id: string) => void;
  /** Reset backend session (new session_id, no DB record). */
  resetSession: () => void;
}

export function useWebSocket(url: string = WS_URL): UseWebSocketReturn {
  const wsRef = useRef<WebSocket | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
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
      ws.send(JSON.stringify({ type: "get_characters" }));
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
          // Also add to chat history
          setChatHistory((prev) => [
            ...prev,
            {
              role: "assistant",
              content: `EMO:${data.emotion}|JP:${data.japanese}|EN:${data.english}`,
              emotion: data.emotion,
              japanese: data.japanese,
              english: data.english,
            },
          ]);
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
          fetchConversations();
          break;

        case "error":
          console.error("[WS] Server error:", data.message);
          setIsStreaming(false);
          break;

        case "characters_list":
          setCharacters(data.characters);
          const active = data.characters.find((c) => c.id === data.active);
          if (active) setActiveCharacter(active);
          break;

        case "character_changed":
          setActiveCharacter(data.character);
          setSentences([]);
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          console.log("[WS] Character changed to:", data.character.name);
          break;

        case "history_cleared":
          setChatHistory([]);
          console.log("[WS] History cleared");
          break;

        case "conversation_created":
          setActiveConversationId(data.conversation_id);
          setActiveConversationName(data.display_name);
          setSentences([]);
          setChatHistory([]);
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          console.log("[WS] New conversation:", data.display_name);
          fetchConversations();
          break;

        case "conversation_loaded":
          setActiveConversationId(data.conversation_id);
          setActiveConversationName(data.display_name);
          // Rebuild chat history from loaded messages
          const history: ChatMessage[] = [];
          for (const msg of data.messages) {
            if (msg.role === "user") {
              history.push({ role: "user", content: msg.content });
            } else if (msg.role === "assistant" && msg.content) {
              // Parse EMO:...|JP:...|EN:... lines
              const lines = msg.content.split("\n").filter((l: string) => l.startsWith("EMO:"));
              for (const line of lines) {
                const parts = line.split("|");
                const emotion = parts[0]?.replace("EMO:", "") || "neutral";
                const japanese = parts[1]?.replace("JP:", "") || "";
                const english = parts[2]?.replace("EN:", "") || "";
                history.push({
                  role: "assistant",
                  content: line,
                  emotion,
                  japanese,
                  english,
                });
              }
            }
          }
          // Also rebuild sentences from loaded history for avatar/subtitle
          const loadedSentences: SentenceMessage[] = history
            .filter((m): m is ChatMessage & { japanese: string } => m.role === "assistant" && !!m.japanese)
            .map((m) => ({
              type: "sentence" as const,
              emotion: m.emotion || "neutral",
              japanese: m.japanese!,
              english: m.english || "",
            }));
          setChatHistory(history);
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
    // Add user message to chat history immediately
    setChatHistory((prev) => [...prev, { role: "user", content: text }]);
    setSentences([]);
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

  const deleteConversation = useCallback((id: string) => {
    fetch(`${API_URL}/conversations/${id}`, { method: "DELETE" })
      .then((r) => {
        if (!r.ok) throw new Error(`Delete failed: ${r.status}`);
        // If deleted the active conversation, reset state
        if (id === activeConversationId) {
          setActiveConversationId(null);
          setActiveConversationName("");
          setChatHistory([]);
          setSentences([]);
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          // Tell backend to reset its session too
          wsRef.current?.send(JSON.stringify({ type: "reset_session" }));
        }
        fetchConversations();
      })
      .catch((err) => console.error("[API] Failed to delete conversation:", err));
  }, [activeConversationId, fetchConversations]);

  const resetSession = useCallback(() => {
    wsRef.current?.send(JSON.stringify({ type: "reset_session" }));
    setActiveConversationId(null);
    setActiveConversationName("");
    setChatHistory([]);
    setSentences([]);
    setCurrentEmotion("neutral");
    setAudioChunk(null);
  }, []);

  return {
    chatHistory,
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
    deleteConversation,
    resetSession,
  };
}
