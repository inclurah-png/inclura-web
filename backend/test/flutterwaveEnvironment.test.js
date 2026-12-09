import test from "node:test";
import assert from "node:assert/strict";
import {
  assertPreviewUsesSandbox,
  isFlutterwaveTestSecretKey,
} from "../src/services/flutterwaveEnvironment.js";

test("recognizes only Flutterwave test secret keys", () => {
  assert.equal(isFlutterwaveTestSecretKey("FLWSECK_TEST-example"), true);
  assert.equal(isFlutterwaveTestSecretKey("FLWSECK-example"), false);
  assert.equal(isFlutterwaveTestSecretKey(""), false);
});

test("staging refuses a live or missing Flutterwave secret", () => {
  assert.throws(
    () => assertPreviewUsesSandbox({
      serviceName: "inclura-ifse-pr93-staging",
      secretKey: "FLWSECK-example",
    }),
    { status: 503 },
  );
  assert.throws(
    () => assertPreviewUsesSandbox({
      serviceName: "inclura-ifse-pr93-staging",
      secretKey: "",
    }),
    { status: 503 },
  );
});

test("staging accepts a Flutterwave sandbox secret", () => {
  assert.doesNotThrow(() => assertPreviewUsesSandbox({
    serviceName: "inclura-ifse-pr93-staging",
    secretKey: "FLWSECK_TEST-example",
  }));
});

test("production is not restricted by the preview sandbox guard", () => {
  assert.doesNotThrow(() => assertPreviewUsesSandbox({
    serviceName: "inclura-ifse-backend",
    secretKey: "FLWSECK-example",
  }));
});
