// desktop app sign-in entry point (contract v1 §3.1): `{web}/desktop/authorize`
// forwards the unchanged query string to the API, which does all validation.
export const dynamic = "force-dynamic";

// Same fallback as lib/api.ts, so local dev works without the env var
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

export function GET(request: Request): Response {
  const apiUrl = API_BASE;
  const { search } = new URL(request.url);
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${apiUrl}/api/desktop/authorize${search}`,
      "Cache-Control": "no-store",
    },
  });
}
