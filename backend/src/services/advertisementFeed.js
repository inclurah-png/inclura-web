import { normalizeAdvertisingLocation } from "./advertisingLocation.js";

// Return at most five ads while scanning bounded batches of campaign candidates.
// The cursor tracks the last evaluated candidate, including ineligible campaigns.
export const FEED_PAGE_SIZE = 5;
export const FEED_SCAN_BATCH_SIZE = 20;
export const MAX_FEED_SCAN_BATCHES = 10;

export function asDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}


// Stable per-member, per-day ordering avoids ranking fixed-price campaigns
// against the legacy impressions field (their authoritative counters are sharded).
export function campaignFairnessScore(uid, day, campaignId) {
  const input = `${uid}:${day}:${campaignId}`;
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function campaignRotationOffset(uid, day, count) {
  if (count <= 1) return 0;
  const input = `${uid}:${day}`;
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % count;
}

export function isEligibleCampaign(ad, { uid, hidden, now, dayKey, memberCountry, memberState }) {
  // Recheck canonical moderation state on every feed read. A stale projection
  // must never make a paused, rejected, or pending campaign deliverable.
  if (ad.status !== "approved") return false;
  if (ad.advertiserId === uid || hidden.has(ad.id) || ad.contentApproved === false) return false;
  if (!ad.title || !ad.description || !["image", "video", "text"].includes(ad.type)) return false;
  if (ad.type !== "text" && !String(ad.creativeUrl || "").startsWith("https://res.cloudinary.com/")) return false;

  const start = asDate(ad.startAt);
  const end = asDate(ad.endAt);
  if (!start || !end || start > now || end <= now) return false;

  const packageCampaign = ["small", "local", "regional"].includes(ad.packageId);
  if (packageCampaign) {
    if (ad.paymentStatus !== "paid") return false;
    if (["local", "regional"].includes(ad.packageId)) {
      const normalizedMemberCountry = normalizeAdvertisingLocation(memberCountry);
      const normalizedMemberState = normalizeAdvertisingLocation(memberState);
      const targetCountry = normalizeAdvertisingLocation(ad.targeting?.country);
      const targetStates = Array.isArray(ad.targeting?.states)
        ? ad.targeting.states.map(normalizeAdvertisingLocation).filter(Boolean)
        : [];
      if (
        !normalizedMemberCountry ||
        !normalizedMemberState ||
        !targetCountry ||
        normalizedMemberCountry !== targetCountry ||
        !targetStates.includes(normalizedMemberState)
      ) return false;
    }
    return true;
  }

  const budget = Number(ad.budget);
  const spent = Number(ad.spentUsd || 0);
  if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(spent) || spent >= budget) return false;

  const dailyCap = Number(ad.dailyBudgetUsd || 0);
  const dailySpent = Number(ad.dailySpendUsd?.[dayKey] || 0);
  if (!Number.isFinite(dailyCap) || !Number.isFinite(dailySpent)) return false;
  if (dailyCap > 0 && dailySpent >= dailyCap) return false;

  const maxImpressions = Number(ad.maxImpressions || 0);
  const impressions = Number(ad.impressions || 0);
  if (!Number.isFinite(maxImpressions) || !Number.isFinite(impressions)) return false;
  if (maxImpressions > 0 && impressions >= maxImpressions) return false;
  return true;
}
