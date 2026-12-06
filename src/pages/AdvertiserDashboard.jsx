import { useEffect, useState } from "react";
import { addDoc, collection, getDocs, query, serverTimestamp, Timestamp, where } from "firebase/firestore";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../components/DashboardLayout";
import { auth, db } from "../firebase";
import { uploadAdvertisementMediaToCloudinary } from "../services/cloudinaryUpload";

function toLocalInput(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function AdvertiserDashboard() {
  const { t } = useTranslation();
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [creativeFile, setCreativeFile] = useState(null);
  const [form, setForm] = useState(() => ({
    title: "",
    advertiserName: "",
    description: "",
    type: "image",
    budget: "",
    dailyBudgetUsd: "",
    country: "Nigeria",
    state: "",
    city: "",
    minAge: "",
    maxAge: "",
    ctaLabel: "Learn more",
    ctaUrl: "",
    startAt: toLocalInput(new Date()),
    endAt: toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
  }));

  async function loadCampaigns() {
    const user = auth.currentUser;
    if (!user) {
      setCampaigns([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const snapshot = await getDocs(query(
        collection(db, "advertisements"),
        where("advertiserId", "==", user.uid)
      ));
      setCampaigns(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    } catch (error) {
      console.error("Advertiser campaigns load failed:", error);
      setMessage(t("advertising.loadFailed", { defaultValue: "Campaign records could not be loaded." }));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadCampaigns(); }, []);

  function updateField(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function handleCreativeChange(event) {
    const file = event.target.files?.[0] || null;
    setCreativeFile(file);
    if (file) updateField("type", file.type.startsWith("video/") ? "video" : "image");
  }

  async function createCampaign(event) {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      setMessage(t("advertising.signIn", { defaultValue: "Please sign in again." }));
      return;
    }
    if (!form.title.trim() || !form.description.trim() || Number(form.budget) <= 0) {
      setMessage(t("advertising.required", { defaultValue: "Enter a title, description and a campaign budget greater than zero." }));
      return;
    }
    const start = new Date(form.startAt);
    const end = new Date(form.endAt);
    if ((form.minAge !== "" && Number(form.minAge) < 13) || (form.maxAge !== "" && Number(form.maxAge) > 100) || (form.minAge !== "" && form.maxAge !== "" && Number(form.minAge) > Number(form.maxAge))) {
      setMessage("Check the optional age range. Minimum age must not exceed maximum age.");
      return;
    }
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      setMessage(t("advertising.scheduleInvalid", { defaultValue: "Choose a valid campaign start and end time." }));
      return;
    }
    if (start.getTime() < Date.now() - 60000) {
      setMessage(t("advertising.startFuture", { defaultValue: "The campaign start time cannot be in the past." }));
      return;
    }
    let ctaUrl = "";
    if (form.ctaUrl.trim()) {
      try {
        const parsed = new URL(form.ctaUrl.trim());
        if (parsed.protocol !== "https:") throw new Error("HTTPS required");
        ctaUrl = parsed.toString();
      } catch {
        setMessage(t("advertising.ctaInvalid", { defaultValue: "Enter a valid HTTPS destination link for your call to action." }));
        return;
      }
    }
    if (form.type !== "text" && !creativeFile) {
      setMessage(t("advertising.creativeRequired", { defaultValue: "Choose an image or video creative for this campaign." }));
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      let creativeUrl = "";
      if (form.type !== "text") {
        setUploading(true);
        setUploadProgress(0);
        const uploaded = await uploadAdvertisementMediaToCloudinary(creativeFile, setUploadProgress);
        creativeUrl = uploaded.secureUrl;
        setUploading(false);
      }

      const targeting = {
        country: form.country.trim(),
        state: form.state.trim(),
        city: form.city.trim(),
        ...(form.minAge !== "" ? { minAge: Number(form.minAge) } : {}),
        ...(form.maxAge !== "" ? { maxAge: Number(form.maxAge) } : {}),
      };
      await addDoc(collection(db, "advertisements"), {
        advertiserId: user.uid,
        advertiserEmail: user.email || "",
        advertiserName: form.advertiserName.trim() || user.displayName || user.email?.split("@")[0] || "Inclura advertiser",
        title: form.title.trim(),
        description: form.description.trim(),
        type: form.type,
        creativeUrl,
        ctaLabel: form.ctaLabel.trim() || "Learn more",
        ctaUrl,
        budget: Number(form.budget),
        dailyBudgetUsd: form.dailyBudgetUsd ? Number(form.dailyBudgetUsd) : 0,
        targeting,
        startAt: Timestamp.fromDate(start),
        endAt: Timestamp.fromDate(end),
        status: "pending",
        impressions: 0,
        clicks: 0,
        spentUsd: 0,
        dailySpendUsd: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCreativeFile(null);
      setForm((previous) => ({
        ...previous,
        title: "",
        advertiserName: "",
        description: "",
        type: "image",
        budget: "",
        dailyBudgetUsd: "",
        state: "",
        city: "",
        minAge: "",
        maxAge: "",
        ctaUrl: "",
        startAt: toLocalInput(new Date()),
        endAt: toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
      }));
      setMessage(t("advertising.submitted", { defaultValue: "Campaign submitted for administrator approval. It will not appear in the feed until approved and its schedule begins." }));
      await loadCampaigns();
    } catch (error) {
      console.error("Campaign creation failed:", error);
      setMessage(error?.message || t("advertising.createFailed", { defaultValue: "Campaign could not be submitted. Check your account permissions." }));
    } finally {
      setUploading(false);
      setSaving(false);
    }
  }

  return (
    <DashboardLayout>
      <main style={{ color: "white", maxWidth: "1100px", margin: "0 auto", padding: "8px" }}>
        <h1>📢 {t("advertising.title", { defaultValue: "Advertiser Dashboard" })}</h1>
        <p style={{ color: "#cbd5e1", lineHeight: 1.6 }}>
          {t("advertising.description", { defaultValue: "Create image, video or text campaigns. Every submission is reviewed before it can appear between community posts." })}
        </p>

        <form onSubmit={createCampaign} style={card}>
          <h2 style={{ marginTop: 0 }}>＋ {t("advertising.createCampaign", { defaultValue: "Create a campaign" })}</h2>
          <div style={grid}>
            <label>{t("advertising.campaignTitle", { defaultValue: "Campaign title" })}
              <input required maxLength={200} value={form.title} onChange={(event) => updateField("title", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.advertiserName", { defaultValue: "Advertiser / business name" })}\n              <input maxLength={120} value={form.advertiserName} onChange={(event) => updateField("advertiserName", event.target.value)} style={input} />\n            </label>\n            <label>{t("advertising.advertiserName", { defaultValue: "Advertiser / business name" })}
              <input maxLength={120} value={form.advertiserName} onChange={(event) => updateField("advertiserName", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.format", { defaultValue: "Creative format" })}
              <select value={form.type} onChange={(event) => { updateField("type", event.target.value); setCreativeFile(null); }} style={input}>
                <option value="image">Image advertisement</option>
                <option value="video">Video advertisement</option>
                <option value="text">Text-only advertisement</option>
              </select>
            </label>
            <label>{t("advertising.totalBudget", { defaultValue: "Total campaign budget (USD)" })}
              <input required type="number" min="1" step="0.01" value={form.budget} onChange={(event) => updateField("budget", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.dailyBudget", { defaultValue: "Daily budget cap (USD, optional)" })}
              <input type="number" min="0" step="0.01" value={form.dailyBudgetUsd} onChange={(event) => updateField("dailyBudgetUsd", event.target.value)} style={input} />
            </label>
          </div>

          <label style={label}>{t("advertising.descriptionLabel", { defaultValue: "Advertisement message" })}
            <textarea required maxLength={5000} value={form.description} onChange={(event) => updateField("description", event.target.value)} style={{ ...input, minHeight: "110px" }} />
          </label>

          {form.type !== "text" && (
            <label style={{ ...label, display: "block" }}>{form.type === "video" ? "Video creative (MP4, WebM or MOV; up to 50 MB)" : "Image creative (JPG, PNG, WebP, GIF or AVIF; up to 5 MB)"}
              <input required type="file" accept={form.type === "video" ? "video/mp4,video/webm,video/quicktime" : "image/jpeg,image/png,image/webp,image/gif,image/avif"} onChange={handleCreativeChange} style={{ ...input, marginTop: "8px" }} />
              {creativeFile && <span style={{ display: "block", color: "#99f6e4", marginTop: "6px" }}>{creativeFile.name}</span>}
            </label>
          )}
          {uploading && <p role="status" style={{ color: "#99f6e4" }}>Uploading creative to Cloudinary: {uploadProgress}%</p>}

          <h3>{t("advertising.callToAction", { defaultValue: "Call to action" })}</h3>
          <div style={grid}>
            <label>{t("advertising.buttonLabel", { defaultValue: "Button label" })}
              <input maxLength={40} value={form.ctaLabel} onChange={(event) => updateField("ctaLabel", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.destination", { defaultValue: "Destination URL (HTTPS)" })}
              <input type="url" placeholder="https://example.com" value={form.ctaUrl} onChange={(event) => updateField("ctaUrl", event.target.value)} style={input} />
            </label>
          </div>

          <h3>{t("advertising.schedule", { defaultValue: "Campaign schedule" })}</h3>
          <div style={grid}>
            <label>{t("advertising.starts", { defaultValue: "Starts" })}
              <input required type="datetime-local" value={form.startAt} onChange={(event) => updateField("startAt", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.ends", { defaultValue: "Ends" })}
              <input required type="datetime-local" value={form.endAt} onChange={(event) => updateField("endAt", event.target.value)} style={input} />
            </label>
          </div>

          <h3>{t("advertising.audience", { defaultValue: "Audience targeting" })}</h3>
          <div style={grid}>
            <label>Country<input value={form.country} onChange={(event) => updateField("country", event.target.value)} style={input} /></label>
            <label>State<input value={form.state} onChange={(event) => updateField("state", event.target.value)} style={input} /></label>
            <label>City<input value={form.city} onChange={(event) => updateField("city", event.target.value)} style={input} /></label>
            <label>Minimum age (optional)<input type="number" min="13" max="100" value={form.minAge} onChange={(event) => updateField("minAge", event.target.value)} style={input} /></label>
            <label>Maximum age (optional)<input type="number" min="13" max="100" value={form.maxAge} onChange={(event) => updateField("maxAge", event.target.value)} style={input} /></label>
          </div>
          <p style={{ color: "#94a3b8", fontSize: "13px", lineHeight: 1.5 }}>Inclura does not target advertisements using disability, health or other sensitive accessibility information. Age-based delivery is used only when an age is available in the member's profile.</p>
          <button type="submit" disabled={saving} style={buttonStyle}>{saving ? "Submitting..." : t("advertising.submit", { defaultValue: "Submit for approval" })}</button>
          {message && <p role="status" style={{ color: "#ccfbf1" }}>{message}</p>}
        </form>

        <section style={{ marginTop: "26px" }}>
          <h2>{t("advertising.myCampaigns", { defaultValue: "My campaigns" })}</h2>
          {loading && <p>Loading campaign records...</p>}
          {!loading && campaigns.length === 0 && <div style={card}><p style={{ color: "#cbd5e1" }}>No campaign submissions yet.</p></div>}
          {campaigns.map((campaign) => (
            <article key={campaign.id} style={card}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                <h3 style={{ marginTop: 0 }}>{campaign.title}</h3>
                <strong style={{ color: campaign.status === "approved" ? "#86efac" : campaign.status === "rejected" ? "#fca5a5" : "#fde68a" }}>{campaign.status || "pending"}</strong>
              </div>
              <p style={{ color: "#cbd5e1" }}>{campaign.description}</p>
              {campaign.creativeUrl && campaign.type === "image" && <img src={campaign.creativeUrl} alt={campaign.title} style={{ width: "100%", maxWidth: "420px", borderRadius: "12px" }} />}
              {campaign.creativeUrl && campaign.type === "video" && <video controls playsInline src={campaign.creativeUrl} style={{ width: "100%", maxWidth: "420px", borderRadius: "12px" }} />}
              <div style={stats}>
                <span>Budget: USD {Number(campaign.budget || 0).toLocaleString()}</span>
                <span>Spent: USD {Number(campaign.spentUsd || 0).toFixed(2)}</span>
                <span>Impressions: {Number(campaign.impressions || 0).toLocaleString()}</span>
                <span>Clicks: {Number(campaign.clicks || 0).toLocaleString()}</span>
              </div>
              <p style={{ color: "#94a3b8", fontSize: "13px" }}>Schedule: {campaign.startAt?.toDate?.().toLocaleString?.() || "—"} – {campaign.endAt?.toDate?.().toLocaleString?.() || "—"}</p>
            </article>
          ))}
        </section>
      </main>
    </DashboardLayout>
  );
}

const card = { background: "#0f172a", padding: "22px", borderRadius: "18px", marginBottom: "18px", border: "1px solid #334155" };
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: "12px" };
const input = { width: "100%", boxSizing: "border-box", background: "#111827", color: "white", border: "1px solid #475569", borderRadius: "10px", padding: "11px", marginTop: "6px" };
const label = { display: "block", marginTop: "14px", color: "#e2e8f0" };
const buttonStyle = { background: "#d4af37", color: "#10201e", border: "none", borderRadius: "10px", padding: "12px 18px", fontWeight: "800", cursor: "pointer", marginTop: "16px", minHeight: "44px" };
const stats = { display: "flex", flexWrap: "wrap", gap: "16px", color: "#cbd5e1", fontSize: "14px" };

export default AdvertiserDashboard;
