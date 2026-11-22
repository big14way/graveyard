import { describe, expect, it } from "vitest";
import { type BranchComparison, type GitHubClient, RateLimitError, rethrowRateLimit } from "../../src/branches/github.js";
import { MAX_BRANCHES, findGraves } from "../../src/branches/graves.js";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString();

type Fake = Record<string, BranchComparison | Error>;
function fakeClient(branches: Fake, calls: string[] = []): GitHubClient {
  return {
    listBranches: () => Promise.resolve(Object.keys(branches).map((name) => ({ name }))),
    compare: (_owner, _repo, base, head) => {
      calls.push(`${base}...${head}`);
      const entry = branches[head];
      if (entry === undefined || entry instanceof Error) return Promise.reject(entry ?? new Error("missing"));
      return Promise.resolve(entry);
    },
  };
}
const branch = (aheadBy: number, days: number, behindBy = 4, headAuthor = "Ann"): BranchComparison => ({
  aheadBy,
  behindBy,
  headCommitDate: daysAgo(days),
  headAuthor,
});
const run = (client: GitHubClient) => findGraves({ client, owner: "o", repo: "r", defaultBranch: "main", now: NOW });

describe("findGraves (Requirement 5)", () => {
  it("reports unmerged branches whose last commit is at least 90 days old", async () => {
    const calls: string[] = [];
    const result = await run(
      fakeClient(
        {
          main: branch(0, 1),
          "feature/old": branch(3, 200, 57, "Bob"),
          "feature/fresh": branch(2, 10),
          "merged-long-ago": branch(0, 400),
          "exactly-90": branch(1, 90),
          "just-89": branch(1, 89),
        },
        calls,
      ),
    );
    expect(result.findings).toEqual([
      { kind: "grave", branch: "exactly-90", lastCommit: daysAgo(90), lastAuthor: "Ann", behindBy: 4 },
      { kind: "grave", branch: "feature/old", lastCommit: daysAgo(200), lastAuthor: "Bob", behindBy: 57 },
    ]);
    expect(result.warnings).toEqual([]);
    expect(result.branchesChecked).toBe(5);
    expect(calls.sort()).toEqual([
      "main...exactly-90",
      "main...feature/fresh",
      "main...feature/old",
      "main...just-89",
      "main...merged-long-ago",
    ]);
  });

  it("skips graves with a warning when the rate limit is hit, without throwing (5.4)", async () => {
    const duringCompare = await run(fakeClient({ a: branch(1, 300), b: new RateLimitError(), c: branch(1, 300) }));
    expect(duringCompare).toEqual({ findings: [], warnings: ["graves skipped: GitHub rate limit reached"], branchesChecked: 0 });

    const duringList = await run({
      listBranches: () => Promise.reject(new RateLimitError()),
      compare: () => Promise.reject(new Error("unused")),
    });
    expect(duringList.warnings).toEqual(["graves skipped: GitHub rate limit reached"]);
  });

  it("skips a single branch that fails and names it", async () => {
    const result = await run(fakeClient({ good: branch(1, 300), broken: new Error("404 Not Found") }));
    expect(result.findings.map((f) => f.branch)).toEqual(["good"]);
    expect(result.warnings).toEqual(["branch broken could not be compared and was skipped"]);
    expect(result.branchesChecked).toBe(1);
  });

  it("reports a listing failure as a warning", async () => {
    const result = await run({
      listBranches: () => Promise.reject(new Error("Not Found\ndetails")),
      compare: () => Promise.reject(new Error("unused")),
    });
    expect(result).toEqual({ findings: [], warnings: ["graves skipped: could not list branches (Not Found)"], branchesChecked: 0 });
  });

  it("caps the number of branches compared", async () => {
    const many: Fake = {};
    for (let i = 0; i < MAX_BRANCHES + 5; i++) many[`b${String(i).padStart(4, "0")}`] = branch(1, 100);
    const result = await run(fakeClient(many));
    expect(result.findings).toHaveLength(MAX_BRANCHES);
    expect(result.warnings).toEqual([`only the first ${MAX_BRANCHES} of ${MAX_BRANCHES + 5} branches were checked for graves`]);
  });
});

describe("rethrowRateLimit", () => {
  const http = (status: number, message: string, remaining?: string) => ({
    status,
    message,
    response: { headers: { "x-ratelimit-remaining": remaining } },
  });
  it("recognises primary and secondary rate limits", () => {
    expect(() => rethrowRateLimit(http(403, "API rate limit exceeded", "0"))).toThrow(RateLimitError);
    expect(() => rethrowRateLimit(http(403, "You have exceeded a secondary rate limit", "41"))).toThrow(RateLimitError);
    expect(() => rethrowRateLimit(http(429, "Too many requests"))).toThrow(RateLimitError);
  });
  it("passes other errors through unchanged", () => {
    const notFound = http(404, "Not Found", "59");
    expect(() => rethrowRateLimit(notFound)).toThrow(expect.objectContaining({ status: 404 }));
    const forbidden = http(403, "Resource not accessible", "59");
    expect(() => rethrowRateLimit(forbidden)).not.toThrow(RateLimitError);
  });
});
