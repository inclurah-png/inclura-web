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
  const fetchImpl = async (url, options = {}) => {
    const address = String(url);
    if (address === "https://open.er-api.com/v6/latest/USD") {
      return { ok: true, json: async () => ({ result: "success", time_last_update_utc: "test rate", rates: { NGN: 1500 } }) };
    }
    if (address === "https://api.flutterwave.com/v3/payments") {
      const body = JSON.parse(options.body || "{}");
      assert.equal(body.currency, "USD");
      assert.equal(body.amount, 49);
      assert.equal(body.payment_options, "card");
      assert.match(body.redirect_url, /advertiser-dashboard/);
      assert.equal(new URL(body.redirect_url).search, "", "Flutterwave appends its own return query parameters without merging ours");
      assert.equal(options.headers.Authorization, "Bearer integration-test-secret");
      return {
        ok: true,
        json: async () => ({
          status: "success",
          data: { link: "https://checkout.flutterwave.com/v3/hosted/pay/test-hosted-link" },
        }),
      };
    }
    if (address.includes("/v3/transactions/fee")) {
      return { ok: true, json: async () => ({ status: "success", data: { charge_amount: 75000, fee: 1500 } }) };
    }
    if (address.includes("/v3/charges?type=bank_transfer")) {
      const body = JSON.parse(options.body || "{}");
      assert.equal(body.currency, "NGN");
      // The fee quote is NGN 1,500 on a NGN 73,500 package amount.
      // Flutterwave must receive the base amount and return NGN 75,000 to pay.
      assert.equal(body.amount, 73500);
      return {
        ok: true,
        json: async () => ({
          status: "success",
          meta: { authorization: {
            transfer_account: "0123456789", transfer_bank: "Flutterwave Test Bank",
            transfer_amount: 75000, transfer_reference: "TRANSFER-REFERENCE-1",
            account_expiration: new Date(Date.now() + 3600000).toISOString(),
          } },
        }),
      };
    }
    if (address.includes("verify_by_reference")) {
      const lookupUrl = new URL(address);
      const reference = lookupUrl.searchParams.get("tx_ref");
      if (reference === "INCLURA_CHECKOUT_12345") {
        return {
          ok: true,
          json: async () => ({
            status: "success",
            data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 49, currency: "USD", customer: { email } },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          status: "success",
          data: { id: 123456789, tx_ref: reference, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
        }),
      };
    }
    if (address.includes("/transactions/123456789/verify")) {
      return {
        ok: true,
        json: async () => ({
          status: "success",
          data: { id: 123456789, tx_ref: "INCLURA_BANK_TRANSFER_12345", status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
        }),
      };
    }
    assert.equal(address, `https://api.flutterwave.com/v3/transactions/${transactionId}/verify`);
    return {
      ok: true,
      json: async () => ({
        status: "success",
        data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 49, currency: "USD", customer: { email } },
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
  app.set("trust proxy", true);
  let testRequestIp = 1;
  app.use((req, res, next) => {
    // Give each integration request a distinct source IP so the production
    // per-IP payment-verification limiter does not throttle the test suite.
    req.headers["x-forwarded-for"] = `198.51.100.${testRequestIp++}`;
    next();
  });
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

test("advertiser card checkout creates a Flutterwave hosted link without marking the campaign paid", async () => {
  const cardCampaignId = "CARD_CAMPAIGN_12345";
  const cardTxRef = "INCLURA_CARD_CHECKOUT_12345";
  const startAt = new Date(Date.now() + 60_000);
  fixture.records.set(`advertisements/${cardCampaignId}`, {
    advertiserId: uid, advertiserEmail: email, advertiserName: "Example Advertiser",
    title: "Card checkout test", packageId: "small", budget: 49,
    packagePriceUsd: 49, packageDurationDays: 7, startAt,
    endAt: new Date(startAt.getTime() + 7 * 24 * 60 * 60 * 1000),
    status: "awaiting_payment", contentApproved: true, paymentStatus: "pending",
  });
  const response = await fetch(`${baseUrl}/card/initialize`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer integration-user-token" },
    body: JSON.stringify({ campaignId: cardCampaignId, packageId: "small", txRef: cardTxRef }),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.success, true);
  assert.equal(result.provider, "Flutterwave");
  assert.equal(result.paymentMethod, "card");
  assert.equal(result.amount, 49);
  assert.equal(result.currency, "USD");
  assert.equal(result.checkoutUrl, "https://checkout.flutterwave.com/v3/hosted/pay/test-hosted-link");
  const checkout = fixture.records.get(`advertisingPackageCheckouts/${cardTxRef}`);
  assert.equal(checkout.paymentStatus, "pending");
  assert.equal(checkout.gatewayCurrency, "USD");
  assert.equal(checkout.paymentMethod, "card");
  assert.equal(checkout.hostedCheckoutUrl, result.checkoutUrl);
  const lock = fixture.records.get(`advertisingPackageCheckoutLocks/${cardCampaignId}`);
  assert.equal(lock.txRef, cardTxRef);
  assert.equal(lock.paymentStatus, "pending");
  const campaign = fixture.records.get(`advertisements/${cardCampaignId}`);
  assert.equal(campaign.paymentStatus, "pending");
  assert.equal(campaign.status, "awaiting_payment");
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

test("legacy advertiser checkout locks still surface the reconciliation action", async () => {
  const campaignKey = `advertisements/${campaignId}`;
  const checkoutKey = `advertisingPackageCheckouts/${txRef}`;
  const lockKey = `advertisingPackageCheckoutLocks/${campaignId}`;
  const originals = [campaignKey, checkoutKey, lockKey].map((key) => fixture.records.get(key));
  try {
    fixture.records.set(campaignKey, {
      ...originals[0], advertiserId: uid, packageId: "small",
      status: "awaiting_payment", paymentStatus: "pending",
    });
    fixture.records.set(checkoutKey, {
      ...originals[1], txRef, campaignId, packageId: "small",
      userId: uid, customerEmail: email, paymentStatus: "pending",
      gateway: "flutterwave", paymentMethod: "bank_transfer", gatewayCurrency: "NGN",
      gatewayAmount: 73500, providerFeeNgn: 1500, totalAmountNgn: 75000,
    });
    // This is the older lock shape observed in production: it has "package"
    // but no userId or packageId fields.
    fixture.records.set(lockKey, {
      campaignId, txRef, package: "small", paymentStatus: "pending",
    });
    const response = await fetch(`${baseUrl}/bank-transfer/resume/${campaignId}`, {
      headers: { authorization: "Bearer integration-user-token" },
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.pending, true);
    assert.equal(result.needsReconciliation, true);
    assert.equal(result.txRef, txRef);
  } finally {
    [campaignKey, checkoutKey, lockKey].forEach((key, index) => {
      if (originals[index] === undefined) fixture.records.delete(key);
      else fixture.records.set(key, originals[index]);
    });
  }
});

test("checkout reconciliation always checks the active lock reference even when its local checkout status is stale", async () => {
  const checkoutKey = `advertisingPackageCheckouts/${txRef}`;
  const original = structuredClone(fixture.records.get(checkoutKey));
  fixture.records.set(checkoutKey, { ...original, paymentStatus: "failed" });
  try {
    const response = await fetch(`${baseUrl}/reconcile-checkouts`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer integration-user-token" },
      body: JSON.stringify({ campaignId }),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.success, true);
    assert.equal(result.lockRetained, true);
    assert.equal(result.outcomes.length, 1);
    assert.equal(result.outcomes[0].txRef, txRef);
    assert.equal(result.outcomes[0].outcome, "successful");
    assert.equal(fixture.records.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  } finally {
    fixture.records.set(checkoutKey, original);
  }
});

test("checkout reconciliation reports a missing active-lock checkout record and keeps the reservation", async () => {
  const checkoutKey = `advertisingPackageCheckouts/${txRef}`;
  const original = structuredClone(fixture.records.get(checkoutKey));
  fixture.records.delete(checkoutKey);
  try {
    const response = await fetch(`${baseUrl}/reconcile-checkouts`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer integration-user-token" },
      body: JSON.stringify({ campaignId }),
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.success, true);
    assert.equal(result.lockRetained, true);
    assert.deepEqual(result.outcomes, [{
      txRef,
      outcome: "unknown",
      reasonCode: "checkout_record_missing",
      sourceCollection: "advertisingPackageCheckouts",
      checkoutDocumentId: txRef,
      checkoutDocumentExists: false,
      campaignId,
      activeLockReferenceMatches: true,
      providerLookupEndpoint: null,
    }]);
    assert.equal(fixture.records.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  } finally {
    fixture.records.set(checkoutKey, original);
  }
});

test("checkout reconciliation retains the lock when any provider reference is ambiguous", async () => {
  const secondRef = "INCLURA_CHECKOUT_SECOND_12345";
  fixture.records.set(`advertisingPackageCheckouts/${secondRef}`, {
    txRef: secondRef, campaignId, packageId: "small", userId: uid,
    customerEmail: email, amount: 49, currency: "USD",
    paymentStatus: "pending", gateway: "flutterwave",
  });
  const response = await fetch(`${baseUrl}/reconcile-checkouts`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer integration-user-token" },
    body: JSON.stringify({ campaignId }),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.success, true);
  assert.equal(result.lockRetained, true);
  assert.ok(result.outcomes.some((item) => item.outcome === "successful"));
  assert.ok(result.outcomes.some((item) => item.outcome === "unknown"));
  assert.equal(fixture.records.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(fixture.records.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
  assert.equal(fixture.records.get(`advertisingPackageCheckouts/${secondRef}`).paymentStatus, "pending");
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


test("Nigerian bank transfer quotes, generates temporary account, verifies NGN settlement and issues USD-priced receipt", async () => {
  // Earlier HTTP tests intentionally paid the shared fixture to exercise receipt
  // recovery and replay. Reset its canonical campaign and checkout records so this
  // independent bank-transfer test starts from a genuinely unpaid, reviewed state.
  const campaignKey = `advertisements/${campaignId}`;
  const checkoutKey = `advertisingPackageCheckouts/${txRef}`;
  const lockKey = `advertisingPackageCheckoutLocks/${campaignId}`;
  const campaign = fixture.records.get(campaignKey);
  fixture.records.set(campaignKey, {
    ...campaign,
    status: "awaiting_payment",
    contentApproved: true,
    paymentStatus: "pending",
    paymentId: null,
    paymentReference: null,
    pendingBankTransferTxRef: null,
  });
  fixture.records.set(checkoutKey, {
    ...fixture.records.get(checkoutKey),
    paymentStatus: "pending",
    transactionId: null,
    verifiedByServer: false,
  });
  // The prior paid checkout's lock belongs to its original txRef; remove it so
  // this test can exercise a separate, fresh bank-transfer checkout.
  fixture.records.delete(lockKey);
  fixture.records.delete(`advertisingPackagePayments/${transactionId}`);
  fixture.records.delete(`advertisementDeliveryProjections/${campaignId}`);
  const headers = { "content-type": "application/json", authorization: "Bearer integration-user-token" };
  const quoteResponse = await fetch(`${baseUrl}/transfer-quote`, {
    method: "POST", headers, body: JSON.stringify({ campaignId, packageId: "small" }),
  });
  assert.equal(quoteResponse.status, 200);
  const quote = await quoteResponse.json();
  assert.equal(quote.packagePriceUsd, 49);
  assert.equal(quote.fxRate, 1500);
  assert.equal(quote.baseAmountNgn, 73500);
  assert.equal(quote.providerFeeNgn, 1500);
  assert.equal(quote.totalAmountNgn, 75000);

  const bankTxRef = "INCLURA_BANK_TRANSFER_12345";
  const initializeResponse = await fetch(`${baseUrl}/bank-transfer/initialize`, {
    method: "POST", headers,
    body: JSON.stringify({ campaignId, packageId: "small", quoteId: quote.quoteId, txRef: bankTxRef }),
  });
  assert.equal(initializeResponse.status, 200);
  const initialized = await initializeResponse.json();
  assert.equal(initialized.transfer.accountNumber, "0123456789");
  assert.equal(initialized.transfer.bank, "Flutterwave Test Bank");
  assert.equal(initialized.totalAmountNgn, 75000);

  const pendingResponse = await fetch(`${baseUrl}/bank-transfer/pending/${campaignId}`, { headers });
  assert.equal(pendingResponse.status, 200);
  const pending = await pendingResponse.json();
  assert.equal(pending.pending, true);
  assert.equal(pending.txRef, bankTxRef);

  // Simulate an interrupted response after Flutterwave created the account.
  // The same reserved checkout must remain resumable without creating another charge.
  fixture.records.set(`advertisingPackageCheckouts/${bankTxRef}`, {
    ...fixture.records.get(`advertisingPackageCheckouts/${bankTxRef}`),
    paymentStatus: "initialization_failed",
  });

  // Resume from the authoritative lock even if the convenience campaign marker
  // was not written (for example, after an interrupted initialization response).
  fixture.records.set(campaignKey, {
    ...fixture.records.get(campaignKey),
    pendingBankTransferTxRef: null,
  });
  const resumeResponse = await fetch(`${baseUrl}/bank-transfer/resume/${campaignId}`, { headers });
  assert.equal(resumeResponse.status, 200);
  const resumed = await resumeResponse.json();
  assert.equal(resumed.pending, true);
  assert.equal(resumed.needsReconciliation, false);
  assert.equal(resumed.txRef, bankTxRef);
  assert.equal(resumed.transfer.accountNumber, initialized.transfer.accountNumber);
  assert.equal(fixture.records.get(campaignKey).pendingBankTransferTxRef, bankTxRef);

  const lookupResponse = await fetch(`${baseUrl}/bank-transfer/verify-reference`, {
    method: "POST", headers, body: JSON.stringify({ txRef: bankTxRef }),
  });
  assert.equal(lookupResponse.status, 200);
  const lookup = await lookupResponse.json();
  assert.equal(lookup.transactionId, "123456789");

  const verifyResponse = await fetch(`${baseUrl}/verify`, {
    method: "POST", headers,
    body: JSON.stringify({ campaignId, packageId: "small", txRef: bankTxRef, transactionId: lookup.transactionId }),
  });
  assert.equal(verifyResponse.status, 200);
  assert.equal((await verifyResponse.json()).verified, true);

  const receiptResponse = await fetch(`${baseUrl}/receipt/${campaignId}`, {
    headers: { authorization: "Bearer integration-user-token" },
  });
  assert.equal(receiptResponse.status, 200);
  const receipt = (await receiptResponse.json()).receipt;
  assert.equal(receipt.amount, 49);
  assert.equal(receipt.currency, "USD");
  assert.equal(receipt.paymentCurrency, "NGN");
  assert.equal(receipt.paymentAmount, 73500);
  assert.equal(receipt.totalAmountNgn, 75000);
  assert.equal(receipt.fxRate, 1500);

  const paidCampaign = fixture.records.get(`advertisements/${campaignId}`);
  assert.equal(paidCampaign.paymentStatus, "paid");
  assert.equal(paidCampaign.paymentMethod, "bank_transfer");
  assert.equal(fixture.records.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "paid");
});
