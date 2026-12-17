import express from "express";
import { randomUUID } from "node:crypto";
import { auth, firestore } from "../config/firebaseAdmin.js";
import { limitPaymentVerification } from "../middleware/passkeyRateLimit.js";
import advertising from "../../../src/config/pricing/advertising.js";
import { assertAdvertisingCheckoutLock } from "../services/advertisingPackageCheckoutLock.js";
import { normalizeAdvertisingLocation } from "../services/advertisingLocation.js";
import { buildVerifiedAdvertisingReceipt } from "../services/advertisingPackageReceipt.js";
import { cardHostedSessionEndsAt, checkoutTemporaryTransferExpiry, extractFlutterwaveProviderMessage, hasUsableBankTransferDetails, isFlutterwaveReferenceNotFound, isLegacyClientCheckoutWithoutProviderData, isTemporaryTransferExpired, LEGACY_CLIENT_CHECKOUT_MIN_AGE_MS, legacyClientCheckoutCreatedAt, noTransactionRetirementDecision, settleVerifiedAdvertisingPayment } from "../services/advertisingPackageSettlement.js";
import { fallbackTemporaryTransferExpiry, lookupFlutterwaveCheckoutOutcome as lookupProviderCheckoutOutcome, normalizeTemporaryTransferExpiryValue } from "../services/flutterwaveTransactionReconciliation.js";
import { syncCampaignDeliveryProjection } from "../services/advertisementDeliveryProjection.js";

