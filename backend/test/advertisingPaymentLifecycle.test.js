import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { createAdvertisingPackageRouter } from "../src/routes/advertisingPackageRoutes.js";
import paymentRouter, { registerFlutterwaveWebhookRoute } from "../src/routes/paymentRoutes.js";

const campaignId = "CAMPAIGN_LIFECYCLE_1";
const txRef = "INCLURA_BANK_TRANSFER_12345";
const transactionId = "987654321";
const uid = "advertiser-1";
const otherUid = "advertiser-2";
const email = "buyer@example.com";
const quoteId = "11111111-1111-4111-8111-111111111111";
const webhookHash = "test-webhook-secret-hash";

const okJson = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

let requestIpCounter = 1;
let serverCounter = 0;

async function createHarness() {
  const world = {
    records: new Map(),
    chargeCalls: 0,
    chargeBodies: [],
    quoteFeeCalls: 0,
    listTransactionCalls: 0,
    listTransactionPages: [],
    cardInitializeCalls: 0,
    cardInitializeBodies: [],
    verifyReferenceCalls: 0,
    verifyReferenceRefs: [],
    verifyTransactionCalls: 0,
    verifyTransactionIds: [],
    provider: {
      fee: () => okJson({ status: "success", data: { charge_amount: 75000, fee: 1500 } }),
      charge: () => okJson({
        status: "success",
        meta: {
          authorization: {
            transfer_account: "0123456789",
            transfer_bank: "Flutterwave Test Bank",
            transfer_amount: 75000,
            transfer_reference: "TRANSFER-REFERENCE-1",
            transfer_note: "Test transfer note",
            account_expiration: new Date(Date.now() + 3600000).toISOString(),
          },
        },
      }),
      verifyByReference: (reference) => okJson({
        status: "success",
        data: {
          id: Number(transactionId), tx_ref: reference, status: "pending",
          amount: 73500, currency: "NGN", customer: { email },
        },
      }),
      listTransactions: () => okJson({
        status: "success", data: [],
        meta: { page_info: { total: 0, current_page: 1, total_pages: 0 } },
      }),
      verifyTransaction: (id) => okJson({
        status: "success",
        data: {
          id: Number(id), tx_ref: txRef, status: "successful", amount: 73500,
          charged_amount: 75000, currency: "NGN", customer: { email },
        },
      }),
    },
    auth: {
      verifyIdToken: async (token) => {
        if (token === "user-token") return { uid, email, email_verified: true };
        if (token === "other-token") return { uid: otherUid, email: "other@example.com", email_verified: true };
        throw new Error("Invalid token");
      },
      getUser: async (userId) => ({
        uid: userId,
        email: userId === uid ? email : "other@example.com",
        displayName: "Buyer",
        disabled: false,
      }),
    },
  };

  const snapshot = (key) => {
    const value = world.records.get(key);
    return { exists: value !== undefined, data: () => value ? structuredClone(value) : undefined };
  };
  const reference = (collectionName, id) => {
    const key = `${collectionName}/${id}`;
    return {
      id, _collection: collectionName, collectionName,
      get: async () => snapshot(key),
      set: async (value, options = {}) => {
        const previous = world.records.get(key) || {};
        world.records.set(key, options.merge ? { ...previous, ...value } : structuredClone(value));
      },
      create: async (value) => {
        if (world.records.has(key)) throw new Error("Document already exists");
        world.records.set(key, structuredClone(value));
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
            const docs = [...world.records.entries()]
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
        if (world.records.has(key)) throw new Error("Document already exists");
        world.records.set(key, structuredClone(value));
      },
      set: (ref, value, options = {}) => {
        const key = `${ref._collection}/${ref.id}`;
        const previous = world.records.get(key) || {};
        world.records.set(key, options.merge ? { ...previous, ...value } : structuredClone(value));
      },
      delete: (ref) => world.records.delete(`${ref._collection}/${ref.id}`),
      update: (ref, value) => {
        const key = `${ref._collection}/${ref.id}`;
        const previous = world.records.get(key);
        if (!previous) throw new Error("Document does not exist");
        world.records.set(key, { ...previous, ...structuredClone(value) });
      },
    }),
  };
  world.database = database;

  const fetchImpl = async (url, options = {}) => {
    const address = String(url);
    if (address === "https://open.er-api.com/v6/latest/USD") {
      return okJson({ result: "success", time_last_update_utc: "test rate", rates: { NGN: 1500 } });
    }
    if (address.includes("/v3/transactions/fee")) {
      world.quoteFeeCalls += 1;
      return world.provider.fee();
    }
    if (address === "https://api.flutterwave.com/v3/payments") {
      world.cardInitializeCalls += 1;
      const body = JSON.parse(options.body || "{}");
      world.cardInitializeBodies.push(body);
      if (world.provider.cardInitialize) return world.provider.cardInitialize(body);
      return okJson({ status: "success", data: { link: `https://checkout.flutterwave.com/v3/hosted/pay/${body.tx_ref}` } });
    }
    if (address.includes("/v3/charges?type=bank_transfer")) {
      world.chargeCalls += 1;
      const body = JSON.parse(options.body || "{}");
      world.chargeBodies.push(body);
      return world.provider.charge(body);
    }
    if (address.startsWith("https://api.flutterwave.com/v3/transactions?")) {
      world.listTransactionCalls += 1;
      const listUrl = new URL(address);
      world.listTransactionPages.push(listUrl.searchParams.get("page"));
      return world.provider.listTransactions(listUrl);
    }
    if (address.includes("verify_by_reference")) {
      const referenceValue = new URL(address).searchParams.get("tx_ref");
      world.verifyReferenceCalls += 1;
      world.verifyReferenceRefs.push(referenceValue);
      return world.provider.verifyByReference(referenceValue);
    }
    const verifyMatch = address.match(/\/v3\/transactions\/(\d+)\/verify$/);
    if (verifyMatch) {
      world.verifyTransactionCalls += 1;
      world.verifyTransactionIds.push(verifyMatch[1]);
      return world.provider.verifyTransaction(verifyMatch[1]);
    }
    throw new Error(`Unexpected fetch request: ${address}`);
  };
  world.fetchImpl = fetchImpl;

  const put = (key, value) => world.records.set(key, structuredClone(value));
  const get = (key) => world.records.get(key);
  const seed = (overrides = {}) => {
    world.records.clear();
    const now = Date.now();
    const startAt = new Date(now + 60_000);
    put(`advertisements/${campaignId}`, {
      advertiserId: uid, advertiserEmail: email, advertiserName: "Example Advertiser",
      title: "Launch campaign", packageId: "small", budget: 49, packagePriceUsd: 49,
      packageDurationDays: 7,
      startAt, endAt: new Date(startAt.getTime() + 7 * 24 * 60 * 60 * 1000),
      status: "awaiting_payment", contentApproved: true, paymentStatus: "pending",
      pendingBankTransferTxRef: txRef,
      ...(overrides.campaign || {}),
    });
    if (overrides.checkout !== false) {
      put(`advertisingPackageCheckouts/${txRef}`, {
        txRef, campaignId, packageId: "small", userId: uid, customerEmail: email,
        amount: 49, currency: "USD", gatewayAmount: 73500, gatewayCurrency: "NGN",
        packagePriceUsd: 49, fxRate: 1500, fxSource: "open.er-api.com",
        providerFeeNgn: 1500, providerFeeQuoteNgn: 1500, totalAmountNgn: 75000,
        quoteId, paymentMethod: "bank_transfer", paymentStatus: "pending",
        gateway: "flutterwave", createdAt: new Date(),
        transfer: {
          bank: "Flutterwave Test Bank", accountNumber: "0123456789",
          amountNgn: 75000, transferReference: "TRANSFER-REFERENCE-1",
          note: "Test transfer note", expiresAt: null,
        },
        ...(overrides.checkout || {}),
      });
    }
    if (overrides.lock !== false) {
      put(`advertisingPackageCheckoutLocks/${campaignId}`, {
        txRef, campaignId, packageId: "small", userId: uid,
        paymentStatus: "pending", createdAt: new Date(), updatedAt: new Date(),
        ...(overrides.lock || {}),
      });
    }
    put(`advertisingPackageTransferQuotes/${quoteId}`, {
      quoteId, campaignId, packageId: "small", userId: uid, customerEmail: email,
      packagePriceUsd: 49, fxRate: 1500, fxSource: "open.er-api.com", fxUpdatedAt: "test rate",
      baseAmountNgn: 73500, providerFeeNgn: 1500, providerFeeQuoteNgn: 1500,
      totalAmountNgn: 75000, currency: "NGN", status: "quoted",
      createdAt: new Date(), expiresAt: new Date(now + 10 * 60 * 1000),
      ...(overrides.quote || {}),
    });
  };
  seed();

  const app = express();
  app.set("trust proxy", true);
  app.use((req, res, next) => {
    // Use a unique client IP per request so the shared rate limiter never
    // throttles a long lifecycle test file.
    req.headers["x-forwarded-for"] = `198.51.${Math.floor(requestIpCounter / 200) % 250}.${(requestIpCounter++ % 200) + 1}`;
    next();
  });
  app.use(express.json());
  app.use("/api/advertising-packages", createAdvertisingPackageRouter({
    authProvider: () => world.auth,
    firestoreProvider: () => database,
    fetchImpl,
  }));
  app.use("/api/payments", registerFlutterwaveWebhookRoute(express.Router(), {
    firestoreProvider: () => database,
    fetchImpl,
  }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  serverCounter += 1;
  const origin = `http://127.0.0.1:${server.address().port}`;
  const baseUrl = `${origin}/api/advertising-packages`;

  const request = async (path, { method = "POST", body, token = "user-token" } = {}) => {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${baseUrl}${path}`, {
      method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };

  const deliverWebhook = async (payload, hash = webhookHash) => {
    const headers = { "content-type": "application/json" };
    if (hash !== null) headers["verif-hash"] = hash;
    const response = await fetch(`${origin}/api/payments/flutterwave/webhook`, {
      method: "POST", headers, body: JSON.stringify(payload),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };

  const close = async () => {
    if (server.listening) {
      server.close();
      await once(server, "close");
    }
  };

  return { world, database, seed, put, get, request, deliverWebhook, close };
}

const webhookPayload = (overrides = {}) => ({
  event: "charge.completed",
  data: {
    id: Number(transactionId), tx_ref: txRef, status: "successful",
    amount: 73500, charged_amount: 75000, currency: "NGN",
    customer: { email },
    ...overrides,
  },
});

const originalSecret = process.env.FLW_SECRET_KEY;
const originalHash = process.env.FLW_SECRET_HASH;

test.before(() => {
  process.env.FLW_SECRET_KEY = "integration-test-secret";
  process.env.FLW_SECRET_HASH = webhookHash;
});

test.after(() => {
  if (originalSecret === undefined) delete process.env.FLW_SECRET_KEY;
  else process.env.FLW_SECRET_KEY = originalSecret;
  if (originalHash === undefined) delete process.env.FLW_SECRET_HASH;
  else process.env.FLW_SECRET_HASH = originalHash;
});

test("Flutterwave HTTP 400 is reported with its sanitized message and never releases the lock", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.world.provider.verifyByReference = () => okJson({
    status: "error",
    message: "No transaction was found for this reference\n\u0000<script>alert(1)</script>",
  }, 400);

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  const outcome = reconciliation.body.outcomes[0];
  assert.equal(outcome.outcome, "unknown");
  assert.equal(outcome.reasonCode, "provider_reference_not_found");
  assert.equal(outcome.httpStatus, 400);
  assert.match(outcome.providerMessage, /No transaction was found/);
  assert.ok(!/[\u0000-\u001f]/.test(outcome.providerMessage), "control characters are removed");
  assert.equal(reconciliation.body.lockRetained, true);
  assert.equal(reconciliation.body.lockReleased, false);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment");

  // Repeated reconciliation must remain inconclusive and keep the lock.
  const repeated = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(repeated.body.lockRetained, true);
  assert.equal(repeated.body.outcomes[0].outcome, "unknown");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");

  const lookup = await h.request("/bank-transfer/verify-reference", { body: { txRef } });
  assert.equal(lookup.status, 409);
  assert.equal(lookup.body.code, "provider_reference_not_found");
  assert.match(lookup.body.message, /does not confirm failure/i);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

const legacyRef = "INCLURA-AD-advertiser-1-1796829159040-8pcl31q4";
const legacyCheckout = () => ({
  txRef: legacyRef, campaignId, packageId: "small", userId: uid, customerEmail: email,
  amount: 49, currency: "USD", paymentStatus: "pending", gateway: "flutterwave",
  createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
});

test("reconciliation retires an old non-lock client checkout after both provider checks confirm no transaction", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.put(`advertisingPackageCheckouts/${legacyRef}`, legacyCheckout());
  h.world.provider.verifyByReference = (referenceValue) => referenceValue === txRef
    ? okJson({
      status: "success",
      data: { id: 12345, tx_ref: referenceValue, status: "failed", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
    })
    : okJson({ status: "error", message: "No transaction was found for this id" }, 400);
  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: { id: Number(id), tx_ref: txRef, status: "failed", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
  });
  h.world.provider.listTransactions = (url) => {
    assert.equal(url.searchParams.get("tx_ref"), legacyRef);
    assert.ok(url.searchParams.get("from") <= url.searchParams.get("to"));
    return okJson({ status: "success", data: [], meta: { page_info: { total: 0, current_page: 1, total_pages: 0 } } });
  };

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, true);
  assert.equal(reconciliation.body.lockRetained, false);
  const legacyOutcome = reconciliation.body.outcomes.find((item) => item.txRef === legacyRef);
  assert.equal(legacyOutcome.outcome, "legacy_client_checkout_uninitialized");
  assert.equal(legacyOutcome.reasonCode, "legacy_client_checkout_no_provider_transaction");
  assert.equal(legacyOutcome.httpStatus, 400);
  assert.equal(legacyOutcome.activeLockReferenceMatches, false);
  assert.equal(legacyOutcome.providerLookupEndpoint, "verify_by_reference+transactions");
  assert.equal(legacyOutcome.providerTransactionListConfirmedEmpty, true);
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "failed");
  const retired = h.get(`advertisingPackageCheckouts/${legacyRef}`);
  assert.equal(retired.paymentStatus, "void");
  assert.equal(retired.reconciliationStatus, "legacy_client_checkout_no_provider_transaction");
  assert.equal(retired.providerPaymentStatus, "not_found");
  assert.equal(retired.providerLookupHttpStatus, 400);
  assert.equal(retired.retirementReason, "legacy_client_checkout_without_transfer_details");
  assert.ok(retired.retiredAt);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);

  const repeated = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(repeated.body.reconciled, false);
  assert.equal(repeated.body.lockRetained, false);
});

test("reconciliation keeps the lock when the provider transaction list has a matching transaction", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.put(`advertisingPackageCheckouts/${legacyRef}`, legacyCheckout());
  h.world.provider.verifyByReference = (referenceValue) => referenceValue === txRef
    ? okJson({ status: "success", data: { id: 12345, tx_ref: referenceValue, status: "failed", amount: 73500, currency: "NGN", customer: { email } } })
    : okJson({ status: "error", message: "No transaction was found for this id" }, 400);
  h.world.provider.listTransactions = () => okJson({
    status: "success",
    data: [{ id: 99, tx_ref: legacyRef, status: "pending", amount: 49, currency: "USD" }],
  });
  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: { id: Number(id), tx_ref: legacyRef, status: "pending", amount: 49, currency: "USD", customer: { email } },
  });

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, false);
  assert.equal(reconciliation.body.lockRetained, true);
  const legacyOutcome = reconciliation.body.outcomes.find((item) => item.txRef === legacyRef);
  assert.equal(legacyOutcome.outcome, "pending");
  assert.equal(legacyOutcome.providerStatus, "pending");
  assert.equal(h.world.verifyTransactionCalls, 2);
  assert.ok(h.world.verifyTransactionIds.includes("99"));
  assert.equal(h.get(`advertisingPackageCheckouts/${legacyRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
});

test("reconciliation retires an old active legacy lock after both provider checks find no transaction", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.put(`advertisingPackageCheckouts/${txRef}`, {
    txRef, campaignId, packageId: "small", userId: uid, customerEmail: email,
    amount: 49, currency: "USD", paymentStatus: "pending", gateway: "flutterwave",
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
  });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, true);
  assert.equal(reconciliation.body.lockRetained, false);
  assert.equal(reconciliation.body.outcomes[0].outcome, "terminal_failed");
  assert.equal(reconciliation.body.outcomes[0].retirementRule, "legacy_active_checkout_no_transaction_after_grace");
  assert.equal(reconciliation.body.outcomes[0].activeLockReferenceMatches, true);
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  const retired = h.get(`advertisingPackageCheckouts/${txRef}`);
  assert.equal(retired.paymentStatus, "failed");
  assert.equal(retired.retirementRule, "legacy_active_checkout_no_transaction_after_grace");
  assert.equal(retired.lateSettlementWatch, true);
  assert.ok(retired.retiredAt);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("reconciliation keeps a recent active legacy lock while provider checks find no transaction", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.put(`advertisingPackageCheckouts/${txRef}`, {
    txRef, campaignId, packageId: "small", userId: uid, customerEmail: email,
    amount: 49, currency: "USD", paymentStatus: "pending", gateway: "flutterwave",
    createdAt: new Date(Date.now() - 60 * 1000),
  });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, false);
  assert.equal(reconciliation.body.lockRetained, true);
  assert.equal(reconciliation.body.outcomes[0].outcome, "unknown");
  assert.equal(reconciliation.body.outcomes[0].retirementEligibleAt !== undefined, true);
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
});

