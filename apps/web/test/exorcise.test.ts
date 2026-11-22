import type { AnalysisResult, BuildPatch, Finding, Patch } from "@graveyard/engine";
import { describe, expect, it } from "vitest";
import { findingId } from "@/lib/findings";
import {
  type CheckResult,
  type ExorciseGitHub,
  NO_CHECKS_AFTER_MS,
  type PullRequestInfo,
  branchName,
  exorcise,
  exorcismStatus,
  pullRequestBody,
  pullRequestTitle,
} from "@/lib/server/exorcise";
import { authConfig, cookie, readCookie, safeReturnPath, seal, sessionFrom, unseal } from "@/lib/server/session";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const ghost: Extract<Finding, { kind: "ghost" }> = {
  kind: "ghost",
  subtype: "export",
  path: "src/lib/a.ts",
  line: 12,
  symbol: "unusedThing",
  lastModified: "2025-01-10T00:00:00.000Z",
  reason: "Exported but never imported by any module, and not referenced inside its own file.",
  confidence: "certain",
  deadLines: 4,
};
const uncertain = { ...ghost, symbol: "maybe", confidence: "uncertain" as const };
const fileGhost = { ...ghost, subtype: "file" as const, path: "src/old/Legacy File.ts", symbol: undefined, line: 1 };
const result: AnalysisResult = {
  repo: "acme/demo",
  sha: SHA,
  analyzedAt: "2026-06-01T00:00:00.000Z",
  findings: [ghost, uncertain, fileGhost, { kind: "cursed", path: "src/x.ts", changeCount: 9, bugFixCount: 3, recentFixes: [] }],
  summary: { ghosts: 3, haunted: 0, cursed: 1, graves: 0, deadLines: 12 },
  stats: { sourceFiles: 3, commits: 1, branches: 0 },
  warnings: [],
};
const patch: Patch = {
  files: [
    { path: "src/index.ts", before: 'export { unusedThing } from "./lib/a";\n', after: "" },
    { path: "src/lib/a.ts", before: "export const unusedThing = 1;\n", after: "" },
  ],
  diff: "diff --git a/src/lib/a.ts b/src/lib/a.ts\n",
  summary: "Remove unused export `unusedThing` from src/lib/a.ts",
};
const pull = (over: Partial<PullRequestInfo> = {}): PullRequestInfo => ({
  number: 7,
  url: "https://github.com/acme/demo/pull/7",
  nodeId: "PR_node",
  draft: true,
  state: "open",
  headSha: "headsha",
  createdAt: "2026-06-01T00:00:00.000Z",
  ...over,
});

function fakeGitHub(over: Partial<ExorciseGitHub> = {}, canPush = false) {
  const calls: string[] = [];
  const github: ExorciseGitHub = {
    viewer: () => Promise.resolve({ login: "ann" }),
    repository: () => Promise.resolve({ defaultBranch: "main", canPush }),
    ensureFork: (repo) => {
      calls.push(`fork ${repo.owner}/${repo.name}`);
      return Promise.resolve({ owner: "ann", name: repo.name });
    },
    commitPatch: (target, input) => {
      calls.push(
        `commit ${target.owner}/${target.name} ${input.branch} on ${input.baseSha.slice(0, 7)}: ${input.message} [${input.files.map((f) => f.path).join(", ")}]`,
      );
      return Promise.resolve();
    },
    findOpenPullRequest: () => Promise.resolve(undefined),
    openDraftPullRequest: (upstream, input) => {
      calls.push(`draft ${upstream.owner}/${upstream.name} ${input.head} -> ${input.base}: ${input.title}`);
      return Promise.resolve(pull());
    },
    pullRequest: () => Promise.resolve(pull()),
    checks: () => Promise.resolve([]),
    markReadyForReview: (id) => {
      calls.push(`ready ${id}`);
      return Promise.resolve();
    },
    ...over,
  };
  return { github, calls };
}
function deps(github: ExorciseGitHub, buildPatch: BuildPatch = () => Promise.resolve({ ok: true, value: patch })) {
  const disposed: string[] = [];
  return {
    disposed,
    deps: {
      github,
      buildPatch,
      checkout: (repo: string, sha: string) =>
        Promise.resolve({ dir: `/tmp/${repo}@${sha}`, dispose: () => Promise.resolve(void disposed.push(repo)) }),
    },
  };
}

