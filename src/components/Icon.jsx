import React from "react";

const PATHS = {
  refresh: "M20 7v5h-5M4 17v-5h5M5.6 9A7 7 0 0 1 18.4 7L20 12M4 12l1.6 5a7 7 0 0 0 12.8-2",
  image: "M4 4h16v16H4zM4 15l5-5 4 4 3-3 4 4M9 8h.01",
  gallery: "M3 5.5A2.5 2.5 0 0 1 5.5 3h13A2.5 2.5 0 0 1 21 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-13ZM7 8h.01M4 16l5-5 4 4 3-3 4 4",
  contrast: "M12 3a9 9 0 1 0 0 18V3Zm0 0a9 9 0 0 1 0 18",
  type: "M4 6V4h16v2M12 4v16M8 20h8",
  home: "M3 10.5 12 3l9 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-5v-6h-5v6h-5A1.5 1.5 0 0 1 3 19.5v-9Z",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4",
  message: "M20 11.5a8 8 0 0 1-8 8 8.8 8.8 0 0 1-3.2-.6L4 20l1.1-4.2A8 8 0 1 1 20 11.5Z",
  link: "M10.6 13.4 13.4 10.6M8.2 16.8l-1.4 1.4a3.4 3.4 0 1 1-4.8-4.8l4-4a3.4 3.4 0 0 1 4.8 0M15.8 7.2l1.4-1.4a3.4 3.4 0 1 1 4.8 4.8l-4 4a3.4 3.4 0 0 1-4.8 0",
  phone: "M6.6 3.5 9 3l1.7 4-2.1 1.7a15 15 0 0 0 6.7 6.7l1.7-2.1 4 1.7-.5 2.4a2 2 0 0 1-2.2 1.6A16.8 16.8 0 0 1 4.9 5.7 2 2 0 0 1 6.6 3.5Z",
  bookmark: "M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-3.5L6 21V4.5Z",
  search: "m21 21-4.3-4.3M10.8 18a7.2 7.2 0 1 1 0-14.4 7.2 7.2 0 0 1 0 14.4Z",
  settings: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm7.2 3.5a7.7 7.7 0 0 0-.1-1l2-1.5-2-3.4-2.4 1a7.7 7.7 0 0 0-1.7-1L14.7 3h-4l-.3 3.1a7.7 7.7 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.5a7.7 7.7 0 0 0 0 2l-2 1.5 2 3.4 2.4-1a7.7 7.7 0 0 0 1.7 1l.3 3.1h4l.3-3.1a7.7 7.7 0 0 0 1.7-1l2.4 1 2-3.4-2-1.5a7.7 7.7 0 0 0 .1-1Z",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M6 10h12v10H6V10Z",
  accessibility: "M12 5.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6ZM5 7h14M12 7v13M8 20l4-7 4 7",
  briefcase: "M4 7.5h16A2 2 0 0 1 22 9.5v9A2 2 0 0 1 20 20.5H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM8 7.5V5.8A1.8 1.8 0 0 1 9.8 4h4.4A1.8 1.8 0 0 1 16 5.8v1.7",
  handshake: "M4 12h3l2-2 3 2 3-2 2 2h3M7 12l-3 3 3 3 3-3M17 12l3 3-3 3-3-3M9 10l3-3 3 3",
  graduation: "m3 9 9-5 9 5-9 5-9-5Zm4 3v5c3 2 8 2 10 0v-5M21 10v5",
  cart: "M3 4h2l2.4 11.2A2 2 0 0 0 9.4 17H18a2 2 0 0 0 2-1.5L21.5 8H6M10 21a1 1 0 1 0 0-.01M18 21a1 1 0 1 0 0-.01",
  video: "M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Zm12 4 6-3v10l-6-3",
  sparkle: "m12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z",
  megaphone: "M4 10v4h3l8 4V6l-8 4H4Zm11-4 4-2v12l-4-2M7 14l1 5h3l-1-5",
  building: "M4 21V4h10v17M14 9h6v12M8 7h2M8 11h2M8 15h2M17 12h1M17 16h1",
  chart: "M4 19V9M10 19V5M16 19v-8M22 19V3",
  dollar: "M12 2v20M16 6.5c-.8-1-2.1-1.5-4-1.5-2.4 0-4 1.2-4 3s1.6 3 4 3 4 1.2 4 3-1.6 3-4 3c-1.9 0-3.2-.5-4-1.5",
  users: "M16 20v-1.5a4.5 4.5 0 0 0-4.5-4.5h-3A4.5 4.5 0 0 0 4 18.5V20M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM17 12a3 3 0 1 0 0-6M17 15h1a4 4 0 0 1 4 4v1",
  alert: "M12 3 2.5 20h19L12 3ZM12 9v5M12 18v.1",
  clipboard: "M9 4h6l1 2h3v15H5V6h3l1-2Zm0 0v2h6V4M8 11h8M8 15h6",
  check: "M5 12.5 9.5 17 19 7",
  admin: "M9 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 21v-2a6 6 0 0 1 12 0v2M16 11h5M18.5 8.5v5",
  logout: "M10 5H5v14h5M14 8l4 4-4 4M18 12H9",
  sos: "M12 3 2.5 20h19L12 3ZM12 9v4M12 17v.1",
  fileText: "M6 3h9l3 3v15H6V3Zm9 0v4h3M9 11h6M9 15h6",
  arrowRight: "M5 12h13M13 7l5 5-5 5",
  wallet: "M3 7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5v11A2.5 2.5 0 0 1 18.5 21h-13A2.5 2.5 0 0 1 3 18.5v-11ZM3 9h18M15 14h3",
  shield: "M12 3 20 6v5c0 5-3.3 8.2-8 10-4.7-1.8-8-5-8-10V6l8-3Z",
  tag: "M4 5h7l9 9-6 6-9-9V5Zm4 3h.1",
  star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z",
  upload: "M12 16V4m0 0-4 4m4-4 4 4M5 16v4h14v-4",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c2.2 2.4 3.2 5.4 3.2 9s-1 6.6-3.2 9c-2.2-2.4-3.2-6.6-3.2-9S9.8 5.4 12 3Z",
  menu: "M4 7h16M4 12h16M4 17h16",
  plus: "M12 5v14M5 12h14",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0",
  close: "M6 6l12 12M18 6 6 18",
  comment: "M20 11.5a8 8 0 0 1-8 8 8.8 8.8 0 0 1-3.2-.6L4 20l1.1-4.2A8 8 0 1 1 20 11.5Z",
  shuffle: "m4 7 5 5-5 5M15 7h5M17 5l3 2-3 2M15 17h5M17 15l3 2-3 2",
  share: "M7 12v7h10v-7M12 16V4m0 0-4 4m4-4 4 4",
  heart: "M20.8 8.8c0 5.5-8.8 10.2-8.8 10.2S3.2 14.3 3.2 8.8A4.8 4.8 0 0 1 12 6a4.8 4.8 0 0 1 8.8 2.8Z",
  mapPin: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0ZM12 10a2.5 2.5 0 1 0 0 .01Z",
  calendar: "M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1Z"
};

