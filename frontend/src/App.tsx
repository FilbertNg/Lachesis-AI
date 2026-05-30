import { useWebSocket } from "./hooks/useWebSocket";
import { TextInput } from "./components/TextInput";
import { SubtitleOverlay } from "./components/SubtitleOverlay";

export default function App() {
  const { sentences, isConnected, isStreaming, sendText, currentEmotion } =
    useWebSocket();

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
        {/* Live2D avatar area — placeholder for Session 5 */}
        <div className="avatar-area">
          <div className="avatar-placeholder">
            <span role="img" aria-label="avatar">
              👧
            </span>
            <p>Live2D Avatar</p>
            <p className="hint">(Coming in Session 5)</p>
          </div>
        </div>

        {/* Subtitle overlay */}
        <SubtitleOverlay sentences={sentences} isStreaming={isStreaming} />

        {/* Mic button — placeholder for Session 3 */}
        <div className="mic-area">
          <button className="mic-button" disabled title="Voice input coming in Session 3">
            🎤
          </button>
        </div>

        {/* Text input */}
        <TextInput onSend={sendText} disabled={!isConnected} />
      </main>
    </div>
  );
}
