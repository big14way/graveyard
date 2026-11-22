import type { Finding } from "../findings/types.js";
import { type GitHubClient, RateLimitError } from "./github.js";

export type GraveFinding = Extract<Finding, { kind: "grave" }>;

export const GRAVE_AGE_DAYS = 90;
/** Upper bound on branches compared in one analysis, to stay inside API rate limits. */
export const MAX_BRANCHES = 200;
const DAY_MS = 86_400_000;
const CONCURRENCY = 6;

export interface FindGravesOptions {
  client: GitHubClient;
  owner: string;
  repo: string;
  defaultBranch: string;
  now: Date;
}

export interface GraveAnalysis {
  findings: GraveFinding[];
  warnings: string[];
  /** Branches that were compared with the default branch. */
  branchesChecked: number;
}

/**
 * Requirement 5: a grave is a branch that is not merged into the default branch and whose latest
 * commit is at least 90 days old. A rate limit skips graves altogether with a warning (5.4).
 */
export async function findGraves(opts: FindGravesOptions): Promise<GraveAnalysis> {
  const { client, owner, repo, defaultBranch, now } = opts;
  const warnings: string[] = [];
  const skipped: GraveAnalysis = { findings: [], warnings: ["graves skipped: GitHub rate limit reached"], branchesChecked: 0 };

  let names: string[];
  try {
    names = (await client.listBranches(owner, repo))
      .map((b) => b.name)
      .filter((name) => name !== defaultBranch)
      .sort();
  } catch (error) {
    if (error instanceof RateLimitError) return skipped;
    return { findings: [], warnings: [`graves skipped: could not list branches (${describe(error)})`], branchesChecked: 0 };
  }
  if (names.length > MAX_BRANCHES) {
    warnings.push(`only the first ${MAX_BRANCHES} of ${names.length} branches were checked for graves`);
    names = names.slice(0, MAX_BRANCHES);
  }

  const findings: GraveFinding[] = [];
  const failures: string[] = [];
  let rateLimited = false;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (!rateLimited) {
      const branch = names[next++];
      if (branch === undefined) return;
      try {
        const comparison = await client.compare(owner, repo, defaultBranch, branch);
        const age = (now.getTime() - new Date(comparison.headCommitDate).getTime()) / DAY_MS;
        if (comparison.aheadBy > 0 && age >= GRAVE_AGE_DAYS) {
          findings.push({
            kind: "grave",
            branch,
            lastCommit: new Date(comparison.headCommitDate).toISOString(),
            lastAuthor: comparison.headAuthor,
            behindBy: comparison.behindBy,
          });
        }
      } catch (error) {
        if (error instanceof RateLimitError) rateLimited = true;
        else failures.push(branch);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, names.length) }, worker));
  if (rateLimited) return skipped;

  for (const branch of failures.sort()) warnings.push(`branch ${branch} could not be compared and was skipped`);
  findings.sort((a, b) => (a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : 0));
  return { findings, warnings, branchesChecked: names.length - failures.length };
}

function describe(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0] ?? message;
}