export function createAdvertisingPackageRouter({
  authProvider = auth,
  firestoreProvider = firestore,
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const router = express.Router();
const packages = new Map(advertising.map((item) => [item.id, item]));

function fail(res, status, message) {
  return res.status(status).json({ success: false, message });
}

async function verifiedUser(req) {
  const header = String(req.headers.authorization || "");
  const token = header.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    const error = new Error("A valid Inclura session is required.");
    error.status = 401;
    throw error;
  }
  const decoded = await authProvider().verifyIdToken(token, true);
  if (decoded.email_verified !== true) {
    const error = new Error("Verify your email address before paying for advertising.");
    error.status = 403;
    throw error;
  }
  const record = await authProvider().getUser(decoded.uid);
  if (record.disabled) {
    const error = new Error("This account is disabled.");
    error.status = 403;
    throw error;
  }
  const profile = await firestoreProvider().collection("users").doc(decoded.uid).get();
  if (profile.exists && (profile.data()?.status || "active") !== "active") {
    const error = new Error("This Inclura account is not active.");
    error.status = 403;
    throw error;
  }
  return { decoded, record };
}

function fixedPackage(packageId) {
  const selected = packages.get(String(packageId || ""));
  if (!selected || selected.enterprise || !Number.isFinite(Number(selected.usd)) || Number(selected.usd) <= 0) {
    const error = new Error("This advertising package requires a negotiated quotation and cannot use online checkout.");
    error.status = 400;
    throw error;
  }
  return selected;
}

async function lookupFlutterwaveCheckoutOutcome({ fetchImpl, txRef, checkout, lockedTxRef, now = new Date(), cardSessionClosed = false }) {
  const providerOutcome = await lookupProviderCheckoutOutcome({ fetchImpl, txRef, checkout, now });
  if (providerOutcome.outcome !== "not_found") return providerOutcome;

  const confirmedEmpty = providerOutcome.providerTransactionListConfirmedEmpty === true &&
    providerOutcome.providerLookupEndpoint === "verify_by_reference+transactions";
  const decision = noTransactionRetirementDecision({
    checkout, activeLock: txRef === lockedTxRef, now, confirmedEmpty, cardSessionClosed,
  });
  const transferFlags = {
    ...(checkout.transfer ? { transferExpired: isTemporaryTransferExpired(checkout, now) } : {}),
    ...(checkout.transfer && isTemporaryTransferExpired(checkout, now)
      ? { transferExpiredAt: checkoutTemporaryTransferExpiry(checkout)?.toISOString() }
      : {}),
  };
  if (!decision) {
    return {
      ...providerOutcome, outcome: "unknown", reasonCode: "provider_reference_not_found",
      ...transferFlags,
      message: "Flutterwave found no transaction, but this checkout is not yet eligible for time-based retirement. The reservation remains protected.",
    };
  }
  const merged = {
    ...providerOutcome,
    ...decision,
    ...transferFlags,
    httpStatus: providerOutcome.httpStatus,
    ...(providerOutcome.providerMessage ? { providerMessage: providerOutcome.providerMessage } : {}),
    providerLookupEndpoint: providerOutcome.providerLookupEndpoint,
    providerTransactionListConfirmedEmpty: true,
    ...(providerOutcome.providerTransactionSearchPages !== undefined
      ? { providerTransactionSearchPages: providerOutcome.providerTransactionSearchPages } : {}),
    ...(providerOutcome.providerSearchFrom ? { providerSearchFrom: providerOutcome.providerSearchFrom } : {}),
    ...(providerOutcome.providerSearchTo ? { providerSearchTo: providerOutcome.providerSearchTo } : {}),
  };
  if (decision.outcome === "legacy_client_checkout_uninitialized") {
    return {
      ...merged,
      reasonCode: "legacy_client_checkout_no_provider_transaction",
      retirementRule: "legacy_client_checkout_without_transfer_details",
    };
  }
  if (decision.eligible) {
    return {
      ...merged,
      message: "Flutterwave's reference lookup and complete transaction search found no transaction after the safety window. The retired reference stays recorded for late-settlement review.",
    };
  }
  return {
    ...merged,
    outcome: "unknown",
    reasonCode: "provider_reference_not_found",
    message: "Flutterwave found no transaction. The reservation remains protected until the retirement safety window ends.",
  };
}

function retirementReconciliationStatus(rule) {
  if (["expired_transfer_no_transaction_after_grace", "expired_transfer_no_transaction_after_72h"].includes(rule)) return "provider_confirmed_expired_no_transaction";
  if (["uninitialized_bank_transfer_no_transaction_after_grace", "uninitialized_bank_transfer_no_transaction_after_24h"].includes(rule)) return "uninitialized_checkout_no_provider_transaction";
  if (["legacy_active_checkout_no_transaction_after_grace", "legacy_active_checkout_no_transaction_after_24h"].includes(rule)) return "legacy_active_checkout_no_provider_transaction";
  if (["card_initialization_failed_no_transaction", "card_initialization_failed_no_transaction_after_24h"].includes(rule)) return "card_initialization_failed_no_provider_transaction";
  if (["card_session_abandoned_no_transaction", "card_session_abandoned_no_transaction_after_24h"].includes(rule)) return "card_session_abandoned_no_provider_transaction";
  return "provider_confirmed_failed";
}

function retirementAuditFields(outcome, now, extra = {}) {
  return {
    reconciliationStatus: retirementReconciliationStatus(outcome.retirementRule),
    providerPaymentStatus: outcome.providerStatus || outcome.providerPaymentStatus || "not_found",
    retirementReason: outcome.retirementReason || outcome.retirementRule,
    ...(outcome.retirementRule ? { retirementRule: outcome.retirementRule } : {}),
    ...(outcome.providerLookupEndpoint ? { providerLookupEndpoint: outcome.providerLookupEndpoint } : {}),
    ...(outcome.providerTransactionListConfirmedEmpty ? { providerTransactionListConfirmedEmpty: true } : {}),
    ...(outcome.providerTransactionSearchPages !== undefined ? { providerTransactionSearchPages: outcome.providerTransactionSearchPages } : {}),
    ...(outcome.providerSearchFrom ? { providerSearchFrom: outcome.providerSearchFrom } : {}),
    ...(outcome.providerSearchTo ? { providerSearchTo: outcome.providerSearchTo } : {}),
    lateSettlementWatch: true,
    retiredAt: now,
    reconciledAt: now,
    ...extra,
  };
}

async function retireLockedCheckout({
  db, campaignRef, checkoutRef, lockRef, campaignId, userId, txRef, checkout, outcome, now,
}) {
  let retired = false;
  await db.runTransaction(async (transaction) => {
    retired = false;
    const [currentCampaign, currentCheckout, currentLock] = await Promise.all([
      transaction.get(campaignRef), transaction.get(checkoutRef), transaction.get(lockRef),
    ]);
    if (!currentCampaign.exists || currentCampaign.data()?.advertiserId !== userId ||
        currentCampaign.data()?.status !== "awaiting_payment" ||
        currentCampaign.data()?.paymentStatus !== "pending" ||
        !currentCheckout.exists || currentCheckout.data()?.userId !== userId ||
        currentCheckout.data()?.campaignId !== campaignId ||
        !["pending", "initialization_failed", "failed", "void"].includes(currentCheckout.data()?.paymentStatus) ||
        !currentLock.exists || currentLock.data()?.paymentStatus !== "pending" ||
        String(currentLock.data()?.txRef || "") !== txRef) return;
    const transferExpiredNow = Boolean(checkout.transfer && isTemporaryTransferExpired(checkout, now));
    const extra = {
      ...(transferExpiredNow ? { transferExpiredAt: checkoutTemporaryTransferExpiry(checkout)?.toISOString() } : {}),
      retirementReason: outcome.retirementReason || outcome.retirementRule ||
        (transferExpiredNow ? "temporary_transfer_account_expired" : "provider_confirmed_failed"),
    };
    transaction.set(checkoutRef, {
      paymentStatus: "failed",
      ...retirementAuditFields(outcome, now, extra),
    }, { merge: true });
    transaction.delete(lockRef);
    transaction.set(campaignRef, {
      pendingBankTransferTxRef: null, checkoutReconciledAt: now, updatedAt: now,
    }, { merge: true });
    retired = true;
  });
  return retired;
}

function validateCampaignPackage(campaign, selected, userId) {
  if (campaign.advertiserId !== userId) {
    const error = new Error("This campaign does not belong to your account.");
    error.status = 403;
    throw error;
  }
  const expectedDays = Number(String(selected.duration || "").match(/\d+/)?.[0] || 0);
  const start = campaign.startAt?.toDate ? campaign.startAt.toDate() : new Date(campaign.startAt);
  const end = campaign.endAt?.toDate ? campaign.endAt.toDate() : new Date(campaign.endAt);
  const actualDays = (end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000);
  const states = Array.isArray(campaign.targeting?.states)
    ? campaign.targeting.states.map(normalizeAdvertisingLocation).filter(Boolean)
    : [];
  const country = normalizeAdvertisingLocation(campaign.targeting?.country);
  const uniqueStates = new Set(states);
  const expectedStateCount = selected.id === "local" ? 1 : selected.id === "regional" ? 4 : 0;
  if (campaign.packageId !== selected.id || Number(campaign.budget) !== Number(selected.usd) ||
      Number(campaign.packagePriceUsd) !== Number(selected.usd) ||
      Number(campaign.packageDurationDays) !== expectedDays ||
      !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
      Math.abs(actualDays - expectedDays) > 0.0001 ||
      (expectedStateCount > 0 && (states.length !== expectedStateCount || uniqueStates.size !== expectedStateCount)) ||
      (expectedStateCount > 0 && !country)) {
    const error = new Error("The campaign details do not match the selected package's price, duration or geographic coverage.");
    error.status = 409;
    throw error;
  }
}


router.post("/transfer-quote", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const campaignId = String(req.body?.campaignId || "");
    const packageId = String(req.body?.packageId || "");
    const selected = fixedPackage(packageId);
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId)) return fail(res, 400, "A valid campaign reference is required.");
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave is not configured on the server.");
    const db = firestoreProvider();
    const campaignSnapshot = await db.collection("advertisements").doc(campaignId).get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    validateCampaignPackage(campaign, selected, decoded.uid);
    if (campaign.status !== "awaiting_payment" || campaign.contentApproved !== true || campaign.paymentStatus !== "pending") {
      return fail(res, 409, "This campaign must pass administrator content review before payment.");
    }
    const fxResponse = await fetchImpl("https://open.er-api.com/v6/latest/USD", { headers: { Accept: "application/json" } });
    const fx = await fxResponse.json().catch(() => ({}));
    const rate = Number(fx?.rates?.NGN);
    if (!fxResponse.ok || fx?.result !== "success" || !Number.isFinite(rate) || rate <= 0) {
      return fail(res, 503, "A current USD-to-NGN exchange rate is unavailable. No payment was initiated.");
    }
    const baseAmountNgn = Math.round(Number(selected.usd) * rate);
    const feeUrl = new URL("https://api.flutterwave.com/v3/transactions/fee");
    feeUrl.searchParams.set("amount", String(baseAmountNgn));
    feeUrl.searchParams.set("currency", "NGN");
    feeUrl.searchParams.set("payment_type", "bank_transfer");
    const feeResponse = await fetchImpl(feeUrl, {
      headers: { Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`, Accept: "application/json" },
    });
    const feeResult = await feeResponse.json().catch(() => ({}));
    const feeData = feeResult?.data || {};
    const customerTotalNgn = Number(feeData.charge_amount);
    const providerFeeNgn = Number(feeData.fee);
    if (!feeResponse.ok || feeResult.status !== "success" ||
        !Number.isFinite(customerTotalNgn) || customerTotalNgn < baseAmountNgn ||
        !Number.isFinite(providerFeeNgn) || providerFeeNgn < 0) {
      return fail(res, 503, "Flutterwave could not provide a valid bank-transfer fee quote. No payment was initiated.");
    }
    const quoteId = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60 * 1000);
    const quote = {
      quoteId, campaignId, packageId, userId: decoded.uid,
      customerEmail: String(record.email || "").trim().toLowerCase(),
      packagePriceUsd: Number(selected.usd), fxRate: rate,
      fxSource: "open.er-api.com", fxUpdatedAt: fx.time_last_update_utc || null,
      baseAmountNgn, providerFeeNgn: customerTotalNgn - baseAmountNgn,
      providerFeeQuoteNgn: providerFeeNgn, totalAmountNgn: customerTotalNgn,
      currency: "NGN", status: "quoted", createdAt: now, expiresAt,
    };
    await db.collection("advertisingPackageTransferQuotes").doc(quoteId).create(quote);
    return res.status(200).json({
      success: true, quoteId, packagePriceUsd: quote.packagePriceUsd,
      fxRate: quote.fxRate, fxSource: quote.fxSource, fxUpdatedAt: quote.fxUpdatedAt,
      baseAmountNgn, providerFeeNgn: quote.providerFeeNgn,
      totalAmountNgn: quote.totalAmountNgn, currency: "NGN",
      expiresAt: expiresAt.toISOString(),
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising bank-transfer quote failed:", error);
    return fail(res, status, status === 500 ? "A bank-transfer quote could not be created." : error.message);
  }
});

router.post("/bank-transfer/initialize", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const campaignId = String(req.body?.campaignId || "");
    const packageId = String(req.body?.packageId || "");
    const quoteId = String(req.body?.quoteId || "");
    const txRef = String(req.body?.txRef || "");
    const selected = fixedPackage(packageId);
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId) ||
        !/^[A-Za-z0-9_-]{12,150}$/.test(txRef) ||
        !/^[0-9a-f-]{36}$/i.test(quoteId)) {
      return fail(res, 400, "Valid campaign, quote and checkout references are required.");
    }
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave is not configured on the server.");
    const db = firestoreProvider();
    const quoteRef = db.collection("advertisingPackageTransferQuotes").doc(quoteId);
    const quoteSnapshot = await quoteRef.get();
    if (!quoteSnapshot.exists) return fail(res, 404, "The bank-transfer quote was not found. Request a new quote.");
    const quote = quoteSnapshot.data() || {};
    const now = new Date();
    const quoteExpiry = quote.expiresAt?.toDate ? quote.expiresAt.toDate() : new Date(quote.expiresAt);
    if (quote.userId !== decoded.uid || quote.campaignId !== campaignId || quote.packageId !== packageId ||
        quote.status !== "quoted" || !quote.expiresAt || !Number.isFinite(quoteExpiry.getTime()) || quoteExpiry.getTime() <= now.getTime() ||
        String(quote.customerEmail || "").trim().toLowerCase() !== String(record.email || "").trim().toLowerCase()) {
      return fail(res, 409, "This bank-transfer quote has expired or no longer matches this campaign. Request a new quote.");
    }
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const campaignSnapshot = await campaignRef.get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    validateCampaignPackage(campaign, selected, decoded.uid);
    if (campaign.status !== "awaiting_payment" || campaign.contentApproved !== true || campaign.paymentStatus !== "pending") {
      return fail(res, 409, "This campaign is not currently cleared for payment.");
    }
    const checkoutRef = db.collection("advertisingPackageCheckouts").doc(txRef);
    const checkoutLockRef = db.collection("advertisingPackageCheckoutLocks").doc(campaignId);
    const checkout = {
      txRef, campaignId, packageId, userId: decoded.uid,
      customerEmail: String(record.email || "").trim().toLowerCase(),
      amount: Number(selected.usd), currency: "USD",
      gatewayAmount: Number(quote.baseAmountNgn), gatewayCurrency: "NGN",
      packagePriceUsd: Number(selected.usd), fxRate: Number(quote.fxRate),
      fxSource: quote.fxSource, fxUpdatedAt: quote.fxUpdatedAt || null,
      providerFeeNgn: Number(quote.providerFeeNgn), totalAmountNgn: Number(quote.totalAmountNgn),
      quoteId, paymentMethod: "bank_transfer",
      paymentStatus: "pending", gateway: "flutterwave", createdAt: now,
    };
    await db.runTransaction(async (transaction) => {
      const [existing, lockSnapshot, currentQuote] = await Promise.all([
        transaction.get(checkoutRef), transaction.get(checkoutLockRef), transaction.get(quoteRef),
      ]);
      if (!currentQuote.exists || currentQuote.data()?.status !== "quoted") throw new Error("This quote has already been used. Request a new quote.");
      if (existing.exists) throw new Error("This checkout reference has already been used.");
      assertAdvertisingCheckoutLock(lockSnapshot.exists ? lockSnapshot.data() : null, checkout);
      transaction.create(checkoutRef, checkout);
      if (!lockSnapshot.exists) transaction.create(checkoutLockRef, {
        txRef, campaignId, packageId, userId: decoded.uid,
        paymentStatus: "pending", createdAt: now, updatedAt: now,
      });
      transaction.update(quoteRef, { status: "used", checkoutReference: txRef, usedAt: now });
    });
    let chargeResponse;
    let charge = {};
    let chargeRequestFailed = false;
    const chargeRequestedAt = new Date();
    try {
      chargeResponse = await fetchImpl("https://api.flutterwave.com/v3/charges?type=bank_transfer", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`,
          "Content-Type": "application/json", Accept: "application/json",
        },
        // Flutterwave adds its quoted bank-transfer fee to the base amount and
        // returns that customer-payable total as authorization.transfer_amount.
        // Sending totalAmountNgn here would apply the fee twice.
        body: JSON.stringify({
          amount: checkout.gatewayAmount, currency: "NGN", email: checkout.customerEmail,
          tx_ref: txRef, fullname: String(record.displayName || record.email || "Inclura Advertiser"),
          narration: `Inclura advertising package ${packageId}`, is_permanent: false,
          bank_transfer_options: { expires: 3600 },
          meta: { campaignId, packageId, quoteId },
        }),
      });
      charge = await chargeResponse.json().catch(() => ({}));
    } catch (chargeError) {
      chargeRequestFailed = true;
      chargeResponse = { ok: false, status: 0 };
      charge = {};
      console.error("Advertising bank-transfer charge request failed:", chargeError?.message || chargeError);
    }
    const authorization = charge?.meta?.authorization || charge?.data?.meta?.authorization || {};
    const transferAmount = Number(authorization.transfer_amount);
    const transferAccount = String(authorization.transfer_account || "");
    const transferBank = String(authorization.transfer_bank || "");
    if (chargeRequestFailed || !chargeResponse.ok || charge.status !== "success" ||
        !/^\d{8,20}$/.test(transferAccount) || !transferBank ||
        !Number.isFinite(transferAmount) || Math.abs(transferAmount - Number(quote.totalAmountNgn)) > 1) {
      const providerMessage = extractFlutterwaveProviderMessage(charge);
      const failureReason = chargeRequestFailed ? "provider_unreachable"
        : !chargeResponse.ok ? (isFlutterwaveReferenceNotFound({ httpStatus: chargeResponse.status, lookup: charge }) ? "provider_reference_not_found" : "provider_http_error")
          : charge.status !== "success" ? "provider_rejected" : "transfer_details_mismatch";
      await checkoutRef.set({
        paymentStatus: "initialization_failed",
        initializationFailedAt: new Date(),
        initializationFailureReason: failureReason,
        ...(chargeResponse.status ? { initializationHttpStatus: chargeResponse.status } : {}),
        ...(providerMessage ? { initializationProviderMessage: providerMessage } : {}),
      }, { merge: true });
      return fail(res, 502, "Flutterwave did not return confirmed transfer details matching the quoted total. Do not transfer money using an older screen; contact Inclura support before retrying.");
    }
    const normalizedExpiry = normalizeTemporaryTransferExpiryValue(authorization.account_expiration);
    const transfer = {
      bank: transferBank, accountNumber: transferAccount,
      amountNgn: transferAmount, transferReference: String(authorization.transfer_reference || ""),
      note: String(authorization.transfer_note || ""),
      expiresAt: normalizedExpiry || fallbackTemporaryTransferExpiry(chargeRequestedAt),
      expiresAtSource: normalizedExpiry ? "provider" : "default_1h",
    };
    await checkoutRef.set({ transfer, transferInitializedAt: new Date() }, { merge: true });
    await campaignRef.set({ pendingBankTransferTxRef: txRef, updatedAt: new Date() }, { merge: true });
    return res.status(200).json({
      success: true, txRef, campaignId, packageId,
      packagePriceUsd: checkout.packagePriceUsd, fxRate: checkout.fxRate,
      baseAmountNgn: checkout.gatewayAmount, providerFeeNgn: checkout.providerFeeNgn,
      totalAmountNgn: transferAmount, currency: "NGN", transfer,
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising bank-transfer initialization failed:", error);
    return fail(res, status, status === 500 ? "Bank-transfer details could not be generated." : error.message);
  }
});


