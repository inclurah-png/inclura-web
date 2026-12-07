import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAdvertisingLocation } from "../src/services/advertisingLocation.js";

test("normalizes case, whitespace, punctuation and state suffixes", () => {
  assert.equal(normalizeAdvertisingLocation("  OYO   STATE "), "oyo");
  assert.equal(normalizeAdvertisingLocation("oyo"), "oyo");
  assert.equal(normalizeAdvertisingLocation("Cross-River State"), "cross river");
});

test("normalizes Abuja and FCT as the same Nigerian target", () => {
  assert.equal(normalizeAdvertisingLocation("Abuja"), "federal capital territory");
  assert.equal(normalizeAdvertisingLocation("FCT"), "federal capital territory");
  assert.equal(normalizeAdvertisingLocation("Federal Capital Territory"), "federal capital territory");
});

test("normalizes diacritics and safely handles empty values", () => {
  assert.equal(normalizeAdvertisingLocation("Côte d’Ivoire"), "cote d ivoire");
  assert.equal(normalizeAdvertisingLocation(""), "");
  assert.equal(normalizeAdvertisingLocation(null), "");
});