test("reconciliation does not retire a recent legacy client checkout", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.put(`advertisingPackageCheckouts/${legacyRef}`, {
    ...legacyCheckout(), createdAt: new Date(Date.now() - 60 * 1000),
  });
  h.world.provider.verifyByReference = (referenceValue) => referenceValue === txRef
    ? okJson({ status: "success", data: { id: 12345, tx_ref: referenceValue, status: "failed", amount: 73500, currency: "NGN", customer: { email } } })
    : okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, false);
  assert.equal(reconciliation.body.lockRetained, true);
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.get(`advertisingPackageCheckouts/${legacyRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
});

for (const providerStatus of ["failed", "cancelled", "expired"]) {
  test(`reconciliation releases the lock only after Flutterwave confirms ${providerStatus}`, async (t) => {
    const h = await createHarness();
    t.after(() => h.close());
    h.world.provider.verifyByReference = (referenceValue) => okJson({
      status: "success",
      data: {
        id: 12345, tx_ref: referenceValue, status: providerStatus,
        amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
      },
    });
    h.world.provider.verifyTransaction = (id) => okJson({
      status: "success",
      data: {
        id: Number(id), tx_ref: txRef, status: providerStatus,
        amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
      },
    });

    const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
    assert.equal(reconciliation.status, 200);
    assert.equal(reconciliation.body.outcomes[0].outcome, "terminal_failed");
    assert.equal(reconciliation.body.outcomes[0].providerStatus, providerStatus);
    assert.equal(reconciliation.body.lockReleased, true);
    assert.equal(reconciliation.body.lockRetained, false);
    assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
    const checkout = h.get(`advertisingPackageCheckouts/${txRef}`);
    assert.equal(checkout.paymentStatus, "failed");
    assert.equal(checkout.reconciliationStatus, "provider_confirmed_failed");
    assert.equal(checkout.providerPaymentStatus, providerStatus);
    const campaign = h.get(`advertisements/${campaignId}`);
    assert.equal(campaign.paymentStatus, "pending");
    assert.equal(campaign.status, "awaiting_payment");

    const repeated = await h.request("/reconcile-checkouts", { body: { campaignId } });
    assert.equal(repeated.status, 200);
    assert.equal(repeated.body.reconciled, false);
    assert.equal(repeated.body.lockRetained, false);
    assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  });
}

test("pending transfers stay pending and never activate the campaign", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: {
      id: Number(id), tx_ref: txRef, status: "pending", amount: 73500,
      charged_amount: 75000, currency: "NGN", customer: { email },
    },
  });

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.outcomes[0].outcome, "pending");
  assert.equal(reconciliation.body.outcomes[0].providerStatus, "pending");
  assert.equal(reconciliation.body.lockRetained, true);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");

  const lookup = await h.request("/bank-transfer/verify-reference", { body: { txRef } });
  assert.equal(lookup.status, 409);
  assert.equal(lookup.body.code, "provider_not_verified");

  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: {
      id: Number(id), tx_ref: txRef, status: "pending", amount: 73500,
      charged_amount: 75000, currency: "NGN", customer: { email },
    },
  });
  const verification = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId },
  });
  assert.equal(verification.status, 402);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`), undefined);
});

