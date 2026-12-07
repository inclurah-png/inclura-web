import {
  planQuotaLease,
  usdToMicros,
} from "./advertisementQuota.js";

function asNonNegativeInteger(value, fallback = "0") {
  const parsed = BigInt(value ?? fallback);
  if (parsed < 0n) throw new RangeError("Accounting values cannot be negative");
  return parsed;
}

function add(left, right) {
  return (asNonNegativeInteger(left) + asNonNegativeInteger(right)).toString();
}

function subtract(left, right) {
  const result = asNonNegativeInteger(left) - asNonNegativeInteger(right);
  if (result < 0n) throw new RangeError("Reservation accounting underflow");
  return result.toString();
}

function toSafeCount(value) {
  const parsed = Number(value || 0);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new TypeError("Impression accounting must be a non-negative safe integer");
  }
  return parsed;
}

function activeCampaign(ad, now) {
  const start = ad.startAt?.toDate ? ad.startAt.toDate() : new Date(ad.startAt);
  const end = ad.endAt?.toDate ? ad.endAt.toDate() : new Date(ad.endAt);
  return ad.status === "approved"
    && Number.isFinite(start.getTime())
    && Number.isFinite(end.getTime())
    && start <= now
    && end > now;
}

/**
 * Reserve a bounded quota lease in a single allocator transaction.
 *
 * The allocator document is intentionally touched only when a lease is
 * created/replenished, not for each impression/click. Event workers can later
 * spend against separate lease documents without incrementing campaign totals.
 */
export async function reserveAdvertisementQuotaLease({
  db,
  adId,
  leaseId,
  day,
  requestedUsdMicros,
  requestedImpressionSlots = "0",
  expiresAt,
  now = new Date(),
}) {
  if (!db || !adId || !leaseId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new TypeError("Database, campaign, lease and UTC day are required");
  }
  const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (!Number.isFinite(expiry.getTime()) || expiry <= now) {
    throw new TypeError("Lease expiry must be later than now");
  }

  const campaignRef = db.collection("advertisements").doc(adId);
  const allocatorRef = db.collection("advertisementQuotaAllocators").doc(adId);
  const leaseRef = db.collection("advertisementQuotaLeases").doc(leaseId);

  return db.runTransaction(async (tx) => {
    const [campaignSnapshot, allocatorSnapshot, leaseSnapshot] = await Promise.all([
      tx.get(campaignRef),
      tx.get(allocatorRef),
      tx.get(leaseRef),
    ]);
    if (!campaignSnapshot.exists) return { allocated: false, reason: "unavailable" };
    if (leaseSnapshot.exists) return { allocated: false, reason: "lease_exists" };

    const campaign = campaignSnapshot.data() || {};
    if (!activeCampaign(campaign, now)) return { allocated: false, reason: "unavailable" };

    const allocator = allocatorSnapshot.exists ? allocatorSnapshot.data() || {} : {};
    const dailyCommitted = allocator.dailyCommittedSpendMicrosByDay?.[day]
      ?? usdToMicros(Number(campaign.dailySpendUsd?.[day] || 0).toFixed(6));
    const dailyReserved = allocator.dailyReservedSpendMicrosByDay?.[day] || "0";
    const committedSpend = allocator.committedSpendMicros
      ?? usdToMicros(Number(campaign.spentUsd || 0).toFixed(6));
    const committedImpressions = allocator.committedImpressions
      ?? String(toSafeCount(campaign.impressions));
    const plan = planQuotaLease({
      requestedUsdMicros,
      totalBudgetMicros: usdToMicros(Number(campaign.budget || 0).toFixed(6)),
      committedSpendMicros: committedSpend,
      reservedSpendMicros: allocator.reservedSpendMicros || "0",
      dailyBudgetMicros: usdToMicros(Number(campaign.dailyBudgetUsd || 0).toFixed(6)),
      dailyCommittedSpendMicros: dailyCommitted,
      dailyReservedSpendMicros: dailyReserved,
      requestedImpressionSlots,
      maxImpressions: String(toSafeCount(campaign.maxImpressions)),
      committedImpressions,
      reservedImpressionSlots: allocator.reservedImpressionSlots || "0",
    });
    if (!plan.canAllocate) return { allocated: false, reason: "quota_exhausted" };

    const version = Number(campaign.accountingVersion || 1);
    if (!Number.isSafeInteger(version) || version < 1) {
      throw new TypeError("Campaign accountingVersion must be a positive safe integer");
    }

    const nextAllocator = {
      committedSpendMicros: committedSpend,
      reservedSpendMicros: add(allocator.reservedSpendMicros || "0", plan.spendMicros),
      dailyCommittedSpendMicrosByDay: {
        ...(allocator.dailyCommittedSpendMicrosByDay || {}),
        [day]: dailyCommitted,
      },
      dailyReservedSpendMicrosByDay: {
        ...(allocator.dailyReservedSpendMicrosByDay || {}),
        [day]: add(dailyReserved, plan.spendMicros),
      },
      committedImpressions,
      reservedImpressionSlots: add(allocator.reservedImpressionSlots || "0", plan.impressionSlots),
      updatedAt: now,
    };

    tx.create(leaseRef, {
      adId,
      day,
      status: "active",
      campaignVersion: version,
      reservedSpendMicros: plan.spendMicros,
      remainingSpendMicros: plan.spendMicros,
      usedSpendMicros: "0",
      reservedImpressionSlots: plan.impressionSlots,
      remainingImpressionSlots: plan.impressionSlots,
      usedImpressions: 0,
      usedClicks: 0,
      expiresAt: expiry,
      createdAt: now,
      updatedAt: now,
    });
    if (allocatorSnapshot.exists) tx.set(allocatorRef, nextAllocator);
    else tx.create(allocatorRef, nextAllocator);

    return {
      allocated: true,
      leaseId,
      spendMicros: plan.spendMicros,
      impressionSlots: plan.impressionSlots,
      campaignVersion: version,
    };
  });
}
