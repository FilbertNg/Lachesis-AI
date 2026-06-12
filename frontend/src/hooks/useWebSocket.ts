import { useRef, useEffect, useCallback, useState } from "react";
import type { CharacterInfo, SentenceMessage, ServerMessage, ConversationInfo, ChatMessage } from "../types";

const backendPort = import.meta.env.VITE_BACKEND_PORT || "8000";
const WS_URL = `ws://localhost:${backendPort}/ws`;
const API_URL = `http://localhost:${backendPort}`;

/** Timing helpers for pipeline profiling. All times are performance.now() ms. */
const timing = {
  _marks: {} as Record<string, number>,
  mark(name: string) {
    this._marks[name] = performance.now();
    console.log(`⏱ [FE] mark: ${name} → ${this._marks[name].toFixed(1)}ms`);
  },
  delta(from: string, to: string) {
    const a = this._marks[from], b = this._marks[to];
    if (a != null && b != null) {
      const ms = b - a;
      console.log(`⏱ [FE] ${from} → ${to} → ${ms.toFixed(1)}ms`);
      return ms;
    }
    return null;
  },
};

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
  /** Current animation ID from the latest message (null if none). */
  currentAnimation: string | null;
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
  newConversation: (characterId?: string) => void;
  /** Refresh conversation list from server. */
  fetchConversations: () => void;
  /** Delete a conversation by ID. Resets state if it was the active one. */
  deleteConversation: (id: string) => void;
  /** Reset backend session (new session_id, no DB record). */
  resetSession: () => void;
}

export function useWebSocket(url: string = WS_URL, initialCharacterId?: string): UseWebSocketReturn {
  const wsRef = useRef<WebSocket | null>(null);
  const pendingUserMsgs = useRef<ChatMessage[]>([]);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [sentences, setSentences] = useState<SentenceMessage[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [currentEmotion, setCurrentEmotion] = useState("neutral");
  const [currentAnimation, setCurrentAnimation] = useState<string | null>(null);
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
      if (initialCharacterId) {
        ws.send(JSON.stringify({ type: "switch_character", character_id: initialCharacterId }));
      }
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
        case "raw_text":
          if (!data.text || !data.text.trim()) break;
          setChatHistory((prev) => {
            // Ensure pending user messages are in the history
            let current = prev;
            const pending = pendingUserMsgs.current;
            if (pending.length > 0) {
              pendingUserMsgs.current = [];
              const missing = pending.filter(
                (m) => !prev.some((p) => p.role === "user" && p.content === m.content)
              );
              if (missing.length > 0) current = [...prev, ...missing];
            }

            const last = current[current.length - 1];
            if (last && last.role === "assistant" && last.isStreaming) {
              return [...current.slice(0, -1), { ...last, content: last.content + data.text }];
            } else {
              return [...current, { role: "assistant" as const, content: data.text, isStreaming: true }];
            }
          });
          break;

        case "sentence":
          // Guard: skip empty sentences
          if (!data.japanese?.trim() && !data.english?.trim()) break;
          timing.mark("fe_first_sentence");
          setCurrentEmotion(data.emotion);
          if (data.animation) setCurrentAnimation(data.animation);
          setSentences((prev) => [...prev, data]);
          // Build content string with optional ANIM field
          const animPrefix = data.animation ? `ANIM:${data.animation}|` : "";
          // Replace streaming message or add new sentence to chat history
          setChatHistory((prev) => {
            const last = prev[prev.length - 1];
            const chatMsg = {
              role: "assistant" as const,
              content: `EMO:${data.emotion}|${animPrefix}JP:${data.japanese}|EN:${data.english}`,
              emotion: data.emotion,
              japanese: data.japanese,
              english: data.english,
              animation: data.animation,
              isStreaming: false as const,
            };
            if (last && last.role === "assistant" && last.isStreaming) {
              // Replace the streaming message with the parsed sentence
              return [...prev.slice(0, -1), chatMsg];
            } else {
              return [...prev, chatMsg];
            }
          });
          break;

        case "emotion":
          setCurrentEmotion(data.emotion);
          break;

        case "transcription":
          setLastTranscription(data.text);
          break;

        case "audio":
          timing.mark("fe_first_audio");
          setAudioChunk(data.data);
          break;

        case "done":
          timing.mark("fe_done");
          timing.delta("fe_send", "fe_done");
          timing.delta("fe_send", "fe_first_sentence");
          timing.delta("fe_first_sentence", "fe_first_audio");
          setChatHistory((prev) => {
            // Remove any lingering empty streaming messages
            const cleaned = prev.filter((msg) => {
              if (msg.role === "assistant" && msg.isStreaming && !msg.content?.trim()) {
                return false;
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
              // Parse EMO:...|ANIM:...|JP:...|EN:... lines (ANIM is optional)
              const lines = msg.content.split("\n").filter((l: string) => l.startsWith("EMO:"));
              for (const line of lines) {
                const parts: Record<string, string> = {};
                for (const segment of line.split("|")) {
                  const colonIdx = segment.indexOf(":");
                  if (colonIdx === -1) continue;
                  const key = segment.slice(0, colonIdx).trim();
                  const value = segment.slice(colonIdx + 1).trim();
                  parts[key] = value;
                }
                if (parts.EMO && parts.JP && parts.EN) {
                  history.push({
                    role: "assistant",
                    content: line,
                    emotion: parts.EMO,
                    japanese: parts.JP,
                    english: parts.EN,
                  });
                }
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
    const userMsg: ChatMessage = { role: "user", content: text };
    pendingUserMsgs.current.push(userMsg);
    setChatHistory((prev) => [...prev, userMsg]);
    setSentences([]);
    setCurrentEmotion("neutral");
    setCurrentAnimation(null);
    setLastTranscription(null);
    setAudioChunk(null);
    setIsStreaming(true);
    timing._marks = {}; // Reset timing for new request
    timing.mark("fe_send");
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

  const newConversation = useCallback((characterId?: string) => {
    const msg: Record<string, unknown> = { type: "new_conversation" };
    if (characterId) msg.character_id = characterId;
    wsRef.current?.send(JSON.stringify(msg));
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
    currentAnimation,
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
