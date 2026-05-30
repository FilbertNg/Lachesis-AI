import { useCallback, useState } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { useSpeechRecognition } from "./hooks/useSpeechRecognition";
import { TextInput } from "./components/TextInput";
import { SubtitleOverlay } from "./components/SubtitleOverlay";
import { AudioPlayer } from "./components/AudioPlayer";
import { Live2DCanvas } from "./components/Live2DCanvas";

export default function App() {
  const {
    sentences,
    isConnected,
    isStreaming,
    sendText,
    currentEmotion,
    audioChunk,
  } = useWebSocket();

  // Amplitude for lip sync (used by Live2D)
  const [amplitude, setAmplitude] = useState(0);

  // Agent mode toggle (enables tool calling for Spotify/Google Search)
  const [useAgent, setUseAgent] = useState(false);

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
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  // Clear transcript when user sends the message
  const handleSend = useCallback(
    (text: string) => {
      sendText(text, useAgent);
    },
    [sendText, useAgent],
  );

  return (
    <div className="app">
      <header className="app-header">
        <h1>Lachesis AI</h1>
        <div className="status-bar">
          <span className={`status-dot ${isConnected ? "connected" : "disconnected"}`} />
          <span>{isConnected ? "Connected" : "Disconnected"}</span>
          {isStreaming && <span className="streaming-badge">Streaming...</span>}
          {currentEmotion && currentEmotion !== "neutral" && (
            <span className="emotion-badge">Emotion: {currentEmotion}</span>
          )}
          <button
            className={`agent-toggle ${useAgent ? "active" : ""}`}
            onClick={() => setUseAgent(!useAgent)}
            title={useAgent ? "Agent mode ON — tools enabled" : "Agent mode OFF — chat only"}
          >
            🛠 {useAgent ? "ON" : "OFF"}
          </button>
        </div>
      </header>

      <main className="app-main">
        {/* Audio player (invisible — handles TTS audio playback) */}
        <AudioPlayer audioChunk={audioChunk} onAmplitude={setAmplitude} />

        {/* Live2D avatar area */}
        <div className="avatar-area">
          <Live2DCanvas
            modelUrl="/live2d/hiyori/haru_greeter_t03.model3.json"
            emotion={currentEmotion}
            amplitude={amplitude}
          />
        </div>

        {/* Subtitle overlay */}
        <SubtitleOverlay sentences={sentences} isStreaming={isStreaming} />

        {/* Mic button — toggles speech recognition into text input */}
        <div className="mic-area">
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
        />
      </main>
    </div>
  );
}
