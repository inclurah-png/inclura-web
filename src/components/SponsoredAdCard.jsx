import { useEffect, useRef, useState } from "react";
import { auth } from "../firebase";
import {
  SPONSORED_AD_MINIMUM_VIEW_DURATION_MS,
  SPONSORED_AD_MINIMUM_VIEW_RATIO,
  isSponsoredAdEventAccepted,
} from "../utils/sponsoredAdImpression";

let ifseApiBasePromise;

async function getIFSEApiBaseUrl() {
  if (!ifseApiBasePromise) {
    ifseApiBasePromise = (async () => {
      const response = await fetch("/api/checkout-config", { cache: "no-store" });
      const config = await response.json().catch(() => ({}));
      const apiBaseUrl = String(config?.apiBaseUrl || "").trim().replace(/\/+$/, "");
      if (!response.ok || !apiBaseUrl) {
        throw new Error("The IFSE advertising backend is not configured for this deployment.");
      }
      return apiBaseUrl;
    })().catch((error) => {
      ifseApiBasePromise = null;
      throw error;
    });
  }
  return ifseApiBasePromise;
}

function SponsoredAdCard({ ad, onHidden, fontScale = 1, highContrast = false }) {
  const cardRef = useRef(null);
  const impressionSent = useRef("");
  const impressionInFlight = useRef(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("Misleading or deceptive");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function isAdWithinSchedule() {
    return Number.isFinite(ad?.expiresAtMonotonic)
      && ad.expiresAtMonotonic > performance.now();
  }

  async function sendEvent(eventType) {
    const user = auth.currentUser;
    if (!user || !ad?.id || !isAdWithinSchedule()) return false;
    try {
      const token = await user.getIdToken();
      const response = await fetch((await getIFSEApiBaseUrl()) + "/api/advertisements/" + encodeURIComponent(ad.id) + "/events", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ eventType }),
      });
      const result = await response.json().catch(() => ({}));
      if (!isSponsoredAdEventAccepted({ httpOk: response.ok, payload: result })) {
        throw new Error(result?.message || "Sponsored post event request failed.");
      }
      return true;
    } catch (error) {
      console.warn("Sponsored post event was not recorded:", error?.message || error);
      return false;
    }
  }

  useEffect(() => {
    if (!cardRef.current || impressionSent.current === ad?.id) return undefined;
    let observer;
    let dwellTimer = null;
    let visibleSince = null;
    let isIntersecting = false;

    const cancelDwell = () => {
      if (dwellTimer !== null) {
        window.clearTimeout(dwellTimer);
        dwellTimer = null;
      }
      visibleSince = null;
    };

    const scheduleQualifiedImpression = () => {
      if (
        !isIntersecting
        || document.visibilityState !== "visible"
        || impressionSent.current === ad?.id
        || dwellTimer !== null
      ) return;

      visibleSince = performance.now();
      dwellTimer = window.setTimeout(() => {
        dwellTimer = null;
        const elapsedMs = visibleSince === null ? 0 : performance.now() - visibleSince;
        visibleSince = null;
        if (
          !isIntersecting
          || document.visibilityState !== "visible"
          || elapsedMs < SPONSORED_AD_MINIMUM_VIEW_DURATION_MS
          || impressionSent.current === ad?.id
        ) return;

        if (impressionInFlight.current) return;
        impressionInFlight.current = true;
        void sendEvent("impression").then((accepted) => {
          if (accepted) impressionSent.current = ad?.id || "";
        }).finally(() => {
          impressionInFlight.current = false;
        });
      }, SPONSORED_AD_MINIMUM_VIEW_DURATION_MS);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        cancelDwell();
        return;
      }
      scheduleQualifiedImpression();
    };

    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver((entries) => {
        const entry = entries.find((item) => item.target === cardRef.current);
        if (!entry) return;
        isIntersecting = entry.isIntersecting
          && entry.intersectionRatio >= SPONSORED_AD_MINIMUM_VIEW_RATIO;
        if (isIntersecting) scheduleQualifiedImpression();
        else cancelDwell();
      }, { threshold: [SPONSORED_AD_MINIMUM_VIEW_RATIO] });
      observer.observe(cardRef.current);
    } else {
      // Older browsers cannot report element visibility; still require the tab
      // to remain foregrounded for the full dwell interval.
      isIntersecting = true;
      scheduleQualifiedImpression();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      cancelDwell();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ad?.id]);

  async function hideAd() {
    const user = auth.currentUser;
    if (!user || busy) return;
    setBusy(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch((await getIFSEApiBaseUrl()) + "/api/advertisements/" + encodeURIComponent(ad.id) + "/hide", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok) throw new Error("Hide request failed.");
      onHidden?.(ad.id);
    } catch (error) {
      setMessage("This sponsored post could not be hidden. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function reportAd() {
    const user = auth.currentUser;
    if (!user || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const token = await user.getIdToken();
      const response = await fetch((await getIFSEApiBaseUrl()) + "/api/advertisements/" + encodeURIComponent(ad.id) + "/report", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reportReason }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.message || "Report failed.");
      setReportOpen(false);
      setMessage("Thanks. Your report has been sent for review.");
    } catch (error) {
      setMessage(error?.message || "Your report could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  function openAdvertiserLink() {
    if (!ad?.ctaUrl || !isAdWithinSchedule()) return;
    window.open(ad.ctaUrl, "_blank", "noopener,noreferrer");
    void sendEvent("click");
  }

  return (
    <article
      ref={cardRef}
      aria-label={`Sponsored post from ${ad.advertiserName || "Inclura advertiser"}: ${ad.title || "Advertisement"}`}
      style={{
        background: highContrast ? "#000000" : "#102b2a",
        color: highContrast ? "#ffffff" : "#f8fafc",
        border: highContrast ? "2px solid #ffffff" : "1px solid #0f766e",
        borderRadius: "22px",
        padding: "20px",
        marginBottom: "20px",
        boxShadow: "0 10px 28px rgba(0,0,0,.18)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ background: highContrast ? "#ffffff" : "#d4af37", color: "#10201e", borderRadius: "999px", padding: "4px 10px", fontWeight: 800, fontSize: "12px" }}>Sponsored</span>
        <span style={{ color: "#99f6e4", fontSize: "13px" }}>{ad.advertiserName || "Inclura advertiser"}</span>
      </div>
      <h3 style={{ margin: "14px 0 8px", fontSize: `${Math.max(1, Number(fontScale) || 1) * 19}px` }}>{ad.title}</h3>
      {ad.type === "image" && ad.creativeUrl && (
        <img src={ad.creativeUrl} alt={ad.title || "Sponsored advertisement"} loading="lazy" style={{ width: "100%", maxHeight: "440px", objectFit: "contain", borderRadius: "14px", background: "#020617" }} />
      )}
      {ad.type === "video" && ad.creativeUrl && (
        <video controls playsInline preload="metadata" aria-label={ad.title || "Sponsored video"} style={{ width: "100%", maxHeight: "440px", borderRadius: "14px", background: "#020617" }}>
          <source src={ad.creativeUrl} />
        </video>
      )}
      <p style={{ color: highContrast ? "#ffffff" : "#d1fae5", lineHeight: 1.65, whiteSpace: "pre-wrap", fontSize: `${Math.max(1, Number(fontScale) || 1) * 16}px` }}>{ad.description}</p>
      {ad.ctaUrl && (
        <button type="button" onClick={openAdvertiserLink} style={{ background: "#d4af37", color: "#10201e", border: 0, borderRadius: "11px", padding: "11px 17px", fontWeight: 800, cursor: "pointer", minHeight: "44px" }}>
          {ad.ctaLabel || "Learn more"}
        </button>
      )}
      <div style={{ display: "flex", gap: "14px", flexWrap: "wrap", marginTop: "16px" }}>
        <button type="button" onClick={hideAd} disabled={busy} style={quietButton}>Hide this ad</button>
        <button type="button" onClick={() => setReportOpen((value) => !value)} disabled={busy} style={quietButton}>Report ad</button>
      </div>
      {reportOpen && (
        <div style={{ marginTop: "12px", padding: "12px", borderRadius: "12px", background: "#0f172a" }}>
          <label style={{ display: "block", marginBottom: "8px" }} htmlFor={"ad-report-" + ad.id}>Why are you reporting this advert?</label>
          <select id={"ad-report-" + ad.id} value={reportReason} onChange={(event) => setReportReason(event.target.value)} style={{ ...quietButton, width: "100%", minHeight: "44px" }}>
            <option>Misleading or deceptive</option>
            <option>Inappropriate or offensive</option>
            <option>Scam or suspicious offer</option>
            <option>Irrelevant or repetitive</option>
            <option>Other</option>
          </select>
          <button type="button" onClick={reportAd} disabled={busy} style={{ ...quietButton, marginTop: "10px" }}>{busy ? "Sending..." : "Submit report"}</button>
        </div>
      )}
      {message && <p role="status" style={{ color: "#ccfbf1", fontSize: "13px", marginBottom: 0 }}>{message}</p>}
    </article>
  );
}

const quietButton = {
  color: "#e2e8f0",
  background: "#1e293b",
  border: "1px solid #475569",
  borderRadius: "9px",
  padding: "9px 12px",
  cursor: "pointer",
  minHeight: "40px",
};

export default SponsoredAdCard;