test("wrong amount, wrong currency, wrong reference and invalid provider authorization never activate", async (t) => {
  const cases = [
    ["wrong amount", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 48, charged_amount: 75000, currency: "NGN", customer: { email } } })],
    ["wrong currency", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "USD", customer: { email } } })],
    ["wrong reference", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: "DIFFERENT_REFERENCE_12345", status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } } })],
    ["invalid provider authorization", () => okJson({ status: "error", message: "Invalid authorization key" }, 401)],
  ];
  for (const [label, verifyTransaction] of cases) {
    const h = await createHarness();
    try {
      h.world.provider.verifyTransaction = () => verifyTransaction();
      const response = await h.request("/verify", {
        body: { campaignId, packageId: "small", txRef, transactionId },
      });
      assert.equal(response.status, 402, label);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", label);
      assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment", label);
      assert.equal(h.get(`advertisingPackagePayments/${transactionId}`), undefined, label);
    } finally {
      await h.close();
    }
  }
});

test("invalid account authorization and invalid references are rejected", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());

  const noSession = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId }, token: null,
  });
  assert.equal(noSession.status, 401);
  const otherUserVerify = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId }, token: "other-token",
  });
  assert.equal(otherUserVerify.status, 403);
  const otherUserReconcile = await h.request("/reconcile-checkouts", {
    body: { campaignId }, token: "other-token",
  });
  assert.equal(otherUserReconcile.status, 403);

  const malformedReference = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef: "bad", transactionId },
  });
  assert.equal(malformedReference.status, 400);
  const unknownCheckout = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef: "INCLURA_UNKNOWN_REFERENCE_1", transactionId },
  });
  assert.equal(unknownCheckout.status, 404);
  const unknownLookup = await h.request("/bank-transfer/verify-reference", {
    body: { txRef: "INCLURA_UNKNOWN_REFERENCE_1" },
  });
  assert.equal(unknownLookup.status, 404);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("bank transfer charges the package once, adds the quoted fee once, verifies, activates and issues a receipt", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });

  const quoteResponse = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
  assert.equal(quoteResponse.status, 200);
  const quote = quoteResponse.body;
  assert.equal(quote.packagePriceUsd, 49);
  assert.equal(quote.baseAmountNgn, 73500);
  assert.equal(quote.providerFeeNgn, 1500);
  assert.equal(quote.totalAmountNgn, 75000);

  const initializeResponse = await h.request("/bank-transfer/initialize", {
    body: { campaignId, packageId: "small", quoteId: quote.quoteId, txRef },
  });
  assert.equal(initializeResponse.status, 200);
  assert.equal(initializeResponse.body.transfer.accountNumber, "0123456789");
  assert.equal(initializeResponse.body.totalAmountNgn, 75000);
  assert.equal(h.world.chargeBodies.length, 1);
  assert.equal(h.world.chargeBodies[0].amount, 73500, "Flutterwave receives the base NGN amount only");
  assert.equal("totalAmountNgn" in h.world.chargeBodies[0], false, "the fee is not sent twice");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`), undefined);
  const earlyReceipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(earlyReceipt.status, 409);

  h.world.provider.verifyByReference = (referenceValue) => okJson({
    status: "success",
    data: { id: Number(transactionId), tx_ref: referenceValue, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
  });
  const lookup = await h.request("/bank-transfer/verify-reference", { body: { txRef } });
  assert.equal(lookup.status, 200);
  assert.equal(lookup.body.transactionId, transactionId);

  const verification = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId },
  });
  assert.equal(verification.status, 200);
  assert.equal(verification.body.verified, true);
  assert.equal(h.world.chargeCalls, 1, "verification never creates another charge");

  let campaign = h.get(`advertisements/${campaignId}`);
  assert.equal(campaign.paymentStatus, "paid");
  assert.equal(campaign.status, "approved");
  assert.equal(campaign.paymentReference, txRef);
  assert.equal(campaign.paymentMethod, "bank_transfer");
  const payment = h.get(`advertisingPackagePayments/${transactionId}`);
  assert.equal(payment.amount, 73500);
  assert.equal(payment.currency, "NGN");
  assert.equal(payment.providerFeeNgn, 1500);
  assert.equal(payment.totalAmountNgn, 75000);
  assert.equal(payment.verifiedByServer, true);

  const receiptResponse = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receiptResponse.status, 200);
  const receipt = receiptResponse.body.receipt;
  assert.equal(receipt.status, "PAID — VERIFIED");
  assert.equal(receipt.amount, 49);
  assert.equal(receipt.currency, "USD");
  assert.equal(receipt.paymentCurrency, "NGN");
  assert.equal(receipt.baseAmountNgn, 73500);
  assert.equal(receipt.providerFeeNgn, 1500);
  assert.equal(receipt.totalAmountNgn, 75000);
  assert.equal(receipt.transactionId, transactionId);

  // A repeated verification is idempotent and must not re-activate a paused campaign.
  const paidAt = h.get(`advertisements/${campaignId}`).paidAt;
  h.put(`advertisements/${campaignId}`, { ...h.get(`advertisements/${campaignId}`), status: "paused", pausedBy: "admin" });
  const replay = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.verified, true);
  campaign = h.get(`advertisements/${campaignId}`);
  assert.equal(campaign.status, "paused");
  assert.equal(campaign.pausedBy, "admin");
  assert.equal(campaign.paidAt.getTime(), paidAt.getTime());
});

test("delayed and duplicate webhooks activate once and never re-activate a paused campaign", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: { paymentStatus: "initialization_failed", transfer: undefined } });

  const badSignature = await h.deliverWebhook(webhookPayload(), "wrong-hash");
  assert.equal(badSignature.status, 401);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment");
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`), undefined);

  const wrongAmountHarness = await createHarness();
  try {
    wrongAmountHarness.world.provider.verifyTransaction = (id) => okJson({
      status: "success",
      data: { id: Number(id), tx_ref: txRef, status: "successful", amount: 48, charged_amount: 75000, currency: "NGN", customer: { email } },
    });
    const rejected = await wrongAmountHarness.deliverWebhook(webhookPayload());
    assert.equal(rejected.status, 409);
    assert.equal(wrongAmountHarness.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  } finally {
    await wrongAmountHarness.close();
  }

  // Delayed webhook: the checkout was left initialization_failed long ago, but
  // Flutterwave later confirms a matching successful payment.
  const first = await h.deliverWebhook(webhookPayload());
  assert.equal(first.status, 200);
  assert.equal(first.body.verified, true);
  const paidCampaign = h.get(`advertisements/${campaignId}`);
  assert.equal(paidCampaign.paymentStatus, "paid");
  assert.equal(paidCampaign.status, "approved");
  const paidAt = paidCampaign.paidAt;
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`).verifiedByServer, true);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "paid");

  // Duplicate webhook after an administrator paused the campaign.
  const pausedSchedule = { startAt: paidCampaign.startAt, endAt: paidCampaign.endAt };
  h.put(`advertisements/${campaignId}`, { ...paidCampaign, status: "paused", pausedBy: "admin" });
  const duplicate = await h.deliverWebhook(webhookPayload());
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.verified, true);
  assert.equal(duplicate.body.duplicate, true);
  const afterDuplicate = h.get(`advertisements/${campaignId}`);
  assert.equal(afterDuplicate.status, "paused");
  assert.equal(afterDuplicate.pausedBy, "admin");
  assert.equal(afterDuplicate.paidAt.getTime(), paidAt.getTime());
  assert.equal(afterDuplicate.startAt.getTime(), pausedSchedule.startAt.getTime());
  assert.equal(afterDuplicate.endAt.getTime(), pausedSchedule.endAt.getTime());
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`).paymentStatus, "paid");
  const paymentKeys = [...h.world.records.keys()].filter((key) => key.startsWith("advertisingPackagePayments/"));
  assert.equal(paymentKeys.length, 1);

  const receipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.body.receipt.paymentReference, txRef);
});

test("failed bank-transfer initialization keeps the lock and records safe failure details", async (t) => {
  const scenarios = [
    ["provider_http_error", 500],
    ["provider_unreachable", null],
    ["transfer_details_mismatch", "mismatch"],
  ];
  for (const [label, failure] of scenarios) {
    const h = await createHarness();
    try {
      h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
      if (failure === null) {
        h.world.provider.charge = () => { throw new Error("network down"); };
      } else if (failure === "mismatch") {
        h.world.provider.charge = () => okJson({
          status: "success",
          meta: { authorization: { transfer_account: "0123456789", transfer_bank: "Flutterwave Test Bank", transfer_amount: 76000 } },
        });
      } else {
        h.world.provider.charge = () => okJson({ status: "error", message: "Provider failure" }, failure);
      }

      const quoteResponse = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
      assert.equal(quoteResponse.status, 200);
      const init = await h.request("/bank-transfer/initialize", {
        body: { campaignId, packageId: "small", quoteId: quoteResponse.body.quoteId, txRef },
      });
      assert.equal(init.status, 502, label);
      assert.equal(h.world.chargeCalls, 1, label);
      const checkout = h.get(`advertisingPackageCheckouts/${txRef}`);
      assert.equal(checkout.paymentStatus, "initialization_failed", label);
      assert.equal(checkout.initializationFailureReason, label);
      assert.equal(checkout.transfer, undefined, `${label} never invents transfer details`);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending", label);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", label);
      assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment", label);
      const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
      assert.equal(resume.status, 200, label);
      assert.equal(resume.body.pending, true, label);
      assert.equal(resume.body.needsReconciliation, true, label);
    } finally {
      await h.close();
    }
  }
});

test("transfer quote refuses an invalid Flutterwave fee quote before reserving checkout", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  h.world.provider.fee = () => okJson({ status: "success", data: { charge_amount: 70000, fee: 0 } });

  const response = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
  assert.equal(response.status, 503);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("interrupted checkout with stored transfer details resumes without a new charge", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({
    campaign: { pendingBankTransferTxRef: null },
    checkout: { paymentStatus: "initialization_failed" },
  });

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, false);
  assert.equal(resume.body.txRef, txRef);
  assert.equal(resume.body.transfer.accountNumber, "0123456789");
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).pendingBankTransferTxRef, txRef);
});

