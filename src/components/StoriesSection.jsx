import { useCallback, useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  setDoc,
  where,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { useAuth } from "../context/AuthContext";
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
  const { user, loading: authLoading } = useAuth();
  const [stories, setStories] = useState([]);
  const [activeGroupUserId, setActiveGroupUserId] = useState(null);
  const [activeStoryIndex, setActiveStoryIndex] = useState(-1);
  const [seenStories, setSeenStories] = useState([]);
  const [showComposer, setShowComposer] = useState(false);
  const [storiesError, setStoriesError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  // Only subscribe to the signed-in member, people they follow, and their
  // followers. Mutual follows are naturally included as friends.
  useEffect(() => {
    if (authLoading) return undefined;
    if (!user) {
      setStories([]);
      setStoriesError(false);
      return undefined;
    }
    setStoriesError(false);

    let storyUnsubscribers = [];
    const storySnapshots = new Map();
    const stopStorySubscriptions = () => {
      storyUnsubscribers.forEach((unsubscribe) => unsubscribe());
      storyUnsubscribers = [];
      storySnapshots.clear();
    };

    const userUnsubscribe = onSnapshot(
      doc(db, "users", user.uid),
      (userSnapshot) => {
        stopStorySubscriptions();
        const profile = userSnapshot.data() || {};
        const relatedIds = Array.from(new Set([
          user.uid,
          ...(Array.isArray(profile.following) ? profile.following : []),
          ...(Array.isArray(profile.followers) ? profile.followers : []),
        ].filter((id) => typeof id === "string" && id && id !== "0" && id !== "array")));

        // Firestore 'in' queries are deliberately kept to batches of ten for
        // compatibility. Each result set is merged into one member Story tray.
        const batches = [];
        for (let index = 0; index < relatedIds.length; index += 10) {
          batches.push(relatedIds.slice(index, index + 10));
        }

        batches.forEach((batch, batchIndex) => {
          // Legacy stories use numeric millisecond expiries; newer stories use
          // Firestore Timestamps. Keep both bounded query paths during transition.
          // A small server-time safety margin ensures the query proves the
          // Firestore rule's expiresAt > request.time constraint. The local
          // filter below still applies the exact expiry boundary.
          const expiryQueries = [
            query(
              collection(db, "stories"),
              where("userId", "in", batch),
              where("expiresAt", ">", Timestamp.fromMillis(Date.now() + 5000))
            ),
          ];
          expiryQueries.forEach((storiesQuery, expiryIndex) => {
            const unsubscribe = onSnapshot(
              storiesQuery,
              (snapshot) => {
                storySnapshots.set(`${batchIndex}:${expiryIndex}`, snapshot.docs.map((item) => ({
                  id: item.id,
                  ...item.data(),
                })));
                const now = Date.now();
                const merged = Array.from(storySnapshots.values())
                  .flat()
                  .filter((story) => expiryMillis(story.expiresAt) > now);
                const unique = new Map(merged.map((story) => [story.id, story]));
                setStories(Array.from(unique.values()));
              },
              (error) => {
                console.error("Stories subscription failed:", error);
                setStoriesError(true);
              }
            );
            storyUnsubscribers.push(unsubscribe);
          });
        });

        if (!batches.length) setStories([]);
      },
      (error) => {
        console.error("Member Story connections could not be loaded:", error);
        setStoriesError(true);
      }
    );

    return () => {
      userUnsubscribe();
      stopStorySubscriptions();
    };
  }, [authLoading, user?.uid, reloadToken]);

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
      if (!byUser.has(key)) {
        byUser.set(key, {
          userId: key,
          userName: story.userName,
          profilePhoto: story.profilePhoto,
          firstStoryId: story.id,
          items: [],
        });
      }
      byUser.get(key).items.push(story);
    });
    return Array.from(byUser.values())
      .map((group) => {
        const items = [...group.items].sort((a, b) => expiryMillis(a.createdAt) - expiryMillis(b.createdAt));
        return { ...group, items, firstStoryId: items[0]?.id };
      })
      .sort((a, b) => expiryMillis(b.items[b.items.length - 1]?.createdAt) - expiryMillis(a.items[a.items.length - 1]?.createdAt));
  }, [stories]);

  // Keep the signed-in member's Story first, followed by each connected member.
  const currentUserId = auth.currentUser?.uid;
  const ownGroup = groups.find((group) => group.userId === currentUserId) || null;
  const otherGroups = groups.filter((group) => group.userId !== currentUserId);

  // A Story viewer session is scoped to one member. It must never flatten
  // another member's Stories into the selected member's sequence.
  const activeGroup = groups.find((group) => group.userId === activeGroupUserId) || null;
  const activeGroupStories = activeGroup?.items || [];

  const openStory = useCallback((storyId) => {
    const group = groups.find((item) => item.items.some((story) => story.id === storyId));
    if (!group) return;
    const index = group.items.findIndex((story) => story.id === storyId);
    if (index < 0) return;
    setActiveGroupUserId(group.userId);
    setActiveStoryIndex(index);
    const story = group.items[index];
    setSeenStories((previous) => previous.includes(story.id) ? previous : [...previous, story.id]);
  }, [groups]);

  const currentStory = activeStoryIndex >= 0
    ? activeGroupStories[activeStoryIndex] || null
    : null;

  // Record each Story as it becomes active. Receipts remain private to the
  // story owner and the member who viewed that specific Story.
  useEffect(() => {
    if (!currentStory) return undefined;
    const user = auth.currentUser;
    if (!user || user.uid === currentStory.userId) return undefined;
    let cancelled = false;
    const recordView = async () => {
      try {
        const viewRef = doc(db, "stories", currentStory.id, "views", user.uid);
        const existing = await getDoc(viewRef);
        if (!cancelled && !existing.exists()) {
          await setDoc(viewRef, { userId: user.uid, viewedAt: serverTimestamp() });
        }
      } catch (error) {
        console.warn("Story view receipt could not be saved:", error);
      }
    };
    recordView();
    setSeenStories((previous) => previous.includes(currentStory.id) ? previous : [...previous, currentStory.id]);
    return () => { cancelled = true; };
  }, [currentStory?.id, currentStory?.userId]);

  const nextStory = useCallback(() => {
    setActiveStoryIndex((current) =>
      current >= 0 && current < activeGroupStories.length - 1 ? current + 1 : -1
    );
  }, [activeGroupStories.length]);

  useEffect(() => {
    if (activeStoryIndex < 0) setActiveGroupUserId(null);
  }, [activeStoryIndex]);

  const previousStory = useCallback(() => {
    setActiveStoryIndex((current) => current > 0 ? current - 1 : current);
  }, []);

  const closeStory = useCallback(() => {
    setActiveStoryIndex(-1);
    setActiveGroupUserId(null);
  }, []);

  function badgeFor(story) {
    return story?.verified ? getVerificationBadge(story.badgeType) : null;
  }

  function premiumFor(story) {
    return story?.premium ? getPremiumBadge(story.premiumTier) : null;
  }

  function profileCircle(group, label, isOwn = false) {
    const latest = group?.items[group.items.length - 1];
    const isSeen = group ? group.items.every((item) => seenStories.includes(item.id)) : true;
    return (
      <div key={group?.userId || "your-story"} style={{ flex: "0 0 76px", width: "76px", color: "inherit", textAlign: "center" }}>
        <div style={{ position: "relative", width: "68px", height: "68px", margin: "0 auto" }}>
          <button
            type="button"
            onClick={() => group?.firstStoryId ? openStory(group.firstStoryId) : setShowComposer(true)}
            aria-label={label}
            style={{
              display: "flex",
              width: "68px",
              height: "68px",
              borderRadius: "50%",
              padding: "3px",
              boxSizing: "border-box",
              border: 0,
              cursor: "pointer",
              background: group && !isSeen
                ? "linear-gradient(135deg,#16a34a,#14b8a6,#eab308)"
                : "#64748b",
            }}
          >
            <span style={{ display: "grid", placeItems: "center", width: "100%", height: "100%", borderRadius: "50%", overflow: "hidden", background: "#1e293b", border: "2px solid #0f172a" }}>
              {group?.profilePhoto
                ? <img src={group.profilePhoto} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                : <strong style={{ fontSize: "23px" }}>{(group?.userName || auth.currentUser?.displayName || "Y").charAt(0).toUpperCase()}</strong>}
            </span>
          </button>
          {isOwn && (
            <button
              type="button"
              onClick={() => setShowComposer(true)}
              aria-label={t("addStory", { defaultValue: "Add to your story" })}
              style={{ position: "absolute", right: "-2px", bottom: "-2px", display: "grid", placeItems: "center", width: "25px", height: "25px", borderRadius: "50%", background: "#16a34a", color: "#fff", border: "2px solid #0f172a", fontSize: "19px", fontWeight: 700, cursor: "pointer", padding: 0 }}
            >+</button>
          )}
        </div>
        <span style={{ display: "block", marginTop: "5px", fontSize: "11px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
        {!isOwn && <span style={{ display: "block", fontSize: "10px" }}>{badgeFor(latest)} {premiumFor(latest)}</span>}
      </div>
    );
  }

  return (
    <>
      <section
        aria-label={t("stories")}
        style={{ background: "#0f172a", color: "white", padding: "12px 10px", borderRadius: "16px", marginBottom: "20px" }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px 8px" }}>
          <h3 style={{ margin: 0 }}>📸 {t("stories")}</h3>
        </div>
        <div style={{ display: "flex", gap: "12px", overflowX: "auto", padding: "4px 2px 6px", WebkitOverflowScrolling: "touch" }}>
          {profileCircle(
            ownGroup,
            t("yourStory", { defaultValue: "Your story" }),
            true
          )}
          {otherGroups.map((group) => profileCircle(
            group,
            group.userName || t("statsUser")
          ))}
        </div>
        {storiesError && (
          <div role="alert" style={{ padding: "6px 4px 0", color: "#fca5a5", fontSize: "13px" }}>
            <span>{t("storiesUnavailable", { defaultValue: "Stories are temporarily unavailable." })}</span>{" "}
            <button
              type="button"
              onClick={() => setReloadToken((value) => value + 1)}
              style={{ minHeight: "36px", padding: "6px 12px", borderRadius: "9px", border: "1px solid #475569", background: "#1e293b", color: "#fff", cursor: "pointer" }}
            >
              {t("retry", { defaultValue: "Retry" })}
            </button>
          </div>
        )}
      </section>

      {showComposer && (
        <div
          role="presentation"
          onClick={() => setShowComposer(false)}
          style={{ position: "fixed", inset: 0, zIndex: 10000, display: "flex", alignItems: "center", justifyContent: "center", padding: "16px", background: "rgba(2,6,23,.78)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("createStoryTitle")}
            onClick={(event) => event.stopPropagation()}
            style={{ width: "100%", maxWidth: "560px", maxHeight: "90dvh", overflowY: "auto", position: "relative" }}
          >
            <button type="button" onClick={() => setShowComposer(false)} aria-label={t("close")} style={{ position: "sticky", top: "8px", float: "right", zIndex: 2, width: "40px", height: "40px", border: 0, borderRadius: "50%", background: "#334155", color: "#fff", fontSize: "22px", cursor: "pointer" }}>×</button>
            <CreateStory onPublished={() => setShowComposer(false)} />
          </div>
        </div>
      )}

      {currentStory && (
        <StoryViewer
          story={currentStory}
          stories={activeGroupStories}
          onNext={nextStory}
          onPrevious={previousStory}
          onClose={closeStory}
        />
      )}
    </>
  );
}

export default StoriesSection;
