import type { AnalysisResult, BuildPatch, Finding, Patch, PatchFile } from "@graveyard/engine";
import { findingId } from "../findings";

export type Ghost = Extract<Finding, { kind: "ghost" }>;

export interface RepoCoordinates {
  owner: string;
  name: string;
}

export interface CheckResult {
  name: string;
  state: "pending" | "success" | "failure";
}

export interface PullRequestInfo {
  number: number;
  url: string;
  nodeId: string;
  draft: boolean;
  state: "open" | "closed";
  headSha: string;
  createdAt: string;
}

/** The GitHub operations exorcism needs, performed as the signed-in user. Injected so tests use a fake. */
export interface ExorciseGitHub {
  viewer(): Promise<{ login: string }>;
  repository(repo: RepoCoordinates): Promise<{ defaultBranch: string; canPush: boolean }>;
  /** Fork the repository to the viewer's account (or find the existing fork) and wait until it is usable. */
  ensureFork(repo: RepoCoordinates): Promise<RepoCoordinates>;
  /** Create `branch` at `baseSha` and add one commit with the patch on top of it. */
  commitPatch(
    target: RepoCoordinates,
    input: { branch: string; baseSha: string; message: string; files: readonly PatchFile[] },
  ): Promise<void>;
  findOpenPullRequest(upstream: RepoCoordinates, head: string): Promise<PullRequestInfo | undefined>;
  openDraftPullRequest(
    upstream: RepoCoordinates,
    input: { head: string; base: string; title: string; body: string },
  ): Promise<PullRequestInfo>;
  pullRequest(upstream: RepoCoordinates, number: number): Promise<PullRequestInfo>;
  checks(upstream: RepoCoordinates, sha: string): Promise<CheckResult[]>;
  markReadyForReview(nodeId: string): Promise<void>;
}

export type ExorciseError = { kind: "uncertain" | "stale" | "unsupported" | "not-a-ghost" | "github"; message: string };

export type ExorciseOutcome =
  { ok: true; pullRequest: { number: number; url: string }; branch: string; existing: boolean } | { ok: false; error: ExorciseError };

/** `graveyard/exorcise-<symbol>-<shortsha>`, restricted to characters that are safe in a ref name. */
export function branchName(ghost: Ghost, sha: string): string {
  const subject = ghost.subtype === "file" ? ghost.path.slice(ghost.path.lastIndexOf("/") + 1) : (ghost.symbol ?? "export");
  const slug =
    subject
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "ghost";
  return `graveyard/exorcise-${slug}-${sha.slice(0, 7)}`;
}

export function pullRequestTitle(ghost: Ghost): string {
  if (ghost.subtype === "file") return `Remove unused file ${ghost.path}`;
  return ghost.symbol === "default"
    ? `Remove unused default export from ${ghost.path}`
    : `Remove unused export \`${ghost.symbol ?? ""}\` from ${ghost.path}`;
}

/** Requirement 8.3: the pull request describes the evidence, so a reviewer does not have to trust the tool. */
export function pullRequestBody(result: Pick<AnalysisResult, "repo" | "sha">, ghost: Ghost, patch: Patch): string {
  const where = `https://github.com/${result.repo}/blob/${result.sha}/${ghost.path.split("/").map(encodeURIComponent).join("/")}${ghost.subtype === "export" ? `#L${ghost.line}` : ""}`;
  const what =
    ghost.subtype === "file"
      ? `the file [\`${ghost.path}\`](${where})`
      : `the export \`${ghost.symbol ?? ""}\` in [\`${ghost.path}\`](${where})`;
  const others = patch.files
    .filter((f) => f.path !== ghost.path)
    .map((f) => `- \`${f.path}\`: ${f.after === null ? "deleted" : "imports or re-exports that only existed for the removed code"}`);
  return [
    `This removes ${what}, which nothing in the repository uses.`,
    "",
    "### Evidence",
    `- ${ghost.reason}`,
    `- Checked at commit \`${result.sha.slice(0, 7)}\` by walking the import graph of every JS/TS file.`,
    ghost.lastModified === "" ? "" : `- Last modified on ${ghost.lastModified.slice(0, 10)}.`,
    `- ${ghost.deadLines} line${ghost.deadLines === 1 ? "" : "s"} removed.`,
    ...(others.length > 0 ? ["", "### Also changed", ...others] : []),
    "",
    "### How to review",
    "This is opened as a **draft**. It is marked ready for review only if this repository's own checks pass on it. If anything fails, the code was in use after all and this pull request should be closed.",
    "",
    "<sub>Opened with [Graveyard](https://github.com/big14way/graveyard).</sub>",
  ]
    .filter((line, index, all) => !(line === "" && all[index - 1] === ""))
    .join("\n");
}

