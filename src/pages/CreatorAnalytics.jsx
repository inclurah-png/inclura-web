import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { auth } from "../firebase";
import DashboardLayout from "../components/DashboardLayout";
import Icon from "../components/Icon";

export default function CreatorAnalytics() {
  const { t, i18n } = useTranslation();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("permission-denied");
      const token = await user.getIdToken();
      const response = await fetch("https://inclura-ifse-backend.onrender.com/api/analytics/platform", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      });
      if (response.status === 401 || response.status === 403) throw new Error("permission-denied");
      if (!response.ok) throw new Error("report-unavailable");
      const result = await response.json();
      if (!result.success || !result.report) throw new Error("report-unavailable");
      setReport(result.report);
    } catch (e) {
      console.error("Admin creator analytics load failed:", e);
      setError(e.message === "permission-denied"
        ? t("creatorAnalytics.unauthorized")
        : t("creatorAnalytics.unavailable"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { loadAnalytics(); }, [loadAnalytics]);

  const metrics = [
    ["activeCreators", "creatorAnalytics.active"],
    ["verifiedCreators", "creatorAnalytics.verified"],
    ["qualifiedCreators", "creatorAnalytics.qualified"],
  ];

  return (
    <DashboardLayout>
      <main style={page}>
        <h1><Icon name="chart" size={24} /> {t("creatorAnalytics.title")}</h1>
        <p style={muted}>{t("creatorAnalytics.subtitle")}</p>
        <div style={notice}>
          <strong>{t("creatorAnalytics.adminOnly")}</strong>
          <p style={{ margin: "6px 0 0" }}>{t("creatorAnalytics.restricted")}</p>
        </div>
        <button type="button" onClick={loadAnalytics} disabled={loading} style={button}>
          {loading ? t("creatorAnalytics.refreshing") : <><Icon name="refresh" size={16} /> {t("creatorAnalytics.refresh")}</>}
        </button>
        {error && <div role="alert" style={errorStyle}>{error}</div>}
        {loading && <div style={card} role="status">{t("creatorAnalytics.loading")}</div>}
        {!loading && report && (
          <section style={grid}>
            {metrics.map(([key, labelKey]) => (
              <article key={key} style={card}>
                <div style={muted}>{t(labelKey)}</div>
                <strong style={value}>
                  {report[key] === undefined || report[key] === null
                    ? t("creatorAnalytics.notRecorded")
                    : Number(report[key]).toLocaleString(i18n.resolvedLanguage || i18n.language)}
                </strong>
              </article>
            ))}
          </section>
        )}
        {!loading && !report && !error && <div style={card}>{t("creatorAnalytics.noReport")}</div>}
      </main>
    </DashboardLayout>
  );
}

const page = { color: "white", maxWidth: "1100px", margin: "0 auto" };
const muted = { color: "#cbd5e1", lineHeight: 1.6 };
const notice = { background: "#0f172a", border: "1px solid #d4af37", borderRadius: 16, padding: 18, margin: "18px 0", lineHeight: 1.6 };
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 14 };
const card = { background: "#0f172a", border: "1px solid #334155", padding: 20, borderRadius: 16 };
const value = { fontSize: 25, display: "block", marginTop: 8 };
const button = { border: "1px solid #d4af37", background: "#064e3b", color: "white", borderRadius: 10, padding: "10px 14px", fontWeight: 700, cursor: "pointer", margin: "10px 0 18px" };
const errorStyle = { background: "#451a1a", border: "1px solid #991b1b", color: "#fecaca", borderRadius: 12, padding: 14, margin: "10px 0 16px" };
