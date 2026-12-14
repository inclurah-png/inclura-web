import { normalizeAdvertisingLocation } from "./advertisingLocation.js";

export const AD_DELIVERY_PARTITIONS = 32;
const PAID_PACKAGES = new Set(["small", "local", "regional"]);

function stableHash(value) {
  let hash = 2166136261;
  for (const character of String(value)) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function campaignDeliveryPartition(campaignId, partitions = AD_DELIVERY_PARTITIONS) {
  if (!campaignId || !Number.isInteger(partitions) || partitions < 1) {
    throw new TypeError("A campaign ID and positive partition count are required");
  }
  return stableHash(campaignId) % partitions;
}

function asDate(value) {
  if (!value) return null;
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Return a safe, non-identifying reason why a canonical campaign cannot be
 * projected. Keep this predicate aligned with buildCampaignDeliveryProjection.
 */
export function getCampaignDeliveryProjectionIneligibilityReason({ campaignId, campaign, now = new Date() }) {
  if (!campaignId) return "missing_campaign_id";
  if (!campaign || typeof campaign !== "object") return "invalid_campaign";
  if (campaign.status !== "approved") return "status_not_approved";
  if (campaign.contentApproved === false) return "content_not_approved";

  const startAt = asDate(campaign.startAt);
  if (!startAt) return "invalid_or_missing_start_at";
  const endAt = asDate(campaign.endAt);
  if (!endAt) return "invalid_or_missing_end_at";
  if (endAt <= now) return "campaign_expired";

  const packageId = String(campaign.packageId || "");
  if (PAID_PACKAGES.has(packageId) && campaign.paymentStatus !== "paid") {
    return "fixed_package_not_paid";
  }
  return null;
}

/**
 * Build a denormalized, query-oriented projection from the canonical campaign.
 * This is deliberately a pure function; lifecycle wiring and backfill are
 * separate reviewed steps. Canonical payment/moderation/schedule state wins.
 */
export function buildCampaignDeliveryProjection({ campaignId, campaign, now = new Date() }) {
  if (getCampaignDeliveryProjectionIneligibilityReason({ campaignId, campaign, now })) return null;

  const startAt = asDate(campaign.startAt);
  const endAt = asDate(campaign.endAt);
  const packageId = String(campaign.packageId || "");

  const country = normalizeAdvertisingLocation(campaign.targeting?.country);
  const states = Array.isArray(campaign.targeting?.states)
    ? [...new Set(campaign.targeting.states.map(normalizeAdvertisingLocation).filter(Boolean))].sort()
    : [];

  return {
    campaignId: String(campaignId),
    partition: campaignDeliveryPartition(campaignId),
    packageId,
    advertiserId: String(campaign.advertiserId || ""),
    status: startAt > now ? "scheduled" : "active",
    paymentStatus: String(campaign.paymentStatus || ""),
    targeting: {
      country,
      states,
      scope: states.length ? (states.length === 1 ? "state" : "multi_state") : (country ? "country" : "global"),
    },
    startAt,
    endAt,
    sourceUpdatedAt: asDate(campaign.updatedAt || campaign.approvedAt || campaign.createdAt),
    projectionVersion: 1,
    projectedAt: now,
  };
}

/**
 * Transactionally synchronize one projection from its canonical campaign.
 * Callers must invoke this from trusted lifecycle paths; this function does
 * not expose a client-writable endpoint or alter canonical campaign records.
 */
export async function syncCampaignDeliveryProjection({ db, campaignId, now = new Date() }) {
  if (!db || !campaignId) throw new TypeError("Firestore and campaign ID are required");
  const campaignRef = db.collection("advertisements").doc(campaignId);
  const projectionRef = db.collection("advertisementDeliveryProjections").doc(campaignId);

  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(campaignRef);
    if (!snapshot.exists) {
      tx.delete(projectionRef);
      return { projected: false, reason: "campaign_missing" };
    }
    const projection = buildCampaignDeliveryProjection({
      campaignId,
      campaign: snapshot.data() || {},
      now,
    });
    if (!projection) {
      tx.delete(projectionRef);
      return { projected: false, reason: "not_deliverable" };
    }
    tx.set(projectionRef, projection);
    return { projected: true, partition: projection.partition };
  });
}
