import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../components/DashboardLayout";
import { auth, db } from "../firebase";

const PLATFORMS = [
  { id: "facebook", name: "Facebook", icon: "ⓕ" },
  { id: "instagram", name: "Instagram", icon: "◎" },
  { id: "linkedin", name: "LinkedIn", icon: "in" },
  { id: "x", name: "X", icon: "𝕏" },
  { id: "reddit", name: "Reddit", icon: "●" },
  { id: "threads", name: "Threads", icon: "@" },
  { id: "telegram", name: "Telegram", icon: "➤" },
  { id: "whatsapp", name: "WhatsApp", icon: "◉" },
];

function SocialConnections() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [connections, setConnections] = useState({});
  const [error, setError] = useState("");

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return undefined;

    const q = query(collection(db, "socialConnections"), where("userId", "==", uid));
    return onSnapshot(q, (snapshot) => {
      const next = {};
      snapshot.docs.forEach((item) => {
        next[item.data().platform] = { id: item.id, ...item.data() };
      });
      setConnections(next);
      setError("");
    }, (listenerError) => {
      console.error("Social connections listener failed:", listenerError);
      setError(t("socialConnections.loadError", { defaultValue: "Unable to load your social connections right now." }));
    });
  }, [t]);

  function statusFor(platformId) {
    const status = connections[platformId]?.status || "not_connected";
    const labels = {
      connected: "statusConnected",
      pending: "statusPending",
      expired: "statusExpired",
      revoked: "statusRevoked",
      error: "statusError",
    };
    return t("socialConnections." + (labels[status] || "statusNotConnected"));
  }

  return (
    <DashboardLayout>
      <main style={styles.page} aria-labelledby="social-connections-title">
        <button type="button" onClick={() => navigate(-1)} style={styles.backButton}>
          ← {t("back", { defaultValue: "Back" })}
        </button>

        <header style={styles.header}>
          <span aria-hidden="true" style={styles.headerIcon}>🔗</span>
          <div>
            <h1 id="social-connections-title" style={styles.title}>{t("socialConnections.title")}</h1>
            <p style={styles.subtitle}>{t("socialConnections.description")}</p>
          </div>
        </header>

        <section style={styles.notice} aria-labelledby="social-security-title">
          <strong id="social-security-title">{t("socialConnections.securityTitle")}</strong>
          <p style={{ margin: "8px 0 0" }}>{t("socialConnections.securityBody")}</p>
        </section>

        {error && <div role="alert" style={styles.error}>{error}</div>}

        <section style={styles.grid} aria-label={t("socialConnections.title")}>
          {PLATFORMS.map((platform) => {
            const status = connections[platform.id]?.status || "not_connected";
            const connected = status === "connected";
            return (
              <article key={platform.id} style={styles.card}>
                <div style={styles.icon} aria-hidden="true">{platform.icon}</div>
                <div style={{ flex: 1 }}>
                  <h2 style={styles.platformName}>{platform.name}</h2>
                  <span style={{ ...styles.status, ...(connected ? styles.statusConnected : {}) }}>
                    {statusFor(platform.id)}
                  </span>
                </div>
                <button type="button" disabled aria-disabled="true" style={styles.connectButton}>
                  {t("socialConnections.unavailable")}
                </button>
              </article>
            );
          })}
        </section>

        <section style={styles.boundary} aria-live="polite">
          {t("socialConnections.publishingBoundary")}
        </section>
      </main>
    </DashboardLayout>
  );
}

const styles = {
  page: { minHeight: "100vh", color: "#f8fafc", maxWidth: "1100px", margin: "0 auto", paddingBottom: "28px" },
  backButton: { border: "none", background: "transparent", color: "#5eead4", fontWeight: "700", cursor: "pointer", padding: "8px 0" },
  header: { display: "flex", gap: "14px", alignItems: "flex-start", margin: "18px 0" },
  headerIcon: { fontSize: "30px" },
  title: { margin: 0, fontSize: "30px" },
  subtitle: { margin: "8px 0 0", color: "#cbd5e1", lineHeight: 1.6 },
  notice: { margin: "0 0 18px", padding: "16px", borderRadius: "16px", background: "#0f2928", border: "1px solid #0f766e", color: "#ccfbf1", lineHeight: 1.55 },
  error: { marginBottom: "18px", padding: "12px 14px", borderRadius: "12px", background: "#450a0a", color: "#fecaca" },
  grid: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: "14px" },
  card: { display: "flex", flexDirection: "column", alignItems: "stretch", gap: "12px", background: "#0f172a", border: "1px solid #334155", borderRadius: "16px", padding: "18px" },
  icon: { width: "44px", height: "44px", borderRadius: "12px", background: "#134e4a", color: "#fff", display: "grid", placeItems: "center", fontWeight: "800", fontSize: "18px" },
  platformName: { margin: "0 0 8px", fontSize: "19px" },
  status: { display: "inline-block", fontSize: "12px", fontWeight: "700", padding: "6px 9px", borderRadius: "999px", background: "#1e293b", color: "#cbd5e1" },
  statusConnected: { background: "#14532d", color: "#bbf7d0" },
  connectButton: { marginTop: "auto", width: "100%", border: "1px solid #475569", borderRadius: "10px", padding: "11px 14px", background: "#1e293b", color: "#cbd5e1", fontWeight: "800", cursor: "not-allowed" },
  boundary: { marginTop: "18px", padding: "14px", borderRadius: "12px", background: "#292114", border: "1px solid #a16207", color: "#fde68a", lineHeight: 1.6 },
};

export default SocialConnections;
