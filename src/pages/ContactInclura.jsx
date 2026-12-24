import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import PublicInfoPageShell from "../components/PublicInfoPageShell";

export default function ContactInclura() {
  const { t } = useTranslation();
  return (
    <PublicInfoPageShell>
      <p><Link to="/" style={{ color: "#5eead4" }}>{t("public.incluraHome")}</Link></p>
      <h1 style={{ color: "#fff" }}>{t("public.contactInclura")}</h1>
      <p>{t("public.contact.intro")}</p>
      <h2 style={{ color: "#fff", marginTop: "28px" }}>{t("public.contact.businessHeading")}</h2>
      <p><strong>{t("public.contact.emailLabel")}:</strong> <a href="mailto:inclurah@gmail.com" style={{ color: "#5eead4" }}>inclurah@gmail.com</a></p>
      <p><strong>{t("public.contact.phoneLabel")}:</strong> <a href="tel:+2348136408887" style={{ color: "#5eead4" }}>0813 640 8887</a></p>
      <p><strong>{t("public.contact.addressLabel")}:</strong><br />21, KING DAVID'S PHOTOS HOUSE,<br />OKE ALAPATA, OGBOMOSO,<br />OYO STATE, NIGERIA</p>
      <h2 style={{ color: "#fff", marginTop: "28px" }}>{t("public.contact.accountPrivacyHeading")}</h2>
      <p>{t("public.contact.accountPrivacyBody")}</p>
      <h2 style={{ color: "#fff", marginTop: "28px" }}>{t("public.contact.relatedInfoHeading")}</h2>
      <p><Link to="/about" style={{ color: "#5eead4" }}>{t("public.aboutInclura")}</Link></p>
      <p><Link to="/refund-policy" style={{ color: "#5eead4" }}>{t("public.refundPolicy")}</Link></p>
      <p><Link to="/privacy-policy" style={{ color: "#5eead4" }}>{t("public.privacyPolicy")}</Link></p>
      <p><Link to="/terms" style={{ color: "#5eead4" }}>{t("public.termsAndConditions")}</Link></p>
    </PublicInfoPageShell>
  );
}
