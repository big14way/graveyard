import { authConfig, sessionFrom } from "@/lib/server/session";

export const runtime = "nodejs";

/** Who is signed in, without ever exposing the token to the page. */
export function GET(request: Request): Response {
  const config = authConfig();
  const session = sessionFrom(request, config);
  return Response.json({ configured: config !== undefined, login: session?.login ?? null }, { headers: { "Cache-Control": "no-store" } });
}