test("reconciliation surfaces a successful reference and the verify route can finalize it", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const successfulId = "123456789";
  h.world.provider.verifyByReference = (referenceValue) => okJson({
    status: "success",
    data: { id: Number(successfulId), tx_ref: referenceValue, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
  });

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.outcomes[0].outcome, "successful");
  assert.equal(reconciliation.body.outcomes[0].transactionId, successfulId);
  assert.equal(reconciliation.body.lockRetained, true);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", "reconciliation alone does not activate");

  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: { id: Number(id), tx_ref: txRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
  });
  const verification = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId: successfulId },
  });
  assert.equal(verification.status, 200);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "paid");
  const receipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.body.receipt.status, "PAID — VERIFIED");
});

test("production webhook route is registered under /flutterwave/webhook and reachable over HTTP", async (t) => {
  const registered = paymentRouter.stack
    .filter((layer) => layer.route)
    .flatMap((layer) => Object.keys(layer.route.methods).map((method) => `${method.toUpperCase()} ${layer.route.path}`));
  assert.ok(registered.includes("POST /flutterwave/webhook"), `Expected POST /flutterwave/webhook, got: ${registered.join(", ")}`);

  const h = await createHarness();
  t.after(() => h.close());

  // The route is mounted at /api/payments in server.js, so the production URL
  // path is /api/payments/flutterwave/webhook.
  const missingSignature = await h.deliverWebhook(webhookPayload(), null);
  assert.equal(missingSignature.status, 401);
  const wrongSignature = await h.deliverWebhook(webhookPayload(), "definitely-wrong");
  assert.equal(wrongSignature.status, 401);

  const ignored = await h.deliverWebhook({ event: "transfer.completed", data: {} });
  assert.equal(ignored.status, 200);
  assert.equal(ignored.body.ignored, true);

  const malformed = await h.deliverWebhook({ event: "charge.completed", data: { id: "not-a-number", tx_ref: "x" } });
  assert.equal(malformed.status, 400);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");

  const accepted = await h.deliverWebhook(webhookPayload());
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.verified, true);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "paid");

  const replay = await h.deliverWebhook(webhookPayload());
  assert.equal(replay.status, 200);
  assert.equal(replay.body.duplicate, true);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "paid");
});

test("webhook verification rejects mismatched email, transaction, status and charged total without activation", async (t) => {
  const cases = [
    ["customer email mismatch", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email: "attacker@example.com" } } })],
    ["transaction id mismatch", () => okJson({ status: "success", data: { id: 111111111, tx_ref: txRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } } })],
    ["reference mismatch", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: "OTHER_REFERENCE_12345", status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } } })],
    ["provider status not successful", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: txRef, status: "pending", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } } })],
    ["charged total does not match quoted total", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 73500, charged_amount: 76000, currency: "NGN", customer: { email } } })],
    ["currency mismatch", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "USD", customer: { email } } })],
    ["provider lookup HTTP error", () => okJson({ status: "success", data: { id: Number(transactionId), tx_ref: txRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } } }, 500)],
  ];
  for (const [label, verifyTransaction] of cases) {
    const h = await createHarness();
    try {
      h.world.provider.verifyTransaction = verifyTransaction;
      const result = await h.deliverWebhook(webhookPayload());
      assert.equal(result.status, 409, label);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", label);
      assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment", label);
      assert.equal(h.get(`advertisingPackagePayments/${transactionId}`), undefined, label);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending", label);
    } finally {
      await h.close();
    }
  }
});

