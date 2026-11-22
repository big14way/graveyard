import { describe, expect, it } from "vitest";
import { MAX_SOURCE_FILES, collectSourceFiles } from "../../src/graph/collect.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildFixtureRepo } from "../fixtures/build.js";
import { tempRepo } from "../helpers.js";

describe("collectSourceFiles", () => {
  it("returns sorted repo-relative JS/TS files and skips dependencies, caches and minified files", async () => {
    const repo = await tempRepo({
      "src/b.ts": "",
      "src/a.tsx": "",
      "lib/c.mjs": "",
      "lib/d.cjs": "",
      "e.jsx": "",
      "types.d.mts": "",
      "README.md": "",
      "styles.css": "",
      "node_modules/x/index.js": "",
      "packages/p/node_modules/y/index.js": "",
      "dist/out.js": "",
      "build/out.js": "",
      ".next/server.js": "",
      "coverage/lcov.js": "",
      "vendor/jquery.js": "",
      "public/app.min.js": "",
      ".storybook/main.ts": "",
    });
    try {
      const result = await collectSourceFiles(repo.dir);
      expect(result).toEqual({
        ok: true,
        value: [
          ".storybook/main.ts",
          "build/out.js",
          "coverage/lcov.js",
          "dist/out.js",
          "e.jsx",
          "lib/c.mjs",
          "lib/d.cjs",
          "src/a.tsx",
          "src/b.ts",
          "types.d.mts",
          "vendor/jquery.js",
        ],
      });
    } finally {
      await repo.cleanup();
    }
  });

  it("only counts tracked files in a git checkout", async () => {
    const repo = await buildFixtureRepo({ files: { "src/a.ts": "", "build/script.ts": "" } });
    try {
      await writeFile(join(repo.dir, "untracked.ts"), "");
      await mkdir(join(repo.dir, "dist"));
      await writeFile(join(repo.dir, "dist/bundle.js"), "");
      expect(await collectSourceFiles(repo.dir)).toEqual({ ok: true, value: ["build/script.ts", "src/a.ts"] });
    } finally {
      await repo.cleanup();
    }
  });

  it("fails with no-js-ts when there is no JS/TS source (Requirement 1.4)", async () => {
    const repo = await tempRepo({ "main.py": "print(1)", "node_modules/x/index.js": "" });
    try {
      const result = await collectSourceFiles(repo.dir);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.kind).toBe("no-js-ts");
        expect(result.error.message).toMatch(/JavaScript and TypeScript/);
      }
    } finally {
      await repo.cleanup();
    }
  });

  it("fails with too-large above the file limit (Requirement 1.3)", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i <= MAX_SOURCE_FILES; i++) files[`src/d${i % 50}/f${i}.ts`] = "";
    const repo = await tempRepo(files);
    try {
      const result = await collectSourceFiles(repo.dir);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.kind).toBe("too-large");
        expect(result.error.message).toContain("5,001");
        expect(result.error.message).toContain("5,000");
      }
    } finally {
      await repo.cleanup();
    }
  }, 60_000);
});
