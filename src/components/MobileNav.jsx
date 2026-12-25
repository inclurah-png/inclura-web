import { useNavigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Home, Clapperboard, Plus, MessageCircle, UserRound } from "lucide-react";

function MobileNav({ unreadMessageCount = 0 }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();

  const items = [
    { id: "dashboard", label: t("dashboard"), path: "/profile", Icon: Home, color: "#38bdf8" },
    { id: "reels", label: t("reels"), path: "/reels-system", Icon: Clapperboard, color: "#f472b6" },
    { id: "create-reel", label: t("createReelNav"), path: "/create-reel", Icon: Plus, color: "#4ade80" },
    { id: "messages", label: t("messages"), path: "/messages", Icon: MessageCircle, color: "#a78bfa" },
    { id: "profile", label: t("profile"), path: "/profile", Icon: UserRound, color: "#fbbf24" },
  ];

  return (
    <nav
      aria-label={t("mobileNavigation")}
      className="inclura-mobile-bottom-nav"
      style={{
        position: "fixed",
        bottom: 0,
        left: 0,
        width: "100%",
        boxSizing: "border-box",
        background: "#020617",
        borderTop: "1px solid #1e293b",
        display: "flex",
        justifyContent: "space-around",
        padding: "8px 4px calc(8px + env(safe-area-inset-bottom))",
        zIndex: 999,
      }}
    >
      {items.map(({ id, label, path, Icon, color }) => {
        const active = path === "/"
          ? location.pathname === "/"
          : location.pathname === path || location.pathname.startsWith(path + "/");

        return (
          <button
            key={id}
            type="button"
            aria-label={id === "messages" && unreadMessageCount > 0 ? `${label} — ${t("messagesUnreadCount", { count: unreadMessageCount })}` : label}
            aria-current={active ? "page" : undefined}
            title={id === "messages" && unreadMessageCount > 0 ? `${label} — ${t("messagesUnreadCount", { count: unreadMessageCount })}` : label}
            onClick={() => navigate(path)}
            style={{
              position: "relative",
              minWidth: 48,
              minHeight: 48,
              display: "grid",
              placeItems: "center",
              gap: 2,
              padding: "5px 10px",
              background: "transparent",
              border: "none",
              borderRadius: 10,
              color: active ? "#d4af37" : color,
              cursor: "pointer",
            }}
          >
            <Icon size={22} aria-hidden="true" />
            <span style={{ fontSize: 10, lineHeight: 1.2, color: active ? "#d4af37" : "#cbd5e1" }}>{label}</span>
            {id === "messages" && unreadMessageCount > 0 && (
              <span
                aria-hidden="true"
                style={{
                  position: "absolute",
                  top: "2px",
                  right: "4px",
                  background: "#ef4444",
                  color: "#ffffff",
                  borderRadius: "999px",
                  minWidth: "20px",
                  height: "20px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "0 4px",
                  boxSizing: "border-box",
                  fontSize: "11px",
                  fontWeight: 700,
                }}
              >
                {unreadMessageCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

export default MobileNav;
