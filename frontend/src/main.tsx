import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./styles/variables.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/chat.css";
import "./styles/avatar.css";
import "./styles/settings.css";
import "./styles/sidebar.css";
import "./styles/character-select.css";
import "./styles/character-form.css";
import "./styles/knowledge.css";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
);
