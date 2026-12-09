import {
  advertisementEventId,
  microsToUsd,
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


function asDate(value) {
  return value?.toDate ? value.toDate() : new Date(value);
}

function addCount(left, right) {
  const result = Number(left || 0) + Number(right || 0);
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new RangeError("Event count exceeds the safe integer range");
  }
  return result;
}

/**
 * Record one event against a previously reserved lease. This transaction
 * touches the lease partition and idempotency document, never campaign totals.
 * spendMicros must be calculated by trusted server code from the campaign rate.
 */
export async function recordAdvertisementQuotaLeaseEvent({
  db,
  adId,
  leaseId,
  uid,
  eventType,
  day,
  spendMicros,
  now = new Date(),
}) {
  if (!db || !adId || !leaseId || !/^[A-Za-z0-9_-]{1,180}$/.test(leaseId) || !uid || !["impression", "click"].includes(eventType)) {
    throw new TypeError("Database, campaign, lease, member and valid event type are required");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day !== now.toISOString().slice(0, 10)) {
    throw new TypeError("Event day must match the current UTC day");
  }
  if (spendMicros === undefined || spendMicros === null) throw new TypeError("Trusted event spend is required");
  const charge = asNonNegativeInteger(spendMicros, "spendMicros");
  const eventId = advertisementEventId({ uid, adId, eventType, day });
  const campaignRef = db.collection("advertisements").doc(adId);
  const leaseRef = db.collection("advertisementQuotaLeases").doc(leaseId);
  const eventRef = db.collection("advertisementEvents").doc(eventId);

  return db.runTransaction(async (tx) => {
    const [campaignSnapshot, leaseSnapshot, eventSnapshot] = await Promise.all([
      tx.get(campaignRef),
      tx.get(leaseRef),
      tx.get(eventRef),
    ]);
    if (!campaignSnapshot.exists || !leaseSnapshot.exists) {
      return { recorded: false, reason: "unavailable" };
    }
    if (eventSnapshot.exists) return { recorded: false, reason: "duplicate" };

    const campaign = campaignSnapshot.data() || {};
    const lease = leaseSnapshot.data() || {};
    const leaseExpiry = asDate(lease.expiresAt);
    if (!activeCampaign(campaign, now)
      || lease.adId !== adId
      || lease.day !== day
      || lease.status !== "active"
      || !Number.isFinite(leaseExpiry.getTime())
      || leaseExpiry <= now
      || Number(lease.campaignVersion) !== Number(campaign.accountingVersion || 1)) {
      return { recorded: false, reason: "unavailable" };
    }

    const remainingSpend = asNonNegativeInteger(lease.remainingSpendMicros);
    if (charge > remainingSpend) return { recorded: false, reason: "budget" };
    const isImpression = eventType === "impression";
    const remainingSlots = asNonNegativeInteger(lease.remainingImpressionSlots);
    if (isImpression && remainingSlots === 0n) return { recorded: false, reason: "limit" };

    const usedSpendMicros = add(lease.usedSpendMicros || "0", charge.toString());
    const nextLease = {
      remainingSpendMicros: subtractMicros(remainingSpend, charge),
      usedSpendMicros,
      remainingImpressionSlots: isImpression
        ? subtractMicros(remainingSlots, 1n)
        : remainingSlots.toString(),
      usedImpressions: isImpression ? addCount(lease.usedImpressions, 1) : toSafeCount(lease.usedImpressions),
      usedClicks: isImpression ? toSafeCount(lease.usedClicks) : addCount(lease.usedClicks, 1),
      updatedAt: now,
    };
    tx.create(eventRef, {
      adId,
      leaseId,
      advertiserId: campaign.advertiserId || "",
      memberId: uid,
      eventType,
      day,
      spendMicros: charge.toString(),
      createdAt: now,
    });
    tx.update(leaseRef, nextLease);
    return { recorded: true, eventId };
  });
}

function subtractMicros(left, right) {
  const result = asNonNegativeInteger(left) - asNonNegativeInteger(right);
  if (result < 0n) throw new RangeError("Lease quota underflow");
  return result.toString();
}

/**
 * Close an expired lease after its in-flight grace period. The allocator
 * transaction releases unused reservations and commits actual usage exactly
 * once, then refreshes the legacy campaign reporting counters.
 */