router.get("/bank-transfer/pending/:campaignId", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded } = await verifiedUser(req);
    const campaignId = String(req.params?.campaignId || "");
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId)) return fail(res, 400, "A valid campaign reference is required.");
    const db = firestoreProvider();
    const campaignSnapshot = await db.collection("advertisements").doc(campaignId).get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    if (campaign.advertiserId !== decoded.uid) return fail(res, 403, "This campaign belongs to another advertiser.");
    const txRef = String(campaign.pendingBankTransferTxRef || "");
    if (!txRef) return res.status(200).json({ success: true, pending: false });
    const checkoutSnapshot = await db.collection("advertisingPackageCheckouts").doc(txRef).get();
    if (!checkoutSnapshot.exists) return res.status(200).json({ success: true, pending: false });
    const checkout = checkoutSnapshot.data() || {};
    if (checkout.userId !== decoded.uid || checkout.campaignId !== campaignId ||
        checkout.paymentMethod !== "bank_transfer" || checkout.paymentStatus !== "pending" || !checkout.transfer) {
      return res.status(200).json({ success: true, pending: false });
    }
    const transferExpiry = checkoutTemporaryTransferExpiry(checkout);
    if (transferExpiry && transferExpiry.getTime() <= Date.now()) {
      return res.status(200).json({
        success: true, pending: true, needsReconciliation: true, txRef, campaignId,
        transferExpired: true, transferExpiredAt: transferExpiry.toISOString(),
        message: "The temporary transfer account expired. Flutterwave must confirm the reference before a new checkout can be created. Do not send money.",
      });
    }
    return res.status(200).json({
      success: true, pending: true, txRef, campaignId, packageId: checkout.packageId,
      packagePriceUsd: checkout.packagePriceUsd, fxRate: checkout.fxRate,
      baseAmountNgn: checkout.gatewayAmount, providerFeeNgn: checkout.providerFeeNgn,
      totalAmountNgn: checkout.totalAmountNgn, currency: "NGN", transfer: checkout.transfer,
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Pending advertising bank-transfer lookup failed:", error);
    return fail(res, status, status === 500 ? "The pending transfer could not be retrieved." : error.message);
  }
});

