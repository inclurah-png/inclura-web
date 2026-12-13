import {
  FEED_PAGE_SIZE,
  FEED_SCAN_BATCH_SIZE,
  asDate,
  isEligibleCampaign,
} from "./advertisementFeed.js";
import { AD_DELIVERY_PARTITIONS } from "./advertisementDeliveryProjection.js";

const PARTITIONS_PER_REQUEST = 4;

function normalizeOffset(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0
    ? parsed % AD_DELIVERY_PARTITIONS
    : 0;
}

function getAdvertiserKey(item) {
  return String(
    item.campaign?.advertiserId ||
    item.advertiserId ||
    item.campaign?.id ||
    item.campaign ||
    item.id ||
    ""
  );
}

function selectRoundRobin(partitionCandidates, limit = FEED_PAGE_SIZE) {
  const queues = partitionCandidates.map((items) => [...items]);
  const selected = [];
  const advertisersSelected = new Set();

  // First pass: take only each partition's head candidate, and prefer
  // distinct advertisers. Never skip ahead within a partition: cursor
  // advancement depends on selected candidates forming a contiguous prefix.
  for (const candidates of queues) {
    if (selected.length >= limit || !candidates.length) continue;
    const advertiserId = getAdvertiserKey(candidates[0]);
    if (advertiserId && advertisersSelected.has(advertiserId)) continue;
    const candidate = candidates.shift();
    selected.push(candidate);
    if (advertiserId) advertisersSelected.add(advertiserId);
  }

  // Fill remaining slots in partition order. This second pass preserves
  // purchased campaign availability when the eligible advertiser pool is
  // smaller than the feed limit, while still advancing only through prefixes.
  let index = 0;
  while (selected.length < limit) {
    let found = false;
    for (const candidates of queues) {
      if (candidates[index]) {
        selected.push(candidates[index]);
        found = true;
        if (selected.length >= limit) break;
      }
    }
    if (!found) break;
    index += 1;
  }

  return selected;
}

/**
 * Read a bounded slice of the partitioned delivery projection.
 *
 * The canonical advertisements collection remains authoritative: each
 * projection candidate is rechecked against its current campaign document
 * before it can be returned. Four of 32 partitions are visited per request;
 * each partition contributes at most FEED_SCAN_BATCH_SIZE candidates.
 */
