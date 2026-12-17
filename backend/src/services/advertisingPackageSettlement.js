import { assertAdvertisingCheckoutLock } from "./advertisingPackageCheckoutLock.js";

// Keep provider error text short and printable before it leaves the server.
export function sanitizeProviderMessage(value, maxLength = 160) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, Math.max(0, maxLength));
}

export function extractFlutterwaveProviderMessage(lookup) {
  return sanitizeProviderMessage(
    lookup?.message || lookup?.error?.message || lookup?.data?.message || ""
  );
}

// Flutterwave answers verify_by_reference with HTTP 400/404 and this message
// when no transaction exists for the reference. That is not proof of failure:
// the customer may still have paid to a reference from another environment, or
// the provider record may be delayed. Callers must keep the checkout locked.
export function isFlutterwaveReferenceNotFound({ httpStatus, lookup }) {
  if (Number(httpStatus) === 404) return true;
  const message = extractFlutterwaveProviderMessage(lookup).toLowerCase();
  return /no transaction (was )?found|transaction (was )?not found|reference (was )?not found|does not exist/.test(message);
}

// The older advertiser checkout flow created a local USD checkout document and
// then opened the client-side Flutterwave modal. It never persisted transfer
// authorization data or a server-side provider transaction ID. Such records
// can only be retired after an independent provider lookup and a minimum age,
// and never when they own the active campaign reservation.
// Both the reference lookup and transaction-list check must agree.
export const LEGACY_CLIENT_CHECKOUT_MIN_AGE_MS = 24 * 60 * 60 * 1000;

export function isLegacyClientCheckoutWithoutProviderData(checkout) {
  if (!checkout || typeof checkout !== "object") return false;
  return checkout.gateway === "flutterwave" &&
    String(checkout.currency || "").toUpperCase() === "USD" &&
    Number.isFinite(Number(checkout.amount)) && Number(checkout.amount) > 0 &&
    !checkout.paymentMethod &&
    !checkout.transfer && !checkout.transferInitializedAt &&
    !checkout.initializationFailedAt &&
    !checkout.transactionId && !checkout.paidAt && !checkout.verifiedByServer &&
    !checkout.quoteId && checkout.gatewayAmount === undefined &&
    checkout.gatewayCurrency === undefined && checkout.totalAmountNgn === undefined;
}

export function legacyClientCheckoutCreatedAt(checkout) {
  const createdAt = checkout?.createdAt;
  const date = createdAt?.toDate ? createdAt.toDate() : new Date(createdAt);
  return Number.isFinite(date.getTime()) ? date : null;
}

// Flutterwave temporary transfer accounts include an expiration timestamp.
// A passed timestamp is only a trigger for provider verification; it is never
// proof that the payment failed or that the checkout lock can be released.
export const TEMPORARY_TRANSFER_DEFAULT_VALIDITY_MS = 60 * 60 * 1000;
export const EXPIRED_TRANSFER_RETIREMENT_GRACE_MS = 10 * 60 * 1000;
export const UNINITIALIZED_CHECKOUT_RETIREMENT_GRACE_MS = 10 * 60 * 1000;
export const CARD_HOSTED_SESSION_DURATION_MS = 30 * 60 * 1000;
export const CARD_SESSION_RETIREMENT_GRACE_MS = 2 * 60 * 1000;

function expiryDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return expiryDate(value.toDate());
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Flutterwave's bank-transfer response has no timezone in its expiration
    // value. Treat it as WAT (UTC+1), not the server's local timezone.
    const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(trimmed);
    if (naive) {
      const date = new Date(`${naive[1]}T${naive[2]}+01:00`);
      return Number.isFinite(date.getTime()) ? date : null;
    }
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function temporaryTransferExpiry(transfer) {
  return expiryDate(transfer?.expiresAt);
}

// Older checkouts may not have stored account_expiration. Dynamic temporary
// accounts expire one hour after creation by Flutterwave's documented default.
// Use that only as a verification trigger; the provider still decides release.
export function checkoutTemporaryTransferExpiry(checkout) {
  const explicit = temporaryTransferExpiry(checkout?.transfer);
  if (explicit) return explicit;
  if (!checkout?.transfer) return null;
  const base = expiryDate(checkout.transferInitializedAt) || expiryDate(checkout.createdAt);
  return base ? new Date(base.getTime() + TEMPORARY_TRANSFER_DEFAULT_VALIDITY_MS) : null;
}

