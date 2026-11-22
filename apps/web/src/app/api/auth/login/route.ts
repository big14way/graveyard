import { randomBytes } from "node:crypto";
import { STATE_COOKIE, authConfig, cookie, safeReturnPath, seal } from "@/lib/server/session";

export const runtime = "nodejs";

/** Start the GitHub OAuth flow (Requirement 8.6). `public_repo` is the smallest scope that can open a pull request. */
export function GET(request: Request): Response {
  const config = authConfig();
  const url = new URL(request.url);
  if (!config) return Response.json({ error: "GitHub sign-in is not configured on this deployment." }, { status: 503 });
  const state = randomBytes(16).toString("hex");
  const returnTo = safeReturnPath(url.searchParams.get("return"));
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", config.clientId);
  authorize.searchParams.set("scope", "public_repo");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("redirect_uri", `${url.origin}/api/auth/callback`);
  return new Response(null, {
    status: 302,
    headers: {
      Location: authorize.toString(),
      "Set-Cookie": cookie(STATE_COOKIE, seal({ state, returnTo }, config.sessionSecret), {
        secure: url.protocol === "https:",
        maxAge: 600,
      }),
    },
  });
}
