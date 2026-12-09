export async function onRequestGet({ env }) {
  const publicKey = String(env.VITE_FLUTTERWAVE_PUBLIC_KEY || "").trim();

  return new Response(JSON.stringify({ publicKey }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
