import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { campaignDeliveryPartition, AD_DELIVERY_PARTITIONS } from "../src/services/advertisementDeliveryProjection.js";

const mode = process.env.AD_SCALE_MODE || "full";
const inventory = Number(process.env.AD_SCALE_INVENTORY || 100_000);
const requestCount = Number(process.env.AD_SCALE_REQUESTS || 200);
const concurrency = Number(process.env.AD_SCALE_CONCURRENCY || 8);
const writeChunkSize = 5_000;
const progressInterval = 10_000;
const pageSize = 20;
const partitionsPerRequest = 4;

if (!["seed-only", "query-smoke", "full"].includes(mode)) throw new Error("AD_SCALE_MODE must be seed-only, query-smoke, or full.");
if (mode === "query-smoke" && (inventory > 10_000 || requestCount > 200 || concurrency > 8)) throw new Error("query-smoke is bounded to <=10000 documents, <=200 requests, and <=8 workers.");
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Refusing to run: FIRESTORE_EMULATOR_HOST is required.");
const projectId = process.env.GCLOUD_PROJECT || "";
if (!projectId.startsWith("demo-")) throw new Error("Refusing to run: GCLOUD_PROJECT must be an isolated demo-* project.");
if (![1_000, 10_000, 100_000, 750_000, 1_000_000].includes(inventory)) throw new Error("AD_SCALE_INVENTORY must be 1000, 10000, 100000, 750000, or 1000000.");
if (!Number.isInteger(requestCount) || requestCount < 1 || requestCount > 10_000) throw new Error("AD_SCALE_REQUESTS must be between 1 and 10000.");
if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64) throw new Error("AD_SCALE_CONCURRENCY must be between 1 and 64.");

const app = initializeApp({ projectId }, `advert-inventory-scale-${randomUUID()}`);
const db = getFirestore(app);
const runId = randomUUID();
const now = new Date();
const startAt = new Date(now.getTime() - 60_000);
const endAt = new Date(now.getTime() + 86_400_000);
const counts = Array(AD_DELIVERY_PARTITIONS).fill(0);
let seeded = 0;
const seedStarted = performance.now();

