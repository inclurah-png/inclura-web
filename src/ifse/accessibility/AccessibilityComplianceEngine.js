// Compliance is evidence-based. A requested standard is not considered met
// until an auditor explicitly records it in verifiedCriteria.
const REQUIRED_CRITERIA = [
  "wcag22AA", "aria", "screenReaderCompatibility", "keyboardAccessibility",
  "captionSupport", "transcriptSupport", "colorContrastCompliance",
];

export function evaluateAccessibilityCompliance(request = {}) {
  const source = request && typeof request === "object" ? request : {};
  const verified = new Set(Array.isArray(source.verifiedCriteria) ? source.verifiedCriteria : []);
  const standards = Object.fromEntries(REQUIRED_CRITERIA.map((key) => [key, verified.has(key) ? "verified" : "not-verified"]));
  const failures = Array.isArray(source.failures) ? source.failures.filter((item) => typeof item === "string") : [];
  const missingEvidence = REQUIRED_CRITERIA.filter((key) => !verified.has(key));
  const passed = missingEvidence.length === 0 && failures.length === 0;
  return {
    engine: "Accessibility Compliance Engine",
    status: missingEvidence.length ? "not-assessed" : passed ? "passed" : "issues-found",
    standards,
    failures,
    missingEvidence,
    score: missingEvidence.length ? null : Math.max(0, 100 - failures.length * 10),
    passed,
    issues: failures,
  };
}
