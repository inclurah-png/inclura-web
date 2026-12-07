import express from "express";
import { auth, firestore } from "../config/firebaseAdmin.js";

const router = express.Router();

function requireAdUser(req, res, next) {
  const header = String(req.headers.authorization || "");
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return res.status(401).json({ success: false, message: "Sign in to view sponsored posts." });
  auth().verifyIdToken(token, true)
    .then(async (decoded) => {
      if (decoded.email_verified !== true || decoded.firebase?.sign_in_provider === "anonymous") {
        return res.status(403).json({ success: false, message: "A verified Inclura account is required." });
      }
      const account = await auth().getUser(decoded.uid);
      if (account.disabled) return res.status(403).json({ success: false, message: "This account is disabled." });
      const profile = await firestore().collection("users").doc(decoded.uid).get();
      if (profile.exists && (profile.data()?.status || "active") !== "active") {
        return res.status(403).json({ success: false, message: "This Inclura account is not active." });
      }
      req.adUser = decoded;
      return next();
    })
    .catch(() => res.status(401).json({ success: false, message: "Your session is invalid or expired." }));
}

function normalizeLocation(value) {
  return String(value || "").trim().toLowerCase().replace(/\\s+state$/, "").replace(/\\s+/g, " ");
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

router.get("/feed", requireAdUser, async (req, res) => {
  try {
    const db = firestore();
    const uid = req.adUser.uid;
    const [campaignsSnapshot, hiddenSnapshot, memberSnapshot] = await Promise.all([
      db.collection("advertisements").where("status", "==", "approved").get(),
      db.collection("adUserPreferences").doc(uid).collection("hiddenAds").get(),
      db.collection("users").doc(uid).get(),
    ]);
    const hidden = new Set(hiddenSnapshot.docs.map((item) => item.id));
    const member = memberSnapshot.exists ? memberSnapshot.data() || {} : {};
    const memberCountry = normalizeLocation(member.country);
    const memberState = normalizeLocation(member.state);
    const now = new Date();
    const dayKey = now.toISOString().slice(0, 10);
    const campaigns = campaignsSnapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .filter((ad) => {
        if (ad.advertiserId === uid || hidden.has(ad.id)) return false;
        if (!ad.title || !ad.description || !["image", "video", "text"].includes(ad.type)) return false;
        if (ad.type !== "text" && !String(ad.creativeUrl || "").startsWith("https://res.cloudinary.com/")) return false;
        const start = asDate(ad.startAt);
        const end = asDate(ad.endAt);
        if (!start || !end || start > now || end <= now) return false;
        const packageCampaign = ["small", "local", "regional"].includes(ad.packageId);
        if (packageCampaign && ad.paymentStatus !== "paid") return false;
        if (!packageCampaign && (Number(ad.budget || 0) <= 0 || Number(ad.spentUsd || 0) >= Number(ad.budget || 0))) return false;
        if (packageCampaign && ["local", "regional"].includes(ad.packageId)) {
          const targetCountry = normalizeLocation(ad.targeting?.country);
          const targetStates = Array.isArray(ad.targeting?.states)
            ? ad.targeting.states.map(normalizeLocation).filter(Boolean)
            : [];
          if (!memberCountry || !memberState || !targetCountry || memberCountry !== targetCountry || !targetStates.includes(memberState)) return false;
        }
        const dailyCap = Number(ad.dailyBudgetUsd || 0);
        if (!packageCampaign && dailyCap > 0 && Number(ad.dailySpendUsd?.[dayKey] || 0) >= dailyCap) return false;
        if (!packageCampaign && Number(ad.maxImpressions || 0) > 0 && Number(ad.impressions || 0) >= Number(ad.maxImpressions)) return false;
        return true;
      })
      .sort((a, b) => {
        const deliveryDifference = Number(a.impressions || 0) - Number(b.impressions || 0);
        if (deliveryDifference !== 0) return deliveryDifference;
        const aTime = asDate(a.approvedAt || a.createdAt)?.getTime() || 0;
        const bTime = asDate(b.approvedAt || b.createdAt)?.getTime() || 0;
        return aTime - bTime;
      });
    const rotation = campaignRotationOffset(uid, dayKey, campaigns.length);
    const rotatedCampaigns = campaigns.length
      ? [...campaigns.slice(rotation), ...campaigns.slice(0, rotation)]
      : [];
    const responseAds = rotatedCampaigns.slice(0, 5)
      .map((ad) => ({
        id: ad.id,
        title: ad.title,
        description: ad.description,
        type: ad.type,
        creativeUrl: ad.creativeUrl || "",
        ctaLabel: ad.ctaLabel || "Learn more",
        ctaUrl: ad.ctaUrl || "",
        advertiserName: ad.advertiserName || ad.businessName || "Inclura advertiser",
      }));
    return res.status(200).json({ success: true, advertisements: responseAds });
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
    const db = firestore();
    const uid = req.adUser.uid;
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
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
      const packageCampaign = ["small", "local", "regional"].includes(ad.packageId) && ad.paymentStatus === "paid";
      const rate = packageCampaign ? 0 : (eventType === "impression"
        ? Math.max(0, Number(ad.cpmUsd || 0)) / 1000
        : Math.max(0, Number(ad.cpcUsd || 0)));
      const spent = Math.max(0, Number(ad.spentUsd || 0));
      const dailySpent = Math.max(0, Number(ad.dailySpendUsd?.[day] || 0));
      const dailyBudget = Number(ad.dailyBudgetUsd || 0);
      if (!packageCampaign && Number(ad.maxImpressions || 0) > 0 && Number(ad.impressions || 0) >= Number(ad.maxImpressions)) {
        return { recorded: false, reason: "limit" };
      }
      if (!packageCampaign && rate > 0 && (spent + rate > Number(ad.budget || 0) || (dailyBudget > 0 && dailySpent + rate > dailyBudget))) {
        return { recorded: false, reason: "budget" };
      }
      const metricName = eventType === "impression" ? "impressions" : "clicks";
      const dailyMetric = ad.dailyMetrics?.[day] || {};
      const update = {
        [metricName]: (Number(ad[metricName]) || 0) + 1,
        [`dailyMetrics.${day}.${metricName}`]: (Number(dailyMetric[metricName]) || 0) + 1,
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

router.post("/:adId/hide", requireAdUser, async (req, res) => {
  try {
    const adId = String(req.params.adId || "");
    if (!/^[A-Za-z0-9_-]{1,150}$/.test(adId)) return res.status(400).json({ success: false });
    await firestore().collection("adUserPreferences").doc(req.adUser.uid)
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
    const adRef = firestore().collection("advertisements").doc(adId);
    const ad = await adRef.get();
    if (!ad.exists || ad.data()?.status !== "approved") return res.status(404).json({ success: false, message: "This sponsored post is no longer available." });
    await firestore().collection("adReports").add({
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

export default router;
