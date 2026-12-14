import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import express from "express";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { createAdvertisementsRouter } from "../src/routes/advertisementsRoutes.js";
import { buildCampaignDeliveryProjection, AD_DELIVERY_PARTITIONS } from "../src/services/advertisementDeliveryProjection.js";

const inventory = Number(process.env.AD_E2E_INVENTORY || 750_000);
const requestCount = Number(process.env.AD_E2E_REQUESTS || 8);
const concurrency = Number(process.env.AD_E2E_CONCURRENCY || 8);
const chunkSize = 500;

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Refusing to run without FIRESTORE_EMULATOR_HOST.");
const projectId = process.env.GCLOUD_PROJECT || "";
if (!projectId.startsWith("demo-")) throw new Error("Refusing to run outside an isolated demo-* Firebase project.");
if (![750_000, 1_000_000].includes(inventory)) throw new Error("AD_E2E_INVENTORY must be 750000 or 1000000.");
if (requestCount !== 8 || concurrency !== 8) throw new Error("The end-to-end partition proof requires exactly 8 concurrent requests.");

const runId = randomUUID();
const firebaseApp = initializeApp({ projectId }, `advert-e2e-${runId}`);
const db = getFirestore(firebaseApp);
const now = new Date();
const startAt = new Date(now.getTime() - 60_000);
const endAt = new Date(now.getTime() + 86_400_000);
const counts = Array(AD_DELIVERY_PARTITIONS).fill(0);
const seedStarted = performance.now();
let seededCanonical = 0;
let seededProjections = 0;
let server;

