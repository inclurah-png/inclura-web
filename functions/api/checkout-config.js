export async function onRequestGet({ env }) {
  // Cloudflare Pages exposes dashboard variables as runtime bindings.
  // Keep the legacy VITE_ name and accept the unprefixed public-key alias.
  const publicKey = String(
    env.VITE_FLUTTERWAVE_PUBLIC_KEY || env.FLUTTERWAVE_PUBLIC_KEY || ""
  ).trim();

  return new Response(JSON.stringify({ publicKey }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
