import test from "node:test";
import assert from "node:assert/strict";
import {
  advertisementMetricEventId,
  advertisementMetricShardId,
  getPaidPackageAdvertisementMetrics,
  recordPaidPackageAdvertisementEvent,
  ADVERTISEMENT_METRIC_SHARDS,
} from "../src/services/advertisementMetrics.js";

class MemoryFirestore {
  constructor(seed = {}) { this.documents = new Map(Object.entries(seed)); this.tail = Promise.resolve(); }
  collection(name) {
    const db = this;
    return {
      doc: (id) => ({ path: `${name}/${id}` }),
      where(field, operator, value) {
        const filters = [[field, operator, value]];
        const query = {
          where(nextField, nextOperator, nextValue) {
            return db.collection(name).whereMany([...filters, [nextField, nextOperator, nextValue]]);
          },
          get: async () => ({
            docs: [...db.documents.entries()]
              .filter(([path, data]) => path.startsWith(`${name}/`)
                && filters.every(([key, op, expected]) => op === "==" && data[key] === expected))
              .map(([path, data]) => ({ id: path.slice(name.length + 1), data: () => structuredClone(data) })),
          }),
        };
        return query;
      },
      whereMany(filters) {
        return {
          where(nextField, nextOperator, nextValue) {
            return db.collection(name).whereMany([...filters, [nextField, nextOperator, nextValue]]);
          },
          get: async () => ({
            docs: [...db.documents.entries()]
              .filter(([path, data]) => path.startsWith(`${name}/`)
                && filters.every(([key, op, expected]) => op === "==" && data[key] === expected))
              .map(([path, data]) => ({ id: path.slice(name.length + 1), data: () => structuredClone(data) })),
          }),
        };
      },
    };
  }
  async runTransaction(callback) {
    const previous = this.tail;
    let release;
    this.tail = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      const writes = [];
      const tx = {
      get: async (ref) => {
        const value = this.documents.get(ref.path);
        return { exists: value !== undefined, data: () => value === undefined ? undefined : structuredClone(value) };
      },
      create: (ref, value) => writes.push({ type: "create", path: ref.path, value }),
      set: (ref, value) => writes.push({ type: "set", path: ref.path, value }),
    };
      const result = await callback(tx);
      for (const write of writes) {
        if (write.type === "create" && this.documents.has(write.path)) throw new Error("already exists");
        this.documents.set(write.path, structuredClone(write.value));
      }
      return result;
    } finally {
      release();
    }
  }
}

const now = new Date("2026-12-07T12:00:00.000Z");
const paidCampaign = {
  packageId: "small",
  paymentStatus: "paid",
  status: "approved",
  startAt: new Date("2026-12-01T00:00:00.000Z"),
  endAt: new Date("2027-01-01T00:00:00.000Z"),
  advertiserId: "advertiser-1",
  // Deliberately zeroed: fixed-price packages do not use these fields.
  budget: 0,
  dailyBudgetUsd: 0,
  maxImpressions: 0,
  cpmUsd: 0,
  cpcUsd: 0,
};

function dbFor(campaign = paidCampaign) {
  return new MemoryFirestore({ "advertisements/ad-1": structuredClone(campaign) });
}

test("event IDs are stable, opaque and separate by member, campaign, type and UTC day", () => {
  const base = { uid: "member-1", adId: "ad-1", eventType: "impression", day: "2026-12-07" };
  assert.equal(advertisementMetricEventId(base), advertisementMetricEventId(base));
  assert.notEqual(advertisementMetricEventId(base), advertisementMetricEventId({ ...base, uid: "member-2" }));
  assert.notEqual(advertisementMetricEventId(base), advertisementMetricEventId({ ...base, eventType: "click" }));
});

test("metric shard IDs keep lifetime and daily partitions separate", () => {
  assert.equal(advertisementMetricShardId({ adId: "ad-1", shard: 4, scope: "lifetime" }), "ad-1_4");
  assert.equal(advertisementMetricShardId({ adId: "ad-1", day: "2026-12-07", shard: 4, scope: "daily" }), "ad-1_2026-12-07_4");
  assert.equal(ADVERTISEMENT_METRIC_SHARDS, 32);
});