export async function getPartitionedAdvertisementFeed({ db, uid, now = new Date() }) {
  if (!db || !uid) throw new TypeError("Firestore and member ID are required");

  const dayKey = now.toISOString().slice(0, 10);
  const feedStateRef = db.collection("adUserPreferences").doc(uid)
    .collection("feedState").doc("current");
  // Reserve a distinct four-partition window transactionally before querying.
  // Parallel HTTP requests must not all read and overwrite the same offset.
  let feedState = {};
  let offset = 0;
  if (typeof db.runTransaction === "function") {
    const reservation = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(feedStateRef);
      const current = snapshot.exists ? snapshot.data() || {} : {};
      const reservedOffset = normalizeOffset(current.nextProjectionPartitionOffset);
      tx.set(feedStateRef, {
        nextProjectionPartitionOffset: (reservedOffset + PARTITIONS_PER_REQUEST) % AD_DELIVERY_PARTITIONS,
        updatedAt: now,
      }, { merge: true });
      return { state: current, offset: reservedOffset };
    });
    feedState = reservation.state;
    offset = reservation.offset;
  } else {
    const snapshot = await feedStateRef.get();
    feedState = snapshot.exists ? snapshot.data() || {} : {};
    offset = normalizeOffset(feedState.nextProjectionPartitionOffset);
  }
  const memberSnapshot = await db.collection("users").doc(uid).get();
  const member = memberSnapshot.exists ? memberSnapshot.data() || {} : {};
  const partitions = Array.from(
    { length: PARTITIONS_PER_REQUEST },
    (_, index) => (offset + index) % AD_DELIVERY_PARTITIONS
  );
  const storedCursors = feedState.projectionPartitionCursors &&
    typeof feedState.projectionPartitionCursors === "object" &&
    !Array.isArray(feedState.projectionPartitionCursors)
    ? feedState.projectionPartitionCursors
    : {};

  const projectionCollection = db.collection("advertisementDeliveryProjections");
  const partitionPages = await Promise.all(partitions.map(async (partition) => {
    const cursorId = String(storedCursors[String(partition)] || "");
    let cursorSnapshot = cursorId ? await projectionCollection.doc(cursorId).get() : null;
    if (cursorSnapshot && !cursorSnapshot.exists) cursorSnapshot = null;

    const pageQuery = projectionCollection
      .where("partition", "==", partition)
      .where("startAt", "<=", now)
      .where("endAt", ">", now)
      .orderBy("startAt", "asc")
      .orderBy("endAt", "asc");
    const queryWithCursor = cursorSnapshot
      ? pageQuery.startAfter(cursorSnapshot)
      : pageQuery;
    const snapshot = await queryWithCursor.limit(FEED_SCAN_BATCH_SIZE).get();
    return { partition, docs: snapshot.docs, oldCursorId: cursorId };
  }));

  const candidateIds = [...new Set(partitionPages.flatMap(({ docs }) =>
    docs.map((item) => String(item.data()?.campaignId || item.id)).filter(Boolean)
  ))];
  const campaignRefs = candidateIds.map((id) => db.collection("advertisements").doc(id));
  const hiddenCollection = db.collection("adUserPreferences").doc(uid).collection("hiddenAds");
  const hiddenQueryChunks = [];
  for (let index = 0; index < candidateIds.length; index += 30) {
    hiddenQueryChunks.push(candidateIds.slice(index, index + 30));
  }
  const [campaignSnapshots, hiddenSnapshots] = candidateIds.length
    ? await Promise.all([
      db.getAll(...campaignRefs),
      Promise.all(hiddenQueryChunks.map((ids) =>
        hiddenCollection.where("adId", "in", ids).get()
      )),
    ])
    : [[], []];

  const campaignsById = new Map();
  campaignSnapshots.forEach((snapshot, index) => {
    if (snapshot.exists) {
      const id = candidateIds[index];
      campaignsById.set(id, { id, ...snapshot.data() });
    }
  });
  const hidden = new Set(hiddenSnapshots.flatMap((snapshot) =>
    snapshot.docs.map((item) => String(item.data()?.adId || item.id))
  ));

  const eligibleByPartition = partitionPages.map(({ partition, docs }) => {
    const eligible = [];
    for (const projectionDoc of docs) {
      const projection = projectionDoc.data() || {};
      const campaignId = String(projection.campaignId || projectionDoc.id);
      const campaign = campaignsById.get(campaignId);
      if (!campaign) continue;
      if (!isEligibleCampaign(campaign, {
        uid,
        hidden,
        now,
        dayKey,
        memberCountry: member.country,
        memberState: member.state,
      })) continue;
      eligible.push({
        partition,
        projectionDoc,
        campaign,
      });
    }
    // Preserve the indexed query order so cursor advancement can never jump
    // over an eligible campaign that was not selected for this response.
    return eligible;
  });

  const selected = selectRoundRobin(eligibleByPartition);
  const selectedIds = new Set(selected.map((item) => item.campaign.id));
  const nextCursors = {};

  // Advance only through a contiguous safe prefix. An eligible campaign that
  // was not selected must remain after the cursor so it cannot be skipped.
  for (const page of partitionPages) {
    if (!page.docs.length) {
      nextCursors[String(page.partition)] = "";
      continue;
    }
    const eligibleIds = new Set(
      eligibleByPartition[partitions.indexOf(page.partition)].map((item) => item.campaign.id)
    );
    let safeCursor = null;
    for (const projectionDoc of page.docs) {
      const campaignId = String(projectionDoc.data()?.campaignId || projectionDoc.id);
      if (eligibleIds.has(campaignId) && !selectedIds.has(campaignId)) break;
      safeCursor = projectionDoc.id;
    }
    if (safeCursor) {
      const reachedEnd = page.docs.length < FEED_SCAN_BATCH_SIZE &&
        safeCursor === page.docs[page.docs.length - 1].id;
      nextCursors[String(page.partition)] = reachedEnd ? "" : safeCursor;
    }
  }

  if (typeof db.runTransaction === "function") {
    await db.runTransaction(async (tx) => {
      const latestSnapshot = await tx.get(feedStateRef);
      const latest = latestSnapshot.exists ? latestSnapshot.data() || {} : {};
      tx.set(feedStateRef, {
        projectionPartitionCursors: {
          ...(latest.projectionPartitionCursors || {}),
          ...nextCursors,
        },
        updatedAt: now,
      }, { merge: true });
    });
  } else {
    await feedStateRef.set({ projectionPartitionCursors: nextCursors, nextProjectionPartitionOffset: (offset + PARTITIONS_PER_REQUEST) % AD_DELIVERY_PARTITIONS, updatedAt: now }, { merge: true });
  }

  const serverNow = Date.now();
  const advertisements = selected.map(({ campaign }) => ({
    id: campaign.id,
    title: campaign.title,
    description: campaign.description,
    type: campaign.type,
    creativeUrl: campaign.creativeUrl || "",
    ctaLabel: campaign.ctaLabel || "Learn more",
    ctaUrl: campaign.ctaUrl || "",
    advertiserName: campaign.advertiserName || campaign.businessName || "Inclura advertiser",
    endAt: asDate(campaign.endAt).toISOString(),
    serverNow: new Date(serverNow).toISOString(),
  }));

  return {
    success: true,
    advertisements,
    serverNow: new Date(serverNow).toISOString(),
    deliverySource: "partitioned_projection",
    partitionsScanned: partitions,
    candidatesScanned: candidateIds.length,
  };
}

export { selectRoundRobin };