test("an existing payment cannot be reassigned to another advertiser or campaign", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.put(`advertisingPackagePayments/${transactionId}`, {
    userId: otherUid, campaignId: "OTHER_CAMPAIGN_1", packageId: "small", txRef,
    transactionId, amount: 73500, currency: "NGN", paymentStatus: "paid",
    verifiedByServer: true, gateway: "flutterwave", createdAt: new Date(),
  });

  const verifyAttempt = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId },
  });
  assert.equal(verifyAttempt.status, 409);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment");
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`).userId, otherUid);
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`).campaignId, "OTHER_CAMPAIGN_1");

  const webhookAttempt = await h.deliverWebhook(webhookPayload());
  assert.equal(webhookAttempt.status, 409);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackagePayments/${transactionId}`).userId, otherUid);
});

test("missing or inconsistent records cannot produce a false paid state", async (t) => {
  // Missing campaign record: neither verification nor webhook may create a paid state.
  const missingCampaign = await createHarness();
  try {
    missingCampaign.world.records.delete(`advertisements/${campaignId}`);
    const verifyAttempt = await missingCampaign.request("/verify", {
      body: { campaignId, packageId: "small", txRef, transactionId },
    });
    assert.equal(verifyAttempt.status, 404);
    const webhookAttempt = await missingCampaign.deliverWebhook(webhookPayload());
    assert.equal(webhookAttempt.status, 500);
    assert.equal(missingCampaign.get(`advertisingPackagePayments/${transactionId}`), undefined);
    assert.equal(missingCampaign.get(`advertisements/${campaignId}`), undefined);
    assert.equal(missingCampaign.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
  } finally {
    await missingCampaign.close();
  }

  // Lock reserved for a different checkout blocks settlement.
  const mismatchedLock = await createHarness();
  try {
    mismatchedLock.seed({ lock: { txRef: "DIFFERENT_CHECKOUT_REF_1" } });
    const verifyAttempt = await mismatchedLock.request("/verify", {
      body: { campaignId, packageId: "small", txRef, transactionId },
    });
    assert.equal(verifyAttempt.status, 409);
    assert.equal(mismatchedLock.get(`advertisements/${campaignId}`).paymentStatus, "pending");
    assert.equal(mismatchedLock.get(`advertisingPackagePayments/${transactionId}`), undefined);
  } finally {
    await mismatchedLock.close();
  }

  // A prior payment record with conflicting amount or status blocks settlement.
  const inconsistentPayment = await createHarness();
  try {
    inconsistentPayment.put(`advertisingPackagePayments/${transactionId}`, {
      userId: uid, campaignId, packageId: "small", txRef, transactionId,
      amount: 49, currency: "NGN", paymentStatus: "pending",
      verifiedByServer: false, gateway: "flutterwave", createdAt: new Date(),
    });
    const verifyAttempt = await inconsistentPayment.request("/verify", {
      body: { campaignId, packageId: "small", txRef, transactionId },
    });
    assert.equal(verifyAttempt.status, 409);
    assert.equal(inconsistentPayment.get(`advertisements/${campaignId}`).paymentStatus, "pending");
    assert.equal(inconsistentPayment.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
    assert.equal(inconsistentPayment.get(`advertisingPackagePayments/${transactionId}`).paymentStatus, "pending");
  } finally {
    await inconsistentPayment.close();
  }
});

test("failed initialization cannot trigger a second charge on retry or with a new quote", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  h.world.provider.charge = () => { throw new Error("network timeout after request sent"); };

  const firstQuote = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
  assert.equal(firstQuote.status, 200);
  const firstInit = await h.request("/bank-transfer/initialize", {
    body: { campaignId, packageId: "small", quoteId: firstQuote.body.quoteId, txRef },
  });
  assert.equal(firstInit.status, 502);
  assert.equal(h.world.chargeCalls, 1);

  // Retrying the same reserved checkout or quote is refused before any charge call.
  const sameQuoteRetry = await h.request("/bank-transfer/initialize", {
    body: { campaignId, packageId: "small", quoteId: firstQuote.body.quoteId, txRef },
  });
  assert.equal(sameQuoteRetry.status, 409);
  assert.equal(h.world.chargeCalls, 1);

  const secondQuote = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
  assert.equal(secondQuote.status, 200);
  const secondInit = await h.request("/bank-transfer/initialize", {
    body: { campaignId, packageId: "small", quoteId: secondQuote.body.quoteId, txRef: "INCLURA_BANK_TRANSFER_67890" },
  });
  assert.equal(secondInit.status, 409);
  assert.equal(h.world.chargeCalls, 1, "the protected lock prevents a duplicate charge");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, txRef);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(h.world.chargeCalls, 1);
});

const expiredTransfer = (expiresAt = new Date(Date.now() - 60_000)) => ({
  bank: "Flutterwave Test Bank", accountNumber: "0123456789",
  amountNgn: 75000, transferReference: "TRANSFER-REFERENCE-1",
  note: "Test transfer note", expiresAt,
});

for (const providerStatus of ["failed", "cancelled", "expired"]) {
  test(`expired transfer account is retired only after Flutterwave confirms ${providerStatus} and allows a fresh quote`, async (t) => {
    const h = await createHarness();
    t.after(() => h.close());
    h.seed({ checkout: { transfer: expiredTransfer() } });
    h.world.provider.verifyByReference = (referenceValue) => okJson({
      status: "success",
      data: {
        id: 12345, tx_ref: referenceValue, status: providerStatus,
        amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
      },
    });
    h.world.provider.verifyTransaction = (id) => okJson({
      status: "success",
      data: {
        id: Number(id), tx_ref: txRef, status: providerStatus,
        amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
      },
    });

    const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
    assert.equal(resume.status, 200);
    assert.equal(resume.body.pending, false);
    assert.equal(resume.body.lockReleased, true);
    assert.equal(resume.body.retired, true);
    assert.equal(resume.body.transferExpired, true);
    assert.equal(resume.body.providerStatus, providerStatus);
    assert.equal(resume.body.transfer, undefined, "expired bank details are never returned");
    assert.equal(h.world.verifyReferenceCalls, 1, "Flutterwave was checked before release");
    assert.equal(h.world.chargeCalls, 0, "no new charge is created");
    assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
    const checkout = h.get(`advertisingPackageCheckouts/${txRef}`);
    assert.equal(checkout.paymentStatus, "failed");
    assert.equal(checkout.reconciliationStatus, "provider_confirmed_failed");
    assert.equal(checkout.providerPaymentStatus, providerStatus);
    assert.equal(checkout.retirementReason, "temporary_transfer_account_expired");
    assert.ok(checkout.retiredAt);
    const campaign = h.get(`advertisements/${campaignId}`);
    assert.equal(campaign.paymentStatus, "pending");
    assert.equal(campaign.status, "awaiting_payment");
    assert.equal(campaign.pendingBankTransferTxRef, null);

    const freshQuote = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
    assert.equal(freshQuote.status, 200);
    assert.equal(h.world.chargeCalls, 0);
    assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  });
}

test("expired transfer account keeps the lock when Flutterwave still reports pending", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: { transfer: expiredTransfer() } });
  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: {
      id: Number(id), tx_ref: txRef, status: "pending",
      amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
    },
  });

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(resume.body.transferExpired, true);
  assert.equal(resume.body.outcome, "pending");
  assert.equal(resume.body.providerStatus, "pending");
  assert.equal(resume.body.transfer, undefined, "expired bank details are hidden");
  assert.match(resume.body.message, /still reports this payment as pending/i);
  assert.equal(h.world.verifyReferenceCalls, 1);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.outcomes[0].outcome, "pending");
  assert.equal(reconciliation.body.outcomes[0].transferExpired, true);
  assert.equal(reconciliation.body.lockReleased, false);
  assert.equal(reconciliation.body.lockRetained, true);
  assert.match(reconciliation.body.message, /still reports the payment as pending/i);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("expired transfer account keeps the lock when Flutterwave status is inconclusive", async (t) => {
  const scenarios = [
    ["provider_http_error", () => okJson({ status: "error", message: "Provider unavailable" }, 500)],
    ["provider_reference_not_found", () => okJson({ status: "error", message: "No transaction was found for this id" }, 400)],
    ["provider_unreachable", () => { throw new Error("network down"); }],
  ];
  for (const [reasonCode, verifyByReference] of scenarios) {
    const h = await createHarness();
    try {
      h.seed({ checkout: { transfer: expiredTransfer() } });
      h.world.provider.verifyByReference = verifyByReference;

      const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
      assert.equal(resume.status, 200, reasonCode);
      assert.equal(resume.body.pending, true, reasonCode);
      assert.equal(resume.body.needsReconciliation, true, reasonCode);
      assert.equal(resume.body.transferExpired, true, reasonCode);
      assert.equal(resume.body.outcome, "unknown", reasonCode);
      assert.equal(resume.body.reasonCode, reasonCode, reasonCode);
      assert.equal(resume.body.transfer, undefined, `${reasonCode}: expired bank details are hidden`);
      assert.match(resume.body.message, /did not conclusively confirm that the old transfer cannot settle/i);
      assert.equal(h.world.verifyReferenceCalls, 1, reasonCode);
      assert.equal(h.world.chargeCalls, 0, reasonCode);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending", reasonCode);
      assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending", reasonCode);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", reasonCode);

      const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
      assert.equal(reconciliation.status, 200, reasonCode);
      assert.equal(reconciliation.body.outcomes[0].outcome, "unknown", reasonCode);
      assert.equal(reconciliation.body.outcomes[0].reasonCode, reasonCode, reasonCode);
      assert.equal(reconciliation.body.outcomes[0].transferExpired, true, reasonCode);
      assert.equal(reconciliation.body.lockReleased, false, reasonCode);
      assert.equal(reconciliation.body.lockRetained, true, reasonCode);
      assert.match(reconciliation.body.message, /temporary transfer account expired/i);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending", reasonCode);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", reasonCode);
    } finally {
      await h.close();
    }
  }
});

test("expired transfer account with a provider-confirmed successful payment keeps the lock until server verification", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: { transfer: expiredTransfer() } });
  const successfulId = "123456789";
  h.world.provider.verifyByReference = (referenceValue) => okJson({
    status: "success",
    data: {
      id: Number(successfulId), tx_ref: referenceValue, status: "successful",
      amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
    },
  });

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(resume.body.transferExpired, true);
  assert.equal(resume.body.outcome, "successful");
  assert.equal(resume.body.transactionId, successfulId);
  assert.equal(resume.body.transfer, undefined, "expired bank details are hidden");
  assert.match(resume.body.message, /do not transfer money again/i);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.world.chargeCalls, 0);

  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: {
      id: Number(id), tx_ref: txRef, status: "successful", amount: 73500,
      charged_amount: 75000, currency: "NGN", customer: { email },
    },
  });
  const verification = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId: successfulId },
  });
  assert.equal(verification.status, 200);
  assert.equal(verification.body.verified, true);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "paid");
  assert.equal(h.world.chargeCalls, 0);
});

test("reconciliation retires an expired temporary transfer checkout only after provider terminal confirmation", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: { transfer: expiredTransfer() } });
  h.world.provider.verifyByReference = (referenceValue) => okJson({
    status: "success",
    data: {
      id: 12345, tx_ref: referenceValue, status: "failed",
      amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
    },
  });
  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: {
      id: Number(id), tx_ref: txRef, status: "failed",
      amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
    },
  });

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.outcomes[0].outcome, "terminal_failed");
  assert.equal(reconciliation.body.outcomes[0].transferExpired, true);
  assert.ok(reconciliation.body.outcomes[0].transferExpiredAt);
  assert.equal(reconciliation.body.lockReleased, true);
  assert.equal(reconciliation.body.lockRetained, false);
  assert.match(reconciliation.body.message, /temporary transfer account expired/i);
  assert.equal(h.world.verifyReferenceCalls, 1);
  assert.equal(h.world.chargeCalls, 0);
  const checkout = h.get(`advertisingPackageCheckouts/${txRef}`);
  assert.equal(checkout.paymentStatus, "failed");
  assert.equal(checkout.retirementReason, "temporary_transfer_account_expired");
  assert.ok(checkout.retiredAt);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment");
  assert.equal(h.get(`advertisements/${campaignId}`).pendingBankTransferTxRef, null);

  const freshQuote = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
  assert.equal(freshQuote.status, 200);
  assert.equal(h.world.chargeCalls, 0);
});

test("obsolete client-side Flutterwave checkout initialization is disabled", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });

  const initialize = await h.request("/initialize", {
    body: { campaignId, packageId: "small", txRef },
  });
  assert.equal(initialize.status, 410);
  assert.equal(initialize.body.success, false);
  assert.match(initialize.body.message, /no longer available/i);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`), undefined);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("an expired transfer quote cannot be reused", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({
    checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null },
    quote: { expiresAt: new Date(Date.now() - 60_000) },
  });

  const init = await h.request("/bank-transfer/initialize", {
    body: { campaignId, packageId: "small", quoteId, txRef },
  });
  assert.equal(init.status, 409);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageTransferQuotes/${quoteId}`).status, "quoted");
});

test("expired transfer with empty paginated provider searches retires after 72 hours and keeps the old reference traceable", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const expiry = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  h.seed({ checkout: { transfer: expiredTransfer(expiry), createdAt: new Date(expiry.getTime() - 60 * 60 * 1000) } });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);
  h.world.provider.listTransactions = (url) => {
    const page = Number(url.searchParams.get("page"));
    assert.equal(url.searchParams.get("tx_ref"), txRef);
    if (page === 1) return okJson({
      status: "success", data: [{ id: 1, tx_ref: "OTHER_REFERENCE_1", status: "pending" }],
      meta: { page_info: { total: 2, current_page: 1, total_pages: 2 } },
    });
    return okJson({
      status: "success", data: [{ id: 2, tx_ref: "OTHER_REFERENCE_2", status: "pending" }],
      meta: { page_info: { total: 2, current_page: 2, total_pages: 2 } },
    });
  };

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, false);
  assert.equal(resume.body.lockReleased, true);
  assert.equal(resume.body.retired, true);
  assert.equal(resume.body.retirementRule, "expired_transfer_no_transaction_after_grace");
  assert.equal(resume.body.transfer, undefined, "expired bank details are never returned");
  assert.deepEqual(h.world.listTransactionPages, ["1", "2"]);
  assert.equal(h.world.verifyReferenceCalls, 1);
  assert.equal(h.world.chargeCalls, 0);
  const checkout = h.get(`advertisingPackageCheckouts/${txRef}`);
  assert.equal(checkout.paymentStatus, "failed");
  assert.equal(checkout.retirementRule, "expired_transfer_no_transaction_after_grace");
  assert.equal(checkout.reconciliationStatus, "provider_confirmed_expired_no_transaction");
  assert.equal(checkout.lateSettlementWatch, true);
  assert.ok(checkout.retiredAt);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const freshQuote = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
  assert.equal(freshQuote.status, 200, "a quote may be prepared without creating a charge");
  const freshInit = await h.request("/bank-transfer/initialize", {
    body: {
      campaignId, packageId: "small", quoteId: freshQuote.body.quoteId,
      txRef: "INCLURA_BANK_TRANSFER_AFTER_RETIREMENT_1",
    },
  });
  assert.equal(freshInit.status, 200, "the retired lock no longer blocks a fresh checkout");
  assert.equal(h.world.chargeCalls, 1);
});

test("expired transfer account with no provider transaction is not retired before the short post-expiry safety window", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const expiry = new Date(Date.now() - 2 * 60 * 1000);
  h.seed({ checkout: { transfer: expiredTransfer(expiry) } });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(resume.body.outcome, "unknown");
  assert.equal(resume.body.reasonCode, "provider_reference_not_found");
  assert.equal(resume.body.transferExpired, true);
  assert.equal(resume.body.transfer, undefined);
  assert.ok(resume.body.retirementEligibleAt, "the post-expiry safety time is reported");
  assert.equal(resume.body.retirementRule, "expired_transfer_no_transaction_after_grace");
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, false);
  assert.equal(reconciliation.body.lockRetained, true);
  assert.equal(reconciliation.body.outcomes[0].outcome, "unknown");
  assert.equal(reconciliation.body.outcomes[0].reasonCode, "provider_reference_not_found");
  assert.equal(reconciliation.body.outcomes[0].retirementEligibleAt, resume.body.retirementEligibleAt);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
});

test("Flutterwave empty transaction search metadata with current_page 0 releases an expired transfer", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const expiry = new Date(Date.now() - 30 * 60 * 1000);
  h.seed({ checkout: { transfer: expiredTransfer(expiry) } });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);
  h.world.provider.listTransactions = (url) => {
    assert.equal(url.searchParams.get("tx_ref"), txRef);
    return okJson({
      status: "success", data: [],
      meta: { page_info: { total: 0, current_page: 0, total_pages: 0 } },
    });
  };

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, true);
  assert.equal(reconciliation.body.lockRetained, false);
  const outcome = reconciliation.body.outcomes[0];
  assert.equal(outcome.outcome, "terminal_failed");
  assert.equal(outcome.providerTransactionListConfirmedEmpty, true);
  assert.equal(outcome.retirementRule, "expired_transfer_no_transaction_after_grace");
  assert.match(reconciliation.body.message, /found no transaction/i);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  const checkout = h.get(`advertisingPackageCheckouts/${txRef}`);
  assert.equal(checkout.paymentStatus, "failed");
  assert.equal(checkout.lateSettlementWatch, true);
  assert.ok(checkout.retiredAt);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("Flutterwave 400 no-records transaction search is a complete empty result", async (t) => {
  const bodies = [
    {},
    { status: "error", message: "No transaction found in this range", data: [] },
  ];
  for (const body of bodies) {
    const h = await createHarness();
    try {
      const expiry = new Date(Date.now() - 30 * 60 * 1000);
      h.seed({ checkout: { transfer: expiredTransfer(expiry) } });
      h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);
      h.world.provider.listTransactions = () => okJson(body, 400);

      const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
      assert.equal(resume.status, 200);
      assert.equal(resume.body.lockReleased, true);
      assert.equal(resume.body.retired, true);
      assert.equal(resume.body.retirementRule, "expired_transfer_no_transaction_after_grace");
      assert.equal(h.world.chargeCalls, 0);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
      assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "failed");
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
    } finally {
      await h.close();
    }
  }
});

test("lookup verifies every matching transaction by ID and keeps the lock when ID verification is inconclusive or mismatched", async (t) => {
  const cases = [
    ["provider_transaction_mismatch", () => okJson({
      status: "success",
      data: {
        id: 555, tx_ref: txRef, status: "successful",
        amount: 73500, charged_amount: 76000, currency: "NGN", customer: { email },
      },
    })],
    ["provider_id_verification_http_error", () => okJson({ status: "error", message: "Provider unavailable" }, 500)],
    ["provider_id_lookup_unconfirmed", () => okJson({ status: "error", message: "Unconfirmed" })],
  ];
  for (const [reasonCode, verifyTransaction] of cases) {
    const h = await createHarness();
    try {
      h.seed({ checkout: { transfer: expiredTransfer(new Date(Date.now() - 4 * 24 * 60 * 60 * 1000)) } });
      h.world.provider.verifyByReference = (referenceValue) => okJson({
        status: "success",
        data: {
          id: 555, tx_ref: referenceValue, status: "successful",
          amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email },
        },
      });
      h.world.provider.verifyTransaction = verifyTransaction;

      const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
      assert.equal(resume.status, 200, reasonCode);
      assert.equal(resume.body.pending, true, reasonCode);
      assert.equal(resume.body.needsReconciliation, true, reasonCode);
      assert.equal(resume.body.outcome, "unknown", reasonCode);
      assert.equal(resume.body.reasonCode, reasonCode, reasonCode);
      assert.equal(resume.body.transfer, undefined, reasonCode);
      assert.match(resume.body.message, /did not conclusively confirm/i, reasonCode);
      assert.equal(h.world.verifyTransactionCalls, 1, reasonCode);
      assert.deepEqual(h.world.verifyTransactionIds, ["555"], reasonCode);
      assert.equal(h.world.chargeCalls, 0, reasonCode);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending", reasonCode);
      assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending", reasonCode);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", reasonCode);
    } finally {
      await h.close();
    }
  }
});

test("paginated reference search finds a successful transaction that verify_by_reference missed and keeps the lock until ID verification", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: { transfer: expiredTransfer(new Date(Date.now() - 4 * 24 * 60 * 60 * 1000)) } });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);
  h.world.provider.listTransactions = (url) => {
    const page = Number(url.searchParams.get("page"));
    if (page === 1) {
      return okJson({
        status: "success", data: [{ id: 1, tx_ref: "OTHER_REFERENCE_1", status: "pending" }],
        meta: { page_info: { total: 2, current_page: 1, total_pages: 2 } },
      });
    }
    return okJson({
      status: "success", data: [{ id: Number(transactionId), tx_ref: txRef, status: "successful" }],
      meta: { page_info: { total: 2, current_page: 2, total_pages: 2 } },
    });
  };

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(resume.body.outcome, "successful");
  assert.equal(resume.body.transactionId, transactionId);
  assert.equal(resume.body.transfer, undefined, "expired bank details are hidden");
  assert.equal(h.world.verifyReferenceCalls, 1);
  assert.deepEqual(h.world.listTransactionPages, ["1", "2"]);
  assert.equal(h.world.verifyTransactionCalls, 1);
  assert.deepEqual(h.world.verifyTransactionIds, [transactionId]);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const verification = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef, transactionId },
  });
  assert.equal(verification.status, 200);
  assert.equal(verification.body.verified, true);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "paid");
  const receipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.body.receipt.totalAmountNgn, 75000);
});

test("incomplete or failed transaction searches never retire an expired account", async (t) => {
  const scenarios = [
    ["provider_search_http_error", () => okJson({ status: "error", message: "Search unavailable" }, 500)],
    ["provider_search_unconfirmed", () => okJson({ status: "error", message: "Search unconfirmed" })],
    ["provider_search_metadata_missing", () => okJson({ status: "success", data: [] })],
    ["provider_search_incomplete", (url) => {
      const page = Number(url.searchParams.get("page"));
      if (page === 1) {
        return okJson({
          status: "success", data: [{ id: 1, tx_ref: "OTHER_REFERENCE_1" }],
          meta: { page_info: { total: 3, current_page: 1, total_pages: 3 } },
        });
      }
      return okJson({
        status: "success", data: [],
        meta: { page_info: { total: 3, current_page: 2, total_pages: 3 } },
      });
    }],
  ];
  for (const [reasonCode, listTransactions] of scenarios) {
    const h = await createHarness();
    try {
      h.seed({ checkout: { transfer: expiredTransfer(new Date(Date.now() - 4 * 24 * 60 * 60 * 1000)) } });
      h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);
      h.world.provider.listTransactions = listTransactions;

      const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
      assert.equal(resume.status, 200, reasonCode);
      assert.equal(resume.body.pending, true, reasonCode);
      assert.equal(resume.body.needsReconciliation, true, reasonCode);
      assert.equal(resume.body.outcome, "unknown", reasonCode);
      assert.equal(resume.body.reasonCode, reasonCode, reasonCode);
      assert.equal(resume.body.transfer, undefined, reasonCode);
      assert.equal(h.world.chargeCalls, 0, reasonCode);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending", reasonCode);
      assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending", reasonCode);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", reasonCode);

      const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
      assert.equal(reconciliation.status, 200, reasonCode);
      assert.equal(reconciliation.body.lockReleased, false, reasonCode);
      assert.equal(reconciliation.body.lockRetained, true, reasonCode);
      assert.equal(reconciliation.body.outcomes[0].outcome, "unknown", reasonCode);
      assert.equal(reconciliation.body.outcomes[0].reasonCode, reasonCode, reasonCode);
    } finally {
      await h.close();
    }
  }
});

test("old uninitialized bank-transfer checkout retires after 24 hours when provider search is empty", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({
    checkout: {
      paymentStatus: "initialization_failed",
      transfer: undefined,
      createdAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    },
  });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, true);
  assert.equal(reconciliation.body.lockRetained, false);
  const outcome = reconciliation.body.outcomes[0];
  assert.equal(outcome.outcome, "terminal_failed");
  assert.equal(outcome.retirementRule, "uninitialized_bank_transfer_no_transaction_after_grace");
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  const checkout = h.get(`advertisingPackageCheckouts/${txRef}`);
  assert.equal(checkout.paymentStatus, "failed");
  assert.equal(checkout.reconciliationStatus, "uninitialized_checkout_no_provider_transaction");
  assert.equal(checkout.lateSettlementWatch, true);
  assert.ok(checkout.retiredAt);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("recent uninitialized bank-transfer checkout stays locked even when provider checks find no transaction", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({
    checkout: {
      paymentStatus: "initialization_failed",
      transfer: undefined,
      createdAt: new Date(Date.now() - 60 * 1000),
    },
  });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const reconciliation = await h.request("/reconcile-checkouts", { body: { campaignId } });
  assert.equal(reconciliation.status, 200);
  assert.equal(reconciliation.body.lockReleased, false);
  assert.equal(reconciliation.body.lockRetained, true);
  assert.equal(reconciliation.body.outcomes[0].outcome, "unknown");
  assert.equal(reconciliation.body.outcomes[0].reasonCode, "provider_reference_not_found");
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "initialization_failed");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("bank-transfer initialization requests a one-hour expiry, normalizes Flutterwave WAT timestamps and falls back to one hour", async (t) => {
  const cases = [
    ["2026-12-16 19:00:16", "provider", "2026-12-16T18:00:16.000Z"],
    [null, "default_1h", null],
  ];
  for (const [accountExpiration, expectedSource, expectedIso] of cases) {
    const h = await createHarness();
    try {
      h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
      h.world.provider.charge = () => okJson({
        status: "success",
        meta: {
          authorization: {
            transfer_account: "0123456789",
            transfer_bank: "Flutterwave Test Bank",
            transfer_amount: 75000,
            transfer_reference: "TRANSFER-REFERENCE-1",
            transfer_note: "Test transfer note",
            ...(accountExpiration ? { account_expiration: accountExpiration } : {}),
          },
        },
      });
      const quote = await h.request("/transfer-quote", { body: { campaignId, packageId: "small" } });
      assert.equal(quote.status, 200);
      const before = Date.now();
      const initialized = await h.request("/bank-transfer/initialize", {
        body: { campaignId, packageId: "small", quoteId: quote.body.quoteId, txRef },
      });
      assert.equal(initialized.status, 200);
      assert.equal(h.world.chargeBodies[0].bank_transfer_options.expires, 3600);
      assert.equal(initialized.body.transfer.expiresAtSource, expectedSource);
      if (expectedIso) {
        assert.equal(initialized.body.transfer.expiresAt, expectedIso);
      } else {
        const expiry = new Date(initialized.body.transfer.expiresAt).getTime();
        assert.ok(expiry >= before + 60 * 60 * 1000 - 1000);
        assert.ok(expiry <= Date.now() + 60 * 60 * 1000 + 1000);
      }
    } finally {
      await h.close();
    }
  }
});

test("delayed webhook after an expired transfer is retired still settles once and issues a verified receipt", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: { transfer: expiredTransfer(new Date(Date.now() - 4 * 24 * 60 * 60 * 1000)) } });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const resume = await h.request(`/bank-transfer/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, false);
  assert.equal(resume.body.lockReleased, true);
  assert.equal(resume.body.retired, true);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const first = await h.deliverWebhook(webhookPayload());
  assert.equal(first.status, 200);
  assert.equal(first.body.verified, true);
  const campaign = h.get(`advertisements/${campaignId}`);
  assert.equal(campaign.paymentStatus, "paid");
  assert.equal(campaign.status, "approved");
  const paidAt = campaign.paidAt;
  const payment = h.get(`advertisingPackagePayments/${transactionId}`);
  assert.equal(payment.paymentStatus, "paid");
  assert.equal(payment.verifiedByServer, true);
  assert.ok(payment.paidAt);
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "paid");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "paid");
  assert.equal(h.world.chargeCalls, 0, "delayed reconciliation never creates another charge");

  const duplicate = await h.deliverWebhook(webhookPayload());
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(h.get(`advertisements/${campaignId}`).paidAt.getTime(), paidAt.getTime());
  const paymentKeys = [...h.world.records.keys()].filter((key) => key.startsWith("advertisingPackagePayments/"));
  assert.equal(paymentKeys.length, 1);
  const receipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.body.receipt.status, "PAID — VERIFIED");
  assert.equal(receipt.body.receipt.totalAmountNgn, 75000);
});

