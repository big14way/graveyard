import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze.js";
import type { GitHubClient } from "../src/branches/github.js";
import type { Stage } from "../src/findings/types.js";
import { arbModuleGraph, toFiles } from "./arbitraries.js";
import { buildFixtureRepo } from "./fixtures/build.js";
import { tempRepo } from "./helpers.js";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const ann = { name: "Ann", email: "ann@example.com" };
const bob = { name: "Bob", email: "bob@example.com" };
const lines = (n: number, tag: string): string => Array.from({ length: n }, (_, i) => `// ${tag} ${i}`).join("\n");

const github: GitHubClient = {
  listBranches: () => Promise.resolve([{ name: "main" }, { name: "old-idea" }, { name: "active" }]),
  compare: (_o, _r, _base, head) =>
    Promise.resolve(
      head === "old-idea"
        ? { aheadBy: 2, behindBy: 31, headCommitDate: daysAgo(120), headAuthor: "Ann" }
        : { aheadBy: 1, behindBy: 0, headCommitDate: daysAgo(2), headAuthor: "Bob" },
    ),
};

async function fixture() {
  const hot = (n: number): string => `export const value = ${n};\n`;
  return buildFixtureRepo({
    files: {
      "package.json": JSON.stringify({ name: "demo", scripts: { start: "node src/main.js" } }),
      "src/main.js": 'import { value } from "./hot.js";\nimport { used } from "./legacy.js";\nconsole.log(value, used);\n',
      "src/legacy.js": `export const used = 1;\nexport function abandoned() {\n  return 2;\n}\n${lines(30, "legacy")}\n`,
      "src/hot.js": hot(0),
      "src/orphan.js": "export const nobody = 1;\n",
    },
    commits: [
      { message: "feat: initial import", author: ann, date: daysAgo(400), changes: {} },
      { message: "fix: off by one", author: bob, date: daysAgo(40), changes: { "src/hot.js": hot(1) } },
      { message: "fix: again", author: bob, date: daysAgo(30), changes: { "src/hot.js": hot(2) } },
      { message: "hotfix: third time", author: bob, date: daysAgo(20), changes: { "src/hot.js": hot(3) } },
      { message: "feat: tune", author: bob, date: daysAgo(10), changes: { "src/hot.js": hot(4) } },
    ],
  });
}

