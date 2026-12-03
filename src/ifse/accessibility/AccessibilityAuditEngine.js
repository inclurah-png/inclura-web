// IFSE accessibility audit helper. A passing result requires explicit evidence
// for every audited criterion; omitted data is "not assessed", never a pass.
const REQUIRED_EVIDENCE = [
  "hasImages", "hasAltText", "hasVideo", "hasCaptions", "hasAudio",
  "hasTranscript", "keyboardTrapDetected", "lowColorContrast",
  "missingHeadingStructure", "missingAriaLabels", "unlabeledFormFields",
  "focusIndicatorMissing",
];

export function evaluateAccessibilityAudit(request = {}) {
  const source = request && typeof request === "object" ? request : {};
  const missingEvidence = REQUIRED_EVIDENCE.filter(
    (key) => typeof source[key] !== "boolean"
  );
  const issues = [];

  if (source.hasImages === true && source.hasAltText === false) {
    issues.push("Missing alternative text for images");
  }
  if (source.hasVideo === true && source.hasCaptions === false) {
    issues.push("Missing captions for video content");
  }
  if (source.hasAudio === true && source.hasTranscript === false) {
    issues.push("Missing transcript for audio content");
  }
  if (source.keyboardTrapDetected === true) issues.push("Keyboard navigation trap detected");
  if (source.lowColorContrast === true) issues.push("Insufficient color contrast");
  if (source.missingHeadingStructure === true) issues.push("Improper heading hierarchy");
  if (source.missingAriaLabels === true) issues.push("Missing ARIA labels");
  if (source.unlabeledFormFields === true) issues.push("Unlabeled form controls");
  if (source.focusIndicatorMissing === true) issues.push("Missing keyboard focus indicators");

  const assessed = missingEvidence.length === 0;
  const passed = assessed && issues.length === 0;

  return {
    engine: "Accessibility Audit Engine",
    status: !assessed ? "not-assessed" : passed ? "passed" : "issues-found",
    passed,
    score: assessed ? Math.max(0, 100 - issues.length * 10) : null,
    missingEvidence,
    issues,
    recommendations: [
      ...(!assessed ? ["Complete every required audit check before reporting a score."] : []),
      ...(issues.length ? ["Fix the identified barriers and retest with keyboard and assistive technology."] : []),
    ],
  };
}
