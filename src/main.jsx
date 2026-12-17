import React from "react";
import ReactDOM from "react-dom/client";

import { BrowserRouter } from "react-router-dom";
import App from "./App";
import AppErrorBoundary from "./components/AppErrorBoundary";
import "./index.css";
import i18n, { i18nReady } from "./i18n";
import { AuthProvider } from "./context/AuthContext";
import { AccessibilityProvider } from "./context/AccessibilityProvider";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Inclura root element was not found in index.html");
}

function mountInclura() {
  if (rootElement.dataset.reactMounted === "true") return;

  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <BrowserRouter>
          <AuthProvider>
            <AccessibilityProvider>
              <App />
            </AccessibilityProvider>
          </AuthProvider>
        </BrowserRouter>
      </AppErrorBoundary>
    </React.StrictMode>
  );

  rootElement.dataset.reactMounted = "true";
  if (window.__incluraStartupTimer) {
    window.clearTimeout(window.__incluraStartupTimer);
  }
}

// Never make the whole application wait indefinitely for a translation chunk.
// Give the saved language a short head start on normal connections, then mount
// the public routes while locale loading continues in the background. i18next
// updates the mounted UI when the selected bundle becomes available.
async function startInclura() {
  const languageStartup = i18nReady.catch(async (error) => {
    console.error("Inclura language initialisation failed; attempting recovery:", error);

    try {
      const savedLanguage = window.localStorage.getItem("inclura-language");
      const supportedLanguages = ["en", "fr", "yo", "ig", "ha", "sw", "pt", "es", "ar", "zh", "pcm", "am", "zu"];
      const recoveryLanguage = supportedLanguages.includes(savedLanguage) ? savedLanguage : "en";
      await i18n.changeLanguage(recoveryLanguage);
    } catch (recoveryError) {
      console.error("Inclura language recovery failed:", recoveryError);
    }
  });

  // Cap language-related startup blocking at 900 ms on slow mobile networks.
  // Authentication and public routes must remain reachable while locale
  // recovery/download continues; do not change Firebase auth persistence.
  await Promise.race([
    languageStartup,
    new Promise((resolve) => window.setTimeout(resolve, 900)),
  ]);

  mountInclura();
}

startInclura().catch((error) => {
  console.error("Inclura startup failed unexpectedly; mounting the application:", error);
  mountInclura();
});
