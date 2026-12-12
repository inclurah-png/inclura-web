import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { collection, deleteDoc, doc, documentId, getCountFromServer, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, startAfter, where } from "firebase/firestore";
import { auth, db } from "../firebase";
import { getVerificationBadge, getPremiumBadge, getVerificationMetadata } from "../config/verificationTypes";

function StoryViewer({ story, stories = [], onNext, onPrevious, onClose }) {
  const { t } = useTranslation();
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const activeStoryIdRef = useRef(story?.id);
  activeStoryIdRef.current = story?.id;
  const [progress, setProgress] = useState(0);
  const [viewers, setViewers] = useState([]);
  const [viewerCount, setViewerCount] = useState(0);
  const [viewersCursor, setViewersCursor] = useState(null);
  const [hasMoreViewers, setHasMoreViewers] = useState(false);
  const [viewersLoading, setViewersLoading] = useState(false);
  const [storyReactions, setStoryReactions] = useState([]);
  const [reactionCount, setReactionCount] = useState(0);
  const [myReaction, setMyReaction] = useState("");
  const [reactionBusy, setReactionBusy] = useState(false);
  const [reactionBurst, setReactionBurst] = useState("");
  const reactionOptions = [
    { emoji: "❤️", label: "Love" }, { emoji: "👍", label: "Like" },
    { emoji: "😂", label: "Laugh" }, { emoji: "🥰", label: "Adore" },
    { emoji: "🤗", label: "Hug" }, { emoji: "😮", label: "Wow" },
    { emoji: "😢", label: "Sad" }, { emoji: "👏", label: "Applause" },
    { emoji: "🔥", label: "Fire" }, { emoji: "🙏", label: "Support" },
    { emoji: "🎉", label: "Celebrate" }, { emoji: "💯", label: "Perfect" },
    { emoji: "🌹", label: "Rose" }, { emoji: "🌸", label: "Blossom" },
    { emoji: "🌻", label: "Sunflower" }, { emoji: "🌷", label: "Tulip" },
    { emoji: "💐", label: "Bouquet" }, { emoji: "🪷", label: "Lotus" },
    { emoji: "🫶", label: "Heart hands" }, { emoji: "✨", label: "Sparkles" },
    { emoji: "🥳", label: "Party" },
  ];

  useEffect(() => {
    if (!story) return undefined;
    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();
    const handleKeys = (event) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key === "ArrowRight") { event.preventDefault(); onNext(); }
      if (event.key === "ArrowLeft") { event.preventDefault(); onPrevious(); }
      if (event.key !== "Tab") return;
      const items = Array.from(dialogRef.current?.querySelectorAll('button, a[href], video[controls], [tabindex]:not([tabindex="-1"])') || []).filter((item) => !item.disabled);
      if (!items.length) { event.preventDefault(); return; }
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items[items.length - 1].focus(); }
      else if (!event.shiftKey && document.activeElement === items[items.length - 1]) { event.preventDefault(); items[0].focus(); }
    };
    window.addEventListener("keydown", handleKeys);
    return () => {
      window.removeEventListener("keydown", handleKeys);
      if (previousFocus?.focus) previousFocus.focus();
    };
  }, [story?.id, onClose, onNext, onPrevious]);

  useEffect(() => {
    setProgress(0);
    if (!story || story.storyType === "video") return undefined;
    const started = Date.now();
    const duration = 6000;
    const timer = window.setInterval(() => {
      const value = Math.min(100, ((Date.now() - started) / duration) * 100);
      setProgress(value);
      if (value >= 100) {
        window.clearInterval(timer);
        onNext();
      }
    }, 80);
    return () => window.clearInterval(timer);
  }, [story?.id, story?.storyType, onNext]);

  // Owner viewer list: count all receipts server-side, but retrieve profile rows
  // in 30-item pages. Profile documents are fetched in bounded document-ID
  // batches rather than one network request per viewer.
  useEffect(() => {
    let active = true;
    setViewers([]);
    setViewerCount(0);
    setViewersCursor(null);
    setHasMoreViewers(false);
    if (!story || auth.currentUser?.uid !== story.userId) {
      setViewersLoading(false);
      return () => { active = false; };
    }

    const viewsRef = collection(db, "stories", story.id, "views");
    setViewersLoading(true);
    Promise.all([
      getCountFromServer(viewsRef),
      getDocs(query(viewsRef, orderBy("viewedAt", "desc"), limit(30))),
    ]).then(async ([countSnapshot, pageSnapshot]) => {
      const memberIds = [...new Set(pageSnapshot.docs.map((item) => item.data().userId || item.id))];
      const profiles = new Map();
      for (let index = 0; index < memberIds.length; index += 30) {
        const batch = memberIds.slice(index, index + 30);
        if (!batch.length) continue;
        const profileSnapshot = await getDocs(query(
          collection(db, "memberDirectory"),
          where("discoverable", "==", true),
          where(documentId(), "in", batch)
        ));
        profileSnapshot.docs.forEach((profileDoc) => profiles.set(profileDoc.id, profileDoc.data()));
      }
      if (!active) return;
      setViewerCount(countSnapshot.data().count);
      setViewers(pageSnapshot.docs.map((item) => {
        const memberId = item.data().userId || item.id;
        const profile = profiles.get(memberId) || {};
        return { id: memberId, name: profile.fullName || t("statsUser"), photo: profile.photoURL || "" };
      }));
      setViewersCursor(pageSnapshot.docs[pageSnapshot.docs.length - 1] || null);
      setHasMoreViewers(pageSnapshot.size === 30);
    }).catch((error) => {
      console.warn("Story viewers could not be loaded:", error);
    }).finally(() => {
      if (active) setViewersLoading(false);
    });
    return () => { active = false; };
  }, [story?.id, story?.userId, t]);

  const loadMoreViewers = useCallback(async () => {
    if (!story || auth.currentUser?.uid !== story.userId || !viewersCursor || !hasMoreViewers || viewersLoading) return;
    setViewersLoading(true);
    try {
      const pageSnapshot = await getDocs(query(
        collection(db, "stories", story.id, "views"),
        orderBy("viewedAt", "desc"),
        startAfter(viewersCursor),
        limit(30)
      ));
      const memberIds = [...new Set(pageSnapshot.docs.map((item) => item.data().userId || item.id))];
      const profiles = new Map();
      for (let index = 0; index < memberIds.length; index += 30) {
        const batch = memberIds.slice(index, index + 30);
        const profileSnapshot = await getDocs(query(
          collection(db, "memberDirectory"),
          where("discoverable", "==", true),
          where(documentId(), "in", batch)
        ));
        profileSnapshot.docs.forEach((profileDoc) => profiles.set(profileDoc.id, profileDoc.data()));
      }
      if (activeStoryIdRef.current !== story.id) return;
      const entries = pageSnapshot.docs.map((item) => {
        const memberId = item.data().userId || item.id;
        const profile = profiles.get(memberId) || {};
        return { id: memberId, name: profile.fullName || t("statsUser"), photo: profile.photoURL || "" };
      });
      setViewers((current) => {
        const existing = new Set(current.map((item) => item.id));
        return [...current, ...entries.filter((item) => !existing.has(item.id))];
      });
      setViewersCursor(pageSnapshot.docs[pageSnapshot.docs.length - 1] || viewersCursor);
      setHasMoreViewers(pageSnapshot.size === 30);
    } catch (error) {
      console.warn("Additional story viewers could not be loaded:", error);
    } finally {
      setViewersLoading(false);
    }
  }, [story?.id, story?.userId, viewersCursor, hasMoreViewers, viewersLoading, t]);

  // Keep reaction rendering bounded while retaining a true server-side total.
  useEffect(() => {
    if (!story) return undefined;
    let active = true;
    setStoryReactions([]);
    setReactionCount(0);
    setMyReaction("");
    const reactionsRef = collection(db, "stories", story.id, "reactions");
    const unsubscribe = onSnapshot(
      query(reactionsRef, orderBy("reactedAt", "desc"), limit(30)),
      (snapshot) => setStoryReactions(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))),
      (error) => console.warn("Story reactions could not be loaded:", error)
    );
    getCountFromServer(reactionsRef)
      .then((snapshot) => { if (active) setReactionCount(snapshot.data().count); })
      .catch((error) => console.warn("Story reaction count could not be loaded:", error));
    const user = auth.currentUser;
    if (user) {
      getDoc(doc(db, "stories", story.id, "reactions", user.uid))
        .then((snapshot) => {
          if (active && snapshot.exists()) setMyReaction(snapshot.data().emoji || "");
        })
        .catch((error) => console.warn("Your story reaction could not be loaded:", error));
    }
    return () => { active = false; unsubscribe(); };
  }, [story?.id]);

  const chooseReaction = useCallback(async (emoji) => {
    const user = auth.currentUser;
    if (!user || !story || reactionBusy) return;
    setReactionBusy(true);
    setReactionBurst(emoji);
    window.setTimeout(() => setReactionBurst(""), 1300);
    const reactionRef = doc(db, "stories", story.id, "reactions", user.uid);
    try {
      if (myReaction === emoji) {
        await deleteDoc(reactionRef);
        setMyReaction("");
      } else {
        await setDoc(reactionRef, {
          userId: user.uid,
          emoji,
          userName: user.displayName || story.userName || "",
          reactedAt: serverTimestamp(),
        }, { merge: true });
        setMyReaction(emoji);
      }
      const updatedCount = await getCountFromServer(collection(db, "stories", story.id, "reactions"));
      setReactionCount(updatedCount.data().count);
    } catch (error) {
      console.warn("Story reaction could not be saved:", error);
    } finally {
      setReactionBusy(false);
    }
  }, [story?.id, story?.userName, myReaction, reactionBusy]);

  if (!story) return null;

  const badge = story.verified ? getVerificationBadge(story.badgeType) : null;
  const premiumBadge = story.premium ? getPremiumBadge(story.premiumTier) : null;
  const verificationMeta = story.verified ? getVerificationMetadata(story.badgeType) : null;
  const isOwner = auth.currentUser?.uid === story.userId;
  const ownerStories = stories.filter((item) => item.userId === story.userId);
  const localIndex = Math.max(0, ownerStories.findIndex((item) => item.id === story.id));
  const isHighContrast = story.accessibility?.highContrast;
  const isLargeText = story.accessibility?.largeText;

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#020617", color: "white", display: "flex", justifyContent: "center", alignItems: "stretch" }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={t("stories")} onClick={(event) => event.stopPropagation()} style={{ position: "relative", width: "100%", maxWidth: "520px", minHeight: "100dvh", background: isHighContrast ? "#000" : "#0f172a", display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {reactionBurst && document.documentElement.getAttribute("data-inclura-reduced-motion") !== "true" && <div key={story.id + reactionBurst} aria-hidden="true" className="inclura-story-reaction-burst">{reactionBurst}</div>}
        <div style={{ display: "flex", gap: "4px", padding: "12px 12px 8px", position: "absolute", top: 0, left: 0, right: 0, zIndex: 3 }}>
          {ownerStories.map((item, index) => <span key={item.id} style={{ height: "3px", flex: 1, borderRadius: "4px", background: index < localIndex ? "#fff" : index === localIndex ? "rgba(255,255,255,.35)" : "rgba(255,255,255,.3)", overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: index < localIndex ? "100%" : index === localIndex ? `${progress}%` : "0%", background: "#fff" }} /></span>)}
        </div>
        <header style={{ position: "absolute", top: "24px", left: 0, right: 0, zIndex: 3, display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", background: "linear-gradient(rgba(0,0,0,.55),transparent)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
            {story.profilePhoto && <img src={story.profilePhoto} alt="" style={{ width: "38px", height: "38px", borderRadius: "50%", objectFit: "cover" }} />}
            <div style={{ minWidth: 0 }}>
              <strong>{story.userName || t("statsUser")}</strong>
              {story.verified && <div style={{ fontSize: "11px", color: "#86efac" }}>{badge} {verificationMeta ? `· ${t("statsTrustLevel")} ${verificationMeta.trustLevel}` : ""}</div>}
              {story.premium && <div style={{ fontSize: "11px", color: "#facc15" }}>{premiumBadge}</div>}
            </div>
          </div>
          <button ref={closeButtonRef} type="button" onClick={onClose} aria-label={t("close")} style={{ background: "rgba(15,23,42,.8)", color: "white", border: 0, borderRadius: "50%", width: "44px", height: "44px", fontSize: "22px", cursor: "pointer" }}>×</button>
        </header>
        <button type="button" aria-label={t("previousStory", { defaultValue: "Previous story" })} onClick={onPrevious} style={{ position: "absolute", zIndex: 2, left: 0, top: "50%", transform: "translateY(-50%)", width: "22%", height: "55%", background: "transparent", border: 0, color: "white", cursor: "pointer" }} />
        <button type="button" aria-label={t("nextStory", { defaultValue: "Next story" })} onClick={onNext} style={{ position: "absolute", zIndex: 2, right: 0, top: "50%", transform: "translateY(-50%)", width: "22%", height: "55%", background: "transparent", border: 0, color: "white", cursor: "pointer" }} />
        <main style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "72px 12px 76px", minHeight: 0 }}>
          {story.storyType === "text" && <div style={{ width: "100%", textAlign: "center", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: isLargeText ? "30px" : "24px", fontWeight: 700, lineHeight: 1.5, padding: "24px" }}>{story.storyText}</div>}
          {story.storyType === "image" && (story.storyUrl || story.mediaUrl) && <img src={story.storyUrl || story.mediaUrl} alt={story.storyText || t("storyImageAlt")} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", borderRadius: "10px" }} />}
          {story.storyType === "video" && story.storyUrl && <video key={story.id} src={story.storyUrl} controls autoPlay playsInline onTimeUpdate={(event) => { const video = event.currentTarget; if (Number.isFinite(video.duration) && video.duration > 0) setProgress(Math.min(100, (video.currentTime / video.duration) * 100)); }} onEnded={onNext} aria-label={t("videoStory")} style={{ width: "100%", maxHeight: "100%", objectFit: "contain", background: "#000" }} />}
        </main>
        {story.storyText && story.storyType !== "text" && <p style={{ position: "absolute", bottom: isOwner ? "92px" : "132px", left: "18px", right: "18px", zIndex: 3, textAlign: "center", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: isLargeText ? "20px" : "15px", textShadow: "0 1px 5px #000" }}>{story.storyText}</p>}
        <footer style={{ position: "absolute", bottom: 0, left: 0, right: 0, zIndex: 3, padding: "12px 16px", background: "linear-gradient(transparent,rgba(0,0,0,.65))", fontSize: "13px" }}>
          {story.accessibility?.highContrast && <span>🎨 {t("highContrast")} · </span>}
          {story.accessibility?.largeText && <span>🔠 {t("largeText")} · </span>}
          <div aria-label="React to this story" style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", marginBottom: "10px" }}>
            {!isOwner && reactionOptions.map(({ emoji, label }) => (
              <button key={emoji} type="button" disabled={reactionBusy} onClick={() => chooseReaction(emoji)} aria-label={label} aria-pressed={myReaction === emoji} title={label}
                style={{ minWidth: "34px", minHeight: "34px", padding: "4px 7px", borderRadius: "18px", border: myReaction === emoji ? "2px solid #34d399" : "1px solid rgba(255,255,255,.28)", background: myReaction === emoji ? "rgba(16,185,129,.28)" : "rgba(15,23,42,.8)", color: "#fff", fontSize: "20px", cursor: reactionBusy ? "wait" : "pointer" }}>
                {emoji}
              </button>
            ))}
            {storyReactions.length > 0 && (
              <details style={{ display: "inline-block" }}>
                <summary style={{ cursor: "pointer", padding: "6px 9px", borderRadius: "16px", background: "rgba(15,23,42,.85)", listStyle: "none" }}>
                  {reactionOptions.filter(({ emoji }) => storyReactions.some((item) => item.emoji === emoji)).map(({ emoji }) => emoji).join(" ")} · {reactionCount}
                </summary>
                <div style={{ maxHeight: "130px", overflowY: "auto", marginTop: "6px", padding: "8px", borderRadius: "10px", background: "#1e293b" }}>
                  {storyReactions.map((item) => <div key={item.id} style={{ padding: "3px 0" }}>{item.emoji} {item.id === auth.currentUser?.uid ? t("you", { defaultValue: "You" }) : item.userName || t("statsUser")}</div>)}
                </div>
              </details>
            )}
          </div>
          {isOwner ? <details style={{ display: "inline-block" }}><summary style={{ cursor: "pointer", minHeight: "28px" }}>{t("storyViews", { count: viewerCount, defaultValue: "Story views" })} · {viewerCount}</summary><div style={{ maxHeight: "150px", overflowY: "auto", marginTop: "8px", background: "#1e293b", borderRadius: "10px", padding: "8px" }}>{viewers.length ? viewers.map((viewer) => <div key={viewer.id} style={{ display: "flex", alignItems: "center", gap: "8px", padding: "4px" }}>{viewer.photo ? <img src={viewer.photo} alt="" style={{ width: "26px", height: "26px", borderRadius: "50%" }} /> : null}<span>{viewer.name}</span></div>) : t("noStoryViews", { defaultValue: "No views yet" })}{hasMoreViewers && <button type="button" onClick={loadMoreViewers} disabled={viewersLoading} style={{ minHeight: "36px", marginTop: "8px" }}>{viewersLoading ? t("loading") : t("loadMore", { defaultValue: "Load more viewers" })}</button>}</div></details> : <span>{t("storyPublishedBy", { name: story.userName || t("statsUser"), defaultValue: "Story by {{name}}" })}</span>}
        </footer>
      </div>
    </div>
  );
}

export default StoryViewer;
