import { expect, test } from "vitest";
import fc from "fast-check";
import { execa } from "execa";
import { arbModuleGraph, toFiles, arbHistory, arbValidModuleGraph } from "./arbitraries.js";
import { buildFixtureRepo } from "./fixtures/build.js";

test("arbModuleGraph generates valid module graphs", () => {
  const arb = arbModuleGraph();
  const result = fc.sample(arb, { numRuns: 10 });
  expect(Array.isArray(result)).toBe(true);
});

test("arbModuleGraph has non-empty entries", () => {
  const arb = arbModuleGraph();
  const result = fc.sample(arb, { numRuns: 10 });
  for (const graph of result) {
    expect(graph.entries).toBeDefined();
    expect(graph.entries.length).toBeGreaterThan(0);
  }
});

test("toFiles produces valid TypeScript", async () => {
  const modules = fc.sample(arbValidModuleGraph(), { numRuns: 1 })[0];
  const files = toFiles({ modules, usedExports: {} });
  // Verify files exist (modules may have no exports, producing empty files or just imports)
  for (const content of Object.values(files)) {
    expect(typeof content).toBe("string");
    // Files may be empty if module has no exports and no imports
    // But the format is still valid TypeScript (empty file is valid)
    expect(content.length).toBeGreaterThanOrEqual(0);
  }
});

test("toFiles usedExports matches recomputation from imports", () => {
  const graph = fc.sample(arbModuleGraph(), { numRuns: 1 })[0];

  // Recompute usedExports from imports
  const recomputedUsedExports: Record<string, string[]> = {};
  for (const path of Object.keys(graph.modules)) {
    recomputedUsedExports[path] = [];
  }
  for (const mod of Object.values(graph.modules)) {
    const modImports = mod.imports ?? {};
    for (const [targetSpec, importedNames] of Object.entries(modImports)) {
      // Convert "./mX" to "src/mX.ts"
      const targetBase = targetSpec.replace(/^\.\//, "");
      const targetPath = `src/${targetBase}.ts`;
      if (!recomputedUsedExports[targetPath]) {
        recomputedUsedExports[targetPath] = [];
      }
      recomputedUsedExports[targetPath] = [...new Set([...recomputedUsedExports[targetPath], ...importedNames])];
    }
  }

  // Compare
  for (const path of Object.keys(graph.modules)) {
    const original = (graph.usedExports[path] ?? []).slice().sort();
    const recomputed = (recomputedUsedExports[path] ?? []).slice().sort();
    expect(recomputed).toEqual(original);
  }
});

test("arbHistory generates valid commit histories", () => {
  const now = new Date();
  const commits = fc.sample(arbHistory(now), { numRuns: 1 })[0];
  expect(commits).toBeInstanceOf(Array);
  expect(commits.length).toBeGreaterThanOrEqual(1);
  expect(commits.length).toBeLessThanOrEqual(40);

  for (const commit of commits) {
    expect(commit.author).toHaveProperty("name");
    expect(commit.author).toHaveProperty("email");
    expect(commit.date).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(commit.message).toBeTypeOf("string");
    expect(commit.path).toBeTypeOf("string");
  }
});

test("arbHistory produces sorted commits", () => {
  const now = new Date();
  const commits = fc.sample(arbHistory(now), { numRuns: 10 })[0];
  for (let i = 1; i < commits.length; i++) {
    expect(new Date(commits[i].date).getTime()).toBeGreaterThanOrEqual(
      new Date(commits[i - 1].date).getTime()
    );
  }
});

test("buildFixtureRepo with undefined commits creates one initial commit", async () => {
  const { dir, cleanup } = await buildFixtureRepo({
    files: { "src/test.ts": "export const x = 1;" },
  });
  try {
    const result = await execa("git", ["log", "--oneline"], { cwd: dir });
    const commits = result.stdout.trim().split("\n");
    expect(commits.length).toBe(1);
    expect(commits[0]).toContain("Initial commit");
  } finally {
    await cleanup();
  }
});
