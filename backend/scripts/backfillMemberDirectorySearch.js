import admin from "firebase-admin";
import { FieldPath } from "firebase-admin/firestore";
import { initializeFirebaseAdmin } from "../src/config/firebaseAdmin.js";

const APPLY = process.argv.includes("--apply");
const CONFIRM_PUBLIC_BACKFILL = process.argv.includes(
  "--confirm-public-directory-backfill"
);
const PAGE_SIZE = 400;
const MAX_BATCH_WRITES = 400;
const DEFAULT_PROJECT_ID = "inclura-prod-90734";
const PLACEHOLDER_NAMES = new Set([
  "inclura user",
  "inclura member",
  "user",
  "member",
  "friend",
]);

function initializeMigrationFirebaseAdmin() {
  if (admin.apps.length) return admin.app();

  const projectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GCLOUD_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    DEFAULT_PROJECT_ID;

  // Render uses the configured service-account credentials. Cloud Shell and
  // other trusted operator environments can use Application Default Credentials.
  if (
    process.env.FIREBASE_CLIENT_EMAIL &&
    process.env.FIREBASE_PRIVATE_KEY
  ) {
    return initializeFirebaseAdmin();
  }

  return admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    projectId,
  });
}

function safeString(value, maxLength) {
  return typeof value === "string"
    ? value.trim().slice(0, maxLength)
    : "";
}

function resolvePublicName(profile) {
  const firstName = safeString(profile.firstName, 100);
  const lastName = safeString(profile.lastName, 100);
  const nameFromParts = `${firstName} ${lastName}`.trim();

  const candidates = [
    nameFromParts,
    safeString(profile.fullName, 100),
    safeString(profile.name, 100),
    safeString(profile.displayName, 100),
  ];

  return candidates.find(
    (name) => name && !PLACEHOLDER_NAMES.has(name.toLowerCase())
  ) || "";
}

function buildPublicDirectoryRecord(uid, profile, serverTimestamp) {
  const fullName = resolvePublicName(profile);
  if (!fullName) return null;

  return {
    uid,
    fullName,
    fullNameLower: fullName.toLowerCase(),
    photoURL: safeString(profile.photoURL || profile.profilePhoto, 2000),
    location: safeString(profile.location, 250),
    category: safeString(
      profile.category || profile.verificationCategory,
      100
    ),
    accountType: safeString(profile.accountType, 100) || "individual",
    bio: safeString(profile.bio, 1000),
    discoverable: true,
    updatedAt: serverTimestamp,
  };
}

async function commitBatch(db, batch, writeCount) {
  if (writeCount > 0) await batch.commit();
  return db.batch();
}

