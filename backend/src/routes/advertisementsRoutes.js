import express from "express";
import { auth, firestore } from "../config/firebaseAdmin.js";
import { FEED_PAGE_SIZE, FEED_SCAN_BATCH_SIZE, MAX_FEED_SCAN_BATCHES, campaignFairnessScore, isEligibleCampaign } from "../services/advertisementFeed.js";
import { getPartitionedAdvertisementFeed } from "../services/advertisementProjectionFeed.js";
import { getPaidPackageAdvertisementMetrics, recordPaidPackageAdvertisementEvent } from "../services/advertisementMetrics.js";
import { syncCampaignDeliveryProjection } from "../services/advertisementDeliveryProjection.js";

export function createAdvertisementsRouter({
  authProvider = auth,
  firestoreProvider = firestore,
  projectedFeedProvider = getPartitionedAdvertisementFeed,
} = {}) {
const router = express.Router();

function requireAdUser(req, res, next) {
  const header = String(req.headers.authorization || "");
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return res.status(401).json({ success: false, message: "Sign in to view sponsored posts." });
  authProvider().verifyIdToken(token, true)
    .then(async (decoded) => {
      if (decoded.email_verified !== true || decoded.firebase?.sign_in_provider === "anonymous") {
        return res.status(403).json({ success: false, message: "A verified Inclura account is required." });
      }
      const account = await authProvider().getUser(decoded.uid);
      if (account.disabled) return res.status(403).json({ success: false, message: "This account is disabled." });
      const profile = await firestoreProvider().collection("users").doc(decoded.uid).get();
      if (profile.exists && (profile.data()?.status || "active") !== "active") {
        return res.status(403).json({ success: false, message: "This Inclura account is not active." });
      }
      req.adUser = decoded;
      return next();
    })
    .catch(() => res.status(401).json({ success: false, message: "Your session is invalid or expired." }));
}

function normalizeLocation(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+state$/, "").replace(/\s+/g, " ");
}

function asDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function campaignRotationOffset(uid, day, count) {
  if (count <= 1) return 0;
  const input = `${uid}:${day}`;
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % count;
}

