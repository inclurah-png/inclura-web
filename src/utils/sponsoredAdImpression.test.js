import test from "node:test";
import assert from "node:assert/strict";
import {
  SPONSORED_AD_MINIMUM_VIEW_DURATION_MS,
  SPONSORED_AD_MINIMUM_VIEW_RATIO,
  isSponsoredImpressionQualified,
} from "./sponsoredAdImpression.js";

test("requires at least 50 percent of the sponsored card to be visible", () => {
  assert.equal(SPONSORED_AD_MINIMUM_VIEW_RATIO, 0.5);
  assert.equal(isSponsoredImpressionQualified({
    intersectionRatio: 0.49, visibilityState: "visible", elapsedMs: 1500,
  }), false);
  assert.equal(isSponsoredImpressionQualified({
    intersectionRatio: 0.5, visibilityState: "visible", elapsedMs: 1500,
  }), true);
});

test("requires one continuous second while the page is visible", () => {
  assert.equal(SPONSORED_AD_MINIMUM_VIEW_DURATION_MS, 1000);
  assert.equal(isSponsoredImpressionQualified({
    intersectionRatio: 1, visibilityState: "visible", elapsedMs: 999,
  }), false);
  assert.equal(isSponsoredImpressionQualified({
    intersectionRatio: 1, visibilityState: "hidden", elapsedMs: 2000,
  }), false);
  assert.equal(isSponsoredImpressionQualified({
    intersectionRatio: 1, visibilityState: "visible", elapsedMs: 1000,
  }), true);
});
