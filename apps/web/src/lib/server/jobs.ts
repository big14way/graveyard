import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { type AnalysisResult, type AnalyzeError, type Stage, analyze, createOctokitClient } from "@graveyard/engine";
import { Octokit } from "@octokit/rest";
import { execa } from "execa";
import { EXAMPLES } from "../../data/examples";
import type { RepoRef } from "../repo";
import { getStore, hashKey } from "./store";

export interface JobState {
  id: string;
  repo: string;
  status: "running" | "done" | "error";
  stage: Stage;
  updatedAt: number;
  resultKey?: string;
  error?: AnalyzeError;
}

export type StartOutcome =
  | { status: "done"; result: AnalysisResult; example?: boolean }
  | { status: "running"; jobId: string; stage: Stage; work?: Promise<void> }
  | { status: "error"; error: AnalyzeError; httpStatus: number };

const CLONE_TIMEOUT_MS = 120_000;
/** Above this size (KB, as reported by GitHub) only the last 13 months of history are fetched. */
const FULL_HISTORY_LIMIT_KB = 250_000;
const STALE_JOB_MS = 10 * 60_000;
const MAX_CONCURRENT = 2;

const running = new Map<string, Promise<void>>();
const jobKey = (id: string): string => `job:${id}`;

function github(): Octokit {
  const token = process.env["GITHUB_TOKEN"];
  return new Octokit({ ...(token ? { auth: token } : {}), userAgent: "graveyard" });
}

function httpStatusOf(error: unknown): number | undefined {
  return typeof error === "object" && error !== null && "status" in error ? Number((error as { status: unknown }).status) : undefined;
}

async function saveJob(job: JobState): Promise<void> {
  job.updatedAt = Date.now();
  await getStore().set(jobKey(job.id), job);
}

export async function getJob(id: string): Promise<(JobState & { result?: AnalysisResult }) | undefined> {
  if (!/^[0-9a-f]{20}$/.test(id)) return undefined;
  const job = await getStore().get<JobState>(jobKey(id));
  if (!job) return undefined;
  if (job.status === "done" && job.resultKey !== undefined) {
    const result = await getStore().get<AnalysisResult>(job.resultKey);
    if (result) return { ...job, result };
  }
  if (job.status === "running" && Date.now() - job.updatedAt > STALE_JOB_MS && !running.has(id)) {
    return { ...job, status: "error", error: { kind: "internal", message: "The analysis stopped unexpectedly. Please try again." } };
  }
  return job;
}

/**
 * Requirement 1: look the repository up, return a cached result for the same commit if there is
 * one, otherwise start a job. The caller must keep `work` alive (for example with `after()`).
 */
export async function startAnalysis(ref: RepoRef): Promise<StartOutcome> {
  const example = EXAMPLES[`${ref.owner}/${ref.name}`.toLowerCase()];
  if (example) return { status: "done", result: example, example: true };

  let slug: string;
  let defaultBranch: string;
  let sha: string;
  let sizeKb: number;
  try {
    const octokit = github();
    const { data: repo } = await octokit.rest.repos.get({ owner: ref.owner, repo: ref.name });
    if (repo.private) throw Object.assign(new Error("private"), { status: 404 });
    slug = repo.full_name;
    defaultBranch = repo.default_branch;
    sizeKb = repo.size;
    const { data: branch } = await octokit.rest.repos.getBranch({ owner: ref.owner, repo: ref.name, branch: defaultBranch });
    sha = branch.commit.sha;
  } catch (error) {
    const status = httpStatusOf(error);
    if (status === 404 || status === 451) {
      return {
        status: "error",
        httpStatus: 404,
        error: { kind: "not-found", message: "Repository not found or private. Graveyard can only read public repositories." },
      };
    }
    if (status === 403 || status === 429) {
      return {
        status: "error",
        httpStatus: 503,
        error: { kind: "internal", message: "GitHub is rate-limiting Graveyard right now. Please try again in a few minutes." },
      };
    }
    return { status: "error", httpStatus: 502, error: { kind: "internal", message: "Could not reach GitHub. Please try again." } };
  }

  const resultKey = `result:${slug.toLowerCase()}@${sha}`;
  const cached = await getStore().get<AnalysisResult>(resultKey);
  if (cached) return { status: "done", result: cached };

  const id = hashKey(resultKey).slice(0, 20);
  const existing = await getStore().get<JobState>(jobKey(id));
  if (existing?.status === "running" && (running.has(id) || Date.now() - existing.updatedAt < STALE_JOB_MS)) {
    return { status: "running", jobId: id, stage: existing.stage };
  }
  if (running.size >= MAX_CONCURRENT) {
    return {
      status: "error",
      httpStatus: 503,
      error: { kind: "internal", message: "Graveyard is busy digging up other repositories. Please try again in a minute." },
    };
  }

  const job: JobState = { id, repo: slug, status: "running", stage: "cloning", updatedAt: Date.now(), resultKey };
  await saveJob(job);
  const work = runJob(job, { slug, defaultBranch, shallow: sizeKb > FULL_HISTORY_LIMIT_KB }).finally(() => running.delete(id));
  running.set(id, work);
  return { status: "running", jobId: id, stage: "cloning", work };
}

async function runJob(job: JobState, target: { slug: string; defaultBranch: string; shallow: boolean }): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "graveyard-clone-"));
  try {
    const args = ["clone", "--quiet", "--single-branch", "--no-tags", "--branch", target.defaultBranch];
    if (target.shallow) args.push("--shallow-since=13 months ago");
    args.push(`https://github.com/${target.slug}.git`, dir);
    try {
      await execa("git", args, { timeout: CLONE_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: "0" }, stdio: "ignore" });
    } catch (error) {
      const timedOut = typeof error === "object" && error !== null && "timedOut" in error && (error as { timedOut: boolean }).timedOut;
      job.status = "error";
      job.error = timedOut
        ? { kind: "clone-timeout", message: "Cloning took longer than 120 seconds. Please try again, or try a smaller repository." }
        : { kind: "internal", message: "Could not clone the repository from GitHub. Please try again." };
      await saveJob(job);
      return;
    }
    const { stdout } = await execa("git", ["-C", dir, "rev-parse", "HEAD"]);
    const token = process.env["GITHUB_TOKEN"];
    const result = await analyze({
      dir,
      repo: target.slug,
      sha: String(stdout).trim(),
      defaultBranch: target.defaultBranch,
      github: createOctokitClient(token),
      onStage: (stage) => {
        job.stage = stage;
        void saveJob(job).catch(() => undefined);
      },
    });
    if (!result.ok) {
      job.status = "error";
      job.error = result.error;
    } else {
      if (job.resultKey !== undefined) await getStore().set(job.resultKey, result.value);
      job.status = "done";
      job.stage = "scoring";
    }
    await saveJob(job);
  } catch {
    job.status = "error";
    job.error = { kind: "internal", message: "The analysis failed unexpectedly. Please try again." };
    await saveJob(job).catch(() => undefined);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
