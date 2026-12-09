export function isFlutterwaveTestSecretKey(value) {
  return /^FLWSECK_TEST-/i.test(String(value || "").trim());
}

export function assertPreviewUsesSandbox({
  serviceName = process.env.RENDER_SERVICE_NAME,
  secretKey = process.env.FLW_SECRET_KEY,
} = {}) {
  if (serviceName === "inclura-ifse-pr93-staging" && !isFlutterwaveTestSecretKey(secretKey)) {
    const error = new Error("Preview checkout is locked until Flutterwave sandbox credentials are configured.");
    error.status = 503;
    throw error;
  }
}
