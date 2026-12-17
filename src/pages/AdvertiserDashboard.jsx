import { useEffect, useRef, useState } from "react";
import { addDoc, collection, getDocs, query, serverTimestamp, Timestamp, where } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { useTranslation } from "react-i18next";
import DashboardLayout from "../components/DashboardLayout";
import { auth, db } from "../firebase";
import { uploadAdvertisementMediaToCloudinary } from "../services/cloudinaryUpload";
import advertising from "../config/pricing/advertising";
import { verifyAdvertisingPackagePayment, reconcileAdvertisingPackageCheckouts, getAdvertisingPackageReceipt, getAdvertisingBankTransferQuote, initializeAdvertisingBankTransfer, verifyAdvertisingBankTransferReference, resumeAdvertisingBankTransfer, initializeAdvertisingCardCheckout, resumeAdvertisingCardCheckout } from "../services/advertisingPackagePayment";

// Resolve reporting through the same Cloudflare runtime configuration as checkout
// and receipts. Production remains pinned to the canonical live IFSE service by
// functions/api/checkout-config.js; isolated preview environments use their own backend.
async function getIFSEApiBaseUrl() {
  const response = await fetch("/api/checkout-config", { cache: "no-store" });
  const config = await response.json().catch(() => ({}));
  let apiBaseUrl = String(config?.apiBaseUrl || "").trim();
  while (apiBaseUrl.endsWith("/")) apiBaseUrl = apiBaseUrl.slice(0, -1);
  if (!response.ok || !apiBaseUrl) {
    throw new Error("Campaign reporting backend is not configured for this environment.");
  }
  return apiBaseUrl;
}

const makeAdTxRef = (uid, campaignId) => `INCLURA-AD-${uid || "USER"}-${campaignId || "CAMPAIGN"}`;

