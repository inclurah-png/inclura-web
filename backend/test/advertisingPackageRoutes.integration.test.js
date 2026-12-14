import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { createAdvertisingPackageRouter } from "../src/routes/advertisingPackageRoutes.js";

const campaignId = "CAMPAIGN_12345";
const txRef = "INCLURA_CHECKOUT_12345";
const transactionId = "987654321";
const uid = "advertiser-1";
const email = "buyer@example.com";

function createFixture() {
  const startAt = new Date(Date.now() + 60_000);
  const endAt = new Date(startAt.getTime() + 7 * 24 * 60 * 60 * 1000);
  const records = new Map([
    [`advertisements/${campaignId}`, {
      advertiserId: uid,
      advertiserEmail: email,
      advertiserName: "Example Advertiser",
      title: "Launch campaign",
      packageId: "small",
      budget: 49,
      packagePriceUsd: 49,
      packageDurationDays: 7,
      startAt,
      endAt,
      status: "awaiting_payment",
      contentApproved: true,
      paymentStatus: "pending",
    }],
    [`advertisingPackageCheckouts/${txRef}`, {
      txRef,
      campaignId,
      packageId: "small",
      userId: uid,
      customerEmail: email,
      amount: 49,
      currency: "USD",
      paymentStatus: "pending",
      gateway: "flutterwave",
    }],
    [`advertisingPackageCheckoutLocks/${campaignId}`, {
      txRef,
      campaignId,
      packageId: "small",
      userId: uid,
      paymentStatus: "pending",
    }],
  ]);

  const snapshot = (key) => {
    const value = records.get(key);
    return {
      exists: value !== undefined,
      data: () => value ? structuredClone(value) : undefined,
    };
  };
  const reference = (collectionName, id) => {
    const key = `${collectionName}/${id}`;
    return {
      id,
      _collection: collectionName,
      collectionName,
      get: async () => snapshot(key),
      set: async (value, options = {}) => {
        const previous = records.get(key) || {};
        records.set(key, options.merge ? { ...previous, ...value } : structuredClone(value));
      },
      create: async (value) => {
        if (records.has(key)) throw new Error("Document already exists");
        records.set(key, structuredClone(value));
      },
    };
  };
  const database = {
    collection: (name) => ({
      doc: (id) => reference(name, id),
      where: (field, operator, value) => {
        assert.equal(operator, "==");
        return {
          get: async () => {
            const docs = [...records.entries()]
              .filter(([key, data]) => key.startsWith(`${name}/`) && data?.[field] === value)
              .map(([key, data]) => ({
                id: key.slice(name.length + 1),
                exists: true,
                data: () => structuredClone(data),
              }));
            return { docs, empty: docs.length === 0, size: docs.length };
          },
        };
      },
    }),
    runTransaction: async (callback) => callback({
      get: async (ref) => snapshot(`${ref._collection}/${ref.id}`),
      create: (ref, value) => {
        const key = `${ref._collection}/${ref.id}`;
        if (records.has(key)) throw new Error("Document already exists");
        records.set(key, structuredClone(value));
      },
      set: (ref, value, options = {}) => {
        const key = `${ref._collection}/${ref.id}`;
        const previous = records.get(key) || {};
        records.set(key, options.merge ? { ...previous, ...value } : structuredClone(value));
      },
      delete: (ref) => records.delete(`${ref._collection}/${ref.id}`),
      update: (ref, value) => {
        const key = `${ref._collection}/${ref.id}`;
        const previous = records.get(key);
        if (!previous) throw new Error("Document does not exist");
        records.set(key, { ...previous, ...structuredClone(value) });
      },
    }),
  };

  const authService = {
    verifyIdToken: async () => ({ uid, email, email_verified: true }),
    getUser: async () => ({ uid, email, displayName: "Buyer", disabled: false }),
  };
  const fetchImpl = async (url) => {
    const address = String(url);
    if (address.includes("verify_by_reference")) {
      assert.match(address, /tx_ref=INCLURA_CHECKOUT_12345/);
      return {
        ok: true,
        json: async () => ({
          status: "success",
          data: {
            id: Number(transactionId),
            tx_ref: txRef,
            status: "successful",
            amount: 49,
            currency: "USD",
            customer: { email },
          },
        }),
      };
    }
    assert.equal(address, `https://api.flutterwave.com/v3/transactions/${transactionId}/verify`);
    return {
      ok: true,
      json: async () => ({
        status: "success",
        data: {
          id: Number(transactionId),
          tx_ref: txRef,
          status: "successful",
          amount: 49,
          currency: "USD",
          customer: { email },
        },
      }),
    };
  };

  return {
    records,
    router: createAdvertisingPackageRouter({
      authProvider: () => authService,
      firestoreProvider: () => database,
      fetchImpl,
    }),
  };
}

