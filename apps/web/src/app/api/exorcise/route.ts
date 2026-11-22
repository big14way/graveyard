import { type AnalysisResult, REPO_PATTERN, buildPatch } from "@graveyard/engine";
import { EXAMPLES } from "@/data/examples";
import { checkoutAt } from "@/lib/server/checkout";
import { exorcise } from "@/lib/server/exorcise";
import { createExorciseGitHub } from "@/lib/server/exorcise-github";
import { sessionFrom } from "@/lib/server/session";
import { getStore, hashKey } from "@/lib/server/store";
import { forwardToWorker, workerUrl } from "@/lib/server/worker";

export const runtime = "nodejs";
export const maxDuration = 300;

const HTTP_STATUS = { uncertain: 409, stale: 409, unsupported: 422, "not-a-ghost": 404, github: 502 } as const;

/** POST { repo, sha, id }: exorcise one certain ghost as the signed-in user (Requirement 8). */
export async function POST(request: Request): Promise<Response> {
  const session = sessionFrom(request);
  if (!session)
    return Response.json({ error: { kind: "signed-out", message: "Sign in with GitHub to exorcise a ghost." } }, { status: 401 });
  // The session cookie is SameSite=Lax, and state-changing requests must come from this site.
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return Response.json({ error: { kind: "forbidden", message: "Cross-site request refused." } }, { status: 403 });
  }

  let body: { repo?: unknown; sha?: unknown; id?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }
  const { repo, sha, id } = body;
  if (
    typeof repo !== "string" ||
    !REPO_PATTERN.test(repo) ||
    typeof sha !== "string" ||
    !/^[0-9a-f]{40}$/.test(sha) ||
    typeof id !== "string"
  ) {
    return Response.json({ error: { kind: "invalid", message: "Expected { repo, sha, id }." } }, { status: 400 });
  }
  const example = EXAMPLES[repo.toLowerCase()];
  const result = example?.sha === sha ? example : await cachedResult(repo, sha);
  if (!result)
    return Response.json(
      { error: { kind: "not-found", message: "That analysis is no longer cached. Reload the page and try again." } },
      { status: 404 },
    );

  const outcome = await exorcise({ github: createExorciseGitHub(session.token), buildPatch, checkout: checkoutAt }, result, id);
  if (!outcome.ok) return Response.json({ error: outcome.error }, { status: HTTP_STATUS[outcome.error.kind] });
  return Response.json({ pullRequest: outcome.pullRequest, branch: outcome.branch, existing: outcome.existing });
}

/**
 * The analysis this ghost came from. On a split deployment the result lives on the worker, so the
 * site re-reads it from there through the job that produced it.
 */
async function cachedResult(repo: string, sha: string): Promise<AnalysisResult | undefined> {
  const key = `result:${repo.toLowerCase()}@${sha}`;
  const local = await getStore().get<AnalysisResult>(key);
  if (local) return local;
  const worker = workerUrl();
  if (!worker) return undefined;
  const response = await forwardToWorker(worker, `/api/jobs/${hashKey(key).slice(0, 20)}`);
  if (!response.ok) return undefined;
  const body = (await response.json()) as { status?: string; result?: AnalysisResult };
  return body.status === "done" && body.result?.sha === sha ? body.result : undefined;
}