router.get("/preferences", requireAdUser, async (req, res) => {
  try {
    const snapshot = await firestoreProvider().collection("adUserPreferences")
      .doc(req.adUser.uid).get();
    const preferences = snapshot.exists ? snapshot.data() || {} : {};
    return res.status(200).json({
      success: true,
      allowSponsored: preferences.allowSponsored !== false,
    });
  } catch (error) {
    console.error("Sponsored-post preferences load failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "Advertising preferences are temporarily unavailable." });
  }
});

router.post("/preferences", requireAdUser, async (req, res) => {
  try {
    if (typeof req.body?.allowSponsored !== "boolean") {
      return res.status(400).json({ success: false, message: "Choose whether to allow sponsored posts." });
    }
    await firestoreProvider().collection("adUserPreferences").doc(req.adUser.uid)
      .set({ allowSponsored: req.body.allowSponsored, updatedAt: new Date() }, { merge: true });
    return res.status(200).json({ success: true, allowSponsored: req.body.allowSponsored });
  } catch (error) {
    console.error("Sponsored-post preferences update failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "Your advertising preference could not be saved." });
  }
});

router.get("/feed", requireAdUser, async (req, res) => {
  try {
    const db = firestoreProvider();
    const uid = req.adUser.uid;
    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);
    const memberPreferences = await db.collection("adUserPreferences").doc(uid).get();
    if (memberPreferences.exists && memberPreferences.data()?.allowSponsored === false) {
      return res.status(200).json({
        success: true,
        advertisements: [],
        serverNow: now.toISOString(),
        deliverySource: "member_preference",
        partitionsScanned: [],
        candidatesScanned: 0,
      });
    }

    // Enable only after projection indexes are deployed and the existing
    // campaign inventory has been backfilled. If the projection query fails,
    // fail the sponsored response closed; never fall back to a collection scan.
    if (process.env.AD_DELIVERY_PROJECTION_ENABLED === "true") {
      const projectedFeed = await projectedFeedProvider({ db, uid, now });
      return res.status(200).json(projectedFeed);
    }
    const feedStateRef = db.collection("adUserPreferences").doc(uid)
      .collection("feedState").doc("current");
    const feedStateSnapshot = await feedStateRef.get();
    const lastCampaignId = feedStateSnapshot.exists
      ? String(feedStateSnapshot.data()?.lastCampaignId || "")
      : "";
    const cursorSnapshot = lastCampaignId
      ? await db.collection("advertisements").doc(lastCampaignId).get()
      : null;

    // Query only approved campaigns whose schedules are currently active.
    // The composite index bounds database reads; a per-member cursor lets
    // successive requests move through the full active campaign set.
    const activeQuery = db.collection("advertisements")
      .where("status", "==", "approved")
      .where("startAt", "<=", now)
      .where("endAt", ">", now)
      .orderBy("startAt", "asc")
      .orderBy("endAt", "asc");

    const approvedQuery = db.collection("advertisements")
      .where("status", "==", "approved");
    let scanCursor = cursorSnapshot?.exists ? cursorSnapshot : null;
    let wrappedToStart = false;
    let compatibilityQuery = false;
    let lastScannedCampaignId = "";
    let member = {};
    const eligibleById = new Map();

    const memberSnapshot = await db.collection("users").doc(uid).get();
    member = memberSnapshot.exists ? memberSnapshot.data() || {} : {};

    // Scan bounded pages until five eligible ads are found or the safety cap is reached.
    // Persist the last evaluated campaign, not merely the last returned campaign, so
    // ineligible candidates cannot permanently hide eligible campaigns later in the queue.
    for (let page = 0; page < MAX_FEED_SCAN_BATCHES && eligibleById.size < FEED_PAGE_SIZE; page += 1) {
      let pageQuery = compatibilityQuery ? approvedQuery : activeQuery;
      if (scanCursor) pageQuery = pageQuery.startAfter(scanCursor);

      let pageSnapshot;
      try {
        pageSnapshot = await pageQuery.limit(FEED_SCAN_BATCH_SIZE).get();
      } catch (queryError) {
        const errorCode = String(queryError?.code || "").toLowerCase();
        const missingIndex = errorCode === "9" || errorCode.includes("failed-precondition");
        if (!missingIndex || compatibilityQuery) throw queryError;
        console.warn("Sponsored feed index is not ready; using bounded compatibility query.");
        compatibilityQuery = true;
        pageQuery = approvedQuery;
        if (scanCursor) pageQuery = pageQuery.startAfter(scanCursor);
        pageSnapshot = await pageQuery.limit(FEED_SCAN_BATCH_SIZE).get();
      }

      if (pageSnapshot.empty) {
        if (scanCursor && !wrappedToStart) {
          scanCursor = null;
          wrappedToStart = true;
          continue;
        }
        break;
      }

      const candidateIds = pageSnapshot.docs.map((item) => item.id);
      const hiddenSnapshot = await db.collection("adUserPreferences").doc(uid)
        .collection("hiddenAds").where("adId", "in", candidateIds).get();
      const hidden = new Set(hiddenSnapshot.docs.map((item) => item.id));
      const eligibleInQueryOrder = [];
      for (const item of pageSnapshot.docs) {
        const ad = { id: item.id, ...item.data() };
        if (isEligibleCampaign(ad, {
          uid, hidden, now, dayKey,
          memberCountry: member.country,
          memberState: member.state,
        })) {
          eligibleInQueryOrder.push({ ad, document: item });
          // Stop at the fifth eligible campaign. Advancing farther would skip
          // eligible ads that were fetched but not included in this response.
          if (eligibleById.size + eligibleInQueryOrder.length >= FEED_PAGE_SIZE) break;
        }
      }

      for (const entry of eligibleInQueryOrder) eligibleById.set(entry.ad.id, entry.ad);
      const reachedResponseLimit = eligibleById.size >= FEED_PAGE_SIZE;
      const lastDocument = reachedResponseLimit
        ? eligibleInQueryOrder[eligibleInQueryOrder.length - 1].document
        : pageSnapshot.docs[pageSnapshot.docs.length - 1];
      scanCursor = lastDocument;
      lastScannedCampaignId = lastDocument.id;
      if (reachedResponseLimit) break;

      if (pageSnapshot.docs.length < FEED_SCAN_BATCH_SIZE) {
        if (cursorSnapshot?.exists && !wrappedToStart) {
          scanCursor = null;
          wrappedToStart = true;
        } else {
          break;
        }
      }
    }

    const campaigns = [...eligibleById.values()].sort((a, b) => {
      // Fixed-price package counters live in sharded metric documents; the
      // campaign.impressions field is not authoritative for those campaigns.
      // Stable per-member/day hashing gives campaigns varied, repeatable order.
      const scoreDifference = campaignFairnessScore(uid, dayKey, a.id)
        - campaignFairnessScore(uid, dayKey, b.id);
      if (scoreDifference !== 0) return scoreDifference;
      const aTime = asDate(a.approvedAt || a.createdAt)?.getTime() || 0;
      const bTime = asDate(b.approvedAt || b.createdAt)?.getTime() || 0;
      return aTime - bTime;
    });

    if (lastScannedCampaignId) {
      await feedStateRef.set({
        lastCampaignId: lastScannedCampaignId,
        updatedAt: now,
      }, { merge: true });
    }

    const rotation = campaignRotationOffset(uid, dayKey, campaigns.length);
    const rotatedCampaigns = campaigns.length
      ? [...campaigns.slice(rotation), ...campaigns.slice(0, rotation)]
      : [];
    const responseServerNow = Date.now();
    const responseAds = rotatedCampaigns.slice(0, FEED_PAGE_SIZE)
      .map((ad) => ({
        id: ad.id,
        title: ad.title,
        description: ad.description,
        type: ad.type,
        creativeUrl: ad.creativeUrl || "",
        ctaLabel: ad.ctaLabel || "Learn more",
        ctaUrl: ad.ctaUrl || "",
        advertiserName: ad.advertiserName || ad.businessName || "Inclura advertiser",
        endAt: asDate(ad.endAt).toISOString(),
        serverNow: new Date(responseServerNow).toISOString(),
      }));
    return res.status(200).json({ success: true, advertisements: responseAds, serverNow: new Date(responseServerNow).toISOString() });
  } catch (error) {
    console.error("Sponsored feed load failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "Sponsored posts are temporarily unavailable." });
  }
});

router.post("/:adId/events", requireAdUser, async (req, res) => {
  try {
    const adId = String(req.params.adId || "");
    const eventType = String(req.body?.eventType || "");
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(adId) || !["impression", "click"].includes(eventType)) {
      return res.status(400).json({ success: false, message: "Invalid sponsored-post event." });
    }
    const db = firestoreProvider();
    const uid = req.adUser.uid;
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const memberPreferences = await db.collection("adUserPreferences").doc(uid).get();
    if (memberPreferences.exists && memberPreferences.data()?.allowSponsored === false) {
      return res.status(200).json({ success: true, recorded: false, reason: "member_opted_out" });
    }
    // Fixed-price packages use distributed counters. This path has no delivery quota.
    const packageResult = await recordPaidPackageAdvertisementEvent({ db, adId, uid, eventType, now });
    if (packageResult.reason !== "not_fixed_package") {
      return res.status(200).json({ success: true, ...packageResult });
    }
    // Legacy CPM/CPC campaigns retain their existing transactional budget enforcement.
    // One unique impression and one unique click per member, campaign and UTC day.
    const eventId = [uid, adId, eventType, day].join("_");
    const adRef = db.collection("advertisements").doc(adId);
    const eventRef = db.collection("advertisementEvents").doc(eventId);
    const result = await db.runTransaction(async (tx) => {
      const [adSnapshot, eventSnapshot] = await Promise.all([tx.get(adRef), tx.get(eventRef)]);
      if (!adSnapshot.exists) return { recorded: false, reason: "unavailable" };
      const ad = adSnapshot.data() || {};
      const start = asDate(ad.startAt);
      const end = asDate(ad.endAt);
      if (ad.status !== "approved" || !start || !end || start > now || end <= now) {
        return { recorded: false, reason: "unavailable" };
      }
      if (eventSnapshot.exists) return { recorded: false, reason: "duplicate" };
      if (Number(ad.maxImpressions || 0) > 0 && Number(ad.impressions || 0) >= Number(ad.maxImpressions)) {
        return { recorded: false, reason: "limit" };
      }
      const rate = eventType === "impression"
        ? Math.max(0, Number(ad.cpmUsd || 0)) / 1000
        : Math.max(0, Number(ad.cpcUsd || 0));
      const spent = Math.max(0, Number(ad.spentUsd || 0));
      const dailySpent = Math.max(0, Number(ad.dailySpendUsd?.[day] || 0));
      const dailyBudget = Number(ad.dailyBudgetUsd || 0);
      if (rate > 0 && (spent + rate > Number(ad.budget || 0) || (dailyBudget > 0 && dailySpent + rate > dailyBudget))) {
        return { recorded: false, reason: "budget" };
      }
      const update = {
        [eventType === "impression" ? "impressions" : "clicks"]: (Number(ad[eventType === "impression" ? "impressions" : "clicks"]) || 0) + 1,
        updatedAt: now,
      };
      if (rate > 0) {
        update.spentUsd = Number((spent + rate).toFixed(6));
        update[`dailySpendUsd.${day}`] = Number((dailySpent + rate).toFixed(6));
      }
      tx.create(eventRef, { adId, advertiserId: ad.advertiserId || "", memberId: uid, eventType, createdAt: now });
      tx.update(adRef, update);
      return { recorded: true };
    });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("Sponsored-post event failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "The sponsored-post event could not be recorded." });
  }
});


router.post("/:adId/control", requireAdUser, async (req, res) => {
  try {
    const adId = String(req.params.adId || "");
    const action = String(req.body?.action || "");
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(adId) || !["pause", "resume"].includes(action)) {
      return res.status(400).json({ success: false, message: "Choose pause or resume for a valid campaign." });
    }
    const db = firestoreProvider();
    const campaignRef = db.collection("advertisements").doc(adId);
    const now = new Date();
    const nextStatus = action === "pause" ? "paused" : "approved";
    await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(campaignRef);
      if (!snapshot.exists) throw new Error("Campaign not found.");
      const campaign = snapshot.data() || {};
      if (campaign.advertiserId !== req.adUser.uid) throw new Error("You can only manage your own campaigns.");
      if (action === "pause" && campaign.status !== "approved") {
        throw new Error("Only an active campaign can be paused.");
      }
      if (action === "resume") {
        if (campaign.status !== "paused" || campaign.pausedBy !== "advertiser") throw new Error("Only a campaign paused by you can be resumed. Administrator pauses require administrator review.");
        if (campaign.contentApproved === false) throw new Error("This campaign needs administrator review before it can resume.");
        const start = asDate(campaign.startAt);
        const end = asDate(campaign.endAt);
        if (!start || !end || start > now || end <= now) throw new Error("The campaign schedule is not currently active.");
        if (["small", "local", "regional"].includes(campaign.packageId) && campaign.paymentStatus !== "paid") {
          throw new Error("Verified payment is required before this campaign can resume.");
        }
        if (!["small", "local", "regional"].includes(campaign.packageId)) {
          const budget = Number(campaign.budget);
          const spent = Number(campaign.spentUsd || 0);
          if (!Number.isFinite(budget) || budget <= spent) throw new Error("The campaign budget has been exhausted.");
        }
      }
      tx.update(campaignRef, { status: nextStatus, pausedBy: action === "pause" ? "advertiser" : null, advertiserStatusUpdatedAt: now, updatedAt: now });
    });
    const projection = await syncCampaignDeliveryProjection({ db, campaignId: adId, now });
    return res.status(200).json({
      success: true, campaignId: adId, status: nextStatus,
      deliveryProjectionSynced: true, projected: projection.projected === true,
    });
  } catch (error) {
    const message = String(error?.message || "");
    const status = message === "Campaign not found." ? 404
      : message.includes("only manage") ? 403
      : message.includes("Only ") || message.includes("needs administrator") || message.includes("schedule") || message.includes("payment") || message.includes("budget") ? 409
      : 503;
    return res.status(status).json({ success: false, message: status === 503 ? "The campaign control could not be saved. Refresh and retry." : message });
  }
});

