import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

export default function PrivacyPolicy() {
  const { t } = useTranslation();
  return (
    <PublicInfoPageShell>
      <p><Link to="/" style={{ color: "#5eead4" }}>{t("public.incluraHome")}</Link></p>
      <h1 style={{ color: "#fff" }}>{t("public.privacyPolicy")}</h1>
      <p><strong>{t("public.effectiveDate")}</strong></p>
      <p>{t("public.privacy.intro")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s1Title")}</h2>
      <p>{t("public.privacy.s1Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s2Title")}</h2>
      <p>{t("public.privacy.s2Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s3Title")}</h2>
      <p>{t("public.privacy.s3Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s4Title")}</h2>
      <p>{t("public.privacy.s4Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s5Title")}</h2>
      <p>{t("public.privacy.s5Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s6Title")}</h2>
      <p>{t("public.privacy.s6Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s7Title")}</h2>
      <p>{t("public.privacy.s7Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s8Title")}</h2>
      <p>{t("public.privacy.s8Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s9Title")}</h2>
      <p>{t("public.privacy.s9Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s10Title")}</h2>
      <p>{t("public.privacy.s10Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s11Title")}</h2>
      <p>{t("public.privacy.s11Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s12Title")}</h2>
      <p>{t("public.privacy.s12Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s13Title")}</h2>
      <p>{t("public.privacy.s13Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.privacy.s14Title")}</h2>
      <p>{t("public.privacy.s14Body")}</p>
      <p><Link to="/terms" style={{ color: "#5eead4" }}>{t("public.termsAndConditions")}</Link> · <Link to="/refund-policy" style={{ color: "#5eead4" }}>{t("public.refundPolicy")}</Link> · <Link to="/contact" style={{ color: "#5eead4" }}>{t("public.contactInclura")}</Link></p>
    </PublicInfoPageShell>
  );
}
