/**
 * ChatPage — Main chat interface with VRM avatar, extracted from App.
 *
 * This is the default route ("/") containing all chat UI, hooks, and state.
 */
import { useCallback, useEffect, useState, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useWebSocket } from "../hooks/useWebSocket";
import { useSpeechRecognition } from "../hooks/useSpeechRecognition";
import { useModels } from "../hooks/useModels";
import { useSettingsPanel } from "../hooks/useSettingsPanel";
import { useSubtitleSettings } from "../hooks/useSubtitleSettings";
import { TextInput } from "../components/TextInput";
import { ChatBox } from "../components/ChatBox";
import { AudioPlayer } from "../components/AudioPlayer";
import { VRMCanvas } from "../components/VRMCanvas";
import { buildVisemeTimeline } from "../lib/viseme";
import { setVisemeTimeline } from "../lib/vrm";
import { ConversationSidebar } from "../components/ConversationSidebar";
import { AvatarSubtitleBar } from "../components/AvatarSubtitleBar";
import { VoiceDisplayPanel } from "../components/VoiceDisplayPanel";
import { AnimationPanelContent } from "../components/AnimationPanelContent";
import { ModelSelectorContent } from "../components/ModelSelectorContent";
import { KnowledgePanel } from "../components/KnowledgePanel";
import { SettingsOverlay } from "../components/SettingsOverlay";
import { UnsavedChangesModal } from "../components/UnsavedChangesModal";

/** Supported voice input languages with BCP-47 codes. */
const VOICE_LANGUAGES = [
  { code: "en-US", label: "EN", title: "English" },
  { code: "ja-JP", label: "JP", title: "日本語" },
] as const;

