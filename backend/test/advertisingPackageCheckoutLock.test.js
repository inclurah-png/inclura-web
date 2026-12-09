import test from "node:test";
import assert from "node:assert/strict";
import { assertAdvertisingCheckoutLock } from "../src/services/advertisingPackageCheckoutLock.js";

const checkout = {
  txRef: "INCLURA-AD-campaign123",
  campaignId: "campaign123",
  packageId: "local",
  userId: "advertiser123",
};

test("allows creation of the first campaign checkout lock", () => {
  assert.deepEqual(assertAdvertisingCheckoutLock(null, checkout), { create: true });
});

test("reuses the same pending checkout across tabs and retries", () => {
  assert.deepEqual(assertAdvertisingCheckoutLock({
    ...checkout, paymentStatus: "pending",
  }, checkout), { reuse: true });
});

test("rejects a second checkout reference for the same campaign", () => {
  assert.throws(() => assertAdvertisingCheckoutLock({
    ...checkout, txRef: "ANOTHER-REFERENCE", paymentStatus: "pending",
  }, checkout), { status: 409 });
});

test("rejects a lock belonging to another advertiser or package", () => {
  assert.throws(() => assertAdvertisingCheckoutLock({
    ...checkout, userId: "another-user", paymentStatus: "pending",
  }, checkout), { status: 409 });
});

test("rejects a paid lock unless it is the same verified replay", () => {
  const paid = { ...checkout, paymentStatus: "paid", transactionId: "12345" };
  assert.throws(() => assertAdvertisingCheckoutLock(paid, checkout), { status: 409 });
  assert.deepEqual(assertAdvertisingCheckoutLock(paid, checkout, {
    allowPaidReplay: true, transactionId: "12345",
  }), { replay: true });
  assert.throws(() => assertAdvertisingCheckoutLock(paid, checkout, {
    allowPaidReplay: true, transactionId: "99999",
  }), { status: 409 });
});

test("rejects unknown lock states", () => {
  assert.throws(() => assertAdvertisingCheckoutLock({
    ...checkout, paymentStatus: "cancelled",
  }, checkout), { status: 409 });
});
