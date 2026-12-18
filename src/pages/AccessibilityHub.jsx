import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";
import { useAccessibility } from "../context/AccessibilityProvider";
import AccessibilitySettings from "../components/AccessibilitySettings";
import DashboardLayout from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";

function AccessibilityHub() {
  const { t } = useTranslation();
  const { language } = useAccessibility();
  const { user, loading: authLoading } = useAuth();
  const isAuthenticated = !authLoading && Boolean(user);
  const [requestPage, setRequestPage] = useState("");
  const [requestBarrier, setRequestBarrier] = useState("");
  const [requestAccommodation, setRequestAccommodation] = useState("");
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestStatus, setRequestStatus] = useState("");
  const [requestReference, setRequestReference] = useState("");

  const requestDraft = [
    t("accessibilityHubRequestTitle"),
    "",
    `${t("accessibilityHubPageLabel")}: ${requestPage}`,
    `${t("accessibilityHubBarrierLabel")}: ${requestBarrier}`,
    `${t("accessibilityHubAccommodationLabel")}: ${requestAccommodation}`,
  ].join("\n");

  async function copySupportRequest() {
    if (!requestDraft.trim()) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(requestDraft);
      setRequestStatus(t("accessibilityHubCopied"));
    } catch {
      setRequestStatus(t("accessibilityHubCopyFailed"));
    }
  }

  async function submitAccessibilityRequest(event) {
    event.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      setRequestStatus(t("accessibilityHubSignInRequired"));
      return;
    }
    if (requestBarrier.trim().length < 15) {
      setRequestStatus(t("accessibilityHubBarrierTooShort"));
      return;
    }
    setRequestBusy(true);
    setRequestStatus("");
    setRequestReference("");
    try {
      const created = await addDoc(collection(db, "accessibilityRequests"), {
        userId: user.uid,
        language,
        page: requestPage.trim().slice(0, 160),
        barrier: requestBarrier.trim().slice(0, 3000),
        accommodation: requestAccommodation.trim().slice(0, 1500),
        status: "submitted",
        createdAt: serverTimestamp(),
      });
      setRequestReference(created.id);
      setRequestPage("");
      setRequestBarrier("");
      setRequestAccommodation("");
      setRequestStatus(t("accessibilityHubRequestSubmitted"));
    } catch (error) {
      console.error("Accessibility support request could not be submitted:", error);
      setRequestStatus(t("accessibilityHubRequestFailed"));
    } finally {
      setRequestBusy(false);
    }
  }

  const hubContent = (
    <main id="accessibility-hub-main" style={styles.shell} aria-labelledby="accessibility-hub-title">
      <style>{`
        #accessibility-hub-main a.inclura-resource-link { color: #5eead4; text-decoration: underline; }
        #accessibility-hub-main a.inclura-resource-link:hover { color: #fbbf24; text-decoration-thickness: 2px; }
        #accessibility-hub-main a.inclura-resource-link:focus-visible { outline: 3px solid #fbbf24; outline-offset: 2px; border-radius: 4px; }
        #accessibility-hub-main a.inclura-resource-link:active { color: #fde68a; }
      `}</style>
        <nav aria-label={t("accessibilityHubQuickAccessTitle")} style={styles.topNav}>
          <Link to="/" style={styles.topLink}>Inclura</Link>
          {isAuthenticated ? (
            <Link to="/profile" style={styles.topLink}>← {t("returnDashboard", { defaultValue: "Back to dashboard" })}</Link>
          ) : (
            <Link to="/login" style={styles.topLink}>{t("login")}</Link>
          )}
        </nav>
        <div style={styles.page}>
        <header style={styles.header}>
          <h1 id="accessibility-hub-title" style={styles.heading}>
            <span aria-hidden="true">♿ </span>{t("accessibilityHubTitle")}
          </h1>
          <p style={styles.intro}>{t("accessibilityHubIntro")}</p>
        </header>

        <section aria-labelledby="accessibility-settings-heading" style={styles.content}>
          <h2 id="accessibility-settings-heading" style={styles.sectionTitle}>{t("accessibilityDisplayLanguage")}</h2>
          <AccessibilitySettings />
        </section>

        <section aria-labelledby="accessibility-quick-access-heading" style={styles.panel}>
          <h2 id="accessibility-quick-access-heading" style={styles.sectionTitle}>{t("accessibilityHubQuickAccessTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubQuickAccessDesc")}</p>
          <nav aria-label={t("accessibilityHubQuickAccessTitle")} style={styles.links}>
            <Link to="/sos" style={styles.emergencyLink}>{t("accessibilityHubSos")}</Link>
            <Link to="/messages" style={styles.link}>{t("accessibilityHubMessages")}</Link>
            <Link to="/community-alerts" style={styles.link}>{t("accessibilityHubCommunity")}</Link>
            <Link to="/profile" style={styles.link}>{t("accessibilityHubProfile")}</Link>
          </nav>
        </section>

        <section aria-labelledby="accessibility-community-heading" style={styles.panel}>
          <h2 id="accessibility-community-heading" style={styles.sectionTitle}>{t("accessibilityHubCommunityTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubCommunityDesc")}</p>
          <nav aria-label={t("accessibilityHubCommunityTitle")} style={styles.links}>
            <Link to="/messages" style={styles.link}>{t("accessibilityHubMessages")}</Link>
            <Link to="/community-alerts" style={styles.link}>{t("accessibilityHubCommunity")}</Link>
          </nav>
        </section>

        <section aria-labelledby="accessibility-emergency-heading" style={styles.emergencyPanel}>
          <h2 id="accessibility-emergency-heading" style={styles.sectionTitle}>{t("accessibilityHubEmergencyTitle")}</h2>
          <p style={styles.emergencyNote}>{t("accessibilityHubEmergencyNote")}</p>
          <Link to="/sos" style={styles.emergencyLink}>{t("accessibilityHubSos")}</Link>
        </section>

        <section aria-labelledby="accessibility-keyboard-heading" style={styles.panel}>
          <h2 id="accessibility-keyboard-heading" style={styles.sectionTitle}>{t("accessibilityHubKeyboardTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubKeyboardDesc")}</p>
        </section>

        <section aria-labelledby="accessibility-request-heading" style={styles.panel}>
          <h2 id="accessibility-request-heading" style={styles.sectionTitle}>{t("accessibilityHubRequestTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubRequestDesc")}</p>
          <p role="note" style={styles.privacyNote}>{t("accessibilityHubPrivacyNote")}</p>
          <form onSubmit={submitAccessibilityRequest} style={styles.requestForm}>
            <label htmlFor="inclura-request-page" style={styles.label}>{t("accessibilityHubPageLabel")}</label>
            <input id="inclura-request-page" value={requestPage} onChange={(event) => setRequestPage(event.target.value)} maxLength={160} style={styles.input} />
            <label htmlFor="inclura-request-barrier" style={styles.label}>{t("accessibilityHubBarrierLabel")}</label>
            <textarea id="inclura-request-barrier" value={requestBarrier} onChange={(event) => setRequestBarrier(event.target.value)} minLength={15} maxLength={3000} rows={5} required style={styles.textarea} />
            <label htmlFor="inclura-request-accommodation" style={styles.label}>{t("accessibilityHubAccommodationLabel")}</label>
            <textarea id="inclura-request-accommodation" value={requestAccommodation} onChange={(event) => setRequestAccommodation(event.target.value)} maxLength={1500} rows={3} style={styles.textarea} />
            <div style={styles.requestActions}>
              <button type="submit" disabled={requestBusy} style={styles.button}>
                {requestBusy ? t("savingAccessibility") : t("accessibilityHubSubmitRequest")}
              </button>
              <button type="button" onClick={copySupportRequest} style={styles.secondaryButton}>{t("accessibilityHubCopyRequest")}</button>
            </div>
          </form>
          <p role="status" aria-live="polite" style={styles.status}>{requestStatus}</p>
          {requestReference && <p style={styles.reference}>{t("accessibilityHubRequestReference")}: <code>{requestReference}</code></p>}
        </section>

        <section aria-labelledby="accessibility-resources-heading" style={styles.panel}>
          <h2 id="accessibility-resources-heading" style={styles.sectionTitle}>{t("accessibilityHubResourcesTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubResourcesDesc")}</p>
          <p style={styles.description}>
            {t("accessibilityHubResourceTypesNote", { defaultValue: "Built-in device features, downloadable apps and external services are grouped below. Inclura is a gateway to these trusted tools; it does not replace them." })}
          </p>

          <h3 style={styles.resourceGroupTitle}>{t("accessibilityHubGroupDeaf", { defaultValue: "Deaf and hard-of-hearing users" })}</h3>
          <ul style={styles.resourceList}>
            <li><a href="https://support.google.com/accessibility/android/answer/2811944" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Google Live Transcribe (opens in new tab)">Google Live Transcribe — built-in Android speech-to-text captions</a></li>
            <li><a href="https://support.google.com/accessibility/android/answer/16323943" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Android Live Caption (opens in new tab)">Android Live Caption — on-device captions for media and calls</a></li>
            <li><a href="https://support.google.com/accessibility/android/answer/10353474" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Sound Notifications (opens in new tab)">Sound Notifications — alerts for important sounds</a></li>
            <li><a href="https://support.google.com/accessibility/android/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Android speech-to-text and captioning tools (opens in new tab)">Compatible speech-to-text and captioning tools</a></li>
          </ul>

          <h3 style={styles.resourceGroupTitle}>{t("accessibilityHubGroupBlind", { defaultValue: "Blind and low-vision users" })}</h3>
          <ul style={styles.resourceList}>
            <li><a href="https://support.google.com/accessibility/android/answer/6283677" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Google TalkBack (opens in new tab)">Google TalkBack — Android screen reader</a></li>
            <li><a href="https://support.google.com/accessibility/android/answer/11183306" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Android Magnification (opens in new tab)">Android Magnification — zoom part of the screen</a></li>
            <li><a href="https://support.google.com/accessibility/android/answer/16323943" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Display and contrast settings (opens in new tab)">Display and contrast accessibility settings</a></li>
            <li><a href="https://www.apple.com/accessibility/vision/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Apple VoiceOver (opens in new tab)">Apple VoiceOver — iOS and macOS screen reader</a></li>
            <li><a href="https://support.microsoft.com/en-us/windows/complete-guide-to-narrator-e4397a0d-ef4f-b386-d8ae-c172f109bdb1" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Windows Narrator (opens in new tab)">Windows Narrator — built-in Windows screen reader</a></li>
            <li><a href="https://www.nvaccess.org/download/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="NVDA screen reader (opens in new tab)">NVDA — free screen reader for Windows</a></li>
            <li><a href="https://www.apple.com/accessibility/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Braille display resources (opens in new tab)">Compatible Braille display resources</a></li>
          </ul>

          <h3 style={styles.resourceGroupTitle}>{t("accessibilityHubGroupMotor", { defaultValue: "Users with motor disabilities" })}</h3>
          <ul style={styles.resourceList}>
            <li><a href="https://support.google.com/accessibility/android/answer/10353474" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Google Voice Access (opens in new tab)">Google Voice Access — control Android by voice</a></li>
            <li><a href="https://support.google.com/accessibility/android/answer/16323943" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Android Switch Access (opens in new tab)">Android Switch Access — use switches or keyboard</a></li>
            <li><a href="https://support.google.com/accessibility/android/answer/16323943" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Android Accessibility Menu (opens in new tab)">Android Accessibility Menu — quick on-screen controls</a></li>
            <li><a href="https://support.apple.com/guide/iphone/assistivetouch-iph55c7dd2d6/ios" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Apple AssistiveTouch and Voice Control (opens in new tab)">Apple AssistiveTouch and Voice Control</a></li>
            <li><a href="https://www.microsoft.com/accessibility" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Compatible alternative input technologies (opens in new tab)">Compatible alternative input technologies</a></li>
          </ul>

          <h3 style={styles.resourceGroupTitle}>{t("accessibilityHubGroupCognitive", { defaultValue: "Reading, learning and cognitive support" })}</h3>
          <ul style={styles.resourceList}>
            <li><a href="https://support.google.com/accessibility/android/answer/16323943" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Text-to-speech tools (opens in new tab)">Text-to-speech tools</a></li>
            <li><a href="https://support.google.com/chrome/answer/9013728" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Reading assistance (opens in new tab)">Reading assistance</a></li>
            <li><a href="https://support.google.com/accessibility/android/answer/16323943" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Speech recognition (opens in new tab)">Speech recognition</a></li>
            <li><a href="https://support.google.com/chrome/answer/9013728" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Simplified reading tools (opens in new tab)">Simplified reading tools</a></li>
            <li><a href="https://www.dyslexia.com/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Dyslexia-friendly reading resources (opens in new tab)">Dyslexia-friendly reading resources</a></li>
          </ul>

          <h3 style={styles.resourceGroupTitle}>{t("accessibilityHubGroupGeneral", { defaultValue: "General trusted resources" })}</h3>
          <ul style={styles.resourceList}>
            <li><a href="https://www.w3.org/WAI/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="W3C Web Accessibility Initiative (opens in new tab)">W3C Web Accessibility Initiative (WAI)</a></li>
            <li><a href="https://support.google.com/accessibility/android/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Android Accessibility Help (opens in new tab)">Android Accessibility Help</a></li>
            <li><a href="https://support.google.com/chromebook/answer/7031755" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="ChromeVox screen reader (opens in new tab)">ChromeVox — ChromeOS screen reader</a></li>
            <li><a href="https://help.gnome.org/orca/introduction.html" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Orca screen reader (opens in new tab)">Orca — free screen reader for Linux</a></li>
            <li><a href="https://www.apple.com/accessibility/" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Apple Accessibility (opens in new tab)">Apple Accessibility</a></li>
            <li><a href="https://www.microsoft.com/accessibility" target="_blank" rel="noreferrer" className="inclura-resource-link" style={styles.resourceLink} aria-label="Microsoft Accessibility (opens in new tab)">Microsoft Accessibility</a></li>
          </ul>
          <p style={styles.description}>{t("accessibilityHubResourcesDesc")} Assistive technologies such as screen readers, braille displays, switches, magnification and voice control may depend on the user's device or connected hardware; Inclura provides accessible web semantics and controls so those technologies can work with the site.</p>
        </section>
        </div>
    </main>
  );

  return isAuthenticated ? (
    <DashboardLayout>{hubContent}</DashboardLayout>
  ) : hubContent;
}

