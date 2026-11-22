# How Kiro was used

One dated line per notable use. This feeds the Devpost write-up.

- 2026-11-22: Project spec (requirements in EARS, design with 8 correctness properties, tasks), steering files (product, tech, structure, safe-deletion, accuracy), hooks (engine-test-guard, safe-deletion-review, spec-sync) and MCP (GitHub, Context7) set up in `.kiro/`.
- 2026-11-22: Kiro CLI (v3 engine, headless) implemented task 1: pnpm workspace, strict TypeScript project references, ESLint flat config, Prettier, Vitest projects and GitHub Actions CI. Ran on `qwen3-coder-next` (0.05x credits) to stretch the free plan; output reviewed and corrected in follow-up runs.
- 2026-11-22: Implemented task 2 (engine types, fixture builder, fast-check arbitraries): added Result/ok/err helpers, AnalyzeError discriminated union, buildFixtureRepo fixture builder with execa, arbModuleGraph and arbHistory arbitraries. Fixed task 1 issues: added tests for cli and action packages, removed ./apps/web from vitest projects, added tsBuildInfoFile to all package tsconfigs, appended to kiro-usage.md.
- 2026-11-22: Fixed task 2 defects: buildFixtureRepo now creates Initial commit when spec.commits is undefined/empty, uses fs.mkdir/rename instead of spawning mkdir/mv, uses git add/rm for renames; rewrote arbModuleGraph with fast-check only (no Math.random), proper export naming m{i}_e{j}, relative import specifiers, non-empty entries subset, usedExports ground truth; rewrote toFiles to generate valid TypeScript without duplicate exports and with void reference for imports; fixed arbHistory with fc.constantFrom for reproducible runs; added tests for commits undefined and usedExports verification.
- 2026-11-22: Kiro CLI (`minimax-m2.5`) drafted task 3 (import graph and ghost detection, about 1,290 lines with tests) and then hit the free plan's monthly limit (50 credits) before its fix loop finished. The draft is kept on the branch `kiro/task-3-wip`.

## Work done outside Kiro

Stated plainly, because the free Kiro plan ran out on 2026-11-22 and the build could not wait for the reset.

- 2026-11-22: Review of the Kiro draft of task 3 found defects its own tests missed (`export const` not detected, default imports and exports not matched, aliased re-exports mapped to the wrong name, dynamic `import()` ignored, `.tsx` parsed as plain TypeScript, property tests that never checked unused exports were reported). The graph module (`packages/engine/src/graph`) and its tests were rewritten with Claude Code against the Kiro spec: the same requirements, design, correctness properties (1 to 3, 200 runs each) and safe-deletion steering rules. The steering file and design were then updated to match what was learned from running the detector on real repositories (excalidraw, zod, trpc, umami, outline).
- 2026-11-22: Tasks 4 to 8 (git history with haunted and cursed rules, graves through the GitHub API, `analyze()` orchestration, the CLI) were written with Claude Code from the task prompts that had been prepared for Kiro, against the same requirements and Properties 5 to 8 (200 runs each; Property 8 builds 25 real git repositories). Checkpoint 7: 122 tests, lint and typecheck pass.
