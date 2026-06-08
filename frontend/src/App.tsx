import { useCallback, useState } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { useSpeechRecognition } from "./hooks/useSpeechRecognition";
import { useModels } from "./hooks/useModels";
import { TextInput } from "./components/TextInput";
import { ChatBox } from "./components/ChatBox";
import { AudioPlayer } from "./components/AudioPlayer";
import { VRMCanvas } from "./components/VRMCanvas";
import { CharacterSelector } from "./components/CharacterSelector";
import { ConversationSidebar } from "./components/ConversationSidebar";
import { TtsPacingPanel } from "./components/TtsPacingPanel";
import { ModelSelector } from "./components/ModelSelector";

/** Supported voice input languages with BCP-47 codes. */
const VOICE_LANGUAGES = [
  { code: "en-US", label: "EN", title: "English" },
  { code: "ja-JP", label: "JP", title: "日本語" },
  { code: "id-ID", label: "ID", title: "Bahasa Indonesia" },
] as const;

export default function App() {
  const {
    chatHistory,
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

  // Amplitude for lip sync (used by VRM)
  const [amplitude, setAmplitude] = useState(0);

  // VRM model URL — can be overridden by ModelSelector
  const [modelUrl, setModelUrl] = useState<string>(
    activeCharacter?.model_url || "/vrm/hana_default.vrm",
  );

  // Model management hook
  const {
    availableModels,
    switching: modelSwitching,
    error: modelError,
    isDefaultModel,
    getModelUrl,
    getFileFromUrl,
    setDefaultModel,
  } = useModels(activeCharacter?.id ?? null, modelUrl);

  // Update model URL when character changes (unless user has manually switched)
  const [manualModelOverride, setManualModelOverride] = useState(false);
  if (!manualModelOverride && activeCharacter?.model_url && modelUrl !== activeCharacter.model_url) {
    setModelUrl(activeCharacter.model_url);
  }

  // Reset manual override when character switches
  const [lastCharId, setLastCharId] = useState<string | null>(null);
  if (activeCharacter?.id !== lastCharId) {
    setLastCharId(activeCharacter?.id ?? null);
    setManualModelOverride(false);
  }

  // Agent mode toggle
  const [useAgent, setUseAgent] = useState(false);

  // Voice input language
  const [voiceLang, setVoiceLang] = useState("en-US");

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

  const handleSend = useCallback(
    (text: string) => {
      sendText(text, useAgent);
    },
    [sendText, useAgent],
  );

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

      {/* Main content area */}
      <div className="main-content">
        {/* Header */}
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
            <span>{isConnected ? "Online" : "Offline"}</span>
            {isStreaming && <span className="streaming-badge">Streaming...</span>}
            {currentEmotion && currentEmotion !== "neutral" && (
              <span className="emotion-badge">{currentEmotion}</span>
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
              title={useAgent ? "Agent mode ON" : "Agent mode OFF"}
            >
              🛠 {useAgent ? "ON" : "OFF"}
            </button>
            <TtsPacingPanel />
            <ModelSelector
              models={availableModels}
              activeCharacter={activeCharacter}
              currentModelUrl={modelUrl}
              isDefault={isDefaultModel}
              switching={modelSwitching}
              error={modelError}
              onSelectModel={(url) => {
                setModelUrl(url);
                setManualModelOverride(true);
              }}
              onSetDefault={setDefaultModel}
            />
          </div>
        </header>

        {/* Conversation name bar */}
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

        {/* Two-column layout: VRM avatar left, Chat right */}
        <div className="split-layout">
          {/* Left: VRM avatar */}
          <div className="avatar-panel">
            <AudioPlayer audioChunk={audioChunk} onAmplitude={setAmplitude} />
            <VRMCanvas
              modelUrl={modelUrl}
              emotion={currentEmotion}
              amplitude={amplitude}
            />
            {/* Mic controls under avatar */}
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
          </div>

          {/* Right: Chat box */}
          <div className="chat-panel">
            <ChatBox chatHistory={chatHistory} isStreaming={isStreaming} />
            <TextInput
              onSend={handleSend}
              disabled={!isConnected}
              externalValue={transcript}
              isListening={isListening}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
