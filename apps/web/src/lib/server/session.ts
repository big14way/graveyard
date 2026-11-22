import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const SESSION_COOKIE = "gy_session";
export const STATE_COOKIE = "gy_oauth_state";

export interface Session {
  /** GitHub OAuth token of the signed-in user. Lives only in the encrypted session cookie (Requirement 8.6). */
  token: string;
  login: string;
}

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
}

/** OAuth settings from the environment, or undefined when sign-in is not set up on this deployment. */
export function authConfig(env: Record<string, string | undefined> = process.env): AuthConfig | undefined {
  const clientId = env["GITHUB_CLIENT_ID"];
  const clientSecret = env["GITHUB_CLIENT_SECRET"];
  const sessionSecret = env["SESSION_SECRET"];
  if (!clientId || !clientSecret || !sessionSecret || sessionSecret.length < 32) return undefined;
  return { clientId, clientSecret, sessionSecret };
}

function keyFrom(secret: string): Buffer {
  return createHash("sha256").update(secret).digest();
}

/** Encrypt a value for a cookie with AES-256-GCM. The result is URL-safe. */
export function seal(value: unknown, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** Decrypt a sealed cookie. Returns undefined for anything that was not sealed with this secret. */
export function unseal<T>(sealed: string | undefined, secret: string): T | undefined {
  if (!sealed) return undefined;
  try {
    const raw = Buffer.from(sealed, "base64url");
    if (raw.length < 29) return undefined;
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return undefined;
}

/** A `Set-Cookie` value. Without `maxAge` the cookie ends with the browser session. */
export function cookie(name: string, value: string, options: { secure: boolean; maxAge?: number }): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (options.secure) parts.push("Secure");
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  return parts.join("; ");
}

export function sessionFrom(request: Request, config: AuthConfig | undefined = authConfig()): Session | undefined {
  if (!config) return undefined;
  const session = unseal<Session>(readCookie(request.headers.get("cookie"), SESSION_COOKIE), config.sessionSecret);
  return session && typeof session.token === "string" && typeof session.login === "string" ? session : undefined;
}

/** Only same-site paths may be used as a post-login destination. */
export function safeReturnPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\r\n]/.test(value)) return "/";
  return value;
}