router.post("/:adId/appeals", requireAdUser, async (req, res) => {
  try {
    const adId = String(req.params.adId || "");
    const reason = String(req.body?.reason || "").trim();
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(adId) || reason.length < 20 || reason.length > 2000) {
      return res.status(400).json({ success: false, message: "Explain your appeal in 20 to 2,000 characters." });
    }
    const db = firestoreProvider();
    const campaignRef = db.collection("advertisements").doc(adId);
    const campaignSnapshot = await campaignRef.get();
    if (!campaignSnapshot.exists) return res.status(404).json({ success: false, message: "Campaign not found." });
    const campaign = campaignSnapshot.data() || {};
    if (campaign.advertiserId !== req.adUser.uid) return res.status(403).json({ success: false, message: "You can only appeal your own campaign." });
    if (campaign.status !== "rejected") return res.status(409).json({ success: false, message: "Only a rejected campaign can be appealed." });
    const appealRef = db.collection("advertisementAppeals").doc(adId + "_" + req.adUser.uid);
    const existing = await appealRef.get();
    if (existing.exists && existing.data()?.status === "pending") {
      return res.status(409).json({ success: false, message: "Your appeal is already awaiting review." });
    }
    const attempt = Number(existing.data()?.attempt || 0) + 1;
    await appealRef.set({
      campaignId: adId, advertiserId: req.adUser.uid,
      advertiserEmail: req.adUser.email || "", campaignTitle: campaign.title || "",
      reason, status: "pending", attempt, createdAt: new Date(),
      reviewedAt: null, reviewedBy: "",
    });
    return res.status(201).json({ success: true, appealId: appealRef.id, status: "pending" });
  } catch (error) {
    console.error("Advertisement appeal submission failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "Your appeal could not be submitted. Please try again." });
  }
});