export function isTemporaryTransferExpired(checkout, now = new Date()) {
  const expiry = checkoutTemporaryTransferExpiry(checkout);
  return Boolean(expiry && expiry.getTime() <= now.getTime());
}

export function hasUsableBankTransferDetails(checkout) {
  const transfer = checkout?.transfer;
  return Boolean(transfer &&
    /^\d{8,20}$/.test(String(transfer.accountNumber || "")) &&
    String(transfer.bank || "").trim() &&
    Number.isFinite(Number(transfer.amountNgn)) &&
    Math.abs(Number(transfer.amountNgn) - Number(checkout.totalAmountNgn)) <= 1);
}

export function cardHostedSessionEndsAt(checkout) {
  const hostedAt = legacyClientCheckoutCreatedAt({ createdAt: checkout?.hostedCheckoutCreatedAt });
  const base = hostedAt || legacyClientCheckoutCreatedAt(checkout);
  return base ? new Date(base.getTime() + CARD_HOSTED_SESSION_DURATION_MS) : null;
}

/**
 * Decide whether a complete empty provider lookup can retire a pending local
 * checkout. A complete empty lookup is required. Time alone never retires a
 * checkout: the caller first gets an authoritative empty result from both
 * Flutterwave endpoints. Retired references stay in Firestore for late-
 * settlement monitoring.
 */
export function noTransactionRetirementDecision({
  checkout, activeLock, now = new Date(), confirmedEmpty, cardSessionClosed = false,
}) {
  if (!checkout || !confirmedEmpty) return null;
  const created = legacyClientCheckoutCreatedAt(checkout);
  const at = (base, ms) => (base ? new Date(base.getTime() + ms) : null);
  const result = (rule, eligibleAt, retirementReason = null) => {
    if (!eligibleAt) return null;
    const base = {
      retirementRule: rule,
      retirementEligibleAt: eligibleAt.toISOString(),
      reasonCode: "provider_reference_not_found",
      providerTransactionListConfirmedEmpty: true,
    };
    if (now.getTime() < eligibleAt.getTime()) {
      return { ...base, outcome: "unknown", eligible: false };
    }
    if (rule === "legacy_client_checkout_without_transfer_details") {
      return { ...base, outcome: "legacy_client_checkout_uninitialized", eligible: true, providerPaymentStatus: "not_found" };
    }
    return {
      ...base, outcome: "terminal_failed", eligible: true,
      providerStatus: "not_found", providerPaymentStatus: "not_found",
      retirementReason: retirementReason || "provider_reference_not_found_after_grace",
    };
  };

  if (isLegacyClientCheckoutWithoutProviderData(checkout)) {
    const eligibleAt = at(created, UNINITIALIZED_CHECKOUT_RETIREMENT_GRACE_MS);
    if (activeLock) {
      return result("legacy_active_checkout_no_transaction_after_grace", eligibleAt,
        "legacy_active_checkout_no_provider_transaction");
    }
    return result("legacy_client_checkout_without_transfer_details", eligibleAt,
      "legacy_client_checkout_without_transfer_details");
  }

  if (checkout.paymentMethod === "bank_transfer") {
    const expiry = checkoutTemporaryTransferExpiry(checkout);
    if (hasUsableBankTransferDetails(checkout) && expiry) {
      return result("expired_transfer_no_transaction_after_grace",
        at(expiry, EXPIRED_TRANSFER_RETIREMENT_GRACE_MS),
        "temporary_transfer_account_expired_no_provider_transaction");
    }
    const failedAt = legacyClientCheckoutCreatedAt({ createdAt: checkout.initializationFailedAt });
    const base = created || failedAt || legacyClientCheckoutCreatedAt({ createdAt: checkout.transferInitializedAt });
    return result("uninitialized_bank_transfer_no_transaction_after_grace",
      at(base, UNINITIALIZED_CHECKOUT_RETIREMENT_GRACE_MS),
      "uninitialized_bank_transfer_checkout_no_provider_transaction");
  }

  if (checkout.paymentMethod === "card" || checkout.checkoutProvider === "flutterwave_standard") {
    const hostedAt = legacyClientCheckoutCreatedAt({ createdAt: checkout.hostedCheckoutCreatedAt });
    const hostedUrl = String(checkout.hostedCheckoutUrl || "");
    if (!hostedUrl) {
      const failedAt = legacyClientCheckoutCreatedAt({ createdAt: checkout.initializationFailedAt });
      const base = failedAt || created || hostedAt;
      const immediateAt = base && base.getTime() <= now.getTime() ? base : now;
      return result("card_initialization_failed_no_transaction", immediateAt,
        "card_initialization_failed_no_provider_transaction");
    }
    if (cardSessionClosed) {
      const base = hostedAt || created;
      const immediateAt = base && base.getTime() <= now.getTime() ? base : now;
      return result("card_session_abandoned_no_transaction", immediateAt,
        "card_session_closed_no_provider_transaction");
    }
    const sessionEnd = cardHostedSessionEndsAt(checkout);
    return result("card_session_abandoned_no_transaction",
      sessionEnd ? new Date(sessionEnd.getTime() + CARD_SESSION_RETIREMENT_GRACE_MS) : null,
      "card_session_abandoned_no_provider_transaction");
  }

  return null;
}

