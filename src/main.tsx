import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "@fontsource-variable/archivo/wght.css";
import "./index.css";


// After a new version goes live, a tab still open on the old one asks for files that no longer exist. Reload it once.
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("bookscaniq-reloaded-at"));
  if (Date.now() - last < 60_000) return;
  event.preventDefault();
  sessionStorage.setItem("bookscaniq-reloaded-at", String(Date.now()));
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(<App />);

