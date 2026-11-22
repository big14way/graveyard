import { after } from "next/server";
import { REPO_FORMAT_MESSAGE, parseRepoInput } from "@/lib/repo";
import { EXAMPLES } from "@/data/examples";
import { startAnalysis } from "@/lib/server/jobs";
import { forwardToWorker, workerAuthorised, workerUrl } from "@/lib/server/worker";

export const runtime = "nodejs";
export const maxDuration = 300;

/** POST { repo } -> a cached result, or the id of a job to poll (Requirements 1.1, 1.2, 1.5). */
export async function POST(request: Request): Promise<Response> {
  let repo: unknown;
  try {
    repo = ((await request.json()) as { repo?: unknown }).repo;
  } catch {
    repo = undefined;
  }
  const ref = typeof repo === "string" && repo.length <= 300 ? parseRepoInput(repo) : undefined;
  if (!ref) {
    return Response.json({ status: "error", error: { kind: "invalid-repo", message: REPO_FORMAT_MESSAGE } }, { status: 400 });
  }
  if (!workerAuthorised(request))
    return Response.json({ status: "error", error: { kind: "internal", message: "Forbidden." } }, { status: 403 });
  const slug = `${ref.owner}/${ref.name}`;
  const example = EXAMPLES[slug.toLowerCase()];
  if (example) return Response.json({ status: "done", result: example, example: true });
  const worker = workerUrl();
  if (worker) return forwardToWorker(worker, "/api/analyze", { method: "POST", body: JSON.stringify({ repo: slug }) });
  const outcome = await startAnalysis(ref);
  if (outcome.status === "error") return Response.json({ status: "error", error: outcome.error }, { status: outcome.httpStatus });
  if (outcome.status === "done") return Response.json({ status: "done", result: outcome.result, example: outcome.example ?? false });
  const { work } = outcome;
  if (work) after(() => work);
  return Response.json({ status: "running", jobId: outcome.jobId, stage: outcome.stage }, { status: 202 });
}
