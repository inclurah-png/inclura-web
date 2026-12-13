import { performance } from "node:perf_hooks";
import { campaignDeliveryPartition, AD_DELIVERY_PARTITIONS } from "../src/services/advertisementDeliveryProjection.js";
import { selectRoundRobin } from "../src/services/advertisementProjectionFeed.js";

const PARTITIONS_PER_REQUEST = 4;
const CANDIDATES_PER_PARTITION = 20;
const FEED_PAGE_SIZE = 5;
const SYNTHETIC_REQUESTS = 1000;
const ADVERTISER_COUNT = 50000;

// The current feed projection represents one campaign/creative as one in-feed
// advert unit. Keep both counts explicit; do not equate advertiser accounts with inventory.
const scenarios = [
  { advertUnits: 100000, campaigns: 100000 },
  { advertUnits: 750000, campaigns: 750000 },
  { advertUnits: 1000000, campaigns: 1000000 },
];

function runScenario({ advertUnits, campaigns }) {
  const startedAt = performance.now();
  const partitionCounts = Array(AD_DELIVERY_PARTITIONS).fill(0);
  const partitionSamples = Array.from({ length: AD_DELIVERY_PARTITIONS }, () => []);

  for (let index = 0; index < campaigns; index += 1) {
    const campaignId = "synthetic-campaign-" + index;
    const partition = campaignDeliveryPartition(campaignId);
    partitionCounts[partition] += 1;
    if (partitionSamples[partition].length < CANDIDATES_PER_PARTITION) {
      partitionSamples[partition].push({
        partition,
        campaign: {
          id: campaignId,
          advertiserId: "synthetic-advertiser-" + (index % ADVERTISER_COUNT),
        },
      });
    }
  }

  const requestsStartedAt = performance.now();
  let totalSelected = 0;
  let totalCandidatesPresented = 0;
  let observedMaxCandidatesPerRequest = 0;
  let minDistinctAdvertisers = FEED_PAGE_SIZE;
  let maxSelected = 0;

  for (let request = 0; request < SYNTHETIC_REQUESTS; request += 1) {
    const offset = (request * PARTITIONS_PER_REQUEST) % AD_DELIVERY_PARTITIONS;
    const groups = Array.from({ length: PARTITIONS_PER_REQUEST }, (_, index) =>
      partitionSamples[(offset + index) % AD_DELIVERY_PARTITIONS]
    );
    const selected = selectRoundRobin(groups, FEED_PAGE_SIZE);
    const distinctAdvertisers = new Set(selected.map((item) => item.campaign.advertiserId)).size;
    const candidatesThisRequest = groups.reduce((sum, group) => sum + group.length, 0);
    totalCandidatesPresented += candidatesThisRequest;
    observedMaxCandidatesPerRequest = Math.max(observedMaxCandidatesPerRequest, candidatesThisRequest);
    totalSelected += selected.length;
    minDistinctAdvertisers = Math.min(minDistinctAdvertisers, distinctAdvertisers);
    maxSelected = Math.max(maxSelected, selected.length);
    if (selected.length > FEED_PAGE_SIZE) {
      throw new Error("Selector exceeded the feed page limit");
    }
  }

  const elapsedMs = performance.now() - startedAt;
  const minPartitionCampaigns = Math.min(...partitionCounts);
  const maxPartitionCampaigns = Math.max(...partitionCounts);
  const averagePartitionCampaigns = campaigns / AD_DELIVERY_PARTITIONS;
  const partitionSkewPercent = averagePartitionCampaigns
    ? ((maxPartitionCampaigns - minPartitionCampaigns) / averagePartitionCampaigns) * 100
    : 0;

  return {
    advertUnits,
    campaigns,
    advertisers: ADVERTISER_COUNT,
    partitions: AD_DELIVERY_PARTITIONS,
    partitionCampaigns: {
      min: minPartitionCampaigns,
      max: maxPartitionCampaigns,
      average: Number(averagePartitionCampaigns.toFixed(2)),
      maxMinSkewPercent: Number(partitionSkewPercent.toFixed(2)),
    },
    simulatedRequests: SYNTHETIC_REQUESTS,
    configuredCandidateBound: PARTITIONS_PER_REQUEST * CANDIDATES_PER_PARTITION,
    observedMaxCandidatesPerRequest,
    maxSelectedPerRequest: maxSelected,
    averageSelectedPerRequest: Number((totalSelected / SYNTHETIC_REQUESTS).toFixed(2)),
    minimumDistinctAdvertisersInSelection: minDistinctAdvertisers,
    candidateItemsPresentedToSelector: totalCandidatesPresented,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    scope: "in-memory synthetic partition and selector preflight; not Firestore, HTTP, concurrency, latency, or production capacity evidence",
  };
}

const results = scenarios.map(runScenario);
for (const result of results) {
  if (result.configuredCandidateBound > 80 || result.observedMaxCandidatesPerRequest > 80 || result.maxSelectedPerRequest > FEED_PAGE_SIZE) {
    throw new Error("Bounded selection invariant failed");
  }
}
process.stdout.write(JSON.stringify({ success: true, results }, null, 2) + "\n");
