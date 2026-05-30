import { useCallback, useState } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { useAudioCapture } from "./hooks/useAudioCapture";
import { TextInput } from "./components/TextInput";
import { SubtitleOverlay } from "./components/SubtitleOverlay";
import { AudioPlayer } from "./components/AudioPlayer";

export default function App() {
  const {
    sentences,
    isConnected,
    isStreaming,
    sendText,
    send,
    currentEmotion,
    lastTranscription,
    audioChunk,
  } = useWebSocket();

  // Amplitude for lip sync (used by Live2D in Session 5)
  const [amplitude, setAmplitude] = useState(0);

  const handleAudioReady = useCallback(
    (base64Wav: string) => {
      // Clear previous response and send audio to backend
      send({ type: "audio", data: base64Wav });
    },
    [send],
  );

  const { isRecording, startRecording, stopRecording } =
    useAudioCapture(handleAudioReady);

  const handleMicToggle = useCallback(() => {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  }, [isRecording, startRecording, stopRecording]);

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
        </div>
      </header>

      <main className="app-main">
        {/* Audio player (invisible — handles TTS audio playback) */}
        <AudioPlayer audioChunk={audioChunk} onAmplitude={setAmplitude} />

        {/* Live2D avatar area — placeholder for Session 5 */}
        <div className="avatar-area">
          <div className="avatar-placeholder">
            <span role="img" aria-label="avatar" style={{ opacity: 0.5 + amplitude * 0.5 }}>
              👧
            </span>
            <p>Live2D Avatar</p>
            <p className="hint">(Coming in Session 5)</p>
          </div>
        </div>

        {/* Transcription feedback */}
        {lastTranscription && (
          <div className="transcription-bar">
            <span className="transcription-label">You said:</span>
            <span className="transcription-text">{lastTranscription}</span>
          </div>
        )}

        {/* Subtitle overlay */}
        <SubtitleOverlay sentences={sentences} isStreaming={isStreaming} />

        {/* Mic button */}
        <div className="mic-area">
          <button
            className={`mic-button ${isRecording ? "recording" : ""}`}
            onClick={handleMicToggle}
            disabled={!isConnected || isStreaming}
            title={isRecording ? "Stop recording" : "Start voice input"}
          >
            {isRecording ? "⏹" : "🎤"}
          </button>
        </div>

        {/* Text input */}
        <TextInput onSend={sendText} disabled={!isConnected} />
      </main>
    </div>
  );
}
