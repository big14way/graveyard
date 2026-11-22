import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbModuleGraph, toFiles } from "../arbitraries.js";
import { analyseGhosts } from "../helpers.js";

type Graph = {
  modules: Record<string, { exports: string[]; imports: Record<string, string[]> }>;
  usedExports: Record<string, string[]>;
  entries: string[];
};

const RUNS = 200;
const id = (f: { path: string; symbol?: string }): string => (f.symbol === undefined ? f.path : `${f.path}#${f.symbol}`);

/** Render a generated graph as a real package whose `exports` are the generated entry points. */
function render(graph: Graph, extra: Record<string, string> = {}, extraEntries: string[] = []): Record<string, string> {
  const exportsField: Record<string, string> = {};
  for (const entry of [...graph.entries, ...extraEntries]) {
    exportsField[`./${entry.replace(/^src\//, "").replace(/\.ts$/, "")}`] = `./${entry}`;
  }
  return {
    "package.json": JSON.stringify({ name: "generated", type: "module", exports: exportsField }),
    ...toFiles(graph),
    ...extra,
  };
}

/** Files that some other module imports from. */
function importedFiles(graph: Graph): Set<string> {
  const imported = new Set<string>();
  for (const mod of Object.values(graph.modules)) {
    for (const [specifier, names] of Object.entries(mod.imports)) {
      if (names.length > 0) imported.add(`src/${specifier.replace(/^\.\//, "")}.ts`);
    }
  }
  return imported;
}

/** The ghosts the rules in the design require for a generated graph. */
function expectedGhosts(graph: Graph): string[] {
  const imported = importedFiles(graph);
  const entries = new Set(graph.entries);
  const expected: string[] = [];
  for (const [file, mod] of Object.entries(graph.modules)) {
    if (entries.has(file)) continue;
    if (!imported.has(file)) {
      expected.push(file);
      continue;
    }
    const used = new Set(graph.usedExports[file] ?? []);
    for (const name of mod.exports) if (!used.has(name)) expected.push(`${file}#${name}`);
  }
  return expected.sort();
}

describe("ghost detection properties", () => {
  // Feature: graveyard-core, Property 1: No used export is a ghost.
  // Validates: Requirements 2.2, 2.3
  it("Property 1: no used export is a ghost, and every unused one is reported", async () => {
    await fc.assert(
      fc.asyncProperty(arbModuleGraph(), async (graph) => {
        const { findings } = await analyseGhosts(render(graph));
        const reported = new Set(findings.map(id));
        for (const [file, names] of Object.entries(graph.usedExports)) {
          for (const name of names) expect(reported.has(`${file}#${name}`), `${file}#${name} is used`).toBe(false);
        }
        for (const file of importedFiles(graph)) expect(reported.has(file), `${file} is imported`).toBe(false);
        expect([...reported].sort()).toEqual(expectedGhosts(graph));
      }),
      { numRuns: RUNS },
    );
  }, 120_000);

  // Feature: graveyard-core, Property 2: Entry points are never ghosts.
  // Validates: Requirements 2.4
  it("Property 2: entry points and their exports are never ghosts", async () => {
    await fc.assert(
      fc.asyncProperty(arbModuleGraph(), async (graph) => {
        const { findings } = await analyseGhosts(render(graph));
        const entries = new Set(graph.entries);
        for (const finding of findings) expect(entries.has(finding.path), `${id(finding)} is in an entry point`).toBe(false);
      }),
      { numRuns: RUNS },
    );
  }, 120_000);

  // Feature: graveyard-core, Property 3: Dynamic loading only lowers confidence.
  // Validates: Requirements 2.5
  it("Property 3: a non-literal dynamic import never adds or creates a certain ghost", async () => {
    await fc.assert(
      fc.asyncProperty(arbModuleGraph(), fc.boolean(), async (graph, withPrefix) => {
        const before = await analyseGhosts(render(graph));
        const loader = withPrefix
          ? "export const load = (name: string) => import(`./${name}.ts`);\n"
          : "export const load = (name: string) => import(name);\n";
        const after = await analyseGhosts(render(graph, { "src/loader.ts": loader }, ["src/loader.ts"]));

        expect(after.findings.map(id)).toEqual(before.findings.map(id));
        const certainBefore = new Set(before.findings.filter((f) => f.confidence === "certain").map(id));
        for (const finding of after.findings) {
          if (finding.confidence === "certain") expect(certainBefore.has(id(finding)), id(finding)).toBe(true);
        }
        expect(after.findings.filter((f) => f.confidence === "certain")).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  }, 180_000);
});
