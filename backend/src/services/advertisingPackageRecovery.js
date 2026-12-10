export function getRecoverableFlutterwaveTransaction({
  responseOk, lookup, txRef, amount, currency = "USD", email,
}) {
  const payment = lookup?.data || {};
  const expectedEmail = String(email || "").trim().toLowerCase();
  const paidEmail = String(payment.customer?.email || "").trim().toLowerCase();
  const transactionId = String(payment.id || "");
  if (!responseOk || lookup?.status !== "success" || payment.status !== "successful" ||
      String(payment.tx_ref || "") !== String(txRef || "") ||
      !/^\\d{1,30}$/.test(transactionId) ||
      String(payment.currency || "").toUpperCase() !== String(currency).toUpperCase() ||
      !Number.isFinite(Number(payment.amount)) ||
      Math.abs(Number(payment.amount) - Number(amount)) > 0.01 ||
      !expectedEmail || paidEmail !== expectedEmail) {
    return null;
  }
  return transactionId;
}
