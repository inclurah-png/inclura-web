import {
  extractFlutterwaveProviderMessage,
  isFlutterwaveReferenceNotFound,
  TEMPORARY_TRANSFER_DEFAULT_VALIDITY_MS,
} from "./advertisingPackageSettlement.js";

// Pagination is bounded so an incomplete provider search always remains inconclusive.
export const FLUTTERWAVE_TRANSACTION_SEARCH_MAX_PAGES = 50;

const DAY_MS = 24 * 60 * 60 * 1000;
const SUCCESSFUL_STATUSES = new Set(["successful"]);
const TERMINAL_FAILED_STATUSES = new Set(["failed", "cancelled", "canceled", "expired"]);
const PENDING_STATUSES = new Set(["pending", "processing", "queued"]);

function asDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return asDate(value.toDate());
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function authHeaders() {
  return {
    Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`,
    Accept: "application/json",
  };
}

export function providerStatusKind(status) {
  const normalized = String(status || "").trim().toLowerCase();
  if (SUCCESSFUL_STATUSES.has(normalized)) return "successful";
  if (TERMINAL_FAILED_STATUSES.has(normalized)) return "terminal_failed";
  if (PENDING_STATUSES.has(normalized)) return "pending";
  return "unknown";
}

/**
 * Validate a provider transaction against the exact server-created checkout.
 * The reference, transaction ID, amount, currency, customer email and NGN
 * charged total must all match before the transaction can change any state.
 */
export function flutterwavePaymentMatchesCheckout({ payment, checkout, txRef }) {
  if (!payment || !checkout) return false;
  const expectedRef = String(txRef || checkout.txRef || "");
  const expectedCurrency = String(checkout.gatewayCurrency || checkout.currency || "").toUpperCase();
  const expectedAmount = Number(checkout.gatewayAmount ?? checkout.amount);
  const paidAmount = Number(payment.amount);
  const expectedTotalNgn = Number(checkout.totalAmountNgn);
  const chargedAmount = Number(payment.charged_amount ?? payment.amount);
  const expectedEmail = String(checkout.customerEmail || "").trim().toLowerCase();
  const paidEmail = String(payment.customer?.email || "").trim().toLowerCase();
  return /^\d{1,30}$/.test(String(payment.id || "")) &&
    Boolean(expectedRef) && String(payment.tx_ref || "") === expectedRef &&
    Boolean(expectedCurrency) && String(payment.currency || "").toUpperCase() === expectedCurrency &&
    Number.isFinite(expectedAmount) && Number.isFinite(paidAmount) &&
    Math.abs(paidAmount - expectedAmount) <= 0.01 &&
    (expectedCurrency !== "NGN" ||
      (Number.isFinite(expectedTotalNgn) && Number.isFinite(chargedAmount) &&
        Math.abs(chargedAmount - expectedTotalNgn) <= 1)) &&
    Boolean(expectedEmail) && paidEmail === expectedEmail;
}

export function checkoutTransactionSearchRange(checkout, now = new Date()) {
  const created = asDate(checkout?.createdAt) || asDate(checkout?.transferInitializedAt);
  if (!created) return null;
  const from = new Date(created.getTime() - DAY_MS);
  const to = new Date(Math.max(now.getTime(), created.getTime()) + DAY_MS);
  return {
    from: from.toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
  };
}

async function verifyTransactionById({ fetchImpl, transactionId, checkout, txRef }) {
  const url = `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(transactionId)}/verify`;
  let response;
  try {
    response = await fetchImpl(url, { headers: authHeaders() });
  } catch {
    return { txRef, outcome: "unknown", reasonCode: "provider_unreachable" };
  }
  const lookup = await response.json().catch(() => null);
  const providerMessage = extractFlutterwaveProviderMessage(lookup);
  if (!response.ok) {
    return {
      txRef, outcome: "unknown", reasonCode: "provider_id_verification_http_error",
      httpStatus: response.status,
      ...(providerMessage ? { providerMessage } : {}),
    };
  }
  if (lookup?.status !== "success") {
    return {
      txRef, outcome: "unknown", reasonCode: "provider_id_lookup_unconfirmed",
      providerResponseStatus: String(lookup?.status || "missing").slice(0, 40),
      ...(providerMessage ? { providerMessage } : {}),
    };
  }
  const payment = lookup?.data || {};
  const providerStatus = String(payment.status || "").toLowerCase();
  if (String(payment.id || "") !== String(transactionId) ||
      !flutterwavePaymentMatchesCheckout({ payment, checkout, txRef })) {
    return {
      txRef, outcome: "unknown", reasonCode: "provider_transaction_mismatch",
      transactionId: String(transactionId),
      ...(providerStatus ? { providerStatus } : {}),
    };
  }
  const kind = providerStatusKind(providerStatus);
  if (kind === "successful") {
    return {
      txRef, outcome: "successful", transactionId: String(transactionId),
      providerStatus, providerTransactionVerifiedById: true,
    };
  }
  if (kind === "terminal_failed") {
    return {
      txRef, outcome: "terminal_failed", transactionId: String(transactionId),
      providerStatus, providerTransactionVerifiedById: true,
    };
  }
  if (kind === "pending") {
    return {
      txRef, outcome: "pending", transactionId: String(transactionId),
      providerStatus, providerTransactionVerifiedById: true,
    };
  }
  return {
    txRef, outcome: "unknown",
    reasonCode: providerStatus ? "unrecognized_provider_status" : "provider_status_missing",
    transactionId: String(transactionId),
    ...(providerStatus ? { providerStatus } : {}),
    providerTransactionVerifiedById: true,
  };
}

function isEmptyTransactionSearchResponse({ response, lookup, providerMessage, page }) {
  if (page !== 1 || ![400, 404].includes(Number(response?.status))) return false;
  if (!lookup || typeof lookup !== "object" || Array.isArray(lookup)) return false;
  if (Array.isArray(lookup.data) && lookup.data.length > 0) return false;
  // Flutterwave v3 documents a bare {} body for "no records in this range"
  // on GET /v3/transactions. Genuine parameter errors carry a message.
  if (Object.keys(lookup).length === 0) return true;
  const message = String(providerMessage || "").toLowerCase();
  return /no\s+(?:transaction|record)s?\b.*\bfound\b/.test(message) ||
    /no\s+(?:records?|transactions?)\s+(?:in|for)\s+(?:this|the)\s+(?:range|period|query)/.test(message);
}

/**
 * Search all pages for one exact merchant reference. Flutterwave documents
 * page-based pagination on GET /v3/transactions with meta.page_info. A search
 * is "complete" only when every reported page was fetched and checked.
 */
export async function searchFlutterwaveTransactionsByReference({
  fetchImpl, txRef, from, to, maxPages = FLUTTERWAVE_TRANSACTION_SEARCH_MAX_PAGES,
}) {
  const matches = [];
  let page = 1;
  let pagesVisited = 0;
  while (true) {
    if (page > maxPages) {
      return {
        complete: false, matches, pagesVisited,
        reasonCode: "provider_search_page_limit",
        providerSearchMaxPages: maxPages,
      };
    }
    const url = new URL("https://api.flutterwave.com/v3/transactions");
    url.searchParams.set("from", from);
    url.searchParams.set("to", to);
    url.searchParams.set("page", String(page));
    url.searchParams.set("tx_ref", txRef);
    let response;
    try {
      response = await fetchImpl(url, { headers: authHeaders() });
    } catch {
      return { complete: false, matches, pagesVisited, reasonCode: "provider_unreachable" };
    }
    const lookup = await response.json().catch(() => null);
    const providerMessage = extractFlutterwaveProviderMessage(lookup);
    if (!response.ok) {
      if (isEmptyTransactionSearchResponse({ response, lookup, providerMessage, page })) {
        return {
          complete: true, matches, pagesVisited: pagesVisited + 1, totalPages: 0,
          from, to, httpStatus: response.status,
        };
      }
      return {
        complete: false, matches, pagesVisited,
        reasonCode: "provider_search_http_error", httpStatus: response.status,
        ...(providerMessage ? { providerMessage } : {}),
      };
    }
    if (lookup?.status !== "success" || !Array.isArray(lookup?.data)) {
      return {
        complete: false, matches, pagesVisited,
        reasonCode: "provider_search_unconfirmed",
        providerResponseStatus: String(lookup?.status || "missing").slice(0, 40),
        httpStatus: response.status,
        ...(providerMessage ? { providerMessage } : {}),
      };
    }
    for (const item of lookup.data) {
      if (String(item?.tx_ref || "") === String(txRef)) matches.push(item);
    }
    const pageInfo = lookup?.meta?.page_info;
    const totalPages = Number(pageInfo?.total_pages);
    const currentPage = Number(pageInfo?.current_page ?? page);
    // Flutterwave returns total_pages=0 and current_page=0 for an empty list.
    // That is a complete empty result for page 1, not missing pagination.
    const emptyPageMetadata = lookup.data.length === 0 && totalPages === 0 &&
      Number.isInteger(currentPage) && (currentPage === 0 || currentPage === page);
    const totalCount = pageInfo && pageInfo.total !== undefined ? Number(pageInfo.total) : null;
    const consistentTotal = totalPages !== 0 || totalCount === null || !Number.isFinite(totalCount) ||
      totalCount === 0;
    const validMetadata = pageInfo && Number.isInteger(totalPages) && totalPages >= 0 &&
      Number.isInteger(currentPage) && (currentPage === page || emptyPageMetadata) &&
      consistentTotal;
    if (!validMetadata) {
      return {
        complete: false, matches, pagesVisited: pagesVisited + 1,
        reasonCode: "provider_search_metadata_missing", httpStatus: response.status,
        ...(providerMessage ? { providerMessage } : {}),
      };
    }
    pagesVisited += 1;
    if (page >= totalPages) {
      if (totalPages === 0 && lookup.data.length > 0) {
        return {
          complete: false, matches, pagesVisited, totalPages,
          reasonCode: "provider_search_metadata_mismatch", httpStatus: response.status,
        };
      }
      return {
        complete: true, matches, pagesVisited, totalPages,
        from, to, httpStatus: response.status,
      };
    }
    if (lookup.data.length === 0) {
      return {
        complete: false, matches, pagesVisited, totalPages,
        reasonCode: "provider_search_incomplete", httpStatus: response.status,
      };
    }
    page += 1;
  }
}

function firstMatchingOutcome(outcomes, providerLookupEndpoint) {
  const successful = outcomes.find((item) => item.outcome === "successful");
  if (successful) return { ...successful, providerLookupEndpoint };
  const unknown = outcomes.find((item) => item.outcome === "unknown");
  if (unknown) return { ...unknown, providerLookupEndpoint };
  const pending = outcomes.find((item) => item.outcome === "pending");
  if (pending) return { ...pending, providerLookupEndpoint };
  return { ...outcomes[0], providerLookupEndpoint };
}

async function verifyMatchingTransactions({ fetchImpl, transactions, checkout, txRef }) {
  const rawIds = (transactions || []).map((item) => String(item?.id || ""));
  if (!rawIds.length || rawIds.some((id) => !/^\d{1,30}$/.test(id))) {
    return {
      txRef, outcome: "unknown", reasonCode: "provider_transaction_id_missing",
      providerLookupEndpoint: "verify_by_reference+transactions",
    };
  }
  const ids = [...new Set(rawIds)];
  const outcomes = [];
  for (const transactionId of ids) {
    outcomes.push(await verifyTransactionById({ fetchImpl, transactionId, checkout, txRef }));
  }
  return firstMatchingOutcome(outcomes, "verify_by_reference+transactions+transaction_id");
}

/**
 * Find the authoritative Flutterwave transaction for a checkout.
 *
 * 1. Ask verify_by_reference for the exact reference.
 * 2. If Flutterwave says no transaction exists, search every page of
 *    GET /v3/transactions for that exact reference over the checkout's life.
 * 3. For every candidate (from either endpoint), verify it by transaction ID
 *    and validate reference, amount, currency, customer email and total.
 *
 * A complete empty search returns outcome "not_found". It does not, by itself,
 * authorize releasing a lock. The caller must also apply a time-based rule.
 */
export async function lookupFlutterwaveCheckoutOutcome({
  fetchImpl, txRef, checkout, now = new Date(),
}) {
  if (!process.env.FLW_SECRET_KEY) {
    return { txRef, outcome: "unknown", reasonCode: "provider_not_configured" };
  }
  const lookupUrl = new URL("https://api.flutterwave.com/v3/transactions/verify_by_reference");
  lookupUrl.searchParams.set("tx_ref", txRef);
  let response;
  try {
    response = await fetchImpl(lookupUrl, { headers: authHeaders() });
  } catch {
    return { txRef, outcome: "unknown", reasonCode: "provider_unreachable" };
  }
  const lookup = await response.json().catch(() => null);
  const providerMessage = extractFlutterwaveProviderMessage(lookup);

  if (response.ok && lookup?.status === "success") {
    const transactionId = String(lookup?.data?.id || "");
    if (!/^\d{1,30}$/.test(transactionId)) {
      return {
        txRef, outcome: "unknown", reasonCode: "provider_transaction_id_missing",
        providerLookupEndpoint: "verify_by_reference",
      };
    }
    const verified = await verifyTransactionById({ fetchImpl, transactionId, checkout, txRef });
    return { ...verified, providerLookupEndpoint: "verify_by_reference+transaction_id" };
  }

  if (!response.ok && !isFlutterwaveReferenceNotFound({ httpStatus: response.status, lookup })) {
    return {
      txRef, outcome: "unknown", reasonCode: "provider_http_error",
      httpStatus: response.status,
      ...(providerMessage ? { providerMessage } : {}),
      providerLookupEndpoint: "verify_by_reference",
    };
  }
  if (response.ok && lookup?.status !== "success") {
    return {
      txRef, outcome: "unknown", reasonCode: "provider_lookup_unconfirmed",
      providerResponseStatus: String(lookup?.status || "missing").slice(0, 40),
      ...(providerMessage ? { providerMessage } : {}),
      providerLookupEndpoint: "verify_by_reference",
    };
  }

  // verify_by_reference reported no transaction. Check the transaction list
  // with full pagination before treating that as a provider-side absence.
  const range = checkoutTransactionSearchRange(checkout, now);
  if (!range) {
    return {
      txRef, outcome: "unknown", reasonCode: "provider_reference_not_found",
      httpStatus: response.status,
      ...(providerMessage ? { providerMessage } : {}),
      providerLookupEndpoint: "verify_by_reference",
      providerTransactionSearchConfirmedEmpty: false,
    };
  }
  const search = await searchFlutterwaveTransactionsByReference({
    fetchImpl, txRef, from: range.from, to: range.to,
  });
  if (search.matches.length > 0) {
    return verifyMatchingTransactions({
      fetchImpl, transactions: search.matches, checkout, txRef,
    });
  }
  if (search.complete) {
    return {
      txRef, outcome: "not_found", reasonCode: "provider_reference_not_found",
      httpStatus: response.status,
      ...(providerMessage ? { providerMessage } : {}),
      providerLookupEndpoint: "verify_by_reference+transactions",
      providerTransactionListConfirmedEmpty: true,
      providerTransactionSearchPages: search.pagesVisited,
      providerSearchFrom: search.from,
      providerSearchTo: search.to,
    };
  }
  return {
    txRef, outcome: "unknown", reasonCode: search.reasonCode,
    ...(search.httpStatus ?? response.status ? { httpStatus: search.httpStatus ?? response.status } : {}),
    ...(search.providerMessage || providerMessage
      ? { providerMessage: search.providerMessage || providerMessage } : {}),
    ...(search.providerResponseStatus ? { providerResponseStatus: search.providerResponseStatus } : {}),
    ...(search.totalPages !== undefined ? { providerSearchTotalPages: search.totalPages } : {}),
    providerLookupEndpoint: "verify_by_reference+transactions",
    providerTransactionSearchConfirmedEmpty: false,
  };
}

export function normalizeTemporaryTransferExpiryValue(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Flutterwave's bank-transfer response uses "YYYY-MM-DD HH:mm:ss" with no
    // timezone. Flutterwave operates in WAT (UTC+1); treat a naive timestamp as
    // WAT so Inclura never displays expired bank details for an extra hour.
    const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(trimmed);
    if (naive) {
      const date = new Date(`${naive[1]}T${naive[2]}+01:00`);
      return Number.isFinite(date.getTime()) ? date.toISOString() : null;
    }
  }
  const date = asDate(value);
  return date ? date.toISOString() : null;
}

export function fallbackTemporaryTransferExpiry(from = new Date()) {
  const base = asDate(from) || new Date();
  return new Date(base.getTime() + TEMPORARY_TRANSFER_DEFAULT_VALIDITY_MS).toISOString();
}
