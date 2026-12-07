import { createHash } from "node:crypto";

const USD_MICROS_PER_DOLLAR = 1_000_000n;

function nonNegativeInteger(value, name) {
  let parsed;
  try {
    parsed = BigInt(value ?? 0);
  } catch {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
  if (parsed < 0n) throw new RangeError(`${name} must be a non-negative integer`);
  return parsed;
}

/**
 * Convert a decimal USD amount to integer micro-USD without binary-float math.
 * Inputs with more than six fractional digits are rejected rather than rounded.
 */
export function usdToMicros(value) {
  const input = String(value ?? "0").trim();
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(input);
  if (!match) throw new TypeError("USD amount must be a non-negative decimal with at most six fractional digits");
  const fraction = (match[2] || "").padEnd(6, "0");
  return (BigInt(match[1]) * USD_MICROS_PER_DOLLAR + BigInt(fraction || "0")).toString();
}

export function microsToUsd(value) {
  const micros = nonNegativeInteger(value, "micro-USD");
  const whole = micros / USD_MICROS_PER_DOLLAR;
  const fraction = String(micros % USD_MICROS_PER_DOLLAR).padStart(6, "0");
  return `${whole}.${fraction}`;
}

/**
 * Build a stable, collision-safe event document ID from the exact event tuple.
 * Length-prefixing prevents delimiter ambiguity; hashing keeps IDs bounded.
 */
export function advertisementEventId({ uid, adId, eventType, day }) {
  const parts = [uid, adId, eventType, day].map((value) => String(value ?? ""));
  if (parts.some((value) => !value)) throw new TypeError("All advertisement event identity fields are required");
  const canonical = parts.map((value) => `${Buffer.byteLength(value, "utf8")}:${value}`).join("");
  return `evt_${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}

/**
 * Compute a safe lease reservation from authoritative committed and reserved
 * balances. All monetary values are integer micro-USD strings.
 */
export function planQuotaLease({
  requestedUsdMicros,
  totalBudgetMicros,
  committedSpendMicros = "0",
  reservedSpendMicros = "0",
  dailyBudgetMicros = "0",
  dailyCommittedSpendMicros = "0",
  dailyReservedSpendMicros = "0",
  requestedImpressionSlots = "0",
  maxImpressions = "0",
  committedImpressions = "0",
  reservedImpressionSlots = "0",
}) {
  const requested = nonNegativeInteger(requestedUsdMicros, "requestedUsdMicros");
  const totalRemaining = nonNegativeInteger(totalBudgetMicros, "totalBudgetMicros")
    - nonNegativeInteger(committedSpendMicros, "committedSpendMicros")
    - nonNegativeInteger(reservedSpendMicros, "reservedSpendMicros");
  const dailyCap = nonNegativeInteger(dailyBudgetMicros, "dailyBudgetMicros");
  const dailyRemaining = dailyCap === 0n
    ? requested
    : dailyCap
      - nonNegativeInteger(dailyCommittedSpendMicros, "dailyCommittedSpendMicros")
      - nonNegativeInteger(dailyReservedSpendMicros, "dailyReservedSpendMicros");
  const spendAvailable = totalRemaining < dailyRemaining ? totalRemaining : dailyRemaining;
  const safeSpendAvailable = spendAvailable > 0n ? spendAvailable : 0n;

  const requestedSlots = nonNegativeInteger(requestedImpressionSlots, "requestedImpressionSlots");
  const maxSlots = nonNegativeInteger(maxImpressions, "maxImpressions");
  const impressionRemaining = maxSlots === 0n
    ? requestedSlots
    : maxSlots
      - nonNegativeInteger(committedImpressions, "committedImpressions")
      - nonNegativeInteger(reservedImpressionSlots, "reservedImpressionSlots");
  const safeImpressionRemaining = impressionRemaining > 0n ? impressionRemaining : 0n;
  let impressionSlots = [requestedSlots, safeImpressionRemaining]
    .reduce((min, value) => value < min ? value : min);

  // For impression leases, money and slots represent the same CPM delivery.
  // Keep them proportional when either budget or the impression cap is tight.
  if (requestedSlots > 0n && requested > 0n) {
    const affordableSlots = (safeSpendAvailable * requestedSlots) / requested;
    impressionSlots = impressionSlots < affordableSlots ? impressionSlots : affordableSlots;
    const spendForSlots = (requested * impressionSlots + requestedSlots - 1n) / requestedSlots;
    return {
      spendMicros: spendForSlots.toString(),
      impressionSlots: impressionSlots.toString(),
      canAllocate: spendForSlots > 0n && impressionSlots > 0n,
    };
  }

  const spendMicros = [requested, safeSpendAvailable]
    .reduce((min, value) => value < min ? value : min);
  return {
    spendMicros: spendMicros.toString(),
    impressionSlots: impressionSlots.toString(),
    canAllocate: spendMicros > 0n && requestedSlots === 0n,
  };
}
