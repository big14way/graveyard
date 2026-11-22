import { SESSION_COOKIE, STATE_COOKIE, authConfig, cookie, readCookie, safeReturnPath, seal, unseal } from "@/lib/server/session";

export const runtime = "nodejs";

function fail(origin: string, message: string): Response {
  return Response.redirect(`${origin}/?auth_error=${encodeURIComponent(message)}`, 302);
}

/** Finish the GitHub OAuth flow: exchange the code and keep the token in an encrypted session cookie only. */
export async function GET(request: Request): Promise<Response> {
  const config = authConfig();
  const url = new URL(request.url);
  if (!config) return fail(url.origin, "GitHub sign-in is not configured.");
  const pending = unseal<{ state: string; returnTo: string }>(
    readCookie(request.headers.get("cookie"), STATE_COOKIE),
    config.sessionSecret,
  );
  const code = url.searchParams.get("code");
  if (!pending || !code || url.searchParams.get("state") !== pending.state)
    return fail(url.origin, "Sign-in was cancelled or expired. Please try again.");

  try {
    const exchange = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: `${url.origin}/api/auth/callback`,
      }),
    });
    const { access_token: token } = (await exchange.json()) as { access_token?: string };
    if (!token) return fail(url.origin, "GitHub did not grant access.");
    const me = await fetch("https://api.github.com/user", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "graveyard" },
    });
    const { login } = (await me.json()) as { login?: string };
    if (!me.ok || !login) return fail(url.origin, "Could not read your GitHub profile.");

    const secure = url.protocol === "https:";
    const headers = new Headers({ Location: `${url.origin}${safeReturnPath(pending.returnTo)}` });
    headers.append("Set-Cookie", cookie(SESSION_COOKIE, seal({ token, login }, config.sessionSecret), { secure }));
    headers.append("Set-Cookie", cookie(STATE_COOKIE, "", { secure, maxAge: 0 }));
    return new Response(null, { status: 302, headers });
  } catch {
    return fail(url.origin, "Could not reach GitHub. Please try again.");
  }
}