const ICON_COLORS = {
  home: "#38bdf8",
  gallery: "#c084fc",
  bell: "#fbbf24",
  message: "#a78bfa",
  link: "#60a5fa",
  phone: "#34d399",
  bookmark: "#f472b6",
  search: "#22d3ee",
  settings: "#94a3b8",
  lock: "#f59e0b",
  accessibility: "#2dd4bf",
  briefcase: "#fbbf24",
  handshake: "#4ade80",
  graduation: "#c084fc",
  cart: "#fb923c",
  video: "#f87171",
  sparkle: "#fde047",
  megaphone: "#fb7185",
  building: "#60a5fa",
  chart: "#2dd4bf",
  dollar: "#4ade80",
  users: "#a3e635",
  alert: "#fb923c",
  clipboard: "#38bdf8",
  check: "#4ade80",
  admin: "#c084fc",
  logout: "#f87171",
  sos: "#ef4444",
  fileText: "#38bdf8",
  arrowRight: "#60a5fa",
  wallet: "#34d399",
  shield: "#f59e0b",
  tag: "#c084fc",
  star: "#fde047",
  upload: "#fb7185",
  globe: "#2dd4bf",
  menu: "#38bdf8",
  plus: "#4ade80",
  user: "#fbbf24",
  close: "#fb7185",
  comment: "#a78bfa",
  shuffle: "#38bdf8",
  share: "#fb7185",
  heart: "#fb7185",
  mapPin: "#38bdf8",
  calendar: "#c084fc"
};

export default function Icon({ name, size = 18, label, color }) {
  const d = PATHS[name] || PATHS.alert;
  const iconColor = color || ICON_COLORS[name] || "#cbd5e1";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={iconColor}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "img" : undefined}
      focusable="false"
      style={{ flex: "0 0 auto", verticalAlign: "middle" }}
    >
      <path d={d} />
    </svg>
  );
}
