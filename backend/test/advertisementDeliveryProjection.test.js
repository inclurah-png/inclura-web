import test from "node:test";
import assert from "node:assert/strict";
import {
  AD_DELIVERY_PARTITIONS,
  buildCampaignDeliveryProjection,
  getCampaignDeliveryProjectionIneligibilityReason,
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


test("campaign edits refresh the canonical delivery projection without changing its campaign identity", async () => {
  const documents = new Map([["advertisements/editable", structuredClone(base)]]);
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

  await syncCampaignDeliveryProjection({ db, campaignId: "editable", now });
  const editedCampaign = {
    ...base,
    title: "Updated campaign creative",
    advertiserId: "advertiser-2",
    targeting: { country: "Nigeria", states: ["Oyo State"] },
    endAt: new Date("2026-12-20T00:00:00.000Z"),
    updatedAt: new Date("2026-12-11T09:00:00.000Z"),
  };
  documents.set("advertisements/editable", editedCampaign);

  const result = await syncCampaignDeliveryProjection({ db, campaignId: "editable", now });
  const projection = documents.get("advertisementDeliveryProjections/editable");
  assert.equal(result.projected, true);
  assert.equal(projection.campaignId, "editable");
  assert.equal(projection.advertiserId, "advertiser-2");
  assert.equal(projection.targeting.country, "nigeria");
  assert.deepEqual(projection.targeting.states, ["oyo"]);
  assert.equal(projection.endAt.toISOString(), "2026-12-20T00:00:00.000Z");
  assert.equal(projection.sourceUpdatedAt.toISOString(), "2026-12-11T09:00:00.000Z");
  assert.equal(documents.get("advertisements/editable").title, "Updated campaign creative");
});

test("campaign expiry removes an existing delivery projection at the expiry boundary", async () => {
  const documents = new Map([
    ["advertisements/expired", structuredClone(base)],
    ["advertisementDeliveryProjections/expired", { campaignId: "expired", status: "active" }],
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

  const expiryTime = new Date(base.endAt);
  const result = await syncCampaignDeliveryProjection({ db, campaignId: "expired", now: expiryTime });
  assert.deepEqual(result, { projected: false, reason: "not_deliverable" });
  assert.equal(documents.has("advertisementDeliveryProjections/expired"), false);
  assert.equal(documents.has("advertisements/expired"), true);
});

test("projection diagnostics identify each ineligibility reason without changing eligibility", () => {
  const cases = [
    [{ ...base, status: "pending" }, "status_not_approved"],
    [{ ...base, contentApproved: false }, "content_not_approved"],
    [{ ...base, startAt: null }, "invalid_or_missing_start_at"],
    [{ ...base, endAt: "not-a-date" }, "invalid_or_missing_end_at"],
    [{ ...base, endAt: new Date("2026-12-10T11:00:00Z") }, "campaign_expired"],
    [{ ...base, paymentStatus: "pending" }, "fixed_package_not_paid"],
  ];
  for (const [campaign, reason] of cases) {
    assert.equal(getCampaignDeliveryProjectionIneligibilityReason({ campaignId: "diagnostic", campaign, now }), reason);
    assert.equal(buildCampaignDeliveryProjection({ campaignId: "diagnostic", campaign, now }), null);
  }
  assert.equal(getCampaignDeliveryProjectionIneligibilityReason({ campaignId: "diagnostic", campaign: base, now }), null);
  assert.equal(getCampaignDeliveryProjectionIneligibilityReason({ campaignId: "", campaign: base, now }), "missing_campaign_id");
});
