import { readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type CursedFinding, type GhostFinding, analyze, collectSourceFiles, findGhosts } from "@graveyard/engine";
import { Octokit } from "@octokit/rest";
import { execa } from "execa";
import { type CommentClient, type UpsertOutcome, newGhosts, renderComment, touchedCursed, upsertComment } from "./comment.js";

export interface ActionEnv {
  /** Path of the checkout (GITHUB_WORKSPACE). */
  workspace: string;
  /** `owner/name` (GITHUB_REPOSITORY). */
  repository: string;
  /** Path of the webhook payload (GITHUB_EVENT_PATH). */
  eventPath: string;
  token: string | undefined;
  log: (message: string) => void;
}

export interface ActionResult {
  newGhosts: number;
  cursedTouched: number;
  comment: UpsertOutcome | "failed" | "not-a-pull-request";
}

interface PullRequestEvent {
  pull_request?: { number: number; base: { sha: string }; head: { sha: string } };
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execa("git", args, { cwd });
  return String(stdout).trim();
}

/** Ghosts at another commit, analysed in a temporary worktree so the checkout is left alone. */
async function ghostsAt(workspace: string, sha: string, log: ActionEnv["log"]): Promise<GhostFinding[] | undefined> {
  const dir = path.join(os.tmpdir(), `graveyard-base-${sha.slice(0, 12)}-${process.pid}`);
  try {
    try {
      await git(workspace, ["cat-file", "-e", `${sha}^{commit}`]);
    } catch {
      await git(workspace, ["fetch", "--quiet", "--depth", "1", "origin", sha]);
    }
    await git(workspace, ["worktree", "add", "--detach", "--force", dir, sha]);
    const files = await collectSourceFiles(dir);
    return files.ok ? findGhosts(dir, files.value).findings : [];
  } catch (error) {
    log(`Could not analyse the base commit ${sha.slice(0, 7)}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    return undefined;
  } finally {
    await git(workspace, ["worktree", "remove", "--force", dir]).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function changedFiles(workspace: string, base: string, head: string): Promise<string[]> {
  for (const range of [`${base}...${head}`, `${base}..${head}`]) {
    try {
      const out = await git(workspace, ["diff", "--name-only", "--no-renames", range]);
      return out === "" ? [] : out.split("\n");
    } catch {
      // Try the next form; the merge base may be missing in a shallow checkout.
    }
  }
  return [];
}

function commentClient(octokit: Octokit, owner: string, repo: string, issue: number): CommentClient {
  return {
    listComments: async () => {
      const comments = await octokit.paginate(octokit.rest.issues.listComments, { owner, repo, issue_number: issue, per_page: 100 });
      return comments.map((c) => ({ id: c.id, body: c.body ?? "" }));
    },
    createComment: async (body) => {
      await octokit.rest.issues.createComment({ owner, repo, issue_number: issue, body });
    },
    updateComment: async (id, body) => {
      await octokit.rest.issues.updateComment({ owner, repo, comment_id: id, body });
    },
  };
}

/** Requirement 9.2 to 9.5: analyse a pull request and keep one comment about it up to date. */
export async function runAction(env: ActionEnv, client?: CommentClient): Promise<ActionResult> {
  const event = JSON.parse(await readFile(env.eventPath, "utf8")) as PullRequestEvent;
  const pull = event.pull_request;
  if (!pull) {
    env.log("Not a pull request event; nothing to do.");
    return { newGhosts: 0, cursedTouched: 0, comment: "not-a-pull-request" };
  }
  const headSha = await git(env.workspace, ["rev-parse", "HEAD"]).catch(() => pull.head.sha);

  const head = await analyze({ dir: env.workspace, repo: env.repository, sha: headSha });
  if (!head.ok) throw new Error(head.error.message);
  const headGhosts = head.value.findings.filter((f): f is GhostFinding => f.kind === "ghost");
  const cursed = head.value.findings.filter((f): f is CursedFinding => f.kind === "cursed");

  const baseGhosts = await ghostsAt(env.workspace, pull.base.sha, env.log);
  const added = baseGhosts === undefined ? [] : newGhosts(baseGhosts, headGhosts);
  const touched = touchedCursed(cursed, await changedFiles(env.workspace, pull.base.sha, headSha));
  env.log(`${added.length} new ghost(s), ${touched.length} cursed file(s) touched.`);

  const body = renderComment({ repo: env.repository, headSha, ghosts: added, cursed: touched });
  const [owner = "", repo = ""] = env.repository.split("/");
  let comment: ActionResult["comment"];
  try {
    const api =
      client ??
      commentClient(new Octokit({ ...(env.token ? { auth: env.token } : {}), userAgent: "graveyard-action" }), owner, repo, pull.number);
    comment = await upsertComment(api, body, added.length > 0 || touched.length > 0);
  } catch (error) {
    // Pull requests from forks get a read-only token; report in the log instead of failing the job.
    env.log(`Could not write the pull request comment: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    env.log(body);
    comment = "failed";
  }
  return { newGhosts: added.length, cursedTouched: touched.length, comment };
}
