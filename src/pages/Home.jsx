import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import Logo from "../components/Logo";
import LanguageSelector from "../components/LanguageSelector";

const navigationLinkStyle = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minHeight: "44px",
  boxSizing: "border-box",
  padding: "12px 22px",
  borderRadius: "12px",
  border: "none",
  textDecoration: "none",
  cursor: "pointer",
  fontWeight: "600",
  lineHeight: 1.2,
};

const heroLinkStyle = {
  ...navigationLinkStyle,
  padding: "14px 28px",
  borderRadius: "14px",
  fontWeight: "700",
};

function Home() {
  const { t } = useTranslation();
  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#020617",
        color: "white",
        fontFamily: "Arial, sans-serif",
      }}
    >
      {/* NAVBAR */}

      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "16px",
          padding: "20px 24px",
          borderBottom:
            "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <Logo />

        <nav
          style={{
            display: "flex",
            gap: "14px",
            alignItems: "center",
            flexWrap: "wrap",
          }}
        >
          <LanguageSelector />
          <Link
            to="/login"
            style={{
              ...navigationLinkStyle,
              background: "white",
              color: "#020617",
            }}
          >
            {t("login")}
          </Link>

          <Link
            to="/signup"
            style={{
              ...navigationLinkStyle,
              background: "#38bdf8",
              color: "#020617",
            }}
          >
            {t("signup")}
          </Link>
        </nav>
      </header>

      <main id="inclura-main-content" tabIndex={-1}>
        {/* HERO */}

        <section
          style={{
            textAlign: "center",
            padding: "100px 24px 80px",
          }}
        >
          <h1
            style={{
              fontSize: "clamp(36px, 8vw, 56px)",
              marginBottom: "20px",
              lineHeight: 1.15,
            }}
          >
            {t("welcome")}
          </h1>

          <p
            style={{
              maxWidth: "800px",
              margin: "0 auto",
              color: "#94a3b8",
              fontSize: "18px",
              lineHeight: "1.7",
            }}
          >
            {t("slogan")}
          </p>

          <div
            style={{
              marginTop: "40px",
              display: "flex",
              justifyContent: "center",
              gap: "16px",
              flexWrap: "wrap",
            }}
          >
            <Link
              to="/signup"
              style={{
                ...heroLinkStyle,
                background: "#38bdf8",
                color: "#020617",
              }}
            >
              {t("createAccount")}
            </Link>

            <Link
              to="/identity/biometric-verification"
              style={{
                ...heroLinkStyle,
                border: "1px solid rgba(255,255,255,0.2)",
                background: "transparent",
                color: "white",
              }}
            >
              {t("tryCameraPasskeys")}
            </Link>

            <Link
              to="/about"
              style={{
                ...heroLinkStyle,
                border: "1px solid rgba(255,255,255,0.2)",
                background: "transparent",
                color: "white",
              }}
            >
              {t("learnMore")}
            </Link>
          </div>
        </section>

        {/* FEATURES */}

        <section
          aria-label={t("features")}
          style={{
            padding: "20px 24px 80px",
            maxWidth: "1200px",
            margin: "0 auto",
          }}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                "repeat(auto-fit,minmax(250px,1fr))",
              gap: "20px",
            }}
          >
            <FeatureCard
              to="/accessibility"
              icon="♿"
              title={t("accessibilityHub")}
              description={t("featureAccessibility")}
            />

            <FeatureCard
              to="/opportunities"
              icon="💼"
              title={t("jobs")}
              description={t("featureJobs")}
            />

            <FeatureCard
              to="/mentor-hub"
              icon="🎓"
              title={t("mentorHub")}
              description={t("featureMentorship")}
            />

            <FeatureCard
              to="/marketplace"
              icon="🛒"
              title={t("marketplace")}
              description={t("featureMarketplace")}
            />

            <FeatureCard
              to="/sos"
              icon="🚨"
              title={t("sos")}
              description={t("featureSOS")}
            />

            <FeatureCard
              to="/community-alerts"
              icon="🌍"
              title={t("community")}
              description={t("featureCommunity")}
            />
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer
        style={{
          borderTop: "1px solid rgba(255,255,255,0.08)",
          padding: "24px",
          textAlign: "center",
          color: "#94a3b8",
        }}
      >
        <nav aria-label="Legal and business information" style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: "8px 20px", marginBottom: "16px" }}>
          <Link to="/about" style={{ color: "#5eead4", minHeight: "44px", display: "inline-flex", alignItems: "center" }}>{t("public.aboutInclura")}</Link>
          <Link to="/refund-policy" style={{ color: "#5eead4", minHeight: "44px", display: "inline-flex", alignItems: "center" }}>{t("public.refundPolicy")}</Link>
          <Link to="/privacy-policy" style={{ color: "#5eead4", minHeight: "44px", display: "inline-flex", alignItems: "center" }}>{t("public.privacyPolicy")}</Link>
          <Link to="/terms" style={{ color: "#5eead4", minHeight: "44px", display: "inline-flex", alignItems: "center" }}>{t("public.termsAndConditions")}</Link>
          <Link to="/contact" style={{ color: "#5eead4", minHeight: "44px", display: "inline-flex", alignItems: "center" }}>{t("public.contactInclura")}</Link>
        </nav>
        © 2026 Inclura.
      </footer>
    </div>
  );
}

function FeatureCard({
  to,
  icon,
  title,
  description,
}) {
  return (
    <Link
      to={to}
      style={{
        textDecoration: "none",
        color: "inherit",
        display: "block",
      }}
    >
      <div
        style={{
          background: "#0f172a",
          borderRadius: "24px",
          padding: "24px",
          border:
            "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div
          aria-hidden="true"
          style={{
            fontSize: "40px",
            marginBottom: "14px",
          }}
        >
          {icon}
        </div>

        <h2
          style={{
            fontSize: "20px",
            marginBottom: "8px",
          }}
        >
          {title}
        </h2>

        <p
          style={{
            color: "#94a3b8",
            lineHeight: "1.6",
          }}
        >
          {description}
        </p>
      </div>
    </Link>
  );
}

export default Home;