export function isVerifiedFlutterwavePaymentForCheckout({
  responseOk, verification, payment, checkout, expectedAmount, expectedCurrency,
  expectedEmail, expectedUid,
}) {
  if (!responseOk || verification?.status !== "success" || !payment || !checkout) return false;
  const accountEmail = String(expectedEmail || "").trim().toLowerCase();
  const paidEmail = String(payment.customer?.email || "").trim().toLowerCase();
  const currency = String(expectedCurrency || "").toUpperCase();
  return /^\d{1,30}$/.test(String(payment.id || "")) &&
    payment.status === "successful" &&
    payment.tx_ref === checkout.txRef &&
    String(payment.currency || "").toUpperCase() === currency &&
    Number.isFinite(Number(payment.amount)) &&
    Math.abs(Number(payment.amount) - Number(expectedAmount)) <= 0.01 &&
    (currency !== "NGN" ||
      Math.abs(Number(payment.charged_amount ?? payment.amount) - Number(checkout.totalAmountNgn)) <= 1) &&
    Boolean(accountEmail) && paidEmail === accountEmail &&
    (!expectedUid || checkout.userId === expectedUid);
}

/**
 * Atomically apply a server-verified Flutterwave payment to the checkout,
 * campaign and protected lock. A replay of the same transaction is idempotent
 * and must never re-activate a campaign that an administrator later paused or
 * reject a different transaction for an already-paid campaign.
 */
