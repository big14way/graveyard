import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execa } from "execa";
import { describe, expect, it } from "vitest";
import { buildPatch } from "../../src/exorcise/patch.js";
import type { GhostFinding, Patch, PatchError } from "../../src/exorcise/types.js";
import type { Result } from "../../src/findings/types.js";
import { buildFixtureRepo } from "../fixtures/build.js";
import { tempRepo } from "../helpers.js";

const PKG = JSON.stringify({ name: "test", type: "module", exports: { ".": "./src/index.ts" } });

function exportGhost(path: string, symbol: string, confidence: GhostFinding["confidence"] = "certain"): GhostFinding {
  return {
    kind: "ghost",
    subtype: "export",
    path,
    symbol,
    line: 1,
    lastModified: "",
    reason: "Exported but never imported.",
    confidence,
    deadLines: 1,
  };
}

function fileGhost(path: string, confidence: GhostFinding["confidence"] = "certain"): GhostFinding {
  return {
    kind: "ghost",
    subtype: "file",
    path,
    line: 1,
    lastModified: "",
    reason: "No module imports this file.",
    confidence,
    deadLines: 1,
  };
}

async function run(files: Record<string, string>, ghost: GhostFinding): Promise<Result<Patch, PatchError>> {
  const repo = await tempRepo({ "package.json": PKG, ...files });
  try {
    return await buildPatch(repo.dir, ghost);
  } finally {
    await repo.cleanup();
  }
}

