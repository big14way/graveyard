import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { collectSourceFiles } from "../../src/graph/collect.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

describe("collectSourceFiles", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "graveyard-collect-"));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  it("collects .ts files", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const a = 1;");
    fs.writeFileSync(path.join(tmpDir, "b.ts"), "export const b = 2;");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toContain("a.ts");
    expect(result.value).toContain("b.ts");
  });

  it("collects .tsx files", async () => {
    fs.writeFileSync(path.join(tmpDir, "C.tsx"), "export const C = 1;");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toContain("C.tsx");
  });

  it("collects .js and .jsx files", async () => {
    fs.writeFileSync(path.join(tmpDir, "app.js"), "export const app = 1;");
    fs.writeFileSync(path.join(tmpDir, "App.jsx"), "export const App = 1;");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toContain("app.js");
    expect(result.value).toContain("App.jsx");
  });

  it("collects .mjs and .cjs files", async () => {
    fs.writeFileSync(path.join(tmpDir, "module.mjs"), "export const m = 1;");
    fs.writeFileSync(path.join(tmpDir, "common.cjs"), "module.exports = {};");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toContain("module.mjs");
    expect(result.value).toContain("common.cjs");
  });

  it("collects .mts and .cts files", async () => {
    fs.writeFileSync(path.join(tmpDir, "module.mts"), "export const m = 1;");
    fs.writeFileSync(path.join(tmpDir, "common.cts"), "export const c = 1;");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toContain("module.mts");
    expect(result.value).toContain("common.cts");
  });

  it("excludes node_modules", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const a = 1;");
    fs.mkdirSync(path.join(tmpDir, "node_modules", "pkg"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "node_modules", "pkg", "index.js"), "module.exports = {};");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toEqual(["a.ts"]);
  });

  it("excludes dist directory", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const a = 1;");
    fs.mkdirSync(path.join(tmpDir, "dist"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "dist", "bundle.js"), "module.exports = {};");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toEqual(["a.ts"]);
  });

  it("excludes .next directory", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const a = 1;");
    fs.mkdirSync(path.join(tmpDir, ".next"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".next", "bundle.js"), "module.exports = {};");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toEqual(["a.ts"]);
  });

  it("excludes coverage directory", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const a = 1;");
    fs.mkdirSync(path.join(tmpDir, "coverage"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "coverage", "lcov.info"), "");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toEqual(["a.ts"]);
  });

  it("returns error when no JS/TS files found", async () => {
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src", "data.json"), "{}");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.error.kind).toBe("no-js-ts");
  });

  it("recursively collects from subdirectories", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const a = 1;");
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src", "b.ts"), "export const b = 2;");
    fs.mkdirSync(path.join(tmpDir, "src", "utils"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src", "utils", "c.ts"), "export const c = 3;");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toContain("a.ts");
    expect(result.value).toContain("src/b.ts");
    expect(result.value).toContain("src/utils/c.ts");
  });

  it("excludes .git directory", async () => {
    fs.writeFileSync(path.join(tmpDir, "a.ts"), "export const a = 1;");
    fs.mkdirSync(path.join(tmpDir, ".git", "objects", "ab"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".git", "objects", "ab", "c123"), "");

    const result = await collectSourceFiles(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.value).toEqual(["a.ts"]);
  });
});