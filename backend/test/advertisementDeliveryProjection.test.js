import test from "node:test";
import assert from "node:assert/strict";
import {
  AD_DELIVERY_PARTITIONS,
  buildCampaignDeliveryProjection,
  campaignDeliveryPartition,
  syncCampaignDeliveryProjection,
} from "../src/services/advertisementDeliveryProjection.js";

const now = new Date("2026-12-10T12:00:00.000Z");
const base = {
  status: "approved",
  contentApproved: true,
  paymentStatus: "paid",
  packageId: "small",
  advertiserId: "advertiser-1",
  startAt: new Date("2026-12-09T00:00:00.000Z"),
  endAt: new Date("2026-12-17T00:00:00.000Z"),
  targeting: {},
};

test("campaign partitions are stable and bounded", () => {
  for (let index = 0; index < 10000; index += 1) {
    const partition = campaignDeliveryPartition(`campaign-${index}`);
    assert.ok(partition >= 0 && partition < AD_DELIVERY_PARTITIONS);
    assert.equal(partition, campaignDeliveryPartition(`campaign-${index}`));
  }
});

test("projection includes only approved, paid and currently scheduled fixed-price campaigns", () => {
  assert.ok(buildCampaignDeliveryProjection({ campaignId: "a1", campaign: base, now }));
  assert.equal(buildCampaignDeliveryProjection({ campaignId: "a1", campaign: { ...base, paymentStatus: "pending" }, now }), null);
  assert.equal(buildCampaignDeliveryProjection({ campaignId: "a1", campaign: { ...base, status: "pending" }, now }), null);
  assert.equal(buildCampaignDeliveryProjection({ campaignId: "a1", campaign: { ...base, endAt: new Date("2026-12-10T11:00:00Z") }, now }), null);
  assert.equal(buildCampaignDeliveryProjection({ campaignId: "a1", campaign: { ...base, startAt: new Date("2026-12-11T00:00:00Z") }, now }).status, "scheduled");
});

test("projection normalizes and deduplicates geographic targeting", () => {
  const projection = buildCampaignDeliveryProjection({
    campaignId: "a1",
    campaign: { ...base, packageId: "regional", targeting: { country: " Nigeria ", states: ["Oyo State", "Lagos", "Oyo"] } },
    now,
  });
  assert.equal(projection.targeting.country, "nigeria");
  assert.deepEqual(projection.targeting.states, ["lagos", "oyo"]);
  assert.equal(projection.targeting.scope, "multi_state");
});

test("projection builder does not mutate canonical campaign data", () => {
  const campaign = structuredClone(base);
  const before = structuredClone(campaign);
  buildCampaignDeliveryProjection({ campaignId: "a1", campaign, now });
  assert.deepEqual(campaign, before);
});

test("transactional sync writes or removes only the delivery projection", async () => {
  const documents = new Map([
    ["advertisements/a1", structuredClone(base)],
    ["advertisementDeliveryProjections/a1", { stale: true }],
  ]);
  const db = {
    collection(name) {
      return { doc(id) { return { path: `${name}/${id}` }; } };
    },
    async runTransaction(callback) {
      const writes = [];
      const tx = {
        async get(ref) {
          const value = documents.get(ref.path);
          return { exists: value !== undefined, data: () => structuredClone(value) };
        },
        set(ref, value) { writes.push(["set", ref.path, value]); },
        delete(ref) { writes.push(["delete", ref.path]); },
      };
      const result = await callback(tx);
      for (const [type, path, value] of writes) {
        if (type === "set") documents.set(path, value);
        else documents.delete(path);
      }
      return result;
    },
  };

  const created = await syncCampaignDeliveryProjection({ db, campaignId: "a1", now });
  assert.equal(created.projected, true);
  assert.equal(documents.get("advertisements/a1").paymentStatus, "paid");
  assert.equal(documents.has("advertisementDeliveryProjections/a1"), true);

  documents.set("advertisements/a1", { ...base, paymentStatus: "pending" });
  const removed = await syncCampaignDeliveryProjection({ db, campaignId: "a1", now });
  assert.deepEqual(removed, { projected: false, reason: "not_deliverable" });
  assert.equal(documents.has("advertisementDeliveryProjections/a1"), false);
});
