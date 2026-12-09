import { auth } from "../firebase";

// All Inclura Flutterwave transactions use the canonical IFSE backend.
const IFSE_API_URL = "https://inclura-ifse-backend.onrender.com";

async function request(path, payload) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again before paying for an advertising package.");
  const token = await user.getIdToken();
  const response = await fetch(`${IFSE_API_URL}/api/advertising-packages/${path}`, {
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

export function initializeAdvertisingPackagePayment(payload) {
  return request("initialize", payload);
}

export function verifyAdvertisingPackagePayment(payload) {
  return request("verify", payload);
}

export async function getAdvertisingPackageReceipt(campaignId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again to retrieve your advertising receipt.");
  const token = await user.getIdToken();
  const response = await fetch(`${IFSE_API_URL}/api/advertising-packages/receipt/${encodeURIComponent(campaignId)}`, {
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
