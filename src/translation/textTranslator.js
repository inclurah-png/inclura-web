import {
  collection,
  addDoc,
  serverTimestamp,
} from "firebase/firestore";

import { db } from "../firebase";

import {
  detectLanguage,
  isSupportedLanguage,
} from "./languageDetector";

import {
  getCachedTranslation,
} from "./translationCache";

/*
 * Keep one in-flight request per source/language pair.
 * Rapid taps or repeated renders must not create several
 * identical translation jobs at the same time.
 */
const inFlightTranslations = new Map();

/*
 * Translation requests are sent through the Inclura server-side provider gateway.
 *
 * Do not make the whole feed strictly sequential. When a user changes the
 * language, every loaded post should begin translating without waiting for
 * all previous posts to finish. A small browser-local concurrency limit keeps
 * the free gateway from being flooded while allowing several posts to
 * translate at the same time.
 */
const MAX_CONCURRENT_TRANSLATIONS = 4;
let activeTranslationRequests = 0;
const waitingTranslationJobs = [];

function runNextTranslationJob() {
  if (
    activeTranslationRequests >= MAX_CONCURRENT_TRANSLATIONS ||
    waitingTranslationJobs.length === 0
  ) {
    return;
  }

  const nextJob = waitingTranslationJobs.shift();
  activeTranslationRequests += 1;

  Promise.resolve()
    .then(nextJob.task)
    .then(nextJob.resolve, nextJob.reject)
    .finally(() => {
      activeTranslationRequests -= 1;
      runNextTranslationJob();
    });

  runNextTranslationJob();
}

function enqueueTranslationJob(task) {
  return new Promise((resolve, reject) => {
    waitingTranslationJobs.push({
      task,
      resolve,
      reject,
    });

    runNextTranslationJob();
  });
}

// The gateway already controls provider fallback. Retrying the browser request
// adds several seconds to every uncached translation and can make a successful
// language switch appear to hang. Let one gateway request complete first.
const RETRY_DELAYS_MS = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function translationKey(sourceId, targetLanguage, sourceText) {
  return [
    sourceId || "no-source-id",
    targetLanguage,
    sourceText,
  ].join("::");
}

async function requestTranslationGateway(sourceText, targetLanguage, sourceLanguage) {
  /*
   * Put this request into a small concurrent queue. This means a language
   * change can translate several loaded posts immediately instead of making
   * every post wait behind one previous post.
   */
  const run = enqueueTranslationJob(async () => {
    let lastError = null;

    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const response = await fetch("https://inclura-web.pages.dev/translate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: sourceText,
          target: targetLanguage,
          source: sourceLanguage,
        }),
      });

      let data = null;

      try {
        data = await response.json();
      } catch {
        throw new Error(
          "Translation service returned an invalid response."
        );
      }

      if (response.ok) {
        if (
          !data?.translatedText ||
          typeof data.translatedText !== "string"
        ) {
          throw new Error(
            "Translation service returned no translated text."
          );
        }

        const translatedText =
          data.translatedText.trim();

        if (!translatedText) {
          throw new Error(
            "Translation service returned empty text."
          );
        }

        return {
          data,
          translatedText,
        };
      }

      const providerDetails =
        typeof data?.details === "string"
          ? data.details.trim().slice(0, 500)
          : "";

      lastError = new Error(
        [
          data?.error || "Translation service request failed.",
          providerDetails ? `Provider details: ${providerDetails}` : "",
        ]
          .filter(Boolean)
          .join(" ")
      );

      /*
       * Retry only transient provider/server failures.
       * Invalid language/text errors should return immediately.
       */
      if (
        response.status < 500 ||
        attempt >= RETRY_DELAYS_MS.length
      ) {
        throw lastError;
      }
    } catch (error) {
      lastError = error;

      if (attempt >= RETRY_DELAYS_MS.length) {
        throw lastError;
      }
    }

    await sleep(
      RETRY_DELAYS_MS[attempt]
    );
  }

    throw lastError || new Error(
      "Translation service request failed."
    );
  });

  return run;
}

/**
 * Normalize language codes so the translation system
 * uses one consistent representation.
 */
function normalizeLanguageCode(code = "") {
  const normalized = String(code)
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");

  const aliases = {
    "yo-ng": "yo",
    "yoruba": "yo",
    "yorùbá": "yo",
    "ig-ng": "ig",
    "ha-ng": "ha",
    "en-us": "en",
    "en-gb": "en",
    "fr-fr": "fr",
    "es-es": "es",
    "pt-br": "pt",
  };

  const aliased = aliases[normalized] || normalized;

  if (aliased === "zh-tw" || aliased === "zh_hant") {
    return "zh-TW";
  }

  if (aliased === "zh" || aliased === "zh-cn") {
    return "zh-CN";
  }

  return aliased;
}

/**
 * Translate text through the Inclura Translation Gateway.
 *
 * The translation flow is intentionally resilient:
 * 1. Validate the target language first.
 * 2. Detect the source language.
 * 3. Attempt to use a valid cached translation.
 * 4. If cache lookup fails, continue to the gateway.
 * 5. Never allow a Firestore cache problem to prevent translation.
 */
