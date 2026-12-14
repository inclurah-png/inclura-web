import test from "node:test";
import assert from "node:assert/strict";
import { asDate, campaignFairnessScore, campaignRotationOffset, FEED_PAGE_SIZE, FEED_SCAN_BATCH_SIZE, MAX_FEED_SCAN_BATCHES, isEligibleCampaign } from "../src/services/advertisementFeed.js";

const now = new Date("2026-12-07T14:00:00.000Z");
const dayKey = "2026-12-07";
const baseCampaign = {
  // The production feed now requires current canonical moderation approval.
  status: "approved",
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

test("feed candidate scanning is bounded while returning ten eligible ads", () => {
  assert.equal(FEED_PAGE_SIZE, 10);
  assert.equal(FEED_SCAN_BATCH_SIZE, 20);
  assert.equal(MAX_FEED_SCAN_BATCHES, 10);
  assert.ok(FEED_SCAN_BATCH_SIZE >= FEED_PAGE_SIZE);
  assert.ok(FEED_SCAN_BATCH_SIZE * MAX_FEED_SCAN_BATCHES <= 200);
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


test("paid fixed-price package campaigns are not rejected for lacking CPM budgets", () => {
  const packageCampaign = {
    ...baseCampaign,
    packageId: "small",
    paymentStatus: "paid",
    budget: undefined,
    spentUsd: undefined,
    dailyBudgetUsd: undefined,
    maxImpressions: undefined,
  };
  assert.equal(isEligibleCampaign(packageCampaign, context), true);
  assert.equal(isEligibleCampaign({ ...packageCampaign, paymentStatus: "pending" }, context), false);
});

test("paid Local and Regional packages require matching member country and state", () => {
  const localCampaign = {
    ...baseCampaign,
    packageId: "local",
    paymentStatus: "paid",
    targeting: { country: "Nigeria", states: ["Oyo State"] },
    budget: undefined,
  };
  const memberContext = { ...context, memberCountry: "Nigeria", memberState: "Oyo" };
  assert.equal(isEligibleCampaign(localCampaign, memberContext), true);
  assert.equal(isEligibleCampaign(localCampaign, { ...memberContext, memberState: "Lagos" }), false);
  assert.equal(isEligibleCampaign(localCampaign, { ...memberContext, memberCountry: "Ghana" }), false);
  assert.equal(isEligibleCampaign(localCampaign, { ...memberContext, memberState: "" }), false);
});

test("Abuja and FCT targeting are treated as equivalent", () => {
  const regionalCampaign = {
    ...baseCampaign,
    packageId: "regional",
    paymentStatus: "paid",
    targeting: { country: "Nigeria", states: ["FCT"] },
    budget: undefined,
  };
  assert.equal(isEligibleCampaign(regionalCampaign, {
    ...context, memberCountry: "Nigeria", memberState: "Federal Capital Territory",
  }), true);
});


test("campaign fairness ordering is stable per member and day and varies by member", () => {
  const score = campaignFairnessScore("member-1", dayKey, "campaign-1");
  assert.equal(campaignFairnessScore("member-1", dayKey, "campaign-1"), score);
  assert.notEqual(campaignFairnessScore("member-2", dayKey, "campaign-1"), score);
  assert.notEqual(campaignFairnessScore("member-1", "2026-12-08", "campaign-1"), score);
});


test("campaign eligibility rechecks canonical content approval", () => {
  const packageCampaign = {
    ...baseCampaign,
    packageId: "small",
    paymentStatus: "paid",
    budget: undefined,
    spentUsd: undefined,
    dailyBudgetUsd: undefined,
    maxImpressions: undefined,
  };
  assert.equal(isEligibleCampaign(packageCampaign, context), true);
  assert.equal(isEligibleCampaign({ ...packageCampaign, contentApproved: false }, context), false);
});