router.get("/bank-transfer/resume/:campaignId", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded } = await verifiedUser(req);
    const campaignId = String(req.params?.campaignId || "");
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId)) return fail(res, 400, "A valid campaign reference is required.");
    const db = firestoreProvider();
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const campaignSnapshot = await campaignRef.get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    if (campaign.advertiserId !== decoded.uid) return fail(res, 403, "This campaign belongs to another advertiser.");

    // The checkout lock is authoritative. The campaign marker is only a convenience
    // and may be absent when Flutterwave initialization was interrupted.
    const lockSnapshot = await db.collection("advertisingPackageCheckoutLocks").doc(campaignId).get();
    if (!lockSnapshot.exists) return res.status(200).json({ success: true, pending: false });
    const lock = lockSnapshot.data() || {};
    const txRef = String(lock.txRef || "");
    const lockedPackageId = String(lock.packageId || lock.package || "");
    // Older reservation documents predate userId/packageId fields. Campaign
    // ownership is already verified above; only reject legacy fields when present
    // and inconsistent, so old reservations remain resumable/reconcilable.
    if (!txRef || lock.paymentStatus !== "pending" ||
        (lock.userId && lock.userId !== decoded.uid) ||
        (lock.campaignId && lock.campaignId !== campaignId) ||
        (lockedPackageId && lockedPackageId !== campaign.packageId)) {
      return res.status(200).json({ success: true, pending: false });
    }
    const checkoutSnapshot = await db.collection("advertisingPackageCheckouts").doc(txRef).get();
    if (!checkoutSnapshot.exists) {
      return res.status(200).json({
        success: true, pending: true, needsReconciliation: true,
        message: "A secure checkout is reserved, but its payment record needs reconciliation. Do not create another payment or transfer money.",
      });
    }
    const checkout = checkoutSnapshot.data() || {};
    // A provider response can be incomplete after the charge was created. Keep the
    // original reservation locked, but allow recovery to display already-persisted
    // verified transfer details even when initialization marked the checkout failed.
    const resumableStatus = ["pending", "initialization_failed"].includes(checkout.paymentStatus);
    if (checkout.userId !== decoded.uid || checkout.campaignId !== campaignId ||
        checkout.packageId !== campaign.packageId || checkout.paymentMethod !== "bank_transfer" ||
        checkout.gatewayCurrency !== "NGN" || !resumableStatus) {
      return res.status(200).json({ success: true, pending: true, needsReconciliation: true,
        message: "The reserved checkout cannot safely be resumed yet. Do not create another payment or transfer money." });
    }
    const now = new Date();
    const transferExpired = isTemporaryTransferExpired(checkout, now);
    const transferUsable = hasUsableBankTransferDetails(checkout);
    if (!transferUsable || transferExpired) {
      const transferExpiredAt = transferExpired ? checkoutTemporaryTransferExpiry(checkout).toISOString() : null;
      const pendingBase = {
        success: true, pending: true, needsReconciliation: true, txRef, campaignId,
        ...(transferExpired ? { transferExpired: true, transferExpiredAt } : {}),
      };
      if (!process.env.FLW_SECRET_KEY) {
        return res.status(200).json({
          ...pendingBase, reasonCode: "provider_not_configured",
          message: transferExpired
            ? "The temporary transfer account expired. Flutterwave verification is unavailable, so the reservation remains protected. Do not create another payment or transfer money."
            : "Verified bank details are not available, and Flutterwave verification is unavailable. The reservation remains protected. Do not create another payment or transfer money.",
        });
      }
      // Expiry or missing details alone never release the lock. Both Flutterwave
      // lookup paths must confirm no transaction before retirement is possible.
      const outcome = await lookupFlutterwaveCheckoutOutcome({ fetchImpl, txRef, checkout, lockedTxRef: txRef, now });
      if (outcome.outcome === "terminal_failed") {
        const retired = await retireLockedCheckout({
          db, campaignRef, checkoutRef: db.collection("advertisingPackageCheckouts").doc(txRef),
          lockRef: db.collection("advertisingPackageCheckoutLocks").doc(campaignId),
          campaignId, userId: decoded.uid, txRef, checkout, outcome, now,
        });
        if (retired) {
          const noTransaction = ["expired_transfer_no_transaction_after_grace", "uninitialized_bank_transfer_no_transaction_after_grace",
            "expired_transfer_no_transaction_after_72h", "uninitialized_bank_transfer_no_transaction_after_24h"].includes(outcome.retirementRule);
          return res.status(200).json({
            success: true, pending: false, lockReleased: true, lockRetained: false,
            retired: true, ...(transferExpired ? { transferExpired: true, transferExpiredAt } : {}),
            txRef, campaignId, providerStatus: outcome.providerStatus,
            ...(outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
            ...(outcome.retirementRule ? { retirementRule: outcome.retirementRule } : {}),
            message: noTransaction
              ? "Flutterwave's reference lookup and complete transaction search found no transaction after the safety window. The unpaid reservation was released and remains recorded for late-settlement review. You can now start a fresh card checkout."
              : "Flutterwave confirmed that the payment cannot settle. The unpaid reservation was released and remains recorded for late-settlement review. You can now start a fresh card checkout.",
          });
        }
        return res.status(200).json({
          ...pendingBase, reasonCode: "reservation_changed_during_verification",
          providerStatus: outcome.providerStatus,
          message: "Flutterwave confirmed that the old payment cannot settle, but the reservation changed during verification. Refresh the campaign before creating a new payment.",
        });
      }
      if (outcome.outcome === "successful") {
        return res.status(200).json({
          ...pendingBase, outcome: "successful", providerStatus: "successful",
          transactionId: outcome.transactionId,
          message: "Flutterwave reports a successful payment for this reference. Do not transfer money again. Verify and activate the existing payment before creating a new checkout.",
        });
      }
      if (outcome.outcome === "pending") {
        return res.status(200).json({
          ...pendingBase, outcome: "pending", providerStatus: outcome.providerStatus,
          message: "Flutterwave still reports this payment as pending. The reservation remains protected. Do not create another payment or transfer money.",
        });
      }
      return res.status(200).json({
        ...pendingBase, outcome: "unknown",
        ...(outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
        ...(outcome.httpStatus ? { httpStatus: outcome.httpStatus } : {}),
        ...(outcome.providerStatus ? { providerStatus: outcome.providerStatus } : {}),
        ...(outcome.providerResponseStatus ? { providerResponseStatus: outcome.providerResponseStatus } : {}),
        ...(outcome.providerMessage ? { providerMessage: outcome.providerMessage } : {}),
        ...(outcome.retirementEligibleAt ? { retirementEligibleAt: outcome.retirementEligibleAt } : {}),
        ...(outcome.retirementRule ? { retirementRule: outcome.retirementRule } : {}),
        ...(outcome.providerTransactionListConfirmedEmpty ? { providerTransactionListConfirmedEmpty: true } : {}),
        ...(outcome.providerLookupEndpoint ? { providerLookupEndpoint: outcome.providerLookupEndpoint } : {}),
        message: transferExpired
          ? "The temporary transfer account expired, but Flutterwave did not conclusively confirm that the old transfer cannot settle. The reservation remains protected. Do not create another payment or transfer money."
          : "Verified bank details are not available, and Flutterwave did not conclusively confirm that this checkout cannot settle. The reservation remains protected. Do not create another payment or transfer money.",
      });
    }
    if (campaign.pendingBankTransferTxRef !== txRef) {
      await campaignRef.set({ pendingBankTransferTxRef: txRef, updatedAt: now }, { merge: true });
    }
    return res.status(200).json({
      success: true, pending: true, needsReconciliation: false,
      txRef, campaignId, packageId: checkout.packageId,
      packagePriceUsd: checkout.packagePriceUsd, fxRate: checkout.fxRate,
      baseAmountNgn: checkout.gatewayAmount, providerFeeNgn: checkout.providerFeeNgn,
      totalAmountNgn: checkout.totalAmountNgn, currency: "NGN", transfer: checkout.transfer,
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Reserved advertising bank-transfer resume failed:", error);
    return fail(res, status, status === 500 ? "The reserved transfer could not be retrieved." : error.message);
  }
});

router.post("/bank-transfer/verify-reference", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const txRef = String(req.body?.txRef || "");
    if (!/^[A-Za-z0-9_-]{12,150}$/.test(txRef)) return fail(res, 400, "A valid transfer reference is required.");
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave verification is not configured.");
    const db = firestoreProvider();
    const checkoutSnapshot = await db.collection("advertisingPackageCheckouts").doc(txRef).get();
    if (!checkoutSnapshot.exists) return fail(res, 404, "No matching bank-transfer checkout was found.");
    const checkout = checkoutSnapshot.data() || {};
    if (checkout.userId !== decoded.uid || checkout.paymentMethod !== "bank_transfer" ||
        checkout.gatewayCurrency !== "NGN" || !["pending", "initialization_failed"].includes(checkout.paymentStatus) ||
        String(checkout.customerEmail || "").trim().toLowerCase() !== String(record.email || "").trim().toLowerCase()) {
      return fail(res, 403, "This bank-transfer checkout does not belong to this account.");
    }
    // Use the same two-endpoint lookup and transaction-ID validation as the
    // reconciliation path. This endpoint never changes payment or lock state.
    const outcome = await lookupFlutterwaveCheckoutOutcome({ fetchImpl, txRef, checkout });
    if (outcome.outcome !== "successful" || !outcome.transactionId) {
      const providerMessage = outcome.providerMessage || "";
      const notFound = outcome.outcome === "not_found" || outcome.reasonCode === "provider_reference_not_found";
      return res.status(409).json({
        success: false,
        code: notFound ? "provider_reference_not_found" : "provider_not_verified",
        message: notFound
          ? "Flutterwave reports no transaction for this reference yet. This does not confirm failure; your campaign remains unpaid."
          : "Flutterwave has not verified this transfer yet. Your campaign remains unpaid.",
        ...(providerMessage ? { providerMessage } : {}),
      });
    }
    return res.status(200).json({ success: true, transactionId: outcome.transactionId, txRef, message: "Transfer found. Final server verification is ready." });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising bank-transfer verification lookup failed:", error);
    return fail(res, status, status === 500 ? "Transfer verification could not be completed." : error.message);
  }
});