let server;
let baseUrl;
let fixture;
const originalSecret = process.env.FLW_SECRET_KEY;

test.before(async () => {
  process.env.FLW_SECRET_KEY = "integration-test-secret";
  fixture = createFixture();
  const app = express();
  app.use(express.json());
  app.use("/api/advertising/packages", fixture.router);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}/api/advertising/packages`;
});

test.after(async () => {
  if (server?.listening) {
    server.close();
    await once(server, "close");
  }
  if (originalSecret === undefined) delete process.env.FLW_SECRET_KEY;
  else process.env.FLW_SECRET_KEY = originalSecret;
});

test("receipt and recovery HTTP routes reject unauthenticated requests", async () => {
  const receiptResponse = await fetch(`${baseUrl}/receipt/${campaignId}`);
  assert.equal(receiptResponse.status, 401);
  assert.match((await receiptResponse.json()).message, /valid Inclura session/i);

  const recoveryResponse = await fetch(`${baseUrl}/recover`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ campaignId, packageId: "small", txRef }),
  });
  assert.equal(recoveryResponse.status, 401);
  assert.match((await recoveryResponse.json()).message, /valid Inclura session/i);
});

test("authenticated advertiser recovers, verifies and retrieves the same paid receipt over HTTP", async () => {
  const headers = {
    "content-type": "application/json",
    authorization: "Bearer integration-user-token",
  };
  const recoveryResponse = await fetch(`${baseUrl}/recover`, {
    method: "POST",
    headers,
    body: JSON.stringify({ campaignId, packageId: "small", txRef }),
  });
  assert.equal(recoveryResponse.status, 200);
  const recovery = await recoveryResponse.json();
  assert.equal(recovery.success, true);
  assert.equal(recovery.recovered, true);
  assert.equal(recovery.transactionId, transactionId);

  const verificationResponse = await fetch(`${baseUrl}/verify`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      campaignId,
      packageId: "small",
      txRef,
      transactionId: recovery.transactionId,
    }),
  });
  assert.equal(verificationResponse.status, 200);
  const verification = await verificationResponse.json();
  assert.equal(verification.success, true);
  assert.equal(verification.verified, true);
  assert.equal(verification.transactionId, transactionId);
  assert.equal(verification.deliveryProjectionSynced, true);

  // Simulate a duplicate browser callback/retry. The same verified transaction
  // must remain idempotent and leave the projection intact.
  const replayResponse = await fetch(`${baseUrl}/verify`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      campaignId,
      packageId: "small",
      txRef,
      transactionId: recovery.transactionId,
    }),
  });
  assert.equal(replayResponse.status, 200);
  const replay = await replayResponse.json();
  assert.equal(replay.verified, true);
  assert.equal(replay.deliveryProjectionSynced, true);

  const projection = fixture.records.get(`advertisementDeliveryProjections/${campaignId}`);
  assert.ok(projection, "verified payment creates the delivery projection");
  assert.equal(projection.status, "scheduled");
  assert.equal(projection.paymentStatus, "paid");
  assert.equal(projection.advertiserId, uid);

  const receiptResponse = await fetch(`${baseUrl}/receipt/${campaignId}`, {
    headers: { authorization: "Bearer integration-user-token" },
  });
  assert.equal(receiptResponse.status, 200);
  const receiptBody = await receiptResponse.json();
  assert.equal(receiptBody.success, true);
  assert.equal(receiptBody.receipt.status, "PAID — VERIFIED");
  assert.equal(receiptBody.receipt.receiptNumber, `INCLURA-AD-${transactionId}`);
  assert.equal(receiptBody.receipt.amount, 49);
  assert.equal(receiptBody.receipt.currency, "USD");
  assert.equal(receiptBody.receipt.transactionId, transactionId);
  assert.equal(receiptBody.receipt.paymentReference, txRef);

  const paidCampaign = fixture.records.get(`advertisements/${campaignId}`);
  assert.equal(paidCampaign.paymentStatus, "paid");
  assert.equal(paidCampaign.paymentId, transactionId);
  assert.equal(paidCampaign.status, "approved");
  assert.equal(fixture.records.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "paid");
  assert.equal(fixture.records.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "paid");
  assert.equal(fixture.records.get(`advertisingPackagePayments/${transactionId}`).verifiedByServer, true);
});


test("verified advertiser email restores only unpaid legacy campaigns and preserves review state", async () => {
  const legacyId = "LEGACY_CAMPAIGN_123";
  fixture.records.set(`advertisements/${legacyId}`, {
    advertiserId: "previous-account-id",
    advertiserEmail: email,
    advertiserName: "Example Advertiser",
    packageId: "small",
    budget: 49,
    packagePriceUsd: 49,
    packageDurationDays: 7,
    status: "rejected",
    paymentStatus: "pending",
  });

  const response = await fetch(`${baseUrl}/recover-campaign-ownership`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer integration-user-token",
    },
    body: JSON.stringify({}),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.success, true);
  assert.equal(result.recoveredCount, 1);

  const recovered = fixture.records.get(`advertisements/${legacyId}`);
  assert.equal(recovered.advertiserId, uid);
  assert.equal(recovered.status, "rejected");
  assert.equal(recovered.paymentStatus, "pending");
  assert.equal(recovered.ownerRecoveryMethod, "verified_email_match");
  assert.equal(recovered.ownerRecoveredFrom, "previous-account-id");
});

test("verified advertiser email recovery never transfers a campaign with checkout/payment evidence", async () => {
  const legacyId = "LEGACY_PAID_CAMPAIGN";
  fixture.records.set(`advertisements/${legacyId}`, {
    advertiserId: "previous-account-id",
    advertiserEmail: email,
    status: "awaiting_payment",
    paymentStatus: "pending",
  });
  fixture.records.set("advertisingPackageCheckouts/OLD_PENDING_CHECKOUT", {
    campaignId: legacyId,
    userId: "previous-account-id",
    paymentStatus: "pending",
  });

  const response = await fetch(`${baseUrl}/recover-campaign-ownership`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer integration-user-token",
    },
    body: JSON.stringify({}),
  });
  assert.equal(response.status, 200);
  const recovered = fixture.records.get(`advertisements/${legacyId}`);
  assert.equal(recovered.advertiserId, "previous-account-id");
  assert.equal(recovered.paymentStatus, "pending");
});

test("receipt HTTP route rejects a campaign owned by another advertiser", async () => {
  const key = `advertisements/${campaignId}`;
  const original = structuredClone(fixture.records.get(key));
  fixture.records.set(key, { ...original, advertiserId: "different-advertiser" });
  try {
    const response = await fetch(`${baseUrl}/receipt/${campaignId}`, {
      headers: { authorization: "Bearer integration-user-token" },
    });
    assert.equal(response.status, 403);
    assert.match((await response.json()).message, /another advertiser/i);
  } finally {
    fixture.records.set(key, original);
  }
});

test("receipt HTTP route rejects a payment record not marked server-verified", async () => {
  const key = `advertisingPackagePayments/${transactionId}`;
  const original = structuredClone(fixture.records.get(key));
  fixture.records.set(key, { ...original, verifiedByServer: false });
  try {
    const response = await fetch(`${baseUrl}/receipt/${campaignId}`, {
      headers: { authorization: "Bearer integration-user-token" },
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /do not match/i);
  } finally {
    fixture.records.set(key, original);
  }
});

test("receipt HTTP route rejects a checkout amount that differs from the package price", async () => {
  const key = `advertisingPackageCheckouts/${txRef}`;
  const original = structuredClone(fixture.records.get(key));
  fixture.records.set(key, { ...original, amount: 48 });
  try {
    const response = await fetch(`${baseUrl}/receipt/${campaignId}`, {
      headers: { authorization: "Bearer integration-user-token" },
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /do not match/i);
  } finally {
    fixture.records.set(key, original);
  }
});

test("receipt HTTP route rejects a missing paid checkout lock", async () => {
  const key = `advertisingPackageCheckoutLocks/${campaignId}`;
  const original = fixture.records.get(key);
  fixture.records.delete(key);
  try {
    const response = await fetch(`${baseUrl}/receipt/${campaignId}`, {
      headers: { authorization: "Bearer integration-user-token" },
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).message, /record is incomplete/i);
  } finally {
    if (original) fixture.records.set(key, original);
  }
});
