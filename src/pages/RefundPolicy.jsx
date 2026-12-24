import { Link } from "react-router-dom";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

const shell = { minHeight: "100vh", background: "#020617", color: "#f8fafc", padding: "32px 20px", fontFamily: "Arial, sans-serif" };
const panel = { maxWidth: "900px", margin: "0 auto", background: "#0f172a", border: "1px solid #334155", borderRadius: "18px", padding: "clamp(20px, 4vw, 36px)", lineHeight: 1.75, color: "#cbd5e1" };
const heading = { color: "#fff", marginTop: "26px" };

export default function RefundPolicy() {
  return <PublicInfoPageShell>
    <p><Link to="/" style={{ color: "#5eead4" }}>Inclura home</Link></p>
    <h1 style={{ color: "#fff" }}>Refund Policy</h1>
    <p><strong>Effective date: 24 December 2026</strong></p>
    <p>This policy explains how Inclura reviews refund requests for paid services and advertising products purchased through Inclura. It is intended to be read together with the applicable service description and payment confirmation.</p>
    <h2 style={heading}>1. General principles</h2>
    <p>Refund requests are assessed fairly, on their individual facts, the service purchased, the amount paid, the delivery status and applicable consumer-protection law. This policy is not a blanket no-refund policy. Nothing here removes a right that cannot lawfully be excluded.</p>
    <h2 style={heading}>2. Duplicate payments and incorrect charges</h2>
    <p>A duplicate successful payment, an amount charged in error, or a payment not properly applied to the intended purchase may qualify for correction or refund after verification.</p>
    <h2 style={heading}>3. Service not provided</h2>
    <p>If Inclura is unable to provide a paid service that was purchased, the customer may request an appropriate remedy, which may include a refund where required by law or fair in the circumstances.</p>
    <h2 style={heading}>4. Material service failure</h2>
    <p>If a paid service materially differs from its description or cannot reasonably be used because of a failure attributable to Inclura, contact us with details and supporting evidence. We will assess a proportionate remedy, including repair, replacement, credit or refund where appropriate and lawful.</p>
    <h2 style={heading}>5. Cancellations and change of mind</h2>
    <p>Cancellation or a change of mind does not automatically qualify for a refund, even before campaign delivery. We will nevertheless consider the service terms, work already performed, any applicable statutory cancellation rights and the circumstances of the request.</p>
    <h2 style={heading}>6. Advertising results and completed services</h2>
    <p>Inclura does not guarantee a particular audience response, sales result, reach or conversion unless a written offer expressly says otherwise. Dissatisfaction with campaign performance alone does not establish a billing error or service failure. Completed or consumed services are assessed in light of what was promised and delivered, without limiting mandatory legal rights.</p>
    <h2 style={heading}>7. How to request a refund</h2>
    <p>Email <a href="mailto:inclurah@gmail.com" style={{ color: "#5eead4" }}>inclurah@gmail.com</a> with your name, account email, transaction reference, amount, date and a clear explanation. Do not email full card details, passwords or security codes. We may request reasonable information to verify the transaction and prevent fraud.</p>
    <h2 style={heading}>8. Review and approved refunds</h2>
    <p>We will review the available information and communicate the outcome. Where a refund is approved, it will normally be sent through the original payment method where practicable. The time for funds to appear depends on the payment provider and financial institution. Any processing fees or deductions will be handled in accordance with applicable law and the terms disclosed at purchase.</p>
    <h2 style={heading}>9. Consumer rights and contact</h2>
    <p>This policy does not restrict statutory consumer rights or access to any regulator, payment provider or other lawful dispute-resolution route. Questions may be sent to <a href="mailto:inclurah@gmail.com" style={{ color: "#5eead4" }}>inclurah@gmail.com</a>.</p>
    <p><Link to="/terms" style={{ color: "#5eead4" }}>Terms and Conditions</Link> · <Link to="/privacy-policy" style={{ color: "#5eead4" }}>Privacy Policy</Link> · <Link to="/contact" style={{ color: "#5eead4" }}>Contact Inclura</Link></p>
  </PublicInfoPageShell>;
}
