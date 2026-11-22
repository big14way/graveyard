import { getJob } from "@/lib/server/jobs";
import { forwardToWorker, workerAuthorised, workerUrl } from "@/lib/server/worker";

export const runtime = "nodejs";

/** GET -> the stage a job is at, and its result once finished (Requirement 1.6). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await context.params;
  if (!workerAuthorised(request))
    return Response.json({ status: "error", error: { kind: "internal", message: "Forbidden." } }, { status: 403 });
  const worker = workerUrl();
  if (worker)
    return /^[0-9a-f]{20}$/.test(id)
      ? forwardToWorker(worker, `/api/jobs/${id}`)
      : Response.json({ status: "error", error: { kind: "not-found", message: "Unknown job." } }, { status: 404 });
  const job = await getJob(id);
  if (!job) return Response.json({ status: "error", error: { kind: "not-found", message: "Unknown job." } }, { status: 404 });
  if (job.status === "error") return Response.json({ status: "error", error: job.error });
  if (job.status === "done" && job.result) return Response.json({ status: "done", result: job.result });
  return Response.json({ status: "running", jobId: job.id, stage: job.stage }, { headers: { "Cache-Control": "no-store" } });
}
