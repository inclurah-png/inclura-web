import express from "express";
import { auth, firestore } from "../config/firebaseAdmin.js";
import { syncCampaignDeliveryProjection } from "../services/advertisementDeliveryProjection.js";

const PACKAGE_IDS = new Set(["small", "local", "regional"]);
const STATUSES = new Set(["approved", "rejected", "paused"]);
const PAID_CAMPAIGN_EXCEPTION_TYPES = new Set(["safety_violation", "legal_order", "fraud", "payment_reversal"]);

export function createAdminAdvertisementModerationRouter({
  authProvider = auth,
  firestoreProvider = firestore,
  syncProjection = syncCampaignDeliveryProjection,
} = {}) {
  const router = express.Router();

  router.post("/moderate", async (req, res) => {
    try {
      const header = String(req.headers.authorization || "");
      const token = header.match(/^Bearer\s+(.+)$/i)?.[1];
      if (!token) return res.status(401).json({ success: false, message: "Administrator authentication is required." });

      const authService = authProvider();
      let decoded;
      try {
        decoded = await authService.verifyIdToken(token, true);
      } catch {
        return res.status(401).json({ success: false, message: "Your administrator session is invalid or expired." });
      }
      if (decoded.email_verified !== true || decoded.admin !== true) {
        return res.status(403).json({ success: false, message: "Verified administrator permission is required." });
      }
      const adminRecord = await authService.getUser(decoded.uid);
      if (adminRecord.disabled) return res.status(403).json({ success: false, message: "This administrator account is disabled." });

      const campaignId = String(req.body?.campaignId || "");
      const requestedStatus = String(req.body?.status || "");
      if (!/^[A-Za-z0-9_-]{1,150}$/.test(campaignId) || !STATUSES.has(requestedStatus)) {
        return res.status(400).json({ success: false, message: "A valid campaign and moderation decision are required." });
      }

      const db = firestoreProvider();
      const adminProfile = await db.collection("users").doc(decoded.uid).get();
      if (!adminProfile.exists || (adminProfile.data()?.status || "active") !== "active") {
        return res.status(403).json({ success: false, message: "An active administrator member profile is required." });
      }
      const campaignRef = db.collection("advertisements").doc(campaignId);
      const snapshot = await campaignRef.get();
      if (!snapshot.exists) return res.status(404).json({ success: false, message: "Campaign not found." });
      const ad = snapshot.data() || {};
      const packageCampaign = PACKAGE_IDS.has(ad.packageId);
      const cpmUsd = Number(req.body?.cpmUsd || 0);
      const cpcUsd = Number(req.body?.cpcUsd || 0);
      const dailyBudgetUsd = Number(req.body?.dailyBudgetUsd || 0);
      const maxImpressions = Number(req.body?.maxImpressions || 0);
      const exceptionType = String(req.body?.exceptionType || "");
      const exceptionReason = String(req.body?.exceptionReason || "").trim();
      const isProtectedPaidCampaign = ad.status === "approved" && ad.paymentStatus === "paid" && ad.contentApproved === true;
      const isRestrictiveDecision = requestedStatus === "rejected" || requestedStatus === "paused";
      if (isProtectedPaidCampaign && isRestrictiveDecision &&
          (!PAID_CAMPAIGN_EXCEPTION_TYPES.has(exceptionType) || exceptionReason.length < 20 || exceptionReason.length > 2000)) {
        return res.status(409).json({
          success: false,
          code: "PAID_APPROVED_CAMPAIGN_PROTECTED",
          message: "A paid and approved campaign cannot be arbitrarily paused or rejected. A documented safety, legal, fraud, or payment-reversal exception with a 20–2,000 character reason is required."
        });
      }

      if (requestedStatus === "approved") {
        const start = ad.startAt?.toDate ? ad.startAt.toDate() : new Date(ad.startAt);
        const end = ad.endAt?.toDate ? ad.endAt.toDate() : new Date(ad.endAt);
        if (ad.type !== "text" && !String(ad.creativeUrl || "").startsWith("https://res.cloudinary.com/")) {
          return res.status(409).json({ success: false, message: "This campaign has no valid Cloudinary creative." });
        }
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start || (!packageCampaign && end <= new Date())) {
          return res.status(409).json({ success: false, message: "A valid campaign schedule is required before approval." });
        }
        if (!packageCampaign && (!Number.isFinite(cpmUsd) || !Number.isFinite(cpcUsd) || (cpmUsd <= 0 && cpcUsd <= 0))) {
          return res.status(400).json({ success: false, message: "Set a positive CPM or CPC rate in USD before approving this legacy campaign." });
        }
        if (!packageCampaign && (!Number.isFinite(dailyBudgetUsd) || dailyBudgetUsd < 0 || dailyBudgetUsd > Number(ad.budget || 0))) {
          return res.status(400).json({ success: false, message: "The daily budget cap is invalid." });
        }
      }

      const now = new Date();
      const nextStatus = packageCampaign && requestedStatus === "approved" && ad.paymentStatus !== "paid"
        ? "awaiting_payment" : requestedStatus;
      await db.runTransaction(async (tx) => {
        const current = await tx.get(campaignRef);
        if (!current.exists) throw new Error("Campaign not found.");
        const latest = current.data() || {};
        if (latest.advertiserId !== ad.advertiserId) throw new Error("Campaign changed during moderation. Refresh and retry.");
        const latestIsProtected = latest.status === "approved" && latest.paymentStatus === "paid" && latest.contentApproved === true;
        if (latestIsProtected && (requestedStatus === "rejected" || requestedStatus === "paused") &&
            (!PAID_CAMPAIGN_EXCEPTION_TYPES.has(exceptionType) || exceptionReason.length < 20 || exceptionReason.length > 2000)) {
          throw new Error("Paid and approved campaign protection applies. Refresh and provide a valid documented exception.");
        }
        if (latestIsProtected && (requestedStatus === "rejected" || requestedStatus === "paused")) {
          const auditRef = db.collection("advertisementModerationAudit").doc();
          tx.create(auditRef, {
            campaignId, advertiserId: latest.advertiserId || "",
            administratorId: decoded.uid, decision: requestedStatus,
            exceptionType, reason: exceptionReason,
            paymentStatus: latest.paymentStatus, priorStatus: latest.status,
            createdAt: now,
          });
        }
        tx.update(campaignRef, {
          status: nextStatus,
          pausedBy: requestedStatus === "paused" ? "admin" : null,
          ...(packageCampaign && requestedStatus === "approved" ? { contentApproved: true } : {}),
          reviewedBy: decoded.uid,
          reviewedAt: now,
          ...(isProtectedPaidCampaign && isRestrictiveDecision ? { moderationException: { type: exceptionType, reason: exceptionReason, administratorId: decoded.uid, recordedAt: now } } : {}),
          ...(!packageCampaign && requestedStatus === "approved" ? { approvedAt: now } : {}),
          cpmUsd: packageCampaign ? 0 : Math.max(0, cpmUsd),
          cpcUsd: packageCampaign ? 0 : Math.max(0, cpcUsd),
          dailyBudgetUsd: packageCampaign ? 0 : Math.max(0, dailyBudgetUsd),
          maxImpressions: packageCampaign ? 0 : Math.max(0, Math.floor(maxImpressions)),
          updatedAt: now,
        });
      });

      const projection = await syncProjection({ db, campaignId, now });
      return res.status(200).json({
        success: true,
        campaignId,
        status: nextStatus,
        deliveryProjectionSynced: true,
        projected: projection.projected === true,
        projectionReason: projection.reason || null,
      });
    } catch (error) {
      console.error("Administrator advertisement moderation failed:", error?.message || error);
      const message = String(error?.message || "");
      if (message === "Campaign not found.") return res.status(404).json({ success: false, message });
      if (message.includes("changed during moderation") || message.includes("Paid and approved campaign protection")) return res.status(409).json({ success: false, message });
      return res.status(503).json({ success: false, message: "The moderation decision or delivery-index synchronization could not be completed. Refresh before retrying." });
    }
  });

  return router;
}

export default createAdminAdvertisementModerationRouter();
