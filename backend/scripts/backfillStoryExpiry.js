import admin from "firebase-admin";
import { FieldPath, Timestamp } from "firebase-admin/firestore";

const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-story-expiry-normalization");
const PAGE_SIZE = 400;
const MAX_BATCH_WRITES = 400;
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID
  || process.env.GCLOUD_PROJECT
  || process.env.GOOGLE_CLOUD_PROJECT
  || "inclura-prod-90734";

function initializeApp() {
  if (admin.apps.length) return admin.app();
  if (process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
    return admin.initializeApp({
      credential: admin.credential.cert({
        projectId: PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
      }),
      projectId: PROJECT_ID,
    });
  }
  return admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    projectId: PROJECT_ID,
  });
}

async function main() {
  if (APPLY && !CONFIRM) {
    throw new Error(
      "Apply mode requires --confirm-story-expiry-normalization. " +
      "Run a dry-run first and review the aggregate summary."
    );
  }

  const app = initializeApp();
  const db = app.firestore();
  const stories = db.collection("stories");
  let cursor = null;
  let scanned = 0;
  let alreadyTimestamp = 0;
  let wouldNormalize = 0;
  let skippedInvalid = 0;
  let batch = db.batch();
  let writes = 0;

  while (true) {
    let pageQuery = stories.orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
    if (cursor) pageQuery = pageQuery.startAfter(cursor);
    const page = await pageQuery.get();
    if (page.empty) break;

    for (const story of page.docs) {
      scanned += 1;
      const expiry = story.get("expiresAt");
      if (expiry instanceof Timestamp || (expiry && typeof expiry.toDate === "function")) {
        alreadyTimestamp += 1;
        continue;
      }
      if (typeof expiry !== "number" || !Number.isFinite(expiry) || expiry <= 0) {
        skippedInvalid += 1;
        continue;
      }

      wouldNormalize += 1;
      if (APPLY) {
        batch.update(story.ref, { expiresAt: Timestamp.fromMillis(expiry) });
        writes += 1;
      }
      if (APPLY && writes >= MAX_BATCH_WRITES) {
        await batch.commit();
        batch = db.batch();
        writes = 0;
      }
    }

    cursor = page.docs[page.docs.length - 1];
    if (page.size < PAGE_SIZE) break;
  }

  if (APPLY && writes > 0) await batch.commit();

  console.log(JSON.stringify({
    mode: APPLY ? "apply" : "dry-run",
    projectId: app.options.projectId || PROJECT_ID,
    scannedStories: scanned,
    alreadyTimestamp,
    wouldNormalizeNumericMillisecondExpiries: wouldNormalize,
    skippedMissingOrInvalidExpiry: skippedInvalid,
    pageSize: PAGE_SIZE,
    fieldsChanged: ["expiresAt"],
    storyContentAndMediaChanged: false,
    documentsDeleted: false,
  }, null, 2));

  if (!APPLY) {
    console.log("Read-only dry run: no Firestore records were changed.");
  }
}

main().catch(async (error) => {
  console.error("Story expiry normalization failed:", error.message || error);
  process.exitCode = 1;
  await Promise.all(admin.apps.map((app) => app.delete().catch(() => {})));
});