export function ChatPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialCharacterId = searchParams.get("character") || undefined;

  const {
    chatHistory,
    sentences,
    isConnected,
    isStreaming,
    sendText,
    currentEmotion,
    currentAnimation,
    audioChunk,
    audioSequence,
    activeCharacter,
    characters,
    switchCharacter,
    conversations,
    activeConversationId,
    activeConversationName,
    loadConversation,
    newConversation,
    deleteConversation,
    onChunkStart,
    currentPlayingSequence,
    sendVRMPalette,
    emotionPalette,
    hasWink,
    currentAction,
    winkFireKey,
    currentJapaneseText,
  } = useWebSocket(undefined, initialCharacterId);

  // Sidebar toggle state
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Amplitude for lip sync (used by VRM)
  const [amplitude, setAmplitude] = useState(0);

  // Active sentence expression envelope (built when each TTS chunk starts playing)
  const [activeSentence, setActiveSentence] = useState<{ emotion: string; action: string | null; startTime: number; duration: number } | null>(null);
  // Increments each time TTS finishes → VRMCanvas resets mouth + envelopes
  const [ttsDoneKey, setTtsDoneKey] = useState(0);

  // Expression envelope + viseme lip sync: built when each TTS chunk starts playing
  const handlePlaybackStart = useCallback((duration: number) => {
    if (duration > 0) {
      setActiveSentence({
        emotion: currentEmotion,
        action: currentAction,
        startTime: performance.now(),
        duration,
      });
    }
    if (currentJapaneseText && duration > 0) {
      const timeline = buildVisemeTimeline(currentJapaneseText, duration);
      if (timeline) {
        setVisemeTimeline(timeline.keyframes);
      }
    }
  }, [currentEmotion, currentAction, currentJapaneseText]);

  // TTS audio queue drained → bump the done key so VRMCanvas resets the face
  const handleQueueEmpty = useCallback(() => {
    setTtsDoneKey((k) => k + 1);
  }, []);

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

  // Settings panel and subtitle hooks
  const { activePanel, togglePanel, closePanel, isDirty, setDirty } = useSettingsPanel();
  const subtitleSettings = useSubtitleSettings();

  // Current subtitle for avatar display — synced to the actually playing TTS chunk
  const currentSubtitle = useMemo(() => {
    if (currentPlayingSequence === null || sentences.length === 0) return null;
    const playingSentence = sentences.find((s) => s.sequence === currentPlayingSequence);
    if (!playingSentence) return null;
    return { japanese: playingSentence.japanese, english: playingSentence.english };
  }, [currentPlayingSequence, sentences]);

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
          <div className="header-center" style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem" }}>
            <span className={`status-dot ${isConnected ? "connected" : "disconnected"}`} />
            <span style={{ color: "var(--text-muted)" }}>{activeCharacter?.emoji} {activeCharacter?.name_en}</span>
            {isStreaming && <span className="streaming-badge">Streaming</span>}
          </div>
          <div className="header-right" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <button
              className={`settings-toggle-btn ${activePanel === "animations" ? "active" : ""}`}
              onClick={() => togglePanel("animations")}
              title="Animations"
            >🎬</button>
            <button
              className={`settings-toggle-btn ${activePanel === "models" ? "active" : ""}`}
              onClick={() => togglePanel("models")}
              title="Models"
            >🎭</button>
            <button
              className={`settings-toggle-btn ${activePanel === "voice-display" ? "active" : ""}`}
              onClick={() => togglePanel("voice-display")}
              title="Voice & Display"
            >🎙️</button>
            <button
              className={`settings-toggle-btn ${activePanel === "knowledge" ? "active" : ""}`}
              onClick={() => togglePanel("knowledge")}
              title="Knowledge & Profile"
            >🧠</button>
            {activeCharacter && (
              <button
                className="nav-create-btn"
                onClick={() => navigate(`/edit/${activeCharacter.id}`)}
                title={`Edit ${activeCharacter.name_en}`}
              >
                ✏️
              </button>
            )}
            <button
              className={`agent-toggle ${useAgent ? "active" : ""}`}
              onClick={() => setUseAgent(!useAgent)}
              title={useAgent ? "Agent mode ON" : "Agent mode OFF"}
            >
              🛠 {useAgent ? "ON" : "OFF"}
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
          <div className="avatar-panel" style={{ width: avatarWidth, position: "relative" }}>
            <AudioPlayer audioChunk={audioChunk} audioSequence={audioSequence} onAmplitude={setAmplitude} onChunkStart={onChunkStart} onPlaybackStart={handlePlaybackStart} onQueueEmpty={handleQueueEmpty} />
            <VRMCanvas
              modelUrl={modelUrl}
              amplitude={amplitude}
              rotationY={activeCharacter?.rotation_y}
              animation={currentAnimation || testAnimation}
              onPaletteDetected={sendVRMPalette}
              activeSentence={activeSentence}
              winkFireKey={winkFireKey}
              ttsDoneKey={ttsDoneKey}
            />
            <AvatarSubtitleBar
              currentText={currentSubtitle}
              settings={subtitleSettings.settings}
              onToggleVisibility={() => subtitleSettings.updateSettings({ enabled: !subtitleSettings.settings.enabled })}
            />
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

          {/* Right: Chat box or Settings overlay */}
          <div className="chat-panel">
            {activePanel ? (
              <SettingsOverlay activePanel={activePanel} onClose={closePanel}>
                {activePanel === "animations" && (
                  <AnimationPanelContent currentAnimation={currentAnimation} />
                )}
                {activePanel === "models" && (
                  <ModelSelectorContent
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
                )}
                {activePanel === "voice-display" && (
                  <VoiceDisplayPanel
                    subtitleSettings={subtitleSettings.settings}
                    onSubtitleChange={subtitleSettings.updateSettings}
                    onClose={closePanel}
                  />
                )}
                {activePanel === "knowledge" && (
                  <KnowledgePanel conversationId={activeConversationId ?? null} />
                )}
              </SettingsOverlay>
            ) : (
              <>
                <ChatBox chatHistory={chatHistory} isStreaming={isStreaming} />
                <TextInput
                  onSend={handleSend}
                  disabled={!isConnected}
                  externalValue={transcript}
                  isListening={isListening}
                  voiceLang={voiceLang}
                  onVoiceLangChange={setVoiceLang}
                  onMicToggle={handleMicToggle}
                  isMicAvailable={speechAvailable}
                />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