describe("exorcise (Requirements 8.1 to 8.3)", () => {
  it("forks, commits the patch on a new branch and opens a draft pull request", async () => {
    const { github, calls } = fakeGitHub();
    const { deps: d, disposed } = deps(github);
    const outcome = await exorcise(d, result, findingId(ghost));
    expect(outcome).toEqual({
      ok: true,
      pullRequest: { number: 7, url: "https://github.com/acme/demo/pull/7" },
      branch: "graveyard/exorcise-unusedThing-0123456",
      existing: false,
    });
    expect(calls).toEqual([
      "fork acme/demo",
      "commit ann/demo graveyard/exorcise-unusedThing-0123456 on 0123456: Remove unused export `unusedThing` from src/lib/a.ts [src/index.ts, src/lib/a.ts]",
      "draft acme/demo ann:graveyard/exorcise-unusedThing-0123456 -> main: Remove unused export `unusedThing` from src/lib/a.ts",
    ]);
    expect(disposed).toEqual(["acme/demo"]);
  });

  it("pushes straight to the repository when the user can, without forking", async () => {
    const { github, calls } = fakeGitHub({}, true);
    await exorcise(deps(github).deps, result, findingId(ghost));
    expect(calls[0]).toMatch(/^commit acme\/demo /);
    expect(calls[1]).toMatch(/^draft acme\/demo acme:graveyard\/exorcise-unusedThing-0123456 -> main/);
  });

  it("refuses uncertain ghosts and anything that is not a ghost, before touching GitHub", async () => {
    const { github, calls } = fakeGitHub();
    const d = deps(github).deps;
    expect(await exorcise(d, result, findingId(uncertain))).toMatchObject({ ok: false, error: { kind: "uncertain" } });
    expect(await exorcise(d, result, "cursed:src/x.ts")).toMatchObject({ ok: false, error: { kind: "not-a-ghost" } });
    expect(await exorcise(d, result, "ghost:nope::1")).toMatchObject({ ok: false, error: { kind: "not-a-ghost" } });
    expect(calls).toEqual([]);
  });

  it("returns the existing pull request instead of opening a second one", async () => {
    const { github, calls } = fakeGitHub({
      findOpenPullRequest: () => Promise.resolve(pull({ number: 3, url: "https://github.com/acme/demo/pull/3" })),
    });
    const outcome = await exorcise(deps(github).deps, result, findingId(ghost));
    expect(outcome).toMatchObject({ ok: true, existing: true, pullRequest: { number: 3 } });
    expect(calls).toEqual([]);
  });

  it("passes patch errors through and cleans up the checkout", async () => {
    const { github, calls } = fakeGitHub();
    const { deps: d, disposed } = deps(github, () =>
      Promise.resolve({ ok: false, error: { kind: "stale", message: "The symbol moved." } }),
    );
    expect(await exorcise(d, result, findingId(ghost))).toEqual({ ok: false, error: { kind: "stale", message: "The symbol moved." } });
    expect(calls).toEqual([]);
    expect(disposed).toEqual(["acme/demo"]);
  });

  it("reports GitHub failures as an error value", async () => {
    const { github } = fakeGitHub({ commitPatch: () => Promise.reject(new Error("Resource not accessible\nmore")) });
    expect(await exorcise(deps(github).deps, result, findingId(ghost))).toEqual({
      ok: false,
      error: { kind: "github", message: "GitHub refused the request: Resource not accessible" },
    });
  });

  it("names branches and pull requests safely", () => {
    expect(branchName(fileGhost, SHA)).toBe("graveyard/exorcise-Legacy-File-ts-0123456");
    expect(branchName({ ...ghost, symbol: "$$$" }, SHA)).toBe("graveyard/exorcise-ghost-0123456");
    expect(pullRequestTitle(fileGhost)).toBe("Remove unused file src/old/Legacy File.ts");
    expect(pullRequestTitle({ ...ghost, symbol: "default" })).toBe("Remove unused default export from src/lib/a.ts");
  });

  it("writes a pull request body that carries the evidence", () => {
    const body = pullRequestBody(result, ghost, patch);
    expect(body).toContain(
      `This removes the export \`unusedThing\` in [\`src/lib/a.ts\`](https://github.com/acme/demo/blob/${SHA}/src/lib/a.ts#L12), which nothing in the repository uses.`,
    );
    expect(body).toContain("- Exported but never imported by any module, and not referenced inside its own file.");
    expect(body).toContain("- Last modified on 2025-01-10.");
    expect(body).toContain("- 4 lines removed.");
    expect(body).toContain("### Also changed\n- `src/index.ts`: imports or re-exports that only existed for the removed code");
    expect(body).toContain("opened as a **draft**");
    expect(body).not.toMatch(/\n\n\n/);
  });
});