router.post("/recover-campaign-ownership", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const email = String(record.email || decoded.email || "").trim().toLowerCase();
    if (!email || email !== String(decoded.email || "").trim().toLowerCase()) {
      return fail(res, 403, "A verified account email is required to recover advertiser campaigns.");
    }

    const db = firestoreProvider();
    const matches = await db.collection("advertisements")
      .where("advertiserEmail", "==", email)
      .get();
    if (matches.empty) {
      return res.status(200).json({ success: true, recoveredCount: 0, skippedCount: 0, message: "No campaigns were found for this verified advertiser email." });
    }

    let recoveredCount = 0;
    let skippedCount = 0;
    const recoveredCampaigns = [];
    for (const candidate of matches.docs) {
      const campaignRef = db.collection("advertisements").doc(candidate.id);
      const campaign = candidate.data() || {};
      if (campaign.advertiserId === decoded.uid) continue;

      // Email matching alone must never transfer a paid or payment-linked campaign.
      // Only uncharged submissions with no payment/checkout records are eligible.
      const eligibleStatus = ["pending", "rejected", "awaiting_payment"].includes(campaign.status);
      const noCampaignPaymentEvidence = campaign.paymentStatus === "pending" &&
        !campaign.paymentId && !campaign.paymentReference && !campaign.paidAt;
      if (String(campaign.advertiserEmail || "").trim().toLowerCase() !== email ||
          !eligibleStatus || !noCampaignPaymentEvidence) {
        skippedCount += 1;
        continue;
      }

      const [payments, checkouts] = await Promise.all([
        db.collection("advertisingPackagePayments").where("campaignId", "==", candidate.id).get(),
        db.collection("advertisingPackageCheckouts").where("campaignId", "==", candidate.id).get(),
      ]);
      if (!payments.empty || !checkouts.empty) {
        skippedCount += 1;
        continue;
      }

      const recovered = await db.runTransaction(async (transaction) => {
        const currentSnapshot = await transaction.get(campaignRef);
        if (!currentSnapshot.exists) return false;
        const current = currentSnapshot.data() || {};
        if (current.advertiserId === decoded.uid) return false;
        if (String(current.advertiserEmail || "").trim().toLowerCase() !== email ||
            !["pending", "rejected", "awaiting_payment"].includes(current.status) ||
            current.paymentStatus !== "pending" || current.paymentId ||
            current.paymentReference || current.paidAt) return false;

        transaction.update(campaignRef, {
          advertiserId: decoded.uid,
          ownerRecoveredAt: new Date(),
          ownerRecoveryMethod: "verified_email_match",
          ownerRecoveredFrom: String(current.advertiserId || ""),
          updatedAt: new Date(),
        });
        return true;
      });

      if (recovered) {
        recoveredCount += 1;
        recoveredCampaigns.push({ id: candidate.id, status: campaign.status });
      } else {
        skippedCount += 1;
      }
    }

    return res.status(200).json({
      success: true,
      recoveredCount,
      skippedCount,
      campaigns: recoveredCampaigns,
      message: recoveredCount
        ? "Unpaid campaigns were restored to this verified advertiser account. Their review and payment statuses were not changed."
        : "No eligible unpaid campaigns could be safely transferred. Campaigns with payment or checkout records were left untouched.",
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertiser campaign ownership recovery failed:", error);
    return fail(res, status, status === 500 ? "Advertiser campaign ownership could not be recovered." : error.message);
  }
});

router.get("/card/resume/:campaignId", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded } = await verifiedUser(req);
    const campaignId = String(req.params?.campaignId || "");
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId)) return fail(res, 400, "A valid campaign reference is required.");
    const db = firestoreProvider();
    const campaignSnapshot = await db.collection("advertisements").doc(campaignId).get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    if (campaign.advertiserId !== decoded.uid) return fail(res, 403, "This campaign belongs to another advertiser.");
    if (campaign.status !== "awaiting_payment" || campaign.paymentStatus !== "pending") {
      return res.status(200).json({ success: true, pending: false });
    }
    const lockSnapshot = await db.collection("advertisingPackageCheckoutLocks").doc(campaignId).get();
    if (!lockSnapshot.exists) return res.status(200).json({ success: true, pending: false });
    const lock = lockSnapshot.data() || {};
    const txRef = String(lock.txRef || "");
    if (!txRef || lock.paymentStatus !== "pending" ||
        (lock.userId && lock.userId !== decoded.uid) ||
        (lock.campaignId && lock.campaignId !== campaignId) ||
        (lock.packageId && lock.packageId !== campaign.packageId)) {
      return res.status(200).json({ success: true, pending: true, needsReconciliation: true,
        message: "A checkout reservation exists but cannot be matched safely to this campaign. Inclura support must reconcile it before another checkout is created." });
    }
    const checkoutSnapshot = await db.collection("advertisingPackageCheckouts").doc(txRef).get();
    if (!checkoutSnapshot.exists) {
      return res.status(200).json({ success: true, pending: true, needsReconciliation: true,
        message: "A secure checkout is reserved, but its payment record is missing. Do not start another payment; the reservation needs reconciliation." });
    }
    const checkout = checkoutSnapshot.data() || {};
    if (checkout.userId !== decoded.uid || checkout.campaignId !== campaignId ||
        checkout.packageId !== campaign.packageId || checkout.paymentStatus === "paid") {
      return res.status(200).json({ success: true, pending: true, needsReconciliation: true,
        message: "The reserved checkout does not match this campaign's current payment details. Inclura support must reconcile it before retrying." });
    }
    const now = new Date();
    const cardSessionClosed = String(req.query?.closed || "") === "1";
    const checkoutRef = db.collection("advertisingPackageCheckouts").doc(txRef);
    const lockRef = db.collection("advertisingPackageCheckoutLocks").doc(campaignId);
    const reconcileWithProvider = async (baseBody) => {
      const lockedBase = { success: true, pending: true, needsReconciliation: true, txRef, campaignId, ...baseBody };
      if (!process.env.FLW_SECRET_KEY) {
        return res.status(200).json({
          ...lockedBase, reasonCode: "provider_not_configured",
          message: "A checkout is reserved, but Flutterwave verification is unavailable. The reservation remains protected. Do not create another payment.",
        });
      }
      const outcome = await lookupFlutterwaveCheckoutOutcome({ fetchImpl, txRef, checkout, lockedTxRef: txRef, now, cardSessionClosed });
      if (outcome.outcome === "terminal_failed") {
        const retired = await retireLockedCheckout({
          db, campaignRef: db.collection("advertisements").doc(campaignId), checkoutRef, lockRef,
          campaignId, userId: decoded.uid, txRef, checkout, outcome, now,
        });
        if (retired) {
          const noTransaction = ["expired_transfer_no_transaction_after_grace", "uninitialized_bank_transfer_no_transaction_after_grace",
            "legacy_active_checkout_no_transaction_after_grace", "card_initialization_failed_no_transaction",
            "card_session_abandoned_no_transaction", "expired_transfer_no_transaction_after_72h",
            "uninitialized_bank_transfer_no_transaction_after_24h", "legacy_active_checkout_no_transaction_after_24h",
            "card_initialization_failed_no_transaction_after_24h", "card_session_abandoned_no_transaction_after_24h"].includes(outcome.retirementRule);
          return res.status(200).json({
            success: true, pending: false, lockReleased: true, lockRetained: false, retired: true,
            txRef, campaignId, providerStatus: outcome.providerStatus,
            ...(outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
            ...(outcome.retirementRule ? { retirementRule: outcome.retirementRule } : {}),
            ...(outcome.transferExpired ? { transferExpired: true, transferExpiredAt: outcome.transferExpiredAt } : {}),
            message: noTransaction
              ? "Flutterwave's reference lookup and complete transaction search found no transaction after the safety window. The unpaid reservation was released and remains recorded for late-settlement review. You can now start a fresh card checkout."
              : "Flutterwave confirmed that the old payment cannot settle. The unpaid reservation was released and remains recorded for late-settlement review. You can now start a fresh card checkout.",
          });
        }
        return res.status(200).json({
          ...lockedBase, outcome: "terminal_failed", reasonCode: "reservation_changed_during_verification",
          providerStatus: outcome.providerStatus,
          message: "Flutterwave confirmed that the old payment cannot settle, but the reservation changed during verification. Refresh the campaign before creating a new payment.",
        });
      }
      if (outcome.outcome === "successful") {
        return res.status(200).json({
          ...lockedBase, outcome: "successful", providerStatus: "successful",
          transactionId: outcome.transactionId,
          message: "Flutterwave reports a successful payment for this reference. Do not pay again. Verify and activate the existing payment before creating a new checkout.",
        });
      }
      if (outcome.outcome === "pending") {
        return res.status(200).json({
          ...lockedBase, outcome: "pending", providerStatus: outcome.providerStatus,
          message: "Flutterwave still reports this payment as pending. The reservation remains protected. Do not create another payment.",
        });
      }
      return res.status(200).json({
        ...lockedBase, outcome: "unknown",
        ...(outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
        ...(outcome.retirementEligibleAt ? { retirementEligibleAt: outcome.retirementEligibleAt } : {}),
        ...(outcome.retirementRule ? { retirementRule: outcome.retirementRule } : {}),
        ...(outcome.httpStatus ? { httpStatus: outcome.httpStatus } : {}),
        ...(outcome.providerMessage ? { providerMessage: outcome.providerMessage } : {}),
        ...(outcome.providerTransactionListConfirmedEmpty ? { providerTransactionListConfirmedEmpty: true } : {}),
        ...(outcome.providerLookupEndpoint ? { providerLookupEndpoint: outcome.providerLookupEndpoint } : {}),
        message: "The reserved checkout is not yet conclusively resolved. The reservation remains protected. Do not create another payment.",
      });
    };

    if (checkout.paymentMethod === "card" && checkout.gatewayCurrency === "USD") {
      let hostedUrl;
      try { hostedUrl = new URL(String(checkout.hostedCheckoutUrl || "")); } catch { hostedUrl = null; }
      const sessionEnd = cardHostedSessionEndsAt(checkout);
      const sessionActive = Boolean(sessionEnd && now.getTime() < sessionEnd.getTime()) && checkout.paymentStatus === "pending";
      if (!cardSessionClosed && hostedUrl?.protocol === "https:" && hostedUrl.hostname === "checkout.flutterwave.com" && sessionActive) {
        return res.status(200).json({ success: true, pending: true, paymentMethod: "card",
          txRef, checkoutUrl: hostedUrl.toString(), message: "Your existing Flutterwave card checkout is ready to resume." });
      }
      return reconcileWithProvider({ paymentMethod: "card" });
    }
    if (checkout.paymentMethod === "bank_transfer") {
      if (hasUsableBankTransferDetails(checkout) && !isTemporaryTransferExpired(checkout, now)) {
        return res.status(200).json({ success: true, pending: true, paymentMethod: "bank_transfer", txRef,
          message: "An older bank-transfer checkout is still reserved. Inclura will check its status with Flutterwave before allowing a card checkout." });
      }
      return reconcileWithProvider({ paymentMethod: "bank_transfer" });
    }
    return reconcileWithProvider({});
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Reserved advertising card checkout lookup failed:", error);
    return fail(res, status, status === 500 ? "The reserved card checkout could not be retrieved." : error.message);
  }
});

