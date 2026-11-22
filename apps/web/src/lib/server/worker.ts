/**
 * Split deployment: the site (for example on Vercel, where there is no git binary) hands
 * analyses to a worker container that runs the same app with git installed.
 *
 *   site:    GRAVEYARD_WORKER_URL=https://worker.example  GRAVEYARD_WORKER_SECRET=...
 *   worker:  GRAVEYARD_WORKER_SECRET=...   (same value; requests without it are refused)
 */
const SECRET_HEADER = "x-graveyard-secret";

export function workerUrl(env: Record<string, string | undefined> = process.env): string | undefined {
  const url = env["GRAVEYARD_WORKER_URL"]?.trim().replace(/\/+$/, "");
  return url ? url : undefined;
}

/** On a worker: is this request allowed? Open when no secret is configured (single-server setups). */
export function workerAuthorised(request: Request, env: Record<string, string | undefined> = process.env): boolean {
  const secret = env["GRAVEYARD_WORKER_SECRET"];
  if (!secret) return true;
  // A site that proxies to a worker is itself public; only the worker checks the secret.
  if (workerUrl(env) !== undefined) return true;
  return request.headers.get(SECRET_HEADER) === secret;
}

/** On the site: pass a request through to the worker and relay its answer. */
export async function forwardToWorker(
  base: string,
  pathAndQuery: string,
  init: { method: "GET" | "POST"; body?: string } = { method: "GET" },
): Promise<Response> {
  const secret = process.env["GRAVEYARD_WORKER_SECRET"];
  try {
    const upstream = await fetch(`${base}${pathAndQuery}`, {
      method: init.method,
      headers: { "Content-Type": "application/json", ...(secret ? { [SECRET_HEADER]: secret } : {}) },
      ...(init.body !== undefined ? { body: init.body } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      {
        status: "error",
        error: { kind: "internal", message: "The analysis worker is waking up or unreachable. Please try again in a minute." },
      },
      { status: 503 },
    );
  }
}
