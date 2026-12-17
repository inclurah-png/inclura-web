import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

const supportedLanguages = ["en", "fr", "yo", "ig", "ha", "sw", "pt", "es", "ar", "zh", "pcm", "am", "zu"];

function getSavedIncluraLanguage() {
  if (typeof window === "undefined") return undefined;
  try {
    const saved = window.localStorage.getItem("inclura-language");
    return supportedLanguages.includes(saved) ? saved : undefined;
  } catch {
    return undefined;
  }
}

// Vite emits one independent chunk per language. i18next requests only the
// selected language plus English fallback, instead of downloading all locales
// before the application can mount.
const localeLoaders = import.meta.glob("./locales/*.js");

const localeBackend = {
  type: "backend",
  init() {},
  read(language, _namespace, callback) {
    if (!supportedLanguages.includes(language)) {
      callback(new Error("Unsupported Inclura language: " + language), false);
      return;
    }

    const loadLocale = localeLoaders[`./locales/${language}.js`];
    if (!loadLocale) {
      callback(new Error("Inclura translation bundle is missing: " + language), false);
      return;
    }

    loadLocale()
      .then((module) => callback(null, module.default.translation))
      .catch((error) => callback(error, false));
  },
};

const savedIncluraLanguage = getSavedIncluraLanguage();

export const i18nReady = i18n
  .use(localeBackend)
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    fallbackLng: "en",
    supportedLngs: supportedLanguages,
    load: "languageOnly",
    ns: ["translation"],
    defaultNS: "translation",
    keySeparator: false,
    lng: savedIncluraLanguage,
    debug: false,
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
    detection: {
      order: ["localStorage", "navigator", "htmlTag", "cookie"],
      lookupLocalStorage: "inclura-language",
      caches: [],
    },
  });

export default i18n;
