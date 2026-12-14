import { useNavigate } from "react-router-dom";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  collection,
  query,
  orderBy,
  limit,
  startAfter,
  getDocs,
  doc,
  updateDoc,
  getDoc,
  arrayUnion,
  arrayRemove,
} from "firebase/firestore";
import { db, auth } from "../firebase";
import FollowButton from "./FollowButton";
import CommentBox from "./CommentBox";
import SearchBar from "./SearchBar";
import {
  getVerificationBadge,
  getPremiumBadge,
} from "../config/verificationTypes";
import {
  translateText,
  saveTranslation,
} from "../translation/textTranslator";
import { useAccessibility } from "../context/AccessibilityProvider";
import Icon from "./Icon";
import SponsoredAdCard from "./SponsoredAdCard";

const API_BASE_URL = (
  import.meta.env.VITE_AI_BACKEND_URL ||
  "https://inclura-ai-backend.onrender.com"
).replace(/\/+$/, "");

// Vary sponsored placements instead of hard-coding every sixth post.
// The intervals cycle and the campaign order is independently rotated by IFSE.
const SPONSORED_POST_INTERVALS = [2, 2, 1];

function getSponsoredAdIndexAfterPost(postIndex, adCount) {
  let placementAfterPost = 0;
  for (let adIndex = 0; adIndex < adCount; adIndex += 1) {
    placementAfterPost += SPONSORED_POST_INTERVALS[
      adIndex % SPONSORED_POST_INTERVALS.length
    ];
    if (postIndex + 1 === placementAfterPost) return adIndex;
  }
  return -1;
}

const REACTION_EMOJIS = [
  "👍",
  "❤️",
  "😂",
  "😊",
  "😮",
  "😢",
  "👏",
  "👎",
];

const REACTION_POINTS = {
  "❤️": 4,
  "👏": 3,
  "😊": 3,
  "👍": 2,
  "😂": 2,
  "😮": 2,
  "😢": 2,
  "👎": -3,
};

function normalizeFeedLanguage(code = "") {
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

  if (
    aliased === "zh-tw" ||
    aliased === "zh-hant"
  ) {
    return "zh-TW";
  }

  return aliased || "en";
}

function getPostTranslation(post, language) {
  if (!post) return "";

  const normalizedLanguage =
    normalizeFeedLanguage(language);

  const translations =
    post.translatedText || {};

  const directTranslation =
    translations[normalizedLanguage];

  if (
    typeof directTranslation === "string" &&
    directTranslation.trim()
  ) {
    return directTranslation.trim();
  }

  if (normalizedLanguage === "zh-TW") {
    const legacyTranslation =
      translations["zh-tw"];

    if (
      typeof legacyTranslation === "string" &&
      legacyTranslation.trim()
    ) {
      return legacyTranslation.trim();
    }
  }

  return "";
}

function isPlaceholderUserName(name) {
  const normalized = String(name || "")
    .trim()
    .toLowerCase();

  return (
    !normalized ||
    normalized === "inclura user" ||
    normalized === "inclura-user" ||
    normalized === "inclura_user"
  );
}