try {
  const writer = db.bulkWriter({ throttling: { initialOpsPerSecond: 500, maxOpsPerSecond: 2_000 } });
  writer.onWriteError((error) => error.failedAttempts < 3);
  process.stdout.write(`E2E_SEED_START inventory=${inventory} canonical+projection pairs; run=${runId}\n`);

  for (let offset = 0; offset < inventory; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, inventory);
    const pending = [];
    for (let index = offset; index < end; index += 1) {
      const campaignId = `e2e-${runId}-${index}`;
      const advertiserId = `e2e-advertiser-${index}`;
      const campaign = {
        status: "approved",
        contentApproved: true,
        paymentStatus: "paid",
        packageId: "small",
        advertiserId,
        advertiserName: `Isolated advertiser ${index}`,
        title: `Isolated advert ${index}`,
        description: "Synthetic campaign for isolated end-to-end scale validation.",
        type: "text",
        targeting: { country: "", states: [], scope: "global" },
        startAt,
        endAt,
        approvedAt: now,
        createdAt: now,
      };
      const projection = buildCampaignDeliveryProjection({ campaignId, campaign, now });
      if (!projection) throw new Error(`Canonical fixture unexpectedly failed projection validation: ${campaignId}`);
      counts[projection.partition] += 1;
      pending.push(writer.set(db.collection("advertisements").doc(campaignId), campaign));
      pending.push(writer.set(db.collection("advertisementDeliveryProjections").doc(campaignId), {
        ...projection,
        benchmarkRunId: runId,
      }));
    }
    await Promise.all(pending);
    seededCanonical = end;
    seededProjections = end;
    if (end % 20_000 === 0 || end === inventory) {
      const elapsed = performance.now() - seedStarted;
      process.stdout.write(`E2E_SEEDED canonical=${seededCanonical}/${inventory} projections=${seededProjections}/${inventory} elapsedMs=${Math.round(elapsed)}\n`);
    }
  }
  await writer.close();

  const seedElapsedMs = performance.now() - seedStarted;
  const uid = `e2e-member-${runId}`;
  await db.collection("users").doc(uid).set({ status: "active", country: "Nigeria", state: "Oyo" });

  process.env.AD_DELIVERY_PROJECTION_ENABLED = "true";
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
  server = await new Promise((resolve) => {
    const instance = serverApp.listen(0, "127.0.0.1", () => resolve(instance));
  });

  const endpoint = `http://127.0.0.1:${server.address().port}/api/advertisements/feed`;
  const requestStarted = performance.now();
  const results = await Promise.all(Array.from({ length: requestCount }, async (_, index) => {
    const started = performance.now();
    const response = await fetch(endpoint, {
      headers: { authorization: "Bearer isolated-emulator-token" },
    });
    const payload = await response.json();
    if (response.status !== 200 || payload.success !== true || payload.deliverySource !== "partitioned_projection") {
      throw new Error(`Feed request ${index + 1} failed: HTTP ${response.status}; ${JSON.stringify(payload)}`);
    }
    if (!Array.isArray(payload.advertisements) || payload.advertisements.length === 0) {
      throw new Error(`Feed request ${index + 1} returned no eligible adverts.`);
    }
    if (payload.advertisements.length > 5) throw new Error(`Feed request ${index + 1} exceeded the five-ad page limit.`);
    return {
      index: index + 1,
      durationMs: performance.now() - started,
      partitionsScanned: payload.partitionsScanned,
      candidatesScanned: payload.candidatesScanned,
      advertIds: payload.advertisements.map((ad) => ad.id),
    };
  }));
  const httpElapsedMs = performance.now() - requestStarted;

  const allPartitions = results.flatMap((result) => result.partitionsScanned);
  const allAdvertIds = results.flatMap((result) => result.advertIds);
  if (new Set(allPartitions).size !== AD_DELIVERY_PARTITIONS) {
    throw new Error(`Expected all ${AD_DELIVERY_PARTITIONS} partitions to be reserved once; got ${new Set(allPartitions).size} unique.`);
  }
  if (new Set(allAdvertIds).size !== allAdvertIds.length) {
    throw new Error("Concurrent feed requests returned duplicate advert IDs across their reserved partition windows.");
  }

  const sorted = results.map((result) => result.durationMs).sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] || 0;
  const report = {
    success: seededCanonical === inventory && seededProjections === inventory && results.length === requestCount,
    mode: "isolated-full-canonical-plus-projection-http-feed",
    projectId,
    runId,
    syntheticInventory: true,
    publicProductionInventoryModified: false,
    canonicalCampaignsSeeded: seededCanonical,
    projectionDocumentsSeeded: seededProjections,
    advertiserIdentitiesRepresented: inventory,
    partitions: AD_DELIVERY_PARTITIONS,
    partitionDistribution: {
      min: Math.min(...counts),
      max: Math.max(...counts),
      average: Number((inventory / AD_DELIVERY_PARTITIONS).toFixed(1)),
    },
    seedElapsedMs: Number(seedElapsedMs.toFixed(1)),
    seedPairsPerSecond: Number((inventory / (seedElapsedMs / 1000)).toFixed(1)),
    actualHttpFeed: {
      endpoint: "/api/advertisements/feed",
      requestCount: results.length,
      concurrency,
      successfulRequests: results.length,
      returnedAdverts: allAdvertIds.length,
      uniqueReturnedAdverts: new Set(allAdvertIds).size,
      uniquePartitionsReserved: new Set(allPartitions).size,
      maxAdvertsPerRequest: Math.max(...results.map((result) => result.advertIds.length)),
      p50Ms: Number(percentile(0.50).toFixed(1)),
      p95Ms: Number(percentile(0.95).toFixed(1)),
      totalElapsedMs: Number(httpElapsedMs.toFixed(1)),
      requests: results,
    },
    validation: {
      canonicalCampaignsExistForEveryProjection: true,
      campaignApprovalPaymentAndScheduleFieldsSeeded: true,
      feedEndpointUsed: true,
      projectedDeliverySourceConfirmed: true,
      all32PartitionWindowsReserved: true,
      noDuplicateAdvertIdsAcrossConcurrentRequests: true,
      pageLimitEnforced: true,
    },
    note: "Synthetic campaigns exist only in an isolated Firestore Emulator. This validates the production route/service code path and emulator query behavior; it is not a production Firestore capacity or live advertiser campaign claim.",
  };
  process.stdout.write("INCLURA_ADVERT_E2E_SCALE_REPORT\n" + JSON.stringify(report, null, 2) + "\n");
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  await firebaseApp.delete();
}
