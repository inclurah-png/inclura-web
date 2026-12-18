import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { auth, db } from "../firebase";
import { useAccessibility } from "../context/AccessibilityProvider";
import AccessibilitySettings from "../components/AccessibilitySettings";
import DashboardLayout from "../components/DashboardLayout";
import { useAuth } from "../context/AuthContext";

const RESOURCE_GROUPS = [
  {
    title: "Deaf and hard-of-hearing support",
    items: [
      { name: "Google Live Transcribe", description: "Shows spoken words as text on an Android device.", type: "Downloadable app", platform: "Android", href: "https://play.google.com/store/apps/details?id=com.google.audio.hearing.visualization.accessibility.scribe" },
      { name: "Android Live Caption", description: "Adds captions to media and some calls on supported Android devices.", type: "Built-in device feature", platform: "Android", href: "https://support.google.com/accessibility/android/answer/9350862" },
      { name: "Sound Notifications", description: "Alerts you to important sounds such as doorbells, alarms and crying.", type: "Downloadable app", platform: "Android", href: "https://support.google.com/accessibility/android/answer/9319142" },
      { name: "Meeting captions", description: "Caption support in meetings and video calls from trusted providers.", type: "External service", platform: "Web and mobile", href: "https://support.google.com/meet/answer/9300309" },
    ],
  },
  {
    title: "Blind and low-vision support",
    items: [
      { name: "Google TalkBack", description: "Reads screen content aloud and helps you navigate Android by touch.", type: "Built-in device feature", platform: "Android", href: "https://support.google.com/accessibility/android/answer/6283677" },
      { name: "Android Magnification", description: "Zooms part or all of the screen on Android.", type: "Built-in device feature", platform: "Android", href: "https://support.google.com/accessibility/android/answer/6006949" },
      { name: "Display and contrast settings", description: "Controls text size, colour, contrast and dark display options.", type: "Built-in device feature", platform: "Android", href: "https://support.google.com/accessibility/android/answer/11183301" },
      { name: "Apple VoiceOver", description: "Reads the iPhone, iPad and Mac screen and supports gesture navigation.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", href: "https://support.apple.com/en-us/HT204628" },
      { name: "Windows Narrator", description: "Built-in screen reader for Windows.", type: "Built-in device feature", platform: "Windows", href: "https://support.microsoft.com/en-us/windows/complete-guide-to-narrator-e4397a0d-ef4f-b386-d8ae-c172f109bdb1" },
      { name: "NVDA", description: "Free screen reader for Windows.", type: "Downloadable app", platform: "Windows", href: "https://www.nvaccess.org/download/" },
      { name: "Braille display support", description: "Guidance for using a Braille display with TalkBack or VoiceOver.", type: "External guidance", platform: "Android and Apple devices", href: "https://support.google.com/accessibility/android/answer/9032010" },
    ],
  },
  {
    title: "Motor and physical access support",
    items: [
      { name: "Google Voice Access", description: "Controls an Android device with voice commands.", type: "Downloadable app", platform: "Android", href: "https://play.google.com/store/apps/details?id=com.google.android.apps.accessibility.voiceaccess" },
      { name: "Android Switch Access", description: "Lets you control Android with one or more switches.", type: "Built-in device feature", platform: "Android", href: "https://support.google.com/accessibility/android/answer/6122836" },
      { name: "Android Accessibility Menu", description: "Large on-screen menu for common actions such as screenshots and volume.", type: "Built-in device feature", platform: "Android", href: "https://support.google.com/accessibility/android/answer/11660822" },
      { name: "Apple AssistiveTouch", description: "On-screen controls and custom gestures for iPhone and iPad.", type: "Built-in device feature", platform: "iPhone and iPad", href: "https://support.apple.com/en-us/HT202658" },
      { name: "Apple Voice Control", description: "Controls an Apple device by voice.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", href: "https://support.apple.com/guide/iphone/voice-control-iph2c7a6668/ios" },
      { name: "Alternative input devices", description: "Adaptive keyboards, switches and other input hardware from trusted providers.", type: "External hardware", platform: "Cross-platform", href: "https://www.microsoft.com/en-us/accessibility/adaptive-accessories" },
    ],
  },
  {
    title: "Reading, learning and cognitive support",
    items: [
      { name: "Android Select to Speak", description: "Reads selected text aloud on Android.", type: "Built-in device feature", platform: "Android", href: "https://support.google.com/accessibility/android/answer/9032496" },
      { name: "Apple Speak Selection", description: "Reads selected text aloud on iPhone, iPad and Mac.", type: "Built-in device feature", platform: "iPhone, iPad and Mac", href: "https://support.apple.com/guide/iphone/have-text-read-aloud-iph96b214f0/ios" },
      { name: "Microsoft Immersive Reader", description: "Reading support with line focus, syllables, pictures and read-aloud.", type: "External service", platform: "Web and Windows", href: "https://www.microsoft.com/en-us/education/products/immersive-reader" },
      { name: "Windows dictation", description: "Speech-to-text support in Windows.", type: "Built-in device feature", platform: "Windows", href: "https://support.microsoft.com/en-us/windows/use-dictation-in-windows-4907343a-9530-4935-9231-8f00646c788c" },
      { name: "Browser read-aloud tools", description: "Read web pages aloud using browser or operating system tools.", type: "External guidance", platform: "Web", href: "https://support.microsoft.com/en-us/microsoft-edge/use-immersive-reader-in-microsoft-edge-7a6320d5-39ce-469c-9026-1ad522576447" },
      { name: "Dyslexia-friendly reading", description: "Fonts and reading tips from dyslexia organisations and platform providers.", type: "External guidance", platform: "Cross-platform", href: "https://www.bdadyslexia.org.uk/advice/employers/creating-a-dyslexia-friendly-workplace/fonts-for-dyslexia" },
    ],
  },
  {
    title: "General accessibility providers and standards",
    items: [
      { name: "W3C Web Accessibility Initiative", description: "Web accessibility standards and guidance.", type: "External guidance", platform: "Web", href: "https://www.w3.org/WAI/" },
      { name: "Android Accessibility Help", description: "Official Android accessibility help and settings.", type: "External guidance", platform: "Android", href: "https://support.google.com/accessibility/android/" },
      { name: "Apple Accessibility", description: "Official Apple accessibility features and support.", type: "External guidance", platform: "Apple devices", href: "https://www.apple.com/accessibility/" },
      { name: "Microsoft Accessibility", description: "Official Microsoft accessibility features and support.", type: "External guidance", platform: "Windows", href: "https://www.microsoft.com/accessibility" },
      { name: "Orca screen reader", description: "Free screen reader for Linux.", type: "Downloadable app", platform: "Linux", href: "https://help.gnome.org/orca/introduction.html" },
      { name: "ChromeVox", description: "Screen reader for ChromeOS.", type: "Built-in device feature", platform: "ChromeOS", href: "https://support.google.com/chromebook/answer/7031755" },
    ],
  },
];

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

        <section aria-labelledby="accessibility-settings-guide-heading" style={styles.panel}>
          <h2 id="accessibility-settings-guide-heading" style={styles.sectionTitle}>
            {t("accessibilityHubDeviceSettingsTitle", { defaultValue: "How to open device accessibility settings" })}
          </h2>
          <p style={styles.description}>
            {t("accessibilityHubDeviceSettingsDesc", { defaultValue: "Inclura does not replace these tools. Open the settings on your device and turn on the feature you need." })}
          </p>
          <ul style={styles.resourceList}>
            <li>Android: Settings &gt; Accessibility.</li>
            <li>iPhone or iPad: Settings &gt; Accessibility.</li>
            <li>Windows: Settings &gt; Accessibility.</li>
            <li>Mac: System Settings &gt; Accessibility.</li>
            <li>Chromebook: Settings &gt; Accessibility.</li>
          </ul>
        </section>

        <section aria-labelledby="accessibility-resources-heading" style={styles.panel}>
          <h2 id="accessibility-resources-heading" style={styles.sectionTitle}>{t("accessibilityHubResourcesTitle")}</h2>
          <p style={styles.description}>{t("accessibilityHubResourcesDesc")}</p>
          <p style={styles.description}>
            {t("accessibilityHubResourceNote", { defaultValue: "These are trusted provider tools. Inclura helps you find and use them; it does not provide the assistive technology itself." })}
          </p>
          {RESOURCE_GROUPS.map((group) => (
            <section key={group.title} aria-labelledby={group.title.replace(/\s+/g, "-").toLowerCase()} style={styles.resourceGroup}>
              <h3 id={group.title.replace(/\s+/g, "-").toLowerCase()} style={styles.groupTitle}>{group.title}</h3>
              <ul style={styles.resourceList}>
                {group.items.map((item) => (
                  <li key={item.name} style={styles.resourceItem}>
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={styles.resourceLink}
                      aria-label={`${item.name}: ${item.description}`}
                    >
                      {item.name}
                    </a>
                    <span style={styles.resourceType}>{item.type}</span>
                    <span style={styles.resourcePlatform}>{item.platform}</span>
                    <p style={styles.resourceDescription}>{item.description}</p>
                  </li>
                ))}
              </ul>
            </section>
          ))}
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
  groupTitle: { margin: "18px 0 8px", fontSize: "17px", color: "#facc15" },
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
  resourceGroup: { marginTop: "16px" },
  resourceList: { paddingLeft: "22px", display: "grid", gap: "12px", lineHeight: 1.6 },
  resourceItem: { display: "grid", gap: "4px" },
  resourceLink: { color: "#5eead4", fontWeight: 700, textDecoration: "underline", minHeight: "44px", display: "inline-flex", alignItems: "center", outline: "none" },
  resourceType: { color: "#facc15", fontSize: "13px", fontWeight: 700 },
  resourcePlatform: { color: "#94a3b8", fontSize: "13px" },
  resourceDescription: { color: "#cbd5e1", margin: 0, lineHeight: 1.5 },
};

export default AccessibilityHub;
