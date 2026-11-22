import { REPO_PATTERN } from "@graveyard/engine";
import { exorcismStatus } from "@/lib/server/exorcise";
import { createExorciseGitHub } from "@/lib/server/exorcise-github";
import { sessionFrom } from "@/lib/server/session";

export const runtime = "nodejs";

/** GET ?repo=owner/name&pr=N: where the exorcism pull request stands (Requirements 8.4, 8.5). */
export async function GET(request: Request): Promise<Response> {
  const session = sessionFrom(request);
  if (!session) return Response.json({ error: { kind: "signed-out", message: "Sign in with GitHub first." } }, { status: 401 });
  const url = new URL(request.url);
  const repo = url.searchParams.get("repo") ?? "";
  const number = Number(url.searchParams.get("pr"));
  if (!REPO_PATTERN.test(repo) || !Number.isInteger(number) || number <= 0) {
    return Response.json({ error: { kind: "invalid", message: "Expected ?repo=owner/name&pr=number." } }, { status: 400 });
  }
  const [owner = "", name = ""] = repo.split("/");
  try {
    const status = await exorcismStatus(createExorciseGitHub(session.token), { owner, name }, number, new Date());
    return Response.json(status, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? (error.message.split("\n")[0] ?? "GitHub error") : "GitHub error";
    return Response.json({ error: { kind: "github", message } }, { status: 502 });
  }
}
