function Logo() {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "12px",
      }}
    >
      <img
        src="/logo-icon.svg"
        alt=""
        width="48"
        height="48"
        decoding="async"
        style={{
          width: "48px",
          height: "48px",
          borderRadius: "14px",
          objectFit: "cover",
          flexShrink: 0,
        }}
      />

      <span
        style={{
          color: "#38bdf8",
          fontSize: "42px",
          fontWeight: "700",
          margin: 0,
        }}
      >
        Inclura
      </span>
    </div>
  );
}

export default Logo;
