import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSelector from "./LanguageSelector";
import { SUPPORTED_LANGUAGES } from "../config/languages";

const englishNotice = "The legal text on this page is currently in English. A verified translation is not yet available.";
const notices = {
  en: englishNotice,
  fr: "Le texte juridique de cette page est actuellement en anglais. Une traduction vérifiée n’est pas encore disponible.",
  yo: "Ọ̀rọ̀ òfin ojú-ewé yìí wà ní èdè Gẹ̀ẹ́sì lọ́wọ́lọ́wọ́. Ìtumọ̀ tí a ti fìdí rẹ̀ múlẹ̀ kò tíì sí.",
  ig: "Ederede iwu na ibe a dị ugbu a n'asụsụ Bekee. Nsụgharị a kwadoro adịghị ugbu a.",
  ha: "Rubutun doka a shafin nan yana cikin Turanci a yanzu. Har yanzu babu ingantacciyar fassara.",
  sw: "Maandishi ya kisheria kwenye ukurasa huu kwa sasa yako kwa Kiingereza. Tafsiri iliyothibitishwa bado haipatikani.",
  pt: "O texto jurídico desta página está atualmente em inglês. Ainda não há uma tradução verificada disponível.",
  es: "El texto legal de esta página está actualmente en inglés. Todavía no hay una traducción verificada disponible.",
  ar: "النص القانوني في هذه الصفحة متاح حاليًا باللغة الإنجليزية. لم تتوفر ترجمة موثقة بعد.",
  zh: "本页面的法律文本目前为英文。经过核实的译文尚未提供。",
  pcm: "Di legal text for dis page dey for English now. Dem never ready verified translation yet.",
  am: "በዚህ ገጽ ላይ ያለው የሕግ ጽሑፍ አሁን በእንግሊዝኛ ነው። የተረጋገጠ ትርጉም ገና አልቀረበም።",
  zu: "Umbhalo wezomthetho kuleli khasi okwamanje ungowesiNgisi. Ukuhumusha okuqinisekisiwe akukatholakali."
};

export default function PublicInfoPageShell({ children }) {
  const { i18n } = useTranslation();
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
        Skip to page content
      </a>
      <div style={{ maxWidth: "900px", margin: "0 auto" }}>
        <header
          aria-label="Page controls"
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
            Inclura home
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
          {notices[language] || englishNotice}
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