describe("exorcismStatus (Requirements 8.4, 8.5)", () => {
  const upstream = { owner: "acme", name: "demo" };
  const at = (ms: number): Date => new Date(Date.parse("2026-06-01T00:00:00.000Z") + ms);
  const withChecks = (checks: CheckResult[], over: Partial<ExorciseGitHub> = {}) =>
    fakeGitHub({ checks: () => Promise.resolve(checks), ...over });

  it("marks the pull request ready once every check has passed", async () => {
    const { github, calls } = withChecks([
      { name: "test", state: "success" },
      { name: "lint", state: "success" },
    ]);
    expect(await exorcismStatus(github, upstream, 7, at(60_000))).toEqual({
      state: "ready",
      url: "https://github.com/acme/demo/pull/7",
      total: 2,
    });
    expect(calls).toEqual(["ready PR_node"]);
  });

  it("does not mark an already-ready pull request again", async () => {
    const { github, calls } = withChecks([{ name: "test", state: "success" }], {
      pullRequest: () => Promise.resolve(pull({ draft: false })),
    });
    expect((await exorcismStatus(github, upstream, 7, at(0))).state).toBe("ready");
    expect(calls).toEqual([]);
  });

  it("leaves the draft alone and names the failing checks", async () => {
    const { github, calls } = withChecks([
      { name: "test", state: "failure" },
      { name: "lint", state: "success" },
      { name: "build", state: "pending" },
      { name: "test", state: "failure" },
    ]);
    expect(await exorcismStatus(github, upstream, 7, at(0))).toEqual({
      state: "failed",
      url: "https://github.com/acme/demo/pull/7",
      failing: ["test"],
    });
    expect(calls).toEqual([]);
  });

  it("waits while checks run, and for a while when none have appeared", async () => {
    const running = withChecks([
      { name: "test", state: "success" },
      { name: "build", state: "pending" },
    ]);
    expect(await exorcismStatus(running.github, upstream, 7, at(0))).toEqual({
      state: "pending",
      url: "https://github.com/acme/demo/pull/7",
      passed: 1,
      total: 2,
    });
    const none = withChecks([]);
    expect((await exorcismStatus(none.github, upstream, 7, at(NO_CHECKS_AFTER_MS - 1))).state).toBe("pending");
    expect(await exorcismStatus(none.github, upstream, 7, at(NO_CHECKS_AFTER_MS + 1))).toEqual({
      state: "no-checks",
      url: "https://github.com/acme/demo/pull/7",
    });
    expect(none.calls).toEqual([]);
  });

  it("reports a closed pull request", async () => {
    const { github } = withChecks([], { pullRequest: () => Promise.resolve(pull({ state: "closed" })) });
    expect((await exorcismStatus(github, upstream, 7, at(0))).state).toBe("closed");
  });
});

describe("session (Requirement 8.6)", () => {
  const secret = "s".repeat(40);
  it("round-trips a sealed value and rejects tampering or the wrong secret", () => {
    const sealed = seal({ token: "gho_secret", login: "ann" }, secret);
    expect(sealed).not.toContain("gho_secret");
    expect(unseal(sealed, secret)).toEqual({ token: "gho_secret", login: "ann" });
    expect(unseal(sealed, "x".repeat(40))).toBeUndefined();
    expect(unseal(`${sealed.slice(0, -2)}AA`, secret)).toBeUndefined();
    expect(unseal("garbage", secret)).toBeUndefined();
    expect(unseal(undefined, secret)).toBeUndefined();
    expect(seal({ a: 1 }, secret)).not.toBe(seal({ a: 1 }, secret));
  });

  it("keeps the token in a session-only, HttpOnly cookie", () => {
    const value = cookie("gy_session", "abc", { secure: true });
    expect(value).toBe("gy_session=abc; Path=/; HttpOnly; SameSite=Lax; Secure");
    expect(value).not.toMatch(/Max-Age|Expires/i);
    expect(cookie("gy_session", "", { secure: false, maxAge: 0 })).toBe("gy_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  });

  it("reads the session from a request only when sign-in is configured", () => {
    const config = { clientId: "id", clientSecret: "cs", sessionSecret: secret };
    const sealed = seal({ token: "t", login: "ann" }, secret);
    const request = new Request("https://example.test/", { headers: { cookie: `other=1; gy_session=${sealed}` } });
    expect(sessionFrom(request, config)).toEqual({ token: "t", login: "ann" });
    expect(sessionFrom(new Request("https://example.test/"), config)).toBeUndefined();
    expect(readCookie("a=1; b=two%20words", "b")).toBe("two words");
    expect(authConfig({ GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "cs", SESSION_SECRET: "short" })).toBeUndefined();
    expect(authConfig({ GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "cs", SESSION_SECRET: secret })).toEqual(config);
    expect(authConfig({})).toBeUndefined();
  });

  it("only allows same-site return paths", () => {
    expect(safeReturnPath("/r/acme/demo")).toBe("/r/acme/demo");
    for (const bad of [null, "", "https://evil.test", "//evil.test", "/\\evil.test", "r/acme", "/a\nb"])
      expect(safeReturnPath(bad)).toBe("/");
  });
});

describe("worker proxy settings", () => {
  it("reads the worker URL and enforces the shared secret only on the worker", async () => {
    const { workerAuthorised, workerUrl } = await import("@/lib/server/worker");
    expect(workerUrl({})).toBeUndefined();
    expect(workerUrl({ GRAVEYARD_WORKER_URL: " https://worker.test/ " })).toBe("https://worker.test");
    const plain = new Request("https://w.test/api/analyze");
    const signed = new Request("https://w.test/api/analyze", { headers: { "x-graveyard-secret": "s3cret" } });
    expect(workerAuthorised(plain, {})).toBe(true);
    expect(workerAuthorised(plain, { GRAVEYARD_WORKER_SECRET: "s3cret" })).toBe(false);
    expect(workerAuthorised(signed, { GRAVEYARD_WORKER_SECRET: "s3cret" })).toBe(true);
    expect(workerAuthorised(plain, { GRAVEYARD_WORKER_SECRET: "s3cret", GRAVEYARD_WORKER_URL: "https://worker.test" })).toBe(true);
  });
});
