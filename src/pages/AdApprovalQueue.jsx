import { useEffect, useState } from "react";
import { collection, doc, getDocs, orderBy, query, updateDoc } from "firebase/firestore";
import { getIdTokenResult } from "firebase/auth";
import DashboardLayout from "../components/DashboardLayout";
import { auth, db } from "../firebase";

const IFSE_API_BASE = "https://inclura-ifse-backend.onrender.com";

function AdApprovalQueue() {
  const [checkingAccess, setCheckingAccess] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState("");
  const [ads, setAds] = useState([]);
  const [reports, setReports] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [loading, setLoading] = useState(false);
  const [rates, setRates] = useState({});
  const [savingAdId, setSavingAdId] = useState("");
  const [actionFeedback, setActionFeedback] = useState({});

  async function loadAds() {
    setLoading(true);
    try {
      const [snapshot, reportSnapshot, appealSnapshot] = await Promise.all([
        getDocs(query(collection(db, "advertisements"), orderBy("createdAt", "desc"))),
        getDocs(query(collection(db, "adReports"), orderBy("createdAt", "desc"))),
        getDocs(query(collection(db, "advertisementAppeals"), orderBy("createdAt", "desc"))),
      ]);
      const items = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
      setAds(items);
      setReports(reportSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setAppeals(appealSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setRates((previous) => {
        const next = { ...previous };
        items.forEach((ad) => {
          if (!next[ad.id]) {
            next[ad.id] = {
              cpmUsd: String(ad.cpmUsd ?? ""),
              cpcUsd: String(ad.cpcUsd ?? ""),
              dailyBudgetUsd: String(ad.dailyBudgetUsd ?? ""),
              maxImpressions: String(ad.maxImpressions ?? ""),
            };
          }
        });
        return next;
      });
      setError("");
    } catch (loadError) {
      console.error("Advertisement queue load failed:", loadError);
      setError("Advertisement records could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const user = auth.currentUser;
        if (!user) {
          if (active) setError("Please sign in with an administrator account.");
          return;
        }
        const token = await getIdTokenResult(user, true);
        if (token.claims.admin !== true) {
          if (active) setError("Access denied. Administrator permission is required.");
          return;
        }
        if (active) {
          setIsAdmin(true);
          await loadAds();
        }
      } catch (accessError) {
        console.error("Ad approval access failed:", accessError);
        if (active) setError("Unable to verify administrator access or load advertisements.");
      } finally {
        if (active) setCheckingAccess(false);
      }
    })();
    return () => { active = false; };
  }, []);

  function updateRate(adId, field, value) {
    setRates((previous) => ({
      ...previous,
      [adId]: { ...(previous[adId] || {}), [field]: value },
    }));
  }

  async function setStatus(ad, status) {
    if (savingAdId) return;
    setSavingAdId(ad.id);
    setActionFeedback((previous) => ({ ...previous, [ad.id]: status === "rejected" ? "Sending rejection…" : "Saving moderation decision…" }));
    setError("");
    const current = rates[ad.id] || {};
    const cpmUsd = Number(current.cpmUsd || 0);
    const cpcUsd = Number(current.cpcUsd || 0);
    const dailyBudgetUsd = Number(current.dailyBudgetUsd || 0);
    const maxImpressions = Number(current.maxImpressions || 0);
    const packageCampaign = ["small", "local", "regional"].includes(ad.packageId);
    if (status === "approved") {
      const start = ad.startAt?.toDate?.();
      const end = ad.endAt?.toDate?.();
      if (ad.type !== "text" && !String(ad.creativeUrl || "").startsWith("https://res.cloudinary.com/")) {
        setError("This campaign has no valid Cloudinary creative. Ask the advertiser to submit it again.");
        setSavingAdId("");
        setActionFeedback((previous) => ({ ...previous, [ad.id]: "" }));
        return;
      }
      if (!start || !end || end <= start || (!packageCampaign && end <= new Date())) {
        setError("A valid campaign schedule is required before approval.");
        setSavingAdId("");
        setActionFeedback((previous) => ({ ...previous, [ad.id]: "" }));
        return;
      }
      if (!packageCampaign && cpmUsd <= 0 && cpcUsd <= 0) {
        setError("Set a positive CPM or CPC rate in USD before approving this legacy budget-based campaign.");
        setSavingAdId("");
        setActionFeedback((previous) => ({ ...previous, [ad.id]: "" }));
        return;
      }
      if (!packageCampaign && (dailyBudgetUsd < 0 || dailyBudgetUsd > Number(ad.budget || 0))) {
        setError("The daily budget cap cannot be negative or exceed the total campaign budget.");
        setSavingAdId("");
        setActionFeedback((previous) => ({ ...previous, [ad.id]: "" }));
        return;
      }
    }
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again as an administrator.");
      const idToken = await user.getIdToken();
      const response = await fetch(`${IFSE_API_BASE}/api/admin/advertisements/moderate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          campaignId: ad.id,
          status,
          cpmUsd: packageCampaign ? 0 : Math.max(0, cpmUsd),
          cpcUsd: packageCampaign ? 0 : Math.max(0, cpcUsd),
          dailyBudgetUsd: packageCampaign ? 0 : Math.max(0, dailyBudgetUsd),
          maxImpressions: packageCampaign ? 0 : Math.max(0, Math.floor(maxImpressions)),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true || result.deliveryProjectionSynced !== true) {
        throw new Error(result.message || "The moderation decision and delivery index could not be synchronized.");
      }
      setActionFeedback((previous) => ({ ...previous, [ad.id]: `Saved: ${result.status || status}.` }));
      await loadAds();
    } catch (saveError) {
      console.error("Advertisement moderation update failed:", saveError);
      const message = saveError?.message || "The moderation decision could not be saved.";
      setActionFeedback((previous) => ({ ...previous, [ad.id]: `Not saved: ${message}` }));
      setError(`Moderation failed: ${message}`);
    } finally {
      setSavingAdId("");
    }
  }


  async function reviewAppeal(appeal, status) {
    try {
      await updateDoc(doc(db, "advertisementAppeals", appeal.id), {
        status,
        reviewedBy: auth.currentUser?.uid || "",
        reviewedAt: new Date(),
      });
      await loadAds();
    } catch (reviewError) {
      console.error("Advertisement appeal review failed:", reviewError);
      setError("The advertiser appeal decision could not be saved.");
    }
  }

  async function reviewReport(report, status) {
    try {
      await updateDoc(doc(db, "adReports", report.id), {
        status,
        reviewedBy: auth.currentUser?.uid || "",
        reviewedAt: new Date(),
      });
      await loadAds();
    } catch (reviewError) {
      console.error("Advertisement report review failed:", reviewError);
      setError("The report decision could not be saved.");
    }
  }

  const pending = ads.filter((ad) => ad.status === "pending").length;
  const awaitingPayment = ads.filter((ad) => ad.status === "awaiting_payment").length;
  const approved = ads.filter((ad) => ad.status === "approved").length;
  const rejected = ads.filter((ad) => ad.status === "rejected").length;

  return (
    <DashboardLayout>
      <main style={{ color: "white", maxWidth: "1100px", margin: "0 auto", padding: "8px" }}>
        <h1>📋 Ad Approval Queue</h1>
        <p style={{ color: "#cbd5e1", lineHeight: 1.6 }}>
          Review creative, destination, targeting and schedule first. Cleared fixed-price packages are sent to the advertiser for payment; delivery starts only after IFSE confirms payment. Legacy budget-based campaigns retain CPM/CPC controls.
        </p>
        {checkingAccess && <div style={card} role="status">Verifying administrator access...</div>}
        {!checkingAccess && error && <div style={{ ...card, background: "#451a1a", color: "#fecaca" }} role="alert">{error}</div>}
        {!checkingAccess && isAdmin && (
          <>
            <div style={toolbar}>
              <span>Pending review: {pending}</span>
              <span>Awaiting advertiser payment: {awaitingPayment}</span>
              <span>Approved / active: {approved}</span>
              <span>Rejected: {rejected}</span>
              <button type="button" onClick={loadAds} disabled={loading} style={button}>{loading ? "Loading..." : "↻ Refresh"}</button>
            </div>
            {ads.length === 0 && <div style={card}><p style={{ color: "#cbd5e1" }}>No advertisement submissions are currently recorded.</p></div>}
            {ads.map((ad) => {
              const values = rates[ad.id] || {};
              return (
                <article key={ad.id} style={card}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                    <h2 style={{ marginTop: 0 }}>{ad.title || "Untitled advertisement"}</h2>
                    <strong>{ad.status === "awaiting_payment" ? "Cleared — awaiting payment" : ad.status || "pending"}</strong>
                  </div>
                  <p style={{ color: "#cbd5e1" }}>{ad.description || "No description provided."}</p>
                  {ad.type === "image" && ad.creativeUrl && <img src={ad.creativeUrl} alt={ad.title || "Advertisement creative"} style={{ width: "100%", maxWidth: "520px", borderRadius: "12px" }} />}
                  {ad.type === "video" && ad.creativeUrl && <video controls playsInline src={ad.creativeUrl} style={{ width: "100%", maxWidth: "520px", borderRadius: "12px" }} />}
                  {ad.ctaUrl && <p><a href={ad.ctaUrl} target="_blank" rel="noreferrer" style={{ color: "#7dd3fc" }}>Preview destination: {ad.ctaUrl}</a></p>}
                  <div style={meta}>
                    <span>Advertiser name: {ad.advertiserName || "—"}</span>
                    <span>Advertiser email: {ad.advertiserEmail || "Not recorded"}</span>
                    <span>Advertiser account ID: {ad.advertiserId ? `${String(ad.advertiserId).slice(0, 8)}…${String(ad.advertiserId).slice(-4)}` : "Not recorded"}</span>
                    <span>Type: {ad.type || "text"}</span>
                    <span>{ad.packageId ? `Package: ${ad.packageId} · USD ${Number(ad.packagePriceUsd || ad.budget || 0).toLocaleString()}` : `Legacy budget: USD ${Number(ad.budget || 0).toLocaleString()}`}</span>
                    {ad.packageId && <span>Payment: {ad.paymentStatus || "unpaid"}</span>}
                    <span>{ad.packageId ? "Billing: fixed package price; no CPM/CPC deductions" : `Spent: USD ${Number(ad.spentUsd || 0).toFixed(2)}`}</span>
                    {ad.targeting?.country && <span>Target country: {ad.targeting.country}</span>}
                    {Array.isArray(ad.targeting?.states) && ad.targeting.states.length > 0 && <span>Target states: {ad.targeting.states.join(", ")}</span>}
                    <span>Impressions: {Number(ad.impressions || 0).toLocaleString()}</span>
                    <span>Clicks: {Number(ad.clicks || 0).toLocaleString()}</span>
                    <span>Audience: {ad.packageId === "local" || ad.packageId === "regional" ? `Members in ${ad.targeting?.country || "the selected country"} / ${(ad.targeting?.states || []).join(", ")}` : "All active, verified members"}</span>
                    <span>CTR: {Number(ad.impressions || 0) > 0 ? ((Number(ad.clicks || 0) / Number(ad.impressions || 0)) * 100).toFixed(2) : "0.00"}%</span>
                    <span>Schedule: {ad.startAt?.toDate?.().toLocaleString?.() || "—"} – {ad.endAt?.toDate?.().toLocaleString?.() || "—"}</span>
                  </div>
                  <h3 style={{ marginBottom: "8px" }}>Delivery and budget controls</h3>
                  {ad.packageId ? (
                    <p style={{ color: "#99f6e4", lineHeight: 1.6 }}>Fixed-price package: CPM/CPC billing, daily spend caps and impression ceilings are disabled. The paid package is delivered throughout its agreed schedule, subject to moderation, user hide/report choices and verified geographic eligibility.</p>
                  ) : (
                  <div style={rateGrid}>
                    <label>CPM (USD per 1,000 impressions)
                      <input type="number" min="0" step="0.01" value={values.cpmUsd ?? ""} onChange={(event) => updateRate(ad.id, "cpmUsd", event.target.value)} style={input} />
                    </label>
                    <label>CPC (USD per click)
                      <input type="number" min="0" step="0.01" value={values.cpcUsd ?? ""} onChange={(event) => updateRate(ad.id, "cpcUsd", event.target.value)} style={input} />
                    </label>
                    <label>Daily spend cap (USD; 0 = no daily cap)
                      <input type="number" min="0" step="0.01" value={values.dailyBudgetUsd ?? ""} onChange={(event) => updateRate(ad.id, "dailyBudgetUsd", event.target.value)} style={input} />
                    </label>
                    <label>Maximum impressions (0 = no separate cap)
                      <input type="number" min="0" step="1" value={values.maxImpressions ?? ""} onChange={(event) => updateRate(ad.id, "maxImpressions", event.target.value)} style={input} />
                    </label>
                  </div>
                  )}
                  {actionFeedback[ad.id] && <p role="status" aria-live="polite" style={{ color: actionFeedback[ad.id].startsWith("Not saved:") ? "#fecaca" : "#99f6e4", fontWeight: 600 }}>{actionFeedback[ad.id]}</p>}
                  <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "14px" }}>
                    <button type="button" onClick={() => setStatus(ad, "approved")} disabled={Boolean(ad.packageId && ["awaiting_payment", "approved"].includes(ad.status))} style={{ ...approve, opacity: ad.packageId && ["awaiting_payment", "approved"].includes(ad.status) ? 0.55 : 1 }}>
                      {ad.packageId ? (ad.status === "awaiting_payment" ? "Awaiting advertiser payment" : ad.status === "approved" ? "Campaign activated" : "Clear for advertiser payment") : "Approve campaign"}
                    </button>
                    <button type="button" onClick={() => setStatus(ad, "rejected")} disabled={Boolean(savingAdId)} style={{ ...reject, opacity: savingAdId ? 0.6 : 1 }}>{savingAdId === ad.id ? "Saving…" : "Reject"}</button>
                    <button type="button" onClick={() => setStatus(ad, "paused")} disabled={Boolean(savingAdId)} style={{ ...pause, opacity: savingAdId ? 0.6 : 1 }}>Pause</button>
                  </div>
                </article>
              );
            })}
            <section style={{ marginTop: "28px" }}>

              <h2>Advertiser appeals ({appeals.filter((appeal) => appeal.status === "pending").length} pending)</h2>
              {appeals.length === 0 && <p style={{ color: "#cbd5e1" }}>No advertiser appeals have been submitted.</p>}
              {appeals.map((appeal) => (
                <article key={appeal.id} style={card}>
                  <strong>{appeal.campaignTitle || appeal.campaignId}</strong>
                  <p style={meta}>Advertiser: {appeal.advertiserEmail || appeal.advertiserId} · Status: {appeal.status} · Attempt: {appeal.attempt || 1}</p>
                  <p style={{ whiteSpace: "pre-wrap" }}>{appeal.reason}</p>
                  {appeal.status === "pending" && (
                    <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                      <button type="button" onClick={() => reviewAppeal(appeal, "reviewed")} style={approve}>Mark reviewed</button>
                      <button type="button" onClick={() => reviewAppeal(appeal, "dismissed")} style={reject}>Dismiss appeal</button>
                    </div>
                  )}
                </article>
              ))}

              <h2>Member reports ({reports.filter((report) => report.status === "pending").length} pending)</h2>
              {reports.length === 0 && <div style={card}>No sponsored-post reports have been submitted.</div>}
              {reports.map((report) => (
                <article key={report.id} style={card}>
                  <div><strong>Ad ID:</strong> {report.adId}</div>
                  <p style={{ color: "#cbd5e1" }}>{report.reason}</p>
                  <div style={meta}>Status: {report.status || "pending"} · Reporter: {report.reporterId || "—"}</div>
                  {report.status === "pending" && (
                    <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginTop: "12px" }}>
                      <button type="button" onClick={() => reviewReport(report, "actioned")} style={approve}>Action report</button>
                      <button type="button" onClick={() => reviewReport(report, "dismissed")} style={reject}>Dismiss report</button>
                    </div>
                  )}
                </article>
              ))}
            </section>
          </>
        )}
      </main>
    </DashboardLayout>
  );
}

const card = { background: "#0f172a", padding: "22px", borderRadius: "16px", border: "1px solid #334155", marginBottom: "16px" };
const toolbar = { display: "flex", gap: "18px", alignItems: "center", flexWrap: "wrap", margin: "16px 0", color: "#cbd5e1" };
const meta = { display: "flex", gap: "16px", flexWrap: "wrap", color: "#cbd5e1", fontSize: "14px", marginTop: "12px" };
const rateGrid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: "12px" };
const input = { display: "block", width: "100%", boxSizing: "border-box", marginTop: "6px", background: "#111827", color: "white", border: "1px solid #475569", borderRadius: "9px", padding: "10px" };
const button = { background: "#064e3b", color: "white", border: "1px solid #d4af37", borderRadius: "10px", padding: "9px 13px", fontWeight: "700", cursor: "pointer" };
const approve = { ...button, background: "#065f46" };
const reject = { ...button, background: "#7f1d1d", borderColor: "#991b1b" };
const pause = { ...button, background: "#78350f", borderColor: "#92400e" };

export default AdApprovalQueue;