function seedCardCheckout(h, ref, overrides = {}) {
  const now = Date.now();
  const { createdAt = new Date(now - 3 * 24 * 60 * 60 * 1000), lock = {}, ...rest } = overrides;
  h.put(`advertisingPackageCheckouts/${ref}`, {
    txRef: ref, campaignId, packageId: "small", userId: uid, customerEmail: email,
    amount: 49, currency: "USD", gatewayAmount: 49, gatewayCurrency: "USD", packagePriceUsd: 49,
    paymentMethod: "card", paymentStatus: "pending", gateway: "flutterwave", checkoutProvider: "flutterwave_standard",
    hostedCheckoutUrl: `https://checkout.flutterwave.com/v3/hosted/pay/${ref}`,
    hostedCheckoutCreatedAt: new Date(createdAt.getTime() + 60 * 1000), createdAt,
    ...rest,
  });
  h.put(`advertisingPackageCheckoutLocks/${campaignId}`, {
    txRef: ref, campaignId, packageId: "small", userId: uid, paymentStatus: "pending",
    paymentMethod: "card", createdAt, updatedAt: createdAt, ...lock,
  });
}

const cardSuccess = (id, reference) => okJson({
  status: "success",
  data: { id: Number(id), tx_ref: reference, status: "successful", amount: 49, currency: "USD", customer: { email } },
});

