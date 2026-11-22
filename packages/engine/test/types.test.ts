import { expect, test } from "vitest";
import type { Finding, AnalysisResult, Stage, Confidence } from "../src/findings";

test("Finding union type has correct kinds", () => {
  const ghostFinding: Finding = {
    kind: "ghost",
    subtype: "export",
    path: "src/index.ts",
    line: 1,
    symbol: "unusedExport",
    lastModified: "2024-01-01T00:00:00Z",
    reason: "Never imported",
    confidence: "certain",
    deadLines: 5,
  };

  const hauntedFinding: Finding = {
    kind: "haunted",
    path: "src/old.ts",
    owner: "dev@example.com",
    ownerShare: 0.95,
    ownerLastCommit: "2023-01-01T00:00:00Z",
    totalLines: 200,
  };

  const cursedFinding: Finding = {
    kind: "cursed",
    path: "src/hot.ts",
    changeCount: 50,
    bugFixCount: 5,
    recentFixes: ["fix: bug #123", "fix: bug #456"],
  };

  const graveFinding: Finding = {
    kind: "grave",
    branch: "feature/old",
    lastCommit: "abc123",
    lastAuthor: "dev@example.com",
    behindBy: 10,
  };

  expect(ghostFinding.kind).toBe("ghost");
  expect(hauntedFinding.kind).toBe("haunted");
  expect(cursedFinding.kind).toBe("cursed");
  expect(graveFinding.kind).toBe("grave");
});

test("AnalysisResult has correct structure", () => {
  const result: AnalysisResult = {
    repo: "owner/repo",
    sha: "abc123def456",
    analyzedAt: "2024-01-01T00:00:00Z",
    findings: [],
    summary: {
      ghosts: 0,
      haunted: 0,
      cursed: 0,
      graves: 0,
      deadLines: 0,
    },
    warnings: [],
  };

  expect(result.repo).toBe("owner/repo");
  expect(result.sha).toBe("abc123def456");
  expect(result.analyzedAt).toBe("2024-01-01T00:00:00Z");
  expect(result.findings).toEqual([]);
});

test("Stage type has correct values", () => {
  const stages: Stage[] = ["cloning", "graph", "history", "branches", "scoring"];
  expect(stages).toHaveLength(5);
});

test("Confidence type has correct values", () => {
  const confidences: Confidence[] = ["certain", "uncertain"];
  expect(confidences).toHaveLength(2);
});