export async function settleVerifiedAdvertisingPayment({
  db, checkoutRef, checkout, campaignRef, campaignId, checkoutLockRef, paymentRef,
  transactionId, txRef, packageId, userId, packagePriceUsd, payment, now = new Date(),
}) {
  return db.runTransaction(async (transaction) => {
    const [currentCheckout, currentCampaign, existingPayment, lockSnapshot] = await Promise.all([
      transaction.get(checkoutRef), transaction.get(campaignRef),
      transaction.get(paymentRef), transaction.get(checkoutLockRef),
    ]);
    if (!currentCheckout.exists || !currentCampaign.exists) {
      throw new Error("The checkout or campaign no longer exists.");
    }
    const current = currentCheckout.data() || {};
    const campaign = currentCampaign.data() || {};
    const samePaymentReplay = campaign.paymentStatus === "paid" &&
      String(campaign.paymentId || "") === String(transactionId) &&
      String(campaign.paymentReference || "") === String(txRef);
    const lock = lockSnapshot.exists ? lockSnapshot.data() : null;
    const lockMatches = Boolean(lock && lock.txRef === current.txRef &&
      lock.campaignId === current.campaignId && lock.packageId === current.packageId &&
      lock.userId === current.userId);
    const expectedCurrency = String(current.gatewayCurrency || current.currency || "").toUpperCase();
    const paidCurrency = String(payment?.currency || "").toUpperCase();
    const expectedEmail = String(current.customerEmail || "").trim().toLowerCase();
    const paidEmail = String(payment?.customer?.email || "").trim().toLowerCase();
    const expectedGatewayAmount = Number(current.gatewayAmount ?? current.amount);
    const paidAmount = Number(payment?.amount);
    const chargedAmount = Number(payment?.charged_amount ?? payment?.amount);
    const expectedTotalNgn = Number(current.totalAmountNgn);
    const paymentMatches = /^\d{1,30}$/.test(String(payment?.id || "")) &&
      String(payment.id) === String(transactionId) &&
      payment?.status === "successful" &&
      payment?.tx_ref === txRef &&
      Boolean(expectedCurrency) && paidCurrency === expectedCurrency &&
      Number.isFinite(paidAmount) && Number.isFinite(expectedGatewayAmount) &&
      Math.abs(paidAmount - expectedGatewayAmount) <= 0.01 &&
      (expectedCurrency !== "NGN" ||
        (Number.isFinite(expectedTotalNgn) && Number.isFinite(chargedAmount) &&
          Math.abs(chargedAmount - expectedTotalNgn) <= 1)) &&
      Boolean(expectedEmail) && paidEmail === expectedEmail;
    if (!paymentMatches) {
      const error = new Error("The verified payment does not match the server-created checkout.");
      error.status = 409;
      throw error;
    }
    const retiredCheckout = Boolean(current.retiredAt || current.retirementRule ||
      ["failed", "void"].includes(String(current.paymentStatus || "").toLowerCase()));
    const identityMatches = current.userId === userId && current.campaignId === campaignId &&
      current.packageId === packageId && current.txRef === txRef &&
      Number(current.amount) === Number(packagePriceUsd) &&
      campaign.advertiserId === userId && campaign.packageId === packageId &&
      current.gateway === "flutterwave";
    if (!identityMatches) {
      const error = new Error("The campaign or checkout changed before payment confirmation.");
      error.status = 409;
      throw error;
    }

    // A retired reference can still receive a late Flutterwave settlement.
    // Record it for support review and never change a paid campaign, an active
    // replacement lock, or its single receipt.
    if (retiredCheckout && !samePaymentReplay &&
        (campaign.paymentStatus === "paid" || (lock && !lockMatches))) {
      const latePaymentRef = db.collection("advertisingPackageLatePayments").doc(String(transactionId));
      const priorLate = await transaction.get(latePaymentRef);
      const prior = priorLate.exists ? (priorLate.data() || {}) : null;
      const priorMatches = !prior || (prior.userId === userId && prior.campaignId === campaignId &&
        prior.txRef === txRef && String(prior.transactionId) === String(transactionId) &&
        prior.paymentStatus === "paid_requires_review" && prior.verifiedByServer === true);
      if (!priorMatches) {
        const error = new Error("This late transaction is already associated with another payment.");
        error.status = 409;
        throw error;
      }
      if (!prior) {
        transaction.create(latePaymentRef, {
          userId, campaignId, packageId, txRef, transactionId,
          amount: paidAmount, currency: paidCurrency,
          gateway: "flutterwave", paymentStatus: "paid_requires_review",
          verifiedByServer: true,
          reason: campaign.paymentStatus === "paid"
            ? "late_payment_after_campaign_paid"
            : "late_payment_while_replacement_checkout_reserved",
          campaignPaymentReference: campaign.paymentReference || null,
          campaignPaymentId: campaign.paymentId || null,
          recordedAt: now, updatedAt: now,
        });
      }
      if (!current.lateSettlementTransactionId) {
        transaction.set(checkoutRef, {
          lateSettlementTransactionId: String(transactionId),
          lateSettlementDetectedAt: now,
          lateSettlementRequiresReview: true,
        }, { merge: true });
      }
      return { replay: Boolean(prior), latePayment: true, requiresReview: true };
    }

    assertAdvertisingCheckoutLock(lock, current, {
      allowPaidReplay: samePaymentReplay, transactionId,
    });
    if (!samePaymentReplay &&
        (campaign.status !== "awaiting_payment" || campaign.contentApproved !== true ||
          campaign.paymentStatus !== "pending")) {
      const error = new Error("The campaign or checkout changed before payment confirmation.");
      error.status = 409;
      throw error;
    }
    if (existingPayment.exists) {
      const prior = existingPayment.data() || {};
      const priorMatches = prior.userId === userId && prior.campaignId === campaignId &&
        prior.packageId === packageId && prior.txRef === txRef &&
        String(prior.transactionId || "") === String(transactionId) &&
        prior.paymentStatus === "paid" && prior.verifiedByServer === true &&
        String(prior.currency || "").toUpperCase() === paidCurrency &&
        Math.abs(Number(prior.amount) - paidAmount) <= 0.01;
      if (!priorMatches) {
        const error = new Error("This transaction is already associated with another payment.");
        error.status = 409;
        throw error;
      }
    } else {
      transaction.create(paymentRef, {
        userId, campaignId, packageId, txRef, transactionId,
        amount: Number(payment.amount), currency: String(payment.currency || "USD").toUpperCase(),
        transactionId, paymentMethod: checkout.paymentMethod || "card",
        packagePriceUsd: Number(packagePriceUsd), fxRate: checkout.fxRate || null,
        baseAmountNgn: checkout.gatewayCurrency === "NGN" ? Number(checkout.gatewayAmount) : null,
        providerFeeNgn: checkout.providerFeeNgn || 0, totalAmountNgn: checkout.totalAmountNgn || null,
        paymentStatus: "paid", gateway: "flutterwave",
        verifiedByServer: true, createdAt: now, paidAt: now,
      });
    }

    if (!samePaymentReplay) {
      const requestedStart = campaign.startAt?.toDate ? campaign.startAt.toDate() : new Date(campaign.startAt);
      const deliveryStart = requestedStart > now ? requestedStart : now;
      const requestedEnd = campaign.endAt?.toDate ? campaign.endAt.toDate() : new Date(campaign.endAt);
      const deliveryEnd = new Date(deliveryStart.getTime() + Number(campaign.packageDurationDays) * 24 * 60 * 60 * 1000);
      transaction.set(campaignRef, {
        status: "approved", contentApproved: true, approvedAt: now,
        startAt: deliveryStart, endAt: deliveryEnd,
        paymentStatus: "paid", paymentId: transactionId, paymentReference: txRef,
        packagePriceUsd: Number(packagePriceUsd), pendingBankTransferTxRef: null,
        paymentCurrency: String(payment.currency || "USD").toUpperCase(),
        paymentAmount: Number(payment.amount), paymentMethod: checkout.paymentMethod || "card",
        paymentFxRate: checkout.fxRate || null,
        paymentBaseAmountNgn: checkout.gatewayCurrency === "NGN" ? Number(checkout.gatewayAmount) : null,
        paymentProviderFeeNgn: checkout.providerFeeNgn || 0, paymentTotalNgn: checkout.totalAmountNgn || null,
        paidAt: now, updatedAt: now,
      }, { merge: true });
    }

    // Repair the paid checkout/lock only when needed. Do not overwrite paidAt
    // timestamps on an idempotent replay.
    if (current.paymentStatus !== "paid" || String(current.transactionId || "") !== String(transactionId)) {
      transaction.set(checkoutRef, {
        paymentStatus: "paid", transactionId, verifiedByServer: true,
        paidAt: current.paidAt || now,
      }, { merge: true });
    }
    if (!lockSnapshot.exists || lock.paymentStatus !== "paid" ||
        String(lock.transactionId || "") !== String(transactionId)) {
      transaction.set(checkoutLockRef, {
        txRef, campaignId, packageId, userId,
        paymentStatus: "paid", transactionId,
        paidAt: lockSnapshot.exists ? (lock.paidAt || now) : now, updatedAt: now,
      }, { merge: true });
    }
    return { replay: samePaymentReplay };
  });
}
