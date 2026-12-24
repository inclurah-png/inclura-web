import { Link } from "react-router-dom";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

const shell = { minHeight: "100vh", background: "#020617", color: "#f8fafc", padding: "32px 20px", fontFamily: "Arial, sans-serif" };
const panel = { maxWidth: "900px", margin: "0 auto", background: "#0f172a", border: "1px solid #334155", borderRadius: "18px", padding: "clamp(20px, 4vw, 36px)", lineHeight: 1.8, color: "#cbd5e1" };

export default function ContactInclura() {
  return <PublicInfoPageShell>
    <p><Link to="/" style={{ color: "#5eead4" }}>Inclura home</Link></p>
    <h1 style={{ color: "#fff" }}>Contact Inclura</h1>
    <p>For business enquiries, account assistance, privacy requests, advertising support and complaints, contact Inclura using the details below.</p>
    <h2 style={{ color: "#fff", marginTop: "28px" }}>Business contact details</h2>
    <p><strong>Email:</strong> <a href="mailto:inclurah@gmail.com" style={{ color: "#5eead4" }}>inclurah@gmail.com</a></p>
    <p><strong>Phone:</strong> <a href="tel:+2348136408887" style={{ color: "#5eead4" }}>0813 640 8887</a></p>
    <p><strong>Business address:</strong><br />21, KING DAVID'S PHOTOS HOUSE,<br />OKE ALAPATA, OGBOMOSO,<br />OYO STATE, NIGERIA</p>
    <h2 style={{ color: "#fff", marginTop: "28px" }}>Account and privacy requests</h2>
    <p>For account access, correction or deletion requests, email us from your account email where possible. We may ask for reasonable information to verify your identity before acting. Deletion requests are handled subject to applicable legal, safety, security and recordkeeping obligations.</p>
    <h2 style={{ color: "#fff", marginTop: "28px" }}>Related information</h2>
    <p><Link to="/about" style={{ color: "#5eead4" }}>About Inclura</Link></p>
    <p><Link to="/refund-policy" style={{ color: "#5eead4" }}>Refund Policy</Link></p>
    <p><Link to="/privacy-policy" style={{ color: "#5eead4" }}>Privacy Policy</Link></p>
    <p><Link to="/terms" style={{ color: "#5eead4" }}>Terms and Conditions</Link></p>
  </PublicInfoPageShell>;
}
