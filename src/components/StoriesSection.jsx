import { useCallback, useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { getVerificationBadge, getPremiumBadge } from "../config/verificationTypes";
import CreateStory from "./CreateStory";
import StoryViewer from "./StoryViewer";
import { useTranslation } from "react-i18next";

function expiryMillis(value) {
  if (value && typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const numeric = Number(value || 0);
  return Number.isFinite(numeric) ? numeric : 0;
}

function StoriesSection() {
  const { t } = useTranslation();
  const [stories, setStories] = useState([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [seenStories, setSeenStories] = useState([]);

  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, "stories"),
      (snapshot) => {
        const now = Date.now();
        const active = snapshot.docs
          .map((item) => ({ id: item.id, ...item.data() }))
          .filter((story) => expiryMillis(story.expiresAt) > now)
          .sort((a, b) => expiryMillis(a.createdAt) - expiryMillis(b.createdAt));
        setStories(active);
      },
      (error) => console.error("Stories subscription failed:", error)
    );
    return unsubscribe;
  }, []);

  // Remove expired stories from an already-open feed even when Firestore has
  // no new writes. Expiry is enforced by the published 24-hour timestamp.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setStories((current) => current.filter((story) => expiryMillis(story.expiresAt) > now));
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  const groups = useMemo(() => {
    const byUser = new Map();
    stories.forEach((story) => {
      const key = story.userId || story.id;
      if (!byUser.has(key)) byUser.set(key, { userId: key, userName: story.userName, profilePhoto: story.profilePhoto, firstStoryId: story.id, items: [] });
      byUser.get(key).items.push(story);
    });
    return Array.from(byUser.values());
  }, [stories]);

  // Keep each member's stories together during playback.
  const viewerStories = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  const openStory = useCallback((storyId) => {
    const index = viewerStories.findIndex((item) => item.id === storyId);
    const story = viewerStories[index];
    if (!story || index < 0) return;
    setActiveIndex(index);
    setSeenStories((previous) => previous.includes(story.id) ? previous : [...previous, story.id]);
  }, [viewerStories]);

  // Record each story as it becomes active, including automatic progression
  // and manual next/previous navigation inside the full-screen viewer.
  useEffect(() => {
    if (activeIndex < 0) return undefined;
    const story = viewerStories[activeIndex];
    const user = auth.currentUser;
    if (!story || !user || user.uid === story.userId) return undefined;
    let cancelled = false;
    const recordView = async () => {
      try {
        const viewRef = doc(db, "stories", story.id, "views", user.uid);
        const existing = await getDoc(viewRef);
        if (!cancelled && !existing.exists()) {
          await setDoc(viewRef, { userId: user.uid, viewedAt: serverTimestamp() });
        }
      } catch (error) {
        console.warn("Story view receipt could not be saved:", error);
      }
    };
    recordView();
    setSeenStories((previous) => previous.includes(story.id) ? previous : [...previous, story.id]);
    return () => { cancelled = true; };
  }, [activeIndex, viewerStories]);

  const nextStory = useCallback(() => {
    setActiveIndex((current) => current >= 0 && current < viewerStories.length - 1 ? current + 1 : -1);
  }, [viewerStories.length]);

  const previousStory = useCallback(() => {
    setActiveIndex((current) => current > 0 ? current - 1 : current);
  }, []);

  const currentStory = activeIndex >= 0 ? viewerStories[activeIndex] : null;
  const closeStory = useCallback(() => setActiveIndex(-1), []);

  function badgeFor(story) {
    return story?.verified ? getVerificationBadge(story.badgeType) : null;
  }

  function premiumFor(story) {
    return story?.premium ? getPremiumBadge(story.premiumTier) : null;
  }

  return (
    <>
      <section
        aria-label={t("stories")}
        style={{ background: "#0f172a", color: "white", padding: "16px", borderRadius: "16px", marginBottom: "20px" }}
      >
        <h3 style={{ marginTop: 0 }}>📸 {t("stories")}</h3>
        <CreateStory />
        <div style={{ display: "flex", gap: "14px", overflowX: "auto", padding: "8px 2px 4px", WebkitOverflowScrolling: "touch" }}>
          {!groups.some((group) => group.userId === auth.currentUser?.uid) && (
            <div
              aria-label={t("yourStory", { defaultValue: "Your story" })}
              style={{ flex: "0 0 82px", width: "82px", color: "white", textAlign: "center" }}
            >
              <span style={{ position: "relative", display: "flex", width: "70px", height: "70px", margin: "0 auto", borderRadius: "50%", padding: "3px", boxSizing: "border-box", background: "linear-gradient(135deg,#16a34a,#14b8a6,#eab308)" }}>
                <span style={{ display: "grid", placeItems: "center", width: "100%", height: "100%", borderRadius: "50%", overflow: "hidden", background: "#1e293b", border: "2px solid #0f172a" }}>
                  {auth.currentUser?.photoURL
                    ? <img src={auth.currentUser.photoURL} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    : <strong style={{ fontSize: "24px" }}>{(auth.currentUser?.displayName || "Y").charAt(0).toUpperCase()}</strong>}
                </span>
                <span aria-hidden="true" style={{ position: "absolute", right: "-1px", bottom: "-1px", display: "grid", placeItems: "center", width: "24px", height: "24px", borderRadius: "50%", background: "#16a34a", border: "2px solid #0f172a", fontSize: "18px", fontWeight: 700 }}>+</span>
              </span>
              <span style={{ display: "block", marginTop: "5px", fontSize: "11px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t("yourStory", { defaultValue: "Your story" })}</span>
            </div>
          )}
          {groups.map((group) => {
            const latest = group.items[group.items.length - 1];
            const isSeen = group.items.every((item) => seenStories.includes(item.id));
            return (
              <button
                key={group.userId}
                type="button"
                onClick={() => openStory(group.firstStoryId)}
                aria-label={`${group.userName || t("statsUser")} — ${t("stories")}`}
                style={{ flex: "0 0 82px", width: "82px", border: 0, background: "transparent", color: "white", cursor: "pointer", padding: 0, textAlign: "center" }}
              >
                <span style={{ display: "flex", width: "70px", height: "70px", margin: "0 auto", borderRadius: "50%", padding: "3px", boxSizing: "border-box", background: isSeen ? "#64748b" : "linear-gradient(135deg,#16a34a,#14b8a6,#eab308)" }}>
                  <span style={{ display: "grid", placeItems: "center", width: "100%", height: "100%", borderRadius: "50%", overflow: "hidden", background: "#1e293b", border: "2px solid #0f172a" }}>
                    {group.profilePhoto ? <img src={group.profilePhoto} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : latest.storyType === "image" && latest.storyUrl ? <img src={latest.storyUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <strong style={{ fontSize: "24px" }}>{(group.userName || "?").charAt(0).toUpperCase()}</strong>}
                  </span>
                </span>
                <span style={{ display: "block", marginTop: "5px", fontSize: "11px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{group.userId === auth.currentUser?.uid ? t("yourStory", { defaultValue: "Your story" }) : group.userName}</span>
                <span style={{ display: "block", fontSize: "10px" }}>{badgeFor(latest)} {premiumFor(latest)}</span>
              </button>
            );
          })}
        </div>
      </section>
      {currentStory && (
        <StoryViewer
          story={currentStory}
          stories={viewerStories}
          onNext={nextStory}
          onPrevious={previousStory}
          onClose={closeStory}
        />
      )}
    </>
  );
}

export default StoriesSection;
