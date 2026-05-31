import { useCallback, useState } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { useSpeechRecognition } from "./hooks/useSpeechRecognition";
import { TextInput } from "./components/TextInput";
import { SubtitleOverlay } from "./components/SubtitleOverlay";
import { AudioPlayer } from "./components/AudioPlayer";
import { Live2DCanvas } from "./components/Live2DCanvas";
import { CharacterSelector } from "./components/CharacterSelector";
import { ConversationSidebar } from "./components/ConversationSidebar";
import { TtsPacingPanel } from "./components/TtsPacingPanel";

/** Supported voice input languages with BCP-47 codes. */
const VOICE_LANGUAGES = [
  { code: "en-US", label: "EN", title: "English" },
  { code: "ja-JP", label: "JP", title: "日本語" },
  { code: "id-ID", label: "ID", title: "Bahasa Indonesia" },
] as const;

export default function App() {
  const {
    sentences,
    isConnected,
    isStreaming,
    sendText,
    currentEmotion,
    audioChunk,
    activeCharacter,
    characters,
    switchCharacter,
    conversations,
    activeConversationId,
    activeConversationName,
    loadConversation,
    newConversation,
  } = useWebSocket();

  // Sidebar toggle state
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Amplitude for lip sync (used by Live2D)
  const [amplitude, setAmplitude] = useState(0);

  // Agent mode toggle (enables tool calling for Spotify/Google Search)
  const [useAgent, setUseAgent] = useState(false);

  // Voice input language (default: English)
  const [voiceLang, setVoiceLang] = useState("en-US");

  // Real-time speech recognition → text input
  const {
    transcript,
    isListening,
    isAvailable: speechAvailable,
    startListening,
    stopListening,
  } = useSpeechRecognition();

  const handleMicToggle = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening(voiceLang);
    }
  }, [isListening, startListening, stopListening, voiceLang]);

  // Clear transcript when user sends the message
  const handleSend = useCallback(
    (text: string) => {
      sendText(text, useAgent);
    },
    [sendText, useAgent],
  );

  // Character's Live2D model URL (or default)
  const modelUrl = activeCharacter?.model_url || "/live2d/hiyori/haru_greeter_t03.model3.json";
  const charColor = activeCharacter?.color || "#7c3aed";

  return (
    <div className={`app-layout ${sidebarOpen ? "sidebar-open" : ""}`}>
      {/* Conversation sidebar */}
      <ConversationSidebar
        conversations={conversations}
        activeId={activeConversationId}
        isOpen={sidebarOpen}
        onSelect={(id) => {
          loadConversation(id);
          setSidebarOpen(false);
        }}
        onNew={() => {
          newConversation();
          setSidebarOpen(false);
        }}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="app">
        <header className="app-header">
          <div className="header-left">
            <button
              className="sidebar-toggle"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title={sidebarOpen ? "Close history" : "Open history"}
            >
              📋
            </button>
            <h1 style={{
              background: `linear-gradient(135deg, ${charColor}, var(--accent))`,
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              WebkitTextFillColor: "transparent",
            }}>
              Lachesis AI
            </h1>
          </div>
          <div className="status-bar">
            <span className={`status-dot ${isConnected ? "connected" : "disconnected"}`} />
            <span>{isConnected ? "Connected" : "Disconnected"}</span>
            {isStreaming && <span className="streaming-badge">Streaming...</span>}
            {currentEmotion && currentEmotion !== "neutral" && (
              <span className="emotion-badge">Emotion: {currentEmotion}</span>
            )}
            <CharacterSelector
              characters={characters}
              activeCharacter={activeCharacter}
              onSelect={switchCharacter}
              disabled={isStreaming}
            />
            <button
              className={`agent-toggle ${useAgent ? "active" : ""}`}
              onClick={() => setUseAgent(!useAgent)}
              title={useAgent ? "Agent mode ON — tools enabled" : "Agent mode OFF — chat only"}
            >
              🛠 {useAgent ? "ON" : "OFF"}
            </button>
            <TtsPacingPanel />
          </div>
        </header>

        {/* Conversation name display */}
        {activeConversationName && (
          <div className="conversation-name-bar">
            <span className="conv-name-label">📝 {activeConversationName}</span>
            <button
              className="new-chat-inline"
              onClick={() => newConversation()}
              disabled={isStreaming}
              title="Start new conversation"
            >
              ＋ New
            </button>
          </div>
        )}

        <main className="app-main">
          {/* Audio player (invisible — handles TTS audio playback) */}
          <AudioPlayer audioChunk={audioChunk} onAmplitude={setAmplitude} />

          {/* Live2D avatar area */}
          <div className="avatar-area">
            <Live2DCanvas
              modelUrl={modelUrl}
              emotion={currentEmotion}
              amplitude={amplitude}
            />
          </div>

          {/* Subtitle overlay */}
          <SubtitleOverlay sentences={sentences} isStreaming={isStreaming} />

          {/* Mic button + language selector */}
          <div className="mic-area">
            <div className="lang-selector">
              {VOICE_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  className={`lang-btn ${voiceLang === lang.code ? "active" : ""}`}
                  onClick={() => setVoiceLang(lang.code)}
                  title={lang.title}
                  disabled={isListening}
                >
                  {lang.label}
                </button>
              ))}
            </div>
            <button
              className={`mic-button ${isListening ? "recording" : ""}`}
              onClick={handleMicToggle}
              disabled={!speechAvailable || isStreaming}
              title={isListening ? "Stop listening" : "Start voice input"}
            >
              {isListening ? "⏹" : "🎤"}
            </button>
          </div>

          {/* Text input — receives live transcript from mic */}
          <TextInput
            onSend={handleSend}
            disabled={!isConnected}
            externalValue={transcript}
            isListening={isListening}
          />
        </main>
      </div>
    </div>
  );
}
