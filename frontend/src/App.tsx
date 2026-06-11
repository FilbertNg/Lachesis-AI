/**
 * App — Root component with routing.
 *
 * Routes:
 *   /            → CharacterSelectPage (character selection landing)
 *   /chat        → ChatPage (main chat interface)
 *   /create      → CharacterCreatePage (new character)
 *   /edit/:id    → CharacterCreatePage (edit existing character)
 */
import { Routes, Route } from "react-router-dom";
import { CharacterSelectPage } from "./pages/CharacterSelectPage";
import { ChatPage } from "./pages/ChatPage";
import { CharacterCreatePage } from "./pages/CharacterCreatePage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<CharacterSelectPage />} />
      <Route path="/chat" element={<ChatPage />} />
      <Route path="/create" element={<CharacterCreatePage />} />
      <Route path="/edit/:id" element={<CharacterCreatePage />} />
    </Routes>
  );
}
