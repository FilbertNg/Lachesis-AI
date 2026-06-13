import { useState } from "react";
import { UserInfoForm } from "./UserInfoForm";
import { useUserInfo } from "../hooks/useUserInfo";

interface KnowledgePanelProps {
  conversationId: string | null;
}

export function KnowledgePanel({ conversationId }: KnowledgePanelProps) {
  const [tab, setTab] = useState<"profile" | "documents">("profile");
  const userInfo = useUserInfo(conversationId);

  return (
    <div className="knowledge-panel">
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
          disabled
          title="Documents arrive in Phase 2"
        >
          📄 Documents
        </button>
      </div>
      {tab === "profile" && <UserInfoForm conversationId={conversationId} userInfo={userInfo} />}
      {tab === "documents" && <p className="knowledge-placeholder">Documents (Phase 2)</p>}
    </div>
  );
}
