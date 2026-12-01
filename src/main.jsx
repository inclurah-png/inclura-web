import React from "react";
import ReactDOM from "react-dom/client";

import { BrowserRouter } from "react-router-dom";
import App from "./App";
import AppErrorBoundary from "./components/AppErrorBoundary";
import "./index.css";
import { i18nReady } from "./i18n";
import { AuthProvider } from "./context/AuthContext";
import { AccessibilityProvider } from "./context/AccessibilityProvider";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Inclura root element was not found in index.html");
}

// Do not render any route until i18next has resolved the saved language.
// This prevents login/signup from briefly rendering in English while the
// dashboard later switches to the user's persisted language.
i18nReady
  .then(() => {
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
  })
  .catch((error) => {
    // Keep the app unmounted rather than displaying a misleading language.
    console.error("Inclura could not initialize its saved language:", error);
  });