const styles = {
  shell: { minHeight: "100vh", background: "#020617", padding: "12px 16px 32px", boxSizing: "border-box" },
  topNav: { maxWidth: "1100px", margin: "0 auto", display: "flex", justifyContent: "space-between", gap: "12px", alignItems: "center", minHeight: "48px" },
  topLink: { color: "#99f6e4", fontWeight: 700, minHeight: "44px", display: "inline-flex", alignItems: "center", padding: "8px 12px", textDecoration: "underline" },
  page: { color: "white", maxWidth: "1100px", margin: "0 auto", padding: "20px", display: "grid", gap: "18px" },
  header: { marginBottom: "4px" },
  heading: { margin: "0 0 12px", fontSize: "clamp(24px, 4vw, 32px)" },
  intro: { color: "#cbd5e1", lineHeight: 1.6, margin: 0 },
  content: { border: "1px solid #334155", borderRadius: "16px", padding: "20px", background: "#020617" },
  panel: { border: "1px solid #334155", borderRadius: "16px", padding: "20px", background: "#0f172a" },
  emergencyPanel: { border: "2px solid #b91c1c", borderRadius: "16px", padding: "20px", background: "#1c1014" },
  sectionTitle: { margin: "0 0 10px", fontSize: "19px" },
  description: { color: "#cbd5e1", lineHeight: 1.6, margin: "0 0 14px" },
  links: { display: "flex", flexWrap: "wrap", gap: "10px" },
  link: { display: "inline-flex", alignItems: "center", minHeight: "44px", padding: "10px 14px", borderRadius: "10px", border: "1px solid #0f766e", color: "#99f6e4", textDecoration: "underline", fontWeight: 700 },
  emergencyLink: { display: "inline-flex", alignItems: "center", minHeight: "44px", padding: "10px 14px", borderRadius: "10px", border: "2px solid #fca5a5", background: "#7f1d1d", color: "#fff", textDecoration: "underline", fontWeight: 800 },
  emergencyNote: { marginTop: "14px", padding: "12px", borderRadius: "10px", background: "#422006", color: "#fef3c7", lineHeight: 1.6 },
  label: { display: "block", fontWeight: 700, margin: "12px 0 8px" },
  requestForm: { display: "grid", gap: "6px" },
  input: { width: "100%", minHeight: "44px", padding: "10px 12px", borderRadius: "10px", border: "1px solid #64748b", background: "#020617", color: "#fff", font: "inherit" },
  requestActions: { display: "flex", flexWrap: "wrap", gap: "10px" },
  secondaryButton: { marginTop: "12px", minHeight: "44px", padding: "10px 16px", borderRadius: "10px", border: "1px solid #94a3b8", background: "#1e293b", color: "#fff", fontWeight: 700, cursor: "pointer" },
  reference: { color: "#99f6e4", overflowWrap: "anywhere", marginTop: "8px" },
  privacyNote: { color: "#fde68a", background: "#422006", padding: "10px 12px", borderRadius: "8px", lineHeight: 1.5 },
  textarea: { display: "block", width: "100%", minHeight: "110px", resize: "vertical", padding: "12px", borderRadius: "10px", border: "1px solid #64748b", background: "#020617", color: "#fff", font: "inherit", lineHeight: 1.5 },
  button: { marginTop: "12px", minHeight: "44px", padding: "10px 16px", borderRadius: "10px", border: "1px solid #5eead4", background: "#134e4a", color: "#fff", fontWeight: 700, cursor: "pointer" },
  status: { minHeight: "22px", marginTop: "8px", color: "#99f6e4" },
  resourceList: { paddingLeft: "22px", display: "grid", gap: "12px", lineHeight: 1.6 },
  resourceGroupTitle: { margin: "18px 0 8px", fontSize: "16px", color: "#fbbf24", fontWeight: 700 },
  resourceLink: { color: "#5eead4", textDecoration: "underline", fontWeight: 600, minHeight: "44px", display: "inline-flex", alignItems: "center", padding: "6px 0", outline: "none" },
};

export default AccessibilityHub;
