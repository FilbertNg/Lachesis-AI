import { useState } from "react";
import { UserInfoForm } from "./UserInfoForm";
import { DocumentsTab } from "./DocumentsTab";
import { useUserInfo } from "../hooks/useUserInfo";
import { useResponseStyle, type ResponseStyle } from "../hooks/useResponseStyle";

interface KnowledgePanelProps {
  conversationId: string | null;
}

function ResponseStyleSelect({ conversationId }: { conversationId: string | null }) {
  const { style, setStyle, loading } = useResponseStyle(conversationId);
  if (!conversationId) return null;
  return (
    <div className="response-style-row">
      <label className="response-style-label" htmlFor="response-style-select">
        ✍️ Response style
      </label>
      <select
        id="response-style-select"
        className="response-style-select"
        value={style}
        disabled={loading}
        onChange={(e) => void setStyle(e.target.value as ResponseStyle)}
      >
        <option value="concise">Concise (2–4 sentences)</option>
        <option value="detailed">Detailed (step-by-step teaching)</option>
      </select>
    </div>
  );
}

export function KnowledgePanel({ conversationId }: KnowledgePanelProps) {
  const [tab, setTab] = useState<"profile" | "documents">("profile");
  const userInfo = useUserInfo(conversationId);

  return (
    <div className="knowledge-panel">
      <ResponseStyleSelect conversationId={conversationId} />
      <div className="knowledge-tabs">
        <button
          className={`knowledge-tab ${tab === "profile" ? "active" : ""}`}
          onClick={() => setTab("profile")}
        >
          👤 About You
        </button>
        <button
          className={`knowledge-tab ${tab === "documents" ? "active" : ""}`}
          onClick={() => setTab("documents")}
        >
          📄 Documents
        </button>
      </div>
      {tab === "profile" && <UserInfoForm conversationId={conversationId} userInfo={userInfo} />}
      {tab === "documents" && <DocumentsTab conversationId={conversationId} />}
    </div>
  );
}
