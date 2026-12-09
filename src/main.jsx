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

// Keep the saved language as the first choice, but never leave the entire
// application blank if browser storage or language detection fails.
async function startInclura() {
  try {
    await i18nReady;
  } catch (error) {
    console.error("Inclura language initialisation failed; attempting recovery:", error);

    try {
      const savedLanguage = window.localStorage.getItem("inclura-language");
      const supportedLanguages = ["en", "fr", "yo", "ig", "ha", "sw", "pt", "es", "ar", "zh"];
      const recoveryLanguage = supportedLanguages.includes(savedLanguage) ? savedLanguage : "en";
      await i18n.changeLanguage(recoveryLanguage);
    } catch (recoveryError) {
      // The React application can still render its own error/recovery UI.
      // Do not strand users on the static HTML loading screen.
      console.error("Inclura language recovery failed; mounting the application:", recoveryError);
    }
  }

  mountInclura();
}

startInclura().catch((error) => {
  console.error("Inclura startup failed unexpectedly; mounting the application:", error);
  mountInclura();
});
