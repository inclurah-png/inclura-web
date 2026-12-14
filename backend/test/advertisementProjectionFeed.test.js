import test from "node:test";
import assert from "node:assert/strict";
import { getPartitionedAdvertisementFeed, selectRoundRobin } from "../src/services/advertisementProjectionFeed.js";

test("round-robin selection gives each partition a turn before taking a second candidate", () => {
  const groups = [
    [{ campaign: "a" }, { campaign: "b" }],
    [{ campaign: "c" }],
    [{ campaign: "d" }],
    [{ campaign: "e" }],
  ];
  assert.deepEqual(
    selectRoundRobin(groups, 5).map((item) => item.campaign),
    ["a", "c", "d", "e", "b"]
  );
});

function makeSnapshot(id, value) {
  return { id, exists: value !== undefined, data: () => value };
}

function makeDb({ projections, campaigns, member = {}, state = {}, hidden = [] }) {
  const writes = [];
  const queries = [];
  const docs = new Map([
    ...Object.entries(campaigns).map(([id, value]) => ["advertisements/" + id, value]),
    ...Object.entries(projections).map(([id, value]) => ["advertisementDeliveryProjections/" + id, value]),
    ...hidden.map((id) => ["adUserPreferences/user-1/hiddenAds/" + id, { adId: id }]),
    ["users/user-1", member],
    ["adUserPreferences/user-1/feedState/current", state],
  ]);

  function ref(path) {
    return {
      path,
      async get() { return makeSnapshot(path.split("/").at(-1), docs.get(path)); },
      async set(value, options = {}) { docs.set(path, options.merge ? { ...(docs.get(path) || {}), ...value } : value); writes.push({ path, value, options }); },
      collection(name) { return collection(path + "/" + name); },
    };
  }

  function collection(path) {
    return {
      doc(id) { return ref(path + "/" + id); },
      where(field, operator, value) {
        const conditions = [{ field, operator, value }];
        const builder = {
          where(nextField, nextOperator, nextValue) {
            conditions.push({ field: nextField, operator: nextOperator, value: nextValue });
            return builder;
          },
          orderBy() { return builder; },
          startAfter(cursor) { builder.cursor = cursor; return builder; },
          limit(count) { builder.count = count; return builder; },
          async get() {
            queries.push({ path, conditions, limit: builder.count });
            let rows = path.endsWith("/hiddenAds")
              ? hidden.map((id) => makeSnapshot(id, { adId: id }))
              : Object.entries(projections).map(([id, value]) => makeSnapshot(id, value));
            for (const condition of conditions) {
              rows = rows.filter((row) => {
                const value = row.data()[condition.field];
                if (condition.operator === "==") return value === condition.value;
                if (condition.operator === "<=") return value <= condition.value;
                if (condition.operator === ">") return value > condition.value;
                if (condition.operator === "in") return Array.isArray(condition.value) && condition.value.includes(value);
                return false;
              });
            }
            rows.sort((a, b) => {
              const left = a.data(), right = b.data();
              return left.startAt - right.startAt || left.endAt - right.endAt;
            });
            if (builder.cursor) {
              const index = rows.findIndex((row) => row.id === builder.cursor.id);
              if (index >= 0) rows = rows.slice(index + 1);
            }
            return { docs: rows.slice(0, builder.count || rows.length) };
          },
        };
        return builder;
      },
    };
  }

  const db = {
    collection,
    async getAll(...refs) {
      return refs.map((item) => makeSnapshot(item.path.split("/").at(-1), docs.get(item.path)));
    },
  };

  return { db, writes, queries, docs };
}