describe("analyze", () => {
  it("returns every kind of finding, in a stable order, with a summary", async () => {
    const repo = await fixture();
    const stages: Stage[] = [];
    try {
      const result = await analyze({
        dir: repo.dir,
        repo: "acme/demo",
        sha: "abc123",
        defaultBranch: "main",
        github,
        now: NOW,
        onStage: (s) => stages.push(s),
      });
      expect(stages).toEqual(["graph", "history", "branches", "scoring"]);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value).toEqual({
        repo: "acme/demo",
        sha: "abc123",
        analyzedAt: "2026-06-01T00:00:00.000Z",
        findings: [
          {
            kind: "ghost",
            subtype: "export",
            path: "src/legacy.js",
            line: 2,
            symbol: "abandoned",
            lastModified: daysAgo(400),
            reason: "Exported but never imported by any module, and not referenced inside its own file.",
            confidence: "certain",
            deadLines: 3,
          },
          {
            kind: "ghost",
            subtype: "file",
            path: "src/orphan.js",
            line: 1,
            lastModified: daysAgo(400),
            reason: "No module imports this file and it matches no entry-point rule.",
            confidence: "certain",
            deadLines: 1,
          },
          { kind: "haunted", path: "src/legacy.js", owner: "Ann", ownerShare: 1, ownerLastCommit: daysAgo(400), totalLines: 34 },
          {
            kind: "cursed",
            path: "src/hot.js",
            changeCount: 4,
            bugFixCount: 3,
            recentFixes: ["hotfix: third time", "fix: again", "fix: off by one"],
          },
          { kind: "grave", branch: "old-idea", lastCommit: daysAgo(120), lastAuthor: "Ann", behindBy: 31 },
        ],
        summary: { ghosts: 2, haunted: 1, cursed: 1, graves: 1, deadLines: 4 },
        stats: { sourceFiles: 4, commits: 5, branches: 2 },
        warnings: [],
      });
    } finally {
      await repo.cleanup();
    }
  });

  it("skips graves with a warning when there is no GitHub client", async () => {
    const repo = await fixture();
    try {
      const result = await analyze({ dir: repo.dir, repo: "acme/demo", sha: "abc", now: NOW });
      expect(result.ok && result.value.warnings).toEqual(["graves skipped: no GitHub client"]);
      expect(result.ok && result.value.summary.graves).toBe(0);
    } finally {
      await repo.cleanup();
    }
  });

  it("still reports ghosts for a directory without git history", async () => {
    const repo = await tempRepo({
      "package.json": JSON.stringify({ name: "plain", scripts: { start: "node src/main.js" } }),
      "src/main.js": "export {};\n",
      "src/orphan.js": "export const a = 1;\n",
    });
    try {
      const result = await analyze({ dir: repo.dir, repo: "acme/plain", sha: "none", now: NOW });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.findings.map((f) => f.kind)).toEqual(["ghost"]);
      expect(result.value.warnings[0]).toMatch(/^haunted houses and cursed files skipped: /);
    } finally {
      await repo.cleanup();
    }
  });

  it("rejects malformed repository names and unsupported repositories", async () => {
    const invalid = await analyze({ dir: "/tmp", repo: "not a repo", sha: "x" });
    expect(invalid).toEqual({
      ok: false,
      error: { kind: "invalid-repo", message: '"not a repo" is not a repository. Expected the form owner/name.' },
    });

    const repo = await tempRepo({ "main.py": "print(1)\n" });
    try {
      const result = await analyze({ dir: repo.dir, repo: "acme/python", sha: "x" });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe("no-js-ts");
    } finally {
      await repo.cleanup();
    }
  });

  it("returns an internal error instead of throwing", async () => {
    const repo = await tempRepo({ "src/a.ts": "export {};\n" });
    try {
      const exploding: GitHubClient = {
        listBranches: () => {
          throw new Error("boom");
        },
        compare: () => Promise.reject(new Error("unused")),
      };
      const result = await analyze({ dir: repo.dir, repo: "acme/x", sha: "x", defaultBranch: "main", github: exploding, now: NOW });
      expect(result.ok && result.value.warnings).toContain("graves skipped: could not list branches (boom)");
      const broken = await analyze({
        dir: repo.dir,
        repo: "acme/x",
        sha: "x",
        now: NOW,
        onStage: (stage) => {
          if (stage === "scoring") throw new Error("kaboom\nstack");
        },
      });
      expect(broken).toEqual({ ok: false, error: { kind: "internal", message: "Analysis failed: kaboom" } });
    } finally {
      await repo.cleanup();
    }
  });

  // Feature: graveyard-core, Property 8: Analysis is deterministic.
  // Validates: Requirements 1.5
  it("Property 8: two runs over the same checkout and time give identical results", async () => {
    await fc.assert(
      fc.asyncProperty(arbModuleGraph(), async (graph) => {
        const repo = await buildFixtureRepo({
          files: { "package.json": JSON.stringify({ name: "generated", main: `./${graph.entries[0] ?? "src/m0.ts"}` }), ...toFiles(graph) },
          commits: [{ message: "fix: generated history", author: ann, date: daysAgo(300), changes: {} }],
        });
        try {
          const run = () => analyze({ dir: repo.dir, repo: "acme/generated", sha: "abc", defaultBranch: "main", github, now: NOW });
          const first = await run();
          const second = await run();
          expect(first.ok).toBe(true);
          expect(second).toEqual(first);
          expect(JSON.stringify(second)).toBe(JSON.stringify(first));
        } finally {
          await repo.cleanup();
        }
      }),
      { numRuns: 25 },
    );
  }, 180_000);
});