export interface ExorciseDeps {
  github: ExorciseGitHub;
  buildPatch: BuildPatch;
  /** A checkout of the repository at `sha`; `dispose` removes it. */
  checkout: (repo: string, sha: string) => Promise<{ dir: string; dispose: () => Promise<void> }>;
}

/**
 * Requirements 8.1 to 8.3: build the patch for one certain ghost, push it to a branch (on the
 * user's fork unless they can push to the repository) and open a draft pull request.
 */
export async function exorcise(deps: ExorciseDeps, result: AnalysisResult, id: string): Promise<ExorciseOutcome> {
  const ghost = result.findings.find((f): f is Ghost => f.kind === "ghost" && findingId(f) === id);
  if (!ghost) return { ok: false, error: { kind: "not-a-ghost", message: "That finding is not a ghost in this analysis." } };
  if (ghost.confidence !== "certain") {
    return {
      ok: false,
      error: { kind: "uncertain", message: "Exorcism is off for uncertain ghosts: Graveyard cannot prove this code is unused." },
    };
  }
  const [owner = "", name = ""] = result.repo.split("/");
  const upstream = { owner, name };
  const branch = branchName(ghost, result.sha);
  try {
    const [{ login }, repository] = await Promise.all([deps.github.viewer(), deps.github.repository(upstream)]);
    const head = `${repository.canPush ? owner : login}:${branch}`;
    const already = await deps.github.findOpenPullRequest(upstream, head);
    if (already) return { ok: true, pullRequest: { number: already.number, url: already.url }, branch, existing: true };

    const work = await deps.checkout(result.repo, result.sha);
    let patch: Patch;
    try {
      const built = await deps.buildPatch(work.dir, ghost);
      if (!built.ok) return { ok: false, error: built.error };
      patch = built.value;
    } finally {
      await work.dispose();
    }

    const target = repository.canPush ? upstream : await deps.github.ensureFork(upstream);
    await deps.github.commitPatch(target, { branch, baseSha: result.sha, message: patch.summary, files: patch.files });
    const opened = await deps.github.openDraftPullRequest(upstream, {
      head,
      base: repository.defaultBranch,
      title: pullRequestTitle(ghost),
      body: pullRequestBody(result, ghost, patch),
    });
    return { ok: true, pullRequest: { number: opened.number, url: opened.url }, branch, existing: false };
  } catch (error) {
    const message = error instanceof Error ? (error.message.split("\n")[0] ?? error.message) : String(error);
    return { ok: false, error: { kind: "github", message: `GitHub refused the request: ${message}` } };
  }
}

export type ExorcismStatus =
  | { state: "pending"; url: string; passed: number; total: number }
  | { state: "ready"; url: string; total: number }
  | { state: "failed"; url: string; failing: string[] }
  | { state: "no-checks"; url: string }
  | { state: "closed"; url: string };

/** How long to wait for the first check to appear before concluding the repository has none. */
export const NO_CHECKS_AFTER_MS = 3 * 60_000;

/**
 * Requirements 8.4 and 8.5: once every check on the pull request has passed, mark it ready for
 * review; if any check fails, leave it as a draft and name the failing checks.
 */
export async function exorcismStatus(
  github: ExorciseGitHub,
  upstream: RepoCoordinates,
  number: number,
  now: Date,
): Promise<ExorcismStatus> {
  const pull = await github.pullRequest(upstream, number);
  if (pull.state !== "open") return { state: "closed", url: pull.url };
  const checks = await github.checks(upstream, pull.headSha);
  const failing = checks.filter((c) => c.state === "failure").map((c) => c.name);
  if (failing.length > 0) return { state: "failed", url: pull.url, failing: [...new Set(failing)].sort() };
  if (checks.length === 0) {
    const waited = now.getTime() - new Date(pull.createdAt).getTime();
    return waited > NO_CHECKS_AFTER_MS ? { state: "no-checks", url: pull.url } : { state: "pending", url: pull.url, passed: 0, total: 0 };
  }
  const passed = checks.filter((c) => c.state === "success").length;
  if (passed < checks.length) return { state: "pending", url: pull.url, passed, total: checks.length };
  if (pull.draft) await github.markReadyForReview(pull.nodeId);
  return { state: "ready", url: pull.url, total: checks.length };
}
