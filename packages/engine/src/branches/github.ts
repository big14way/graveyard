import { Octokit } from "@octokit/rest";

export interface BranchComparison {
  /** Commits on the branch that are not on the base. */
  aheadBy: number;
  /** Commits on the base that are not on the branch. */
  behindBy: number;
  /** Committer date of the branch's latest commit, ISO 8601. */
  headCommitDate: string;
  headAuthor: string;
}

/** The part of the GitHub API the engine needs. Injected so tests never touch the network. */
export interface GitHubClient {
  listBranches(owner: string, repo: string): Promise<Array<{ name: string }>>;
  compare(owner: string, repo: string, base: string, head: string): Promise<BranchComparison>;
}

export class RateLimitError extends Error {
  constructor(message = "GitHub API rate limit reached") {
    super(message);
    this.name = "RateLimitError";
  }
}

interface HttpError {
  status?: number;
  message?: string;
  response?: { headers?: Record<string, string | number | undefined> };
}

/** Convert an Octokit error into a RateLimitError when GitHub is throttling us; otherwise rethrow it. */
export function rethrowRateLimit(error: unknown): never {
  const e = error as HttpError;
  const remaining = e.response?.headers?.["x-ratelimit-remaining"];
  const throttled =
    (e.status === 403 || e.status === 429) &&
    (String(remaining) === "0" || /rate limit|abuse detection/i.test(e.message ?? "") || e.status === 429);
  if (throttled) throw new RateLimitError();
  throw error;
}

/** A GitHubClient backed by the REST API. The token, if any, is only ever passed to Octokit. */
export function createOctokitClient(token?: string): GitHubClient {
  const octokit = new Octokit({ ...(token ? { auth: token } : {}), userAgent: "graveyard" });
  return {
    async listBranches(owner, repo) {
      try {
        const branches = await octokit.paginate(octokit.rest.repos.listBranches, { owner, repo, per_page: 100 });
        return branches.map((b) => ({ name: b.name }));
      } catch (error) {
        rethrowRateLimit(error);
      }
    },
    async compare(owner, repo, base, head) {
      try {
        // Compared "backwards" (head...base) so the response's base_commit is the branch tip,
        // which gives its date and author in the same request.
        const { data } = await octokit.rest.repos.compareCommitsWithBasehead({
          owner,
          repo,
          basehead: `${head}...${base}`,
          per_page: 1,
        });
        const tip = data.base_commit;
        return {
          aheadBy: data.behind_by,
          behindBy: data.ahead_by,
          headCommitDate: tip.commit.committer?.date ?? tip.commit.author?.date ?? "",
          headAuthor: tip.commit.author?.name ?? tip.author?.login ?? "unknown",
        };
      } catch (error) {
        rethrowRateLimit(error);
      }
    },
  };
}
