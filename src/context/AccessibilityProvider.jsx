import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
} from "react";

import { useAuth } from "./AuthContext";

import {
  initializeUserAccessibility,
} from "../ifse/accessibility/AccessibilityAuthenticationIntegration";

import {
  getAccessibilityRuntime,
  subscribeAccessibility,
  shutdownAccessibilityRuntime,
} from "../ifse/accessibility/AccessibilityRuntimeEngine";

import { MotionConfig } from "framer-motion";
import i18n from "../i18n";
import { getLanguageDirection, SUPPORTED_LANGUAGES } from "../config/languages";

function normalizePreferredLanguage(value) {
  const requested = String(value || "en").trim().toLowerCase();
  const match = SUPPORTED_LANGUAGES.find((language) =>
    [language.code, language.name, language.nativeName].some(
      (candidate) => candidate.toLowerCase() === requested
    )
  );
  return match?.code || "en";
}

const AccessibilityContext = createContext();

const LANGUAGE_MAP = {
  en: "en-US",
  yo: "yo-NG",
  ig: "ig-NG",
  ha: "ha-NG",
  pcm: "en-NG",
  fr: "fr-FR",
  es: "es-ES",
  pt: "pt-PT",
  sw: "sw-KE",
  ar: "ar-SA",
  zh: "zh-CN",
  "zh-TW": "zh-TW",
  ja: "ja-JP",
  de: "de-DE",
  hi: "hi-IN",
  ru: "ru-RU",
  it: "it-IT",
  nl: "nl-NL",
  ko: "ko-KR",
  vi: "vi-VN",
  th: "th-TH",
  id: "id-ID",
  ms: "ms-MY",
  bn: "bn-BD",
  tr: "tr-TR",
};

function normalizeAccessibilityNeeds(accessibilityNeeds) {
  if (Array.isArray(accessibilityNeeds)) {
    return accessibilityNeeds
      .filter((need) => need !== null && need !== undefined)
      .map((need) => String(need).trim())
      .filter(Boolean);
  }

  if (typeof accessibilityNeeds === "string") {
    return accessibilityNeeds
      .split(",")
      .map((need) => need.trim())
      .filter(Boolean);
  }

  return [];
}

function normalizeNeed(need) {
  return String(need)
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ");
}

function valuesMatch(left, right) {
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => item === right[index])
    );
  }

  return Object.is(left, right);
}

