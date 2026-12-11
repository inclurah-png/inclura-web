import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";

const here = dirname(fileURLToPath(import.meta.url));
const rules = readFileSync(resolve(here, "../../firestore.rules"), "utf8");
let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-inclura-advertising-rules",
    firestore: { host: "127.0.0.1", port: 8080, rules },
  });
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "advertisements", "campaign-owner-test"), {
      advertiserId: "advertiser-1",
      status: "pending",
      packageId: "small",
      packagePriceUsd: 49,
      packageDurationDays: 7,
      budget: 49,
      paymentStatus: "pending",
    });
  });
});

after(async () => {
  await env?.cleanup();
});

test("advertiser can read their own pending campaign", async () => {
  const db = env.authenticatedContext("advertiser-1", {
    email_verified: true,
  }).firestore();
  await assertSucceeds(getDoc(doc(db, "advertisements", "campaign-owner-test")));
});

test("advertiser cannot change a published package price", async () => {
  const db = env.authenticatedContext("advertiser-1", {
    email_verified: true,
  }).firestore();
  await assertFails(updateDoc(doc(db, "advertisements", "campaign-owner-test"), {
    packagePriceUsd: 1,
  }));
});

test("advertiser cannot mark a campaign as paid or approved", async () => {
  const db = env.authenticatedContext("advertiser-1", {
    email_verified: true,
  }).firestore();
  await assertFails(updateDoc(doc(db, "advertisements", "campaign-owner-test"), {
    paymentStatus: "paid",
  }));
  await assertFails(updateDoc(doc(db, "advertisements", "campaign-owner-test"), {
    status: "approved",
  }));
});

test("browser clients cannot read or create server-side checkout locks", async () => {
  const db = env.authenticatedContext("advertiser-1", {
    email_verified: true,
  }).firestore();
  await assertFails(getDoc(doc(db, "advertisingPackageCheckoutLocks", "campaign-owner-test")));
  await assertFails(setDoc(doc(db, "advertisingPackageCheckoutLocks", "campaign-owner-test"), {
    paymentStatus: "paid",
  }));
});

test("browser clients cannot create or read gateway checkout/payment records", async () => {
  const db = env.authenticatedContext("advertiser-1", {
    email_verified: true,
  }).firestore();
  await assertFails(setDoc(doc(db, "advertisingPackageCheckouts", "browser-forged-checkout"), {
    paymentStatus: "paid",
  }));
  await assertFails(getDoc(doc(db, "advertisingPackagePayments", "123456")));
});

test("administrator browser clients cannot directly moderate campaign lifecycle fields", async () => {
  const db = env.authenticatedContext("admin-1", {
    email_verified: true,
    admin: true,
  }).firestore();
  await assertFails(updateDoc(doc(db, "advertisements", "campaign-owner-test"), {
    status: "approved",
    contentApproved: true,
    reviewedBy: "admin-1",
    reviewedAt: new Date(),
    cpmUsd: 0,
    cpcUsd: 0,
    dailyBudgetUsd: 0,
  }));
});
