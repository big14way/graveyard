import { describe, expect, it } from "vitest";
import { findCursed, isBugFix, topTenPercentThreshold } from "../../src/history/cursed.js";
import { findHaunted } from "../../src/history/haunted.js";
import type { Commit } from "../../src/history/log.js";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString();
let counter = 0;
const commit = (
  who: string,
  days: number,
  files: Record<string, number>,
  subject = "feat: work",
  email = `${who}@example.com`,
): Commit => ({
  sha: `sha${counter++}`,
  email,
  name: who,
  date: daysAgo(days),
  subject,
  files: Object.entries(files).map(([path, added]) => ({ path, added, deleted: 0 })),
});

describe("findHaunted (Requirement 3)", () => {
  const files = new Set(["a.ts", "b.ts", "c.ts", "small.ts"]);

  it("reports a file whose dominant author has been gone for 180 days", () => {
    const findings = findHaunted(
      [
        commit("ann", 400, { "a.ts": 90 }),
        commit("bob", 10, { "a.ts": 10 }),
        commit("Ann B.", 200, { "other.md": 1 }, "docs", "ANN@example.com"),
      ],
      { now: NOW, currentFiles: files },
    );
    expect(findings).toEqual([
      { kind: "haunted", path: "a.ts", owner: "Ann B.", ownerShare: 0.9, ownerLastCommit: daysAgo(200), totalLines: 100 },
    ]);
  });

  it("applies the 80% boundary exactly", () => {
    const at = findHaunted([commit("ann", 300, { "a.ts": 80 }), commit("bob", 5, { "a.ts": 20 })], { now: NOW, currentFiles: files });
    const below = findHaunted([commit("ann", 300, { "a.ts": 79 }), commit("bob", 5, { "a.ts": 21 })], { now: NOW, currentFiles: files });
    expect(at.map((f) => [f.path, f.ownerShare])).toEqual([["a.ts", 0.8]]);
    expect(below).toEqual([]);
  });

  it("applies the 180-day boundary exactly, using the author's last commit anywhere", () => {
    const opts = { now: NOW, currentFiles: files };
    expect(findHaunted([commit("ann", 180, { "a.ts": 50 })], opts)).toHaveLength(1);
    expect(findHaunted([commit("ann", 179, { "a.ts": 50 })], opts)).toEqual([]);
    expect(findHaunted([commit("ann", 500, { "a.ts": 50 }), commit("ann", 30, { "docs.md": 1 })], opts)).toEqual([]);
  });

  it("ignores small files, files that no longer exist, and merges noreply identities", () => {
    const findings = findHaunted(
      [
        commit("ann", 300, { "small.ts": 19, "gone.ts": 100 }),
        commit("octo", 300, { "b.ts": 50 }, "feat", "123+octo@users.noreply.github.com"),
        commit("Octo Cat", 250, { "b.ts": 50 }, "feat", "octo@users.noreply.github.com"),
      ],
      { now: NOW, currentFiles: files },
    );
    expect(findings).toEqual([
      { kind: "haunted", path: "b.ts", owner: "Octo Cat", ownerShare: 1, ownerLastCommit: daysAgo(250), totalLines: 100 },
    ]);
  });

  it("skips files whose origin lies beyond a shallow-clone boundary", () => {
    const edge = commit("ann", 300, { "a.ts": 500, "b.ts": 500 });
    const later = commit("ann", 250, { "c.ts": 40 });
    const findings = findHaunted([later, edge], { now: NOW, currentFiles: files, boundary: new Set([edge.sha]) });
    expect(findings.map((f) => f.path)).toEqual(["c.ts"]);
  });
});

describe("findCursed (Requirement 4)", () => {
  it("classifies bug-fix subjects with the glossary pattern", () => {
    expect(["fix: x", "Fixes #12", "fixed typo", "BUG in parser", "hotfix!", 'Revert "feat"', "regression test"].every(isBugFix)).toBe(
      true,
    );
    expect(["prefix: rename", "feat: fixture loader", "debugging", "bugfix"].some(isBugFix)).toBe(false);
  });

  it("computes the top 10% threshold with ties", () => {
    expect(topTenPercentThreshold([])).toBe(Number.POSITIVE_INFINITY);
    expect(topTenPercentThreshold([3])).toBe(3);
    expect(topTenPercentThreshold([9, 8, 7, 6, 5, 4, 3, 2, 1, 1])).toBe(9);
    expect(topTenPercentThreshold([5, 5, 5, 1, 1, 1, 1, 1, 1, 1, 1])).toBe(5);
  });

  it("needs both a top-10% change count and three bug fixes", () => {
    const quiet = Array.from({ length: 9 }, (_, i) => commit("ann", 20, { [`q${i}.ts`]: 1 }));
    const hot = [
      commit("ann", 5, { "hot.ts": 1 }, "fix: one"),
      commit("ann", 6, { "hot.ts": 1 }, "fix: two"),
      commit("ann", 7, { "hot.ts": 1 }, "bug three"),
      commit("ann", 8, { "hot.ts": 1 }, "feat: four"),
    ];
    const currentFiles = new Set(["hot.ts", ...quiet.map((c) => c.files[0]?.path ?? "")]);
    expect(findCursed([...hot, ...quiet], { now: NOW, currentFiles })).toEqual([
      { kind: "cursed", path: "hot.ts", changeCount: 4, bugFixCount: 3, recentFixes: ["fix: one", "fix: two", "bug three"] },
    ]);
    // Two fixes are not enough.
    expect(findCursed([...hot.slice(1), ...quiet], { now: NOW, currentFiles })).toEqual([]);
    // Three fixes but outside the top 10%.
    const busier = Array.from({ length: 5 }, (_, i) => commit("ann", 9 + i, { "busy.ts": 1 }));
    expect(findCursed([...hot, ...busier, ...quiet.slice(1)], { now: NOW, currentFiles: new Set([...currentFiles, "busy.ts"]) })).toEqual(
      [],
    );
  });

  it("includes every file tied at the threshold and counts a commit once per file", () => {
    const fixes = (path: string): Commit[] => [1, 2, 3].map((d) => commit("ann", d, { [path]: 1 }, `fix ${path} ${d}`));
    const dup: Commit = {
      ...commit("ann", 4, { "a.ts": 1 }, "fix dup"),
      files: [
        { path: "x.ts", added: 1, deleted: 0 },
        { path: "x.ts", added: 2, deleted: 0 },
      ],
    };
    const findings = findCursed([...fixes("a.ts"), ...fixes("b.ts"), dup], { now: NOW, currentFiles: new Set(["a.ts", "b.ts", "x.ts"]) });
    expect(findings.map((f) => [f.path, f.changeCount])).toEqual([
      ["a.ts", 3],
      ["b.ts", 3],
    ]);
  });

  it("only counts the last 12 months and returns the three most recent fixes, newest first", () => {
    const commits = [
      commit("ann", 400, { "a.ts": 1 }, "fix: ancient"),
      commit("ann", 365, { "a.ts": 1 }, "fix: exactly a year"),
      commit("ann", 364, { "a.ts": 1 }, "fix: d"),
      commit("ann", 100, { "a.ts": 1 }, "fix: c"),
      commit("ann", 3, { "a.ts": 1 }, "fix: a"),
      commit("ann", 50, { "a.ts": 1 }, "fix: b"),
    ];
    expect(findCursed(commits, { now: NOW, currentFiles: new Set(["a.ts"]) })).toEqual([
      { kind: "cursed", path: "a.ts", changeCount: 4, bugFixCount: 4, recentFixes: ["fix: a", "fix: b", "fix: c"] },
    ]);
  });
});
