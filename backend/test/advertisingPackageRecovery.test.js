import test from "node:test";
import assert from "node:assert/strict";
import { getRecoverableFlutterwaveTransaction } from "../src/services/advertisingPackageRecovery.js";

const validLookup = () => ({
  status: "success",
  data: {
    id: 987654321,
    tx_ref: "INCLURA_AD_advertiser_campaign",
    status: "successful",
    currency: "USD",
    amount: 49,
    customer: { email: "buyer@example.com" },
  },
});

const context = () => ({
  responseOk: true,
  lookup: validLookup(),
  txRef: "INCLURA_AD_advertiser_campaign",
  amount: 49,
  currency: "USD",
  email: "BUYER@example.com",
});

test("recovers a matching successful transaction by server-created reference", () => {
  assert.equal(getRecoverableFlutterwaveTransaction(context()), "987654321");
});

test("does not recover unsuccessful or non-HTTP-successful lookups", () => {
  const input = context();
  input.lookup.data.status = "failed";
  assert.equal(getRecoverableFlutterwaveTransaction(input), null);
  const failedHttp = context();
  failedHttp.responseOk = false;
  assert.equal(getRecoverableFlutterwaveTransaction(failedHttp), null);
});

test("rejects a mismatched reference, amount, currency or customer email", () => {
  for (const change of [
    (input) => { input.lookup.data.tx_ref = "OTHER_REFERENCE"; },
    (input) => { input.lookup.data.amount = 48; },
    (input) => { input.lookup.data.currency = "NGN"; },
    (input) => { input.lookup.data.customer.email = "other@example.com"; },
  ]) {
    const input = context();
    change(input);
    assert.equal(getRecoverableFlutterwaveTransaction(input), null);
  }
});

test("rejects missing and malformed transaction IDs", () => {
  const missing = context();
  delete missing.lookup.data.id;
  assert.equal(getRecoverableFlutterwaveTransaction(missing), null);
  const malformed = context();
  malformed.lookup.data.id = "not-a-transaction";
  assert.equal(getRecoverableFlutterwaveTransaction(malformed), null);
});