router.get("/:adId/metrics", requireAdUser, async (req, res) => {
  try {
    const adId = String(req.params.adId || "");
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(adId)) {
      return res.status(400).json({ success: false, message: "Invalid campaign." });
    }
    const db = firestoreProvider();
    const campaignSnapshot = await db.collection("advertisements").doc(adId).get();
    if (!campaignSnapshot.exists) return res.status(404).json({ success: false, message: "Campaign not found." });
    const campaign = campaignSnapshot.data() || {};
    const isOwner = campaign.advertiserId === req.adUser.uid;
    const isAdmin = req.adUser.admin === true;
    if (!isOwner && !isAdmin) return res.status(403).json({ success: false, message: "You cannot view this campaign's reporting." });
    if (!["small", "local", "regional"].includes(campaign.packageId) || campaign.paymentStatus !== "paid") {
      return res.status(409).json({ success: false, message: "Sharded reporting is available for paid fixed-price packages." });
    }
    const day = new Date().toISOString().slice(0, 10);
    const metrics = await getPaidPackageAdvertisementMetrics({ db, adId, day });
    return res.status(200).json({ success: true, campaignId: adId, metrics });
  } catch (error) {
    console.error("Sponsored campaign metrics load failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "Campaign reporting is temporarily unavailable." });
  }
});

