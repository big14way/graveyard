import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { isEntryPoint, createEntryContext } from "../../src/graph/entries.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

describe("isEntryPoint", () => {
  let tmpDir: string;
  let files: string[];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "graveyard-entries-"));
    files = [];
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  const ctx = () => createEntryContext(tmpDir, files);

  it("marks .d.ts files as entry points", () => {
    files = ["types.d.ts"];
    expect(isEntryPoint("types.d.ts", ctx())).toBe(true);
  });

  it("marks test files as entry points", () => {
    files = ["a.test.ts", "b.spec.ts", "utils.test.tsx"];
    expect(isEntryPoint("a.test.ts", ctx())).toBe(true);
    expect(isEntryPoint("b.spec.ts", ctx())).toBe(true);
    expect(isEntryPoint("utils.test.tsx", ctx())).toBe(true);
  });

  it("marks __tests__ files as entry points", () => {
    files = ["src/__tests__/a.ts"];
    expect(isEntryPoint("src/__tests__/a.ts", ctx())).toBe(true);
  });

  it("marks __mocks__ files as entry points", () => {
    files = ["src/__mocks__/a.ts"];
    expect(isEntryPoint("src/__mocks__/a.ts", ctx())).toBe(true);
  });

  it("marks fixtures files as entry points", () => {
    files = ["fixtures/a.ts"];
    expect(isEntryPoint("fixtures/a.ts", ctx())).toBe(true);
  });

  it("marks config files as entry points", () => {
    files = ["webpack.config.js", "vite.config.ts", "next.config.js"];
    expect(isEntryPoint("webpack.config.js", ctx())).toBe(true);
    expect(isEntryPoint("vite.config.ts", ctx())).toBe(true);
    expect(isEntryPoint("next.config.js", ctx())).toBe(true);
  });

  it("marks story files as entry points", () => {
    files = ["Button.stories.ts", "Component.stories.jsx"];
    expect(isEntryPoint("Button.stories.ts", ctx())).toBe(true);
    expect(isEntryPoint("Component.stories.jsx", ctx())).toBe(true);
  });

  it("marks Next.js pages as entry points", () => {
    files = ["pages/index.tsx", "pages/about.js", "app/page.ts", "app/layout.tsx"];
    expect(isEntryPoint("pages/index.tsx", ctx())).toBe(true);
    expect(isEntryPoint("pages/about.js", ctx())).toBe(true);
    expect(isEntryPoint("app/page.ts", ctx())).toBe(true);
    expect(isEntryPoint("app/layout.tsx", ctx())).toBe(true);
  });

  it("marks Next.js route files as entry points", () => {
    files = ["app/api/users/route.ts", "app/posts/[id]/route.tsx"];
    expect(isEntryPoint("app/api/users/route.ts", ctx())).toBe(true);
    expect(isEntryPoint("app/posts/[id]/route.tsx", ctx())).toBe(true);
  });

  it("marks Next.js loading/error files as entry points", () => {
    files = ["app/loading.ts", "app/error.tsx", "app/not-found.ts"];
    expect(isEntryPoint("app/loading.ts", ctx())).toBe(true);
    expect(isEntryPoint("app/error.tsx", ctx())).toBe(true);
    expect(isEntryPoint("app/not-found.ts", ctx())).toBe(true);
  });

  it("marks middleware.ts as entry point", () => {
    files = ["middleware.ts", "src/middleware.ts"];
    expect(isEntryPoint("middleware.ts", ctx())).toBe(true);
    expect(isEntryPoint("src/middleware.ts", ctx())).toBe(true);
  });

  it("marks files in dist as entry points", () => {
    files = ["dist/index.js"];
    expect(isEntryPoint("dist/index.js", ctx())).toBe(true);
  });

  it("marks files in .next as entry points", () => {
    files = [".next/server/index.js"];
    expect(isEntryPoint(".next/server/index.js", ctx())).toBe(true);
  });

  it("marks package.json main as entry point", () => {
    fs.writeFileSync(
      path.join(tmpDir, "package.json"),
      JSON.stringify({ main: "dist/index.js" })
    );
    files = ["src/index.ts", "dist/index.js"];
    const context = createEntryContext(tmpDir, files);
    expect(isEntryPoint("dist/index.js", context)).toBe(true);
  });

  it("marks package.json module as entry point", () => {
    fs.writeFileSync(
      path.join(tmpDir, "package.json"),
      JSON.stringify({ module: "dist/esm/index.js" })
    );
    files = ["src/index.ts", "dist/esm/index.js"];
    const context = createEntryContext(tmpDir, files);
    expect(isEntryPoint("dist/esm/index.js", context)).toBe(true);
  });

  it("marks package.json types as entry point", () => {
    fs.writeFileSync(
      path.join(tmpDir, "package.json"),
      JSON.stringify({ types: "dist/index.d.ts" })
    );
    files = ["src/index.ts", "dist/index.d.ts"];
    const context = createEntryContext(tmpDir, files);
    expect(isEntryPoint("dist/index.d.ts", context)).toBe(true);
  });

  it("marks package.json exports as entry points", () => {
    fs.writeFileSync(
      path.join(tmpDir, "package.json"),
      JSON.stringify({ 
        exports: {
          ".": "./dist/index.js",
          "./package.json": "./package.json"
        }
      })
    );
    files = ["src/index.ts", "dist/index.js"];
    const context = createEntryContext(tmpDir, files);
    expect(isEntryPoint("dist/index.js", context)).toBe(true);
  });

  it("marks bin as entry point", () => {
    fs.writeFileSync(
      path.join(tmpDir, "package.json"),
      JSON.stringify({ bin: "dist/cli.js" })
    );
    files = ["src/cli.ts", "dist/cli.js"];
    const context = createEntryContext(tmpDir, files);
    expect(isEntryPoint("dist/cli.js", context)).toBe(true);
  });

  it("does not mark regular source files as entry points", () => {
    files = ["src/a.ts", "src/b.ts", "lib/utils.ts"];
    const context = ctx();
    expect(isEntryPoint("src/a.ts", context)).toBe(false);
    expect(isEntryPoint("src/b.ts", context)).toBe(false);
    expect(isEntryPoint("lib/utils.ts", context)).toBe(false);
  });
});

describe("createEntryContext", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "graveyard-ctx-"));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  it("detects Next.js project", () => {
    fs.mkdirSync(path.join(tmpDir, "pages"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "pages/index.tsx"), "");
    const ctx = createEntryContext(tmpDir, ["pages/index.tsx"]);
    expect(ctx.isNextJs).toBe(true);
  });

  it("detects Next.js middleware", () => {
    fs.writeFileSync(path.join(tmpDir, "middleware.ts"), "");
    const ctx = createEntryContext(tmpDir, ["middleware.ts"]);
    expect(ctx.isNextJs).toBe(true);
  });

  it("detects Next.js app directory", () => {
    fs.mkdirSync(path.join(tmpDir, "app"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "app/page.tsx"), "");
    const ctx = createEntryContext(tmpDir, ["app/page.tsx"]);
    expect(ctx.isNextJs).toBe(true);
  });
});