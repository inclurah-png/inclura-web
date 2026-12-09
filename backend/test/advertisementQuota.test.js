import test from "node:test";
import assert from "node:assert/strict";
import {
  advertisementEventId,
  microsToUsd,
  planQuotaLease,
  usdToMicros,
} from "../src/services/advertisementQuota.js";

test("USD conversion uses exact integer micro-USD", () => {
  assert.equal(usdToMicros("12.340001"), "12340001");
  assert.equal(usdToMicros("0.01"), "10000");
  assert.equal(microsToUsd("12340001"), "12.340001");
  assert.throws(() => usdToMicros("0.0000001"), /at most six/);
  assert.throws(() => usdToMicros("-1"), /non-negative decimal/);
  assert.throws(() => usdToMicros("1e-3"), /non-negative decimal/);
});

test("event IDs are deterministic, bounded and collision-safe for delimiter characters", () => {
  const first = advertisementEventId({ uid: "a_b", adId: "c", eventType: "click", day: "2026-12-07" });
  const second = advertisementEventId({ uid: "a", adId: "b_c", eventType: "click", day: "2026-12-07" });
  assert.equal(first, advertisementEventId({ uid: "a_b", adId: "c", eventType: "click", day: "2026-12-07" }));
  assert.notEqual(first, second);
  assert.match(first, /^evt_[a-f0-9]{64}$/);
  assert.throws(() => advertisementEventId({ uid: "", adId: "c", eventType: "click", day: "2026-12-07" }));
});

test("lease spend is bounded by requested, total and daily remaining budget", () => {
  const plan = planQuotaLease({
    requestedUsdMicros: "80000",
    totalBudgetMicros: "1000000",
    committedSpendMicros: "700000",
    reservedSpendMicros: "100000",
    dailyBudgetMicros: "300000",
    dailyCommittedSpendMicros: "200000",
    dailyReservedSpendMicros: "50000",
  });
  assert.deepEqual(plan, { spendMicros: "50000", impressionSlots: "0", canAllocate: true });
});

test("uncapped daily budget does not restrict an otherwise available total budget", () => {
  const plan = planQuotaLease({
    requestedUsdMicros: "50000",
    totalBudgetMicros: "100000",
    committedSpendMicros: "10000",
    dailyBudgetMicros: "0",
  });
  assert.equal(plan.spendMicros, "50000");
  assert.equal(plan.canAllocate, true);
});

test("lease reservations cannot exceed the remaining total or daily budget", () => {
  const totalExhausted = planQuotaLease({
    requestedUsdMicros: "1000",
    totalBudgetMicros: "10000",
    committedSpendMicros: "9000",
    reservedSpendMicros: "1000",
  });
  assert.equal(totalExhausted.spendMicros, "0");
  assert.equal(totalExhausted.canAllocate, false);

  const dailyExhausted = planQuotaLease({
    requestedUsdMicros: "1000",
    totalBudgetMicros: "100000",
    dailyBudgetMicros: "5000",
    dailyCommittedSpendMicros: "3000",
    dailyReservedSpendMicros: "2000",
  });
  assert.equal(dailyExhausted.spendMicros, "0");
  assert.equal(dailyExhausted.canAllocate, false);
});

test("impression reservations cannot exceed the remaining impression cap", () => {
  const plan = planQuotaLease({
    requestedUsdMicros: "10000",
    totalBudgetMicros: "100000",
    requestedImpressionSlots: "20",
    maxImpressions: "100",
    committedImpressions: "70",
    reservedImpressionSlots: "20",
  });
  assert.equal(plan.impressionSlots, "10");
  assert.equal(plan.spendMicros, "5000");
  assert.equal(plan.canAllocate, true);
});

test("impression cap exhaustion blocks an impression lease", () => {
  const plan = planQuotaLease({
    requestedUsdMicros: "10000",
    totalBudgetMicros: "100000",
    requestedImpressionSlots: "5",
    maxImpressions: "100",
    committedImpressions: "95",
    reservedImpressionSlots: "5",
  });
  assert.equal(plan.impressionSlots, "0");
  assert.equal(plan.canAllocate, false);
});

test("click-only lease can reserve spend without reserving impression slots", () => {
  const plan = planQuotaLease({
    requestedUsdMicros: "10000",
    totalBudgetMicros: "100000",
    requestedImpressionSlots: "0",
    maxImpressions: "1",
    committedImpressions: "1",
  });
  assert.equal(plan.spendMicros, "10000");
  assert.equal(plan.impressionSlots, "0");
  assert.equal(plan.canAllocate, true);
});

test("negative or malformed accounting inputs are rejected", () => {
  assert.throws(() => planQuotaLease({ requestedUsdMicros: "-1", totalBudgetMicros: "100" }));
  assert.throws(() => planQuotaLease({ requestedUsdMicros: "1", totalBudgetMicros: "bad" }));
});

test("over-reserved legacy balances clamp remaining spend and impressions to zero", () => {
  const plan = planQuotaLease({
    requestedUsdMicros: "1000",
    totalBudgetMicros: "10000",
    committedSpendMicros: "9000",
    reservedSpendMicros: "2000",
    requestedImpressionSlots: "5",
    maxImpressions: "100",
    committedImpressions: "90",
    reservedImpressionSlots: "20",
  });
  assert.equal(plan.spendMicros, "0");
  assert.equal(plan.impressionSlots, "0");
  assert.equal(plan.canAllocate, false);
});
