export function buildVerifiedAdvertisingReceipt({ campaign, payment, checkout, lock, decoded, record, selected, campaignId, transactionId, txRef, now = new Date() }) {
  const fail = (message) => {
    const error = new Error(message);
    error.status = 409;
    throw error;
  };
  if (!campaign || campaign.advertiserId !== decoded?.uid) {
    const error = new Error("This receipt belongs to another advertiser.");
    error.status = 403;
    throw error;
  }
  const accountEmail = String(record?.email || "").trim().toLowerCase();
  if (campaign.paymentStatus !== "paid" ||
      String(campaign.paymentId || "") !== String(transactionId || "") ||
      String(campaign.paymentReference || "") !== String(txRef || "") ||
      !/^\d{1,30}$/.test(String(transactionId || "")) ||
      !/^[A-Za-z0-9_-]{12,150}$/.test(String(txRef || ""))) {
    fail("A verified successful payment is required before a receipt can be issued.");
  }
  if (!payment || !checkout || !lock) fail("The verified payment record is incomplete. Contact Inclura support.");
  const gatewayCurrency = String(checkout.gatewayCurrency || checkout.currency || "USD").toUpperCase();
  const ngnBankTransfer = gatewayCurrency === "NGN";
  if (!selected || payment.verifiedByServer !== true || payment.paymentStatus !== "paid" ||
      payment.gateway !== "flutterwave" || String(payment.transactionId) !== String(transactionId) ||
      payment.userId !== decoded.uid || payment.campaignId !== campaignId ||
      payment.packageId !== campaign.packageId || payment.txRef !== txRef ||
      checkout.paymentStatus !== "paid" || checkout.transactionId !== transactionId ||
      checkout.userId !== decoded.uid || checkout.campaignId !== campaignId ||
      checkout.packageId !== campaign.packageId || checkout.txRef !== txRef ||
      Number(checkout.amount) !== Number(selected.usd) || checkout.currency !== "USD" ||
      lock.paymentStatus !== "paid" || lock.transactionId !== transactionId ||
      lock.userId !== decoded.uid || lock.campaignId !== campaignId ||
      lock.packageId !== campaign.packageId || lock.txRef !== txRef ||
      String(payment.currency || "").toUpperCase() !== gatewayCurrency ||
      !Number.isFinite(Number(payment.amount)) ||
      Math.abs(Number(payment.amount) - Number(checkout.gatewayAmount ?? selected.usd)) > 0.01 ||
      (ngnBankTransfer && (
        !Number.isFinite(Number(checkout.totalAmountNgn)) ||
        Number(payment.totalAmountNgn) !== Number(checkout.totalAmountNgn) ||
        Number(payment.providerFeeNgn || 0) !== Number(checkout.providerFeeNgn || 0) ||
        (checkout.fxRate != null && Number(payment.fxRate) !== Number(checkout.fxRate)) ||
        (campaign.paymentTotalNgn != null && Number(campaign.paymentTotalNgn) !== Number(checkout.totalAmountNgn)) ||
        (campaign.paymentBaseAmountNgn != null && Number(campaign.paymentBaseAmountNgn) !== Number(checkout.gatewayAmount)) ||
        (campaign.paymentAmount != null && Number(campaign.paymentAmount) !== Number(payment.amount)) ||
        (payment.paymentMethod || "card") !== "bank_transfer"
      )) ||
      Number(campaign.packagePriceUsd) !== Number(selected.usd) ||
      !accountEmail || String(checkout.customerEmail || "").trim().toLowerCase() !== accountEmail) {
    fail("The payment records do not match this advertiser, campaign and package.");
  }
  const paidAtValue = payment.paidAt || campaign.paidAt || payment.createdAt;
  const paidAt = paidAtValue?.toDate ? paidAtValue.toDate() : new Date(paidAtValue);
  if (!Number.isFinite(paidAt.getTime())) fail("The verified payment date is unavailable. Contact Inclura support.");
  return {
    receiptNumber: `INCLURA-AD-${transactionId}`,
    status: "PAID — VERIFIED",
    issuedAt: now.toISOString(),
    paidAt: paidAt.toISOString(),
    advertiserName: String(campaign.advertiserName || record.displayName || accountEmail).slice(0, 120),
    advertiserEmail: accountEmail,
    campaignId,
    campaignTitle: String(campaign.title || "Advertising campaign").slice(0, 200),
    packageName: String(selected.name || selected.id),
    packageDuration: String(selected.duration || ""),
    amount: Number(checkout.amount),
    currency: "USD",
    paymentAmount: Number(payment.amount),
    paymentCurrency: String(payment.currency || "USD").toUpperCase(),
    paymentMethod: checkout.paymentMethod || "card",
    fxRate: checkout.fxRate || null,
    baseAmountNgn: checkout.gatewayCurrency === "NGN" ? Number(checkout.gatewayAmount) : null,
    providerFeeNgn: Number(checkout.providerFeeNgn || 0),
    totalAmountNgn: Number(checkout.totalAmountNgn || 0),
    paymentProvider: "Flutterwave",
    transactionId: String(transactionId),
    paymentReference: txRef,
  };
}