try {
  // BulkWriter pipelines independent document writes instead of serially waiting
  // for each 400-document batch commit. Bound queued promises to keep memory stable.
  const writer = db.bulkWriter({ throttling: false });
  const totalChunks = Math.ceil(inventory / writeChunkSize);
  process.stdout.write(`SEED_MODE bulkWriter; WRITE_CHUNK_SIZE ${writeChunkSize}; CHUNKS ${totalChunks}\n`);

  for (let chunkStart = 0; chunkStart < inventory; chunkStart += writeChunkSize) {
    const chunkEnd = Math.min(chunkStart + writeChunkSize, inventory);
    const pending = [];
    for (let index = chunkStart; index < chunkEnd; index += 1) {
      const campaignId = `scale-${runId}-${index}`;
      const partition = campaignDeliveryPartition(campaignId);
      counts[partition] += 1;
      pending.push(writer.set(db.collection("advertisementDeliveryProjections").doc(campaignId), {
        campaignId, partition, packageId: "small",
        advertiserId: `scale-advertiser-${index % 50_000}`,
        status: "active", paymentStatus: "paid",
        targeting: { country: "", states: [], scope: "global" },
        startAt, endAt, projectionVersion: 1, projectedAt: now, benchmarkRunId: runId,
      }));
    }
    await Promise.all(pending);
    seeded = chunkEnd;
    if (seeded % progressInterval === 0 || seeded === inventory) {
      const elapsedMs = performance.now() - seedStarted;
      const rate = elapsedMs > 0 ? Math.round(seeded / (elapsedMs / 1000)) : 0;
      process.stdout.write(`SEEDED ${seeded}/${inventory}; ELAPSED_MS ${Math.round(elapsedMs)}; DOCS_PER_SEC ${rate}\n`);
    }
  }
  await writer.close();

  const seedElapsedMs = performance.now() - seedStarted;
  if (mode === "seed-only") {
    const average = counts.reduce((sum, value) => sum + value, 0) / counts.length;
    const report = {
      success: seeded === inventory,
      mode,
      scope: "Isolated Firestore Emulator seed-only benchmark. Confirms projection-document write throughput only; not query performance, production Firestore, billed reads, full feed behavior, or production capacity.",
      projectId, inventoryAdvertUnits: inventory, projectionDocumentsSeeded: seeded,
      partitions: AD_DELIVERY_PARTITIONS,
      partitionDistribution: { min: Math.min(...counts), max: Math.max(...counts), average: Number(average.toFixed(2)), maxMinSkewPercent: Number((average ? ((Math.max(...counts) - Math.min(...counts)) / average) * 100 : 0).toFixed(2)) },
      seedElapsedMs: Number(seedElapsedMs.toFixed(1)),
      seedDocumentsPerSecond: Number((seeded / (seedElapsedMs / 1000)).toFixed(1)),
    };
    process.stdout.write("FIRESTORE_ADVERT_INVENTORY_SCALE_REPORT\n" + JSON.stringify(report, null, 2) + "\n");
    if (!report.success) process.exitCode = 1;
  } else {
  const durations = [];
  let errors = 0;
  let returnedDocuments = 0;
  let retryCount = 0;
  let nextRequest = 0;
  let activeQueries = 0;
  const queryQueue = [];
  const queryConcurrency = concurrency;
  const queryErrorSamples = [];
  const queryStarted = performance.now();

  // Bound Firestore RPCs globally. Each logical feed request still reads four
  // partitions, but eight request workers must not fan out into 32 simultaneous
  // emulator RPCs. This avoids emulator overload while preserving request-level
  // concurrency and the production query shape.
  async function withQuerySlot(task) {
    if (activeQueries >= queryConcurrency) {
      await new Promise(resolve => queryQueue.push(resolve));
    }
    activeQueries += 1;
    try {
      return await task();
    } finally {
      activeQueries -= 1;
      queryQueue.shift()?.();
    }
  }

  let completedPartitionQueries = 0;
  async function readPartition(partition) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const page = await withQuerySlot(() =>
          db.collection("advertisementDeliveryProjections")
            .where("partition", "==", partition)
            .where("startAt", "<=", now)
            .where("endAt", ">", now)
            .orderBy("startAt", "asc")
            .orderBy("endAt", "asc")
            .limit(pageSize).get()
        );
        completedPartitionQueries += 1;
        if (completedPartitionQueries % 10 === 0 || completedPartitionQueries === requestCount * partitionsPerRequest) {
          process.stdout.write("PARTITION_QUERIES " + completedPartitionQueries + "/" + (requestCount * partitionsPerRequest) + "; RETRIES " + retryCount + "\n");
        }
        return page;
      } catch (error) {
        lastError = error;
        const code = Number(error?.code);
        const transient = [2, 4, 8, 10, 13, 14].includes(code) ||
          /unavailable|deadline|resource exhausted|unknown/i.test(String(error?.message || ""));
        if (!transient || attempt === 2) break;
        retryCount += 1;
        await new Promise(resolve => setTimeout(resolve, 200 * (2 ** attempt)));
      }
    }
    throw lastError;
  }

  async function runOneRequest(requestIndex) {
    const started = performance.now();
    try {
      const offset = (requestIndex * partitionsPerRequest) % AD_DELIVERY_PARTITIONS;
      const partitions = Array.from({ length: partitionsPerRequest }, (_, i) => (offset + i) % AD_DELIVERY_PARTITIONS);
      const pages = await Promise.all(partitions.map(readPartition));
      returnedDocuments += pages.reduce((sum, page) => sum + page.size, 0);
    } catch (error) {
      errors += 1;
      if (queryErrorSamples.length < 10) {
        queryErrorSamples.push({
          code: error?.code ?? null,
          message: String(error?.message || error).slice(0, 500),
        });
      }
      process.stderr.write(`QUERY_ERROR code=${error?.code ?? "unknown"} message=${String(error?.message || error).slice(0, 500)}\n`);
    } finally {
      durations.push(performance.now() - started);
      if (durations.length % 25 === 0 || durations.length === requestCount) {
        process.stdout.write(`QUERIED ${durations.length}/${requestCount}; ERRORS ${errors}; RETRIES ${retryCount}\n`);
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, requestCount) }, async () => {
    while (true) {
      const requestIndex = nextRequest++;
      if (requestIndex >= requestCount) break;
      await runOneRequest(requestIndex);
    }
  });
  await Promise.all(workers);
  const queryElapsedMs = performance.now() - queryStarted;
  const sorted = durations.sort((a, b) => a - b);
  const percentile = p => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] || 0;
  const average = counts.reduce((sum, value) => sum + value, 0) / counts.length;
  const report = {
    success: errors === 0 && seeded === inventory,
    mode,
    scope: "Firestore Emulator projection-only inventory/query benchmark; not production Firestore, billed reads, full canonical campaign validation, end-to-end feed HTTP, or production capacity evidence",
    projectId, inventoryAdvertUnits: inventory, projectionDocumentsSeeded: seeded,
    advertiserAccounts: 50_000, partitions: AD_DELIVERY_PARTITIONS,
    partitionDistribution: {
      min: Math.min(...counts), max: Math.max(...counts),
      average: Number(average.toFixed(2)),
      maxMinSkewPercent: Number((average ? ((Math.max(...counts) - Math.min(...counts)) / average) * 100 : 0).toFixed(2)),
    },
    seedElapsedMs: Number(seedElapsedMs.toFixed(1)),
    seedDocumentsPerSecond: Number((seeded / (seedElapsedMs / 1000)).toFixed(1)),
    query: {
      requests: requestCount, concurrency, partitionsPerRequest,
      maxCandidatesPerPartition: pageSize,
      theoreticalMaxDocumentsPerRequest: partitionsPerRequest * pageSize,
      returnedDocuments,
      queryRpcConcurrencyCap: queryConcurrency,
      retries: retryCount,
      errorSamples: queryErrorSamples,
      p50Ms: Number(percentile(0.50).toFixed(1)),
      p95Ms: Number(percentile(0.95).toFixed(1)),
      p99Ms: Number(percentile(0.99).toFixed(1)),
      totalElapsedMs: Number(queryElapsedMs.toFixed(1)), errors,
    },
  };
  process.stdout.write("FIRESTORE_ADVERT_INVENTORY_SCALE_REPORT\n");
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (!report.success) process.exitCode = 1;
  }
} finally {
  await app.delete();
}
