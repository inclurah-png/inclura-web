import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import AccessibilityToolbar from "./AccessibilityToolbar";

function AccessibilityButton() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef(null);

  function closeToolbar() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        closeToolbar();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    const focusTarget = document.querySelector("#inclura-accessibility-toolbar select, #inclura-accessibility-toolbar input, #inclura-accessibility-toolbar button");
    focusTarget?.focus();
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-label={open ? t("close", { defaultValue: "Close accessibility settings" }) : t("accessibilityHub", { defaultValue: "Open accessibility settings" })}
        aria-expanded={open}
        aria-controls={open ? "inclura-accessibility-toolbar" : undefined}
        onClick={() =>
          setOpen(!open)
        }
        style={{
          position: "fixed",
          bottom: "24px",
          right: "24px",
          width: "60px",
          height: "60px",
          borderRadius: "50%",
          border: "none",
          background: "#2563eb",
          color: "white",
          fontSize: "28px",
          cursor: "pointer",
          boxShadow:
            "0 6px 18px rgba(0,0,0,.3)",
          zIndex: 9999,
        }}
      >
        <span aria-hidden="true">♿</span>
      </button>

      {open && (
        <AccessibilityToolbar close={closeToolbar} />
      )}
    </>
  );
}

export default AccessibilityButton;
