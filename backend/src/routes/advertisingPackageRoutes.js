import express from "express";
import { auth, firestore } from "../config/firebaseAdmin.js";
import { limitPaymentVerification } from "../middleware/passkeyRateLimit.js";
import advertising from "../../../src/config/pricing/advertising.js";
import { assertAdvertisingCheckoutLock } from "../services/advertisingPackageCheckoutLock.js";
import { normalizeAdvertisingLocation } from "../services/advertisingLocation.js";
import { buildVerifiedAdvertisingReceipt } from "../services/advertisingPackageReceipt.js";
import { getRecoverableFlutterwaveTransaction } from "../services/advertisingPackageRecovery.js";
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

router.post("/initialize", limitPaymentVerification, async (req, res) => {
  try {
    const { decoded, record } = await verifiedUser(req);
    const packageId = String(req.body?.packageId || "");
    const campaignId = String(req.body?.campaignId || "");
    const txRef = String(req.body?.txRef || "");
    const selected = fixedPackage(packageId);
    if (!/^[A-Za-z0-9_-]{10,150}$/.test(campaignId) || !/^[A-Za-z0-9_-]{12,150}$/.test(txRef)) {
      return fail(res, 400, "A valid campaign and checkout reference are required.");
    }
    if (!process.env.FLW_SECRET_KEY) return fail(res, 503, "Flutterwave is not configured on the server.");
    const db = firestoreProvider();
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const campaignSnapshot = await campaignRef.get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    try {
      validateCampaignPackage(campaign, selected, decoded.uid);
    } catch (validationError) {
      return fail(res, validationError.status || 409, validationError.message);
    }
    if (campaign.status !== "awaiting_payment" || campaign.contentApproved !== true || campaign.paymentStatus !== "pending") {
      return fail(res, 409, "This campaign must pass administrator content review before package payment.");
    }
    const checkoutRef = db.collection("advertisingPackageCheckouts").doc(txRef);
    const checkoutLockRef = db.collection("advertisingPackageCheckoutLocks").doc(campaignId);
    const checkout = {
      txRef, campaignId, packageId, userId: decoded.uid,
      customerEmail: String(record.email || "").trim().toLowerCase(),
      amount: Number(selected.usd), currency: "USD",
      paymentStatus: "pending", gateway: "flutterwave",
      createdAt: new Date(),
    };
    await db.runTransaction(async (transaction) => {
      const [existing, lockSnapshot] = await Promise.all([
        transaction.get(checkoutRef), transaction.get(checkoutLockRef),
      ]);
      if (existing.exists) {
        const prior = existing.data();
        if (prior.userId !== decoded.uid || prior.campaignId !== campaignId || prior.packageId !== packageId ||
            Number(prior.amount) !== checkout.amount || prior.paymentStatus !== "pending") {
          throw new Error("This checkout reference has already been used.");
        }
      }
      assertAdvertisingCheckoutLock(lockSnapshot.exists ? lockSnapshot.data() : null, checkout);
      if (!existing.exists) transaction.create(checkoutRef, checkout);
      if (!lockSnapshot.exists) transaction.create(checkoutLockRef, {
        txRef, campaignId, packageId, userId: decoded.uid,
        paymentStatus: "pending", createdAt: checkout.createdAt, updatedAt: checkout.createdAt,
      });
    });
    return res.status(200).json({ success: true, txRef, amount: checkout.amount, currency: checkout.currency, email: checkout.customerEmail });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising package checkout initialization failed:", error);
    return fail(res, status, status === 500 ? "Advertising checkout could not be initialized." : error.message);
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
    // callback was lost. The normal /verify route still performs final ID verification
    // and writes the paid campaign/payment/checkout records atomically.
    const lookupUrl = new URL("https://api.flutterwave.com/v3/transactions/verify_by_reference");
    lookupUrl.searchParams.set("tx_ref", txRef);
    const response = await fetchImpl(lookupUrl, {
      headers: { Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`, Accept: "application/json" },
    });
    const lookup = await response.json().catch(() => ({}));
    const accountEmail = String(record.email || "").trim().toLowerCase();
    const transactionId = getRecoverableFlutterwaveTransaction({
      responseOk: response.ok,
      lookup,
      txRef,
      amount: selected.usd,
      currency: "USD",
      email: accountEmail,
    });
    if (!transactionId) {
      return fail(res, 409, "No matching successful payment was found for this checkout. The campaign remains unpaid.");
    }

    return res.status(200).json({
      success: true,
      recovered: true,
      campaignId,
      packageId,
      txRef,
      transactionId: String(transactionId),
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
    const replayOfSamePayment = initialCampaign.paymentStatus === "paid" && initialCampaign.paymentId === transactionId;
    if (!replayOfSamePayment && (initialCampaign.status !== "awaiting_payment" || initialCampaign.contentApproved !== true || initialCampaign.paymentStatus !== "pending")) {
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
        String(payment.currency || "").toUpperCase() !== "USD" ||
        !Number.isFinite(Number(payment.amount)) || Math.abs(Number(payment.amount) - Number(selected.usd)) > 0.01 ||
        !accountEmail || paidEmail !== accountEmail) {
      return fail(res, 402, "Flutterwave could not verify a matching payment for this package.");
    }

    const paymentRef = db.collection("advertisingPackagePayments").doc(transactionId);
    const now = new Date();
    await db.runTransaction(async (transaction) => {
      const [currentCheckout, currentCampaign, existingPayment, lockSnapshot] = await Promise.all([
        transaction.get(checkoutRef), transaction.get(campaignRef), transaction.get(paymentRef), transaction.get(checkoutLockRef),
      ]);
      if (!currentCheckout.exists || !currentCampaign.exists) throw new Error("The checkout or campaign no longer exists.");
      const current = currentCheckout.data();
      const campaign = currentCampaign.data();
      const samePaymentReplay = campaign.paymentStatus === "paid" && campaign.paymentId === transactionId;
      assertAdvertisingCheckoutLock(lockSnapshot.exists ? lockSnapshot.data() : null, current, {
        allowPaidReplay: samePaymentReplay, transactionId,
      });
      if (current.userId !== decoded.uid || current.campaignId !== campaignId || current.packageId !== packageId ||
          Number(current.amount) !== Number(selected.usd) ||
          campaign.advertiserId !== decoded.uid || campaign.packageId !== packageId ||
          (!samePaymentReplay && (campaign.status !== "awaiting_payment" || campaign.contentApproved !== true || campaign.paymentStatus !== "pending"))) {
        throw new Error("The campaign or checkout changed before payment confirmation.");
      }
      if (existingPayment.exists) {
        const prior = existingPayment.data();
        if (prior.userId !== decoded.uid || prior.campaignId !== campaignId || prior.txRef !== txRef ||
            prior.paymentStatus !== "paid" || prior.verifiedByServer !== true) {
          throw new Error("This transaction is already associated with another payment.");
        }
      } else {
        transaction.create(paymentRef, {
          userId: decoded.uid, campaignId, packageId, txRef, transactionId,
          amount: Number(payment.amount), currency: "USD",
          paymentStatus: "paid", gateway: "flutterwave",
          verifiedByServer: true, createdAt: now,
        });
      }
      const requestedStart = campaign.startAt?.toDate ? campaign.startAt.toDate() : new Date(campaign.startAt);
      const deliveryStart = samePaymentReplay ? requestedStart : (requestedStart > now ? requestedStart : now);
      const requestedEnd = campaign.endAt?.toDate ? campaign.endAt.toDate() : new Date(campaign.endAt);
      const deliveryEnd = samePaymentReplay ? requestedEnd : new Date(deliveryStart.getTime() + Number(campaign.packageDurationDays) * 24 * 60 * 60 * 1000);
      transaction.set(campaignRef, {
        status: "approved", contentApproved: true, approvedAt: now,
        startAt: deliveryStart, endAt: deliveryEnd,
        paymentStatus: "paid", paymentId: transactionId, paymentReference: txRef,
        packagePriceUsd: Number(selected.usd), paidAt: now, updatedAt: now,
      }, { merge: true });
      transaction.set(checkoutRef, {
        paymentStatus: "paid", transactionId, verifiedByServer: true, paidAt: now,
      }, { merge: true });
      transaction.set(checkoutLockRef, {
        txRef, campaignId, packageId, userId: decoded.uid,
        paymentStatus: "paid", transactionId, paidAt: now, updatedAt: now,
      }, { merge: true });
    });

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
