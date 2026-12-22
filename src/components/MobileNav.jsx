import React, { useState } from "react";
import { Icon } from "./Icon";
import { LanguageSelector } from "./LanguageSelector";
import DashboardSidebar from "./DashboardSidebar";

export default function MobileNav({ unreadMessageCount }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const visibleUnreadMessageCount = Math.max(0, Number(unreadMessageCount) || 0);

  return (
    <>
      <button
        className="inclura-mobile-menu-button"
        onClick={() => setSidebarOpen((open) => !open)}
        aria-label={sidebarOpen ? "closeNavigationMenu" : "openNavigationMenu"}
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
