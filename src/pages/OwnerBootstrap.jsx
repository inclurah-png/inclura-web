import { useState } from "react";
import { Navigate } from "react-router-dom";
import { auth } from "../firebase";
import { useAuth } from "../context/AuthContext";

const OWNER_EMAIL = "aderesagro@gmail.com";
const BOOTSTRAP_URL = "https://inclura-ifse-backend.onrender.com/api/admin/bootstrap/bootstrap-owner";

export default function OwnerBootstrap() {
  const { user, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [complete, setComplete] = useState(false);

  if (loading) return <main style={{ padding: 24 }}>Checking your sign-in…</main>;
  if (!user) return <Navigate to="/login" replace />;
  const email = String(user.email || "").trim().toLowerCase();
  if (email !== OWNER_EMAIL) {
    return <main style={{ maxWidth: 560, margin: "12vh auto", padding: 24, fontFamily: "system-ui", color: "var(--text-primary, #172033)" }}>
      <h1>Owner verification</h1>
      <p>This one-time setup is restricted to the configured platform-owner account.</p>
      <p>Signed in as: {user.email || "unknown account"}</p>
    </main>;
  }

  async function activate() {
    setBusy(true);
    setMessage("");
    try {
      await user.reload();
      if (!auth.currentUser?.emailVerified) {
        setMessage("Your Firebase email must be verified before administrator access can be granted.");
        return;
      }
      const token = await auth.currentUser.getIdToken(true);
      const response = await fetch(BOOTSTRAP_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true || result.admin !== true) {
        const diagnostic = result.diagnostic ? ` [${result.diagnostic.stage}: ${result.diagnostic.code}]` : "";
        setMessage((result.message || `Owner activation failed (HTTP ${response.status}).`) + diagnostic);
        return;
      }
      setComplete(true);
      setMessage(result.message || "Owner administrator access granted. Sign out and sign back in.");
    } catch (error) {
      setMessage(error?.message || "Could not complete owner verification. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return <main style={{ maxWidth: 600, margin: "10vh auto", padding: 24, fontFamily: "system-ui", color: "var(--text-primary, #172033)" }}>
    <h1>Inclura platform owner setup</h1>
    <p>Signed in as <strong>{user.email}</strong></p>
    <p>This secure, one-time action verifies your Firebase session with IFSE and grants administrator access only to the configured owner account.</p>
    <button type="button" onClick={activate} disabled={busy || complete} style={{ padding: "13px 20px", border: 0, borderRadius: 10, background: "#087f68", color: "#fff", fontWeight: 700, opacity: busy || complete ? .65 : 1 }}>
      {busy ? "Verifying…" : complete ? "Owner access granted" : "Activate owner administrator access"}
    </button>
    {message && <p role="status" aria-live="polite" style={{ marginTop: 18, overflowWrap: "anywhere" }}>{message}</p>}
    {complete && <p>Next: sign out, sign back in, then open <a href="/admin">the Inclura Admin Panel</a>. Remove ADMIN_BOOTSTRAP_EMAIL from Render immediately after this successful activation.</p>}
  </main>;
}
