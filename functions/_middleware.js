/*
 * Pidgin stays available as an interface language, but post translation to
 * Pidgin is disabled until Inclura has a reliable Pidgin provider.
 */
export async function onRequest(context) {
  const { request, next } = context;
  const url = new URL(request.url);

  if (url.pathname === "/translate" && request.method === "POST") {
    try {
      const body = await request.clone().json();
      const target = String(body?.target || "")
        .trim()
        .toLowerCase()
        .replace(/_/g, "-");

      if (target === "pcm") {
        return new Response(
          JSON.stringify({
            error: "Translation to Naija Pidgin is not available yet.",
            code: "TARGET_LANGUAGE_UNAVAILABLE",
            targetLanguage: "pcm",
          }),
          {
            status: 400,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
              "Access-Control-Allow-Origin": "*",
              "Access-Control-Allow-Methods": "POST, OPTIONS",
              "Access-Control-Allow-Headers": "Content-Type",
            },
          }
        );
      }
    } catch {
      // Invalid JSON is handled by the normal translation gateway.
    }
  }

  return next();
}
