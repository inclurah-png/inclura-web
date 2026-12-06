import express from "express";
import { auth, firestore } from "../config/firebaseAdmin.js";

const router = express.Router();

// One-time owner bootstrap. Enable only by setting
// ADMIN_BOOTSTRAP_EMAIL to the verified owner's exact email in Render.
// Remove that environment variable immediately after successful use.
router.post("/bootstrap-owner", async (req, res) => {
  const allowedEmail = String(process.env.ADMIN_BOOTSTRAP_EMAIL || "").trim().toLowerCase();
  if (!allowedEmail) {
    return res.status(404).json({ success: false, message: "Owner bootstrap is not enabled." });
  }

  const authorization = req.headers.authorization || "";
  const match = authorization.match(/^Bearer\\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ success: false, message: "A signed-in owner session is required." });
  }

  try {
    const decoded = await auth().verifyIdToken(match[1], true);
    const email = String(decoded.email || "").trim().toLowerCase();
    if (email !== allowedEmail || decoded.email_verified !== true) {
      return res.status(403).json({ success: false, message: "This verified account is not the configured platform owner." });
    }

    const account = await auth().getUser(decoded.uid);
    if (account.disabled || account.emailVerified !== true || String(account.email || "").trim().toLowerCase() !== allowedEmail) {
      return res.status(403).json({ success: false, message: "The configured owner account must be active and email verified." });
    }

    const db = firestore();
    const lockRef = db.collection("ifseSystemSecurity").doc("ownerAdminBootstrap");
    const lock = await lockRef.get();
    if (lock.exists && lock.data()?.ownerUid !== decoded.uid) {
      return res.status(409).json({ success: false, message: "Owner bootstrap has already been completed for another account." });
    }

    const customClaims = { ...(account.customClaims || {}), admin: true };
    await auth().setCustomUserClaims(decoded.uid, customClaims);
    await auth().revokeRefreshTokens(decoded.uid);

    await lockRef.set({
      ownerUid: decoded.uid,
      ownerEmail: allowedEmail,
      completedAt: new Date(),
      method: "verified-email-one-time-bootstrap",
    }, { merge: false });

    return res.status(200).json({
      success: true,
      admin: true,
      message: "Platform-owner administrator access granted. Sign out and sign back in to refresh your access token. Remove ADMIN_BOOTSTRAP_EMAIL from Render now.",
    });
  } catch (error) {
    console.error("Owner administrator bootstrap failed:", error?.message || error);
    return res.status(401).json({ success: false, message: "The owner session could not be verified. Please sign in again and retry." });
  }
});

export default router;
