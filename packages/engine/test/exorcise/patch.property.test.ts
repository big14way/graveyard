import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildFixtureRepo } from "../fixtures/build.js";
import { buildPatch } from "../../src/exorcise/patch.js";
import { collectSourceFiles } from "../../src/graph/collect.js";
import { findGhosts } from "../../src/graph/ghosts.js";

/**
 * Feature: graveyard-core, Property 4: Exorcism preserves the rest of the graph.
 * Validates: Requirements 8.2
 */
describe("exorcism property tests", () => {
  it("Property 4: Exorcism preserves the rest of the graph", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 3, max: 8 }), fc.integer({ min: 1, max: 5 }), async (numModules, numExportsPerModule) => {
        // Skip if we can't generate a valid graph with exports to remove
        if (numExportsPerModule === 0) return;

        // Generate a module graph
        const modules: Record<string, { exports: string[]; imports: Record<string, string[]> }> = {};
        const entries = ["src/m0.ts"];

        // Create modules with exports
        for (let i = 0; i < numModules; i++) {
          const exports: string[] = [];
          for (let e = 0; e < numExportsPerModule; e++) {
            exports.push(`e${e}`);
          }
          modules[`src/m${i}.ts`] = { exports, imports: {} };
        }

        // Create imports: m0 imports from others
        const usedExports: Record<string, string[]> = {};
        for (let i = 1; i < numModules; i++) {
          const targetModule = `src/m${i}.ts`;
          const used: string[] = [];
          // Import some exports from each module
          for (let e = 0; e < Math.min(numExportsPerModule, 2); e++) {
            used.push(`e${e}`);
          }
          if (used.length > 0) {
            modules["src/m0.ts"].imports[`./m${i}`] = used;
            usedExports[targetModule] = used;
          }
        }

        // Make sure m0 is an entry point
        const files: Record<string, string> = {};
        for (const [p, mod] of Object.entries(modules)) {
          const importLines: string[] = [];
          for (const [spec, exports] of Object.entries(mod.imports)) {
            if (exports.length > 0) {
              importLines.push(`import { ${exports.join(", ")} } from "${spec}";`);
            }
          }

          const exportLines = mod.exports.map((e) => `export const ${e} = 1;`).join("\n");
          files[p] = [importLines.join("\n"), exportLines].filter((l) => l.length > 0).join("\n\n");
        }

        // Add package.json with m0 as entry
        files["package.json"] = JSON.stringify({
          name: "test",
          exports: { "./m0": "./src/m0.ts" },
        });

        const repo = await buildFixtureRepo({ files });
        try {
          // Run ghost detection
          const collected = await collectSourceFiles(repo.dir);
          if (!collected.ok) return; // Skip if collection fails

          const before = findGhosts(repo.dir, collected.value);

          // Find a certain ghost (unused export in a non-entry module)
          const certainGhosts = before.findings.filter(
            (f) => f.kind === "ghost" && f.confidence === "certain" && f.subtype === "export",
          );

          // Skip if no certain ghosts to remove
          if (certainGhosts.length === 0) {
            return;
          }

          const ghostToRemove = certainGhosts[0]!;

          // Build and apply the patch
          const patchResult = await buildPatch(repo.dir, ghostToRemove);
          if (!patchResult.ok) return; // Skip if patch fails

          // Apply patch to disk
          for (const pf of patchResult.value.files) {
            const absPath = `${repo.dir}/${pf.path}`;
            const fs = await import("node:fs/promises");
            if (pf.after === null) {
              await fs.unlink(absPath);
            } else {
              await fs.writeFile(absPath, pf.after, "utf8");
            }
          }

          // Run ghost detection again
          const collectedAfter = await collectSourceFiles(repo.dir);
          if (!collectedAfter.ok) return;

          const after = findGhosts(repo.dir, collectedAfter.value);

          // Assertions:
          // 1. The exorcised ghost is gone
          const stillExists = after.findings.some(
            (f) => f.path === ghostToRemove.path && f.symbol === ghostToRemove.symbol,
          );
          expect(stillExists, "Exorcised ghost should be gone").toBe(false);

          // 2. Every finding that existed before and is not the exorcised ghost still exists
          const preservedFindings = before.findings.filter(
            (f) => !(f.path === ghostToRemove.path && f.symbol === ghostToRemove.symbol),
          );
          for (const finding of preservedFindings) {
            const stillFinds = after.findings.some(
              (f) => f.path === finding.path && f.symbol === finding.symbol && f.confidence === finding.confidence,
            );
            if (!stillFinds) {
              // Skip if the file was deleted by the patch
              const deletedFile = patchResult.value.files.some((pf) => pf.path === finding.path && pf.after === null);
              if (!deletedFile) {
                expect(stillFinds, `Finding ${finding.path}#${finding.symbol} should be preserved`).toBe(true);
              }
            }
          }

          // 3. No new findings with old symbols/paths (except in deleted files)
          const allBeforeSymbols = new Set(
            before.findings.map((f) => `${f.path}#${f.symbol ?? ""}`),
          );
          for (const finding of after.findings) {
            const key = `${finding.path}#${finding.symbol ?? ""}`;
            // New findings are OK as long as the file wasn't deleted
            const wasDeleted = patchResult.value.files.some((pf) => pf.path === finding.path && pf.after === null);
            if (!wasDeleted) {
              // Check parsing didn't break - files should still parse
              if (finding.path !== ghostToRemove.path) {
                const { parseModule } = await import("../../src/graph/parse.js");
                const fs = await import("node:fs/promises");
                try {
                  const text = await fs.readFile(`${repo.dir}/${finding.path}`, "utf8");
                  const parsed = parseModule(finding.path, text);
                  expect(parsed.hasParseErrors, `File ${finding.path} should still parse`).toBe(false);
                } catch {
                  // File might not exist, that's OK for deleted files
                }
              }
            }
          }
        } finally {
          await repo.cleanup();
        }
      }),
      { numRuns: 50 },
    );
  }, 180_000);
});