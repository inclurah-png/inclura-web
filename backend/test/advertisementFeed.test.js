import test from "node:test";
import assert from "node:assert/strict";
import { asDate, campaignRotationOffset, FEED_PAGE_SIZE, isEligibleCampaign } from "../src/services/advertisementFeed.js";

const now = new Date("2026-12-07T14:00:00.000Z");
const dayKey = "2026-12-07";
const baseCampaign = {
  id: "campaign-1",
  advertiserId: "advertiser-1",
  title: "Campaign",
  description: "Campaign description",
  type: "text",
  startAt: new Date("2026-12-07T13:00:00.000Z"),
  endAt: new Date("2026-12-08T13:00:00.000Z"),
  budget: 100,
  spentUsd: 10,
  dailyBudgetUsd: 20,
  dailySpendUsd: { [dayKey]: 5 },
  impressions: 10,
  maxImpressions: 100,
};

const context = { uid: "member-1", hidden: new Set(), now, dayKey };

test("feed page size stays within Firestore in-query limit", () => {
  assert.equal(FEED_PAGE_SIZE, 25);
  assert.ok(FEED_PAGE_SIZE <= 30);
});

test("asDate supports Firestore timestamps and date values", () => {
  assert.equal(asDate({ toDate: () => now }).getTime(), now.getTime());
  assert.equal(asDate("invalid"), null);
  assert.equal(asDate(null), null);
});

test("eligible campaign passes current schedule, budget and creative checks", () => {
  assert.equal(isEligibleCampaign(baseCampaign, context), true);
});

test("campaign eligibility excludes owner, hidden, expired and exhausted campaigns", () => {
  assert.equal(isEligibleCampaign({ ...baseCampaign, advertiserId: context.uid }, context), false);
  assert.equal(isEligibleCampaign(baseCampaign, { ...context, hidden: new Set([baseCampaign.id]) }), false);
  assert.equal(isEligibleCampaign({ ...baseCampaign, endAt: new Date("2026-12-07T13:59:00.000Z") }, context), false);
  assert.equal(isEligibleCampaign({ ...baseCampaign, spentUsd: 100 }, context), false);
  assert.equal(isEligibleCampaign({ ...baseCampaign, dailySpendUsd: { [dayKey]: 20 } }, context), false);
  assert.equal(isEligibleCampaign({ ...baseCampaign, impressions: 100 }, context), false);
});

test("campaign eligibility rejects malformed budget and non-Cloudinary media", () => {
  assert.equal(isEligibleCampaign({ ...baseCampaign, budget: "not-a-number" }, context), false);
  assert.equal(isEligibleCampaign({ ...baseCampaign, type: "image", creativeUrl: "https://example.com/ad.jpg" }, context), false);
});

test("rotation is deterministic and remains in range", () => {
  const first = campaignRotationOffset("member-1", dayKey, 17);
  assert.equal(campaignRotationOffset("member-1", dayKey, 17), first);
  assert.ok(first >= 0 && first < 17);
});