test("paid package events update two metric shards and never update the campaign document", async () => {
  const db = dbFor();
  const before = db.documents.get("advertisements/ad-1");
  const result = await recordPaidPackageAdvertisementEvent({ db, adId: "ad-1", uid: "member-1", eventType: "impression", now });
  assert.equal(result.recorded, true);
  assert.deepEqual(db.documents.get("advertisements/ad-1"), before);
  const metrics = [...db.documents.entries()].filter(([path]) => path.startsWith("advertisementMetricShards/"));
  assert.equal(metrics.length, 2);
  assert.equal(metrics.reduce((sum, [, value]) => sum + value.impressions, 0), 2);
  assert.equal(metrics.reduce((sum, [, value]) => sum + value.clicks, 0), 0);
});

test("duplicate event submissions are idempotent and do not increment shards twice", async () => {
  const db = dbFor();
  const input = { db, adId: "ad-1", uid: "member-1", eventType: "click", now };
  const results = await Promise.all([
    recordPaidPackageAdvertisementEvent(input),
    recordPaidPackageAdvertisementEvent(input),
  ]);
  assert.equal(results.filter((result) => result.recorded).length, 1);
  assert.equal(results.filter((result) => result.reason === "duplicate").length, 1);
  const metrics = [...db.documents.entries()].filter(([path]) => path.startsWith("advertisementMetricShards/"));
  assert.equal(metrics.reduce((sum, [, value]) => sum + value.clicks, 0), 2);
});

test("paid package delivery is not blocked by zero budgets or zero impression ceilings", async () => {
  const db = dbFor({ ...paidCampaign, packageId: "regional", budget: 0, maxImpressions: 0, dailyBudgetUsd: 0 });
  const result = await recordPaidPackageAdvertisementEvent({ db, adId: "ad-1", uid: "member-2", eventType: "impression", now });
  assert.equal(result.recorded, true);
});

test("member events distribute across multiple deterministic shards", async () => {
  const db = dbFor();
  const results = await Promise.all(Array.from({ length: 64 }, (_, index) =>
    recordPaidPackageAdvertisementEvent({
      db, adId: "ad-1", uid: `member-${index}`, eventType: "impression", now,
    })
  ));
  assert.equal(results.filter((result) => result.recorded).length, 64);
  const lifetimeShards = [...db.documents.entries()]
    .filter(([path, value]) => path.startsWith("advertisementMetricShards/") && value.scope === "lifetime");
  assert.ok(lifetimeShards.length > 1);
  assert.ok(lifetimeShards.length <= ADVERTISEMENT_METRIC_SHARDS);
  assert.equal(lifetimeShards.reduce((sum, [, value]) => sum + value.impressions, 0), 64);
});

test("unpaid packages and inactive schedules are rejected", async () => {
  const unpaid = dbFor({ ...paidCampaign, paymentStatus: "pending" });
  const expired = dbFor({ ...paidCampaign, endAt: new Date("2026-12-07T11:00:00.000Z") });
  assert.deepEqual(await recordPaidPackageAdvertisementEvent({ db: unpaid, adId: "ad-1", uid: "member-1", eventType: "impression", now }), { recorded: false, reason: "unavailable" });
  assert.deepEqual(await recordPaidPackageAdvertisementEvent({ db: expired, adId: "ad-1", uid: "member-1", eventType: "impression", now }), { recorded: false, reason: "unavailable" });
});

test("non-package campaigns are left to their existing budget-accounting path", async () => {
  const db = dbFor({ ...paidCampaign, packageId: undefined });
  assert.deepEqual(await recordPaidPackageAdvertisementEvent({ db, adId: "ad-1", uid: "member-1", eventType: "impression", now }), { recorded: false, reason: "not_fixed_package" });
});

test("reporting aggregates lifetime and current-day shards", async () => {
  const db = new MemoryFirestore({
    "advertisementMetricShards/ad-1_0": { adId: "ad-1", scope: "lifetime", impressions: 11, clicks: 2 },
    "advertisementMetricShards/ad-1_1": { adId: "ad-1", scope: "lifetime", impressions: 7, clicks: 3 },
    "advertisementMetricShards/ad-1_2026-12-07_0": { adId: "ad-1", scope: "daily", day: "2026-12-07", impressions: 4, clicks: 1 },
    "advertisementMetricShards/ad-1_2026-12-06_0": { adId: "ad-1", scope: "daily", day: "2026-12-06", impressions: 99, clicks: 99 },
  });
  const metrics = await getPaidPackageAdvertisementMetrics({ db, adId: "ad-1", day: "2026-12-07" });
  assert.deepEqual(metrics, { lifetime: { impressions: 18, clicks: 5 }, today: { impressions: 4, clicks: 1 } });
});