test("abandoned card session with empty provider checks retires, then a fresh card checkout starts once", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const oldRef = "INCLURA_CARD_OLD_12345";
  seedCardCheckout(h, oldRef);
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const resume = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, false);
  assert.equal(resume.body.lockReleased, true);
  assert.equal(resume.body.retired, true);
  assert.equal(resume.body.retirementRule, "card_session_abandoned_no_transaction");
  assert.equal(h.world.verifyReferenceCalls, 1);
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.world.cardInitializeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  const oldCheckout = h.get(`advertisingPackageCheckouts/${oldRef}`);
  assert.equal(oldCheckout.paymentStatus, "failed");
  assert.equal(oldCheckout.lateSettlementWatch, true);
  assert.ok(oldCheckout.retiredAt);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const freshRef = "INCLURA_CARD_FRESH_12345";
  const initialized = await h.request("/card/initialize", {
    body: { campaignId, packageId: "small", txRef: freshRef },
  });
  assert.equal(initialized.status, 200);
  assert.match(initialized.body.checkoutUrl, /checkout\.flutterwave\.com/);
  assert.equal(h.world.cardInitializeCalls, 1);
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.world.cardInitializeBodies[0].currency, "USD");
  assert.equal(h.world.cardInitializeBodies[0].amount, 49);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, freshRef);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentMethod, "card");
  assert.equal(h.get(`advertisingPackageCheckouts/${freshRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckouts/${oldRef}`).paymentStatus, "failed");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const duplicate = await h.request("/card/initialize", {
    body: { campaignId, packageId: "small", txRef: "INCLURA_CARD_SECOND_12345" },
  });
  assert.equal(duplicate.status, 409);
  assert.equal(h.world.cardInitializeCalls, 1, "an active fresh lock prevents a second provider checkout");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, freshRef);
});

test("an active card session resumes its hosted link without provider lookup or a new checkout", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const activeRef = "INCLURA_CARD_ACTIVE_12345";
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
  seedCardCheckout(h, activeRef, { createdAt: fiveMinutesAgo, hostedCheckoutCreatedAt: fiveMinutesAgo });

  const resume = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.paymentMethod, "card");
  assert.equal(resume.body.checkoutUrl, `https://checkout.flutterwave.com/v3/hosted/pay/${activeRef}`);
  assert.equal(h.world.verifyReferenceCalls, 0);
  assert.equal(h.world.cardInitializeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, activeRef);
});

test("a cancelled Flutterwave return releases an otherwise active card session after an empty provider check", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const activeRef = "INCLURA_CARD_CANCELLED_12345";
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
  seedCardCheckout(h, activeRef, { createdAt: fiveMinutesAgo, hostedCheckoutCreatedAt: fiveMinutesAgo });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const closed = await h.request(`/card/resume/${campaignId}?closed=1`, { method: "GET" });
  assert.equal(closed.status, 200);
  assert.equal(closed.body.pending, false);
  assert.equal(closed.body.lockReleased, true);
  assert.equal(closed.body.retirementRule, "card_session_abandoned_no_transaction");
  assert.equal(h.world.verifyReferenceCalls, 1);
  assert.equal(h.world.listTransactionCalls, 1);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisingPackageCheckouts/${activeRef}`).paymentStatus, "failed");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("an old card session stays locked when Flutterwave reports it pending", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const oldRef = "INCLURA_CARD_PENDING_12345";
  seedCardCheckout(h, oldRef);
  h.world.provider.verifyByReference = (reference) => okJson({
    status: "success",
    data: { id: 444, tx_ref: reference, status: "pending", amount: 49, currency: "USD", customer: { email } },
  });
  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: { id: Number(id), tx_ref: oldRef, status: "pending", amount: 49, currency: "USD", customer: { email } },
  });

  const resume = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(resume.body.outcome, "pending");
  assert.equal(resume.body.checkoutUrl, undefined);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, oldRef);
  assert.equal(h.get(`advertisingPackageCheckouts/${oldRef}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("an old card session with a provider-confirmed payment activates once, issues one USD receipt and replays safely", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const oldRef = "INCLURA_CARD_PAID_12345";
  const cardTransactionId = "555555555";
  seedCardCheckout(h, oldRef);
  h.world.provider.verifyByReference = (reference) => cardSuccess(cardTransactionId, reference);
  h.world.provider.verifyTransaction = (id) => cardSuccess(id, oldRef);

  const resume = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(resume.body.outcome, "successful");
  assert.equal(resume.body.transactionId, cardTransactionId);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, oldRef);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", "lookup alone never activates");
  assert.equal(h.world.cardInitializeCalls, 0);

  const verification = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef: oldRef, transactionId: cardTransactionId },
  });
  assert.equal(verification.status, 200);
  assert.equal(verification.body.verified, true);
  const campaign = h.get(`advertisements/${campaignId}`);
  assert.equal(campaign.paymentStatus, "paid");
  assert.equal(campaign.status, "approved");
  assert.equal(campaign.paymentReference, oldRef);
  assert.equal(campaign.paymentMethod, "card");
  const paidAt = campaign.paidAt;
  assert.equal(h.get(`advertisingPackagePayments/${cardTransactionId}`).paymentStatus, "paid");
  assert.equal(h.get(`advertisingPackageCheckouts/${oldRef}`).paymentStatus, "paid");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "paid");

  const receipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.body.receipt.status, "PAID — VERIFIED");
  assert.equal(receipt.body.receipt.amount, 49);
  assert.equal(receipt.body.receipt.currency, "USD");
  assert.equal(receipt.body.receipt.paymentReference, oldRef);

  const replay = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef: oldRef, transactionId: cardTransactionId },
  });
  assert.equal(replay.status, 200);
  assert.equal(h.get(`advertisements/${campaignId}`).paidAt.getTime(), paidAt.getTime());
  const paymentKeys = [...h.world.records.keys()].filter((key) => key.startsWith("advertisingPackagePayments/"));
  assert.equal(paymentKeys.length, 1);
  const receipts = [...h.world.records.keys()].filter((key) => key.startsWith("advertisingPackageReceipts/"));
  assert.equal(receipts.length, 0, "receipts are projected from the single verified payment, not duplicated");
});

test("failed card initialization without a hosted link retires immediately when both provider checks are empty", async (t) => {
  for (const [label, createdAt] of [
    ["old", new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)],
    ["recent", new Date(Date.now() - 60 * 1000)],
  ]) {
    const h = await createHarness();
    try {
      h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
      const ref = `INCLURA_CARD_INIT_${label.toUpperCase()}_12345`;
      seedCardCheckout(h, ref, {
        paymentStatus: "initialization_failed", hostedCheckoutUrl: undefined, hostedCheckoutCreatedAt: undefined,
        initializationFailedAt: createdAt, createdAt,
      });
      h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

      const resume = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
      assert.equal(resume.status, 200, label);
      assert.equal(resume.body.pending, false, label);
      assert.equal(resume.body.lockReleased, true, label);
      assert.equal(resume.body.retirementRule, "card_initialization_failed_no_transaction", label);
      const checkout = h.get(`advertisingPackageCheckouts/${ref}`);
      assert.equal(checkout.paymentStatus, "failed", label);
      assert.equal(checkout.lateSettlementWatch, true, label);
      assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined, label);
      assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending", label);
      assert.equal(h.world.cardInitializeCalls, 0, label);
    } finally {
      await h.close();
    }
  }
});

