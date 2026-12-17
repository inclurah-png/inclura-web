import { auth } from "../firebase";

async function getIFSEApiUrl() {
  const response = await fetch("/api/checkout-config", { cache: "no-store" });
  const config = await response.json().catch(() => ({}));
  let apiUrl = String(config.apiBaseUrl || "").trim();
  while (apiUrl.endsWith("/")) apiUrl = apiUrl.slice(0, -1);
  if (!response.ok || !apiUrl) {
    throw new Error("Secure payment backend is not configured for this environment. No payment has been taken.");
  }
  return apiUrl;
}

async function request(path, payload) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again before paying for an advertising package.");
  const token = await user.getIdToken();
  const apiUrl = await getIFSEApiUrl();
  const response = await fetch(`${apiUrl}/api/advertising-packages/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success !== true) {
    throw new Error(result.message || "Advertising package payment could not be processed.");
  }
  return result;
}

export function verifyAdvertisingPackagePayment(payload) {
  return request("verify", payload);
}

export function reconcileAdvertisingPackageCheckouts(payload) {
  return request("reconcile-checkouts", payload);
}

export async function getAdvertisingPackageReceipt(campaignId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again to retrieve your advertising receipt.");
  const token = await user.getIdToken();
  const apiUrl = await getIFSEApiUrl();
  const response = await fetch(`${apiUrl}/api/advertising-packages/receipt/${encodeURIComponent(campaignId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success !== true || !result.receipt) {
    throw new Error(result.message || "The verified advertising receipt could not be retrieved.");
  }
  return result.receipt;
}

export function getAdvertisingBankTransferQuote(payload) {
  return request("transfer-quote", payload);
}

export function initializeAdvertisingBankTransfer(payload) {
  return request("bank-transfer/initialize", payload);
}

export function verifyAdvertisingBankTransferReference(payload) {
  return request("bank-transfer/verify-reference", payload);
}

export async function resumeAdvertisingBankTransfer(campaignId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again to retrieve your bank-transfer details.");
  const token = await user.getIdToken();
  const apiUrl = await getIFSEApiUrl();
  const response = await fetch(`${apiUrl}/api/advertising-packages/bank-transfer/resume/${encodeURIComponent(campaignId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success !== true) throw new Error(result.message || "Reserved transfer checkout could not be resumed.");
  return result;
}

export async function getPendingAdvertisingBankTransfer(campaignId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again to retrieve your bank-transfer details.");
  const token = await user.getIdToken();
  const apiUrl = await getIFSEApiUrl();
  const response = await fetch(`${apiUrl}/api/advertising-packages/bank-transfer/pending/${encodeURIComponent(campaignId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success !== true) throw new Error(result.message || "Pending transfer details could not be retrieved.");
  return result;
}

export async function resumeAdvertisingCardCheckout(campaignId, { closed = false } = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again to retrieve your reserved card checkout.");
  const token = await user.getIdToken();
  const apiUrl = await getIFSEApiUrl();
  const closedQuery = closed ? "?closed=1" : "";
  const response = await fetch(`${apiUrl}/api/advertising-packages/card/resume/${encodeURIComponent(campaignId)}${closedQuery}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.success !== true) throw new Error(result.message || "Reserved card checkout could not be retrieved.");
  return result;
}

export function initializeAdvertisingCardCheckout(payload) {
  return request("card/initialize", payload);
}
