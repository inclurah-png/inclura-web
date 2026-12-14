import { FieldPath } from "firebase-admin/firestore";
import { firestore } from "../src/config/firebaseAdmin.js";
import {
  buildCampaignDeliveryProjection,
  getCampaignDeliveryProjectionIneligibilityReason,
  syncCampaignDeliveryProjection,
} from "../src/services/advertisementDeliveryProjection.js";

const APPLY = process.argv.includes("--apply");
const CONFIRM = process.argv.includes("--confirm-advert-delivery-projection-backfill");
const PAGE_SIZE = 200;
const CONCURRENCY = 10;
const DEFAULT_PROJECT_ID = "inclura-prod-90734";

function argumentValue(prefix) {
  const item = process.argv.find((value) => value.startsWith(prefix));
  return item ? item.slice(prefix.length) : "";
}

function parseLimit() {
  const raw = argumentValue("--limit=");
  if (!raw) return Infinity;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error("--limit must be a positive safe integer.");
  }
  return value;
}

async function main() {
  if (APPLY && !CONFIRM) {
    throw new Error(
      "Apply mode also requires --confirm-advert-delivery-projection-backfill. " +
      "Run a dry-run first and review the summary."
    );
  }

  const db = firestore();
  const projectId = process.env.FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    DEFAULT_PROJECT_ID;
  const now = new Date();
  const maxDocuments = parseLimit();
  const afterId = argumentValue("--after=");
  const campaigns = db.collection("advertisements");

  let cursor = null;
  if (afterId) {
    const cursorSnapshot = await campaigns.doc(afterId).get();
    if (!cursorSnapshot.exists) {
      throw new Error("The requested --after campaign cursor does not exist.");
    }
    cursor = cursorSnapshot;
  }

  let scanned = 0;
  let wouldProject = 0;
  let notEligible = 0;
  let projected = 0;
  let notDeliverable = 0;
  let failed = 0;
  const ineligibilityReasons = {};
  let lastId = afterId;

  while (scanned < maxDocuments) {
    const remaining = maxDocuments - scanned;
    let pageQuery = campaigns
      .orderBy(FieldPath.documentId())
      .limit(Math.min(PAGE_SIZE, remaining));
    if (cursor) pageQuery = pageQuery.startAfter(cursor);

    const page = await pageQuery.get();
    if (page.empty) break;

    for (let offset = 0; offset < page.docs.length; offset += CONCURRENCY) {
      const chunk = page.docs.slice(offset, offset + CONCURRENCY);
      const outcomes = await Promise.all(chunk.map(async (campaignDoc) => {
        const campaign = campaignDoc.data() || {};
        const ineligibilityReason = getCampaignDeliveryProjectionIneligibilityReason({
          campaignId: campaignDoc.id,
          campaign,
          now,
        });
        const projection = ineligibilityReason ? null : buildCampaignDeliveryProjection({
          campaignId: campaignDoc.id,
          campaign,
          now,
        });
        if (projection) wouldProject += 1;
        else {
          notEligible += 1;
          ineligibilityReasons[ineligibilityReason || "unknown"] =
            (ineligibilityReasons[ineligibilityReason || "unknown"] || 0) + 1;
        }

        if (!APPLY) return projection ? "would_project" : "not_eligible";
        try {
          const result = await syncCampaignDeliveryProjection({
            db,
            campaignId: campaignDoc.id,
            now,
          });
          return result.projected ? "projected" : "not_deliverable";
        } catch (error) {
          failed += 1;
          console.error("Projection backfill failed for campaign:", campaignDoc.id, error?.message || error);
          return "failed";
        }
      }));

      for (const outcome of outcomes) {
        if (outcome === "projected") projected += 1;
        else if (outcome === "not_deliverable") notDeliverable += 1;
      }
    }

    scanned += page.size;
    cursor = page.docs[page.docs.length - 1];
    lastId = cursor.id;
    console.log(JSON.stringify({
      mode: APPLY ? "apply" : "dry-run",
      projectId,
      scanned,
      wouldProject,
      notEligible,
      projected,
      notDeliverable,
      failed,
      ineligibilityReasons,
      lastId,
    }));

    if (page.size < Math.min(PAGE_SIZE, remaining)) break;
  }

  const summary = {
    mode: APPLY ? "apply" : "dry-run",
    projectId,
    scanned,
    wouldProject,
    notEligible,
    projected,
    notDeliverable,
    failed,
    ineligibilityReasons,
    nextCursorId: scanned >= maxDocuments ? lastId : null,
    completed: scanned < maxDocuments && failed === 0,
  };
  console.log("AD_DELIVERY_PROJECTION_BACKFILL_SUMMARY " + JSON.stringify(summary));
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error("Advertisement delivery projection backfill failed:", error?.message || error);
  process.exitCode = 1;
});
