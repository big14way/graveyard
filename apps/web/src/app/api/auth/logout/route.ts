import { SESSION_COOKIE, cookie } from "@/lib/server/session";

export const runtime = "nodejs";

export function POST(request: Request): Response {
  const secure = new URL(request.url).protocol === "https:";
  return new Response(null, { status: 204, headers: { "Set-Cookie": cookie(SESSION_COOKIE, "", { secure, maxAge: 0 }) } });
}