test("failed card initialization releases the lock after an empty provider check and allows a fresh retry", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  let cardInitAttempts = 0;
  h.world.provider.cardInitialize = (body) => {
    cardInitAttempts += 1;
    return cardInitAttempts === 1
      ? okJson({ status: "error", message: "Provider unavailable" }, 500)
      : okJson({ status: "success", data: { link: `https://checkout.flutterwave.com/v3/hosted/pay/${body.tx_ref}` } });
  };
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);
  const ref = "INCLURA_CARD_INIT_FAIL_12345";

  const initialized = await h.request("/card/initialize", {
    body: { campaignId, packageId: "small", txRef: ref },
  });
  assert.equal(initialized.status, 502);
  assert.equal(h.world.cardInitializeCalls, 1);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, ref);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckouts/${ref}`).paymentStatus, "initialization_failed");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const retryBeforeRelease = await h.request("/card/initialize", {
    body: { campaignId, packageId: "small", txRef: "INCLURA_CARD_INIT_RETRY_12345" },
  });
  assert.equal(retryBeforeRelease.status, 409);
  assert.equal(h.world.cardInitializeCalls, 1);

  const resume = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, false);
  assert.equal(resume.body.lockReleased, true);
  assert.equal(resume.body.retirementRule, "card_initialization_failed_no_transaction");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);

  const retry = await h.request("/card/initialize", {
    body: { campaignId, packageId: "small", txRef: "INCLURA_CARD_INIT_RETRY_12345" },
  });
  assert.equal(retry.status, 200);
  assert.match(retry.body.checkoutUrl, /checkout\.flutterwave\.com/);
  assert.equal(h.world.cardInitializeCalls, 2);
  assert.equal(h.get(`advertisements/${campaignId}`).status, "awaiting_payment");
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("an expired legacy bank-transfer lock releases through card resume and a fresh card checkout initializes", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  const expiry = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  h.seed({ checkout: { transfer: expiredTransfer(expiry), createdAt: new Date(expiry.getTime() - 60 * 60 * 1000) } });
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);

  const released = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
  assert.equal(released.status, 200);
  assert.equal(released.body.pending, false);
  assert.equal(released.body.lockReleased, true);
  assert.equal(released.body.retired, true);
  assert.equal(released.body.retirementRule, "expired_transfer_no_transaction_after_grace");
  assert.equal(h.world.chargeCalls, 0);
  assert.equal(h.world.cardInitializeCalls, 0);
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`), undefined);
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "failed");
  assert.equal(h.get(`advertisingPackageCheckouts/${txRef}`).lateSettlementWatch, true);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");

  const freshRef = "INCLURA_CARD_AFTER_LEGACY_12345";
  const initialized = await h.request("/card/initialize", {
    body: { campaignId, packageId: "small", txRef: freshRef },
  });
  assert.equal(initialized.status, 200);
  assert.equal(h.world.cardInitializeCalls, 1);
  assert.equal(h.world.cardInitializeBodies[0].tx_ref, freshRef);
  assert.equal(h.world.cardInitializeBodies[0].currency, "USD");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, freshRef);
  assert.equal(h.get(`advertisements/${campaignId}`).paymentStatus, "pending");
});

test("an old card session never retires when the provider search is incomplete", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const oldRef = "INCLURA_CARD_INCOMPLETE_12345";
  seedCardCheckout(h, oldRef);
  h.world.provider.verifyByReference = () => okJson({ status: "error", message: "No transaction was found for this id" }, 400);
  h.world.provider.listTransactions = () => okJson({ status: "success", data: [] });

  const resume = await h.request(`/card/resume/${campaignId}`, { method: "GET" });
  assert.equal(resume.status, 200);
  assert.equal(resume.body.pending, true);
  assert.equal(resume.body.needsReconciliation, true);
  assert.equal(resume.body.outcome, "unknown");
  assert.equal(resume.body.reasonCode, "provider_search_metadata_missing");
  assert.equal(h.get(`advertisingPackageCheckoutLocks/${campaignId}`).txRef, oldRef);
  assert.equal(h.get(`advertisingPackageCheckouts/${oldRef}`).paymentStatus, "pending");
});

test("a late old-reference payment after a replacement card payment is recorded for review without reactivation or a second receipt", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const oldRef = "INCLURA_BANK_TRANSFER_OLD_12345";
  const newRef = "INCLURA_CARD_REPLACEMENT_12345";
  const newTransactionId = "666666666";
  const oldTransactionId = "777777777";
  h.put(`advertisingPackageCheckouts/${oldRef}`, {
    txRef: oldRef, campaignId, packageId: "small", userId: uid, customerEmail: email,
    amount: 49, currency: "USD", gatewayAmount: 73500, gatewayCurrency: "NGN",
    packagePriceUsd: 49, fxRate: 1500, providerFeeNgn: 1500, totalAmountNgn: 75000,
    paymentMethod: "bank_transfer", paymentStatus: "failed", gateway: "flutterwave",
    retirementRule: "expired_transfer_no_transaction_after_grace", lateSettlementWatch: true,
    retiredAt: new Date(Date.now() - 60_000), createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
  });
  seedCardCheckout(h, newRef, { createdAt: new Date(Date.now() - 5 * 60 * 1000), hostedCheckoutCreatedAt: new Date(Date.now() - 5 * 60 * 1000) });
  h.world.provider.verifyByReference = (reference) => cardSuccess(newTransactionId, reference);
  h.world.provider.verifyTransaction = (id) => String(id) === newTransactionId
    ? cardSuccess(newTransactionId, newRef)
    : okJson({
      status: "success",
      data: { id: Number(id), tx_ref: oldRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
    });

  const verification = await h.request("/verify", {
    body: { campaignId, packageId: "small", txRef: newRef, transactionId: newTransactionId },
  });
  assert.equal(verification.status, 200);
  const campaign = h.get(`advertisements/${campaignId}`);
  assert.equal(campaign.paymentStatus, "paid");
  assert.equal(campaign.paymentReference, newRef);
  const paidAt = campaign.paidAt;

  const lateWebhook = await h.deliverWebhook(webhookPayload({
    id: Number(oldTransactionId), tx_ref: oldRef, amount: 73500, charged_amount: 75000, currency: "NGN",
  }));
  assert.equal(lateWebhook.status, 200);
  assert.equal(lateWebhook.body.latePayment, true);
  assert.equal(lateWebhook.body.requiresReview, true);
  assert.equal(lateWebhook.body.projectionSynced, false);
  const after = h.get(`advertisements/${campaignId}`);
  assert.equal(after.paymentStatus, "paid");
  assert.equal(after.paymentReference, newRef);
  assert.equal(after.paymentId, newTransactionId);
  assert.equal(after.status, "approved");
  assert.equal(after.paidAt.getTime(), paidAt.getTime());
  assert.equal(h.get(`advertisingPackagePayments/${oldTransactionId}`), undefined, "no second paid payment record or receipt source");
  const latePayment = h.get(`advertisingPackageLatePayments/${oldTransactionId}`);
  assert.equal(latePayment.paymentStatus, "paid_requires_review");
  assert.equal(latePayment.verifiedByServer, true);
  assert.equal(latePayment.reason, "late_payment_after_campaign_paid");
  assert.equal(latePayment.campaignPaymentReference, newRef);
  const oldCheckout = h.get(`advertisingPackageCheckouts/${oldRef}`);
  assert.equal(oldCheckout.lateSettlementTransactionId, oldTransactionId);
  assert.equal(oldCheckout.lateSettlementRequiresReview, true);
  const paymentKeys = [...h.world.records.keys()].filter((key) => key.startsWith("advertisingPackagePayments/"));
  assert.equal(paymentKeys.length, 1);
  const receipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.body.receipt.paymentReference, newRef);
  assert.equal(receipt.body.receipt.transactionId, newTransactionId);
});

test("a late old-reference payment while a replacement card lock is pending is recorded without changing the lock or campaign", async (t) => {
  const h = await createHarness();
  t.after(() => h.close());
  h.seed({ checkout: false, lock: false, campaign: { pendingBankTransferTxRef: null } });
  const oldRef = "INCLURA_BANK_TRANSFER_PENDING_OLD_12345";
  const newRef = "INCLURA_CARD_NEW_LOCK_12345";
  const oldTransactionId = "888888888";
  h.put(`advertisingPackageCheckouts/${oldRef}`, {
    txRef: oldRef, campaignId, packageId: "small", userId: uid, customerEmail: email,
    amount: 49, currency: "USD", gatewayAmount: 73500, gatewayCurrency: "NGN",
    packagePriceUsd: 49, fxRate: 1500, providerFeeNgn: 1500, totalAmountNgn: 75000,
    paymentMethod: "bank_transfer", paymentStatus: "failed", gateway: "flutterwave",
    retirementRule: "expired_transfer_no_transaction_after_grace", lateSettlementWatch: true,
    retiredAt: new Date(Date.now() - 60_000), createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
  });
  seedCardCheckout(h, newRef, { createdAt: new Date(Date.now() - 5 * 60 * 1000), hostedCheckoutCreatedAt: new Date(Date.now() - 5 * 60 * 1000) });
  h.world.provider.verifyTransaction = (id) => okJson({
    status: "success",
    data: { id: Number(id), tx_ref: oldRef, status: "successful", amount: 73500, charged_amount: 75000, currency: "NGN", customer: { email } },
  });

  const lateWebhook = await h.deliverWebhook(webhookPayload({
    id: Number(oldTransactionId), tx_ref: oldRef, amount: 73500, charged_amount: 75000, currency: "NGN",
  }));
  assert.equal(lateWebhook.status, 200);
  assert.equal(lateWebhook.body.latePayment, true);
  assert.equal(lateWebhook.body.requiresReview, true);
  const campaign = h.get(`advertisements/${campaignId}`);
  assert.equal(campaign.paymentStatus, "pending");
  assert.equal(campaign.status, "awaiting_payment");
  const lock = h.get(`advertisingPackageCheckoutLocks/${campaignId}`);
  assert.equal(lock.txRef, newRef);
  assert.equal(lock.paymentStatus, "pending");
  assert.equal(h.get(`advertisingPackageCheckouts/${newRef}`).paymentStatus, "pending");
  const latePayment = h.get(`advertisingPackageLatePayments/${oldTransactionId}`);
  assert.equal(latePayment.paymentStatus, "paid_requires_review");
  assert.equal(latePayment.reason, "late_payment_while_replacement_checkout_reserved");
  const receipt = await h.request(`/receipt/${campaignId}`, { method: "GET" });
  assert.equal(receipt.status, 409);
});
