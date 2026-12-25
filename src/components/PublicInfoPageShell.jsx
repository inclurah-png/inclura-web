import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSelector from "./LanguageSelector";
import { SUPPORTED_LANGUAGES } from "../config/languages";


export default function PublicInfoPageShell({ children }) {
  const { i18n, t } = useTranslation();
  const language = (i18n.resolvedLanguage || i18n.language || "en").split("-")[0];
  const direction = SUPPORTED_LANGUAGES.find((item) => item.code === language)?.direction || "ltr";

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = direction;
  }, [language, direction]);

  return (
    <main
      id="public-info-content"
      lang={language}
      dir={direction}
      tabIndex={-1}
      style={{
        minHeight: "100vh",
        boxSizing: "border-box",
        background: "#020617",
        color: "#f8fafc",
        padding: "clamp(16px, 4vw, 32px) clamp(12px, 3vw, 24px)",
        fontFamily: "Arial, sans-serif",
        fontSize: "16px",
        lineHeight: 1.75,
      }}
    >
      <a
        href="#public-info-article"
        style={{
          position: "absolute",
          insetInlineStart: "-10000px",
          top: "8px",
          zIndex: 10,
          padding: "12px 16px",
          background: "#fff",
          color: "#020617",
          borderRadius: "8px",
        }}
        onFocus={(event) => { event.currentTarget.style.insetInlineStart = "8px"; }}
        onBlur={(event) => { event.currentTarget.style.insetInlineStart = "-10000px"; }}
      >
        {t("public.skipToContent")}
      </a>
      <div style={{ maxWidth: "900px", margin: "0 auto" }}>
        <header
          aria-label={t("public.pageControls")}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "20px",
          }}
        >
          <Link to="/" style={{ color: "#5eead4", minHeight: "44px", display: "inline-flex", alignItems: "center" }}>
            {t("public.incluraHome")}
          </Link>
          <LanguageSelector />
        </header>
        <aside
          role="note"
          aria-live="polite"
          style={{
            marginBottom: "16px",
            padding: "12px 16px",
            border: "1px solid #64748b",
            borderRadius: "10px",
            background: "#172554",
            color: "#f8fafc",
          }}
        >
          {t("public.translationNotice")}
        </aside>
        <article
          id="public-info-article"
          style={{
            background: "#0f172a",
            border: "1px solid #475569",
            borderRadius: "18px",
            padding: "clamp(18px, 4vw, 36px)",
            color: "#e2e8f0",
            overflowWrap: "anywhere",
          }}
        >
          {children}
        </article>
      </div>
      <style>{`
        #public-info-content :focus-visible {
          outline: 3px solid #facc15;
          outline-offset: 3px;
          border-radius: 4px;
        }
        #public-info-content a { text-underline-offset: 3px; }
        #public-info-content h1 { font-size: clamp(1.75rem, 5vw, 2.4rem); line-height: 1.2; }
        #public-info-content h2 { font-size: clamp(1.2rem, 3.5vw, 1.5rem); line-height: 1.35; }
        @media (prefers-reduced-motion: reduce) {
          #public-info-content *, #public-info-content *::before, #public-info-content *::after {
            scroll-behavior: auto !important;
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
          }
        }
      `}</style>
    </main>
  );
}