function Feed() {
  const [posts, setPosts] = useState([]);
  const [lastVisible, setLastVisible] = useState(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [filteredPosts, setFilteredPosts] = useState([]);
  const [translatingPosts, setTranslatingPosts] = useState({});
  const [postAccessibility, setPostAccessibility] = useState({});
  const [accessibilityPostId, setAccessibilityPostId] =
    useState(null);
  const [hydratedAuthors, setHydratedAuthors] = useState({});
  const [reactingPosts, setReactingPosts] = useState({});
  const [feedError, setFeedError] = useState("");
  const [sponsoredAds, setSponsoredAds] = useState([]);
  const [allowSponsoredAds, setAllowSponsoredAds] = useState(true);
  const [adPreferenceSaving, setAdPreferenceSaving] = useState(false);
  const [adExpiryClock, setAdExpiryClock] = useState(() => performance.now());

  const {
    accessibilityNeeds,
    accessibilityProfile,
    effectiveVoiceEnabled,
    fontScale,
    highContrast,
  } = useAccessibility();

  const navigate = useNavigate();
  const { t, i18n } = useTranslation();

  const POSTS_PER_PAGE = 15;

  const activeLanguage = normalizeFeedLanguage(
    i18n.language
  );

  useEffect(() => {
    loadPosts(false);
    // Load the first page once when Feed mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!allowSponsoredAds) {
      setSponsoredAds([]);
      return undefined;
    }
    let active = true;
    let refreshInProgress = false;
    async function loadSponsoredAds() {
      const user = auth.currentUser;
      if (!user || refreshInProgress) return;
      refreshInProgress = true;
      try {
        const configResponse = await fetch("/api/checkout-config", {
          cache: "no-store",
        });
        const config = await configResponse.json().catch(() => ({}));
        const ifseApiBase = String(config?.apiBaseUrl || "").replace(/\/+$/, "");
        if (!configResponse.ok || !ifseApiBase) {
          throw new Error("The IFSE feed backend is not configured for this deployment.");
        }
        const token = await user.getIdToken();
        const authHeaders = { Authorization: "Bearer " + token };
        const preferenceResponse = await fetch(ifseApiBase + "/api/advertisements/preferences", {
          headers: authHeaders,
          cache: "no-store",
        });
        const preferences = await preferenceResponse.json().catch(() => ({}));
        if (preferenceResponse.ok && preferences.success) {
          const allowed = preferences.allowSponsored !== false;
          setAllowSponsoredAds(allowed);
          if (!allowed) {
            if (active) setSponsoredAds([]);
            return;
          }
        }
        const requestStartedAt = performance.now();
        const response = await fetch(ifseApiBase + "/api/advertisements/feed", {
          headers: authHeaders,
          cache: "no-store",
        });
        const result = await response.json().catch(() => ({}));
        if (active && response.ok && result.success && Array.isArray(result.advertisements)) {
          const serverNow = Date.parse(result.serverNow || "");
          const now = performance.now();
          const receivedAds = Number.isFinite(serverNow)
            ? result.advertisements.map((ad) => {
                const expiry = Date.parse(ad?.endAt || "");
                return {
                  ...ad,
                  expiresAtMonotonic: Number.isFinite(expiry)
                    ? requestStartedAt + (expiry - serverNow)
                    : NaN,
                };
              }).filter((ad) => Number.isFinite(ad.expiresAtMonotonic) && ad.expiresAtMonotonic > now)
            : [];
          setSponsoredAds(receivedAds);
          setAdExpiryClock(now);
        }
      } catch (error) {
        console.warn("Inclura sponsored feed is temporarily unavailable:", error?.message || error);
      } finally {
        refreshInProgress = false;
      }
    }
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        setAdExpiryClock(performance.now());
        void loadSponsoredAds();
      }
    };
    void loadSponsoredAds();
    const intervalId = window.setInterval(() => void loadSponsoredAds(), 60000);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [allowSponsoredAds]);

  async function toggleSponsoredAds() {
    const user = auth.currentUser;
    if (!user || adPreferenceSaving) return;
    const nextValue = !allowSponsoredAds;
    setAdPreferenceSaving(true);
    try {
      const configResponse = await fetch("/api/checkout-config", { cache: "no-store" });
      const config = await configResponse.json().catch(() => ({}));
      const ifseApiBase = String(config?.apiBaseUrl || "").replace(/\\/+$/, "");
      if (!configResponse.ok || !ifseApiBase) throw new Error("Advertising settings are unavailable.");
      const token = await user.getIdToken();
      const response = await fetch(ifseApiBase + "/api/advertisements/preferences", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ allowSponsored: nextValue }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.message || "Preference update failed.");
      setAllowSponsoredAds(nextValue);
      if (!nextValue) setSponsoredAds([]);
    } catch (error) {
      console.warn("Sponsored-post preference could not be saved:", error?.message || error);
    } finally {
      setAdPreferenceSaving(false);
    }
  }

  // Remove loaded adverts at their authoritative schedule boundary.
  useEffect(() => {
    if (!allowSponsoredAds) return undefined;
    const expiries = sponsoredAds.map((ad) => ad?.expiresAtMonotonic)
      .filter((expiry) => Number.isFinite(expiry) && expiry > adExpiryClock);
    if (expiries.length === 0) return undefined;
    const nextExpiry = Math.min(...expiries);
    const timeoutId = window.setTimeout(() => {
      const now = performance.now();
      setSponsoredAds((current) => current.filter((ad) => (
        Number.isFinite(ad?.expiresAtMonotonic) && ad.expiresAtMonotonic > now
      )));
      setAdExpiryClock(now);
    }, Math.max(0, nextExpiry - performance.now()));
    return () => window.clearTimeout(timeoutId);
  }, [sponsoredAds, adExpiryClock, allowSponsoredAds]);

  useEffect(() => {
    return () => {
      if (
        typeof window !== "undefined" &&
        window.speechSynthesis
      ) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    /*
     * Automatically start translation for EVERY post currently
     * loaded into the Feed when the selected language changes.
     *
     * Also run when another page of posts is loaded (posts.length),
     * so newly loaded posts are automatically translated too.
     *
     * translatePost() already skips cached translations and prevents
     * duplicate in-flight jobs for the same post/language pair.
     */
    if (posts.length === 0) return;

    void Promise.all(
      posts.map((post) => translatePost(post))
    );
    // Intentionally depend on language + post count only. Translation
    // state updates do not change the count, so they cannot retrigger
    // this effect in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLanguage, posts.length]);

  useEffect(() => {
    hydrateMissingAuthors(posts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts]);

  async function hydrateMissingAuthors(currentPosts) {
    const postsNeedingAuthors = currentPosts.filter(
      (post) =>
        post?.userId &&
        isPlaceholderUserName(post.userName) &&
        !Object.prototype.hasOwnProperty.call(
          hydratedAuthors,
          post.userId
        )
    );

    if (postsNeedingAuthors.length === 0) return;

    const uniqueUserIds = [
      ...new Set(
        postsNeedingAuthors.map((post) => post.userId)
      ),
    ];

    const authorUpdates = {};

    await Promise.all(
      uniqueUserIds.map(async (userId) => {
        try {
          const userSnap = await getDoc(
            doc(db, "users", userId)
          );

          if (!userSnap.exists()) {
            authorUpdates[userId] = null;
            return;
          }

          const profile = userSnap.data();

          const fullName =
            profile.fullName ||
            profile.displayName ||
            profile.name ||
            [
              profile.firstName,
              profile.lastName,
            ]
              .filter(Boolean)
              .join(" ")
              .trim();

          authorUpdates[userId] =
            typeof fullName === "string" &&
            fullName.trim()
              ? fullName.trim()
              : null;
        } catch (error) {
          console.error(
            "Inclura Author Profile Load Error:",
            error
          );

          authorUpdates[userId] = null;
        }
      })
    );

    setHydratedAuthors((previous) => ({
      ...previous,
      ...authorUpdates,
    }));

    const applyAuthorUpdates = (currentPostsList) =>
      currentPostsList.map((post) => {
        const authorName = authorUpdates[post.userId];

        if (
          !authorName ||
          !isPlaceholderUserName(post.userName)
        ) {
          return post;
        }

        return {
          ...post,
          userName: authorName,
        };
      });

    setPosts(applyAuthorUpdates);
    setFilteredPosts(applyAuthorUpdates);
  }

  async function loadPosts(loadMore = false) {
    if (loading) return;

    setLoading(true);
    setFeedError("");

    try {
      let snapshot;
      let usedFallbackQuery = false;

      try {
        let q;

        if (loadMore && lastVisible) {
          q = query(
            collection(db, "posts"),
            orderBy("createdAt", "desc"),
            startAfter(lastVisible),
            limit(POSTS_PER_PAGE)
          );
        } else {
          q = query(
            collection(db, "posts"),
            orderBy("createdAt", "desc"),
            limit(POSTS_PER_PAGE)
          );
        }

        snapshot = await getDocs(q);
      } catch (orderedQueryError) {
        /*
         * Some older posts may not have createdAt, or the ordered
         * query may temporarily fail because of Firestore query
         * configuration. Do not make the whole Feed look empty.
         * Fall back to a plain collection read and sort safely
         * in the browser.
         */
        console.warn(
          "Inclura Feed Ordered Query Fallback:",
          orderedQueryError
        );

        if (loadMore) {
          setHasMore(false);
          return;
        }

        const fallbackSnapshot = await getDocs(
          query(
            collection(db, "posts"),
            limit(50)
          )
        );
        usedFallbackQuery = true;

        const fallbackDocs = [...fallbackSnapshot.docs];

        fallbackDocs.sort((a, b) => {
          const aData = a.data();
          const bData = b.data();

          const aTime =
            aData.createdAt?.toMillis?.() ||
            (aData.createdAt?.seconds
              ? aData.createdAt.seconds * 1000
              : 0);

          const bTime =
            bData.createdAt?.toMillis?.() ||
            (bData.createdAt?.seconds
              ? bData.createdAt.seconds * 1000
              : 0);

          return bTime - aTime;
        });

        snapshot = {
          docs: fallbackDocs,
        };

        setLastVisible(null);
        setHasMore(false);
      }

      const fetchedPosts = snapshot.docs.map(
        (postDoc) => ({
          id: postDoc.id,
          ...postDoc.data(),
        })
      );

      // Advance the cursor after every successful ordered page.
      // Keeping the first-page cursor here would repeatedly fetch page two.
      if (!usedFallbackQuery && snapshot.docs.length > 0) {
        setLastVisible(snapshot.docs[snapshot.docs.length - 1]);
      }

      // A short page is the end of the collection. The unordered fallback
      // is deliberately non-paginated until legacy records are normalized.
      setHasMore(
        !usedFallbackQuery &&
        snapshot.docs.length === POSTS_PER_PAGE
      );

      if (loadMore) {
        const mergeUnique = (previousPosts) => {
          const existingIds = new Set(
            previousPosts.map((post) => post.id)
          );

          return [
            ...previousPosts,
            ...fetchedPosts.filter(
              (post) => !existingIds.has(post.id)
            ),
          ];
        };

        setPosts(mergeUnique);
        setFilteredPosts(mergeUnique);
      } else {
        setPosts(fetchedPosts);
        setFilteredPosts(fetchedPosts);
      }
    } catch (error) {
      console.error(
        "Inclura Feed Load Error:",
        error
      );
      setFeedError("feed.loadError");
    } finally {
      setLoading(false);
    }
  }

  async function savePost(post) {
    try {
      const user = auth.currentUser;

      if (!user) {
        alert(t("feed.signInSave"));
        return;
      }

      const userRef = doc(db, "users", user.uid);
      const userSnap = await getDoc(userRef);

      const savedPosts = userSnap.exists()
        ? userSnap.data().savedPosts || []
        : [];

      if (savedPosts.includes(post.id)) {
        await updateDoc(userRef, {
          savedPosts: arrayRemove(post.id),
        });

        alert(t("feed.postRemoved"));
      } else {
        await updateDoc(userRef, {
          savedPosts: arrayUnion(post.id),
        });

        alert(t("feed.postSaved"));
      }
    } catch (error) {
      console.error(
        "Inclura Save Post Error:",
        error
      );

      alert(t("feed.saveError"));
    }
  }

  async function reactToPost(postId, emoji) {
    const user = auth.currentUser;

    if (!user) {
      alert(t("feed.signInReact"));
      return;
    }

    if (
      !Object.prototype.hasOwnProperty.call(
        REACTION_POINTS,
        emoji
      )
    ) {
      return;
    }

    if (reactingPosts[postId]) return;

    setReactingPosts((previous) => ({
      ...previous,
      [postId]: true,
    }));

    try {
      const idToken = await user.getIdToken();

      const response = await fetch(
        `${API_BASE_URL}/api/posts/${encodeURIComponent(
          postId
        )}/react`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${idToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ emoji }),
        }
      );

      let result = {};

      try {
        result = await response.json();
      } catch {
        throw new Error(
          "The reaction service returned an invalid response."
        );
      }

      if (!response.ok) {
        throw new Error(
          result?.detail ||
            result?.message ||
            `Reaction failed (${response.status}).`
        );
      }

      if (
        result?.success !== true ||
        !result.reactions ||
        !result.userReactions
      ) {
        throw new Error(
          "The reaction service did not confirm the update."
        );
      }

      const confirmedCreatorScore =
        typeof result.postCreatorScore === "number"
          ? result.postCreatorScore
          : typeof result.creatorScore === "number"
            ? result.creatorScore
            : null;

      const updateReactionState = (previousPosts) =>
        previousPosts.map((currentPost) =>
          currentPost.id === postId
            ? {
                ...currentPost,
                reactions: result.reactions,
                userReactions: result.userReactions,
                ...(confirmedCreatorScore !== null
                  ? {
                      creatorScore:
                        confirmedCreatorScore,
                    }
                  : {}),
              }
            : currentPost
        );

      setPosts(updateReactionState);
      setFilteredPosts(updateReactionState);
    } catch (error) {
      console.error(
        "Inclura Reaction Error:",
        error
      );

      alert(
        error?.message ||
          t("feed.reactionError")
      );
    } finally {
      setReactingPosts((previous) => {
        const next = { ...previous };
        delete next[postId];
        return next;
      });
    }
  }

  async function translatePost(post) {
    if (
      !post?.id ||
      typeof post.text !== "string" ||
      !post.text.trim()
    ) {
      return;
    }

    const postId = post.id;

    if (translatingPosts[postId]) return;

    const targetLanguage = normalizeFeedLanguage(
      i18n.language
    );

    if (getPostTranslation(post, targetLanguage)) {
      return;
    }

    setTranslatingPosts((previous) => ({
      ...previous,
      [postId]: true,
    }));

    try {
      console.log(
        "🌍 Inclura Feed Translation:",
        {
          postId,
          targetLanguage,
          i18nLanguage: i18n.language,
        }
      );

      const result = await translateText({
        sourceId: postId,
        sourceType: "post",
        text: post.text,
        targetLanguage,
      });

      const translatedText =
        typeof result?.translatedText === "string"
          ? result.translatedText.trim()
          : "";

      if (!translatedText) {
        throw new Error(
          "Translation service returned no translated text."
        );
      }

      /*
       * Put the translation on screen immediately. Do not make
       * the user wait for Firestore writes after the translation
       * gateway has already returned a valid translation.
       *
       * Define the state updater here so the function always exists
       * in this scope. It also updates both feed collections in one
       * predictable operation.
       */
      const updateTranslationState = (previousPosts) =>
        previousPosts.map((currentPost) =>
          currentPost.id === postId
            ? {
                ...currentPost,
                translatedText: {
                  ...(currentPost.translatedText || {}),
                  [targetLanguage]: translatedText,
                },
              }
            : currentPost
        );

      setPosts(updateTranslationState);
      setFilteredPosts(updateTranslationState);

      /*
       * Persist both caches in the background. A persistence problem
       * must not turn a successful translation into a visible failure.
       *
       * Use a nested Firestore field update so concurrent translations
       * for different languages cannot overwrite one another.
       */
      void saveTranslation({
        sourceId: postId,
        sourceType: "post",
        originalLanguage:
          result.originalLanguage || "",
        targetLanguage,
        translatedText,
        confidence:
          typeof result.confidence === "number"
            ? result.confidence
            : 0,
      }).catch((cacheError) => {
        console.error(
          "Inclura Translation Cache Save Error:",
          cacheError
        );
      });

      void updateDoc(
        doc(db, "posts", postId),
        {
          [`translatedText.${targetLanguage}`]:
            translatedText,
        }
      ).catch((persistError) => {
        console.error(
          "Inclura Post Translation Persistence Error:",
          persistError
        );
      });

    } catch (error) {
      console.error(
        "Inclura Feed Translation Error:",
        error
      );

      // Feed translations are started automatically in the background.
      // A temporary translation-network failure must never interrupt
      // sign-in or cover the Dashboard with a blocking browser alert.
      console.warn(
        "Inclura background post translation was unavailable:",
        error?.message || error
      );
    } finally {
      setTranslatingPosts((previous) => {
        const next = { ...previous };
        delete next[postId];
        return next;
      });
    }
  }

  function getPostAccessibility(postId) {
    return (
      postAccessibility[postId] || {
        largeText: false,
        highContrast: false,
        textOnly: false,
      }
    );
  }

  function togglePostAccessibility(
    postId,
    setting
  ) {
    setPostAccessibility((previous) => {
      const current = previous[postId] || {
        largeText: false,
        highContrast: false,
        textOnly: false,
      };

      return {
        ...previous,
        [postId]: {
          ...current,
          [setting]: !current[setting],
        },
      };
    });
  }

  function readPostAloud(post) {
    if (typeof window === "undefined") return;

    if (!window.speechSynthesis) {
      alert(
        t("feed.voiceUnavailable")
      );
      return;
    }

    const speechLanguage = normalizeFeedLanguage(
      i18n.language
    );

    const text =
      getPostTranslation(post, speechLanguage) ||
      post.text ||
      "";

    if (!text.trim()) return;

    window.speechSynthesis.cancel();

    const utterance =
      new SpeechSynthesisUtterance(text);

    const speechLanguageMap = {
      en: "en-US",
      es: "es-ES",
      fr: "fr-FR",
      pt: "pt-PT",
      ar: "ar-SA",
      zh: "zh-CN",
      "zh-TW": "zh-TW",
      ja: "ja-JP",
      de: "de-DE",
      hi: "hi-IN",
      ru: "ru-RU",
      it: "it-IT",
      nl: "nl-NL",
      sw: "sw-KE",
      yo: "yo-NG",
      ig: "ig-NG",
      ha: "ha-NG",
      pcm: "en-NG",
      ko: "ko-KR",
      vi: "vi-VN",
      th: "th-TH",
      id: "id-ID",
      ms: "ms-MY",
      bn: "bn-BD",
      tr: "tr-TR",
    };

    utterance.lang =
      speechLanguageMap[speechLanguage] ||
      "en-US";

    utterance.rate = 0.9;
    utterance.pitch = 1;
    utterance.volume = 1;

    window.speechSynthesis.speak(utterance);
  }

  function stopReading() {
    if (
      typeof window !== "undefined" &&
      window.speechSynthesis
    ) {
      window.speechSynthesis.cancel();
    }
  }

  function openAccessibilitySettings() {
    navigate("/accessibility");
  }

  async function handleShare(postId) {
    if (!postId || !auth.currentUser) {
      alert(t("feed.shareUnavailable"));
      return;
    }

    try {
      const publicShare = await getDoc(doc(db, "publicSharedPosts", postId));
      if (!publicShare.exists() || publicShare.data().active !== true) {
        alert(t("feed.shareUnavailable"));
        return;
      }

      const url = `${window.location.origin}/share/${encodeURIComponent(postId)}`;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        alert(t("feed.shareCopied"));
        return;
      }

      window.prompt(t("feed.shareUnavailable"), url);
    } catch (error) {
      console.error("Inclura Share Error:", error);
      alert(t("feed.shareCopyError"));
    }
  }

  function getBadge(post) {
    if (!post.verified) return null;

    return getVerificationBadge(post.badgeType);
  }

  function getPremium(post) {
    if (!post.premium) return null;

    return getPremiumBadge(post.premiumTier);
  }

  // Match the exact profile fields exposed by AccessibilityProvider.
  // This keeps the feed's support notices in sync with saved user needs.
  const visualImpairmentEnabled = Boolean(
    accessibilityProfile?.blind ||
      accessibilityProfile?.lowVision
  );

  const hearingNeedEnabled = Boolean(
    accessibilityProfile?.deaf ||
      accessibilityProfile?.hardOfHearing
  );

  const mobilityNeedEnabled = Boolean(
    accessibilityProfile?.wheelchair ||
      accessibilityProfile?.motorImpaired
  );

  const neurodivergentEnabled = Boolean(
    accessibilityProfile?.autism ||
      accessibilityProfile?.adhd ||
      accessibilityProfile?.dyslexia
  );

  const speechImpairmentEnabled = Boolean(
    accessibilityProfile?.speechImpairment
  );

  return (
    <div
      className="inclura-feed-full-width"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        width: "100%",
        minWidth: 0,
        maxWidth: "none",
        padding: 0,
        margin: 0,
        boxSizing: "border-box",
      }}
    >
      <SearchBar
        posts={posts}
        onResults={setFilteredPosts}
      />
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "12px" }}>
        <button
          type="button"
          onClick={toggleSponsoredAds}
          disabled={adPreferenceSaving || !auth.currentUser}
          aria-pressed={allowSponsoredAds}
          style={{
            minHeight: "40px", padding: "8px 12px", borderRadius: "10px",
            border: "1px solid #0f766e", background: "transparent",
            color: highContrast ? "#ffffff" : "#99f6e4", cursor: "pointer",
          }}
        >
          {adPreferenceSaving ? "Saving…" : allowSponsoredAds ? "Sponsored adverts: On · Turn off" : "Sponsored adverts: Off · Allow"}
        </button>
      </div>

      <div style={{ marginTop: "24px" }}>
        {filteredPosts.length === 0 ? (
          <div
            style={{
              background: "#0f172a",
              padding: "24px",
              borderRadius: "20px",
              textAlign: "center",
            }}
          >
            {loading
              ? t("feed.loadingPosts")
               : feedError
                ? t(feedError)
                : t("feed.noPosts")}
          </div>
        ) : (
          filteredPosts.map((post, index) => {
            const visibleSponsoredAds = sponsoredAds.filter((ad) => (
              Number.isFinite(ad?.expiresAtMonotonic) && ad.expiresAtMonotonic > adExpiryClock
            ));
            const sponsoredAdIndex = getSponsoredAdIndexAfterPost(
              index,
              visibleSponsoredAds.length
            );
            const isTranslating = Boolean(
              translatingPosts[post.id]
            );

            const translated = getPostTranslation(
              post,
              activeLanguage
            );

            const currentAccessibility =
              getPostAccessibility(post.id);

            const accessibilityOpen =
              accessibilityPostId === post.id;

            const displayedText =
              translated || post.text || "";

            const authorName =
              !isPlaceholderUserName(post.userName)
                ? post.userName
                : hydratedAuthors[post.userId] ||
                  post.userName ||
                  "Inclura User";

            const postFontSize =
              currentAccessibility.largeText
                ? `${Math.max(fontScale, 1.35)}rem`
                : `${fontScale}rem`;

            const myReaction = auth.currentUser
              ? post.userReactions?.[
                  auth.currentUser.uid
                ]
              : null;

            return (
              <div key={post.id} style={{ display: "contents" }}>
              <article
                style={{
                  background:
                    currentAccessibility.highContrast ||
                    highContrast
                      ? "#000000"
                      : "#0f172a",
                  color:
                    currentAccessibility.highContrast ||
                    highContrast
                      ? "#ffffff"
                      : "inherit",
                  padding: "24px",
                  borderRadius: "24px",
                  marginBottom: "20px",
                  border: accessibilityOpen
                    ? "2px solid #38bdf8"
                    : "1px solid rgba(148,163,184,0.12)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "12px",
                  }}
                >
                  <div>
                    <h3
                      onClick={() =>
                        navigate(`/user/${post.userId}`)
                      }
                      style={{
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        margin: 0,
                      }}
                    >
                      {authorName}
                      {post.verified && (
                        <span>{getBadge(post)}</span>
                      )}
                      {getPremium(post) && (
                        <span>{getPremium(post)}</span>
                      )}
                    </h3>

                    {post.role && (
                      <div
                        style={{
                          fontSize: "12px",
                          color: "#94a3b8",
                          marginTop: "4px",
                        }}
                      >
                        {post.role}
                      </div>
                    )}
                  </div>

                  <FollowButton
                    targetUserId={post.userId}
                  />
                </div>

                {!currentAccessibility.textOnly && (
                  <>
                    {post.imageUrl && (
                      <img
                        src={post.imageUrl}
                        alt={post.imageAlt || String(post.text || "").slice(0, 300) || t("feed.imageSharedBy", { author: authorName || "user" })}
                        style={{
                          width: "100%",
                          borderRadius: "16px",
                          marginTop: "12px",
                        }}
                      />
                    )}

                    {post.videoUrl && (
                      <video
                        controls
                        aria-label={t("feed.videoSharedBy", { author: authorName || "user" })}
                        style={{
                          width: "100%",
                          borderRadius: "16px",
                          marginTop: "12px",
                        }}
                      >
                        <source
                          src={post.videoUrl}
                          type="video/mp4"
                        />
                        {typeof post.captionsUrl === "string" && post.captionsUrl.trim() && (
                          <track
                            kind="captions"
                            src={post.captionsUrl}
                            srcLang={post.captionsLanguage || activeLanguage}
                            label={post.captionsLabel || t("feed.captions")}
                            default
                          />
                        )}
                      </video>
                    )}
                    {post.videoUrl && hearingNeedEnabled && !post.captionsUrl && (
                      <p role="note" style={{ marginTop: "8px", color: "#fde68a", fontSize: "13px" }}>
                        {t("feed.captionsUnavailable")}
                      </p>
                    )}
                  </>
                )}

                <p
                  style={{
                    fontSize: postFontSize,
                    lineHeight: "1.7",
                    marginTop: "14px",
                  }}
                >
                  {displayedText}
                </p>

                {translated && (
                  <small
                    style={{
                      display: "block",
                      marginTop: "6px",
                      opacity: 0.7,
                    }}
                  >
                    {t("feed.translatedTo", { language: activeLanguage })}
                  </small>
                )}

                <button
                  type="button"
                  onClick={() => translatePost(post)}
                  disabled={isTranslating}
                  aria-label={
                    isTranslating
                      ? t("feed.translatingPost")
                      : translated
                        ? t("feed.postTranslatedTo", { language: activeLanguage })
                        : t("feed.translateThisPost")
                  }
                  style={{
                    marginTop: "10px",
                    padding: "8px 14px",
                    borderRadius: "12px",
                    border: "none",
                    background: isTranslating
                      ? "#475569"
                      : "#334155",
                    color: "white",
                    cursor: isTranslating
                      ? "not-allowed"
                      : "pointer",
                  }}
                >
                  {isTranslating
                    ? `🌍 ${t("feed.translating")}`
                    : translated
                      ? `🌍 ${t("feed.translated")}`
                      : `🌍 ${t("feed.translate")}` }
                </button>

                <div
                  style={{
                    marginTop: "14px",
                    borderTop:
                      "1px solid rgba(148,163,184,0.18)",
                    paddingTop: "14px",
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setAccessibilityPostId(
                        accessibilityOpen
                          ? null
                          : post.id
                      )
                    }
                    aria-expanded={accessibilityOpen}
                    aria-controls={`post-accessibility-${post.id}`}
                    style={{
                      width: "100%",
                      padding: "11px 14px",
                      borderRadius: "12px",
                      border: "1px solid #38bdf8",
                      background: accessibilityOpen
                        ? "#0369a1"
                        : "#172554",
                      color: "#ffffff",
                      fontWeight: "600",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    ♿{" "}
                    {accessibilityOpen
                      ? t("feed.closeAccessibility")
                      : t("feed.accessibilityControls")}
                  </button>

                  {accessibilityOpen && (
                    <div
                      id={`post-accessibility-${post.id}`}
                      style={{
                        marginTop: "12px",
                        padding: "16px",
                        borderRadius: "16px",
                        background: highContrast
                          ? "#111111"
                          : "#111827",
                        border:
                          "1px solid rgba(56,189,248,0.35)",
                      }}
                    >
                      <div
                        style={{
                          fontWeight: "700",
                          marginBottom: "10px",
                        }}
                      >
                        {t("feed.accessibilityForPost")}
                      </div>

                      <div
                        style={{
                          fontSize: "13px",
                          lineHeight: "1.6",
                          marginBottom: "14px",
                          color: "#cbd5e1",
                        }}
                      >
                        {t("feed.profileNeeds")}
                      </div>

                      {accessibilityNeeds &&
                      accessibilityNeeds.length > 0 ? (
                        <div
                          style={{
                            display: "flex",
                            gap: "8px",
                            flexWrap: "wrap",
                            marginBottom: "14px",
                          }}
                        >
                          {accessibilityNeeds.map(
                            (need, index) => (
                              <span
                                key={`${post.id}-need-${index}`}
                                style={{
                                  padding: "7px 10px",
                                  borderRadius: "999px",
                                  background: "#1e3a8a",
                                  color: "#ffffff",
                                  fontSize: "12px",
                                }}
                              >
                                ♿ {need}
                              </span>
                            )
                          )}
                        </div>
                      ) : (
                        <div
                          style={{
                            padding: "10px",
                            borderRadius: "10px",
                            background: "#1e293b",
                            color: "#cbd5e1",
                            marginBottom: "14px",
                            fontSize: "13px",
                          }}
                        >
                          {t("feed.noAccessibilityNeed")}
                        </div>
                      )}

                      {visualImpairmentEnabled && (
                        <div style={supportNoticeStyle}>
                          👁️ {t("feed.visualSupport")}
                        </div>
                      )}

                      {hearingNeedEnabled && (
                        <div style={supportNoticeStyle}>
                          👂 {t("feed.hearingSupport")}
                        </div>
                      )}

                      {mobilityNeedEnabled && (
                        <div style={supportNoticeStyle}>
                          ♿ {t("feed.mobilitySupport")}
                        </div>
                      )}

                      {speechImpairmentEnabled && (
                        <div style={supportNoticeStyle}>
                          💬 {t("feed.communicationSupport")}
                        </div>
                      )}

                      {neurodivergentEnabled && (
                        <div style={supportNoticeStyle}>
                          🧠 {t("feed.neurodivergentSupport")}
                        </div>
                      )}

                      <div
                        style={{
                          display: "flex",
                          gap: "8px",
                          flexWrap: "wrap",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => readPostAloud(post)}
                          aria-label={t("readAloud", { defaultValue: "Read this post aloud" })}
                          style={accessibilityButtonStyle(
                            "#2563eb"
                          )}
                        >
                          🔊 {t("readAloud", { defaultValue: "Read Aloud" })}
                        </button>

                        <button
                          type="button"
                          onClick={stopReading}
                          aria-label={t("stopReading", { defaultValue: "Stop reading" })}
                          style={accessibilityButtonStyle(
                            "#7f1d1d"
                          )}
                        >
                          ⏹️ {t("stopReading", { defaultValue: "Stop" })}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            togglePostAccessibility(
                              post.id,
                              "largeText"
                            )
                          }
                          aria-pressed={
                            currentAccessibility.largeText
                          }
                          style={accessibilityButtonStyle(
                            "#334155",
                            currentAccessibility.largeText
                          )}
                        >
                          🔤{" "}
                          {currentAccessibility.largeText
                            ? t("normalText", { defaultValue: "Normal Text" })
                            : t("largeText", { defaultValue: "Large Text" })}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            togglePostAccessibility(
                              post.id,
                              "highContrast"
                            )
                          }
                          aria-pressed={
                            currentAccessibility.highContrast
                          }
                          style={accessibilityButtonStyle(
                            "#334155",
                            currentAccessibility.highContrast
                          )}
                        >
                          ◐{" "}
                          {currentAccessibility.highContrast
                            ? t("normalContrast", { defaultValue: "Normal Contrast" })
                            : t("highContrast", { defaultValue: "High Contrast" })}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            togglePostAccessibility(
                              post.id,
                              "textOnly"
                            )
                          }
                          aria-pressed={
                            currentAccessibility.textOnly
                          }
                          style={accessibilityButtonStyle(
                            "#334155",
                            currentAccessibility.textOnly
                          )}
                        >
                          <Icon name="fileText" size={16} />{" "}
                          {currentAccessibility.textOnly
                            ? t("showMedia", { defaultValue: "Show Media" })
                            : t("textOnly", { defaultValue: "Text Only" })}
                        </button>

                        <button
                          type="button"
                          onClick={openAccessibilitySettings}
                          aria-label={t("accessibilitySettings", { defaultValue: "Open Accessibility Settings" })}
                          style={accessibilityButtonStyle(
                            "#0f766e"
                          )}
                        >
                          ⚙️ {t("accessibilitySettings", { defaultValue: "Accessibility Settings" })}
                        </button>
                      </div>

                      {effectiveVoiceEnabled && (
                        <div
                          style={{
                            marginTop: "12px",
                            fontSize: "12px",
                            color: "#7dd3fc",
                          }}
                        >
                          🔊 {t("voiceGuidanceActive", {
                            defaultValue: "Voice guidance is active. Use Read Aloud to hear this post.",
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: "10px",
                    flexWrap: "wrap",
                    marginTop: "16px",
                  }}
                >
                  {REACTION_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() =>
                        reactToPost(post.id, emoji)
                      }
                      disabled={Boolean(
                        reactingPosts[post.id]
                      )}
                      aria-label={t("feed.reactWith", { emoji })}
                      aria-pressed={myReaction === emoji}
                      style={{
                        padding: "8px 12px",
                        borderRadius: "20px",
                        cursor: reactingPosts[post.id]
                          ? "wait"
                          : "pointer",
                        border:
                          myReaction === emoji
                            ? "2px solid #38bdf8"
                            : "1px solid #64748b",
                        background:
                          myReaction === emoji
                            ? "#1e3a8a"
                            : "transparent",
                        color: "inherit",
                        opacity: reactingPosts[post.id]
                          ? 0.65
                          : 1,
                      }}
                    >
                      {emoji} {post.reactions?.[emoji] || 0}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: "12px",
                    marginTop: "16px",
                    flexWrap: "wrap",
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/post/${post.id}`)
                    }
                  >
                    <Icon name="comment" size={17} /> {t("feed.comment")}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/crosspost/${post.id}`)
                    }
                  >
                    <Icon name="shuffle" size={17} /> {t("feed.crossPost")}
                  </button>

                  <button
                    type="button"
                    onClick={() => savePost(post)}
                  >
                    <Icon name="bookmark" size={17} /> {t("feed.save")}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShare(post.id)}
                  >
                    <Icon name="share" size={17} /> {t("feed.share")}
                  </button>
                </div>

                <CommentBox postId={post.id} />
              </article>
              {sponsoredAdIndex >= 0 && visibleSponsoredAds[sponsoredAdIndex] && (
                <SponsoredAdCard
                  key={visibleSponsoredAds[sponsoredAdIndex].id}
                  ad={visibleSponsoredAds[sponsoredAdIndex]}
                  onHidden={(adId) => setSponsoredAds((previous) => previous.map((item) => item?.id === adId ? null : item))}
                  fontScale={fontScale}
                  highContrast={highContrast}
                />
              )}
              </div>
            );
          })
        )}

        {hasMore && (
          <div
            style={{
              textAlign: "center",
              marginTop: "24px",
              marginBottom: "20px",
            }}
          >
            <button
              type="button"
              onClick={() => loadPosts(true)}
              disabled={loading}
              style={{
                padding: "12px 24px",
                borderRadius: "14px",
                border: "none",
                background: "#2563eb",
                color: "#fff",
                cursor: loading
                  ? "not-allowed"
                  : "pointer",
              }}
            >
              {loading
                ? t("loading")
                 : t("feed.loadMorePosts")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const supportNoticeStyle = {
  padding: "10px",
  borderRadius: "10px",
  background: "#172554",
  marginBottom: "12px",
  color: "#dbeafe",
  fontSize: "13px",
};

function accessibilityButtonStyle(
  background,
  active = false
) {
  return {
    padding: "10px 12px",
    borderRadius: "10px",
    border: active
      ? "2px solid #38bdf8"
      : "none",
    background,
    color: "#ffffff",
    cursor: "pointer",
  };
}

export default Feed;
