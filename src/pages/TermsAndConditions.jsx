import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

export default function TermsAndConditions() {
  const { t } = useTranslation();
  return (
    <PublicInfoPageShell>
      <p><Link to="/" style={{ color: "#5eead4" }}>{t("public.incluraHome")}</Link></p>
      <h1 style={{ color: "#fff" }}>{t("public.termsAndConditions")}</h1>
      <p><strong>{t("public.effectiveDate")}</strong></p>
      <p>{t("public.terms.intro")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s1Title")}</h2>
      <p>{t("public.terms.s1Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s2Title")}</h2>
      <p>{t("public.terms.s2Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s3Title")}</h2>
      <p>{t("public.terms.s3Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s4Title")}</h2>
      <p>{t("public.terms.s4Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s5Title")}</h2>
      <p>{t("public.terms.s5Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s6Title")}</h2>
      <p>{t("public.terms.s6Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s7Title")}</h2>
      <p>{t("public.terms.s7Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s8Title")}</h2>
      <p>{t("public.terms.s8Body")} <Link to="/refund-policy" style={{ color: "#5eead4" }}>{t("public.refundPolicy")}</Link> {t("public.terms.s8BodyEnd")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s9Title")}</h2>
      <p>{t("public.terms.s9Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s10Title")}</h2>
      <p>{t("public.terms.s10Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s11Title")}</h2>
      <p>{t("public.terms.s11Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s12Title")}</h2>
      <p>{t("public.terms.s12Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s13Title")}</h2>
      <p>{t("public.terms.s13Body")} <Link to="/privacy-policy" style={{ color: "#5eead4" }}>{t("public.privacyPolicy")}</Link> {t("public.terms.s13BodyEnd")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s14Title")}</h2>
      <p>{t("public.terms.s14Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s15Title")}</h2>
      <p>{t("public.terms.s15Body")}</p>
      <h2 style={{ color: "#fff", marginTop: "26px" }}>{t("public.terms.s16Title")}</h2>
      <p>{t("public.terms.s16Body")}</p>
      <p><Link to="/refund-policy" style={{ color: "#5eead4" }}>{t("public.refundPolicy")}</Link> · <Link to="/privacy-policy" style={{ color: "#5eead4" }}>{t("public.privacyPolicy")}</Link> · <Link to="/contact" style={{ color: "#5eead4" }}>{t("public.contactInclura")}</Link></p>
    </PublicInfoPageShell>
  );
}
