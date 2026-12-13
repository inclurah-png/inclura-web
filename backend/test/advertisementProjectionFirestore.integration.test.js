import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { campaignDeliveryPartition } from "../src/services/advertisementDeliveryProjection.js";
import { createAdvertisementsRouter } from "../src/routes/advertisementsRoutes.js";

test("Firestore emulator: eight concurrent sponsored-feed HTTP requests reserve all 32 partitions without duplicate windows", async (t) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Refusing to run without the Firestore emulator host");
  process.env.AD_DELIVERY_PROJECTION_ENABLED = "true";
  const projectId = process.env.GCLOUD_PROJECT || "demo-inclura-advertising-load";
  assert.match(projectId, /^demo-/, "Integration test must use an isolated demo project ID");

  const appName = `advertising-load-${randomUUID()}`;
  const firebaseApp = initializeApp({ projectId }, appName);
  const db = getFirestore(firebaseApp);
  const uid = `integration-user-${randomUUID()}`;
  const now = new Date();
  const startAt = new Date(now.getTime() - 60_000);
  const endAt = new Date(now.getTime() + 3_600_000);
  const ids = [];

  for (let partition = 0; partition < 32; partition += 1) {
    let id = `campaign-${randomUUID()}`;
    while (campaignDeliveryPartition(id) !== partition) id = `campaign-${randomUUID()}`;
    ids.push(id);
  }

  const batch = db.batch();
  for (let partition = 0; partition < ids.length; partition += 1) {
    const id = ids[partition];
    const campaign = {
      status: "approved",
      contentApproved: true,
      paymentStatus: "paid",
      packageId: "small",
      advertiserId: `advertiser-${partition}`,
      title: `Isolated test campaign ${partition}`,
      description: "Firestore emulator integration fixture",
      type: "text",
      startAt,
      endAt,
    };
    batch.set(db.collection("advertisements").doc(id), campaign);
    batch.set(db.collection("advertisementDeliveryProjections").doc(id), {
      campaignId: id,
      partition,
      packageId: "small",
      advertiserId: campaign.advertiserId,
      status: "active",
      paymentStatus: "paid",
      targeting: { country: "", states: [], scope: "global" },
      startAt,
      endAt,
      projectionVersion: 1,
      projectedAt: now,
    });
  }
  batch.set(db.collection("users").doc(uid), { status: "active" });
  await batch.commit();

  const authProvider = () => ({
    async verifyIdToken() {
      return { uid, email_verified: true, firebase: { sign_in_provider: "password" } };
    },
    async getUser() {
      return { disabled: false };
    },
  });

  const serverApp = express();
  serverApp.use(express.json());
  serverApp.use("/api/advertisements", createAdvertisementsRouter({
    authProvider,
    firestoreProvider: () => db,
  }));
  const server = await new Promise((resolve) => {
    const instance = serverApp.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await firebaseApp.delete();
  });

  const address = server.address();
  const endpoint = `http://127.0.0.1:${address.port}/api/advertisements/feed`;
  const startedAt = performance.now();
  const requestResults = await Promise.all(Array.from({ length: 8 }, async () => {
    const requestStartedAt = performance.now();
    const response = await fetch(endpoint, {
      headers: { authorization: "Bearer emulator-integration-token" },
    });
    const payload = await response.json();
    return { response, payload, durationMs: performance.now() - requestStartedAt };
  }));
  const elapsedMs = performance.now() - startedAt;
  const responses = requestResults.map((item) => item.response);
  const payloads = requestResults.map(({ response, payload }) => {
    assert.equal(response.status, 200, `Unexpected HTTP status: ${response.status}`);
    assert.equal(payload.success, true, JSON.stringify(payload));
    assert.equal(payload.deliverySource, "partitioned_projection");
    assert.equal(payload.advertisements.length, 4);
    return payload;
  });

  const returnedIds = payloads.flatMap((payload) => payload.advertisements.map((ad) => ad.id));
  const scannedPartitions = payloads.flatMap((payload) => payload.partitionsScanned);
  assert.equal(new Set(scannedPartitions).size, 32, "Concurrent requests must reserve distinct partition windows");
  assert.equal(new Set(returnedIds).size, 32, "Concurrent requests must not repeat campaign delivery windows");
  assert.deepEqual([...scannedPartitions].sort((a, b) => a - b), Array.from({ length: 32 }, (_, index) => index));

  const finalState = (await db.collection("adUserPreferences").doc(uid).collection("feedState").doc("current").get()).data();
  assert.equal(finalState.nextProjectionPartitionOffset, 0, "Eight reservations must advance the 32-partition ring exactly once");
  assert.equal(Object.keys(finalState.projectionPartitionCursors || {}).length, 32, "Cursor writes from concurrent requests must merge without losing partitions");

  const sortedDurations = requestResults.map((item) => item.durationMs).sort((a, b) => a - b);
  const percentile = (values, quantile) => values[Math.min(values.length - 1, Math.ceil(values.length * quantile) - 1)];
  const latency = {
    requests: responses.length,
    uniqueCampaigns: new Set(returnedIds).size,
    uniquePartitions: new Set(scannedPartitions).size,
    totalElapsedMs: Number(elapsedMs.toFixed(1)),
    requestTimeP50Ms: Number(percentile(sortedDurations, 0.50).toFixed(1)),
    requestTimeP95Ms: Number(percentile(sortedDurations, 0.95).toFixed(1)),
    httpErrors: 0,
  };
  console.log("FIRESTORE_EMULATOR_HTTP_CONCURRENCY_METRICS", JSON.stringify(latency));

  // Exercise the actual member event HTTP route and advertiser metrics route
  // against the same isolated Firestore Emulator campaign used by the feed.
  const measuredCampaignId = returnedIds[0];
  await db.collection("advertisements").doc(measuredCampaignId).update({ advertiserId: uid });
  const eventEndpoint = `http://127.0.0.1:${address.port}/api/advertisements/${measuredCampaignId}/events`;
  const eventHeaders = {
    authorization: "Bearer emulator-integration-token",
    "content-type": "application/json",
  };
  const firstImpressionResponse = await fetch(eventEndpoint, {
    method: "POST",
    headers: eventHeaders,
    body: JSON.stringify({ eventType: "impression" }),
  });
  assert.equal(firstImpressionResponse.status, 200);
  const firstImpression = await firstImpressionResponse.json();
  assert.equal(firstImpression.recorded, true, "A qualified impression event must be recorded once");

  const duplicateImpressionResponse = await fetch(eventEndpoint, {
    method: "POST",
    headers: eventHeaders,
    body: JSON.stringify({ eventType: "impression" }),
  });
  assert.equal(duplicateImpressionResponse.status, 200);
  const duplicateImpression = await duplicateImpressionResponse.json();
  assert.equal(duplicateImpression.recorded, false);
  assert.equal(duplicateImpression.reason, "duplicate", "Duplicate member/campaign/day impressions must be idempotent");

  const metricsResponse = await fetch(
    `http://127.0.0.1:${address.port}/api/advertisements/${measuredCampaignId}/metrics`,
    { headers: { authorization: "Bearer emulator-integration-token" } }
  );
  assert.equal(metricsResponse.status, 200);
  const metricsPayload = await metricsResponse.json();
  assert.equal(metricsPayload.success, true);
  assert.equal(metricsPayload.metrics.lifetime.impressions, 1);
  assert.equal(metricsPayload.metrics.today.impressions, 1);
  assert.equal(metricsPayload.metrics.lifetime.clicks, 0);
  assert.equal(metricsPayload.metrics.today.clicks, 0);
  console.log("FIRESTORE_EMULATOR_IMPRESSION_HTTP_METRICS", JSON.stringify({
    campaignId: measuredCampaignId,
    firstEventRecorded: firstImpression.recorded,
    duplicateRejected: duplicateImpression.reason === "duplicate",
    reportedLifetimeImpressions: metricsPayload.metrics.lifetime.impressions,
    reportedTodayImpressions: metricsPayload.metrics.today.impressions,
  }));
});
