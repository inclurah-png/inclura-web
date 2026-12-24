import { Link } from "react-router-dom";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

const shell = { minHeight: "100vh", background: "#020617", color: "#f8fafc", padding: "32px 20px", fontFamily: "Arial, sans-serif" };
const panel = { maxWidth: "900px", margin: "0 auto", background: "#0f172a", border: "1px solid #334155", borderRadius: "18px", padding: "clamp(20px, 4vw, 36px)", lineHeight: 1.75, color: "#cbd5e1" };
const heading = { color: "#fff", marginTop: "26px" };
const contact = <a href="mailto:inclurah@gmail.com" style={{ color: "#5eead4" }}>inclurah@gmail.com</a>;

export default function PrivacyPolicy() {
  return <PublicInfoPageShell>
    <p><Link to="/" style={{ color: "#5eead4" }}>Inclura home</Link></p>
    <h1 style={{ color: "#fff" }}>Privacy Policy</h1>
    <p><strong>Effective date: 24 December 2026</strong></p>
    <p>This policy describes how Inclura collects, uses, stores and shares personal information when people visit or use our website and services. We handle information in accordance with applicable data-protection law, including the Nigeria Data Protection Act where applicable.</p>
    <h2 style={heading}>1. Information we collect</h2>
    <p>Depending on the features used, information may include account and contact details, profile information, content and messages you submit, preferences, device and log information, support correspondence, and records needed to operate and secure the service.</p>
    <h2 style={heading}>2. Identity verification</h2>
    <p>If you request an identity-related feature, we may process identity details and documents, verification results and related security signals. Access is limited to purposes such as verification, fraud prevention, safety and compliance. Do not submit identity documents unless the feature requests them.</p>
    <h2 style={heading}>3. Messaging and community</h2>
    <p>Messages, posts, comments, stories, media and related delivery or moderation information are processed to provide communication, community, safety and abuse-prevention features. Content shared with other users may be copied or retained by recipients outside our control.</p>
    <h2 style={heading}>4. SOS, location and trusted contacts</h2>
    <p>When you use SOS or related safety features, information you choose to provide may include emergency details, written or device location, incident information and trusted-contact details. This information is used to support the requested safety workflow. Keep trusted-contact details accurate and share only information you are authorised to provide. Inclura is not a substitute for local emergency services.</p>
    <h2 style={heading}>5. Device and technical information</h2>
    <p>We may process IP address, browser and device type, operating system, diagnostic logs, security events and service usage information needed to deliver, maintain and protect the platform.</p>
    <h2 style={heading}>6. Advertising and payments</h2>
    <p>Advertising information may include campaign details, creative materials, delivery records and advertiser contact information. Payments are handled through payment providers, including Flutterwave where used. Payment providers may process transaction details under their own terms and privacy notices. Inclura does not need or ask you to send full payment-card credentials by email.</p>
    <h2 style={heading}>7. Service providers and sharing</h2>
    <p>We may share relevant information with service providers that help operate hosting, authentication, databases, identity and security verification, communications, payment processing, media delivery and customer support. These may include Firebase/Google, Cloudflare, Flutterwave and IFSE-related services, depending on the feature used. We do not authorise providers to use information for purposes unrelated to the services they provide to us. We may also disclose information where required by law, to protect people or the platform, or in connection with a lawful business transfer.</p>
    <h2 style={heading}>8. International processing</h2>
    <p>Some providers may process or store information outside Nigeria. Where this occurs, we take steps required by applicable law to protect personal information and assess relevant safeguards.</p>
    <h2 style={heading}>9. Cookies and local storage</h2>
    <p>The website may use essential browser storage and local storage to remember settings such as language and accessibility preferences, maintain service functionality and protect sessions. Your browser controls may allow you to clear or restrict storage, although some features may then work differently.</p>
    <h2 style={heading}>10. Security</h2>
    <p>We use technical and organisational safeguards intended to protect information. No internet transmission or storage system can be guaranteed completely secure. Please use a strong password and notify us promptly if you suspect unauthorised account access.</p>
    <h2 style={heading}>11. Retention and deletion requests</h2>
    <p>We retain personal information for as long as reasonably necessary for the purposes described in this policy, including account operation, safety, dispute handling, security, legal and financial recordkeeping. Retention periods depend on the type of information and applicable obligations. To request account deletion or erasure, contact {contact} from your account email where possible. We may ask you to verify your identity. We will assess the request under applicable law; some information may need to be retained or restricted rather than immediately or completely erased.</p>
    <h2 style={heading}>12. Your privacy rights</h2>
    <p>Subject to applicable law, you may have rights to request access, correction, deletion, restriction or objection, and to withdraw consent where processing relies on consent. Contact {contact} to make a request. You may also have the right to complain to the relevant data-protection authority.</p>
    <h2 style={heading}>13. Children's privacy</h2>
    <p>Inclura is not intended to collect children's personal information unlawfully. Where a service is used by a child or requires parental or guardian authorisation under applicable law, the relevant consent and safeguards must be in place. Please contact us if you believe a child has provided personal information inappropriately.</p>
    <h2 style={heading}>14. Changes and contact</h2>
    <p>We may update this policy when our services or legal obligations change. The current version will be published on this page with its effective date. Questions and privacy requests can be sent to {contact}.</p>
    <p><Link to="/terms" style={{ color: "#5eead4" }}>Terms and Conditions</Link> · <Link to="/refund-policy" style={{ color: "#5eead4" }}>Refund Policy</Link> · <Link to="/contact" style={{ color: "#5eead4" }}>Contact Inclura</Link></p>
  </PublicInfoPageShell>;
}
