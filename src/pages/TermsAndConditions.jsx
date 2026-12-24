import { Link } from "react-router-dom";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

const shell = { minHeight: "100vh", background: "#020617", color: "#f8fafc", padding: "32px 20px", fontFamily: "Arial, sans-serif" };
const panel = { maxWidth: "900px", margin: "0 auto", background: "#0f172a", border: "1px solid #334155", borderRadius: "18px", padding: "clamp(20px, 4vw, 36px)", lineHeight: 1.75, color: "#cbd5e1" };
const heading = { color: "#fff", marginTop: "26px" };

export default function TermsAndConditions() {
  return <PublicInfoPageShell>
    <p><Link to="/" style={{ color: "#5eead4" }}>Inclura home</Link></p>
    <h1 style={{ color: "#fff" }}>Terms and Conditions</h1>
    <p><strong>Effective date: 24 December 2026</strong></p>
    <p>These Terms govern access to and use of the Inclura website and services. By accessing or using Inclura, you agree to these Terms. If you do not agree, do not use the service.</p>
    <h2 style={heading}>1. Eligibility and accounts</h2>
    <p>You must provide accurate information, protect your login credentials and promptly update material changes. You are responsible for activity through your account unless caused by circumstances for which Inclura is legally responsible. If you are not legally able to enter into these Terms, use the service only with any authorisation required by applicable law.</p>
    <h2 style={heading}>2. Inclusion and accessibility</h2>
    <p>Inclura aims to support inclusive participation. Accessibility features and links to external device tools are provided to improve access, but compatibility may depend on your device, browser, assistive technology and third-party services.</p>
    <h2 style={heading}>3. Acceptable use</h2>
    <p>You must not use Inclura to threaten, harass, exploit, defraud, impersonate, unlawfully surveil, distribute illegal material, infringe rights, interfere with platform security or disrupt other users. You must comply with applicable law and respect other people's privacy and safety.</p>
    <h2 style={heading}>4. Identity and security features</h2>
    <p>Identity verification may be offered for certain features. Verification is subject to review, available technology and provider checks; it is not a guarantee of a person's conduct or future safety. Do not submit false or misleading identity information.</p>
    <h2 style={heading}>5. Messaging and community content</h2>
    <p>You retain rights you hold in content you submit. You grant Inclura permission to host, process, display and distribute that content as needed to operate the features you use. You are responsible for having the rights and permissions needed to submit it. We may remove content or restrict accounts where reasonably necessary for safety, legal compliance or enforcement of these Terms.</p>
    <h2 style={heading}>6. SOS and trusted contacts</h2>
    <p>SOS and trusted-contact features are intended to support safety communication. They may depend on device permissions, network availability, location services and third-party systems. Delivery or response cannot be guaranteed. For immediate danger, contact the appropriate local emergency service. Do not rely on Inclura as the sole means of emergency assistance.</p>
    <h2 style={heading}>7. Advertising</h2>
    <p>Advertisers must provide lawful, accurate and non-misleading content and must hold necessary rights and permissions. Campaign availability, placement and delivery depend on the purchased package and platform rules. Unless expressly agreed in writing, audience response, sales, reach or conversions are not guaranteed.</p>
    <h2 style={heading}>8. Payments and refunds</h2>
    <p>Paid services and advertising products must be purchased through the payment options displayed at checkout. Payment processing may be provided by third parties and is subject to their terms. Applicable fees and the total payable amount will be shown before payment where required. Refund requests are governed by our <Link to="/refund-policy" style={{ color: "#5eead4" }}>Refund Policy</Link> and applicable law.</p>
    <h2 style={heading}>9. Free access and essential services</h2>
    <p>Registration, login, messaging, SOS, community participation and free services are not conditional on purchasing an advertisement or paid service. Payment availability may determine which paid checkout options are offered, but it does not make essential free participation conditional on payment.</p>
    <h2 style={heading}>10. Intellectual property</h2>
    <p>Inclura and its licensors retain rights in the platform, branding, software and materials they provide. You may not copy, reverse engineer, redistribute or commercially exploit these materials except as permitted by law or with written permission.</p>
    <h2 style={heading}>11. Moderation and availability</h2>
    <p>We may investigate reports, moderate content and take proportionate action to protect users, comply with law and maintain platform integrity. We aim to keep services available but do not promise uninterrupted or error-free operation. Features may change, be suspended or become unavailable for maintenance, security or operational reasons.</p>
    <h2 style={heading}>12. Liability</h2>
    <p>Nothing in these Terms excludes or limits liability where exclusion or limitation is prohibited by law, including applicable consumer rights. To the extent permitted by law, Inclura is not responsible for indirect losses, third-party services or user-generated content outside its reasonable control. Any limitation applies only to the extent lawful and does not remove remedies for our own proven breach or negligence where liability cannot be excluded.</p>
    <h2 style={heading}>13. Privacy</h2>
    <p>Our <Link to="/privacy-policy" style={{ color: "#5eead4" }}>Privacy Policy</Link> explains how personal information is handled and forms part of these Terms.</p>
    <h2 style={heading}>14. Changes and termination</h2>
    <p>We may update these Terms to reflect service or legal changes. The current version will be published here with its effective date. You may stop using Inclura at any time. We may suspend or terminate access where reasonably necessary for security, serious misuse, legal compliance or breach of these Terms, subject to applicable law.</p>
    <h2 style={heading}>15. Governing law and disputes</h2>
    <p>These Terms are intended to be governed by the laws of the Federal Republic of Nigeria, subject to any mandatory consumer-protection rules that apply to you. We encourage users to contact us first so we can try to resolve concerns. Nothing prevents either party from using a competent court, regulator or other lawful dispute-resolution process.</p>
    <h2 style={heading}>16. Contact</h2>
    <p>Questions about these Terms may be sent to <a href="mailto:inclurah@gmail.com" style={{ color: "#5eead4" }}>inclurah@gmail.com</a>.</p>
    <p><Link to="/refund-policy" style={{ color: "#5eead4" }}>Refund Policy</Link> · <Link to="/privacy-policy" style={{ color: "#5eead4" }}>Privacy Policy</Link> · <Link to="/contact" style={{ color: "#5eead4" }}>Contact Inclura</Link></p>
  </PublicInfoPageShell>;
}
