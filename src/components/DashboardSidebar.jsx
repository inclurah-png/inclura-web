import {
  useState,
  useEffect,
} from "react";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { doc, getDoc } from "firebase/firestore";
import { db, auth } from "../firebase";
import { useNavigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import Logo from "./Logo";
import Icon from "./Icon";

function DashboardSidebar({ mobileOpen = false, unreadMessageCount = 0 }) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { user } = useAuth();
  

const [role, setRole] = useState("");

useEffect(() => {
  let active = true;

  async function loadRole() {
    if (!user) {
      setRole("");
      return;
    }

    try {
      const snap = await getDoc(doc(db, "users", user.uid));
      if (!active) return;
      setRole(snap.exists() ? snap.data().role || "creator" : "creator");
    } catch (error) {
      console.error("Unable to load dashboard navigation role:", error);
      if (active) setRole("creator");
    }
  }

  setRole("");
  loadRole();

  return () => {
    active = false;
  };
}, [user]);
const isAdvertiser = Boolean(user);
const isEnterprise = role === "enterprise";
const isAdmin = role === "admin";

  const [loggingOut, setLoggingOut] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const expanded = navigationOpen || mobileOpen;

  async function handleLogout() {
    if (loggingOut) return;

    setLoggingOut(true);
    try {
      await signOut(auth);
      navigate("/login", { replace: true });
    } catch (error) {
      console.error("Logout failed:", error);
      alert(t("error"));
      setLoggingOut(false);
    }
  }

  const itemStyle = {
    padding: "14px",
    borderRadius: "12px",
    cursor: "pointer",
    marginBottom: "10px",
    background: "#1e293b",
    color: "white",
    fontWeight: "600",
    transition: "0.2s",
  };

  return (
    <div
      className={expanded ? "inclura-sidebar expanded" : "inclura-sidebar collapsed"}
      style={{
        width: mobileOpen ? "min(86vw, 320px)" : expanded ? "248px" : "64px",
        minWidth: mobileOpen ? "min(86vw, 320px)" : expanded ? "248px" : "64px",
        background: "#0f172a",
        padding: expanded ? "12px" : "8px",
        borderRadius: "20px",
        overflowY: "auto",
        maxHeight: "95vh",
        flexShrink: 0,
      }}
    >
<div className="inclura-sidebar-brand" style={{ marginBottom: "14px", display: "flex", alignItems: "center", justifyContent: "center", minWidth: 0, overflow: "hidden" }}>
  <Logo />
</div>

      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="inclura-sidebar-links"
        onClick={() => setNavigationOpen((open) => !open)}
        style={{ ...itemStyle, display: mobileOpen ? "none" : "flex", width: "100%", border: "1px solid #334155", textAlign: "left", alignItems: "center", justifyContent: "space-between", gap: "10px", background: "#134e4a", marginTop: "8px", padding: "12px 8px" }}
      >
        <span><Icon name="menu" /> {t("navigation", { defaultValue: "Navigation" })}</span>
        <Icon name={expanded ? "chevron-up" : "chevron-down"} />
      </button>
      <div id="inclura-sidebar-links" className="inclura-sidebar-links">
      <button
        type="button"
        aria-label={t("dashboard")}
        title={t("dashboard")}
        onClick={() => navigate("/profile")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="home" /> {t("dashboard")}</>
      </button>

      <button
        type="button"
        aria-label={t("gallery", { defaultValue: "Gallery" })}
        title={t("gallery", { defaultValue: "Gallery" })}
        onClick={() => navigate("/gallery")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="gallery" /> {t("gallery", { defaultValue: "Gallery" })}</>
      </button>

      <button
        type="button"
        aria-label={t("notifications")}
        title={t("notifications")}
        onClick={() => navigate("/notifications")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="bell" /> {t("notifications")}</>
      </button>

      <button
        type="button"
        aria-label={unreadMessageCount > 0 ? `${t("messages")} — ${t("messagesUnreadCount", { count: unreadMessageCount })}` : t("messages")}
        title={unreadMessageCount > 0 ? `${t("messages")} — ${t("messagesUnreadCount", { count: unreadMessageCount })}` : t("messages")}
        onClick={() => navigate("/messages")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit", position: "relative" }}
      >
        <><Icon name="message" /> {t("messages")}</>
        {unreadMessageCount > 0 && (
          <span
            aria-hidden="true"
            style={{
              position: "absolute",
              top: "4px",
              right: "8px",
              background: "#ef4444",
              color: "#ffffff",
              borderRadius: "999px",
              minWidth: "22px",
              height: "22px",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "0 5px",
              boxSizing: "border-box",
              fontSize: "12px",
              fontWeight: 700,
            }}
          >
            {unreadMessageCount}
          </span>
        )}
      </button>

      <button
        type="button"
        aria-label={t("accountActivity")}
        title={t("accountActivity")}
        onClick={() => navigate("/wallet")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="link" /> {t("accountActivity")}</>
      </button>

      <button
        type="button"
        aria-label={t("socialConnections")}
        title={t("socialConnections")}
        onClick={() => navigate("/social-connections")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="link" /> {t("socialConnections")}</>
      </button>

      <button
        type="button"
        aria-label={t("digitalServicesTitle")}
        title={t("digitalServicesTitle")}
        onClick={() => navigate("/digital-services")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="phone" /> {t("digitalServicesTitle")}</>
      </button>

      <button
        type="button"
        aria-label={t("savedPosts")}
        title={t("savedPosts")}
        onClick={() => navigate("/saved-posts")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="bookmark" /> {t("savedPosts")}</>
      </button>

      <button
        type="button"
        aria-label={t("search")}
        title={t("search")}
        onClick={() => navigate("/search")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="search" /> {t("search")}</>
      </button>

      <button
        type="button"
        aria-label={t("editProfile")}
        title={t("editProfile")}
        onClick={() => navigate("/edit-profile")}
        style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}
      >
        <><Icon name="settings" /> {t("editProfile")}</>
      </button>

      <button type="button" aria-label={t("verificationCenter")} title={t("verificationCenter")} onClick={() => navigate("/verification-center")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="lock" /> {t("verificationCenter")}</>
      </button>

      <button type="button" aria-label={t("accessibilityHub")} title={t("accessibilityHub")} onClick={() => navigate("/accessibility")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="accessibility" /> {t("accessibilityHub")}</>
      </button>

      <button type="button" aria-label={t("opportunitiesHub")} title={t("opportunitiesHub")} onClick={() => navigate("/opportunities")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="briefcase" /> {t("opportunitiesHub")}</>
      </button>

      <button type="button" aria-label={t("careGigs")} title={t("careGigs")} onClick={() => navigate("/care-gigs")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="handshake" /> {t("careGigs")}</>
      </button>

      <button type="button" aria-label={t("mentorHub")} title={t("mentorHub")} onClick={() => navigate("/mentor-hub")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="graduation" /> {t("mentorHub")}</>
      </button>

      <button type="button" aria-label={t("marketplace")} title={t("marketplace")} onClick={() => navigate("/marketplace")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="cart" /> {t("marketplace")}</>
      </button>

      <button type="button" aria-label={t("reels")} title={t("reels")} onClick={() => navigate("/reels-system")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="video" /> {t("reels")}</>
      </button>

      <button type="button" aria-label={t("creatorMonetization")} title={t("creatorMonetization")} onClick={() => navigate("/creator-monetization")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="sparkle" /> {t("creatorMonetization")}</>
      </button>



{isAdvertiser && (
  <>
    <button type="button" aria-label={t("advertiserDashboard")} title={t("advertiserDashboard")} onClick={() => navigate("/advertiser-dashboard")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="megaphone" /> {t("advertiserDashboard")}</>
      </button>

    <button type="button" aria-label={t("adManager")} title={t("adManager")} onClick={() => navigate("/ad-manager")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="megaphone" /> {t("adManager")}</>
      </button>
  </>
)}

{isEnterprise && (
  <>
    <button type="button" aria-label={t("enterprise")} title={t("enterprise")} onClick={() => navigate("/enterprise")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="building" /> {t("enterprise")}</>
      </button>

    <button type="button" aria-label={t("enterpriseAds")} title={t("enterpriseAds")} onClick={() => navigate("/enterprise-ads")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="building" /> {t("enterpriseAds")}</>
      </button>

    <button type="button" aria-label={t("enterpriseCampaigns")} title={t("enterpriseCampaigns")} onClick={() => navigate("/enterprise-campaigns")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="building" /> {t("enterpriseCampaigns")}</>
      </button>

    <button type="button" aria-label={t("enterpriseAnalytics")} title={t("enterpriseAnalytics")} onClick={() => navigate("/enterprise-analytics")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="chart" /> {t("enterpriseAnalytics")}</>
      </button>
  </>
)}
      
{isAdmin && (
  <>
    <button type="button" aria-label={t("creatorAnalytics")} title={t("creatorAnalytics")} onClick={() => navigate("/creator-analytics")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="chart" /> {t("creatorAnalytics")}</>
      </button>

    <button type="button" aria-label={t("platformAnalytics")} title={t("platformAnalytics")} onClick={() => navigate("/platform-analytics")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="chart" /> {t("platformAnalytics")}</>
      </button>

    <button type="button" aria-label={t("pricingManager")} title={t("pricingManager")} onClick={() => navigate("/pricing-manager")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="dollar" /> {t("pricingManager")}</>
      </button>

    <button type="button" aria-label={t("usersManagement")} title={t("usersManagement")} onClick={() => navigate("/users-management")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="users" /> {t("usersManagement")}</>
      </button>

    <button type="button" aria-label={t("reportsViolations")} title={t("reportsViolations")} onClick={() => navigate("/reports-violations")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="alert" /> {t("reportsViolations")}</>
      </button>

    <button type="button" aria-label={t("verificationRequests")} title={t("verificationRequests")} onClick={() => navigate("/verification-requests")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="clipboard" /> {t("verificationRequests")}</>
      </button>

    <button type="button" aria-label={t("verificationManager")} title={t("verificationManager")} onClick={() => navigate("/verification-manager")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="check" /> {t("verificationManager")}</>
      </button>

    <button type="button" aria-label={t("adApprovalQueue")} title={t("adApprovalQueue")} onClick={() => navigate("/ad-approval")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="clipboard" /> {t("adApprovalQueue")}</>
      </button>

    <button type="button" aria-label={t("adminPanel")} title={t("adminPanel")} onClick={() => navigate("/admin")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="admin" /> {t("adminPanel")}</>
      </button>
  </>
)}

      <button type="button" aria-label={t("sos")} title={t("sos")} onClick={() => navigate("/sos")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", font: "inherit" }}>
        <><Icon name="sos" /> {t("sos")}</>
      </button>

      <button type="button" onClick={handleLogout} disabled={loggingOut} aria-label={t("logout")} title={t("logout")} style={{ ...itemStyle, width: "100%", border: "none", textAlign: "left", background: "#dc2626", opacity: loggingOut ? 0.7 : 1, cursor: loggingOut ? "wait" : "pointer", font: "inherit" }}>
        <><Icon name="logout" /> {loggingOut ? t("loading") : t("logout")}</>
      </button>
      </div>
    </div>
  );
}

export default DashboardSidebar;
