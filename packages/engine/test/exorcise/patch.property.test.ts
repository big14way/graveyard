import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildPatch } from "../../src/exorcise/patch.js";
import { collectSourceFiles } from "../../src/graph/collect.js";
import { type GhostFinding, findGhosts } from "../../src/graph/ghosts.js";
import { parseModule } from "../../src/graph/parse.js";
import { arbModuleGraph, toFiles } from "../arbitraries.js";
import { tempRepo } from "../helpers.js";

type Graph = {
  modules: Record<string, { exports: string[]; imports: Record<string, string[]> }>;
  usedExports: Record<string, string[]>;
  entries: string[];
};

const RUNS = 100;
const id = (f: { path: string; symbol?: string }): string => (f.symbol === undefined ? f.path : `${f.path}#${f.symbol}`);
const targetOf = (specifier: string): string => `src/${specifier.replace(/^\.\//, "")}.ts`;

/** Render a generated graph as a real package whose `exports` are the generated entry points. */
function render(graph: Graph): Record<string, string> {
  const exportsField: Record<string, string> = {};
  for (const entry of graph.entries) exportsField[`./${entry.replace(/^src\//, "").replace(/\.ts$/, "")}`] = `./${entry}`;
  return { "package.json": JSON.stringify({ name: "generated", type: "module", exports: exportsField }), ...toFiles(graph) };
}

/** The graph as it should be once the ghost is gone: one export less, or one module less. */
function without(graph: Graph, ghost: GhostFinding): Graph {
  const modules: Graph["modules"] = {};
  for (const [file, mod] of Object.entries(graph.modules)) {
    if (ghost.subtype === "file" && file === ghost.path) continue;
    const exports = file === ghost.path ? mod.exports.filter((name) => name !== ghost.symbol) : mod.exports;
    modules[file] = { exports, imports: mod.imports };
  }
  return { modules, usedExports: graph.usedExports, entries: graph.entries };
}

/** The ghosts the rules in the design require for a graph, from its imports alone. */
function expectedGhosts(graph: Graph): string[] {
  const used = new Map<string, Set<string>>();
  for (const mod of Object.values(graph.modules)) {
    for (const [specifier, names] of Object.entries(mod.imports)) {
      if (names.length === 0) continue;
      const bucket = used.get(targetOf(specifier)) ?? new Set<string>();
      for (const name of names) bucket.add(name);
      used.set(targetOf(specifier), bucket);
    }
  }
  const entries = new Set(graph.entries);
  const expected: string[] = [];
  for (const [file, mod] of Object.entries(graph.modules)) {
    if (entries.has(file)) continue;
    const names = used.get(file);
    if (!names) expected.push(file);
    else for (const name of mod.exports) if (!names.has(name)) expected.push(`${file}#${name}`);
  }
  return expected.sort();
}

async function ghostsIn(dir: string): Promise<GhostFinding[]> {
  const collected = await collectSourceFiles(dir);
  if (!collected.ok) throw new Error(collected.error.message);
  return findGhosts(dir, collected.value).findings;
}

describe("exorcism properties", () => {
  // Feature: graveyard-core, Property 4: Exorcism preserves the rest of the graph.
  // Validates: Requirements 8.2
  it("Property 4: removing a certain ghost leaves the original findings minus that ghost, and nothing unresolved", async () => {
    let exorcised = 0;
    await fc.assert(
      fc.asyncProperty(arbModuleGraph(), fc.nat(), async (graph, pick) => {
        const files = render(graph);
        const repo = await tempRepo(files);
        try {
          const before = await ghostsIn(repo.dir);
          expect(before.map(id).sort()).toEqual(expectedGhosts(graph));
          const certain = before.filter((f) => f.confidence === "certain");
          fc.pre(certain.length > 0);
          const ghost = certain[pick % certain.length];
          if (!ghost) return;

          const built = await buildPatch(repo.dir, ghost);
          if (!built.ok) throw new Error(`${id(ghost)}: ${built.error.kind}: ${built.error.message}`);
          const patch = built.value;
          exorcised++;

          // The patch touches the ghost's file and nothing else, and states the old content exactly.
          expect(patch.files.map((f) => f.path)).toEqual([ghost.path]);
          for (const file of patch.files) {
            expect(file.before).toBe(files[file.path]);
            if (file.after === null) await rm(join(repo.dir, file.path));
            else await writeFile(join(repo.dir, file.path), file.after, "utf8");
          }

          // (1) + (2): the findings are the original ones minus the ghost; the only additions are
          // exports and files that nothing but the deleted file imported.
          const remaining = without(graph, ghost);
          const after = await ghostsIn(repo.dir);
          expect(after.map(id)).not.toContain(id(ghost));
          expect(after.map(id).sort()).toEqual(expectedGhosts(remaining));
          if (ghost.subtype === "export") {
            expect(after.map(id).sort()).toEqual(
              before
                .map(id)
                .filter((x) => x !== id(ghost))
                .sort(),
            );
          }

          // (3): nothing that was in use is reported now.
          const reported = new Set(after.map(id));
          for (const [file, mod] of Object.entries(remaining.modules)) {
            for (const [specifier, names] of Object.entries(mod.imports)) {
              for (const name of names) expect(reported.has(`${targetOf(specifier)}#${name}`), `${file} imports ${name}`).toBe(false);
              if (names.length > 0) expect(reported.has(targetOf(specifier)), `${file} imports ${specifier}`).toBe(false);
            }
          }

          // (4): every remaining file still parses, and every import still finds its export.
          const exportsOf = new Map<string, Set<string>>();
          for (const file of Object.keys(remaining.modules)) {
            const text = patch.files.find((f) => f.path === file)?.after ?? files[file] ?? "";
            const parsed = parseModule(file, text);
            expect(parsed.hasParseErrors, `${file} parses`).toBe(false);
            exportsOf.set(file, new Set(parsed.exports.map((e) => e.name)));
          }
          for (const [file, mod] of Object.entries(remaining.modules)) {
            for (const [specifier, names] of Object.entries(mod.imports)) {
              for (const name of names)
                expect(exportsOf.get(targetOf(specifier))?.has(name), `${file}: ${name} from ${specifier}`).toBe(true);
            }
          }
        } finally {
          await repo.cleanup();
        }
      }),
      { numRuns: RUNS },
    );
    expect(exorcised).toBeGreaterThanOrEqual(RUNS);
  }, 180_000);

  // Validates: Requirements 8.1
  it("an uncertain ghost is never patched", async () => {
    await fc.assert(
      fc.asyncProperty(arbModuleGraph(), fc.nat(), async (graph, pick) => {
        const repo = await tempRepo(render(graph));
        try {
          const ghosts = await ghostsIn(repo.dir);
          fc.pre(ghosts.length > 0);
          const ghost = ghosts[pick % ghosts.length];
          if (!ghost) return;
          const built = await buildPatch(repo.dir, { ...ghost, confidence: "uncertain" });
          expect(built.ok).toBe(false);
          if (!built.ok) expect(built.error.kind).toBe("uncertain");
        } finally {
          await repo.cleanup();
        }
      }),
      { numRuns: 25 },
    );
  }, 60_000);
});