export async function translateText({
  sourceId,
  sourceType,
  text,
  targetLanguage,
}) {
  const sourceText =
    typeof text === "string" ? text.trim() : "";

  if (!sourceText) {
    return null;
  }

  const normalizedTargetLanguage =
    normalizeLanguageCode(targetLanguage);

  if (!normalizedTargetLanguage) {
    throw new Error("Target language is required.");
  }

  if (normalizedTargetLanguage === "pcm") {
    throw new Error("Translation to Naija Pidgin is not available yet.");
  }

  if (!isSupportedLanguage(normalizedTargetLanguage)) {
    throw new Error("Unsupported target language.");
  }

  let detected = {
    code: "en",
    language: "English",
    confidence: 0,
  };

  /**
   * Language detection should never prevent the actual
   * translation request from being attempted.
   */
  try {
    detected = await detectLanguage(sourceText);
  } catch (error) {
    console.warn(
      "Inclura Translation Language Detection Warning:",
      error
    );
  }

  const originalLanguage =
    normalizeLanguageCode(detected?.code || "en");

  /**
   * Check the cache, but never let a cache failure
   * prevent the translation gateway from being called.
   */
  if (sourceId) {
    try {
      const cached = await getCachedTranslation(
        sourceId,
        normalizedTargetLanguage
      );

      const cachedText =
        typeof cached?.translatedText === "string"
          ? cached.translatedText.trim()
          : "";

      /**
       * Only use the cache when it contains an actual
       * translation value.
       *
       * A missing/empty cached value is ignored.
       */
      if (cachedText) {
        return {
          originalLanguage:
            normalizeLanguageCode(
              cached.originalLanguage || originalLanguage
            ),
          targetLanguage:
            normalizeLanguageCode(
              cached.targetLanguage ||
                normalizedTargetLanguage
            ),
          translatedText: cachedText,
          confidence:
            typeof cached.confidence === "number"
              ? cached.confidence
              : 0,
        };
      }
    } catch (error) {
      /**
       * Cache problems must NEVER block the gateway.
       *
       * This is particularly important because the cache
       * uses a Firestore query and that query may fail because
       * of indexing, permissions, network, or another
       * Firestore issue.
       */
      console.warn(
        "Inclura Translation Cache Lookup Warning:",
        error
      );
    }
  }

  /**
   * Do not return the original text merely because the
   * language detector thinks the source and target are
   * identical.
   *
   * The detector is currently heuristic and can produce
   * false positives. The Translation Gateway is the
   * authoritative translation layer.
   */

  const requestKey = translationKey(
    sourceId,
    normalizedTargetLanguage,
    sourceText
  );

  if (inFlightTranslations.has(requestKey)) {
    return inFlightTranslations.get(requestKey);
  }

  const translationPromise = (async () => {
    const {
      data,
      translatedText,
    } = await requestTranslationGateway(
      sourceText,
      normalizedTargetLanguage,
      originalLanguage
    );

    const finalTargetLanguage =
      normalizeLanguageCode(
        data.targetLanguage ||
          normalizedTargetLanguage
      );

    return {
      originalLanguage,
      targetLanguage: finalTargetLanguage,
      translatedText,
      confidence:
        typeof data.confidence === "number"
          ? data.confidence
          : 0,
    };
  })();

  inFlightTranslations.set(
    requestKey,
    translationPromise
  );

  try {
    return await translationPromise;
  } finally {
    inFlightTranslations.delete(requestKey);
  }
}

/**
 * Save a translation to Firestore.
 *
 * This remains a separate operation from the actual
 * translation request so that a Firestore save problem
 * does not invalidate a successful translation.
 */
export async function saveTranslation({
  sourceId,
  sourceType,
  originalLanguage,
  targetLanguage,
  translatedText,
  confidence = 0,
}) {
  const normalizedTargetLanguage =
    normalizeLanguageCode(targetLanguage);

  const normalizedOriginalLanguage =
    normalizeLanguageCode(originalLanguage);

  const cleanTranslatedText =
    typeof translatedText === "string"
      ? translatedText.trim()
      : "";

  if (
    !sourceId ||
    !cleanTranslatedText ||
    !normalizedTargetLanguage
  ) {
    throw new Error(
      "Missing translation data."
    );
  }

  if (!isSupportedLanguage(normalizedTargetLanguage)) {
    throw new Error(
      "Unsupported target language."
    );
  }

  const translationRef = await addDoc(
    collection(db, "translations"),
    {
      sourceId,
      sourceType:
        sourceType || "unknown",
      originalLanguage:
        normalizedOriginalLanguage,
      targetLanguage:
        normalizedTargetLanguage,
      translatedText:
        cleanTranslatedText,
      translatedByAI: true,
      confidence:
        typeof confidence === "number"
          ? confidence
          : 0,
      audioUrl: "",
      subtitleUrl: "",
      createdAt: serverTimestamp(),
    }
  );

  return {
    id: translationRef.id,
    sourceId,
    sourceType:
      sourceType || "unknown",
    originalLanguage:
      normalizedOriginalLanguage,
    targetLanguage:
      normalizedTargetLanguage,
    translatedText:
      cleanTranslatedText,
    confidence:
      typeof confidence === "number"
        ? confidence
        : 0,
  };
}