router.post("/:adId/hide", requireAdUser, async (req, res) => {
  try {
    const adId = String(req.params.adId || "");
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(adId)) return res.status(400).json({ success: false });
    await firestoreProvider().collection("adUserPreferences").doc(req.adUser.uid)
      .collection("hiddenAds").doc(adId).set({ adId, hiddenAt: new Date() });
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("Sponsored-post hide failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "Unable to hide this sponsored post." });
  }
});

router.post("/:adId/report", requireAdUser, async (req, res) => {
  try {
    const adId = String(req.params.adId || "");
    const reason = String(req.body?.reason || "").trim().slice(0, 500);
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(adId) || !reason) {
      return res.status(400).json({ success: false, message: "Choose a reason before reporting this sponsored post." });
    }
    const adRef = firestoreProvider().collection("advertisements").doc(adId);
    const ad = await adRef.get();
    if (!ad.exists || ad.data()?.status !== "approved") return res.status(404).json({ success: false, message: "This sponsored post is no longer available." });
    await firestoreProvider().collection("adReports").add({
      adId,
      advertiserId: ad.data()?.advertiserId || "",
      reporterId: req.adUser.uid,
      reason,
      status: "pending",
      createdAt: new Date(),
    });
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error("Sponsored-post report failed:", error?.message || error);
    return res.status(500).json({ success: false, message: "Unable to submit this sponsored-post report." });
  }
});

return router;
}

const router = createAdvertisementsRouter();
export default router;
