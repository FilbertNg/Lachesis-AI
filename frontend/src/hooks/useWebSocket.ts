import { useRef, useEffect, useCallback, useState } from "react";
import type { CharacterInfo, SentenceMessage, ServerMessage, ConversationInfo, ChatMessage, VRMPaletteMessage } from "../types";
import type { VRMExpressionInfo } from "../lib/vrm";
import { setVisemeTimeline } from "../lib/vrm";
import { buildVisemeTimeline } from "../lib/viseme";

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
  /** Latest audio chunk (base64 WAV) for AudioPlayer. */
  audioChunk: string | null;
  /** Sequence number of the latest audio chunk. */
  audioSequence: number;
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
  /**
   * Called by AudioPlayer when a chunk starts playing.
   * Reveals the matching sentence's chat text and triggers animation.
   */
  onChunkStart: (sequence: number) => void;
  /** Currently playing sentence sequence (for subtitle sync). */
  currentPlayingSequence: number | null;
  /** Send the VRM expression palette to the backend for LLM prompt building. */
  sendVRMPalette: (info: VRMExpressionInfo) => void;
  /** Emotion palette received from backend (emotions the LLM is allowed to emit). */
  emotionPalette: string[];
  /** Whether the current model supports winking. */
  hasWink: boolean;
  /** Current wink direction ("left" or "right"), set when audio starts playing. */
  currentWink: string | null;
  /** Current action ("wink" | "closing_eyes" | null), set when audio starts. */
  currentAction: string | null;
  /** Increments each time a wink action fires (drives the VRM one-shot). */
  winkFireKey: number;
  /** Current sentence's JP text, set when audio starts playing (for viseme lip sync). */
  currentJapaneseText: string | null;
  /** Active sentence envelope (emotion + action + start + duration), built FRESH from the playing sentence's meta when its TTS starts. */
  activeSentence: { emotion: string; action: string | null; startTime: number; duration: number } | null;
  /** Called by AudioPlayer when a chunk starts playing — builds the per-sentence envelope from fresh meta (avoids the stale-state off-by-one). */
  onPlaybackStart: (sequence: number, duration: number) => void;
  /** Called by AudioPlayer when the TTS queue drains (the LAST chunk finished playing). Clears currentPlayingSequence so the avatar subtitle starts its hold+fade (~3s after the last TTS). */
  onQueueEmpty: () => void;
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
  const [audioChunk, setAudioChunk] = useState<string | null>(null);
  const [audioSequence, setAudioSequence] = useState<number>(0);
  const [activeCharacter, setActiveCharacter] = useState<CharacterInfo | null>(null);
  const [characters, setCharacters] = useState<CharacterInfo[]>([]);

  // Track currently playing sentence for subtitle sync
  const [currentPlayingSequence, setCurrentPlayingSequence] = useState<number | null>(null);

  // Map: sequence → sentence metadata (animation, emotion, wink, japanese) for audio-synced reveal
  const sentenceMetaRef = useRef<Map<number, { animation: string | null; emotion: string; action: string | null; wink: string | null; japanese: string }>>(new Map());

  // Ref-based sentence counter for fallback sequence numbers (avoids stale closure
  // without putting sentences.length in the useEffect deps, which would destroy
  // the WebSocket on every sentence received)
  const sentenceCountRef = useRef(0);

  // VRM palette state
  const [emotionPalette, setEmotionPalette] = useState<string[]>(["happy", "sad", "angry", "neutral"]);
  const [hasWink, setHasWink] = useState(false);
  const [currentWink, setCurrentWink] = useState<string | null>(null);
  const [currentJapaneseText, setCurrentJapaneseText] = useState<string | null>(null);
  const [currentAction, setCurrentAction] = useState<string | null>(null);
  const [winkFireKey, setWinkFireKey] = useState(0);

  // Active sentence expression envelope — built fresh from sentenceMetaRef when each
  // chunk starts playing. We CANNOT use currentEmotion/currentAction state here: those
  // are set by onChunkStart earlier in the SAME AudioPlayer.playNext() run, and React
  // hasn't committed them into this closure yet, so they'd be one chunk stale.
  const [activeSentence, setActiveSentence] = useState<{ emotion: string; action: string | null; startTime: number; duration: number } | null>(null);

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
          // Don't show raw text in chat anymore — sentences are shown
          // as pending (typing indicator) until their TTS audio starts.
          // Still ensure pending user messages are in history as a safety net.
          setChatHistory((prev) => {
            const pending = pendingUserMsgs.current;
            if (pending.length > 0) {
              pendingUserMsgs.current = [];
              const missing = pending.filter(
                (m) => !prev.some((p) => p.role === "user" && p.content === m.content)
              );
              if (missing.length > 0) return [...prev, ...missing];
            }
            return prev;
          });
          break;

        case "sentence":
          // Guard: skip empty sentences
          if (!data.japanese?.trim() && !data.english?.trim()) break;
          timing.mark("fe_first_sentence");

          const seq = data.sequence ?? sentenceCountRef.current;
          const sentenceWithSeq: SentenceMessage = { ...data, sequence: seq };

          // Store metadata for audio-synced reveal
          sentenceMetaRef.current.set(seq, {
            animation: data.animation ?? null,
            emotion: data.emotion,
            action: data.action ?? null,
            wink: data.wink ?? null,
            japanese: data.japanese,
          });

          setSentences((prev) => [...prev, sentenceWithSeq]);
          sentenceCountRef.current += 1;

          // Build content string with optional ANIM field
          const animPrefix = data.animation ? `ANIM:${data.animation}|` : "";

          // Add as PENDING message (typing indicator) — revealed when TTS starts
          const chatMsg: ChatMessage = {
            role: "assistant",
            content: `EMO:${data.emotion}|${animPrefix}JP:${data.japanese}|EN:${data.english}`,
            emotion: data.emotion,
            japanese: data.japanese,
            english: data.english,
            animation: data.animation,
            action: data.action ?? null,
            wink: data.wink ?? null,
            isPending: true,
            sequence: seq,
          };
          setChatHistory((prev) => [...prev, chatMsg]);
          break;

        case "emotion":
          // Don't set emotion immediately — wait for audio sync
          break;

        case "audio":
          timing.mark("fe_first_audio");
          setAudioChunk(data.data);
          setAudioSequence(data.sequence ?? 0);
          break;

        case "done":
          timing.mark("fe_done");
          timing.delta("fe_send", "fe_done");
          timing.delta("fe_send", "fe_first_sentence");
          timing.delta("fe_first_sentence", "fe_first_audio");
          setChatHistory((prev) => {
            // Reveal any remaining pending sentences (e.g. TTS failed or disabled)
            return prev.map((msg) =>
              msg.isPending ? { ...msg, isPending: false } : msg
            ).filter((msg) => {
              // Remove empty streaming messages
              if (msg.role === "assistant" && msg.isStreaming && !msg.content?.trim()) {
                return false;
              }
              return true;
            });
          });
          setIsStreaming(false);
          setCurrentAnimation(null);
          setCurrentWink(null);
          setCurrentAction(null);
          setCurrentPlayingSequence(null);
          // Do NOT clear sentenceMetaRef here — the AudioPlayer may still be draining
          // queued audio after `done`, and late-playing chunks look up their emotion/
          // action from this map (clearing here makes them fall back to "neutral").
          // It is cleared on the next sendText() instead.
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
          sentenceCountRef.current = 0;
          setCurrentEmotion("neutral");
          setAudioChunk(null);
          sentenceMetaRef.current.clear();
          console.log("[WS] Character changed to:", data.character.name);
          break;

        case "history_cleared":
          setChatHistory([]);
          console.log("[WS] History cleared");
          break;

        case "emotion_palette":
          setEmotionPalette(data.emotions);
          setHasWink(data.has_wink);
          console.log("[WS] Emotion palette updated:", data.emotions, "wink:", data.has_wink);
          break;

        case "conversation_created":
          setActiveConversationId(data.conversation_id);
          setActiveConversationName(data.display_name);
          setSentences([]);
          sentenceCountRef.current = 0;
          // DON'T clear chatHistory here — for auto-created conversations
          // (first message), the user message was already added by sendText().
          // For explicit new conversations, newConversation() clears state before sending.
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
          sentenceMetaRef.current.clear();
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
    sentenceCountRef.current = 0;
    setCurrentEmotion("neutral");
    setCurrentAnimation(null);
    setAudioChunk(null);
    setCurrentPlayingSequence(null);
    setCurrentAction(null);
    setIsStreaming(true);
    sentenceMetaRef.current.clear();
    timing._marks = {}; // Reset timing for new request
    timing.mark("fe_send");
    wsRef.current?.send(JSON.stringify({ type: "text", text, agent: useAgent }));
  }, []);

  /**
   * Called by AudioPlayer when a chunk starts playing.
   * Reveals the matching sentence's chat text, sets animation and emotion.
   */
  const onChunkStart = useCallback((sequence: number) => {
    setCurrentPlayingSequence(sequence);
    const meta = sentenceMetaRef.current.get(sequence);
    if (meta) {
      if (meta.animation) setCurrentAnimation(meta.animation);
      setCurrentEmotion(meta.emotion);
      setCurrentAction(meta.action);
      // Fire a wink one-shot only when audio starts playing (not before)
      if (meta.action === "wink") {
        setWinkFireKey((k) => k + 1);
      }
      // Expose JP text for viseme lip sync
      setCurrentJapaneseText(meta.japanese);
    }
    // Reveal the pending chat message for this sequence
    setChatHistory((prev) =>
      prev.map((msg) =>
        msg.sequence === sequence && msg.isPending
          ? { ...msg, isPending: false }
          : msg
      )
    );
  }, []);

  /**
   * Called by AudioPlayer when a chunk actually starts playing. Builds the per-sentence
   * expression envelope from FRESH meta looked up by sequence (sentenceMetaRef is a ref —
   * always current), NOT from currentEmotion/currentAction state, which would be stale
   * here: onChunkStart's setState for this same chunk hasn't committed into this closure.
   */
  const onPlaybackStart = useCallback((sequence: number, duration: number) => {
    if (duration <= 0) return;
    const meta = sentenceMetaRef.current.get(sequence);
    setActiveSentence({
      emotion: meta?.emotion ?? "neutral",
      action: meta?.action ?? null,
      startTime: performance.now(),
      duration,
    });
    if (meta?.japanese) {
      const timeline = buildVisemeTimeline(meta.japanese, duration);
      if (timeline) setVisemeTimeline(timeline.keyframes);
    }
  }, []);

  /**
   * Called by AudioPlayer when the TTS queue is fully drained — i.e. the LAST
   * chunk of the response has finished playing. This (NOT the `done` stream-end
   * message) is the authoritative "TTS finished" signal, because audio can still
   * be draining after `done` arrives. Clearing currentPlayingSequence here makes
   * currentSubtitle → null, which triggers AvatarSubtitleBar's hold (2.7s) +
   * fade-out (0.5s) so the subtitle is gone ~3s after the last TTS audio.
   */
  const onQueueEmpty = useCallback(() => {
    setCurrentPlayingSequence(null);
  }, []);

  const send = useCallback((data: object) => {
    wsRef.current?.send(JSON.stringify(data));
  }, []);

  /** Send VRM expression palette to backend for dynamic LLM prompt building. */
  const sendVRMPalette = useCallback((info: VRMExpressionInfo) => {
    const msg: VRMPaletteMessage = {
      type: "vrm_palette",
      emotions: info.emotions,
      has_wink: info.hasWink,
      has_blink: info.hasBlink,
      visemes: info.visemes,
    };
    wsRef.current?.send(JSON.stringify(msg));
    console.log("[WS] Sent VRM palette:", msg);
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
    // Clear state immediately — user explicitly started a new conversation
    setChatHistory([]);
    setSentences([]);
    sentenceCountRef.current = 0;
    setCurrentEmotion("neutral");
    setCurrentAnimation(null);
    setAudioChunk(null);
    setCurrentPlayingSequence(null);
    sentenceMetaRef.current.clear();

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
          setCurrentPlayingSequence(null);
          sentenceMetaRef.current.clear();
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
    sentenceCountRef.current = 0;
    setCurrentEmotion("neutral");
    setAudioChunk(null);
    setCurrentPlayingSequence(null);
    sentenceMetaRef.current.clear();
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
    audioChunk,
    audioSequence,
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
    onChunkStart,
    onPlaybackStart,
    onQueueEmpty,
    activeSentence,
    currentPlayingSequence,
    sendVRMPalette,
    emotionPalette,
    hasWink,
    currentWink,
    currentJapaneseText,
    currentAction,
    winkFireKey,
  };
}