test("partitioned feed queries four bounded partitions and returns only currently eligible canonical campaigns", async () => {
  const now = new Date("2026-12-12T12:00:00.000Z");
  const active = (id, partition, overrides = {}) => ({
    campaignId: id, partition,
    startAt: new Date("2026-12-11T00:00:00.000Z"),
    endAt: new Date("2026-12-13T00:00:00.000Z"),
    ...overrides,
  });
  const campaign = (id, overrides = {}) => ({
    status: "approved", paymentStatus: "paid", packageId: "small",
    title: "Campaign " + id, description: "A sponsored post",
    type: "text", advertiserId: "advertiser-" + id,
    startAt: new Date("2026-12-11T00:00:00.000Z"),
    endAt: new Date("2026-12-13T00:00:00.000Z"),
    ...overrides,
  });
  const { db, queries, docs } = makeDb({
    projections: {
      a: active("a", 0),
      b: active("b", 1),
      c: active("c", 2),
      d: active("d", 3),
      unpaid: active("unpaid", 0),
      stalePaused: active("stalePaused", 1),
    },
    campaigns: {
      a: campaign("a"),
      b: campaign("b"),
      c: campaign("c"),
      d: campaign("d"),
      unpaid: campaign("unpaid", { paymentStatus: "pending" }),
      stalePaused: campaign("stalePaused", { status: "paused" }),
    },
    member: { country: "nigeria", state: "oyo" },
    hidden: ["c"],
  });

  const result = await getPartitionedAdvertisementFeed({ db, uid: "user-1", now });
  assert.equal(result.success, true);
  assert.equal(result.deliverySource, "partitioned_projection");
  assert.deepEqual(result.partitionsScanned, [0, 1, 2, 3]);
  const partitionQueries = queries.filter((query) => query.path === "advertisementDeliveryProjections");
  const hiddenQueries = queries.filter((query) => query.path.endsWith("/hiddenAds"));
  assert.equal(partitionQueries.length, 4);
  assert.equal(hiddenQueries.length, 1);
  assert.ok(partitionQueries.every((query) => query.limit === 20));
  assert.ok(result.advertisements.length <= 10);
  assert.ok(result.advertisements.every((ad) => ad.id !== "unpaid"));
  assert.ok(result.advertisements.every((ad) => ad.id !== "c"));
  assert.ok(result.advertisements.every((ad) => ad.id !== "stalePaused"));
  assert.equal(docs.get("adUserPreferences/user-1/feedState/current").nextProjectionPartitionOffset, 4);
});

test("partitioned feed does not advance past an eligible campaign that was not selected", async () => {
  const now = new Date("2026-12-12T12:00:00.000Z");
  const date = new Date("2026-12-11T00:00:00.000Z");
  const end = new Date("2026-12-13T00:00:00.000Z");
  const projections = {};
  const campaigns = {};
  for (let index = 0; index < 12; index += 1) {
    const id = "campaign-" + index;
    projections[id] = { campaignId: id, partition: index >= 4 ? 0 : index, startAt: date, endAt: end };
    campaigns[id] = {
      status: "approved", paymentStatus: "paid", packageId: "small",
      title: id, description: "Advert", type: "text", advertiserId: "advertiser-" + id,
      startAt: date, endAt: end,
    };
  }
  const { db, docs } = makeDb({ projections, campaigns });
  const result = await getPartitionedAdvertisementFeed({ db, uid: "user-1", now });
  assert.equal(result.advertisements.length, 10);
  const state = docs.get("adUserPreferences/user-1/feedState/current");
  assert.ok(state.projectionPartitionCursors["0"]);
});

test("projected selection prioritizes distinct partition-head advertisers without skipping queue prefixes", () => {
  const groups = [
    [
      { campaign: { id: "a1", advertiserId: "advertiser-a" } },
      { campaign: { id: "a2", advertiserId: "advertiser-a" } },
    ],
    [
      { campaign: { id: "a3", advertiserId: "advertiser-a" } },
      { campaign: { id: "b1", advertiserId: "advertiser-b" } },
    ],
    [
      { campaign: { id: "c1", advertiserId: "advertiser-c" } },
    ],
  ];

  const selected = selectRoundRobin(groups, 5);
  assert.deepEqual(
    selected.map((item) => item.campaign.id),
    ["a1", "c1", "a2", "a3", "b1"]
  );
  assert.equal(new Set(selected.slice(0, 2).map((item) => item.campaign.advertiserId)).size, 2);
});