export function AccessibilityProvider({ children }) {
  const { user, userProfile, profileLoading } = useAuth();

  const [language, setLanguageState] = useState(() => {
    // Resolve the saved language before first render so login and dashboard
    // do not briefly initialize in different languages.
    try {
      if (typeof window !== "undefined") {
        return normalizePreferredLanguage(window.localStorage.getItem("inclura-language") || "en");
      }
    } catch (error) {
      console.warn("Unable to read the saved Inclura language:", error);
    }
    return "en";
  });
  const [fontScale, setFontScaleState] = useState(1);
  const [highContrast, setHighContrastState] = useState(false);
  const [reducedMotion, setReducedMotionState] = useState(false);
  const [voiceEnabled, setVoiceEnabledState] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const [ifseAccessibilityRuntime, setIfseAccessibilityRuntime] =
    useState(() => getAccessibilityRuntime());

  const [saveStatus, setSaveStatus] = useState("idle");
  const [saveMessage, setSaveMessage] = useState("");
  const [localOverrides, setLocalOverrides] = useState({});

  const saveSequenceRef = useRef(0);
  const localOverridesRef = useRef({});
  const currentUidRef = useRef(user?.uid || null);

  /*
   * Reset pending local preferences when the signed-in account changes.
   */
  useEffect(() => {
    const nextUid = user?.uid || null;

    if (currentUidRef.current !== nextUid) {
      currentUidRef.current = nextUid;

      // Do not discard a language selection while Firebase is switching
      // account state. The previous implementation cleared localOverrides
      // here, so the account profile could briefly restore its older English
      // value and overwrite the language the user had just selected on the
      // dashboard. Keep only the pending language override; other
      // accessibility changes are account-specific and must be reset.
      const pendingLanguageOverrides = {};
      if (Object.prototype.hasOwnProperty.call(localOverridesRef.current, "language")) {
        pendingLanguageOverrides.language = localOverridesRef.current.language;
      }
      if (Object.prototype.hasOwnProperty.call(localOverridesRef.current, "preferredLanguage")) {
        pendingLanguageOverrides.preferredLanguage =
          localOverridesRef.current.preferredLanguage;
      }

      localOverridesRef.current = pendingLanguageOverrides;
      setLocalOverrides(pendingLanguageOverrides);

      // Keep the browser's selected language available on public pages
      // while the next account's own saved preference is being restored.
      let browserLanguage = "en";
      try {
        if (typeof window !== "undefined") {
          browserLanguage =
            window.localStorage.getItem("inclura-language") || "en";
        }
      } catch {
        browserLanguage = "en";
      }
      const normalizedBrowserLanguage =
        normalizePreferredLanguage(
          pendingLanguageOverrides.language ??
            pendingLanguageOverrides.preferredLanguage ??
            browserLanguage
        );
      setLanguageState(normalizedBrowserLanguage);
      void i18n.changeLanguage(normalizedBrowserLanguage).catch((error) => {
        console.error(
          "Unable to restore browser language during account change:",
          error
        );
      });
      saveSequenceRef.current += 1;
      setSaveStatus("idle");
      setSaveMessage("");
    }
  }, [user?.uid]);

  /*
   * ACCESSIBILITY NEEDS
   *
   * Local selections take priority while Firestore is updating.
   */
  const accessibilityNeeds = useMemo(() => {
    const needs = Object.prototype.hasOwnProperty.call(
      localOverrides,
      "accessibilityNeeds"
    )
      ? localOverrides.accessibilityNeeds
      : userProfile?.accessibilityNeeds;

    return normalizeAccessibilityNeeds(needs);
  }, [localOverrides, userProfile?.accessibilityNeeds]);

  const normalizedNeeds = useMemo(
    () => accessibilityNeeds.map(normalizeNeed),
    [accessibilityNeeds]
  );

  const hasNeed = useCallback(
    (...keywords) =>
      normalizedNeeds.some((need) =>
        keywords.some((keyword) =>
          need.includes(normalizeNeed(keyword))
        )
      ),
    [normalizedNeeds]
  );

  /*
   * APPLICATION ACCESSIBILITY PROFILE
   */
  const accessibilityProfile = useMemo(
    () => ({
      blind: hasNeed("blind", "blindness"),

      lowVision: hasNeed(
        "low vision",
        "visual impairment",
        "low-vision"
      ),

      deaf: hasNeed("deaf", "deafness"),

      hardOfHearing: hasNeed(
        "hard of hearing",
        "hearing impairment",
        "hearing impaired"
      ),

      wheelchair: hasNeed("wheelchair"),

      motorImpaired: hasNeed(
        "mobility impairment",
        "mobility impaired",
        "motor impairment",
        "motor impaired",
        "physical disability",
        "wheelchair"
      ),

      speechImpairment: hasNeed(
        "speech impairment",
        "speech impaired",
        "speech disability",
        "non-verbal",
        "nonverbal",
        "unable to speak",
        "communication impairment"
      ),

      dyslexia: hasNeed("dyslexia", "dyslexic"),
      adhd: hasNeed("adhd", "attention deficit"),

      autism: hasNeed(
        "autism",
        "autistic",
        "neurodivergent",
        "neurodivers"
      ),

      colorBlind: hasNeed("color blind", "colour blind", "color blindness", "colour blindness"),
      simplifiedReading: hasNeed("simplified reading", "easy read", "plain language"),
      screenReader: hasNeed("screen reader", "screenreader"),
      braille: hasNeed("braille"),
      voiceNavigation: hasNeed("voice navigation", "voice control", "voice access"),
      keyboardNavigation: hasNeed("keyboard navigation", "keyboard only"),
      captions: hasNeed("caption", "subtitles"),
      signLanguage: hasNeed("sign language", "asl", "nsl"),
    }),
    [hasNeed]
  );

  /*
   * FIRESTORE PERSISTENCE
   *
   * Merge settings into the existing user document. If it does not
   * exist, this can create it, subject to the Firestore security rules.
   *
   * Keep local overrides until the profile snapshot confirms the values.
   */
  const saveAccessibilitySettings = useCallback(
    async (settings) => {
      const uid = user?.uid;
      const sequence = ++saveSequenceRef.current;

      const nextOverrides = {
        ...localOverridesRef.current,
        ...settings,
      };

      localOverridesRef.current = nextOverrides;
      setLocalOverrides(nextOverrides);

      // Keep guest preferences on this device too. This means the
      // accessibility controls remain active after sign-out and on the
      // public login/signup pages, without writing guest data to Firestore.
      try {
        if (typeof window !== "undefined") {
          const current = JSON.parse(
            window.localStorage.getItem("inclura-accessibility-preferences") || "{}"
          );
          window.localStorage.setItem(
            "inclura-accessibility-preferences",
            JSON.stringify({ ...current, ...settings })
          );
        }
      } catch (storageError) {
        console.warn("Unable to persist local accessibility preferences:", storageError);
      }

      if (!uid) {
        setSaveStatus("saved");
        setSaveMessage(i18n.t("accessibilitySettingsSavedDevice"));
        return true;
      }

      setSaveStatus("saving");
      setSaveMessage(i18n.t("accessibilitySettingsSaving"));

      try {
        const [firestore, firebaseData] = await Promise.all([
          import("firebase/firestore"),
          import("../firebaseData"),
        ]);
        await firestore.setDoc(
          firestore.doc(firebaseData.db, "users", uid),
          settings,
          { merge: true }
        );

        if (saveSequenceRef.current === sequence) {
          setSaveStatus("saved");
          setSaveMessage(i18n.t("accessibilitySettingsSavedAccount"));
        }

        return true;
      
      } catch (error) {
        const errorCode =
          typeof error?.code === "string"
            ? error.code
            : "unknown";

        const errorMessage =
          typeof error?.message === "string"
            ? error.message
            : String(error || "Unknown error");

        console.error(
          "Unable to save accessibility settings:",
          {
            code: errorCode,
            message: errorMessage,
          }
        );

        if (saveSequenceRef.current === sequence) {
          setSaveStatus("error");
          setSaveMessage(i18n.t("accessibilitySettingsSaveFailed"));
        }

        return false;
      }

    },
    [user?.uid]
  );

  /*
   * CLEAR ONLY OVERRIDES THAT MATCH THE PROFILE SNAPSHOT.
   *
   * A stale snapshot cannot remove a newer local selection.
   */
  useEffect(() => {
    if (!user?.uid || !userProfile) {
      return;
    }

    const currentOverrides = localOverridesRef.current;
    const remainingOverrides = { ...currentOverrides };
    let changed = false;

    Object.entries(currentOverrides).forEach(([key, value]) => {
      if (
        Object.prototype.hasOwnProperty.call(userProfile, key) &&
        valuesMatch(userProfile[key], value)
      ) {
        delete remainingOverrides[key];
        changed = true;
      }
    });

    if (changed) {
      localOverridesRef.current = remainingOverrides;
      setLocalOverrides(remainingOverrides);
    }
  }, [user?.uid, userProfile, localOverrides]);

  /*
   * ACCESSIBILITY SETTERS
   */
  const setLanguage = useCallback(
    (value) => {
      const normalizedLanguage = normalizePreferredLanguage(value);

      setLanguageState(normalizedLanguage);

      // Keep the last explicitly selected language available to public pages
      // (login, signup and password recovery). The signed-in account's own
      // Firestore preference remains authoritative whenever that account loads.
      try {
        if (typeof window !== "undefined") {
          window.localStorage.setItem("inclura-language", normalizedLanguage);
        }
      } catch (error) {
        console.warn("Unable to persist the selected language locally:", error);
      }

      void i18n.changeLanguage(normalizedLanguage).catch((error) => {
        console.error(
          "Unable to change application language:",
          error
        );
      });

      void saveAccessibilitySettings({
        language: normalizedLanguage,
        preferredLanguage: normalizedLanguage,
      });
    },
    [saveAccessibilitySettings, user?.uid]
  );

  const setFontScale = useCallback(
    (value) => {
      const numericValue = Number(value);

      if (!Number.isFinite(numericValue)) {
        return;
      }

      const normalizedValue = Math.min(
        1.6,
        Math.max(0.8, numericValue)
      );

      setFontScaleState(normalizedValue);

      void saveAccessibilitySettings({
        fontScale: normalizedValue,
      });
    },
    [saveAccessibilitySettings]
  );

  const setHighContrast = useCallback(
    (value) => {
      const normalizedValue = Boolean(value);

      setHighContrastState(normalizedValue);

      void saveAccessibilitySettings({
        highContrast: normalizedValue,
      });
    },
    [saveAccessibilitySettings]
  );

  const setReducedMotion = useCallback(
    (value) => {
      const normalizedValue = Boolean(value);

      setReducedMotionState(normalizedValue);

      void saveAccessibilitySettings({
        reducedMotion: normalizedValue,
      });
    },
    [saveAccessibilitySettings]
  );

  const setVoiceEnabled = useCallback(
    (value) => {
      const normalizedValue = Boolean(value);

      setVoiceEnabledState(normalizedValue);

      void saveAccessibilitySettings({
        voiceEnabled: normalizedValue,
      });
    },
    [saveAccessibilitySettings]
  );

  /*
   * ACCESSIBILITY PROFILE NEEDS
   */
  const setAccessibilityProfile = useCallback(
    async (profileUpdate = {}) => {
      if (
        !profileUpdate ||
        typeof profileUpdate !== "object" ||
        Array.isArray(profileUpdate)
      ) {
        return false;
      }

      const nextNeeds = [...accessibilityNeeds];

      const mappings = [
        { key: "blind", values: ["Blind"] },
        { key: "lowVision", values: ["Low Vision"] },
        { key: "deaf", values: ["Deaf"] },
        { key: "hardOfHearing", values: ["Hard of Hearing"] },
        { key: "wheelchair", values: ["Wheelchair"] },
        {
          key: "motorImpaired",
          values: ["Mobility Impairment"],
        },
        {
          key: "speechImpairment",
          values: ["Speech Impairment"],
        },
        { key: "dyslexia", values: ["Dyslexia"] },
        { key: "adhd", values: ["ADHD"] },
        { key: "autism", values: ["Autism"] },
        { key: "simplifiedReading", values: ["Simplified Reading"] },
        { key: "colorBlind", values: ["Color Blind Support"] },
        { key: "screenReader", values: ["Screen Reader"] },
        { key: "braille", values: ["Braille"] },
        { key: "voiceNavigation", values: ["Voice Navigation"] },
        { key: "keyboardNavigation", values: ["Keyboard Navigation"] },
        { key: "captions", values: ["Captions"] },
        { key: "signLanguage", values: ["Sign Language"] },
      ];

      mappings.forEach(({ key, values }) => {
        if (typeof profileUpdate[key] !== "boolean") {
          return;
        }

        values.forEach((needValue) => {
          const existingIndex = nextNeeds.findIndex(
            (need) =>
              normalizeNeed(need) === normalizeNeed(needValue)
          );

          if (profileUpdate[key]) {
            if (existingIndex < 0) {
              nextNeeds.push(needValue);
            }
          } else if (existingIndex >= 0) {
            nextNeeds.splice(existingIndex, 1);
          }
        });
      });

      return saveAccessibilitySettings({
        accessibilityNeeds: nextNeeds,
      });
    },
    [accessibilityNeeds, saveAccessibilitySettings]
  );

  /*
   * IFSE RUNTIME SUBSCRIPTION
   */
  useEffect(() => {
    const unsubscribe = subscribeAccessibility((runtimeState) => {
      setIfseAccessibilityRuntime(runtimeState);
    });

    setIfseAccessibilityRuntime(getAccessibilityRuntime());

    return unsubscribe;
  }, []);

  /*
   * RESTORE SAVED SETTINGS
   */
  useEffect(() => {
    if (!user?.uid) {
      let storedGuestLanguage = "en";

        try {
          if (typeof window !== "undefined") {
            storedGuestLanguage =
              window.localStorage.getItem("inclura-language") || "en";
          }
        } catch {
          storedGuestLanguage = "en";
        }

        const guestLanguage = normalizePreferredLanguage(storedGuestLanguage);

        setLanguageState(guestLanguage);
        if (i18n.language !== guestLanguage) {
          void i18n.changeLanguage(guestLanguage).catch((error) => {
            console.error("Unable to restore guest language:", error);
          });
        }

        let guestPreferences = {};
        try {
          if (typeof window !== "undefined") {
            guestPreferences = JSON.parse(
              window.localStorage.getItem("inclura-accessibility-preferences") || "{}"
            );
          }
        } catch (storageError) {
          console.warn("Unable to restore local accessibility preferences:", storageError);
        }

        const guestFontScale = Number(guestPreferences.fontScale);
        setFontScaleState(
          Number.isFinite(guestFontScale)
            ? Math.min(1.6, Math.max(0.8, guestFontScale))
            : 1
        );
        setHighContrastState(Boolean(guestPreferences.highContrast));
        setReducedMotionState(Boolean(guestPreferences.reducedMotion));
        setVoiceEnabledState(Boolean(guestPreferences.voiceEnabled));

        if (
          Array.isArray(guestPreferences.accessibilityNeeds) &&
          JSON.stringify(localOverridesRef.current.accessibilityNeeds || []) !==
            JSON.stringify(guestPreferences.accessibilityNeeds)
        ) {
          const guestOverrides = {
            ...localOverridesRef.current,
            accessibilityNeeds: guestPreferences.accessibilityNeeds,
          };
          localOverridesRef.current = guestOverrides;
          setLocalOverrides(guestOverrides);
        }
      shutdownAccessibilityRuntime();
      return;
    }

    // Wait for this account's Firestore profile before applying a fallback.
    // This prevents a temporary English placeholder from overwriting the
    // browser language before the account's saved language is received.
    if (profileLoading || !userProfile || userProfile.uid !== user.uid) {
      return;
    }

    const overrides = localOverridesRef.current;

    /*
     * A signed-in account's saved language is authoritative after login.
     * The local override takes priority while a newly selected value is
     * being saved, so an older profile snapshot cannot revert that choice.
     * Accounts without a saved choice start in English; guest browser storage
     * is never used as another account's fallback.
     */
    const savedLanguage =
      overrides.language ??
      overrides.preferredLanguage ??
      (typeof userProfile.language === "string" &&
      userProfile.language.trim()
        ? userProfile.language
        : typeof userProfile.preferredLanguage === "string" &&
          userProfile.preferredLanguage.trim()
        ? userProfile.preferredLanguage
        : "en");

    const normalizedSavedLanguage = normalizePreferredLanguage(savedLanguage);

    // Synchronize the public-page language with the authenticated account's
    // saved preference so login and the signed-in experience stay consistent.
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem("inclura-language", normalizedSavedLanguage);
      }
    } catch (error) {
      console.warn("Unable to synchronize the account language locally:", error);
    }

    setLanguageState(normalizedSavedLanguage);

    if (i18n.language !== normalizedSavedLanguage) {
      void i18n.changeLanguage(normalizedSavedLanguage).catch((error) => {
        console.error(
          "Unable to restore application language:",
          error
        );
      });
    }

    const savedNeeds = normalizeAccessibilityNeeds(
      overrides.accessibilityNeeds ?? userProfile.accessibilityNeeds
    ).map(normalizeNeed);

    const needsLargeText = savedNeeds.some((need) =>
      need.includes("large text") || need.includes("large print")
    );
    const needsHighContrast = savedNeeds.some((need) =>
      need.includes("high contrast")
    );

    const savedFontScale =
      overrides.fontScale ??
      userProfile.fontScale ??
      (needsLargeText ? 1.2 : 1);

    if (
      typeof savedFontScale === "number" &&
      Number.isFinite(savedFontScale) &&
      savedFontScale > 0
    ) {
      setFontScaleState(
        Math.min(1.6, Math.max(0.8, savedFontScale))
      );
    } else {
      setFontScaleState(needsLargeText ? 1.2 : 1);
    }

    const savedHighContrast =
      overrides.highContrast ??
      userProfile.highContrast ??
      needsHighContrast;

    setHighContrastState(
      typeof savedHighContrast === "boolean"
        ? savedHighContrast
        : needsHighContrast
    );

    const savedReducedMotion =
      overrides.reducedMotion ?? userProfile.reducedMotion;

    setReducedMotionState(
      typeof savedReducedMotion === "boolean"
        ? savedReducedMotion
        : false
    );

    const savedVoiceEnabled =
      overrides.voiceEnabled ?? userProfile.voiceEnabled;

    setVoiceEnabledState(
      typeof savedVoiceEnabled === "boolean"
        ? savedVoiceEnabled
        : false
    );

    // Refresh the device cache from this account so the same controls remain
    // available on the public pages after sign-out on this device.
    try {
      if (typeof window !== "undefined") {
        window.localStorage.setItem(
          "inclura-accessibility-preferences",
          JSON.stringify({
            fontScale: typeof savedFontScale === "number" ? savedFontScale : 1,
            highContrast: Boolean(savedHighContrast),
            reducedMotion: typeof savedReducedMotion === "boolean" ? savedReducedMotion : false,
            voiceEnabled: typeof savedVoiceEnabled === "boolean" ? savedVoiceEnabled : false,
            accessibilityNeeds: normalizeAccessibilityNeeds(
              overrides.accessibilityNeeds ?? userProfile.accessibilityNeeds
            ),
          })
        );
      }
    } catch (storageError) {
      console.warn("Unable to cache account accessibility preferences:", storageError);
    }
  }, [userProfile, user?.uid, profileLoading, localOverrides]);

  /*
   * APPLY CORE ACCESSIBILITY PREFERENCES ACROSS THE WHOLE APP.
   * The provider is mounted above every route, so these settings
   * also cover dashboard pages, Reels, Mentor Hub and Messages.
   */
  useEffect(() => {
    if (typeof document === "undefined") {
      return undefined;
    }

    const root = document.documentElement;
    const previousLanguage = root.getAttribute("lang");
    const previousDirection = root.getAttribute("dir");

    root.lang = language || "en";
    root.dir = getLanguageDirection(language);
    root.style.fontSize = `${Math.round(fontScale * 100)}%`;
    root.dataset.incluraHighContrast = String(highContrast);
    root.dataset.incluraReducedMotion = String(reducedMotion);
    root.dataset.incluraColorBlind = String(accessibilityProfile.colorBlind);
    root.dataset.incluraDyslexiaFriendly = String(accessibilityProfile.dyslexia);
    root.dataset.incluraCognitiveFriendly = String(accessibilityProfile.adhd || accessibilityProfile.autism);
    root.dataset.incluraSimplifiedReading = String(accessibilityProfile.simplifiedReading);
    root.dataset.incluraMotorAccess = String(
      accessibilityProfile.motorImpaired || accessibilityProfile.wheelchair
    );

    return () => {
      if (previousLanguage === null) {
        root.removeAttribute("lang");
      } else {
        root.setAttribute("lang", previousLanguage);
      }

      if (previousDirection === null) {
        root.removeAttribute("dir");
      } else {
        root.setAttribute("dir", previousDirection);
      }

      root.style.fontSize = "";
      delete root.dataset.incluraHighContrast;
      delete root.dataset.incluraReducedMotion;
      delete root.dataset.incluraColorBlind;
      delete root.dataset.incluraDyslexiaFriendly;
      delete root.dataset.incluraCognitiveFriendly;
      delete root.dataset.incluraSimplifiedReading;
      delete root.dataset.incluraMotorAccess;
    };
  }, [language, fontScale, highContrast, reducedMotion, accessibilityProfile]);

  /*
   * SEND ACCESSIBILITY STATE TO IFSE
   */
  useEffect(() => {
    if (!userProfile) {
      return;
    }

    const runtimeRequest = {
      ...userProfile,
      language,
      fontScale,
      highContrast,
      reducedMotion,
      voiceEnabled,
      accessibilityNeeds,
    };

    void initializeUserAccessibility(runtimeRequest);
  }, [
    userProfile,
    language,
    fontScale,
    highContrast,
    reducedMotion,
    voiceEnabled,
    accessibilityNeeds,
  ]);

  /*
   * BROWSER SPEECH SUPPORT
   */
  const speechSupported =
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    "SpeechSynthesisUtterance" in window;

  useEffect(() => {
    return () => {
      if (
        typeof window !== "undefined" &&
        "speechSynthesis" in window
      ) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (
      !speechSupported ||
      typeof window === "undefined"
    ) {
      return undefined;
    }

    const handleSpeechStart = () => setSpeaking(true);
    const handleSpeechEnd = () => setSpeaking(false);
    const handleSpeechError = () => setSpeaking(false);

    window.speechSynthesis.addEventListener(
      "start",
      handleSpeechStart
    );
    window.speechSynthesis.addEventListener(
      "end",
      handleSpeechEnd
    );
    window.speechSynthesis.addEventListener(
      "error",
      handleSpeechError
    );

    return () => {
      window.speechSynthesis.removeEventListener(
        "start",
        handleSpeechStart
      );
      window.speechSynthesis.removeEventListener(
        "end",
        handleSpeechEnd
      );
      window.speechSynthesis.removeEventListener(
        "error",
        handleSpeechError
      );
    };
  }, [speechSupported]);

  /*
   * SPEECH SERVICE
   */
  function speakText(text, options = {}) {
    if (
      !text ||
      !speechSupported ||
      typeof window === "undefined"
    ) {
      return false;
    }

    const cleanText = String(text).trim();

    if (!cleanText) {
      return false;
    }

    const requestedLanguage = options.language || language;
    const speechLanguage =
      LANGUAGE_MAP[requestedLanguage] || "en-US";

    try {
      window.speechSynthesis.cancel();

      const utterance = new SpeechSynthesisUtterance(cleanText);

      utterance.lang = speechLanguage;
      utterance.rate =
        typeof options.rate === "number" ? options.rate : 1;
      utterance.pitch =
        typeof options.pitch === "number" ? options.pitch : 1;
      utterance.volume =
        typeof options.volume === "number" ? options.volume : 1;

      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);

      window.speechSynthesis.speak(utterance);

      return true;
    } catch (error) {
      console.error(
        "Inclura Accessibility Speech Error:",
        error
      );

      setSpeaking(false);
      return false;
    }
  }

  function stopSpeaking() {
    if (
      typeof window !== "undefined" &&
      "speechSynthesis" in window
    ) {
      window.speechSynthesis.cancel();
    }

    setSpeaking(false);
  }

  // Optional spoken focus guidance. It speaks control names only, never
  // typed values, passwords, or page content, and runs only after opt-in.
  function handleVoiceGuidanceFocus(event) {
    if (!voiceEnabled || !speechSupported) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!target.matches("button, a[href], input, select, textarea, [role='button']")) return;
    if (target instanceof HTMLInputElement && target.type === "password") return;

    const labelledBy = target.getAttribute("aria-labelledby");
    const labelledByText = labelledBy
      ? labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ")
      : "";
    const formLabels = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement
      ? Array.from(target.labels || []).map((label) => label.textContent || "").join(" ")
      : "";
    const label = (
      target.getAttribute("aria-label") ||
      labelledByText ||
      formLabels ||
      target.getAttribute("title") ||
      (target.matches("button, a[href], [role='button']") ? target.textContent : "")
    ).replace(/\\s+/g, " ").trim();

    if (label) speakText(label, { language });
  }

  /*
   * EFFECTIVE VOICE ACCESSIBILITY
   */
  const effectiveVoiceEnabled = voiceEnabled;

  useEffect(() => {
    if (!voiceEnabled || !speechSupported || typeof document === "undefined") {
      return undefined;
    }
    document.addEventListener("focusin", handleVoiceGuidanceFocus);
    return () => document.removeEventListener("focusin", handleVoiceGuidanceFocus);
  }, [voiceEnabled, speechSupported, language]);

  /*
   * CONTEXT VALUE
   */
  const value = {
    language,
    setLanguage,

    fontScale,
    setFontScale,

    highContrast,
    setHighContrast,

    reducedMotion,
    setReducedMotion,

    voiceEnabled,
    setVoiceEnabled,

    effectiveVoiceEnabled,

    speaking,
    speechSupported,
    speakText,
    stopSpeaking,

    accessibilityNeeds,
    accessibilityProfile,
    setAccessibilityProfile,

    ifseAccessibilityRuntime,

    saveStatus,
    saveMessage,
  };

  return (
    <AccessibilityContext.Provider value={value}>
      <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
        <div
          style={{
            background: highContrast ? "#000000" : undefined,
            color: highContrast ? "#ffffff" : undefined,
            minHeight: "100%",
            transition: reducedMotion ? "none" : "all 0.3s ease",
          }}
        >
          <div>{children}</div>
        </div>
      </MotionConfig>
    </AccessibilityContext.Provider>
  );
}

export function useAccessibility() {
  const context = useContext(AccessibilityContext);

  if (!context) {
    throw new Error(
      "useAccessibility must be used inside AccessibilityProvider."
    );
  }

  return context;
}
