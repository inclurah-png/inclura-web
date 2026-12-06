import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { collection, deleteDoc, doc, getDoc, onSnapshot, setDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";
import { getVerificationBadge, getPremiumBadge, getVerificationMetadata } from "../config/verificationTypes";

function StoryViewer({ story, stories = [], onNext, onPrevious, onClose }) {
  const { t } = useTranslation();
  const dialogRef = useRef(null);
  const closeButtonRef = useRef(null);
  const [progress, setProgress] = useState(0);
  const [viewers, setViewers] = useState([]);
  const [storyReactions, setStoryReactions] = useState([]);
  const [myReaction, setMyReaction] = useState("");
  const [reactionBusy, setReactionBusy] = useState(false);
  const reactionOptions = [
    { emoji: "❤️", label: "Love" }, { emoji: "👍", label: "Like" },
    { emoji: "😂", label: "Laugh" }, { emoji: "🥰", label: "Adore" },
    { emoji: "🤗", label: "Hug" }, { emoji: "😮", label: "Wow" },
    { emoji: "😢", label: "Sad" }, { emoji: "👏", label: "Applause" },
    { emoji: "🔥", label: "Fire" }, { emoji: "🙏", label: "Support" },
    { emoji: "🎉", label: "Celebrate" }, { emoji: "💯", label: "Perfect" },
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

  useEffect(() => {
    if (!story || auth.currentUser?.uid !== story.userId) {
      setViewers([]);
      return undefined;
    }
    const unsubscribe = onSnapshot(collection(db, "stories", story.id, "views"), async (snapshot) => {
      const entries = await Promise.all(snapshot.docs.map(async (item) => {
        const memberId = item.data().userId || item.id;
        try {
          const profile = await getDoc(doc(db, "memberDirectory", memberId));
          const data = profile.exists() ? profile.data() : {};
          return { id: memberId, name: data.fullName || t("statsUser"), photo: data.photoURL || "" };
        } catch {
          return { id: memberId, name: t("statsUser"), photo: "" };
        }
      }));
      setViewers(entries);
    }, (error) => console.warn("Story viewers could not be loaded:", error));
    return unsubscribe;
  }, [story?.id, story?.userId, t]);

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
                  {reactionOptions.filter(({ emoji }) => storyReactions.some((item) => item.emoji === emoji)).map(({ emoji }) => emoji).join(" ")} · {storyReactions.length}
                </summary>
                <div style={{ maxHeight: "130px", overflowY: "auto", marginTop: "6px", padding: "8px", borderRadius: "10px", background: "#1e293b" }}>
                  {storyReactions.map((item) => <div key={item.id} style={{ padding: "3px 0" }}>{item.emoji} {item.id === auth.currentUser?.uid ? t("you", { defaultValue: "You" }) : item.userName || t("statsUser")}</div>)}
                </div>
              </details>
            )}
          </div>
          {isOwner ? <details style={{ display: "inline-block" }}><summary style={{ cursor: "pointer", minHeight: "28px" }}>{t("storyViews", { count: viewers.length, defaultValue: "Story views" })} · {viewers.length}</summary><div style={{ maxHeight: "120px", overflowY: "auto", marginTop: "8px", background: "#1e293b", borderRadius: "10px", padding: "8px" }}>{viewers.length ? viewers.map((viewer) => <div key={viewer.id} style={{ display: "flex", alignItems: "center", gap: "8px", padding: "4px" }}>{viewer.photo ? <img src={viewer.photo} alt="" style={{ width: "26px", height: "26px", borderRadius: "50%" }} /> : null}<span>{viewer.name}</span></div>) : t("noStoryViews", { defaultValue: "No views yet" })}</div></details> : <span>{t("storyPublishedBy", { name: story.userName || t("statsUser"), defaultValue: "Story by {{name}}" })}</span>}
        </footer>
      </div>
    </div>
  );
}

export default StoryViewer;