/** The patch as `path -> new content` (`null` for a deleted file); fails the test when no patch was built. */
async function patched(files: Record<string, string>, ghost: GhostFinding): Promise<Record<string, string | null>> {
  const result = await run(files, ghost);
  if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`);
  for (const file of result.value.files) expect(file.before, file.path).toBe(files[file.path]);
  expect(result.value.files.map((f) => f.path)).toEqual(result.value.files.map((f) => f.path).sort());
  return Object.fromEntries(result.value.files.map((f) => [f.path, f.after]));
}

async function refusal(files: Record<string, string>, ghost: GhostFinding): Promise<PatchError["kind"]> {
  const result = await run(files, ghost);
  if (result.ok) throw new Error(`expected a refusal, got a patch for ${result.value.files.map((f) => f.path).join(", ")}`);
  expect(result.error.message.length).toBeGreaterThan(0);
  return result.error.kind;
}

describe("buildPatch", () => {
  describe("rule 1: uncertain ghosts", () => {
    it("returns uncertain error for uncertain ghost", async () => {
      expect(await refusal({ "src/index.ts": "export const unused = 1;\n" }, exportGhost("src/index.ts", "unused", "uncertain"))).toBe(
        "uncertain",
      );
    });

    it("refuses an uncertain file ghost before looking at the repository", async () => {
      expect(await refusal({}, fileGhost("src/missing.ts", "uncertain"))).toBe("uncertain");
    });
  });

  describe("rule 2: file ghost", () => {
    it("deletes an unused file", async () => {
      const files = { "src/index.ts": "export const live = 1;\n", "src/unused.ts": "export const foo = 1;\n" };
      expect(await patched(files, fileGhost("src/unused.ts"))).toEqual({ "src/unused.ts": null });
    });

    it("returns stale error when file doesn't exist", async () => {
      expect(await refusal({ "src/index.ts": "export const live = 1;\n" }, fileGhost("src/nonexistent.ts"))).toBe("stale");
    });

    it("returns stale for a path outside the repository", async () => {
      expect(await refusal({ "src/index.ts": "export const live = 1;\n" }, fileGhost("../outside.ts"))).toBe("stale");
    });

    it("cleans up barrel exports in other files", async () => {
      const files = {
        "src/index.ts":
          'export * from "./dead";\nexport { a } from "./live";\nexport { x, y as z } from "./dead.js";\nexport * as all from "./dead";\n',
        "src/dead.ts": "export const x = 1;\nexport const y = 2;\n",
        "src/live.ts": "export const a = 1;\n",
      };
      expect(await patched(files, fileGhost("src/dead.ts"))).toEqual({
        "src/dead.ts": null,
        "src/index.ts": 'export { a } from "./live";\n',
      });
    });

    it("returns stale when another file imports the file", async () => {
      const files = { "src/index.ts": 'import "./setup";\nexport const live = 1;\n', "src/setup.ts": "globalThis.ready = true;\n" };
      expect(await refusal(files, fileGhost("src/setup.ts"))).toBe("stale");
    });
  });

  describe("rule 3a: export function/class/interface/type/enum", () => {
    const rest = "export function used(): number {\n  return 1;\n}\n";

    it("removes exported function", async () => {
      const files = { "src/index.ts": `${rest}\nexport function unused(): void {\n  console.log("x");\n}\n` };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({ "src/index.ts": rest });
    });

    it("removes every overload signature of a function", async () => {
      const overloads =
        "export function unused(a: string): string;\nexport function unused(a: number): number;\nexport function unused(a: unknown): unknown {\n  return a;\n}\n";
      const files = { "src/index.ts": `${overloads}\n${rest}` };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({ "src/index.ts": rest });
    });

    it("removes exported class", async () => {
      const files = { "src/index.ts": `export class Unused {\n  run(): void {}\n}\n\n${rest}` };
      expect(await patched(files, exportGhost("src/index.ts", "Unused"))).toEqual({ "src/index.ts": rest });
    });

    it("removes exported interface", async () => {
      const files = { "src/index.ts": `${rest}\nexport interface Unused {\n  a: string;\n}\n` };
      expect(await patched(files, exportGhost("src/index.ts", "Unused"))).toEqual({ "src/index.ts": rest });
    });

    it("removes exported type", async () => {
      const files = { "src/index.ts": `export type Unused = string | number;\n${rest}` };
      expect(await patched(files, exportGhost("src/index.ts", "Unused"))).toEqual({ "src/index.ts": rest });
    });

    it("removes exported enum", async () => {
      const files = { "src/index.ts": `${rest}export enum Unused {\n  A,\n  B,\n}\n` };
      expect(await patched(files, exportGhost("src/index.ts", "Unused"))).toEqual({ "src/index.ts": rest });
    });

    it("removes a value and a type that share the name", async () => {
      const files = { "src/index.ts": `export const Shape = { a: 1 };\nexport type Shape = typeof Shape;\n\n${rest}` };
      expect(await patched(files, exportGhost("src/index.ts", "Shape"))).toEqual({ "src/index.ts": rest });
    });

    it("leaves an empty file when the export was all there was", async () => {
      expect(await patched({ "src/index.ts": "export function unused(): void {}\n" }, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": "",
      });
    });

    it("refuses a namespace", async () => {
      const files = { "src/index.ts": `export namespace Unused {\n  export const a = 1;\n}\n${rest}` };
      expect(await refusal(files, exportGhost("src/index.ts", "Unused"))).toBe("unsupported");
    });

    it("refuses a declaration the file still uses", async () => {
      const files = { "src/index.ts": "export function helper(): number {\n  return 1;\n}\nexport const used = helper();\n" };
      expect(await refusal(files, exportGhost("src/index.ts", "helper"))).toBe("unsupported");
    });
  });

  describe("rule 3b: export const", () => {
    it("removes export const with single declarator", async () => {
      const files = { "src/index.ts": "export const used = 1;\nexport const unused = 2;\nexport let other = 3;\n" };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": "export const used = 1;\nexport let other = 3;\n",
      });
    });

    it("removes only one declarator when multiple exist", async () => {
      const text = "export const a = 1, b = 2, c = 3;\n";
      expect(await patched({ "src/index.ts": text }, exportGhost("src/index.ts", "a"))).toEqual({
        "src/index.ts": "export const b = 2, c = 3;\n",
      });
      expect(await patched({ "src/index.ts": text }, exportGhost("src/index.ts", "b"))).toEqual({
        "src/index.ts": "export const a = 1, c = 3;\n",
      });
      expect(await patched({ "src/index.ts": text }, exportGhost("src/index.ts", "c"))).toEqual({
        "src/index.ts": "export const a = 1, b = 2;\n",
      });
    });

    it("refuses a destructuring declaration", async () => {
      const files = { "src/index.ts": "const source = { a: 1, b: 2 };\nexport const { a, b } = source;\n" };
      expect(await refusal(files, exportGhost("src/index.ts", "a"))).toBe("unsupported");
    });
  });

  describe("rule 3c: export default", () => {
    const rest = "export const used = 1;\n";

    it("removes export default function expression", async () => {
      const files = { "src/index.ts": `${rest}\nexport default function () {\n  return 1;\n}\n` };
      expect(await patched(files, exportGhost("src/index.ts", "default"))).toEqual({ "src/index.ts": rest });
    });

    it("removes export default class", async () => {
      const files = { "src/index.ts": `export default class Widget {\n  render(): void {}\n}\n\n${rest}` };
      expect(await patched(files, exportGhost("src/index.ts", "default"))).toEqual({ "src/index.ts": rest });
    });

    it("removes export default expression", async () => {
      const files = { "src/index.ts": `${rest}export default { a: 1 };\n` };
      expect(await patched(files, exportGhost("src/index.ts", "default"))).toEqual({ "src/index.ts": rest });
    });

    it("removes both declaration and export default when only reference", async () => {
      const files = { "src/index.ts": `const config = { a: 1 };\n\n${rest}\nexport default config;\n` };
      expect(await patched(files, exportGhost("src/index.ts", "default"))).toEqual({ "src/index.ts": rest });
    });

    it("keeps the declaration when it is used elsewhere", async () => {
      const files = { "src/index.ts": "const config = { a: 1 };\nexport const used = config.a;\nexport default config;\n" };
      expect(await patched(files, exportGhost("src/index.ts", "default"))).toEqual({
        "src/index.ts": "const config = { a: 1 };\nexport const used = config.a;\n",
      });
    });
  });

  describe("rule 3d: export { x }", () => {
    it("removes export specifier and local declaration when not referenced elsewhere", async () => {
      const files = { "src/index.ts": "const used = 1;\nfunction unused(): void {}\n\nexport { used, unused };\n" };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": "const used = 1;\n\nexport { used };\n",
      });
    });

    it("removes the whole export statement when it becomes empty", async () => {
      const files = { "src/index.ts": "export const used = 1;\nconst unused = 2;\nexport { unused };\n" };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({ "src/index.ts": "export const used = 1;\n" });
    });

    it("removes only specifier when local is used elsewhere", async () => {
      const files = { "src/index.ts": "const shared = 1;\nexport const used = shared + 1;\nexport { shared };\n" };
      expect(await patched(files, exportGhost("src/index.ts", "shared"))).toEqual({
        "src/index.ts": "const shared = 1;\nexport const used = shared + 1;\n",
      });
    });

    it("handles export { x as y }", async () => {
      const files = { "src/index.ts": "const inner = 1;\nconst used = 2;\nexport { inner as outer, used };\n" };
      expect(await patched(files, exportGhost("src/index.ts", "outer"))).toEqual({ "src/index.ts": "const used = 2;\nexport { used };\n" });
      expect(await refusal(files, exportGhost("src/index.ts", "inner"))).toBe("stale");
    });

    it("keeps the declaration when it is exported under another name", async () => {
      const files = { "src/index.ts": "const value = 1;\nexport { value, value as alias };\n" };
      expect(await patched(files, exportGhost("src/index.ts", "value"))).toEqual({
        "src/index.ts": "const value = 1;\nexport { value as alias };\n",
      });
    });

    it("keeps the layout of a multi-line export list", async () => {
      const text = "const a = 1;\nconst b = 2;\nconst c = 3;\nexport {\n  a,\n  b,\n  c,\n};\n";
      expect(await patched({ "src/index.ts": text }, exportGhost("src/index.ts", "b"))).toEqual({
        "src/index.ts": "const a = 1;\nconst c = 3;\nexport {\n  a,\n  c,\n};\n",
      });
      expect(await patched({ "src/index.ts": text }, exportGhost("src/index.ts", "c"))).toEqual({
        "src/index.ts": "const a = 1;\nconst b = 2;\nexport {\n  a,\n  b,\n};\n",
      });
    });
  });

  describe("rule 4: import cleanup", () => {
    const helpers = { "src/helpers.ts": "export const helper = 1;\nexport const other = 2;\nexport default 3;\n" };

    it("removes imports that become unused", async () => {
      const files = {
        ...helpers,
        "src/index.ts": 'import { helper } from "./helpers";\n\nexport const used = 1;\nexport const unused = helper + 1;\n',
      };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({ "src/index.ts": "export const used = 1;\n" });
    });

    it("removes only the binding that became unused", async () => {
      const files = {
        ...helpers,
        "src/index.ts": 'import { helper, other } from "./helpers";\n\nexport const used = other;\nexport const unused = helper + 1;\n',
      };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": 'import { other } from "./helpers";\n\nexport const used = other;\n',
      });
    });

    it("handles default and named bindings in one import", async () => {
      const both = 'import three, { helper, other } from "./helpers";\n';
      const dropDefault = { ...helpers, "src/index.ts": `${both}export const used = helper + other;\nexport const unused = three;\n` };
      expect(await patched(dropDefault, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": 'import { helper, other } from "./helpers";\nexport const used = helper + other;\n',
      });
      const dropNamed = { ...helpers, "src/index.ts": `${both}export const used = three;\nexport const unused = helper + other;\n` };
      expect(await patched(dropNamed, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": 'import three from "./helpers";\nexport const used = three;\n',
      });
    });

    it("keeps side-effect imports", async () => {
      const files = {
        "src/setup.ts": "export {};\n",
        "src/index.ts": 'import "./setup";\nexport const used = 1;\nexport const unused = 2;\n',
      };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": 'import "./setup";\nexport const used = 1;\n',
      });
    });

    it("leaves an import alone when it was unused before or is still used", async () => {
      const files = {
        ...helpers,
        "src/index.ts":
          'import { helper, other } from "./helpers";\nimport * as fs from "node:fs";\n\nexport const used = helper;\nexport const unused = helper + 1;\n',
      };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": 'import { helper, other } from "./helpers";\nimport * as fs from "node:fs";\n\nexport const used = helper;\n',
      });
    });

    it("does not count a property with the same name as a use", async () => {
      const files = {
        ...helpers,
        "src/index.ts": 'import { helper } from "./helpers";\nexport const used = { helper: 1 }.helper;\nexport const unused = helper;\n',
      };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": "export const used = { helper: 1 }.helper;\n",
      });
    });
  });

  describe("rule 5: re-export cleanup", () => {
    it("removes re-export specifiers in other files", async () => {
      const files = {
        "src/index.ts": 'import { live } from "./barrel";\nexport const out = live;\n',
        "src/barrel.ts": 'export { live, dead } from "./lib.js";\nexport { dead as renamed } from "./lib";\n',
        "src/lib.ts": "export const live = 1;\nexport const dead = 2;\n",
      };
      expect(await patched(files, exportGhost("src/lib.ts", "dead"))).toEqual({
        "src/barrel.ts": 'export { live } from "./lib.js";\n',
        "src/lib.ts": "export const live = 1;\n",
      });
    });

    it("follows a chain of barrel files", async () => {
      const files = {
        "src/index.ts": 'import { live } from "./outer";\nexport const out = live;\n',
        "src/outer.ts": 'export { live, renamed as again } from "./inner";\n',
        "src/inner.ts": 'export * from "./star";\nexport { dead as renamed } from "./star";\n',
        "src/star.ts": 'export * from "./lib";\n',
        "src/lib.ts": "export const live = 1;\nexport const dead = 2;\n",
      };
      expect(await patched(files, exportGhost("src/lib.ts", "dead"))).toEqual({
        "src/inner.ts": 'export * from "./star";\n',
        "src/lib.ts": "export const live = 1;\n",
        "src/outer.ts": 'export { live } from "./inner";\n',
      });
    });

    it("does not touch an export with the same name in an unrelated file", async () => {
      const files = {
        "src/index.ts": 'import { live } from "./lib";\nimport { dead } from "./other";\nexport const out = [live, dead];\n',
        "src/lib.ts": "export const live = 1;\nexport const dead = 2;\n",
        "src/other.ts": 'const dead = 3;\nexport { dead };\nexport { dead as second } from "./third";\n',
        "src/third.ts": "export const dead = 4;\n",
      };
      expect(await patched(files, exportGhost("src/lib.ts", "dead"))).toEqual({ "src/lib.ts": "export const live = 1;\n" });
    });

    it("returns stale when something imports the export", async () => {
      const files = {
        "src/index.ts": 'import { dead } from "./lib";\nexport const out = dead;\n',
        "src/lib.ts": "export const live = 1;\nexport const dead = 2;\n",
      };
      expect(await refusal(files, exportGhost("src/lib.ts", "dead"))).toBe("stale");
      const viaNamespace = { ...files, "src/index.ts": 'import * as lib from "./lib";\nexport const out = lib;\n' };
      expect(await refusal(viaNamespace, exportGhost("src/lib.ts", "dead"))).toBe("stale");
    });
  });

  describe("rule 6: stale detection", () => {
    it("returns stale when export doesn't exist", async () => {
      expect(await refusal({ "src/index.ts": "export const used = 1;\n" }, exportGhost("src/index.ts", "nonexistent"))).toBe("stale");
    });

    it("returns stale when the file is not a source file of the repository", async () => {
      expect(await refusal({ "src/index.ts": "export const used = 1;\n" }, exportGhost("package.json", "name"))).toBe("stale");
    });
  });

  describe("rule 7: diff format", () => {
    it("produces git apply-compatible diff", async () => {
      const lines = Array.from({ length: 40 }, (_, i) => `export const keep${i} = ${i};`);
      const lib = [
        ...lines.slice(0, 5),
        "export const deadA = 1;",
        ...lines.slice(5, 30),
        "/** Gone. */",
        "export const deadB = 2;",
        ...lines.slice(30),
      ];
      const files: Record<string, string> = {
        "package.json": PKG,
        "src/index.ts": 'export { deadA, keep1 } from "./lib";\nexport const tail = 1;',
        "src/lib.ts": `${lib.join("\n")}\n`,
        "src/gone.ts": "export const a = 1;\nexport const b = 2;\n",
        "src/empty.ts": "",
      };
      const repo = await buildFixtureRepo({ files });
      try {
        for (const ghost of [
          exportGhost("src/lib.ts", "deadA"),
          exportGhost("src/lib.ts", "deadB"),
          fileGhost("src/gone.ts"),
          fileGhost("src/empty.ts"),
        ]) {
          const result = await buildPatch(repo.dir, ghost);
          if (!result.ok) throw new Error(result.error.message);
          const { diff, files: changed } = result.value;
          expect(diff).toContain(`diff --git a/${ghost.path} b/${ghost.path}\n`);
          const patchFile = join(repo.dir, ".git", "graveyard.patch");
          await writeFile(patchFile, diff, "utf8");
          await execa("git", ["apply", "--check", patchFile], { cwd: repo.dir });
          await execa("git", ["apply", patchFile], { cwd: repo.dir });
          for (const file of changed) {
            if (file.after === null) expect(existsSync(join(repo.dir, file.path)), file.path).toBe(false);
            else expect(await readFile(join(repo.dir, file.path), "utf8"), file.path).toBe(file.after);
          }
          const { stdout } = await execa("git", ["status", "--porcelain"], { cwd: repo.dir });
          expect(
            stdout
              .split("\n")
              .map((l) => l.slice(3))
              .sort(),
          ).toEqual(changed.map((f) => f.path).sort());
          await execa("git", ["commit", "-qam", "apply"], { cwd: repo.dir });
        }
      } finally {
        await repo.cleanup();
      }
    }, 30_000);

    it("uses three lines of context and separate hunks for distant changes", async () => {
      const lines = Array.from({ length: 30 }, (_, i) => `const l${i} = ${i};`);
      const text = ["export const dead = 0, kept = 1;", ...lines, "void kept;", ""].join("\n");
      const result = await run({ "src/index.ts": text }, exportGhost("src/index.ts", "dead"));
      if (!result.ok) throw new Error(result.error.message);
      expect(result.value.diff).toBe(
        [
          "diff --git a/src/index.ts b/src/index.ts",
          "--- a/src/index.ts",
          "+++ b/src/index.ts",
          "@@ -1,4 +1,4 @@",
          "-export const dead = 0, kept = 1;",
          "+export const kept = 1;",
          " const l0 = 0;",
          " const l1 = 1;",
          " const l2 = 2;",
          "",
        ].join("\n"),
      );
    });
  });

  describe("rule 8: summary", () => {
    it("produces correct summary for export", async () => {
      const result = await run({ "src/index.ts": "export const unused = 1;\n" }, exportGhost("src/index.ts", "unused"));
      expect(result.ok && result.value.summary).toBe("Remove unused export `unused` from src/index.ts");
    });

    it("produces correct summary for default export", async () => {
      const result = await run({ "src/index.ts": "export default function () {}\n" }, exportGhost("src/index.ts", "default"));
      expect(result.ok && result.value.summary).toBe("Remove unused default export from src/index.ts");
    });

    it("produces correct summary for file", async () => {
      const result = await run({ "src/index.ts": "export {};\n", "src/unused.ts": "export const foo = 1;\n" }, fileGhost("src/unused.ts"));
      expect(result.ok && result.value.summary).toBe("Remove unused file src/unused.ts");
    });
  });

  describe("comment removal", () => {
    it("removes JSDoc comments above removed declaration", async () => {
      const files = { "src/index.ts": "export const used = 1;\n\n/**\n * Does nothing.\n */\nexport function unused(): void {}\n" };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({ "src/index.ts": "export const used = 1;\n" });
    });

    it("removes line comments above removed declaration", async () => {
      const files = {
        "src/index.ts":
          "export const used = 1;\n// first\n// second\nexport function unused(): void {} // trailing\nexport const last = 2;\n",
      };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": "export const used = 1;\nexport const last = 2;\n",
      });
    });

    it("keeps a comment separated from the declaration by a blank line", async () => {
      const files = { "src/index.ts": "export const used = 1;\n// Section: helpers\n\n// about unused\nexport const unused = 2;\n" };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({
        "src/index.ts": "export const used = 1;\n// Section: helpers\n",
      });
    });

    it("keeps the header comment of the file", async () => {
      const header = "// Copyright (c) Example. MIT licence.\n";
      const files = { "src/index.ts": `${header}export const unused = 1;\nexport const used = 2;\n` };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({ "src/index.ts": `${header}export const used = 2;\n` });
      const directive = { "src/index.js": "/* eslint-disable no-console */\nexport const unused = 1;\nexport const used = 2;\n" };
      expect(await patched(directive, exportGhost("src/index.js", "unused"))).toEqual({
        "src/index.js": "/* eslint-disable no-console */\nexport const used = 2;\n",
      });
    });
  });

  describe("untouched lines", () => {
    it("keeps every other line byte for byte, including CRLF line endings and odd spacing", async () => {
      const before =
        'import   {helper}   from "./helpers"\r\n\r\n\r\n\r\nexport const   used=helper ;\r\n\r\nexport const unused = 1;\r\n\r\n\r\nexport   function  also( ) { }\r\n';
      const after =
        'import   {helper}   from "./helpers"\r\n\r\n\r\n\r\nexport const   used=helper ;\r\n\r\n\r\nexport   function  also( ) { }\r\n';
      const files = { "src/helpers.ts": "export const helper = 1;\n", "src/index.ts": before };
      expect(await patched(files, exportGhost("src/index.ts", "unused"))).toEqual({ "src/index.ts": after });
    });
  });
});
