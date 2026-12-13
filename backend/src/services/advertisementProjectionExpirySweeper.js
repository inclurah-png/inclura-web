import { firestore } from "../config/firebaseAdmin.js";

let sweepRunning = false;

export async function runAdvertisementProjectionExpirySweep({ db = firestore(), now = new Date(), pageSize = 400, maxPages = 20 } = {}) {
  if (sweepRunning) return { skipped: true, removed: 0, pages: 0 };
  if (!db || !Number.isInteger(pageSize) || pageSize < 1 || !Number.isInteger(maxPages) || maxPages < 1) {
    throw new TypeError("Firestore and positive sweep limits are required");
  }

  sweepRunning = true;
  let removed = 0;
  let pages = 0;
  try {
    while (pages < maxPages) {
      const snapshot = await db.collection("advertisementDeliveryProjections")
        .where("endAt", "<=", now)
        .orderBy("endAt", "asc")
        .limit(pageSize)
        .get();
      if (snapshot.empty) break;

      const batch = db.batch();
      for (const document of snapshot.docs) batch.delete(document.ref);
      await batch.commit();

      removed += snapshot.size;
      pages += 1;
      if (snapshot.size < pageSize) break;
    }
    return { skipped: false, removed, pages };
  } finally {
    sweepRunning = false;
  }
}

export function startAdvertisementProjectionExpirySweeper() {
  const intervalMs = Math.max(60_000, Number(process.env.AD_PROJECTION_EXPIRY_SWEEP_INTERVAL_MS) || 60_000);
  const run = async () => {
    try {
      const result = await runAdvertisementProjectionExpirySweep();
      if (result.removed > 0) {
        console.log(`Advert delivery expiry sweep removed ${result.removed} expired projection(s) across ${result.pages} page(s).`);
      }
    } catch (error) {
      console.error("Advert delivery expiry sweep failed:", error?.message || error);
    }
  };
  void run();
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  return timer;
}
