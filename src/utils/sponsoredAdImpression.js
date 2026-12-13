export const SPONSORED_AD_MINIMUM_VIEW_RATIO = 0.5;
export const SPONSORED_AD_MINIMUM_VIEW_DURATION_MS = 1000;

export function isSponsoredImpressionQualified({
  intersectionRatio,
  visibilityState,
  elapsedMs,
}) {
  return Number.isFinite(intersectionRatio)
    && intersectionRatio >= SPONSORED_AD_MINIMUM_VIEW_RATIO
    && visibilityState === "visible"
    && Number.isFinite(elapsedMs)
    && elapsedMs >= SPONSORED_AD_MINIMUM_VIEW_DURATION_MS;
}

export function isSponsoredAdEventAccepted({ httpOk, payload }) {
  return httpOk === true && payload?.success === true;
}
