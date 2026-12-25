import { useState } from "react";
import { useTranslation } from "react-i18next";
import DashboardSidebar from "./DashboardSidebar";
import LanguageSelector from "./LanguageSelector";
import MobileNav from "./MobileNav";
import Icon from "./Icon";
import { db } from "../firebase";
import { doc, updateDoc } from "firebase/firestore";
import { useAuth } from "../context/AuthContext";
import useUnreadMessageCount from "../hooks/useUnreadMessageCount";

function DashboardLayout({ children }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user } = useAuth();
  const { t } = useTranslation();
  const {
    unreadMessageCount,
    error: unreadError,
  } = useUnreadMessageCount(user?.uid || null);
  const visibleUnreadMessageCount = unreadError ? 0 : unreadMessageCount;

  async function savePreferredLanguage(languageCode) {
    if (!user) return;

    try {
      await updateDoc(doc(db, "users", user.uid), {
        language: languageCode,
        preferredLanguage: languageCode,
      });
      console.log("Preferred language saved:", languageCode);
    } catch (error) {
      console.error("Failed to save language:", error);
    }
  }

  return (
    <>
      <style>{`.inclura-mobile-bottom-nav { display: none !important; }
      @media (max-width: 760px) {
        .inclura-mobile-menu-button { display: block !important; }
        .inclura-mobile-bottom-nav { display: flex !important; }
        .inclura-mobile-sidebar {
          display: none !important;
          position: fixed !important;
          top: 0 !important;
          left: 0 !important;
          height: 100vh !important;
          max-height: none !important;
          z-index: 1000 !important;
          border-radius: 0 !important;
        }
        .inclura-mobile-sidebar.open { display: block !important; }
        .inclura-dashboard-shell {
          display: block !important;
          padding: 64px 8px 92px !important;
        }
      }`}</style>

      <button
        type="button"
        className="inclura-mobile-menu-button"
        onClick={() => setSidebarOpen((open) => !open)}
        aria-label={sidebarOpen ? t("closeNavigationMenu") : t("openNavigationMenu")}
        aria-expanded={sidebarOpen}
        aria-controls="inclura-mobile-navigation"
        style={{
          display: "none",
          position: "fixed",
          top: "16px",
          left: "16px",
          zIndex: 1001,
          border: "none",
          borderRadius: "10px",
          background: "#0f766e",
          color: "#fff",
          padding: "10px 12px",
          fontSize: "22px",
          cursor: "pointer",
        }}
      >
        <Icon name={sidebarOpen ? "close" : "menu"} size={22} />
      </button>

      <div
        className="inclura-dashboard-shell"
        style={{
          display: "flex",
          alignItems: "flex-start",
          gap: "16px",
          padding: "16px",
          background: "#020617",
          minHeight: "100vh",
          position: "relative",
          boxSizing: "border-box",
        }}
      >
        <div
          id="inclura-mobile-navigation"
          className={sidebarOpen ? "inclura-mobile-sidebar open inclura-dashboard-sidebar-slot" : "inclura-mobile-sidebar inclura-dashboard-sidebar-slot"}
        >
          <DashboardSidebar
            mobileOpen={sidebarOpen}
            unreadMessageCount={visibleUnreadMessageCount}
          />
        </div>

        <div
          className="inclura-dashboard-main"
          style={{
            flex: "1 1 0%",
            width: "auto",
            maxWidth: "none",
            minWidth: 0,
            position: "relative",
            zIndex: 2,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: "20px",
              position: "relative",
              zIndex: 3,
            }}
          >
            <LanguageSelector onLanguageChange={savePreferredLanguage} />
          </div>

          <div className="inclura-dashboard-content" style={{ position: "relative", zIndex: 3, width: "100%", minWidth: 0 }}>
            {children}
          </div>
        </div>
      </div>
      <MobileNav unreadMessageCount={visibleUnreadMessageCount} />
    </>
  );
}

export default DashboardLayout;