// The old client-side Flutterwave modal flow created a local checkout and then
// charged from the browser. It is disabled so no new checkout can lack server
// transfer verification data. Existing references remain recoverable.
router.post("/card/initialize", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const campaignId = String(req.body?.campaignId || "");
    const packageId = String(req.body?.packageId || "");
    const txRef = String(req.body?.txRef || "");
    const selected = fixedPackage(packageId);
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId) ||
        !/^[A-Za-z0-9_-]{12,150}$/.test(txRef)) {
      return fail(res, 400, "Valid campaign and checkout references are required.");
    }
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave is not configured on the server.");
    const db = firestoreProvider();
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const [campaignSnapshot, existingCheckout, lockSnapshot] = await Promise.all([
      campaignRef.get(),
      db.collection("advertisingPackageCheckouts").doc(txRef).get(),
      db.collection("advertisingPackageCheckoutLocks").doc(campaignId).get(),
    ]);
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    validateCampaignPackage(campaign, selected, decoded.uid);
    if (campaign.status !== "awaiting_payment" || campaign.contentApproved !== true || campaign.paymentStatus !== "pending") {
      return fail(res, 409, "This campaign must pass administrator content review before payment.");
    }
    if (existingCheckout.exists) return fail(res, 409, "This checkout reference has already been used.");
    const checkout = {
      txRef, campaignId, packageId, userId: decoded.uid,
      customerEmail: String(record.email || "").trim().toLowerCase(),
      amount: Number(selected.usd), currency: "USD",
      gatewayAmount: Number(selected.usd), gatewayCurrency: "USD",
      packagePriceUsd: Number(selected.usd), paymentMethod: "card",
      paymentStatus: "pending", gateway: "flutterwave",
      checkoutProvider: "flutterwave_standard", createdAt: new Date(),
    };
    const checkoutRef = db.collection("advertisingPackageCheckouts").doc(txRef);
    const lockRef = db.collection("advertisingPackageCheckoutLocks").doc(campaignId);
    await db.runTransaction(async (transaction) => {
      const [currentCheckout, currentLock, currentCampaign] = await Promise.all([
        transaction.get(checkoutRef), transaction.get(lockRef), transaction.get(campaignRef),
      ]);
      if (currentCheckout.exists) throw new Error("This checkout reference has already been used.");
      if (!currentCampaign.exists || currentCampaign.data()?.advertiserId !== decoded.uid ||
          currentCampaign.data()?.paymentStatus !== "pending" || currentCampaign.data()?.status !== "awaiting_payment") {
        throw new Error("The campaign is no longer eligible for checkout.");
      }
      assertAdvertisingCheckoutLock(currentLock.exists ? currentLock.data() : null, checkout);
      transaction.create(checkoutRef, checkout);
      if (!currentLock.exists) transaction.create(lockRef, {
        txRef, campaignId, packageId, userId: decoded.uid,
        paymentStatus: "pending", paymentMethod: "card", createdAt: new Date(), updatedAt: new Date(),
      });
    });

    const appBaseUrl = String(process.env.INCLURA_APP_URL || "https://inclura-web.pages.dev").replace(/\/$/, "");
    // Keep the return URL free of query parameters. Flutterwave appends its own
    // status, tx_ref and transaction_id parameters, and the dashboard can match
    // the checkout from tx_ref without risking a malformed merged query string.
    const redirectUrl = new URL("/advertiser-dashboard", appBaseUrl);
    let providerResponse;
    let providerResult = {};
    try {
      providerResponse = await fetchImpl("https://api.flutterwave.com/v3/payments", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`,
          "Content-Type": "application/json", Accept: "application/json",
        },
        body: JSON.stringify({
          tx_ref: txRef, amount: Number(selected.usd), currency: "USD",
          redirect_url: redirectUrl.toString(),
          customer: {
            email: checkout.customerEmail,
            name: String(record.displayName || record.email || "Inclura Advertiser"),
          },
          payment_options: "card",
          customizations: { title: "Inclura Advertising", description: `Advertising package — ${packageId}` },
          configuration: { session_duration: 30, max_retry_attempt: 3 },
          meta: { campaignId, packageId, product: "inclura_advertising" },
        }),
      });
      providerResult = await providerResponse.json().catch(() => ({}));
    } catch (providerError) {
      console.error("Flutterwave hosted card checkout request failed:", providerError?.message || providerError);
    }
    const hostedLink = String(providerResult?.data?.link || "");
    let hostedUrl;
    try { hostedUrl = new URL(hostedLink); } catch { hostedUrl = null; }
    if (!providerResponse?.ok || providerResult.status !== "success" ||
        hostedUrl?.protocol !== "https:" || hostedUrl?.hostname !== "checkout.flutterwave.com") {
      await checkoutRef.set({
        paymentStatus: "initialization_failed", initializationFailedAt: new Date(),
        initializationFailureReason: "flutterwave_hosted_checkout_not_created",
      }, { merge: true });
      return fail(res, 502, "Flutterwave did not return a valid hosted checkout link. No payment was completed; the checkout reservation remains protected.");
    }
    await checkoutRef.set({
      hostedCheckoutUrl: hostedUrl.toString(), hostedCheckoutCreatedAt: new Date(),
      paymentStatus: "pending",
    }, { merge: true });
    return res.status(200).json({
      success: true, txRef, campaignId, packageId,
      amount: Number(selected.usd), currency: "USD",
      paymentMethod: "card", provider: "Flutterwave",
      checkoutUrl: hostedUrl.toString(),
      message: "Flutterwave hosted checkout created. Continue to Flutterwave to complete payment.",
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising card checkout initialization failed:", error);
    return fail(res, status, status === 500 ? "Flutterwave card checkout could not be initialized." : error.message);
  }
});


router.post("/initialize", limitPaymentVerification, async (req, res) => {
  try {
    await verifiedUser(req);
    return fail(res, 410, "Client-side Flutterwave checkout is no longer available. Use the Nigerian bank-transfer checkout.");
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Disabled advertising checkout route failed closed:", error);
    return fail(res, status, status === 500 ? "Advertising checkout is not available." : error.message);
  }
});


router.post("/reconcile-checkouts", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded } = await verifiedUser(req);
    const campaignId = String(req.body?.campaignId || "");
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId)) {
      return fail(res, 400, "A valid campaign reference is required.");
    }
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave verification is not configured on the server.");
    const db = firestoreProvider();
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const [campaignSnapshot, checkoutQuery, lockSnapshot] = await Promise.all([
      campaignRef.get(),
      db.collection("advertisingPackageCheckouts").where("campaignId", "==", campaignId).get(),
      db.collection("advertisingPackageCheckoutLocks").doc(campaignId).get(),
    ]);
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    if (campaign.advertiserId !== decoded.uid) return fail(res, 403, "This campaign belongs to another advertiser.");
    if (campaign.paymentStatus === "paid" || campaign.status === "approved") {
      return fail(res, 409, "This campaign already has a payment decision. Reconciliation made no changes.");
    }
    const allCampaignCheckouts = (checkoutQuery.docs || []).map((doc) => ({ id: doc.id, data: doc.data() || {} }));
    const checkoutsByReference = new Map(
      allCampaignCheckouts
        .filter(({ data }) => ["pending", "initialization_failed"].includes(
          String(data.paymentStatus || data.status || "").toLowerCase(),
        ))
        .map((entry) => [entry.id, entry]),
    );

    // The pending lock is the authoritative reservation. Always reconcile its
    // reference even if its checkout document has a stale/terminal local status,
    // or if the checkout document is missing after an interrupted write.
    const activeLock = lockSnapshot.exists ? (lockSnapshot.data() || {}) : null;
    const lockedTxRef = String(activeLock?.txRef || "");
    if (activeLock && lockedTxRef && !checkoutsByReference.has(lockedTxRef)) {
      const lockedCheckout = allCampaignCheckouts.find(({ id }) => id === lockedTxRef);
      checkoutsByReference.set(lockedTxRef, lockedCheckout
        ? { ...lockedCheckout, recordMissing: false }
        : { id: lockedTxRef, data: activeLock, recordMissing: true });
    }
    const checkouts = [...checkoutsByReference.values()];
    const hasUnaccountedPending = checkouts.some(({ id, data, recordMissing }) =>
      recordMissing || data.userId !== decoded.uid || data.campaignId !== campaignId || data.txRef !== id ||
      !data.gateway || data.gateway === "other");
    if (!checkouts.length) return res.status(200).json({
      success: true, reconciled: false, lockRetained: lockSnapshot.exists,
      message: "No eligible pending checkout records were found. No payment or campaign data was changed.",
    });

    const lookupNow = new Date();
    const outcomes = await Promise.all(checkouts.map(async ({ id, data, recordMissing }) => {
      if (recordMissing) {
        return { txRef: id, outcome: "unknown", reasonCode: "checkout_record_missing" };
      }
      if (data.userId !== decoded.uid || data.campaignId !== campaignId || data.txRef !== id ||
          !data.gateway || data.gateway === "other") {
        return { txRef: id, outcome: "unknown", reasonCode: "checkout_record_mismatch" };
      }
      const outcome = await lookupFlutterwaveCheckoutOutcome({
        fetchImpl, txRef: id, checkout: data, lockedTxRef, now: lookupNow,
      });
      const transferExpiry = checkoutTemporaryTransferExpiry(data);
      const transferExpired = Boolean(transferExpiry && transferExpiry.getTime() <= lookupNow.getTime());
      return transferExpired
        ? { ...outcome, transferExpired: true, transferExpiredAt: transferExpiry.toISOString() }
        : outcome;
    }));

    // Return a safe provenance record for every reference. This identifies the
    // exact Firestore source and lookup method without exposing credentials.
    const diagnosticOutcomes = outcomes.map((item, index) => {
      const checkout = checkouts[index];
      const recordMissing = checkout.recordMissing === true;
      const recordMismatch = item.reasonCode === "checkout_record_mismatch";
      return {
        ...item,
        sourceCollection: "advertisingPackageCheckouts",
        checkoutDocumentId: checkout.id,
        checkoutDocumentExists: !recordMissing,
        campaignId,
        activeLockReferenceMatches: Boolean(lockedTxRef && lockedTxRef === checkout.id),
        providerLookupEndpoint: item.providerLookupEndpoint || (recordMissing || recordMismatch ? null : "verify_by_reference"),
      };
    });

    const hasSuccessful = diagnosticOutcomes.some((item) => item.outcome === "successful");
    const allResolved = !hasUnaccountedPending && diagnosticOutcomes.length === checkouts.length &&
      diagnosticOutcomes.every((item) => item.outcome === "terminal_failed" || item.outcome === "legacy_client_checkout_uninitialized");
    const now = new Date();
    let lockReleased = false;
    await db.runTransaction(async (transaction) => {
      lockReleased = false;
      const refs = checkouts.map(({ id }) => db.collection("advertisingPackageCheckouts").doc(id));
      const lockRef = db.collection("advertisingPackageCheckoutLocks").doc(campaignId);
      const [currentCampaign, ...currentRecords] = await Promise.all([
        transaction.get(campaignRef), ...refs.map((ref) => transaction.get(ref)),
      ]);
      const currentLock = await transaction.get(lockRef);
      if (!currentCampaign.exists || currentCampaign.data()?.advertiserId !== decoded.uid ||
          currentCampaign.data()?.paymentStatus === "paid" || !currentLock.exists) return;
      const lock = currentLock.data() || {};
      const matching = diagnosticOutcomes.filter((item) => item.outcome === "terminal_failed");
      for (const item of matching) {
        const index = checkouts.findIndex((entry) => entry.id === item.txRef);
        const snapshot = currentRecords[index];
        if (snapshot?.exists && ["pending", "initialization_failed"].includes(String(snapshot.data()?.paymentStatus || snapshot.data()?.status || "").toLowerCase())) {
          transaction.set(refs[index], {
            paymentStatus: "failed",
            ...retirementAuditFields(item, now, {
              ...(item.transferExpired ? { transferExpiredAt: new Date(item.transferExpiredAt) } : {}),
              retirementReason: item.retirementReason ||
                (item.transferExpired ? "temporary_transfer_account_expired" : "provider_confirmed_failed"),
            }),
          }, { merge: true });
        }
      }
      const legacyRetired = diagnosticOutcomes.filter((item) => item.outcome === "legacy_client_checkout_uninitialized");
      for (const item of legacyRetired) {
        const index = checkouts.findIndex((entry) => entry.id === item.txRef);
        const snapshot = currentRecords[index];
        if (snapshot?.exists && ["pending", "initialization_failed"].includes(String(snapshot.data()?.paymentStatus || snapshot.data()?.status || "").toLowerCase())) {
          transaction.set(refs[index], {
            paymentStatus: "void",
            reconciliationStatus: "legacy_client_checkout_no_provider_transaction",
            providerPaymentStatus: "not_found",
            providerLookupHttpStatus: item.httpStatus,
            ...(item.providerMessage ? { providerLookupMessage: item.providerMessage } : {}),
            retirementReason: "legacy_client_checkout_without_transfer_details",
            lateSettlementWatch: true,
            retiredAt: now, reconciledAt: now,
          }, { merge: true });
        }
      }
      if (allResolved && !hasSuccessful && lock.paymentStatus === "pending" &&
          diagnosticOutcomes.some((item) => item.txRef === lock.txRef && item.outcome === "terminal_failed")) {
        transaction.delete(lockRef);
        transaction.set(campaignRef, { pendingBankTransferTxRef: null, checkoutReconciledAt: now, updatedAt: now }, { merge: true });
        lockReleased = true;
      }
    });
    const expiredOutcomes = diagnosticOutcomes.filter((item) => item.transferExpired);
    const expiredPending = expiredOutcomes.some((item) => item.outcome === "pending");
    const expiredTerminal = expiredOutcomes.some((item) => item.outcome === "terminal_failed");
    const expiredNoTransaction = diagnosticOutcomes.some((item) =>
      ["expired_transfer_no_transaction_after_grace", "expired_transfer_no_transaction_after_72h"].includes(item.retirementRule));
    const uninitializedNoTransaction = diagnosticOutcomes.some((item) =>
      ["uninitialized_bank_transfer_no_transaction_after_grace", "uninitialized_bank_transfer_no_transaction_after_24h"].includes(item.retirementRule));
    const otherNoTransaction = diagnosticOutcomes.some((item) =>
      ["card_initialization_failed_no_transaction", "card_session_abandoned_no_transaction",
        "legacy_active_checkout_no_transaction_after_grace", "card_initialization_failed_no_transaction_after_24h",
        "card_session_abandoned_no_transaction_after_24h", "legacy_active_checkout_no_transaction_after_24h"].includes(item.retirementRule));
    return res.status(200).json({
      success: true, reconciled: true, outcomes: diagnosticOutcomes, lockReleased,
      lockRetained: lockSnapshot.exists && !lockReleased,
      message: lockReleased
        ? expiredNoTransaction
          ? "The temporary transfer account expired. After the short safety window, Flutterwave's reference lookup and complete transaction search found no transaction. The unpaid reservation was released; the campaign remains unpaid. Request a fresh transfer quote."
          : uninitializedNoTransaction
            ? "The uninitialized checkout never received usable bank details. Flutterwave's reference lookup and complete transaction search found no transaction. The unpaid reservation was released; the campaign remains unpaid. Request a fresh transfer quote."
            : otherNoTransaction
              ? "Flutterwave's reference lookup and complete transaction search found no transaction after the safety window. The unpaid reservation was released and remains recorded for late-settlement review; the campaign remains unpaid."
              : expiredTerminal
              ? "The temporary transfer account expired and Flutterwave confirmed that the payment cannot settle. The unpaid reservation was released; the campaign remains unpaid. Request a fresh transfer quote."
              : "Flutterwave confirmed the reserved checkout failed and any older client checkout has no provider transaction. The unpaid reservation was released; the campaign remains unpaid."
        : expiredPending
          ? "The temporary transfer account expired, but Flutterwave still reports the payment as pending. The reservation remains protected; do not create another payment or transfer money."
          : expiredOutcomes.length
            ? "The temporary transfer account expired, but Flutterwave did not conclusively confirm that the old transfer cannot settle. The reservation remains protected; do not create another payment or transfer money."
            : "Flutterwave did not conclusively confirm every checkout as failed. The reservation remains protected; do not create another payment.",
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising checkout reconciliation failed:", error);
    return fail(res, status, status === 500 ? "Advertising checkout reconciliation could not be completed." : error.message);
  }
});

router.post("/recover", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const campaignId = String(req.body?.campaignId || "");
    const packageId = String(req.body?.packageId || "");
    const txRef = String(req.body?.txRef || "");
    const selected = fixedPackage(packageId);
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId) ||
        !/^[A-Za-z0-9_-]{12,150}$/.test(txRef)) {
      return fail(res, 400, "Valid campaign and checkout references are required.");
    }
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave verification is not configured on the server.");

    const db = firestoreProvider();
    const [campaignSnapshot, checkoutSnapshot] = await Promise.all([
      db.collection("advertisements").doc(campaignId).get(),
      db.collection("advertisingPackageCheckouts").doc(txRef).get(),
    ]);
    if (!campaignSnapshot.exists || !checkoutSnapshot.exists) {
      return fail(res, 404, "No matching advertiser checkout was found.");
    }
    const campaign = campaignSnapshot.data() || {};
    const checkout = checkoutSnapshot.data() || {};
    try {
      validateCampaignPackage(campaign, selected, decoded.uid);
    } catch (validationError) {
      return fail(res, validationError.status || 409, validationError.message);
    }
    if (campaign.status !== "awaiting_payment" || campaign.paymentStatus !== "pending" ||
        checkout.userId !== decoded.uid || checkout.campaignId !== campaignId ||
        checkout.packageId !== packageId || checkout.txRef !== txRef ||
        checkout.paymentStatus !== "pending" || Number(checkout.amount) !== Number(selected.usd) ||
        checkout.currency !== "USD" ||
        String(checkout.customerEmail || "").trim().toLowerCase() !== String(record.email || "").trim().toLowerCase()) {
      return fail(res, 409, "This checkout is not eligible for payment recovery.");
    }

    // Recover the transaction ID from the server-created reference when the browser
    // callback was lost. The lookup validates the transaction by ID and checks the
    // reference, amount, currency, customer email and NGN total. The normal /verify
    // route performs final verification and writes paid records atomically.
    const outcome = await lookupFlutterwaveCheckoutOutcome({ fetchImpl, txRef, checkout });
    if (outcome.outcome !== "successful" || !outcome.transactionId) {
      return fail(res, 409, "No matching successful payment was found for this checkout. The campaign remains unpaid.");
    }

    return res.status(200).json({
      success: true,
      recovered: true,
      campaignId,
      packageId,
      txRef,
      transactionId: String(outcome.transactionId),
      message: "A matching successful Flutterwave transaction was found. Complete server verification to activate the campaign.",
    });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising package payment recovery failed:", error);
    return fail(res, status, status === 500 ? "The advertising payment could not be recovered." : error.message);
  }
});

router.post("/verify", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const campaignId = String(req.body?.campaignId || "");
    const packageId = String(req.body?.packageId || "");
    const txRef = String(req.body?.txRef || "");
    const transactionId = String(req.body?.transactionId || "");
    const selected = fixedPackage(packageId);
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId) ||
        !/^[A-Za-z0-9_-]{12,150}$/.test(txRef) || !/^\d{1,30}$/.test(transactionId)) {
      return fail(res, 400, "Valid campaign, checkout and Flutterwave transaction references are required.");
    }
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave verification is not configured on the server.");
    const db = firestoreProvider();
    const checkoutRef = db.collection("advertisingPackageCheckouts").doc(txRef);
    const checkoutLockRef = db.collection("advertisingPackageCheckoutLocks").doc(campaignId);
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const checkoutSnapshot = await checkoutRef.get();
    if (!checkoutSnapshot.exists) return fail(res, 404, "No server-created checkout matches this reference.");
    const checkout = checkoutSnapshot.data();
    if (checkout.userId !== decoded.uid || checkout.campaignId !== campaignId || checkout.packageId !== packageId ||
        Number(checkout.amount) !== Number(selected.usd) || checkout.currency !== "USD" ||
        String(checkout.customerEmail || "").trim().toLowerCase() !== String(record.email || "").trim().toLowerCase()) {
      return fail(res, 403, "The checkout does not match this account and package.");
    }
    const initialCampaignSnapshot = await db.collection("advertisements").doc(campaignId).get();
    if (!initialCampaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const initialCampaign = initialCampaignSnapshot.data() || {};
    try {
      validateCampaignPackage(initialCampaign, selected, decoded.uid);
    } catch (validationError) {
      return fail(res, validationError.status || 409, validationError.message);
    }
    const replayOfSamePayment = initialCampaign.paymentStatus === "paid" &&
      String(initialCampaign.paymentId || "") === transactionId &&
      String(initialCampaign.paymentReference || "") === txRef;
    const retiredCheckout = Boolean(checkout.retiredAt || checkout.retirementRule ||
      ["failed", "void"].includes(String(checkout.paymentStatus || "").toLowerCase()));
    if (!replayOfSamePayment && !retiredCheckout &&
        (initialCampaign.status !== "awaiting_payment" || initialCampaign.contentApproved !== true || initialCampaign.paymentStatus !== "pending")) {
      return fail(res, 409, "The campaign must be cleared by an administrator before payment can be confirmed.");
    }

    const response = await fetchImpl(`https://api.flutterwave.com/v3/transactions/${transactionId}/verify`, {
      headers: { Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`, Accept: "application/json" },
    });
    const verification = await response.json().catch(() => ({}));
    const payment = verification.data || {};
    const accountEmail = String(record.email || "").trim().toLowerCase();
    const paidEmail = String(payment.customer?.email || "").trim().toLowerCase();
    if (!response.ok || verification.status !== "success" || String(payment.id) !== transactionId ||
        payment.status !== "successful" || payment.tx_ref !== txRef ||
        String(payment.currency || "").toUpperCase() !== String(checkout.gatewayCurrency || "USD").toUpperCase() ||
        !Number.isFinite(Number(payment.amount)) || Math.abs(Number(payment.amount) - Number(checkout.gatewayAmount ?? selected.usd)) > 0.01 ||
        (checkout.gatewayCurrency === "NGN" && Math.abs(Number(payment.charged_amount ?? payment.amount) - Number(checkout.totalAmountNgn)) > 1) ||
        !accountEmail || paidEmail !== accountEmail) {
      return fail(res, 402, "Flutterwave could not verify a matching payment for this package.");
    }

    const paymentRef = db.collection("advertisingPackagePayments").doc(transactionId);
    const now = new Date();
    const settlement = await settleVerifiedAdvertisingPayment({
      db, checkoutRef, checkout, campaignRef, campaignId, checkoutLockRef, paymentRef,
      transactionId, txRef, packageId, userId: decoded.uid,
      packagePriceUsd: Number(selected.usd), payment, now,
    });
    if (settlement?.latePayment) {
      return fail(res, 409, "This payment belongs to a retired checkout reference. It was recorded for review, and the campaign or its single receipt did not change. Do not pay again; contact Inclura support.");
    }

    // The payment transaction is the source of truth. Synchronize the separate
    // query projection only after that transaction commits. A retry of this
    // endpoint is idempotent and can safely repair a failed projection write.
    try {
      await syncCampaignDeliveryProjection({ db, campaignId, now });
    } catch (projectionError) {
      console.error("Paid advertising campaign projection sync failed:", projectionError?.message || projectionError);
      return fail(res, 503, "Payment was verified, but campaign delivery setup is still syncing. Retry payment verification shortly; do not pay again.");
    }
    return res.status(200).json({ success: true, verified: true, transactionId, campaignId, deliveryProjectionSynced: true, message: "Advertising package payment confirmed. Your cleared campaign is now scheduled for delivery." });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising package payment verification failed:", error);
    return fail(res, status, status === 500 ? "Advertising package payment could not be verified." : error.message);
  }
});


router.get("/receipt/:campaignId", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const campaignId = String(req.params?.campaignId || "");
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId)) {
      return fail(res, 400, "A valid campaign reference is required.");
    }

    const db = firestoreProvider();
    const campaignSnapshot = await db.collection("advertisements").doc(campaignId).get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    if (campaign.advertiserId !== decoded.uid) {
      return fail(res, 403, "This receipt belongs to another advertiser.");
    }
    const transactionId = String(campaign.paymentId || "");
    const txRef = String(campaign.paymentReference || "");
    if (campaign.paymentStatus !== "paid" ||
        !/^\d{1,30}$/.test(transactionId) || !/^[A-Za-z0-9_-]{12,150}$/.test(txRef)) {
      return fail(res, 409, "A verified successful payment is required before a receipt can be issued.");
    }

    const [paymentSnapshot, checkoutSnapshot, lockSnapshot] = await Promise.all([
      db.collection("advertisingPackagePayments").doc(transactionId).get(),
      db.collection("advertisingPackageCheckouts").doc(txRef).get(),
      db.collection("advertisingPackageCheckoutLocks").doc(campaignId).get(),
    ]);
    if (!paymentSnapshot.exists || !checkoutSnapshot.exists || !lockSnapshot.exists) {
      return fail(res, 409, "The verified payment record is incomplete. Contact Inclura support.");
    }

    const receipt = buildVerifiedAdvertisingReceipt({
      campaign,
      payment: paymentSnapshot.data() || {},
      checkout: checkoutSnapshot.data() || {},
      lock: lockSnapshot.data() || {},
      decoded,
      record,
      selected: fixedPackage(campaign.packageId),
      campaignId,
      transactionId,
      txRef,
    });

    return res.status(200).json({ success: true, receipt });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising package receipt retrieval failed:", error);
    return fail(res, status, status === 500 ? "The advertising payment receipt could not be retrieved." : error.message);
  }
});

  return router;
}

const router = createAdvertisingPackageRouter();
export default router;
