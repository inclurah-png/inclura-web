import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

export default function RefundPolicy() {
  const { t } = useTranslation();
  return (
    <PublicInfoPageShell>
      <p><Link to="/" style={{ color: "#5eead4" }}>{t("public.incluraHome")}</Link></p>
      <h1 style={{ color: "#fff" }}>{t("public.refundPolicy")}</h1>
      <p><strong>{t("public.effectiveDate")}</strong></p>
      <p>{t("public.refund.intro")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s1Title")}</h2>
      <p>{t("public.refund.s1Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s2Title")}</h2>
      <p>{t("public.refund.s2Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s3Title")}</h2>
      <p>{t("public.refund.s3Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s4Title")}</h2>
      <p>{t("public.refund.s4Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s5Title")}</h2>
      <p>{t("public.refund.s5Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s6Title")}</h2>
      <p>{t("public.refund.s6Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s7Title")}</h2>
      <p>{t("public.refund.s7Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s8Title")}</h2>
      <p>{t("public.refund.s8Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.refund.s9Title")}</h2>
      <p>{t("public.refund.s9Body")}</p>
      <p><Link to="/terms" style={{ color: "#5eead4" }}>{t("public.termsAndConditions")}</Link> · <Link to="/privacy-policy" style={{ color: "#5eead4" }}>{t("public.privacyPolicy")}</Link> · <Link to="/contact" style={{ color: "#5eead4" }}>{t("public.contactInclura")}</Link></p>
    </PublicInfoPageShell>
  );
}
