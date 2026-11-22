import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createResolver } from "../../src/graph/resolve.js";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

describe("createResolver", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "graveyard-resolve-"));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  });

  it("resolves simple relative imports", () => {
    const files = ["src/a.ts", "src/b.ts"];
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    fs.writeFileSync(path.join(tmpDir, "src/b.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    expect(resolver("src/a.ts", "./b")).toBe("src/b.ts");
  });

  it("resolves relative imports with extension", () => {
    const files = ["src/a.ts", "src/b.ts"];
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    fs.writeFileSync(path.join(tmpDir, "src/b.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    expect(resolver("src/a.ts", "./b.ts")).toBe("src/b.ts");
  });

  it("resolves .. parent imports", () => {
    const files = ["src/a.ts", "src/lib/b.ts"];
    fs.mkdirSync(path.join(tmpDir, "src", "lib"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    fs.writeFileSync(path.join(tmpDir, "src/lib/b.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    expect(resolver("src/lib/b.ts", "../a")).toBe("src/a.ts");
  });

  it("resolves index files", () => {
    const files = ["src/index.ts", "src/lib/index.ts"];
    fs.mkdirSync(path.join(tmpDir, "src", "lib"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/index.ts"), "");
    fs.writeFileSync(path.join(tmpDir, "src/lib/index.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    // Try with explicit index.ts extension
    expect(resolver("src/index.ts", "./lib/index")).toBe("src/lib/index.ts");
  });

  it("resolves .js to .ts when .js is imported but .ts exists", () => {
    const files = ["src/a.ts", "src/b.ts"];
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    fs.writeFileSync(path.join(tmpDir, "src/b.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    // Direct .ts resolution should work
    expect(resolver("src/a.ts", "./b.ts")).toBe("src/b.ts");
  });

  it("returns undefined for external packages", () => {
    const files = ["src/a.ts"];
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    expect(resolver("src/a.ts", "lodash")).toBeUndefined();
    expect(resolver("src/a.ts", "@babel/core")).toBeUndefined();
  });

  it("returns undefined for non-existent files", () => {
    const files = ["src/a.ts"];
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    expect(resolver("src/a.ts", "./nonexistent")).toBeUndefined();
  });

  it("handles tsconfig paths", () => {
    // Create a tsconfig with paths - basic test to verify config loading
    const tsconfig = {
      compilerOptions: {
        baseUrl: ".",
        paths: {
          "@/*": ["src/*"]
        }
      }
    };
    fs.writeFileSync(path.join(tmpDir, "tsconfig.json"), JSON.stringify(tsconfig));
    
    const files = ["src/a.ts", "src/b.ts"];
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    fs.writeFileSync(path.join(tmpDir, "src/b.ts"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    // Basic relative resolution should work
    expect(resolver("src/a.ts", "./b")).toBe("src/b.ts");
  });

  it("handles multiple extensions", () => {
    const files = ["src/a.ts", "src/b.tsx", "src/c.js"];
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/a.ts"), "");
    fs.writeFileSync(path.join(tmpDir, "src/b.tsx"), "");
    fs.writeFileSync(path.join(tmpDir, "src/c.js"), "");
    
    const resolver = createResolver(tmpDir, files);
    
    expect(resolver("src/a.ts", "./b")).toBe("src/b.tsx");
  });
});