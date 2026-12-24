import { Link } from "react-router-dom";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

function AboutInclura() {
  return (
    <PublicInfoPageShell>
      <h1 style={{ color: "#fff" }}>About Inclura</h1>
      <p>
        Inclura brings accessibility, opportunity, communication, safety, verified identity,
        and community services together in one connected environment.
      </p>
      <div style={{ display: "grid", gap: "12px", marginTop: "24px" }}>
        <p>♿ Accessibility and inclusive participation</p>
        <p>💼 Opportunities, jobs, care and mentorship</p>
        <p>🛒 Marketplace and digital services</p>
        <p>🚨 Safety and SOS support with IFSE integration</p>
        <p>💬 Community communication, stories and messaging</p>
      </div>
      <Link to="/signup" style={{ color: "#5eead4", fontWeight: 700, minHeight: "44px", display: "inline-flex", alignItems: "center" }}>
        Create an Inclura account →
      </Link>
    </PublicInfoPageShell>
  );
}

export default AboutInclura;