function temporaryTransferExpiry(transferResult) {
  const value = transferResult?.transfer?.expiresAt;
  if (!value) return null;
  const date = value?.toDate ? value.toDate() : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function isTemporaryTransferExpired(transferResult, nowMs = Date.now()) {
  const expiry = temporaryTransferExpiry(transferResult);
  return Boolean(expiry && expiry.getTime() <= nowMs);
}


function escapeReceiptText(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function buildAdvertisingReceiptHtml(receipt) {
  const amount = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(Number(receipt.amount));
  const details = [
    ["Receipt number", receipt.receiptNumber],
    ["Payment status", receipt.status],
    ["Date paid", new Date(receipt.paidAt).toLocaleString()],
    ["Advertiser", receipt.advertiserName],
    ["Account email", receipt.advertiserEmail],
    ["Campaign", receipt.campaignTitle],
    ["Package", receipt.packageName],
    ["Package duration", receipt.packageDuration],
    ["Package price", `USD ${amount}`],
    ...(receipt.paymentCurrency === "NGN" ? [
      ["Exchange rate", `1 USD = NGN ${Number(receipt.fxRate).toLocaleString("en-NG", { maximumFractionDigits: 4 })}`],
      ["Converted package amount", `NGN ${Number(receipt.baseAmountNgn).toLocaleString("en-NG")}`],
      ["Flutterwave fee", `NGN ${Number(receipt.providerFeeNgn).toLocaleString("en-NG")}`],
      ["Total bank transfer", `NGN ${Number(receipt.totalAmountNgn).toLocaleString("en-NG")}`],
      ["Amount received by Inclura", `NGN ${Number(receipt.paymentAmount).toLocaleString("en-NG")}`],
    ] : [["Amount paid", `${receipt.currency} ${amount}`]]),
    ["Payment method", receipt.paymentMethod === "bank_transfer" ? "Nigerian bank transfer" : "Flutterwave"],
    ["Payment provider", receipt.paymentProvider],
    ["Flutterwave transaction ID", receipt.transactionId],
    ["Flutterwave payment reference", receipt.paymentReference],
  ];
  const rows = details.map(([label, value]) =>
    `<tr><th>${escapeReceiptText(label)}</th><td>${escapeReceiptText(value)}</td></tr>`
  ).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeReceiptText(receipt.receiptNumber)} — Inclura receipt</title>
<style>
*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#172a27;margin:0;padding:32px;background:#f4f7f6}
.receipt{max-width:760px;margin:0 auto;background:#fff;padding:36px;border:1px solid #d5e2de}
.brand{color:#087f70;font-size:24px;font-weight:800;letter-spacing:.3px}
h1{font-size:25px;margin:24px 0 6px}.status{display:inline-block;background:#e3f7ef;color:#126443;padding:8px 12px;font-weight:700;border-radius:6px}
p{color:#52645f;line-height:1.5}table{width:100%;border-collapse:collapse;margin-top:24px}
th,td{text-align:left;padding:13px 10px;border-bottom:1px solid #e5ece9;vertical-align:top;overflow-wrap:anywhere}
th{width:38%;color:#52645f;font-weight:600}td{font-weight:600}
.note{font-size:12px;margin-top:28px;border-top:1px solid #e5ece9;padding-top:16px}
@media print{body{background:#fff;padding:0}.receipt{border:0;padding:12px;max-width:none}}
</style></head><body><main class="receipt">
<div class="brand">INCLURA</div><h1>Advertising Payment Receipt</h1>
<div class="status">${escapeReceiptText(receipt.status)}</div>
<p>This receipt confirms that Inclura's server verified the advertising package payment with Flutterwave.</p>
<table><tbody>${rows}</tbody></table>
<p class="note">Keep this receipt with your campaign records. This is an Inclura-issued receipt for the verified transaction shown above.</p>
</main></body></html>`;
}

async function downloadAdvertisingReceiptFile(campaign) {
  try {
    const receipt = await getAdvertisingPackageReceipt(campaign.id);
    const html = buildAdvertisingReceiptHtml(receipt);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeName = String(receipt.receiptNumber || "inclura-receipt").replace(/[^A-Za-z0-9_-]/g, "_");
    link.href = url;
    link.download = `${safeName}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    window.alert(error.message || "Your verified receipt could not be downloaded.");
  }
}

async function printAdvertisingReceipt(campaign) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    window.alert("Allow pop-ups for Inclura to open your payment receipt.");
    return;
  }
  printWindow.document.write("<!doctype html><title>Inclura receipt</title><p style='font-family:Arial;padding:24px'>Retrieving your verified receipt…</p>");
  printWindow.document.close();
  try {
    const receipt = await getAdvertisingPackageReceipt(campaign.id);
    printWindow.document.open();
    printWindow.document.write(buildAdvertisingReceiptHtml(receipt));
    printWindow.document.close();
    printWindow.focus();
    window.setTimeout(() => printWindow.print(), 350);
  } catch (error) {
    printWindow.close();
    window.alert(error.message || "Your verified receipt could not be opened.");
  }
}

function toLocalInput(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function clearFlutterwaveReturnParams() {
  const url = new URL(window.location.href);
  ["advertisingPayment", "campaignId", "status", "tx_ref", "transaction_id"].forEach((key) => url.searchParams.delete(key));
  window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
}

function FlutterwaveCardPayment({ campaign, onComplete }) {
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [notice, setNotice] = useState("");
  const [savedCheckoutUrl, setSavedCheckoutUrl] = useState("");
  const [checkoutBlocked, setCheckoutBlocked] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [pendingVerification, setPendingVerification] = useState(null);
  const processedReturnRef = useRef("");
  const closedReturnRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  const selected = advertising.find((item) => item.id === campaign.packageId && Number(item.usd) > 0);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  async function verifyReturnedPayment({ txRef, transactionId }) {
    if (!txRef || !/^\d{1,30}$/.test(String(transactionId || ""))) return;
    setBusy(true);
    setPendingVerification(null);
    closedReturnRef.current = false;
    setNotice("Verifying your payment with Flutterwave…");
    try {
      await verifyAdvertisingPackagePayment({
        campaignId: campaign.id, packageId: campaign.packageId, txRef, transactionId: String(transactionId),
      });
      clearFlutterwaveReturnParams();
      setNotice("Flutterwave confirmed your payment. Your campaign is activated and your Inclura receipt is ready.");
      await onCompleteRef.current?.();
    } catch (error) {
      setPendingVerification({ txRef, transactionId: String(transactionId) });
      setNotice(error.message || "Flutterwave payment could not be verified. Your campaign remains unpaid. You can retry verification without paying again.");
    } finally {
      setBusy(false);
    }
  }

  async function retryCheckoutReconciliation() {
    if (reconciling || busy || checking) return;
    setReconciling(true);
    setNotice("Checking the previous checkout directly with Flutterwave…");
    try {
      const reservation = await resumeAdvertisingCardCheckout(campaign.id, { closed: closedReturnRef.current });
      if (!reservation.pending) {
        closedReturnRef.current = false;
        setCheckoutBlocked(false);
        setSavedCheckoutUrl("");
        setNotice(reservation.message || "The previous checkout is no longer reserved. You can now continue with card checkout.");
        return;
      }
      if (reservation.paymentMethod === "card" && reservation.checkoutUrl) {
        closedReturnRef.current = false;
        setSavedCheckoutUrl(reservation.checkoutUrl);
        setCheckoutBlocked(false);
        setNotice("Your existing Flutterwave card checkout is ready to resume.");
        return;
      }
      if (reservation.paymentMethod === "bank_transfer") {
        const result = await resumeAdvertisingBankTransfer(campaign.id);
        if (result.lockReleased || result.pending === false) {
          setCheckoutBlocked(false);
          setSavedCheckoutUrl("");
          setNotice("Flutterwave has confirmed the previous checkout is no longer reserved. You can now continue with card checkout.");
        } else if (result.needsReconciliation || reservation.needsReconciliation) {
          const reconciled = await reconcileAdvertisingPackageCheckouts({ campaignId: campaign.id });
          if (reconciled.lockReleased || reconciled.pending === false) {
            setCheckoutBlocked(false);
            setSavedCheckoutUrl("");
            setNotice(reconciled.message || "Flutterwave has confirmed the previous checkout is no longer reserved. You can now continue with card checkout.");
          } else {
            setCheckoutBlocked(true);
            setNotice(reconciled.message || result.message || reservation.message || "Flutterwave has not yet conclusively resolved the previous checkout. No new payment has been started.");
          }
        } else {
          setCheckoutBlocked(true);
          setNotice(result.message || reservation.message || "Flutterwave has not yet conclusively resolved the previous checkout. No new payment has been started.");
        }
        return;
      }
      setCheckoutBlocked(true);
      setNotice(reservation.message || "Flutterwave has not yet conclusively resolved the previous checkout. No new payment has been started.");
    } catch (error) {
      setCheckoutBlocked(true);
      setNotice(error.message || "The previous checkout could not yet be reconciled. No payment has been started.");
    } finally {
      setReconciling(false);
    }
  }

  useEffect(() => {
    let active = true;
    setChecking(true);
    const params = new URLSearchParams(window.location.search);
    const prefix = `${makeAdTxRef(auth.currentUser?.uid, campaign.id)}-CARD-`;
    const returnedTxRef = String(params.get("tx_ref") || "");
    const returnedStatus = String(params.get("status") || "").toLowerCase();
    const returnedTransactionId = String(params.get("transaction_id") || "");
    const ownReturn = Boolean(returnedTxRef && returnedTxRef.startsWith(prefix));
    const ownSuccessfulReturn = ownReturn && returnedStatus === "successful" && /^\d{1,30}$/.test(returnedTransactionId);
    const ownClosedReturn = ownReturn && (returnedStatus === "cancelled" || returnedStatus === "failed");

    async function checkReservation() {
      if (ownSuccessfulReturn) {
        if (active) setChecking(false);
        return;
      }
      if (ownClosedReturn) {
        closedReturnRef.current = true;
        clearFlutterwaveReturnParams();
      }
      try {
        const reservation = await resumeAdvertisingCardCheckout(campaign.id, { closed: ownClosedReturn });
        if (!active) return;
        if (!reservation.pending) {
          closedReturnRef.current = false;
          setCheckoutBlocked(false);
          setSavedCheckoutUrl("");
          if (reservation.lockReleased) {
            setNotice(reservation.message || "The previous checkout is no longer reserved. You can now continue with card checkout.");
          } else if (ownClosedReturn) {
            setNotice("The previous Flutterwave checkout was not completed. You can start a fresh card checkout now.");
          } else {
            setNotice("The previous checkout is no longer reserved. You can now continue with card checkout.");
          }
          return;
        }
        if (reservation.paymentMethod === "card" && reservation.checkoutUrl) {
          setSavedCheckoutUrl(reservation.checkoutUrl);
          setCheckoutBlocked(false);
          setNotice("Your existing Flutterwave card checkout is ready. You can resume it without creating another payment reference.");
          return;
        }
        if (reservation.paymentMethod === "bank_transfer") {
          setCheckoutBlocked(true);
          try {
            const transfer = await resumeAdvertisingBankTransfer(campaign.id);
            if (!active) return;
            if (transfer.lockReleased || transfer.pending === false) {
              setCheckoutBlocked(false);
              setSavedCheckoutUrl("");
              setNotice(transfer.message || "Flutterwave has confirmed the previous checkout is no longer reserved. You can now start a new card checkout.");
            } else if (transfer.needsReconciliation || reservation.needsReconciliation) {
              const reconciled = await reconcileAdvertisingPackageCheckouts({ campaignId: campaign.id });
              if (!active) return;
              if (reconciled.lockReleased || reconciled.pending === false) {
                setCheckoutBlocked(false);
                setSavedCheckoutUrl("");
                setNotice(reconciled.message || "Flutterwave has confirmed the previous checkout is no longer reserved. You can now start a new card checkout.");
              } else {
                setCheckoutBlocked(true);
                setNotice(reconciled.message || transfer.message || reservation.message || "The older bank-transfer checkout still needs Flutterwave reconciliation. No new payment has been started.");
              }
            } else {
              setCheckoutBlocked(true);
              setNotice(transfer.message || reservation.message || "The older bank-transfer checkout still needs Flutterwave reconciliation. No new payment has been started.");
            }
          } catch (error) {
            if (active) {
              setCheckoutBlocked(true);
              setNotice(error.message || reservation.message || "The previous checkout needs reconciliation before card payment can continue.");
            }
          }
          return;
        }
        setCheckoutBlocked(true);
        setNotice(reservation.message || "An existing checkout needs reconciliation before a new card checkout can be created.");
      } catch (error) {
        if (active) {
          setCheckoutBlocked(true);
          setNotice(error.message || "The existing checkout status could not be retrieved.");
        }
      } finally {
        if (active) setChecking(false);
      }
    }

    void checkReservation();
    return () => { active = false; };
  }, [campaign.id]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const txRef = String(params.get("tx_ref") || "");
    const transactionId = String(params.get("transaction_id") || "");
    const status = String(params.get("status") || "").toLowerCase();
    const prefix = `${makeAdTxRef(auth.currentUser?.uid, campaign.id)}-CARD-`;
    if (status !== "successful" || !txRef.startsWith(prefix) || !/^\d{1,30}$/.test(transactionId)) return;
    if (processedReturnRef.current === txRef) return;
    processedReturnRef.current = txRef;
    void verifyReturnedPayment({ txRef, transactionId });
  }, [campaign.id, campaign.packageId]);

  async function continueToFlutterwave() {
    if (!selected || !auth.currentUser || busy || checking || reconciling || checkoutBlocked || pendingVerification) return;
    if (savedCheckoutUrl) {
      window.location.assign(savedCheckoutUrl);
      return;
    }
    setBusy(true);
    setPendingVerification(null);
    setNotice("Creating your secure Flutterwave checkout…");
    try {
      const txRef = `${makeAdTxRef(auth.currentUser.uid, campaign.id)}-CARD-${Date.now()}`;
      const result = await initializeAdvertisingCardCheckout({
        campaignId: campaign.id, packageId: campaign.packageId, txRef,
      });
      if (!result.checkoutUrl || !result.checkoutUrl.startsWith("https://checkout.flutterwave.com/")) {
        throw new Error("Inclura did not receive a valid Flutterwave hosted checkout link.");
      }
      window.location.assign(result.checkoutUrl);
    } catch (error) {
      const message = error.message || "Flutterwave checkout could not be opened.";
      let blocked = false;
      try {
        const reservation = await resumeAdvertisingCardCheckout(campaign.id);
        if (reservation.pending) {
          if (reservation.paymentMethod === "card" && reservation.checkoutUrl) {
            setSavedCheckoutUrl(reservation.checkoutUrl);
            setCheckoutBlocked(false);
            setNotice("Your existing Flutterwave card checkout is ready to resume.");
          } else {
            blocked = true;
            setNotice(reservation.message || message);
          }
        } else {
          setSavedCheckoutUrl("");
          setCheckoutBlocked(false);
          setNotice(`${message} You can try again now.`);
        }
      } catch (reconcileError) {
        blocked = true;
        setNotice(message);
      }
      setCheckoutBlocked(blocked);
      setBusy(false);
    }
  }

  if (!selected || campaign.status !== "awaiting_payment" || campaign.paymentStatus === "paid") return null;
  return (
    <section style={{ marginTop: "14px", padding: "14px", border: "1px solid #0f766e", borderRadius: "12px" }}>
      <strong>Pay securely with card via Flutterwave</strong>
      <p style={{ color: "#cbd5e1", fontSize: "13px" }}>
        Package: {selected.name || selected.id} · USD {Number(selected.usd).toFixed(2)}. Inclura will open Flutterwave's hosted checkout. Your campaign is activated and your Inclura receipt is issued only after server-side payment verification.
      </p>
      {notice && <p role="status" aria-live="polite" style={{ color: "#99f6e4", fontSize: "13px" }}>{notice}</p>}
      <button type="button" disabled={busy || checking || reconciling || checkoutBlocked || Boolean(pendingVerification)} onClick={continueToFlutterwave}
        style={{ ...buttonStyle, background: "#0f766e", color: "#fff", opacity: checkoutBlocked || checking || pendingVerification ? 0.55 : 1 }}>
        {checking ? "Checking secure checkout status…" : busy ? "Connecting to Flutterwave…" : savedCheckoutUrl ? "Resume existing Flutterwave card checkout" : `Continue to Flutterwave — USD ${Number(selected.usd).toFixed(2)}`}
      </button>
      {pendingVerification && !busy && (
        <button type="button" onClick={() => verifyReturnedPayment(pendingVerification)}
          style={{ ...buttonStyle, marginTop: "10px", background: "#0f766e", color: "#fff" }}>
          Retry payment verification
        </button>
      )}
      {checkoutBlocked && (
        <button type="button" disabled={busy || checking || reconciling} onClick={retryCheckoutReconciliation}
          style={{ ...buttonStyle, marginTop: "10px", background: "#334155", color: "#fff", opacity: reconciling ? 0.7 : 1 }}>
          {reconciling ? "Checking Flutterwave…" : "Retry secure checkout status check"}
        </button>
      )}
    </section>
  );
}

function NigerianBankTransferPayment({ campaign, onComplete }) {
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const [txRef, setTxRef] = useState("");
  const [reconciliationMessage, setReconciliationMessage] = useState("");
  const [reconciliationOutcomes, setReconciliationOutcomes] = useState([]);
  const [checkoutNotice, setCheckoutNotice] = useState("");
  const [clockNow, setClockNow] = useState(() => Date.now());
  const selected = advertising.find((item) => item.id === campaign.packageId && Number(item.usd) > 0);

  useEffect(() => {
    let active = true;
    resumeAdvertisingBankTransfer(campaign.id).then((result) => {
      if (!active) return;
      if (result.pending && result.needsReconciliation) {
        setTransfer(null);
        setTxRef("");
        setReconciliationMessage(result.message || "This checkout is reserved and needs secure reconciliation. Do not create another payment or transfer money.");
        setReconciliationOutcomes(result.outcome === "successful" && result.transactionId
          ? [{
            txRef: result.txRef, outcome: "successful", providerStatus: "successful",
            transactionId: result.transactionId,
          }]
          : result.outcome && result.reasonCode
            ? [{
              txRef: result.txRef, outcome: result.outcome, reasonCode: result.reasonCode,
              providerStatus: result.providerStatus, httpStatus: result.httpStatus,
              providerMessage: result.providerMessage, transferExpired: result.transferExpired,
              transferExpiredAt: result.transferExpiredAt,
              providerResponseStatus: result.providerResponseStatus,
              providerTransactionListConfirmedEmpty: result.providerTransactionListConfirmedEmpty,
              providerLookupEndpoint: result.providerLookupEndpoint,
            }]
            : []);
      } else if (result.pending && result.transfer) {
        if (isTemporaryTransferExpired(result)) {
          setTransfer(null);
          setTxRef("");
          setReconciliationMessage("The temporary transfer account expired. Do not send money to those details. Flutterwave must confirm the payment reference before a new checkout can be created.");
        } else {
          setTransfer(result);
          setTxRef(result.txRef);
          setReconciliationMessage("");
          setCheckoutNotice("");
        }
      } else if (result.lockReleased) {
        setTransfer(null);
        setTxRef("");
        setQuote(null);
        setReconciliationMessage("");
        setCheckoutNotice(result.message || "The expired temporary transfer account was safely released. The campaign remains unpaid; request a fresh transfer quote.");
      }
    }).catch((error) => {
      console.warn("Reserved advertiser bank transfer could not be resumed:", error);
      if (active) setReconciliationMessage(error.message || "The reserved checkout could not be retrieved. Do not create another payment.");
    });
    return () => { active = false; };
  }, [campaign.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  async function reconcileExistingCheckouts() {
    if (!auth.currentUser || busy) return;
    setBusy(true);
    try {
      const result = await reconcileAdvertisingPackageCheckouts({ campaignId: campaign.id });
      setReconciliationOutcomes(Array.isArray(result.outcomes) ? result.outcomes : []);
      if (result.lockReleased) {
        setReconciliationMessage("");
        setTransfer(null);
        setTxRef("");
        setQuote(null);
        setCheckoutNotice(result.message || "Flutterwave confirmed that the existing expired or failed checkout cannot settle. The reservation has been safely released. The campaign is still unpaid; you may now request a fresh transfer quote.");
        window.alert("Flutterwave confirmed that every existing checkout failed or expired. The reservation has been safely released. The campaign is still unpaid; you may now request a fresh transfer quote.");
      } else {
        const foundSuccessful = (result.outcomes || []).some((item) => item.outcome === "successful");
        setTransfer(null);
        setTxRef("");
        setCheckoutNotice("");
        setReconciliationMessage(foundSuccessful
          ? "Flutterwave found a successful payment reference, but it has not yet been applied to the campaign. Do not create another payment; verify the existing payment."
          : result.message || "Flutterwave could not conclusively confirm every existing checkout as failed. The reservation remains protected. Do not create another payment or transfer money.");
      }
    } catch (error) {
      setReconciliationMessage(error.message || "Existing Flutterwave checkouts could not be reconciled. Do not create another payment.");
    } finally {
      setBusy(false);
    }
  }

  async function finalizeReconciledCheckout(item) {
    if (!item?.txRef || !item?.transactionId || busy) return;
    setBusy(true);
    try {
      await verifyAdvertisingPackagePayment({
        campaignId: campaign.id, packageId: campaign.packageId,
        transactionId: String(item.transactionId), txRef: item.txRef,
      });
      await onComplete?.();
      setReconciliationMessage("");
      setReconciliationOutcomes([]);
      window.alert("Payment verified. Your campaign is activated and its verified receipt is available.");
    } catch (error) {
      window.alert(error.message || "Payment could not be verified. Your campaign remains unpaid.");
    } finally {
      setBusy(false);
    }
  }

  async function requestQuote() {
    if (!selected || !auth.currentUser || busy || reconciliationMessage || transfer) return;
    setBusy(true);
    setTransfer(null);
    try {
      const result = await getAdvertisingBankTransferQuote({
        campaignId: campaign.id, packageId: campaign.packageId,
      });
      setQuote(result);
      setCheckoutNotice("");
    } catch (error) {
      window.alert(error.message || "A live transfer quote could not be obtained.");
    } finally {
      setBusy(false);
    }
  }

  async function createTransfer() {
    if (!quote || !selected || !auth.currentUser || busy) return;
    setBusy(true);
    try {
      const reference = `${makeAdTxRef(auth.currentUser.uid, campaign.id)}-BT-${Date.now()}`;
      const result = await initializeAdvertisingBankTransfer({
        campaignId: campaign.id, packageId: campaign.packageId,
        quoteId: quote.quoteId, txRef: reference,
      });
      setTransfer(result);
      setTxRef(result.txRef);
      setCheckoutNotice("");
    } catch (error) {
      try {
        const resumed = await resumeAdvertisingBankTransfer(campaign.id);
        if (resumed.pending && resumed.transfer && !resumed.needsReconciliation) {
          setTransfer(resumed);
          setTxRef(resumed.txRef);
          window.alert("The reserved checkout was recovered. Use the bank details shown; do not create another payment.");
          return;
        }
      } catch (resumeError) {
        console.warn("Reserved bank transfer could not be resumed after an initialization error:", resumeError);
      }
      window.alert(error.message || "Flutterwave could not create bank-transfer details.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmTransfer() {
    if (!transfer || isTemporaryTransferExpired(transfer, clockNow) || !txRef || busy) return;
    setBusy(true);
    try {
      const found = await verifyAdvertisingBankTransferReference({ txRef });
      await verifyAdvertisingPackagePayment({
        campaignId: campaign.id, packageId: campaign.packageId,
        transactionId: found.transactionId, txRef,
      });
      await onComplete?.();
      window.alert("Bank transfer verified. Your campaign is activated and its verified receipt is available.");
      setTransfer(null);
      setQuote(null);
    } catch (error) {
      window.alert(error.message || "The transfer has not been verified yet. Your campaign remains unpaid.");
    } finally {
      setBusy(false);
    }
  }

  if (!selected || campaign.status !== "awaiting_payment" || campaign.paymentStatus === "paid") return null;
  const transferExpired = Boolean(transfer && isTemporaryTransferExpired(transfer, clockNow));
  const visibleTransfer = transfer && !transferExpired ? transfer : null;
  const expiryNotice = transferExpired
    ? `The temporary transfer account expired${temporaryTransferExpiry(transfer) ? ` at ${temporaryTransferExpiry(transfer).toLocaleString()}` : ""}. Do not send money to those details. Flutterwave must confirm the payment reference before a new checkout can be created.`
    : "";
  const displayedReconciliationMessage = reconciliationMessage || expiryNotice;
  return (
    <section style={{ marginTop: "14px", padding: "14px", border: "1px solid #0f766e", borderRadius: "12px" }}>
      <strong>Nigerian bank transfer (NGN)</strong>
      <p style={{ color: "#cbd5e1", fontSize: "13px" }}>The USD package price is converted using the current published USD/NGN reference rate. Inclura sends the converted package amount to Flutterwave; Flutterwave adds its quoted bank-transfer fee once to the amount shown for you to transfer.</p>
      {checkoutNotice && !displayedReconciliationMessage && !visibleTransfer && (
        <p role="status" style={{ color: "#99f6e4", fontSize: "13px" }}>{checkoutNotice}</p>
      )}
      {displayedReconciliationMessage && !visibleTransfer && (
        <>
          <p role="alert" style={{ color: "#fbbf24", fontSize: "13px" }}>{displayedReconciliationMessage} Do not create another checkout or send money until Inclura confirms the existing Flutterwave reference.</p>
          <button type="button" disabled={busy} onClick={reconcileExistingCheckouts} style={{ ...buttonStyle, background: "#0f766e", color: "#fff" }}>
            {busy ? "Checking existing Flutterwave references…" : "Check existing payment references"}
          </button>
          {reconciliationOutcomes.length > 0 && (
            <div role="status" aria-live="polite" style={{ marginTop: "12px", padding: "12px", border: "1px solid #475569", borderRadius: "10px", color: "#e2e8f0" }}>
              <strong>Flutterwave reference checks</strong>
              <ul style={{ marginBottom: 0, paddingLeft: "20px" }}>
                {reconciliationOutcomes.map((item, index) => (
                  <li key={item.txRef || index} style={{ marginTop: "8px", overflowWrap: "anywhere" }}>
                    <span>{item.txRef ? `Reference ending …${String(item.txRef).slice(-8)}` : "Checkout reference"}: </span>
                    <strong>{item.outcome === "terminal_failed" ? (["expired_transfer_no_transaction_after_grace", "expired_transfer_no_transaction_after_72h"].includes(item.retirementRule) ? "Expired account retired — provider checks found no transaction" : ["uninitialized_bank_transfer_no_transaction_after_grace", "uninitialized_bank_transfer_no_transaction_after_24h"].includes(item.retirementRule) ? "Uninitialized checkout retired — provider checks found no transaction" : item.transferExpired ? "Expired account retired — provider confirmed payment cannot settle" : "Provider confirmed failed") : item.outcome === "legacy_client_checkout_uninitialized" ? "Old client checkout retired — no provider transaction" : item.outcome === "pending" ? `Still ${item.providerStatus || "pending"}` : item.outcome === "successful" ? "Provider reports successful — manual verification required" : "Not conclusively verified"}</strong>
                    {item.transferExpired && <span> · Temporary transfer account expired{item.transferExpiredAt ? ` ${new Date(item.transferExpiredAt).toLocaleString()}` : ""}</span>}
                    {item.retirementEligibleAt && <span> · Post-expiry reconciliation window ends {new Date(item.retirementEligibleAt).toLocaleString()}</span>}
                    {item.reasonCode && <span> · {({
                      checkout_record_mismatch: "Local checkout record is incomplete or inconsistent",
                      checkout_record_missing: "The active reservation has no matching checkout record; it remains protected pending support reconciliation",
                      provider_reference_not_found: `Flutterwave's reference lookup and full transaction search found no transaction (HTTP ${item.httpStatus || "error"})${item.providerMessage ? `: ${item.providerMessage}` : ""}. No terminal failure was confirmed; the checkout remains protected pending authoritative provider confirmation`,
                      expired_transfer_no_provider_transaction: "The temporary transfer account expired. Flutterwave's reference lookup and complete transaction search found no transaction, but no terminal failure was confirmed. The reservation remains protected pending authoritative provider confirmation.",
                      uninitialized_checkout_no_provider_transaction: "This server checkout has no usable bank details and Flutterwave has not confirmed a terminal outcome. The reservation remains protected pending authoritative provider confirmation.",
                      legacy_client_checkout_no_provider_transaction: "This older client-side checkout never received bank-transfer details or a Flutterwave transaction. Both Flutterwave checks returned no transaction, so it was retired and recorded for audit. The campaign remains unpaid.",
                      provider_http_error: `Flutterwave returned HTTP ${item.httpStatus || "error"}${item.providerMessage ? `: ${item.providerMessage}` : ""}`,
                      provider_lookup_unconfirmed: `Flutterwave lookup response was ${item.providerResponseStatus || "unconfirmed"}${item.providerMessage ? `: ${item.providerMessage}` : ""}`,
                      provider_id_verification_http_error: `Flutterwave could not verify the transaction by ID (HTTP ${item.httpStatus || "error"})${item.providerMessage ? `: ${item.providerMessage}` : ""}. The checkout stays protected`,
                      provider_id_lookup_unconfirmed: `Flutterwave transaction verification response was ${item.providerResponseStatus || "unconfirmed"}${item.providerMessage ? `: ${item.providerMessage}` : ""}`,
                      provider_transaction_mismatch: "Flutterwave returned transaction details that do not match this checkout's reference, amount, currency, customer or total. The checkout stays protected",
                      provider_transaction_id_missing: "Flutterwave did not return a valid transaction ID. The checkout stays protected",
                      provider_search_http_error: `Flutterwave transaction search returned HTTP ${item.httpStatus || "error"}${item.providerMessage ? `: ${item.providerMessage}` : ""}. The checkout stays protected`,
                      provider_search_unconfirmed: `Flutterwave transaction search response was ${item.providerResponseStatus || "unconfirmed"}${item.providerMessage ? `: ${item.providerMessage}` : ""}`,
                      provider_search_metadata_missing: "Flutterwave transaction search did not confirm that all result pages were checked. The checkout stays protected",
                      provider_search_incomplete: "Flutterwave transaction search stopped before every page was checked. The checkout stays protected",
                      provider_search_page_limit: "Flutterwave transaction search exceeded the safe page limit. The checkout stays protected",
                      provider_search_metadata_mismatch: "Flutterwave transaction search returned inconsistent pagination metadata. The checkout stays protected",
                      successful_reference_mismatch: "Provider success did not match the saved campaign payment details",
                      provider_unreachable: "Flutterwave could not be reached during verification",
                      unrecognized_provider_status: `Unrecognized provider payment status: ${item.providerStatus || "unknown"}`,
                      provider_status_missing: "Flutterwave did not return a payment status",
                    })[item.reasonCode] || "Additional verification is required"}</span>}
                    {item.sourceCollection && (
                      <div style={{ marginTop: "4px", fontSize: "12px", color: "#cbd5e1" }}>
                        Record: {item.sourceCollection}/{item.checkoutDocumentId || "unknown"} · document {item.checkoutDocumentExists ? "found" : "missing"} · active lock match: {item.activeLockReferenceMatches ? "yes" : "no"} · lookup: {item.providerLookupEndpoint || "not called"}
                      </div>
                    )}
                    {item.outcome === "successful" && item.transactionId && (
                      <button type="button" disabled={busy} onClick={() => finalizeReconciledCheckout(item)} style={{ ...buttonStyle, marginTop: "8px", marginLeft: "8px" }}>
                        {busy ? "Verifying…" : "Verify and activate campaign"}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {!displayedReconciliationMessage && !quote && !transfer && (
        <button type="button" disabled={busy} onClick={requestQuote} style={{ ...buttonStyle, background: "#0f766e", color: "#fff" }}>
          {busy ? "Getting current rate and fee…" : "Get naira transfer amount"}
        </button>
      )}
      {!displayedReconciliationMessage && quote && !transfer && (
        <div style={{ color: "#e2e8f0", fontSize: "14px" }}>
          <p>Package price: USD {Number(quote.packagePriceUsd).toFixed(2)}</p>
          <p>Exchange rate: 1 USD = NGN {Number(quote.fxRate).toLocaleString("en-NG", { maximumFractionDigits: 4 })}</p>
          <p>Package converted: NGN {Number(quote.baseAmountNgn).toLocaleString("en-NG")}</p>
          <p>Flutterwave customer fee: NGN {Number(quote.providerFeeNgn).toLocaleString("en-NG")}</p>
          <strong>Total transfer: NGN {Number(quote.totalAmountNgn).toLocaleString("en-NG")}</strong>
          <p style={{ fontSize: "12px", color: "#94a3b8" }}>Quote expires: {new Date(quote.expiresAt).toLocaleString()}</p>
          <button type="button" disabled={busy} onClick={createTransfer} style={{ ...buttonStyle, background: "#0f766e", color: "#fff" }}>
            {busy ? "Creating transfer account…" : "Confirm and generate bank account"}
          </button>
        </div>
      )}
      {visibleTransfer && (
        <div style={{ color: "#e2e8f0", fontSize: "14px" }}>
          <p><strong>Bank:</strong> {visibleTransfer.transfer.bank}</p>
          <p><strong>Account number:</strong> {visibleTransfer.transfer.accountNumber}</p>
          <p><strong>Exact amount:</strong> NGN {Number(visibleTransfer.totalAmountNgn).toLocaleString("en-NG")}</p>
          {visibleTransfer.transfer.expiresAt && <p><strong>Account expires:</strong> {new Date(visibleTransfer.transfer.expiresAt).toLocaleString()}</p>}
          <p>Transfer the exact amount to this temporary account. Do not transfer to any other account.</p>
          <button type="button" disabled={busy} onClick={confirmTransfer} style={{ ...buttonStyle, background: "#0f766e", color: "#fff" }}>
            {busy ? "Checking Flutterwave…" : "I have transferred — verify payment"}
          </button>
          <small style={{ display: "block", color: "#94a3b8", marginTop: "8px" }}>Inclura will activate the campaign only after Flutterwave confirms the funds.</small>
        </div>
      )}
    </section>
  );
}

function AdvertiserDashboard() {
  const { t } = useTranslation();
  const [campaigns, setCampaigns] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [appealDrafts, setAppealDrafts] = useState({});
  const [campaignActionBusy, setCampaignActionBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [creativeFile, setCreativeFile] = useState(null);
  const [selectedPackageId, setSelectedPackageId] = useState("small");
  const selectedPackage = advertising.find((item) => item.id === selectedPackageId) || null;
  const fixedPricePackage = Boolean(selectedPackage && Number(selectedPackage.usd) > 0);
  const [form, setForm] = useState(() => ({
    title: "",
    advertiserName: "",
    description: "",
    type: "image",
    budget: "",
    dailyBudgetUsd: "",
    country: "Nigeria",
    state: "",
    city: "",
    minAge: "",
    maxAge: "",
    ctaLabel: "Learn more",
    ctaUrl: "",
    startAt: toLocalInput(new Date()),
    endAt: toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
  }));

  async function loadCampaigns() {
    const user = auth.currentUser;
    if (!user) {
      setCampaigns([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // Recover legacy campaigns only through the server's verified-email ownership check.
      // The endpoint refuses paid or checkout-linked records and preserves moderation/payment state.
      try {
        const [token, apiBase] = await Promise.all([user.getIdToken(), getIFSEApiBaseUrl()]);
        const recoveryResponse = await fetch(`${apiBase}/api/advertising-packages/recover-campaign-ownership`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        const recovery = await recoveryResponse.json().catch(() => ({}));
        if (!recoveryResponse.ok || recovery.success !== true) {
          throw new Error(recovery.message || "Verified campaign ownership recovery was unavailable.");
        }
        if (Number(recovery.recoveredCount) > 0) {
          setMessage(`${recovery.recoveredCount} existing unpaid campaign(s) restored. Their review and payment status remain unchanged.`);
        }
      } catch (recoveryError) {
        // Existing campaigns already owned by this account remain available even if recovery is unavailable.
        console.warn("Verified-email advertiser campaign recovery was not completed:", recoveryError);
      }

      const snapshot = await getDocs(query(
        collection(db, "advertisements"),
        where("advertiserId", "==", user.uid)
      ));
      const campaignRows = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
      const appealSnapshot = await getDocs(query(collection(db, "advertisementAppeals"), where("advertiserId", "==", user.uid)));
      setAppeals(appealSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      const paidPackages = campaignRows.filter((campaign) =>
        ["small", "local", "regional"].includes(campaign.packageId) && campaign.paymentStatus === "paid"
      );
      if (paidPackages.length) {
        const [token, ifseApiBaseUrl] = await Promise.all([
          user.getIdToken(),
          getIFSEApiBaseUrl(),
        ]);
        const reporting = await Promise.all(paidPackages.map(async (campaign) => {
          try {
            const response = await fetch(`${ifseApiBaseUrl}/api/advertisements/${encodeURIComponent(campaign.id)}/metrics`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!response.ok) throw new Error(`Reporting request failed: ${response.status}`);
            const payload = await response.json();
            return [campaign.id, payload.metrics];
          } catch (error) {
            console.error("Paid package reporting load failed:", campaign.id, error);
            return [campaign.id, null];
          }
        }));
        const metricsByCampaign = new Map(reporting);
        setCampaigns(campaignRows.map((campaign) => {
          const metrics = metricsByCampaign.get(campaign.id);
          return metrics ? {
            ...campaign,
            impressions: metrics.lifetime.impressions,
            clicks: metrics.lifetime.clicks,
            packageMetricsToday: metrics.today,
            packageMetricsUnavailable: false,
          } : {
            ...campaign,
            packageMetricsUnavailable: paidPackages.some((item) => item.id === campaign.id),
          };
        }));
      } else {
        setCampaigns(campaignRows);
      }
    } catch (error) {
      console.error("Advertiser campaigns load failed:", error);
      setMessage(t("advertising.loadFailed", { defaultValue: "Campaign records could not be loaded." }));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Wait for Firebase to restore the session before querying advertiser-owned campaigns.
    // A one-time mount read can run while currentUser is still null and falsely show an empty list.
    const unsubscribe = onAuthStateChanged(auth, () => {
      void loadCampaigns();
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    const start = new Date(form.startAt);
    const days = Number(String(selectedPackage?.duration || "").match(/\d+/)?.[0] || 0);
    if (!Number.isNaN(start.getTime()) && days > 0) {
      const end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
      setForm((previous) => ({ ...previous, endAt: toLocalInput(end) }));
    }
  }, [form.startAt, selectedPackageId]);

  function updateField(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  function handleCreativeChange(event) {
    const file = event.target.files?.[0] || null;
    setCreativeFile(file);
    if (file) updateField("type", file.type.startsWith("video/") ? "video" : "image");
  }


  async function manageCampaign(campaign, action) {
    const user = auth.currentUser;
    if (!user || campaignActionBusy) return;
    setCampaignActionBusy(campaign.id);
    setMessage("");
    try {
      const token = await user.getIdToken();
      const apiBase = await getIFSEApiBaseUrl();
      const response = await fetch(`${apiBase}/api/advertisements/${encodeURIComponent(campaign.id)}/control`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true || result.deliveryProjectionSynced !== true) {
        throw new Error(result.message || "Campaign control could not be confirmed.");
      }
      setMessage(action === "pause" ? "Campaign paused. It will no longer be delivered." : "Campaign resumed and delivery eligibility rechecked.");
      await loadCampaigns();
    } catch (error) {
      setMessage(error?.message || "Campaign control could not be saved.");
    } finally {
      setCampaignActionBusy("");
    }
  }

  async function submitAppeal(campaign) {
    const user = auth.currentUser;
    const reason = String(appealDrafts[campaign.id] || "").trim();
    if (!user || reason.length < 20 || reason.length > 2000 || campaignActionBusy) return;
    setCampaignActionBusy(campaign.id);
    setMessage("");
    try {
      const token = await user.getIdToken();
      const apiBase = await getIFSEApiBaseUrl();
      const response = await fetch(`${apiBase}/api/advertisements/${encodeURIComponent(campaign.id)}/appeals`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true) throw new Error(result.message || "Appeal could not be submitted.");
      setAppealDrafts((previous) => ({ ...previous, [campaign.id]: "" }));
      setMessage("Your appeal has been submitted for administrator review.");
      await loadCampaigns();
    } catch (error) {
      setMessage(error?.message || "Appeal could not be submitted.");
    } finally {
      setCampaignActionBusy("");
    }
  }

  async function createCampaign(event) {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      setMessage(t("advertising.signIn", { defaultValue: "Please sign in again." }));
      return;
    }
    if (!fixedPricePackage || !form.title.trim() || !form.description.trim() || !form.ctaUrl.trim()) {
      setMessage(t("advertising.required", { defaultValue: "Select a priced advertising package and enter the campaign title, description and HTTPS destination." }));
      return;
    }
    const start = new Date(form.startAt);
    const durationDays = Number(String(selectedPackage.duration || "").match(/\d+/)?.[0] || 0);
    const end = new Date(start.getTime() + durationDays * 24 * 60 * 60 * 1000);
    const selectedStates = String(form.state || "").split(",").map((value) => value.trim()).filter(Boolean);
    if (!durationDays || (selectedPackage.id === "local" && selectedStates.length !== 1) || (selectedPackage.id === "regional" && selectedStates.length !== 4)) {
      setMessage(selectedPackage.id === "local" ? "Enter exactly one state for a Local Campaign." : selectedPackage.id === "regional" ? "Enter exactly four comma-separated states for a Regional Campaign." : "The selected package duration is invalid.");
      return;
    }
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      setMessage(t("advertising.scheduleInvalid", { defaultValue: "Choose a valid campaign start and end time." }));
      return;
    }
    if (start.getTime() < Date.now() - 60000) {
      setMessage(t("advertising.startFuture", { defaultValue: "The campaign start time cannot be in the past." }));
      return;
    }
    let ctaUrl = "";
    if (form.ctaUrl.trim()) {
      try {
        const parsed = new URL(form.ctaUrl.trim());
        if (parsed.protocol !== "https:") throw new Error("HTTPS required");
        ctaUrl = parsed.toString();
      } catch {
        setMessage(t("advertising.ctaInvalid", { defaultValue: "Enter a valid HTTPS destination link for your call to action." }));
        return;
      }
    }
    if (form.type !== "text" && !creativeFile) {
      setMessage(t("advertising.creativeRequired", { defaultValue: "Choose an image or video creative for this campaign." }));
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      let creativeUrl = "";
      if (form.type !== "text") {
        setUploading(true);
        setUploadProgress(0);
        const uploaded = await uploadAdvertisementMediaToCloudinary(creativeFile, setUploadProgress);
        creativeUrl = uploaded.secureUrl;
        setUploading(false);
      }

      await addDoc(collection(db, "advertisements"), {
        advertiserId: user.uid,
        advertiserEmail: user.email || "",
        advertiserName: form.advertiserName.trim() || user.displayName || user.email?.split("@")[0] || "Inclura advertiser",
        title: form.title.trim(),
        description: form.description.trim(),
        type: form.type,
        creativeUrl,
        ctaLabel: form.ctaLabel.trim() || "Learn more",
        ctaUrl,
        budget: Number(selectedPackage.usd),
        packageId: selectedPackage.id,
        packagePriceUsd: Number(selectedPackage.usd),
        packageDurationDays: durationDays,
        paymentStatus: "pending",
        targeting: { country: form.country.trim() || "Nigeria", states: selectedStates },
        dailyBudgetUsd: 0,
        maxImpressions: 0,
        startAt: Timestamp.fromDate(start),
        endAt: Timestamp.fromDate(end),
        status: "pending",
        impressions: 0,
        clicks: 0,
        spentUsd: 0,
        dailySpendUsd: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCreativeFile(null);
      setForm((previous) => ({
        ...previous,
        title: "",
        advertiserName: "",
        description: "",
        type: "image",
        budget: "",
        dailyBudgetUsd: "",
        state: "",
        city: "",
        minAge: "",
        maxAge: "",
        ctaUrl: "",
        startAt: toLocalInput(new Date()),
        endAt: toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
      }));
      setMessage("Campaign submitted for administrator content review. No payment is collected at submission. If cleared, secure payment becomes available; IFSE verifies payment before activation. Your full package duration begins after payment confirmation.");
      await loadCampaigns();
    } catch (error) {
      console.error("Campaign creation failed:", error);
      setMessage(error?.message || t("advertising.createFailed", { defaultValue: "Campaign could not be submitted. Check your account permissions." }));
    } finally {
      setUploading(false);
      setSaving(false);
    }
  }

  return (
    <DashboardLayout>
      <main style={{ color: "white", maxWidth: "1100px", margin: "0 auto", padding: "8px" }}>
        <h1>📢 {t("advertising.title", { defaultValue: "Advertiser Dashboard" })}</h1>
        <p style={{ color: "#cbd5e1", lineHeight: 1.6 }}>
          {t("advertising.description", { defaultValue: "Create image, video or text campaigns. Every submission is reviewed before it can appear between community posts." })}
        </p>

        <form onSubmit={createCampaign} style={card}>
          <h2 style={{ marginTop: 0 }}>＋ {t("advertising.createCampaign", { defaultValue: "Create a campaign" })}</h2>
          <div style={grid}>
            <label>Advertising package
              <select value={selectedPackageId} onChange={(event) => setSelectedPackageId(event.target.value)} style={input}>
                {advertising.map((item) => (
                  <option key={item.id} value={item.id}>{item.name} — {Number(item.usd) > 0 ? `${Number(item.usd).toLocaleString()} USD / ${item.duration}` : `${item.pricing || "Negotiated quotation"} / ${item.duration}`}</option>
                ))}
              </select>
              {selectedPackage && (
                <div style={{ color: "#cbd5e1", marginTop: "8px", lineHeight: 1.6 }}>
                  <strong style={{ color: "#99f6e4" }}>{Number(selectedPackage.usd) > 0 ? `Fixed package price: USD ${Number(selectedPackage.usd).toLocaleString()}` : `Commercial terms: ${selectedPackage.pricing || "Negotiated quotation"}`} · {selectedPackage.duration} · {selectedPackage.coverage}</strong>
                  <p><strong>What you gain</strong></p>
                  <ul>{(selectedPackage.benefits || []).map((item) => <li key={item}>{item}</li>)}</ul>
                  <p><strong>Included service deliverables</strong></p>
                  <ul>{(selectedPackage.deliverables || []).map((item) => <li key={item}>{item}</li>)}</ul>
                  <p><strong>Monitoring and measurement</strong>: {(selectedPackage.measurement?.metrics || []).join(", ")}.</p>
                  <small>{selectedPackage.measurement?.reporting}</small>
                </div>
              )}
            </label>
            {selectedPackage && !fixedPricePackage && <p style={{ gridColumn: "1 / -1", color: "#cbd5e1" }}>This package requires a negotiated scope and quotation before booking. <a href="/enterprise-partnership" style={{ color: "#99f6e4" }}>Request a negotiated campaign</a>.</p>}
            <label>{t("advertising.campaignTitle", { defaultValue: "Campaign title" })}
              <input required maxLength={200} value={form.title} onChange={(event) => updateField("title", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.advertiserName", { defaultValue: "Advertiser / business name" })}
              <input maxLength={120} value={form.advertiserName} onChange={(event) => updateField("advertiserName", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.format", { defaultValue: "Creative format" })}
              <select value={form.type} onChange={(event) => { updateField("type", event.target.value); setCreativeFile(null); }} style={input}>
                <option value="image">Image advertisement</option>
                <option value="video">Video advertisement</option>
                <option value="text">Text-only advertisement</option>
              </select>
            </label>
            <label>Country
              <input required maxLength={100} value={form.country} onChange={(event) => updateField("country", event.target.value)} style={input} />
            </label>
            <label>{selectedPackage?.id === "regional" ? "Four target states (comma-separated)" : selectedPackage?.id === "local" ? "One target state" : "Target state (optional)"}
              <input maxLength={300} required={selectedPackage?.id === "local" || selectedPackage?.id === "regional"} value={form.state} onChange={(event) => updateField("state", event.target.value)} placeholder={selectedPackage?.id === "regional" ? "State 1, State 2, State 3, State 4" : selectedPackage?.id === "local" ? "Enter one state" : "Optional for this package"} style={input} />
            </label>
          </div>

          <label style={label}>{t("advertising.descriptionLabel", { defaultValue: "Advertisement message" })}
            <textarea required maxLength={5000} value={form.description} onChange={(event) => updateField("description", event.target.value)} style={{ ...input, minHeight: "110px" }} />
          </label>

          {form.type !== "text" && (
            <label style={{ ...label, display: "block" }}>{form.type === "video" ? "Video creative (MP4, WebM or MOV; up to 50 MB)" : "Image creative (JPG, PNG, WebP, GIF or AVIF; up to 5 MB)"}
              <input required type="file" accept={form.type === "video" ? "video/mp4,video/webm,video/quicktime" : "image/jpeg,image/png,image/webp,image/gif,image/avif"} onChange={handleCreativeChange} style={{ ...input, marginTop: "8px" }} />
              {creativeFile && <span style={{ display: "block", color: "#99f6e4", marginTop: "6px" }}>{creativeFile.name}</span>}
            </label>
          )}
          {uploading && <p role="status" style={{ color: "#99f6e4" }}>Uploading creative to Cloudinary: {uploadProgress}%</p>}

          <h3>{t("advertising.callToAction", { defaultValue: "Call to action" })}</h3>
          <div style={grid}>
            <label>{t("advertising.buttonLabel", { defaultValue: "Button label" })}
              <input maxLength={40} value={form.ctaLabel} onChange={(event) => updateField("ctaLabel", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.destination", { defaultValue: "Destination URL (HTTPS)" })}
              <input required type="url" placeholder="https://example.com" value={form.ctaUrl} onChange={(event) => updateField("ctaUrl", event.target.value)} style={input} />
            </label>
          </div>

          <h3>{t("advertising.schedule", { defaultValue: "Campaign schedule" })}</h3>
          <div style={grid}>
            <label>{t("advertising.starts", { defaultValue: "Starts" })}
              <input required type="datetime-local" value={form.startAt} onChange={(event) => updateField("startAt", event.target.value)} style={input} />
            </label>
            <label>{t("advertising.ends", { defaultValue: "Ends" })}
              <input required type="datetime-local" value={form.endAt} readOnly style={{ ...input, opacity: 0.8 }} />
            </label>
          </div>

          <p style={{ color: "#99f6e4", fontSize: "13px", lineHeight: 1.6 }}>Your selected package determines the published price and duration. Local requires exactly one selected state; Regional requires exactly four distinct selected states. National, Continental and Global packages require negotiated quotations. Submit your campaign for content review first—no payment is collected at submission. If cleared, secure payment becomes available; IFSE verifies payment before campaign activation. Your full package duration begins only after payment confirmation.</p>
          <button type="submit" disabled={saving || !fixedPricePackage} style={buttonStyle}>{saving ? "Submitting campaign..." : fixedPricePackage ? "Submit campaign for content review" : "Negotiated quotation required"}</button>
          {message && <p role="status" style={{ color: "#ccfbf1" }}>{message}</p>}
        </form>

        <section style={{ marginTop: "26px" }}>
          <h2>{t("advertising.myCampaigns", { defaultValue: "My campaigns" })}</h2>
          {loading && <p>Loading campaign records...</p>}
          {!loading && campaigns.length === 0 && <div style={card}><p style={{ color: "#cbd5e1" }}>No campaign submissions yet.</p></div>}
          {campaigns.map((campaign) => (
            <article key={campaign.id} style={card}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                <h3 style={{ marginTop: 0 }}>{campaign.title}</h3>
                <strong style={{ color: campaign.status === "approved" ? "#86efac" : campaign.status === "rejected" ? "#fca5a5" : "#fde68a" }}>{campaign.status === "pending" ? "Awaiting content review" : campaign.status === "awaiting_payment" ? "Cleared — awaiting payment" : campaign.status === "approved" ? "Active — payment confirmed" : campaign.status === "rejected" ? "Rejected" : campaign.status === "paused" ? "Paused" : campaign.status || "Pending"}</strong>
              </div>
              <p style={{ color: "#cbd5e1" }}>{campaign.description}</p>

              {(campaign.status === "approved" || campaign.status === "paused") && (
                <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", margin: "12px 0" }}>
                  <button type="button" disabled={Boolean(campaignActionBusy)} onClick={() => manageCampaign(campaign, campaign.status === "approved" ? "pause" : "resume")} style={buttonStyle}>
                    {campaignActionBusy === campaign.id ? "Saving…" : campaign.status === "approved" ? "Pause my campaign" : "Resume campaign"}
                  </button>
                </div>
              )}
              {campaign.status === "rejected" && (
                <div style={{ margin: "12px 0", padding: "14px", border: "1px solid #64748b", borderRadius: "12px" }}>
                  <strong>Request a moderation appeal</strong>
                  <p style={{ color: "#cbd5e1", fontSize: "13px" }}>Explain why this decision should be reconsidered (20–2,000 characters). An appeal does not activate the campaign or bypass review/payment.</p>
                  <textarea value={appealDrafts[campaign.id] || ""} onChange={(event) => setAppealDrafts((previous) => ({ ...previous, [campaign.id]: event.target.value }))} maxLength={2000} rows={4} style={{ ...input, width: "100%" }} placeholder="Explain your appeal..." />
                  <button type="button" disabled={Boolean(campaignActionBusy) || String(appealDrafts[campaign.id] || "").trim().length < 20} onClick={() => submitAppeal(campaign)} style={buttonStyle}>
                    {campaignActionBusy === campaign.id ? "Submitting…" : "Submit appeal"}
                  </button>
                </div>
              )}
              {appeals.filter((appeal) => appeal.campaignId === campaign.id).map((appeal) => (
                <p key={appeal.id} role="status" style={{ color: "#99f6e4", fontSize: "13px" }}>
                  Appeal status: {appeal.status || "pending"}{appeal.reviewedAt?.toDate ? ` · reviewed ${appeal.reviewedAt.toDate().toLocaleString()}` : ""}
                </p>
              ))}

              {campaign.creativeUrl && campaign.type === "image" && <img src={campaign.creativeUrl} alt={campaign.title} style={{ width: "100%", maxWidth: "420px", borderRadius: "12px" }} />}
              {campaign.creativeUrl && campaign.type === "video" && <video controls playsInline src={campaign.creativeUrl} style={{ width: "100%", maxWidth: "420px", borderRadius: "12px" }} />}
              {campaign.packageId && campaign.status === "pending" && campaign.paymentStatus !== "paid" && (
                <p style={{ color: "#fde68a" }}>Your campaign is awaiting administrator content review. No payment has been collected.</p>
              )}
              {campaign.packageId && campaign.status === "awaiting_payment" && campaign.paymentStatus !== "paid" && (
                <div style={{ margin: "10px 0" }}>
                  <p style={{ color: "#99f6e4" }}>Content review passed. Complete payment to activate your full package duration.</p>
                  <FlutterwaveCardPayment campaign={{ ...campaign, id: campaign.id }} onComplete={loadCampaigns} />
                </div>
              )}
              <div style={stats}>
                <span>Package: {campaign.packageId || "Legacy campaign"}</span>
                <span>Package price: USD {Number(campaign.packagePriceUsd || campaign.budget || 0).toLocaleString()}</span>
                <span>Payment: {campaign.paymentStatus || "Not recorded"}</span>
                {campaign.paymentStatus === "paid" && campaign.paymentReference && <span>Flutterwave reference: {campaign.paymentReference}</span>}
                {campaign.paymentStatus === "paid" && campaign.paymentId && <span>Flutterwave transaction ID: {campaign.paymentId}</span>}
                {campaign.paymentStatus === "paid" && campaign.paymentId && (
                  <>
                    <button type="button" onClick={() => downloadAdvertisingReceiptFile(campaign)} style={{ ...buttonStyle, marginTop: 0 }}>Download Receipt</button>
                    <button type="button" onClick={() => printAdvertisingReceipt(campaign)} style={{ ...buttonStyle, marginTop: 0 }}>Print Receipt</button>
                  </>
                )}
                <span>Impressions: {campaign.packageMetricsUnavailable ? "—" : Number(campaign.impressions || 0).toLocaleString()}</span>
                <span>Clicks: {campaign.packageMetricsUnavailable ? "—" : Number(campaign.clicks || 0).toLocaleString()}</span>
                <span>CTR: {!campaign.packageMetricsUnavailable && Number(campaign.impressions || 0) > 0 ? ((Number(campaign.clicks || 0) / Number(campaign.impressions || 0)) * 100).toFixed(2) + "%" : "—"}</span>
                <span>Campaign status: {campaign.status === "pending" ? "Awaiting content review" : campaign.status === "awaiting_payment" ? "Cleared — awaiting payment" : campaign.status === "approved" ? "Active — payment confirmed" : campaign.status === "rejected" ? "Rejected" : campaign.status === "paused" ? "Paused" : campaign.status || "Pending"}</span>
              </div>
              {["small", "local", "regional"].includes(campaign.packageId) && campaign.paymentStatus === "paid" && (
                campaign.packageMetricsUnavailable ? (
                  <p role="status" style={{ color: "#fcd34d", fontSize: "13px" }}>
                    {t("advertising.metricsUnavailable", { defaultValue: "Campaign reporting is temporarily unavailable. Your paid delivery is not affected." })}
                  </p>
                ) : campaign.packageMetricsToday && (
                  <p style={{ color: "#99f6e4", fontSize: "13px" }}>
                    {t("advertising.todayMetrics", { defaultValue: "Today" })}: {Number(campaign.packageMetricsToday.impressions || 0).toLocaleString()} {t("advertising.impressions", { defaultValue: "impressions" })} · {Number(campaign.packageMetricsToday.clicks || 0).toLocaleString()} {t("advertising.clicks", { defaultValue: "clicks" })}
                  </p>
                )
              )}
              {!["small", "local", "regional"].includes(campaign.packageId) && Object.keys(campaign.dailyMetrics || {}).length > 0 && (
                <details style={{ marginTop: "12px", color: "#cbd5e1" }}>
                  <summary style={{ cursor: "pointer", color: "#99f6e4" }}>Daily performance report</summary>
                  <div style={{ overflowX: "auto", marginTop: "8px" }}>
                    <table style={{ width: "100%", textAlign: "left", borderCollapse: "collapse" }}>
                      <thead><tr><th style={{ padding: "6px" }}>Date (UTC)</th><th style={{ padding: "6px" }}>Impressions</th><th style={{ padding: "6px" }}>Clicks</th><th style={{ padding: "6px" }}>CTR</th></tr></thead>
                      <tbody>
                        {Object.entries(campaign.dailyMetrics || {}).sort(([a], [b]) => a.localeCompare(b)).map(([day, metrics]) => {
                          const impressions = Number(metrics.impressions || 0);
                          const clicks = Number(metrics.clicks || 0);
                          return <tr key={day}><td style={{ padding: "6px" }}>{day}</td><td style={{ padding: "6px" }}>{impressions.toLocaleString()}</td><td style={{ padding: "6px" }}>{clicks.toLocaleString()}</td><td style={{ padding: "6px" }}>{impressions > 0 ? ((clicks / impressions) * 100).toFixed(2) : "0.00"}%</td></tr>;
                        })}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
              <p style={{ color: "#94a3b8", fontSize: "13px" }}>Schedule: {campaign.startAt?.toDate?.().toLocaleString?.() || "—"} – {campaign.endAt?.toDate?.().toLocaleString?.() || "—"}</p>
            </article>
          ))}
        </section>
        {message && <p role="status" style={{ color: "#ccfbf1" }}>{message}</p>}
      </main>
    </DashboardLayout>
  );
}

const card = { background: "#0f172a", padding: "22px", borderRadius: "18px", marginBottom: "18px", border: "1px solid #334155" };
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: "12px" };
const input = { width: "100%", boxSizing: "border-box", background: "#111827", color: "white", border: "1px solid #475569", borderRadius: "10px", padding: "11px", marginTop: "6px" };
const label = { display: "block", marginTop: "14px", color: "#e2e8f0" };
const buttonStyle = { background: "#d4af37", color: "#10201e", border: "none", borderRadius: "10px", padding: "12px 18px", fontWeight: "800", cursor: "pointer", marginTop: "16px", minHeight: "44px" };
const stats = { display: "flex", flexWrap: "wrap", gap: "16px", color: "#cbd5e1", fontSize: "14px" };

export default AdvertiserDashboard;
