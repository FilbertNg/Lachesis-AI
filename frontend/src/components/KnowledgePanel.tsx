import { useState } from "react";
import { UserInfoForm } from "./UserInfoForm";
import { DocumentsTab } from "./DocumentsTab";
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
        >
          📄 Documents
        </button>
      </div>
      {tab === "profile" && <UserInfoForm conversationId={conversationId} userInfo={userInfo} />}
      {tab === "documents" && <DocumentsTab conversationId={conversationId} />}
    </div>
  );
}
