import { describe, expect, it } from "vitest";
import { collectSourceFiles } from "../../src/graph/collect.js";
import { FileIndex, PackageIndex, loadPackages, mapTargetToSource, resolvePackageEntries } from "../../src/graph/packages.js";
import { type Resolver, createResolver } from "../../src/graph/resolve.js";
import { tempRepo } from "../helpers.js";

async function withResolver(files: Record<string, string>, run: (resolve: Resolver) => void): Promise<void> {
  const repo = await tempRepo(files);
  try {
    const collected = await collectSourceFiles(repo.dir);
    if (!collected.ok) throw new Error(collected.error.message);
    const index = new FileIndex(collected.value);
    const list = loadPackages(repo.dir);
    resolvePackageEntries(list, index);
    run(createResolver(repo.dir, index, new PackageIndex(list)));
  } finally {
    await repo.cleanup();
  }
}

describe("createResolver", () => {
  it("resolves relative specifiers: extensions, index files and .js -> .ts", async () => {
    await withResolver(
      {
        "src/a.ts": "",
        "src/b.tsx": "",
        "src/dir/index.ts": "",
        "src/c.mts": "",
        "src/d.js": "",
        "src/e.ts": "",
        "src/e/index.ts": "",
      },
      (resolve) => {
        expect(resolve("src/a.ts", "./b").files).toEqual(["src/b.tsx"]);
        expect(resolve("src/a.ts", "./b.js").files).toEqual(["src/b.tsx"]);
        expect(resolve("src/a.ts", "./dir").files).toEqual(["src/dir/index.ts"]);
        expect(resolve("src/a.ts", "./dir/").files).toEqual(["src/dir/index.ts"]);
        expect(resolve("src/a.ts", "./c.mjs").files).toEqual(["src/c.mts"]);
        expect(resolve("src/dir/index.ts", "../d").files).toEqual(["src/d.js"]);
        expect(resolve("src/a.ts", "./e").files).toEqual(["src/e.ts"]);
        expect(resolve("src/a.ts", "./d.js?raw").files).toEqual(["src/d.js"]);
        expect(resolve("src/a.ts", "./missing").files).toEqual([]);
        expect(resolve("src/a.ts", "../../outside").files).toEqual([]);
        expect(resolve("src/a.ts", "./style.css").files).toEqual([]);
      },
    );
  });

  it("resolves tsconfig paths and baseUrl, including an extended config", async () => {
    await withResolver(
      {
        "tsconfig.base.json": JSON.stringify({
          compilerOptions: { baseUrl: ".", paths: { "@lib/*": ["src/lib/*"], "@cfg": ["src/config.ts"] } },
        }),
        "tsconfig.json": '{\n  // comments are allowed\n  "extends": "./tsconfig.base.json",\n}',
        "src/lib/util.ts": "",
        "src/config.ts": "",
        "src/app/main.ts": "",
        "apps/web/tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }),
        "apps/web/src/components/Button.tsx": "",
        "apps/web/src/page.tsx": "",
      },
      (resolve) => {
        expect(resolve("src/app/main.ts", "@lib/util").files).toEqual(["src/lib/util.ts"]);
        expect(resolve("src/app/main.ts", "@cfg").files).toEqual(["src/config.ts"]);
        expect(resolve("src/app/main.ts", "src/lib/util").files).toEqual(["src/lib/util.ts"]);
        expect(resolve("apps/web/src/page.tsx", "@/components/Button").files).toEqual(["apps/web/src/components/Button.tsx"]);
      },
    );
  });

  it("resolves workspace packages by name, through main, exports and subpaths", async () => {
    await withResolver(
      {
        "package.json": JSON.stringify({ name: "root", private: true }),
        "packages/core/package.json": JSON.stringify({
          name: "@acme/core",
          main: "./dist/index.js",
          exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" }, "./utils/*": "./dist/utils/*.js" },
        }),
        "packages/core/src/index.ts": "",
        "packages/core/src/utils/math.ts": "",
        "packages/core/src/internal/secret.ts": "",
        "packages/ui/package.json": JSON.stringify({ name: "ui", dependencies: { "@acme/core": "workspace:*", react: "^19" } }),
        "packages/ui/src/app.ts": "",
        "packages/broken/package.json": JSON.stringify({ name: "broken", main: "./compiled/main.js" }),
        "packages/broken/lib/thing.ts": "",
      },
      (resolve) => {
        expect(resolve("packages/ui/src/app.ts", "@acme/core")).toEqual({ files: ["packages/core/src/index.ts"] });
        expect(resolve("packages/ui/src/app.ts", "@acme/core/utils/math").files).toEqual(["packages/core/src/utils/math.ts"]);
        expect(resolve("packages/ui/src/app.ts", "@acme/core/src/internal/secret").files).toEqual(["packages/core/src/internal/secret.ts"]);
        expect(resolve("packages/ui/src/app.ts", "@acme/core/nope")).toEqual({ files: [], opaquePackage: "packages/core" });
        expect(resolve("packages/ui/src/app.ts", "@acme/core/styles.css")).toEqual({ files: [] });
        expect(resolve("packages/ui/src/app.ts", "broken")).toEqual({ files: [], opaquePackage: "packages/broken" });
        expect(resolve("packages/ui/src/app.ts", "react")).toEqual({ files: [] });
        expect(resolve("packages/ui/src/app.ts", "node:fs")).toEqual({ files: [] });
        expect(resolve("packages/ui/src/app.ts", "fs/promises")).toEqual({ files: [] });
      },
    );
  });

  it("falls back to common aliases and path suffixes for unknown bare specifiers", async () => {
    await withResolver(
      {
        "package.json": JSON.stringify({ name: "app", dependencies: { lodash: "^4" } }),
        "src/components/Button.jsx": "",
        "src/utils/index.js": "",
        "src/pages/Home.jsx": "",
        "index.html": "",
      },
      (resolve) => {
        expect(resolve("src/pages/Home.jsx", "@/components/Button").files).toEqual(["src/components/Button.jsx"]);
        expect(resolve("src/pages/Home.jsx", "~/utils").files).toEqual(["src/utils/index.js"]);
        expect(resolve("src/pages/Home.jsx", "components/Button").files).toEqual(["src/components/Button.jsx"]);
        expect(resolve("src/pages/Home.jsx", "app/components/Button").files).toEqual(["src/components/Button.jsx"]);
        expect(resolve("src/pages/Home.jsx", "lodash/fp").files).toEqual([]);
        expect(resolve("index.html", "/src/pages/Home.jsx").files).toEqual(["src/pages/Home.jsx"]);
      },
    );
  });
});

describe("mapTargetToSource", () => {
  const index = new FileIndex(["pkg/src/index.ts", "pkg/src/cli.ts", "pkg/src/utils/a.ts", "pkg/src/utils/b.ts", "pkg/bin.js", "index.js"]);
  it("maps build output back to source", () => {
    expect(mapTargetToSource("pkg", "./dist/index.js", index)).toEqual(["pkg/src/index.ts"]);
    expect(mapTargetToSource("pkg", "./dist/esm/index.mjs", index)).toEqual(["pkg/src/index.ts"]);
    expect(mapTargetToSource("pkg", "dist/types/cli.d.ts", index)).toEqual(["pkg/src/cli.ts"]);
    expect(mapTargetToSource("pkg", "./bin.js", index)).toEqual(["pkg/bin.js"]);
    expect(mapTargetToSource("pkg", "./src/index.ts", index)).toEqual(["pkg/src/index.ts"]);
    expect(mapTargetToSource("", "index.js", index)).toEqual(["index.js"]);
    expect(mapTargetToSource("pkg", "./dist/missing.js", index)).toEqual([]);
  });
  it("expands wildcard targets", () => {
    expect(mapTargetToSource("pkg", "./dist/utils/*.js", index)).toEqual(["pkg/src/utils/a.ts", "pkg/src/utils/b.ts"]);
  });
});
