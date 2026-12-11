import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { PrivacyProvider } from "./privacy";
import "./theme/tokens.css";
import "./theme/m3.css";
import "./theme/cristal.css";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Falta el elemento #root en index.html");
// Que la web abra sin servidor (019). Solo en la web compilada: en desarrollo, Vite sirve cada
// fichero al vuelo y un service worker se quedaría con versiones viejas.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

createRoot(root).render(
  <StrictMode>
    <PrivacyProvider>
      <App />
    </PrivacyProvider>
  </StrictMode>,
);
