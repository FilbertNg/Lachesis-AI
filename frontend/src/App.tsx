/**
 * App — Root component with routing.
 *
 * Two routes:
 *   /       → ChatPage (main chat interface)
 *   /create → CharacterCreatePage (character creation form)
 */
import { Routes, Route } from "react-router-dom";
import { ChatPage } from "./pages/ChatPage";
import { CharacterCreatePage } from "./pages/CharacterCreatePage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<ChatPage />} />
      <Route path="/create" element={<CharacterCreatePage />} />
    </Routes>
  );
}
