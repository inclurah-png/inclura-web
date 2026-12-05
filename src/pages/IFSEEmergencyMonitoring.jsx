import { useEffect, useState } from "react";
import { getIdTokenResult } from "firebase/auth";
import {
  collection,
  onSnapshot,
} from "firebase/firestore";

import { auth, db } from "../firebase";
import { useTranslation } from "react-i18next";

const SOS_BACKEND_URL = (import.meta.env.VITE_AI_BACKEND_URL || "https://inclura-ai-backend.onrender.com").replace(/\/+$/, "");

function IFSEEmergencyMonitoring() {
  const { t } = useTranslation();

  // Keep translation access in component scope so display helpers use the
  // currently selected application language without out-of-scope references.
  function formatDate(value) {
    if (!value) return t("ifseUnavailable");

    const date =
      typeof value?.toDate === "function"
        ? value.toDate()
        : value instanceof Date
          ? value
          : null;

    if (!date || Number.isNaN(date.getTime())) {
      return t("ifseUnavailable");
    }

    return date.toLocaleString();
  }

  function displayValue(value, fallback = t("ifseUnavailable")) {
    if (value === null || value === undefined || value === "") {
      return fallback;
    }

    if (typeof value === "boolean") {
      return value ? t("ifseYes") : t("ifseNo");
    }

    if (typeof value === "object") {
      return fallback;
    }

    return String(value);
  }
  const [events, setEvents] = useState([]);
  const [monitoringError, setMonitoringError] = useState("");
  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(null);
  const [readiness, setReadiness] = useState(null);
  const [readinessError, setReadinessError] = useState("");
  const [readinessLoading, setReadinessLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe = () => {};

    async function startMonitoring() {
      setLoading(true);
      setMonitoringError("");
      setAuthorized(false);

      try {
        const currentUser = auth.currentUser;

        if (!currentUser) {
          throw new Error(
            t("ifseAdminSignIn")
          );
        }

        let tokenResult = await getIdTokenResult(
          currentUser,
          true
        );

        if (
          tokenResult.claims.admin !== true &&
          tokenResult.claims.sosNotificationOnly !== true
        ) {
          const idToken = await currentUser.getIdToken();
          const activationResponse = await fetch(
            SOS_BACKEND_URL + "/api/sos-notification-access/activate",
            {
              method: "POST",
              headers: {
                Authorization: "Bearer " + idToken,
                "Content-Type": "application/json",
              },
            }
          );
          const activationResult = await activationResponse.json().catch(() => ({}));
          if (!activationResponse.ok || activationResult.success !== true) {
            throw new Error(
              activationResult.detail ||
              t("ifseReadOnlyNotConfigured")
            );
          }

          await currentUser.getIdToken(true);
          tokenResult = await getIdTokenResult(currentUser, true);
        }

        if (
          tokenResult.claims.admin !== true &&
          tokenResult.claims.sosNotificationOnly !== true
        ) {
          throw new Error(
            t("ifsePermissionUnverified")
          );
        }

        if (cancelled) return;

        setAuthorized(true);

        // Read-only diagnostics: always expose progress or a definite error.
        if (!cancelled) {
          setReadinessLoading(true);
          setReadinessError("");
          setReadiness(null);
        }
        const readinessController = new AbortController();
        const readinessTimeout = setTimeout(() => readinessController.abort(), 15000);
        try {
          const readinessToken = await currentUser.getIdToken(true);
          const readinessResponse = await fetch(
            SOS_BACKEND_URL + "/api/sos-responder-readiness",
            {
              method: "GET",
              headers: { Authorization: "Bearer " + readinessToken },
              signal: readinessController.signal,
              cache: "no-store",
            }
          );
          const readinessResult = await readinessResponse.json().catch(() => ({}));
          if (!readinessResponse.ok || readinessResult.success !== true) {
            throw new Error(
              readinessResult.detail ||
              ("Responder readiness request failed (HTTP " + readinessResponse.status + ").")
            );
          }
          if (!cancelled) setReadiness(readinessResult);
        } catch (diagnosticError) {
          if (!cancelled) {
            setReadinessError(
              diagnosticError.name === "AbortError"
                ? t("ifseBackendTimeout")
                : (diagnosticError.message || t("ifseReadinessUnavailable"))
            );
          }
        } finally {
          clearTimeout(readinessTimeout);
          if (!cancelled) setReadinessLoading(false);
        }

        // Read the audit collection once under Firestore rules, then filter
        // locally. This avoids a composite-index dependency that can make
        // authorized monitoring appear unavailable on a fresh Firebase project.
        unsubscribe = onSnapshot(
          collection(db, "ifseAuditLogs"),
          (snapshot) => {
            if (cancelled) return;

            const sosEvents = snapshot.docs
              .map((eventDoc) => ({
                ...eventDoc.data(),
                id: eventDoc.id,
              }))
              .filter((event) => event.module === t("ifseSos") && event.ifseGenerated === true)
              .sort((a, b) => {
                const aTime = typeof a.createdAt?.toMillis === "function" ? a.createdAt.toMillis() : 0;
                const bTime = typeof b.createdAt?.toMillis === "function" ? b.createdAt.toMillis() : 0;
                return bTime - aTime;
              })
              .slice(0, 10);

            setEvents(sosEvents);

            setLastUpdate(new Date());
            setMonitoringError("");
            setLoading(false);
          },
          (error) => {
            console.error(
              "IFSE Emergency Monitoring Error:",
              error
            );

            if (cancelled) return;

            setMonitoringError(
              error?.code === "permission-denied"
                ? t("ifseFirebaseDenied")
                : t("ifseMonitoringUnavailable")
            );

            setLoading(false);
          }
        );
      } catch (error) {
        console.error(
          "IFSE Emergency Monitoring Authorization Error:",
          error
        );

        if (!cancelled) {
          setMonitoringError(
            error?.message ||
              t("ifseAuthorizeFailed")
          );
          setLoading(false);
        }
      }
    }

    startMonitoring();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return (
    <main style={page}>
      <h1>🛡️ {t("ifseTitle")}</h1>

      <p>
        Recent IFSE-generated SOS security and emergency-dispatch
        audit events.
      </p>

      <div style={notice}>
        <strong>SOS service policy:</strong> Emergency SOS is free.
        No payment is required to request emergency assistance.
      </div>

      {loading && (
        <p role="status">
          {t("ifseVerifying")}
        </p>
      )}

      {!loading && monitoringError && (
        <div role="alert" style={errorBox}>
          <strong>{t("ifseUnavailableTitle")}</strong>
          <p>{monitoringError}</p>

          <button
            type="button"
            style={button}
            onClick={() => window.location.reload()}
          >
            Retry
          </button>
        </div>
      )}

      {!loading && !monitoringError && authorized && (
        <section style={summaryCard}>
          <h2>{t("ifseSummary")}</h2>

          <p>
            <strong>{t("ifseEventsLoaded")}:</strong> {events.length}
          </p>

          <p>
            <strong>Latest event:</strong>{" "}
            {events.length > 0
              ? formatDate(events[0].createdAt)
              : t("ifseNoEventsReturned")}
          </p>

          <p>
            <strong>{t("ifseMonitoringScope")}:</strong> {t("ifseSosAuditLogs")}
          </p>

          <h3>{t("ifseResponderReadiness")}</h3>
          <p>{t("ifseReadinessHelp")}</p>
          {readinessLoading && <p role="status">{t("ifseCheckingReadiness")}</p>}
          {readinessError && <p role="alert">{readinessError}</p>}
          {readiness && readiness.agencies.map((agency) => (
            <div key={agency.ruleId} style={{ background: "#0f172a", padding: "12px", borderRadius: "8px", marginTop: "10px" }}>
              <strong>{agency.primaryAgency || t("ifseAgencyNotResolved")}</strong>
              <p>{t("ifseResponseRule")}: {agency.ruleId}</p>
              <p>{t("ifseResponderCollection")}: {agency.responderCollection || t("ifseNotConfigured")}</p>
              <p>{t("ifseResponderRecords")}: {agency.responderRecords}</p>
              <p>{t("ifseEligibleResponders")}: {agency.eligibleResponders}</p>
              <p>{t("ifseStatus")}: {agency.status}</p>
              {agency.reason && <p role="status">{t("ifseReason")}: {agency.reason}</p>}
            </div>
          ))}
          {readiness && readiness.agencies.length === 0 && <p>{t("ifseNoActiveRules")}</p>}

          <p>
            <strong>{t("ifseLastSnapshot")}:</strong>{" "}
            {lastUpdate
              ? lastUpdate.toLocaleString()
              : t("ifseNotYetReceived")}
          </p>

          <p>
            <strong>{t("ifseConnectionState")}:</strong>{" "}
            {lastUpdate ? t("ifseSnapshotReceived") : t("ifseAwaitingSnapshot")}
          </p>

          <p>
            <strong>{t("ifseMonitoringLimitation")}:</strong>{" "}
            A successful snapshot confirms that Firestore returned data;
            it does not independently confirm that dispatch, responders,
            or external notifications are operational.
          </p>
        </section>
      )}

      {!loading &&
        !monitoringError &&
        authorized &&
        events.length === 0 && (
          <p>
            {t("ifseNoMatchingEvents")}
            {t("ifseNoActivityProof")}
          </p>
        )}

      {!loading &&
        !monitoringError &&
        authorized &&
        events.map((event) => (
          <section key={event.id} style={eventCard}>
            <h2>
              {displayValue(
                event.action,
                t("ifseEmergencyEvent")
              )}
            </h2>

            <p>
              <strong>{t("ifseModule")}:</strong>{" "}
              {displayValue(event.module, t("ifseSos"))}
            </p>

            <p>
              <strong>{t("ifseEmergencyId")}:</strong>{" "}
              {displayValue(event.emergencyId)}
            </p>

            <p>
              <strong>{t("ifseActor")}:</strong>{" "}
              {displayValue(event.actor, t("ifseSystem"))}
            </p>

            <p>
              <strong>{t("ifseDescription")}:</strong>{" "}
              {displayValue(
                event.description,
                t("ifseNoDescription")
              )}
            </p>

            <p>
              <strong>{t("ifseAssignedAgency")}:</strong>{" "}
              {displayValue(
                event.assignedAgency,
                t("ifseAwaitingAssignment")
              )}
            </p>

            <p>
              <strong>{t("ifseResponder")}:</strong>{" "}
              {displayValue(
                event.responderName,
                t("ifseAwaitingResponder")
              )}
            </p>

            <p>
              <strong>{t("ifseEscalationLevel")}:</strong>{" "}
              {displayValue(event.escalationLevel, "0")}
            </p>

            <p>
              <strong>{t("ifseEscalationStatus")}:</strong>{" "}
              {displayValue(event.escalationStatus, t("ifseNotRecorded"))}
            </p>

            <p>
              <strong>{t("ifseSatelliteBackup")}:</strong>{" "}
              {event.satelliteActivated === true
                ? t("ifseReportedActive")
                : event.satelliteActivated === false
                  ? t("ifseNotReportedActive")
                  : t("ifseUnknown")}
            </p>

            <h3>{t("ifseLocationInfo")}</h3>

            <p>
              <strong>{t("ifseGpsLatitude")}:</strong>{" "}
              {displayValue(event.gpsLatitude)}
            </p>

            <p>
              <strong>{t("ifseGpsLongitude")}:</strong>{" "}
              {displayValue(event.gpsLongitude)}
            </p>

            <p>
              <strong>{t("ifseGpsAccuracy")}:</strong>{" "}
              {event.gpsAccuracy != null &&
              typeof event.gpsAccuracy === "number"
                ? `${event.gpsAccuracy} m`
                : t("ifseUnavailable")}
            </p>

            <h3>{t("ifseNotificationRouting")}</h3>

            <p>
              <strong>{t("ifseRouting")}:</strong>{" "}
              {displayValue(event.notificationRouting)}
            </p>

            <p>
              <strong>{t("ifseTrustedContacts")}:</strong>{" "}
              {event.trustedContactsNotified === true
                ? t("ifseReportedQueued")
                : event.trustedContactsNotified === false
                  ? t("ifseNotReportedQueued")
                  : t("ifseUnknown")}
            </p>

            <p>
              <strong>{t("ifseFamilyNetwork")}:</strong>{" "}
              {event.familyNetworkNotified === true
                ? t("ifseReportedQueued")
                : event.familyNetworkNotified === false
                  ? t("ifseNotReportedQueued")
                  : t("ifseUnknown")}
            </p>

            <p>
              <strong>{t("ifseGovernmentAlert")}:</strong>{" "}
              {event.governmentAlert === true
                ? t("ifseReportedQueued")
                : event.governmentAlert === false
                  ? t("ifseNotReportedQueued")
                  : t("ifseUnknown")}
            </p>

            <h3>{t("ifseHealthcareRouting")}</h3>

            <p>
              <strong>{t("ifseHealthcareRoutingLabel")}:</strong>{" "}
              {displayValue(event.healthcareRouting)}
            </p>

            <p>
              <strong>{t("ifseHealthcareRecipient")}:</strong>{" "}
              {displayValue(event.healthcareRecipient)}
            </p>

            <p>
              <strong>{t("ifseHealthcareAlert")}:</strong>{" "}
              {event.healthcareAlert === true
                ? t("ifseReportedQueued")
                : event.healthcareAlert === false
                  ? t("ifseNotReportedQueued")
                  : t("ifseUnknown")}
            </p>

            <h3>{t("ifseAuditInfo")}</h3>

            <p>
              <strong>{t("ifseEventStatus")}:</strong>{" "}
              {displayValue(event.status, t("ifseNotRecorded"))}
            </p>

            <p>
              <strong>{t("ifseAuditStatus")}:</strong>{" "}
              {displayValue(event.auditStatus, t("ifseNotRecorded"))}
            </p>

            <p>
              <strong>{t("ifseEventTime")}:</strong>{" "}
              {formatDate(event.createdAt)}
            </p>

            <p>
              <strong>{t("ifseGenerated")}:</strong>{" "}
              {event.ifseGenerated === true
                ? t("ifseYes")
                : t("ifseNo")}
            </p>

            <p>
              <strong>{t("ifseAutomaticAlert")}:</strong>{" "}
              {event.automaticAlert === true
                ? t("ifseReportedEnabled")
                : event.automaticAlert === false
                  ? t("ifseReportedDisabled")
                  : t("ifseUnknown")}
            </p>

            <p>
              <strong>Payment policy:</strong> No payment required
              for SOS.
            </p>

            {event.paymentRequired === true && (
              <p role="alert" style={warningBox}>
                Security warning: this event records paymentRequired
                as true. SOS must remain free. Investigate the record
                and its originating workflow.
              </p>
            )}
          </section>
        ))}
    </main>
  );
}

const page = {
  background: "#0f172a",
  color: "#fff",
  padding: "24px",
  borderRadius: "20px",
  marginBottom: "20px",
  overflowWrap: "anywhere",
};

const notice = {
  background: "#172554",
  border: "1px solid #1d4ed8",
  padding: "14px",
  borderRadius: "10px",
  marginBottom: "16px",
  lineHeight: 1.6,
};

const summaryCard = {
  background: "#111827",
  padding: "18px",
  borderRadius: "12px",
  marginTop: "15px",
  lineHeight: 1.7,
};

const eventCard = {
  background: "#111827",
  padding: "18px",
  borderRadius: "12px",
  marginTop: "15px",
  lineHeight: 1.7,
  overflowWrap: "anywhere",
};

const errorBox = {
  background: "#450a0a",
  border: "1px solid #991b1b",
  padding: "16px",
  borderRadius: "10px",
  marginTop: "15px",
  overflowWrap: "anywhere",
};

const warningBox = {
  background: "#451a03",
  border: "1px solid #c2410c",
  color: "#fed7aa",
  padding: "12px",
  borderRadius: "8px",
};

const button = {
  background: "#1e293b",
  color: "#fff",
  border: "1px solid #475569",
  borderRadius: "8px",
  padding: "10px 14px",
  cursor: "pointer",
};

export default IFSEEmergencyMonitoring;
