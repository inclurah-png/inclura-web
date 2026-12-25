import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

function AboutInclura() {
  const { t } = useTranslation();
  return (
    <PublicInfoPageShell>
      <h1 style={{ color: "#fff" }}>{t("public.aboutInclura")}</h1>
      <p>{t("public.about.intro")}</p>
      <div style={{ display: "grid", gap: "12px", marginTop: "24px" }}>
        <p>♿ {t("public.about.accessibility")}</p>
        <p>💼 {t("public.about.opportunities")}</p>
        <p>🛒 {t("public.about.marketplace")}</p>
        <p>🚨 {t("public.about.safety")}</p>
        <p>💬 {t("public.about.community")}</p>
      </div>
      <Link to="/signup" style={{ color: "#5eead4", fontWeight: 700, minHeight: "44px", display: "inline-flex", alignItems: "center" }}>
        {t("public.about.createAccount")}
      </Link>
    </PublicInfoPageShell>
  );
}

export default AboutInclura;
