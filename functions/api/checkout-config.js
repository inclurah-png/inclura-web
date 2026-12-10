export async function onRequestGet({ request, env }) {
  // Cloudflare Pages preview deployments must never inherit the production
  // Flutterwave key or silently fall back to the production payment backend.
  const hostname = new URL(request.url).hostname.toLowerCase();
  const isPreview = hostname.endsWith(".inclura-web.pages.dev")
    && hostname !== "inclura-web.pages.dev";

  const configuredPublicKey = String(
    env.VITE_FLUTTERWAVE_PUBLIC_KEY || env.FLUTTERWAVE_PUBLIC_KEY || ""
  ).trim();
  const publicKey = isPreview
    ? (configuredPublicKey.startsWith("FLWPUBK_TEST-") ? configuredPublicKey : "")
    : configuredPublicKey;

  let configuredApiBaseUrl = String(env.IFSE_API_BASE_URL || "").trim();
  while (configuredApiBaseUrl.endsWith("/")) configuredApiBaseUrl = configuredApiBaseUrl.slice(0, -1);

  // Production must always use the canonical live IFSE service. Never let a
  // leftover staging value in a shared Pages variable redirect live traffic.
  const apiBaseUrl = isPreview
    ? configuredApiBaseUrl
    : "https://inclura-ifse-backend.onrender.com";

  return new Response(JSON.stringify({
    publicKey,
    apiBaseUrl,
    environment: isPreview ? "preview" : "production",
  }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
