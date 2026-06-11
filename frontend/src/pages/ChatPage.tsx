/**
 * ChatPage — Main chat interface with VRM avatar, extracted from App.
 *
 * This is the default route ("/") containing all chat UI, hooks, and state.
 */
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useWebSocket } from "../hooks/useWebSocket";
import { useSpeechRecognition } from "../hooks/useSpeechRecognition";
import { useModels } from "../hooks/useModels";
import { TextInput } from "../components/TextInput";
import { ChatBox } from "../components/ChatBox";
import { AudioPlayer } from "../components/AudioPlayer";
import { VRMCanvas } from "../components/VRMCanvas";
import { CharacterSelector } from "../components/CharacterSelector";
import { ConversationSidebar } from "../components/ConversationSidebar";
import { TtsPacingPanel } from "../components/TtsPacingPanel";
import { ModelSelector } from "../components/ModelSelector";
import { AnimationPanel } from "../components/AnimationPanel";

/** Supported voice input languages with BCP-47 codes. */
const VOICE_LANGUAGES = [
  { code: "en-US", label: "EN", title: "English" },
  { code: "ja-JP", label: "JP", title: "日本語" },
  { code: "id-ID", label: "ID", title: "Bahasa Indonesia" },
] as const;

export function ChatPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialCharacterId = searchParams.get("character") || undefined;

  const {
    chatHistory,
    isConnected,
    isStreaming,
    sendText,
    currentEmotion,
    currentAnimation,
    audioChunk,
    activeCharacter,
    characters,
    switchCharacter,
    conversations,
    activeConversationId,
    activeConversationName,
    loadConversation,
    newConversation,
    deleteConversation,
  } = useWebSocket(undefined, initialCharacterId);

  // Sidebar toggle state
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Amplitude for lip sync (used by VRM)
  const [amplitude, setAmplitude] = useState(0);

  // VRM model URL — synced from active character, can be overridden by ModelSelector
  const [modelUrl, setModelUrl] = useState<string>("");
  const [manualModelOverride, setManualModelOverride] = useState(false);

  // Resizable avatar panel width (px)
  const [avatarWidth, setAvatarWidth] = useState(380);

  // Model management hook
  const {
    availableModels,
    switching: modelSwitching,
    error: modelError,
    isDefaultModel,
    setDefaultModel,
  } = useModels(activeCharacter?.id ?? null, modelUrl);

  // Sync model URL with active character's default (unless user manually switched)
  // Only set if the VRM file actually exists on disk (validated against /models)
  useEffect(() => {
    if (!manualModelOverride && activeCharacter?.model_url && availableModels.length > 0) {
      const file = activeCharacter.model_url.replace("/vrm/", "");
      const exists = availableModels.some((m) => m.file === file);
      setModelUrl(exists ? activeCharacter.model_url : "");
    }
  }, [activeCharacter?.model_url, activeCharacter?.id, manualModelOverride, availableModels]);

  // Reset manual override when character switches
  useEffect(() => {
    setManualModelOverride(false);
  }, [activeCharacter?.id]);

  // Agent mode toggle
  const [useAgent, setUseAgent] = useState(false);

  // Test animation from AnimationPanel (dispatched via custom event)
  const [testAnimation, setTestAnimation] = useState<string | null>(null);
  useEffect(() => {
    const handler = (e: Event) => {
      const { animationId } = (e as CustomEvent).detail;
      setTestAnimation(animationId);
      // Clear after the animation has time to play
      setTimeout(() => setTestAnimation(null), 3000);
    };
    window.addEventListener("vrm-test-animation", handler);
    return () => window.removeEventListener("vrm-test-animation", handler);
  }, []);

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
          setSidebarOpen(false);
          navigate("/");
        }}
        onDelete={deleteConversation}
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
            <h1 className="app-title" style={{
              backgroundImage: `linear-gradient(135deg, ${charColor}, var(--accent))`,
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
            <AnimationPanel currentAnimation={currentAnimation} />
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
            {/* Navigate to character creation/editing */}
            {activeCharacter && (
              <button
                className="nav-create-btn"
                onClick={() => navigate(`/edit/${activeCharacter.id}`)}
                title={`Edit ${activeCharacter.name_en}`}
              >
                ✏️ Edit
              </button>
            )}
            <button
              className="nav-create-btn"
              onClick={() => navigate("/create")}
              title="Create a new character"
            >
              ✨ Create
            </button>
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

        {/* Two-column layout: VRM avatar left, Chat right — resizable */}
        <div className="split-layout">
          {/* Left: VRM avatar */}
          <div className="avatar-panel" style={{ width: avatarWidth }}>
            <AudioPlayer audioChunk={audioChunk} onAmplitude={setAmplitude} />
            <VRMCanvas
              modelUrl={modelUrl}
              emotion={currentEmotion}
              amplitude={amplitude}
              rotationY={activeCharacter?.rotation_y}
              animation={currentAnimation || testAnimation}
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

          {/* Resize handle */}
          <div
            className="panel-resize-handle"
            onMouseDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startWidth = avatarWidth;
              document.body.style.cursor = "col-resize";
              document.body.style.userSelect = "none";

              const onMouseMove = (ev: MouseEvent) => {
                const delta = ev.clientX - startX;
                const newWidth = Math.max(280, Math.min(700, startWidth + delta));
                setAvatarWidth(newWidth);
              };

              const onMouseUp = () => {
                document.body.style.cursor = "";
                document.body.style.userSelect = "";
                window.removeEventListener("mousemove", onMouseMove);
                window.removeEventListener("mouseup", onMouseUp);
              };

              window.addEventListener("mousemove", onMouseMove);
              window.addEventListener("mouseup", onMouseUp);
            }}
          />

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
