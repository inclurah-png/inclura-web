import test from "node:test";
import assert from "node:assert/strict";
import { reserveAdvertisementQuotaLease } from "../src/services/advertisementQuotaLeases.js";

class MemoryFirestore {
  constructor(seed = {}) {
    this.documents = new Map(Object.entries(seed));
    this.tail = Promise.resolve();
  }

  collection(name) {
    return {
      doc: (id) => ({
        path: `${name}/${id}`,
      }),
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
          return {
            exists: value !== undefined,
            data: () => value === undefined ? undefined : structuredClone(value),
          };
        },
        create: (ref, value) => writes.push({ type: "create", path: ref.path, value }),
        set: (ref, value) => writes.push({ type: "set", path: ref.path, value }),
        update: (ref, value) => writes.push({ type: "update", path: ref.path, value }),
      };
      const result = await callback(tx);
      for (const write of writes) {
        if (write.type === "create" && this.documents.has(write.path)) {
          throw new Error(`Document already exists: ${write.path}`);
        }
        if (write.type === "update" && !this.documents.has(write.path)) {
          throw new Error(`Document does not exist: ${write.path}`);
        }
        this.documents.set(write.path, structuredClone(write.value));
      }
      return result;
    } finally {
      release();
    }
  }

  read(path) {
    return this.documents.get(path);
  }
}

const now = new Date("2026-12-07T12:00:00.000Z");
const campaign = {
  status: "approved",
  startAt: new Date("2026-12-01T00:00:00.000Z"),
  endAt: new Date("2027-01-01T00:00:00.000Z"),
  budget: 0.001,
  dailyBudgetUsd: 0.001,
  spentUsd: 0,
  dailySpendUsd: {},
  impressions: 0,
  maxImpressions: 100,
  accountingVersion: 3,
};

function seedDb(overrides = {}) {
  return new MemoryFirestore({
    "advertisements/ad-1": { ...campaign, ...overrides },
  });
}

function reserve(db, leaseId, requestedUsdMicros = "400", requestedImpressionSlots = "40") {
  return reserveAdvertisementQuotaLease({
    db,
    adId: "ad-1",
    leaseId,
    day: "2026-12-07",
    requestedUsdMicros,
    requestedImpressionSlots,
    expiresAt: new Date("2026-12-07T12:05:00.000Z"),
    now,
  });
}

test("concurrent leases cannot reserve beyond total or daily budget or impression cap", async () => {
  const db = seedDb();
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, index) => reserve(db, `lease-${index}`)),
  );
  const allocated = results.filter((item) => item.allocated);
  const totalSpend = allocated.reduce((sum, item) => sum + BigInt(item.spendMicros), 0n);
  const totalSlots = allocated.reduce((sum, item) => sum + BigInt(item.impressionSlots), 0n);
  const allocator = db.read("advertisementQuotaAllocators/ad-1");

  assert.equal(totalSpend, 1000n, "total and daily budgets cap reservations at 1000 micro-USD");
  assert.equal(totalSlots, 100n, "impression reservations stop at the campaign cap");
  assert.equal(allocator.reservedSpendMicros, "1000");
  assert.equal(allocator.dailyReservedSpendMicrosByDay["2026-12-07"], "1000");
  assert.equal(allocator.reservedImpressionSlots, "100");
});

test("duplicate concurrent lease IDs create exactly one reservation", async () => {
  const db = seedDb();
  const results = await Promise.all([
    reserve(db, "same-lease", "300", "10"),
    reserve(db, "same-lease", "300", "10"),
  ]);
  assert.equal(results.filter((item) => item.allocated).length, 1);
  assert.equal(results.filter((item) => item.reason === "lease_exists").length, 1);
  assert.equal(db.read("advertisementQuotaAllocators/ad-1").reservedSpendMicros, "300");
});

test("campaign that is not approved or is outside its schedule cannot reserve quota", async () => {
  const pending = seedDb({ status: "pending" });
  const expired = seedDb({ endAt: new Date("2026-12-07T11:59:00.000Z") });
  assert.deepEqual(await reserve(pending, "pending-lease"), { allocated: false, reason: "unavailable" });
  assert.deepEqual(await reserve(expired, "expired-lease"), { allocated: false, reason: "unavailable" });
  assert.equal(pending.read("advertisementQuotaAllocators/ad-1"), undefined);
  assert.equal(expired.read("advertisementQuotaAllocators/ad-1"), undefined);
});

test("reservation initializes from legacy committed spend and impressions", async () => {
  const db = seedDb({ spentUsd: 0.0002, impressions: 95, dailySpendUsd: { "2026-12-07": 0.0001 } });
  const result = await reserve(db, "legacy-lease", "500", "20");
  assert.equal(result.allocated, true);
  assert.equal(result.spendMicros, "500");
  assert.equal(result.impressionSlots, "5");
  const allocator = db.read("advertisementQuotaAllocators/ad-1");
  assert.equal(allocator.committedSpendMicros, "200");
  assert.equal(allocator.committedImpressions, "95");
  assert.equal(allocator.dailyCommittedSpendMicrosByDay["2026-12-07"], "100");
});

test("invalid expiry is rejected before any write", async () => {
  const db = seedDb();
  await assert.rejects(() => reserveAdvertisementQuotaLease({
    db,
    adId: "ad-1",
    leaseId: "bad-expiry",
    day: "2026-12-07",
    requestedUsdMicros: "100",
    expiresAt: now,
    now,
  }), /later than now/);
  assert.equal(db.read("advertisementQuotaAllocators/ad-1"), undefined);
});
