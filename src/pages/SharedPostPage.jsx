import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { doc, getDoc } from "firebase/firestore";
import { useTranslation } from "react-i18next";
import LanguageSelector from "../components/LanguageSelector";
import { translateText } from "../translation/textTranslator";
import { db } from "../firebase";

function SharedPostPage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [translatedText, setTranslatedText] = useState("");
  const [translatedLanguage, setTranslatedLanguage] = useState("");
  const [isTranslated, setIsTranslated] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState("");

  useEffect(() => {
    document.title = t("shared.documentTitle");
    const description = t("shared.metaDescription");
    let meta = document.querySelector('meta[name="description"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "description";
      document.head.appendChild(meta);
    }
    meta.content = description;
  }, [t, i18n.language]);

  useEffect(() => {
    let active = true;
    async function loadSharedPost() {
      try {
        const snapshot = await getDoc(doc(db, "publicSharedPosts", id));
        if (!active) return;
        if (!snapshot.exists() || snapshot.data().active !== true) {
          setUnavailable(true);
          return;
        }
        const safeData = snapshot.data();
        setPost({
          id: snapshot.id,
          userName: safeData.userName || "Inclura member",
          text: safeData.text || "",
          imageUrl: safeData.imageUrl || "",
          videoUrl: safeData.videoUrl || "",
          imageAlt: safeData.imageAlt || "",
          sourcePostId: safeData.sourcePostId || snapshot.id,
          originalLanguage: safeData.originalLanguage || "en",
          translatedText: safeData.translatedText || {},
        });
      } catch (error) {
        console.error("Public Inclura post could not be loaded:", error);
        if (active) setUnavailable(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    if (id) loadSharedPost();
    else {
      setUnavailable(true);
      setLoading(false);
    }
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    setIsTranslated(false);
    setTranslatedText("");
    setTranslatedLanguage("");
    setTranslationError("");

    if (!post?.translatedText) return;

    const targetLanguage = String(i18n.language || "en")
      .trim()
      .toLowerCase()
      .replace(/_/g, "-");
    const cached = post.translatedText[targetLanguage];

    if (typeof cached === "string" && cached.trim()) {
      setTranslatedText(cached.trim());
      setTranslatedLanguage(targetLanguage);
      setIsTranslated(true);
    }
  }, [i18n.language, post]);

  async function handleTranslatePost() {
    if (!post?.text || translating) return;

    const targetLanguage = String(i18n.language || "en")
      .trim()
      .toLowerCase()
      .replace(/_/g, "-");

    if (isTranslated && translatedLanguage === targetLanguage) {
      setIsTranslated(false);
      return;
    }

    setTranslating(true);
    setTranslationError("");

    try {
      const result = await translateText({
        sourceId: post.sourcePostId || post.id,
        sourceType: "post",
        text: post.text,
        targetLanguage,
      });

      const nextText = result?.translatedText?.trim();
      if (!nextText) {
        throw new Error(t("translationUnavailable", {
          defaultValue: "Translation is unavailable right now.",
        }));
      }

      setTranslatedText(nextText);
      setTranslatedLanguage(targetLanguage);
      setIsTranslated(true);
    } catch (error) {
      console.error("Public Inclura post translation failed:", error);
      setTranslationError(error?.message || t("translationUnavailable", {
        defaultValue: "Translation is unavailable right now.",
      }));
    } finally {
      setTranslating(false);
    }
  }

  const pageStyle = {
    minHeight: "100vh", boxSizing: "border-box", padding: "20px 14px 36px",
    background: "radial-gradient(circle at top, #123b35 0, #071b1a 38%, #020617 78%)",
    color: "#f8fafc", fontFamily: "Arial, sans-serif"
  };
  const shellStyle = { maxWidth: "920px", margin: "0 auto" };
  const cardStyle = {
    padding: "clamp(18px, 4vw, 30px)", borderRadius: "20px",
    background: "rgba(15, 23, 42, 0.96)", border: "1px solid rgba(212,175,55,.55)",
    lineHeight: 1.65, boxShadow: "0 18px 55px rgba(0,0,0,.25)"
  };
  const primaryLink = {
    display: "inline-flex", alignItems: "center", justifyContent: "center",
    margin: "8px 10px 0 0", padding: "13px 19px", minHeight: "46px",
    boxSizing: "border-box", borderRadius: "12px", background: "#08745a",
    border: "1px solid #d4af37", color: "#fff", textDecoration: "none",
    fontWeight: 800
  };
  const secondaryLink = {
    ...primaryLink, background: "transparent", border: "1px solid #64748b"
  };
  const benefitStyle = {
    padding: "15px", borderRadius: "14px", background: "#102a2b",
    border: "1px solid #28504a"
  };

  return (
    <main style={pageStyle}>
      <div style={shellStyle}>
        <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "12px", marginBottom: "22px" }}>
          <Link to="/" aria-label={t("shared.homeLabel")} style={{ color: "#f5d76e", textDecoration: "none", fontWeight: 900, fontSize: "1.25rem", letterSpacing: ".08em" }}>
            INCLURA
          </Link>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <span style={{ color: "#cbd5e1", fontSize: ".9rem" }}>{t("shared.tagline")}</span>
            <LanguageSelector />
          </div>
        </header>

        <section style={cardStyle} aria-live="polite">
          {loading ? (
            <p role="status">{t("shared.loading")}</p>
          ) : unavailable ? (
            <>
              <p style={{ color: "#f5d76e", fontWeight: 800 }}>{t("shared.unavailableEyebrow")}</p>
              <h1>{t("shared.unavailableTitle")}</h1>
              <p>{t("shared.unavailableDescription")}</p>
              <Link to="/signup" style={primaryLink}>{t("shared.joinFree")}</Link>
              <Link to="/" style={secondaryLink}>{t("shared.explore")}</Link>
            </>
          ) : (
            <>
              <div style={{ maxWidth: "760px", margin: "0 auto 24px", textAlign: "center" }}>
                <p style={{ color: "#86efac", fontWeight: 800, letterSpacing: ".06em", marginBottom: "8px" }}>{t("shared.viewingEyebrow")}</p>
                <h1 style={{ fontSize: "clamp(2rem, 6vw, 3.25rem)", lineHeight: 1.12, margin: "8px 0 12px" }}>
                  {t("shared.heroTitle")}
                </h1>
                <p style={{ color: "#dbeafe", fontSize: "1.08rem", margin: "0 auto 12px", maxWidth: "680px" }}>
                  {t("shared.heroDescription")}
                </p>
                <div>
                  <Link to="/signup" style={primaryLink}>{t("shared.joinFree")}</Link>
                  <Link to="/login" style={secondaryLink}>{t("shared.alreadyMember")}</Link>
                </div>
                <p style={{ color: "#94a3b8", fontSize: ".82rem", marginTop: "10px" }}>{t("shared.welcome")}</p>
              </div>

              <article style={{ maxWidth: "760px", margin: "0 auto", padding: "18px", borderRadius: "16px", background: "#071522", border: "1px solid #334155" }}>
                <p style={{ color: "#86efac", fontWeight: 700, marginTop: 0 }}>{t("shared.sharedFrom")}</p>
                <h2 style={{ fontSize: "1.2rem", margin: "4px 0 10px" }}>{post.userName}</h2>
                {post.text && (
                  <>
                    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                      {isTranslated && translatedText ? translatedText : post.text}
                    </p>
                    <button
                      type="button"
                      onClick={handleTranslatePost}
                      disabled={translating}
                      aria-label={isTranslated ? t("showOriginal") : t("translatePost")}
                      style={{
                        minHeight: "44px",
                        padding: "10px 14px",
                        borderRadius: "10px",
                        border: "1px solid #d4af37",
                        background: "#064e3b",
                        color: "#fff",
                        cursor: translating ? "wait" : "pointer",
                      }}
                    >
                      {translating
                        ? t("translating", { defaultValue: "Translating…" })
                        : isTranslated
                          ? t("showOriginal", { defaultValue: "Show original" })
                          : t("translatePost", { defaultValue: "Translate post" })}
                    </button>
                    {translationError && (
                      <p role="alert" style={{ color: "#fca5a5" }}>{translationError}</p>
                    )}
                    {isTranslated && (
                      <p role="status" style={{ color: "#94a3b8", fontSize: ".85rem" }}>
                        {t("translated", { defaultValue: "Translated" })} · {translatedLanguage}
                      </p>
                    )}
                  </>
                )}
                {post.imageUrl && (
                  <img src={post.imageUrl} alt={post.imageAlt || String(post.text || "").slice(0, 300) || t("shared.imageAlt")}
                    loading="lazy" style={{ display: "block", width: "100%", maxHeight: "680px",
                      objectFit: "contain", borderRadius: "14px", marginTop: "16px", background: "#020617" }} />
                )}
                {post.videoUrl && (
                  <>
                  <video controls playsInline preload="metadata" aria-label={t("feed.videoSharedBy", { author: post.userName || t("reelsFeed.fallbackAuthor") })} style={{ display: "block", width: "100%",
                    maxHeight: "680px", borderRadius: "14px", marginTop: "16px", background: "#020617" }}>
                    <source src={post.videoUrl} type="video/mp4" />
                    {typeof post.captionsUrl === "string" && post.captionsUrl.trim() && (
                      <track
                        kind="captions"
                        src={post.captionsUrl}
                        srcLang={post.captionsLanguage || "en"}
                        label={post.captionsLabel || t("feed.captions")}
                        default
                      />
                    )}
                    {t("shared.videoUnsupported")}
                  </video>
                  {!post.captionsUrl && (
                    <p role="note" style={{ color: "#fde68a", fontSize: "13px", lineHeight: 1.5 }}>
                      {t("feed.captionsUnavailable")}
                    </p>
                  )}
                  </>
                )}
              </article>

              <section style={{ marginTop: "28px" }} aria-labelledby="why-inclura">
                <div style={{ textAlign: "center", maxWidth: "700px", margin: "0 auto 18px" }}>
                  <h2 id="why-inclura" style={{ color: "#f5d76e", fontSize: "1.7rem", marginBottom: "8px" }}>{t("shared.whyTitle")}</h2>
                  <p style={{ color: "#cbd5e1", marginTop: 0 }}>{t("shared.whyDescription")}</p>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))", gap: "12px" }}>
                  <div style={benefitStyle}>
                    <h3 style={{ color: "#86efac", margin: "0 0 6px" }}>{t("shared.inclusionTitle")}</h3>
                    <p style={{ margin: 0, color: "#dbeafe" }}>{t("shared.inclusionDescription")}</p>
                  </div>
                  <div style={benefitStyle}>
                    <h3 style={{ color: "#86efac", margin: "0 0 6px" }}>{t("shared.accessibilityTitle")}</h3>
                    <p style={{ margin: 0, color: "#dbeafe" }}>{t("shared.accessibilityDescription")}</p>
                  </div>
                  <div style={benefitStyle}>
                    <h3 style={{ color: "#86efac", margin: "0 0 6px" }}>{t("shared.languagesTitle")}</h3>
                    <p style={{ margin: 0, color: "#dbeafe" }}>{t("shared.languagesDescription")}</p>
                  </div>
                  <div style={benefitStyle}>
                    <h3 style={{ color: "#86efac", margin: "0 0 6px" }}>{t("shared.growTitle")}</h3>
                    <p style={{ margin: 0, color: "#dbeafe" }}>{t("shared.growDescription")}</p>
                  </div>
                </div>
              </section>

              <section style={{ textAlign: "center", marginTop: "28px", padding: "22px 12px 4px", borderTop: "1px solid #334155" }}>
                <h2 style={{ fontSize: "1.65rem", margin: "0 0 8px" }}>{t("shared.ctaTitle")}</h2>
                <p style={{ color: "#cbd5e1", maxWidth: "620px", margin: "0 auto 10px" }}>{t("shared.ctaDescription")}</p>
                <Link to="/signup" style={primaryLink}>{t("shared.joinFree")}</Link>
                <Link to="/login" style={secondaryLink}>{t("shared.signIn")}</Link>
              </section>
            </>
          )}
        </section>

        <footer style={{ textAlign: "center", color: "#94a3b8", fontSize: ".82rem", lineHeight: 1.6, marginTop: "16px" }}>
          {t("shared.privacyNotice")}
        </footer>
      </div>
    </main>
  );
}

export default SharedPostPage;
