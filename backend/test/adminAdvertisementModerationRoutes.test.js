import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { createAdminAdvertisementModerationRouter } from "../src/routes/adminAdvertisementModerationRoutes.js";
import { syncCampaignDeliveryProjection } from "../src/services/advertisementDeliveryProjection.js";

const adminUid = "admin-1";
const campaignId = "CAMPAIGN_12345";

function fixture(initialCampaign, adminProfile = { status: "active" }) {
  const records = new Map([
    [`advertisements/${campaignId}`, structuredClone(initialCampaign)],
  ]);
  if (adminProfile !== null) records.set(`users/${adminUid}`, structuredClone(adminProfile));
  const snap = (key) => {
    const value = records.get(key);
    return { exists: value !== undefined, data: () => value ? structuredClone(value) : undefined };
  };
  const ref = (name, id) => ({
    _key: `${name}/${id}`,
    get: async function () { return snap(this._key); },
  });
  const db = {
    collection: (name) => ({ doc: (id) => ref(name, id) }),
    runTransaction: async (callback) => callback({
      get: async (document) => snap(document._key),
      update: (document, value) => records.set(document._key, { ...records.get(document._key), ...structuredClone(value) }),
      set: (document, value) => records.set(document._key, structuredClone(value)),
      delete: (document) => records.delete(document._key),
    }),
  };
  const authService = {
    verifyIdToken: async (token) => {
      if (token === "member-token") return { uid: "member-1", email_verified: true, admin: false };
      if (token === "unverified-admin-token") return { uid: adminUid, email_verified: false, admin: true };
      return { uid: adminUid, email_verified: true, admin: true };
    },
    getUser: async () => ({ disabled: false }),
  };
  const router = createAdminAdvertisementModerationRouter({
    authProvider: () => authService,
    firestoreProvider: () => db,
    syncProjection: (args) => syncCampaignDeliveryProjection(args),
  });
  return { records, router };
}

async function withServer(router, callback) {
  const app = express();
  app.use(express.json());
  app.use("/api/admin/advertisements", router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await callback(`http://127.0.0.1:${server.address().port}/api/admin/advertisements/moderate`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

function campaign(overrides = {}) {
  const startAt = new Date(Date.now() - 60_000);
  const endAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return {
    advertiserId: "advertiser-1", title: "Campaign", type: "text", creativeUrl: "",
    packageId: "small", paymentStatus: "pending", contentApproved: false,
    startAt, endAt, status: "pending", budget: 49,
    ...overrides,
  };
}

test("moderation endpoint rejects missing, ordinary and unverified administrator sessions", async () => {
  const { router } = fixture(campaign());
  await withServer(router, async (url) => {
    for (const authorization of [null, "Bearer member-token", "Bearer unverified-admin-token"]) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
        body: JSON.stringify({ campaignId, status: "approved" }),
      });
      assert.ok([401, 403].includes(response.status));
    }
  });
});

test("moderation endpoint rejects missing or inactive administrator member profiles", async () => {
  for (const profile of [null, { status: "suspended" }]) {
    const { router } = fixture(campaign(), profile);
    await withServer(router, async (url) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer admin-token" },
        body: JSON.stringify({ campaignId, status: "approved" }),
      });
      assert.equal(response.status, 403);
    });
  }
});

test("unpaid fixed-price approval waits for payment and never creates a delivery projection", async () => {
  const { records, router } = fixture(campaign());
  await withServer(router, async (url) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer admin-token" },
      body: JSON.stringify({ campaignId, status: "approved" }),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.status, "awaiting_payment");
    assert.equal(result.projected, false);
    assert.equal(records.get(`advertisements/${campaignId}`).contentApproved, true);
    assert.equal(records.has(`advertisementDeliveryProjections/${campaignId}`), false);
  });
});

test("paid approval creates projection; pause and rejection remove it", async () => {
  const { records, router } = fixture(campaign({ paymentStatus: "paid", status: "awaiting_payment" }));
  await withServer(router, async (url) => {
    const send = (status) => fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer admin-token" },
      body: JSON.stringify({ campaignId, status }),
    });
    let response = await send("approved");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).projected, true);
    assert.ok(records.has(`advertisementDeliveryProjections/${campaignId}`));

    response = await send("paused");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).projected, false);
    assert.equal(records.has(`advertisementDeliveryProjections/${campaignId}`), false);

    response = await send("approved");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).projected, true);

    response = await send("rejected");
    assert.equal(response.status, 200);
    assert.equal((await response.json()).projected, false);
    assert.equal(records.has(`advertisementDeliveryProjections/${campaignId}`), false);
  });
});
