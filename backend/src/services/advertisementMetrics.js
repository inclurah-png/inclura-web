import { createHash } from "node:crypto";

export const ADVERTISEMENT_METRIC_SHARDS = 32;
const FIXED_PRICE_PACKAGES = new Set(["small", "local", "regional"]);

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function shardFor(value) {
  return Number.parseInt(sha256(value).slice(0, 8), 16) % ADVERTISEMENT_METRIC_SHARDS;
}

function asDate(value) {
  if (!value) return null;
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function advertisementMetricEventId({ uid, adId, eventType, day }) {
  return sha256([uid, adId, eventType, day].join(":"));
}

export function advertisementMetricShardId({ adId, day, shard, scope }) {
  if (scope === "lifetime") return `${adId}_${shard}`;
  return `${adId}_${day}_${shard}`;
}

/**
 * Fixed-price packages are measured in 32 deterministic shards.
 * The idempotency event and both aggregate writes commit atomically.
 * This path deliberately does not inspect budget, CPM/CPC, daily caps,
 * or impression ceilings: a paid package is delivered for its purchased term.
 */
export async function recordPaidPackageAdvertisementEvent({
  db,
  adId,
  uid,
  eventType,
  now = new Date(),
}) {
  if (!db || !adId || !uid || !["impression", "click"].includes(eventType)) {
    throw new TypeError("Database, campaign, member and valid event type are required");
  }
  const day = now.toISOString().slice(0, 10);
  const eventId = advertisementMetricEventId({ uid, adId, eventType, day });
  const shard = shardFor(eventId);
  const campaignRef = db.collection("advertisements").doc(adId);
  const eventRef = db.collection("advertisementEvents").doc(eventId);
  const lifetimeRef = db.collection("advertisementMetricShards")
    .doc(advertisementMetricShardId({ adId, shard, scope: "lifetime" }));
  const dailyRef = db.collection("advertisementMetricShards")
    .doc(advertisementMetricShardId({ adId, day, shard, scope: "daily" }));

  return db.runTransaction(async (tx) => {
    const [campaignSnapshot, eventSnapshot, lifetimeSnapshot, dailySnapshot] = await Promise.all([
      tx.get(campaignRef),
      tx.get(eventRef),
      tx.get(lifetimeRef),
      tx.get(dailyRef),
    ]);
    if (!campaignSnapshot.exists) return { recorded: false, reason: "unavailable" };
    const campaign = campaignSnapshot.data() || {};
    if (!FIXED_PRICE_PACKAGES.has(campaign.packageId)) {
      return { recorded: false, reason: "not_fixed_package" };
    }
    if (campaign.paymentStatus !== "paid") {
      return { recorded: false, reason: "unavailable" };
    }
    const start = asDate(campaign.startAt);
    const end = asDate(campaign.endAt);
    if (campaign.status !== "approved" || !start || !end || start > now || end <= now) {
      return { recorded: false, reason: "unavailable" };
    }
    if (eventSnapshot.exists) return { recorded: false, reason: "duplicate" };

    const metricName = eventType === "impression" ? "impressions" : "clicks";
    const increment = (snapshot) => ({
      adId,
      scope: snapshot === dailySnapshot ? "daily" : "lifetime",
      ...(snapshot === dailySnapshot ? { day } : {}),
      shard,
      impressions: Number(snapshot.data()?.impressions || 0) + (metricName === "impressions" ? 1 : 0),
      clicks: Number(snapshot.data()?.clicks || 0) + (metricName === "clicks" ? 1 : 0),
      updatedAt: now,
    });

    tx.create(eventRef, {
      adId,
      advertiserId: campaign.advertiserId || "",
      memberId: uid,
      eventType,
      day,
      metricShard: shard,
      createdAt: now,
    });
    tx.set(lifetimeRef, increment(lifetimeSnapshot));
    tx.set(dailyRef, increment(dailySnapshot));
    return { recorded: true, eventId, shard };
  });
}

export async function getPaidPackageAdvertisementMetrics({ db, adId, day }) {
  if (!db || !adId || !/^\\d{4}-\\d{2}-\\d{2}$/.test(day)) {
    throw new TypeError("Database, campaign and valid UTC day are required");
  }
  const shards = db.collection("advertisementMetricShards");
  const [lifetimeSnapshot, dailySnapshot] = await Promise.all([
    shards.where("adId", "==", adId).where("scope", "==", "lifetime").get(),
    shards.where("adId", "==", adId).where("scope", "==", "daily").where("day", "==", day).get(),
  ]);
  const total = (snapshot) => snapshot.docs.reduce((sum, item) => {
    const data = item.data() || {};
    sum.impressions += Number(data.impressions || 0);
    sum.clicks += Number(data.clicks || 0);
    return sum;
  }, { impressions: 0, clicks: 0 });
  return { lifetime: total(lifetimeSnapshot), today: total(dailySnapshot) };
}