export async function closeAdvertisementQuotaLease({
  db,
  leaseId,
  now = new Date(),
  graceMs = 30_000,
}) {
  if (!db || !leaseId || !Number.isSafeInteger(graceMs) || graceMs < 0) {
    throw new TypeError("Database, lease ID and a non-negative grace period are required");
  }
  const leaseRef = db.collection("advertisementQuotaLeases").doc(leaseId);

  return db.runTransaction(async (tx) => {
    const leaseSnapshot = await tx.get(leaseRef);
    if (!leaseSnapshot.exists) return { closed: false, reason: "unavailable" };
    const lease = leaseSnapshot.data() || {};
    if (lease.status === "closed") return { closed: false, reason: "already_closed" };
    if (lease.status !== "active") return { closed: false, reason: "unavailable" };
    const expiry = asDate(lease.expiresAt);
    if (!Number.isFinite(expiry.getTime()) || now.getTime() < expiry.getTime() + graceMs) {
      return { closed: false, reason: "grace_period" };
    }

    const campaignRef = db.collection("advertisements").doc(lease.adId);
    const allocatorRef = db.collection("advertisementQuotaAllocators").doc(lease.adId);
    const [campaignSnapshot, allocatorSnapshot] = await Promise.all([
      tx.get(campaignRef),
      tx.get(allocatorRef),
    ]);
    if (!campaignSnapshot.exists || !allocatorSnapshot.exists) {
      throw new Error("Cannot reconcile a lease without its campaign and allocator records");
    }
    const campaign = campaignSnapshot.data() || {};
    const allocator = allocatorSnapshot.data() || {};
    const day = lease.day;
    const usedSpend = asNonNegativeInteger(lease.usedSpendMicros || "0");
    const usedImpressions = toSafeCount(lease.usedImpressions);
    const usedClicks = toSafeCount(lease.usedClicks);
    const dailyReserved = allocator.dailyReservedSpendMicrosByDay?.[day] || "0";
    const dailyCommitted = allocator.dailyCommittedSpendMicrosByDay?.[day]
      ?? usdToMicros(Number(campaign.dailySpendUsd?.[day] || 0).toFixed(6));
    const committedSpend = add(allocator.committedSpendMicros || "0", usedSpend.toString());
    const dailyCommittedNext = add(dailyCommitted, usedSpend.toString());
    const committedImpressions = addCount(allocator.committedImpressions, usedImpressions);
    const committedClicks = addCount(allocator.committedClicks ?? campaign.clicks, usedClicks);
    const nextAllocator = {
      ...allocator,
      committedSpendMicros: committedSpend,
      reservedSpendMicros: subtractMicros(
        allocator.reservedSpendMicros || "0",
        lease.reservedSpendMicros || "0",
      ),
      dailyCommittedSpendMicrosByDay: {
        ...(allocator.dailyCommittedSpendMicrosByDay || {}),
        [day]: dailyCommittedNext,
      },
      dailyReservedSpendMicrosByDay: {
        ...(allocator.dailyReservedSpendMicrosByDay || {}),
        [day]: subtractMicros(dailyReserved, lease.reservedSpendMicros || "0"),
      },
      committedImpressions,
      reservedImpressionSlots: subtractMicros(
        allocator.reservedImpressionSlots || "0",
        lease.reservedImpressionSlots || "0",
      ),
      committedClicks,
      updatedAt: now,
    };
    const dailySpendUsd = {
      ...(campaign.dailySpendUsd || {}),
      [day]: Number(microsToUsd(dailyCommittedNext)),
    };
    tx.update(allocatorRef, nextAllocator);
    tx.update(campaignRef, {
      spentUsd: Number(microsToUsd(committedSpend)),
      dailySpendUsd,
      impressions: committedImpressions,
      clicks: committedClicks,
      updatedAt: now,
    });
    tx.update(leaseRef, {
      status: "closed",
      closedAt: now,
      releasedSpendMicros: subtractMicros(
        lease.reservedSpendMicros || "0",
        usedSpend.toString(),
      ),
      releasedImpressionSlots: subtractMicros(
        lease.reservedImpressionSlots || "0",
        String(usedImpressions),
      ),
      updatedAt: now,
    });
    return {
      closed: true,
      committedSpendMicros: usedSpend.toString(),
      committedImpressions: usedImpressions,
      committedClicks: usedClicks,
    };
  });
}