async function main() {
  if (APPLY && !CONFIRM_PUBLIC_BACKFILL) {
    throw new Error(
      "Apply mode also requires --confirm-public-directory-backfill. " +
      "Run a dry-run first and review the aggregate summary."
    );
  }

  const app = initializeMigrationFirebaseAdmin();
  const db = app.firestore();
  const projectId = app.options.projectId || DEFAULT_PROJECT_ID;
  const serverTimestamp = admin.firestore.FieldValue.serverTimestamp();

  let scannedDirectory = 0;
  let updatedSearchNames = 0;
  let skippedDirectoryNotDiscoverable = 0;
  let skippedDirectoryWithoutPublicName = 0;
  let scannedProfiles = 0;
  let createdDirectoryEntries = 0;
  let skippedProfilesNotOptedIn = 0;
  let skippedInactiveProfiles = 0;
  let skippedProfilesWithoutPublicName = 0;
  let skippedExistingDirectoryEntries = 0;

  let batch = db.batch();
  let batchWrites = 0;

  // Normalize existing opted-in public records without changing any other fields.
  // Records without discoverable: true stay untouched; they are not public.
  const directoryRef = db.collection("memberDirectory");
  let directoryCursor = null;

  while (true) {
    let pageQuery = directoryRef
      .orderBy(FieldPath.documentId())
      .limit(PAGE_SIZE);
    if (directoryCursor) pageQuery = pageQuery.startAfter(directoryCursor);

    const page = await pageQuery.get();
    if (page.empty) break;

    for (const memberDoc of page.docs) {
      scannedDirectory += 1;
      const data = memberDoc.data() || {};
      if (data.discoverable !== true) {
        skippedDirectoryNotDiscoverable += 1;
        continue;
      }
      const fullName = resolvePublicName(data);

      if (!fullName) {
        skippedDirectoryWithoutName += 1;
        continue;
      }

      const normalized = fullName.toLowerCase();
      if (data.fullNameLower === normalized) continue;

      updatedSearchNames += 1;
      if (APPLY) {
        batch.update(memberDoc.ref, { fullNameLower: normalized });
        batchWrites += 1;
      }

      if (APPLY && batchWrites >= MAX_BATCH_WRITES) {
        batch = await commitBatch(db, batch, batchWrites);
        batchWrites = 0;
      }
    }

    directoryCursor = page.docs[page.docs.length - 1];
    if (page.size < PAGE_SIZE) break;
  }

  // Fill only missing directory documents for active accounts that explicitly
  // opted in and have a real profile name. Existing directory records are
  // never overwritten here.
  const usersRef = db.collection("users");
  let usersCursor = null;

  while (true) {
    let pageQuery = usersRef
      .orderBy(FieldPath.documentId())
      .limit(PAGE_SIZE);
    if (usersCursor) pageQuery = pageQuery.startAfter(usersCursor);

    const page = await pageQuery.get();
    if (page.empty) break;

    const directoryRefs = page.docs.map((userDoc) =>
      directoryRef.doc(userDoc.id)
    );
    const existingDirectoryDocs = directoryRefs.length
      ? await db.getAll(...directoryRefs)
      : [];
    const existingDirectoryIds = new Set(
      existingDirectoryDocs
        .filter((directoryDoc) => directoryDoc.exists)
        .map((directoryDoc) => directoryDoc.id)
    );

    for (const userDoc of page.docs) {
      scannedProfiles += 1;

      if (existingDirectoryIds.has(userDoc.id)) {
        skippedExistingDirectoryEntries += 1;
        continue;
      }

      const profile = userDoc.data() || {};
      if (profile.memberDirectoryDiscoverable !== true) {
        skippedProfilesNotOptedIn += 1;
        continue;
      }
      if ((profile.status || "active") !== "active") {
        skippedInactiveProfiles += 1;
        continue;
      }

      const publicRecord = buildPublicDirectoryRecord(
        userDoc.id,
        profile,
        serverTimestamp
      );

      if (!publicRecord) {
        skippedProfilesWithoutPublicName += 1;
        continue;
      }

      createdDirectoryEntries += 1;
      if (APPLY) {
        // create() is intentional: a concurrent client sync must not be
        // overwritten by this migration.
        batch.create(directoryRef.doc(userDoc.id), publicRecord);
        batchWrites += 1;
      }

      if (APPLY && batchWrites >= MAX_BATCH_WRITES) {
        batch = await commitBatch(db, batch, batchWrites);
        batchWrites = 0;
      }
    }

    usersCursor = page.docs[page.docs.length - 1];
    if (page.size < PAGE_SIZE) break;
  }

  if (APPLY && batchWrites > 0) await batch.commit();

  console.log(JSON.stringify({
    mode: APPLY ? "apply" : "dry-run",
    projectId,
    scannedDirectory,
    wouldUpdateFullNameLowerOrUpdated: updatedSearchNames,
    skippedDirectoryNotDiscoverable,
    skippedDirectoryWithoutPublicName,
    scannedPrivateProfiles: scannedProfiles,
    wouldCreateDirectoryEntriesOrCreated: createdDirectoryEntries,
    skippedProfilesNotOptedIn,
    skippedInactiveProfiles,
    skippedProfilesWithoutPublicName,
    skippedProfilesWithExistingDirectoryEntry: skippedExistingDirectoryEntries,
    pageSize: PAGE_SIZE,
    privateFieldsCopied: false,
    optInRequired: true,
    firestoreRulesChanged: false,
  }, null, 2));

  if (!APPLY) {
    console.log(
      "Read-only dry run: no Firestore records were changed. " +
      "Review the summary before any explicitly confirmed apply."
    );
  }
}

main().catch(async (error) => {
  console.error("Member directory backfill failed:", error.message || error);
  process.exitCode = 1;
  if (admin.apps.length) {
    await Promise.all(admin.apps.map((app) => app.delete().catch(() => {})));
  }
});
