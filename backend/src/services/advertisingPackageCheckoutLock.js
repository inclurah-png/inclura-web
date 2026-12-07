export function assertAdvertisingCheckoutLock(lock, checkout, options = {}) {
  if (!lock) return { create: true };
  const sameCheckout = lock.txRef === checkout.txRef &&
    lock.campaignId === checkout.campaignId &&
    lock.packageId === checkout.packageId &&
    lock.userId === checkout.userId;
  if (!sameCheckout) {
    const error = new Error("Another secure checkout is already reserved for this campaign. Resume that checkout instead.");
    error.status = 409;
    throw error;
  }
  if (lock.paymentStatus === "paid") {
    if (options.allowPaidReplay === true && lock.transactionId === options.transactionId) {
      return { replay: true };
    }
    const error = new Error("This advertising campaign already has a completed package payment.");
    error.status = 409;
    throw error;
  }
  if (lock.paymentStatus !== "pending") {
    const error = new Error("This advertising checkout is no longer available. Contact Inclura support before paying again.");
    error.status = 409;
    throw error;
  }
  return { reuse: true };
}
