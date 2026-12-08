const LOCATION_ALIASES = new Map([
  ["abuja", "federal capital territory"],
  ["fct", "federal capital territory"],
  ["federal capital territory", "federal capital territory"],
]);

export function normalizeAdvertisingLocation(value) {
  const normalized = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+state$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return LOCATION_ALIASES.get(normalized) || normalized;
}
