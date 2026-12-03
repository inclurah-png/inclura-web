import { useEffect, useState } from "react";
import { collection, doc, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { useTranslation } from "react-i18next";
import { db } from "../firebase";

function AdminAccessibilityRequests() {
  const { t } = useTranslation();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    const requestsQuery = query(collection(db, "accessibilityRequests"), orderBy("createdAt", "desc"));
    return onSnapshot(requestsQuery, (snapshot) => {
      setRequests(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setError("");
      setLoading(false);
    }, (listenerError) => {
      console.error("Accessibility request queue could not be loaded:", listenerError);
      setError(t("adminAccessibilityLoadFailed"));
      setLoading(false);
    });
  }, [t]);

  async function updateStatus(requestId, status) {
    setBusyId(requestId);
    setError("");
    try {
      await updateDoc(doc(db, "accessibilityRequests", requestId), {
        status,
        reviewedAt: serverTimestamp(),
      });
    } catch (updateError) {
      console.error("Accessibility request status could not be updated:", updateError);
      setError(t("adminAccessibilityUpdateFailed"));
    } finally {
      setBusyId("");
    }
  }

  function statusLabel(status) {
    if (status === "reviewed") return t("adminAccessibilityReviewed");
    if (status === "resolved") return t("adminAccessibilityResolved");
    return t("adminAccessibilitySubmitted");
  }

  return (
    <main id="admin-accessibility-requests" style={styles.page} aria-labelledby="admin-accessibility-title">
      <header>
        <h1 id="admin-accessibility-title" style={styles.title}>{t("adminAccessibilityTitle")}</h1>
        <p style={styles.description}>{t("adminAccessibilityDescription")}</p>
      </header>
      {error && <p role="alert" style={styles.error}>{error}</p>}
      {loading ? (
        <p role="status" aria-live="polite">{t("adminAccessibilityLoading")}</p>
      ) : requests.length === 0 ? (
        <p role="status">{t("adminAccessibilityEmpty")}</p>
      ) : (
        <section aria-label={t("adminAccessibilityTitle")} style={styles.list}>
          {requests.map((request) => (
            <article key={request.id} style={styles.card}>
              <div style={styles.meta}>
                <span style={styles.status}>{statusLabel(request.status)}</span>
                <code>{request.id}</code>
                <span>{request.language?.toUpperCase()}</span>
              </div>
              <h2 style={styles.itemTitle}>{request.page || "—"}</h2>
              <h3 style={styles.fieldTitle}>{t("accessibilityHubBarrierLabel")}</h3>
              <p style={styles.body}>{request.barrier}</p>
              <h3 style={styles.fieldTitle}>{t("accessibilityHubAccommodationLabel")}</h3>
              <p style={styles.body}>{request.accommodation || "—"}</p>
              <div style={styles.actions}>
                {request.status === "submitted" && (
                  <button type="button" disabled={busyId === request.id} onClick={() => updateStatus(request.id, "reviewed")} style={styles.button}>
                    {t("adminAccessibilityMarkReviewed")}
                  </button>
                )}
                {request.status !== "resolved" && (
                  <button type="button" disabled={busyId === request.id} onClick={() => updateStatus(request.id, "resolved")} style={styles.button}>
                    {t("adminAccessibilityMarkResolved")}
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>
      )}
      <p role="status" aria-live="polite" style={styles.live}>{busyId ? t("adminAccessibilityLoading") : ""}</p>
    </main>
  );
}

const styles = {
  page: { maxWidth: "1000px", margin: "0 auto", padding: "24px", color: "#fff", display: "grid", gap: "18px" },
  title: { fontSize: "clamp(24px, 4vw, 32px)", marginBottom: "8px" },
  description: { color: "#cbd5e1", lineHeight: 1.6 },
  list: { display: "grid", gap: "14px" },
  card: { border: "1px solid #475569", borderRadius: "14px", padding: "18px", background: "#0f172a", display: "grid", gap: "10px" },
  meta: { display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center", color: "#cbd5e1", fontSize: "12px" },
  status: { border: "1px solid #5eead4", borderRadius: "999px", padding: "4px 8px", color: "#99f6e4" },
  itemTitle: { fontSize: "17px" },
  fieldTitle: { fontSize: "14px", color: "#99f6e4" },
  body: { lineHeight: 1.6, whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  actions: { display: "flex", flexWrap: "wrap", gap: "10px", marginTop: "8px" },
  button: { minHeight: "44px", padding: "10px 14px", borderRadius: "9px", border: "1px solid #5eead4", background: "#134e4a", color: "#fff", fontWeight: 700, cursor: "pointer" },
  error: { color: "#fecaca", background: "#450a0a", padding: "12px", borderRadius: "9px" },
  live: { minHeight: "20px", color: "#99f6e4" },
};

export default AdminAccessibilityRequests;
