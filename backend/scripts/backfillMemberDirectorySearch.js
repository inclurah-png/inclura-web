import { FieldPath } from "firebase-admin/firestore";
import { initializeFirebaseAdmin, firestore } from "../src/config/firebaseAdmin.js";

const APPLY = process.argv.includes("--apply");
const PAGE_SIZE = 400;

async function main() {
  initializeFirebaseAdmin();
  const db = firestore();
  const collectionRef = db.collection("memberDirectory");
  let cursor = null;
  let scanned = 0;
  let changed = 0;
  let skipped = 0;
  let batch = db.batch();
  let batchWrites = 0;

  while (true) {
    let pageQuery = collectionRef
      .orderBy(FieldPath.documentId())
      .limit(PAGE_SIZE);
    if (cursor) pageQuery = pageQuery.startAfter(cursor);

    const page = await pageQuery.get();
    if (page.empty) break;

    for (const memberDoc of page.docs) {
      scanned += 1;
      const data = memberDoc.data() || {};
      const fullName = typeof data.fullName === "string" && data.fullName.trim()
        ? data.fullName.trim()
        : typeof data.name === "string" && data.name.trim()
          ? data.name.trim()
          : "";

      if (!fullName) {
        skipped += 1;
        continue;
      }

      const normalized = fullName.toLowerCase();
      if (data.fullNameLower === normalized) continue;

      changed += 1;
      if (APPLY) {
        batch.update(memberDoc.ref, { fullNameLower: normalized });
        batchWrites += 1;
        if (batchWrites >= 400) {
          await batch.commit();
          batch = db.batch();
          batchWrites = 0;
        }
      }
    }

    cursor = page.docs[page.docs.length - 1];
    if (page.size < PAGE_SIZE) break;
  }

  if (APPLY && batchWrites > 0) await batch.commit();

  const summary = {
    mode: APPLY ? "apply" : "dry-run",
    projectId: process.env.FIREBASE_PROJECT_ID || null,
    scanned,
    wouldUpdateOrUpdated: changed,
    skippedWithoutPublicName: skipped,
    pageSize: PAGE_SIZE,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!APPLY) {
    console.log("No records were changed. Re-run with --apply only after reviewing this dry-run summary.");
  }
}

main().catch((error) => {
  console.error("Member directory backfill failed:", error);
  process.exitCode = 1;
});
