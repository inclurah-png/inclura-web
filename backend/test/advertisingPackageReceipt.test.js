import test from "node:test";
import assert from "node:assert/strict";
import { buildVerifiedAdvertisingReceipt } from "../src/services/advertisingPackageReceipt.js";

const input = () => {
  const campaignId = "campaign_123456";
  const transactionId = "987654321";
  const txRef = "INCLURA_AD_checkout_123";
  const uid = "advertiser-1";
  const selected = { id: "small", name: "Starter", duration: "7 days", usd: 49 };
  const campaign = {
    advertiserId: uid, paymentStatus: "paid", paymentId: transactionId,
    paymentReference: txRef, packageId: "small", packagePriceUsd: 49,
    title: "Launch campaign", advertiserName: "Example Advertiser",
    paidAt: new Date("2026-12-10T10:00:00.000Z"),
  };
  const payment = {
    verifiedByServer: true, paymentStatus: "paid", gateway: "flutterwave",
    transactionId, userId: uid, campaignId, packageId: "small", txRef,
    currency: "USD", amount: 49, paidAt: new Date("2026-12-10T10:00:00.000Z"),
  };
  const checkout = {
    paymentStatus: "paid", transactionId, userId: uid, campaignId,
    packageId: "small", txRef, amount: 49, currency: "USD",
    customerEmail: "buyer@example.com",
  };
  const lock = { paymentStatus: "paid", transactionId, userId: uid, campaignId, packageId: "small", txRef };
  return {
    args: {
      campaign, payment, checkout, lock, decoded: { uid },
      record: { email: "buyer@example.com", displayName: "Buyer" },
      selected, campaignId, transactionId, txRef,
      now: new Date("2026-12-10T12:00:00.000Z"),
    },
  };
};

test("issues a receipt for matching server-verified paid records", () => {
  const { args } = input();
  const receipt = buildVerifiedAdvertisingReceipt(args);
  assert.equal(receipt.status, "PAID — VERIFIED");
  assert.equal(receipt.receiptNumber, "INCLURA-AD-987654321");
  assert.equal(receipt.amount, 49);
  assert.equal(receipt.currency, "USD");
  assert.equal(receipt.advertiserEmail, "buyer@example.com");
});

test("rejects unpaid campaigns", () => {
  const { args } = input();
  args.campaign.paymentStatus = "pending";
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /verified successful payment is required/);
});

test("rejects a receipt requested by another advertiser", () => {
  const { args } = input();
  args.decoded.uid = "intruder";
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /another advertiser/);
});

test("rejects payment records with a mismatched amount", () => {
  const { args } = input();
  args.payment.amount = 48;
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /do not match/);
});

test("rejects a checkout linked to a different transaction", () => {
  const { args } = input();
  args.checkout.transactionId = "111111111";
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /do not match/);
});

test("rejects incomplete payment records", () => {
  const { args } = input();
  args.lock = null;
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /record is incomplete/);
});

test("rejects a campaign whose stored payment ID differs from the receipt transaction", () => {
  const { args } = input();
  args.campaign.paymentId = "111111111";
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /verified successful payment is required/);
});

test("rejects a campaign whose stored payment reference differs from the receipt reference", () => {
  const { args } = input();
  args.campaign.paymentReference = "INCLURA_AD_different_checkout";
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /verified successful payment is required/);
});

test("issues an itemized USD-priced receipt for a verified NGN bank transfer", () => {
  const { args } = input();
  args.checkout.gatewayCurrency = "NGN";
  args.checkout.gatewayAmount = 78000;
  args.checkout.paymentMethod = "bank_transfer";
  args.checkout.fxRate = 1591.8367;
  args.checkout.providerFeeNgn = 1560;
  args.checkout.totalAmountNgn = 79560;
  args.payment.currency = "NGN";
  args.payment.amount = 78000;
  args.payment.paymentMethod = "bank_transfer";
  args.payment.fxRate = 1591.8367;
  args.payment.providerFeeNgn = 1560;
  args.payment.totalAmountNgn = 79560;
  const receipt = buildVerifiedAdvertisingReceipt(args);
  assert.equal(receipt.amount, 49);
  assert.equal(receipt.currency, "USD");
  assert.equal(receipt.paymentCurrency, "NGN");
  assert.equal(receipt.paymentMethod, "bank_transfer");
  assert.equal(receipt.baseAmountNgn, 78000);
  assert.equal(receipt.providerFeeNgn, 1560);
  assert.equal(receipt.totalAmountNgn, 79560);
  assert.equal(receipt.fxRate, 1591.8367);
});

test("rejects an NGN receipt whose verified payment amount differs from the locked checkout", () => {
  const { args } = input();
  args.checkout.gatewayCurrency = "NGN";
  args.checkout.gatewayAmount = 78000;
  args.checkout.paymentMethod = "bank_transfer";
  args.checkout.totalAmountNgn = 79560;
  args.payment.currency = "NGN";
  args.payment.amount = 77000;
  assert.throws(() => buildVerifiedAdvertisingReceipt(args), /do not match/);
});

test("rejects an NGN receipt whose stored transfer total or fee differs from the locked checkout", () => {
  const base = () => {
    const { args } = input();
    args.checkout.gatewayCurrency = "NGN";
    args.checkout.gatewayAmount = 78000;
    args.checkout.paymentMethod = "bank_transfer";
    args.checkout.fxRate = 1591.8367;
    args.checkout.providerFeeNgn = 1560;
    args.checkout.totalAmountNgn = 79560;
    args.payment.currency = "NGN";
    args.payment.amount = 78000;
    args.payment.paymentMethod = "bank_transfer";
    args.payment.fxRate = 1591.8367;
    args.payment.providerFeeNgn = 1560;
    args.payment.totalAmountNgn = 79560;
    return args;
  };
  const wrongTotal = base();
  wrongTotal.payment.totalAmountNgn = 79561;
  assert.throws(() => buildVerifiedAdvertisingReceipt(wrongTotal), /do not match/);

  const wrongFee = base();
  wrongFee.payment.providerFeeNgn = 1500;
  assert.throws(() => buildVerifiedAdvertisingReceipt(wrongFee), /do not match/);
});
