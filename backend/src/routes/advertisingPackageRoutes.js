import express from "express";
import { auth, firestore } from "../config/firebaseAdmin.js";
import advertising from "../../../src/config/pricing/advertising.js";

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
  const decoded = await auth().verifyIdToken(token, true);
  if (decoded.email_verified !== true) {
    const error = new Error("Verify your email address before paying for advertising.");
    error.status = 403;
    throw error;
  }
  const record = await auth().getUser(decoded.uid);
  if (record.disabled) {
    const error = new Error("This account is disabled.");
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

router.post("/initialize", async (req, res) => {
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
    const db = firestore();
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const campaignSnapshot = await campaignRef.get();
    if (!campaignSnapshot.exists) return fail(res, 404, "Advertising campaign not found.");
    const campaign = campaignSnapshot.data() || {};
    if (campaign.advertiserId !== decoded.uid) return fail(res, 403, "This campaign does not belong to your account.");
    if (campaign.status !== "pending" || campaign.paymentStatus !== "pending" || campaign.packageId !== packageId) {
      return fail(res, 409, "This campaign is not eligible for package payment.");
    }
    if (Number(campaign.budget) !== Number(selected.usd)) {
      return fail(res, 409, "The campaign amount does not match Inclura's published package price.");
    }
    const checkoutRef = db.collection("advertisingPackageCheckouts").doc(txRef);
    const checkout = {
      txRef, campaignId, packageId, userId: decoded.uid,
      customerEmail: String(record.email || "").trim().toLowerCase(),
      amount: Number(selected.usd), currency: "USD",
      paymentStatus: "pending", gateway: "flutterwave",
      createdAt: new Date(),
    };
    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(checkoutRef);
      if (existing.exists) {
        const prior = existing.data();
        if (prior.userId !== decoded.uid || prior.campaignId !== campaignId || prior.packageId !== packageId ||
            Number(prior.amount) !== checkout.amount || prior.paymentStatus !== "pending") {
          throw new Error("This checkout reference has already been used.");
        }
        return;
      }
      transaction.create(checkoutRef, checkout);
    });
    return res.status(200).json({ success: true, txRef, amount: checkout.amount, currency: checkout.currency, email: checkout.customerEmail });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising package checkout initialization failed:", error);
    return fail(res, status, status === 500 ? "Advertising checkout could not be initialized." : error.message);
  }
});

router.post("/verify", async (req, res) => {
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
    const db = firestore();
    const checkoutRef = db.collection("advertisingPackageCheckouts").doc(txRef);
    const campaignRef = db.collection("advertisements").doc(campaignId);
    const checkoutSnapshot = await checkoutRef.get();
    if (!checkoutSnapshot.exists) return fail(res, 404, "No server-created checkout matches this reference.");
    const checkout = checkoutSnapshot.data();
    if (checkout.userId !== decoded.uid || checkout.campaignId !== campaignId || checkout.packageId !== packageId ||
        Number(checkout.amount) !== Number(selected.usd) || checkout.currency !== "USD") {
      return fail(res, 403, "The checkout does not match this account and package.");
    }

    const response = await fetch(`https://api.flutterwave.com/v3/transactions/${transactionId}/verify`, {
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
      const [currentCheckout, currentCampaign, existingPayment] = await Promise.all([
        transaction.get(checkoutRef), transaction.get(campaignRef), transaction.get(paymentRef),
      ]);
      if (!currentCheckout.exists || !currentCampaign.exists) throw new Error("The checkout or campaign no longer exists.");
      const current = currentCheckout.data();
      const campaign = currentCampaign.data();
      if (current.userId !== decoded.uid || current.campaignId !== campaignId || current.packageId !== packageId ||
          Number(current.amount) !== Number(selected.usd) ||
          campaign.advertiserId !== decoded.uid || campaign.packageId !== packageId ||
          campaign.status !== "pending" || !["pending", "paid"].includes(campaign.paymentStatus)) {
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
      transaction.set(campaignRef, {
        paymentStatus: "paid", paymentId: transactionId, paymentReference: txRef,
        packagePriceUsd: Number(selected.usd), paidAt: now, updatedAt: now,
      }, { merge: true });
      transaction.set(checkoutRef, {
        paymentStatus: "paid", transactionId, verifiedByServer: true, paidAt: now,
      }, { merge: true });
    });
    return res.status(200).json({ success: true, verified: true, transactionId, campaignId, message: "Advertising package payment confirmed. Your campaign is now awaiting administrator review." });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status === 500) console.error("Advertising package payment verification failed:", error);
    return fail(res, status, status === 500 ? "Advertising package payment could not be verified." : error.message);
  }
});

export default router;
