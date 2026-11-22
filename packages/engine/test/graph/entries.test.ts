import { describe, expect, it } from "vitest";
import { entryReason, looksLikeEntryName } from "../../src/graph/entries.js";
import { FileIndex, PackageIndex, type PackageInfo, resolvePackageEntries } from "../../src/graph/packages.js";

function pkg(dir: string, patch: Partial<PackageInfo> = {}): PackageInfo {
  return {
    dir,
    name: undefined,
    declaresEntry: (patch.entryTargets?.length ?? 0) > 0,
    entryTargets: [],
    rootTargets: [],
    exportsField: undefined,
    scriptTargets: [],
    deps: new Set(),
    entries: [],
    ...patch,
  };
}

function reasons(files: string[], packages: PackageInfo[]): Record<string, string | undefined> {
  resolvePackageEntries(packages, new FileIndex(files));
  const index = new PackageIndex(packages);
  return Object.fromEntries(files.map((f) => [f, entryReason(f, index)]));
}

describe("entryReason", () => {
  it("applies the convention rules from the safe-deletion steering file", () => {
    const files = [
      "src/a.test.ts",
      "src/a.spec.tsx",
      "src/__tests__/helper.ts",
      "src/__mocks__/fs.ts",
      "test/fixtures/sample.js",
      "src/Button.stories.tsx",
      "vite.config.ts",
      "tailwind.config.js",
      "jest.setup.ts",
      ".eslintrc.cjs",
      ".storybook/preview.ts",
      "src/types/global.d.ts",
      "scripts/release.mjs",
      "docs/sidebar.js",
      "src/app.ts",
      "src/utils/format.ts",
      "src/contest/entry.ts",
    ];
    const got = reasons(files, [pkg("")]);
    for (const file of files.slice(0, 14)) expect(got[file], file).toBeTypeOf("string");
    for (const file of files.slice(14)) expect(got[file], file).toBeUndefined();
  });

  it("treats manifest entries and script targets as entry points", () => {
    const files = ["src/index.ts", "src/cli.ts", "src/extra.ts", "src/tool.ts", "src/other.ts"];
    const got = reasons(files, [
      pkg("", {
        entryTargets: ["./dist/index.js", "./dist/cli.js", "./dist/extra.js"],
        scriptTargets: ["src/tool.ts"],
      }),
    ]);
    expect(got).toEqual({
      "src/index.ts": "package entry point or script",
      "src/cli.ts": "package entry point or script",
      "src/extra.ts": "package entry point or script",
      "src/tool.ts": "package entry point or script",
      "src/other.ts": undefined,
    });
  });

  it("applies framework rules only when the framework is a dependency", () => {
    const files = [
      "apps/web/app/page.tsx",
      "apps/web/app/blog/[slug]/layout.tsx",
      "apps/web/app/api/items/route.ts",
      "apps/web/app/components/card.tsx",
      "apps/web/pages/index.tsx",
      "apps/web/middleware.ts",
      "apps/api/pages/list.ts",
      "apps/api/app/page.tsx",
    ];
    const got = reasons(files, [
      pkg(""),
      pkg("apps/web", { deps: new Set(["next", "react"]) }),
      pkg("apps/api", { deps: new Set(["express"]) }),
    ]);
    expect(got["apps/web/app/page.tsx"]).toBe("Next.js app router file");
    expect(got["apps/web/app/blog/[slug]/layout.tsx"]).toBe("Next.js app router file");
    expect(got["apps/web/app/api/items/route.ts"]).toBe("Next.js app router file");
    expect(got["apps/web/app/components/card.tsx"]).toBeUndefined();
    expect(got["apps/web/pages/index.tsx"]).toBe("Next.js page");
    expect(got["apps/web/middleware.ts"]).toBe("Next.js convention file");
    expect(got["apps/api/pages/list.ts"]).toBeUndefined();
    expect(got["apps/api/app/page.tsx"]).toBeUndefined();
  });

  it("knows other file-system routers", () => {
    const got = reasons(
      ["src/routes/+page.ts", "src/hooks.server.ts", "src/lib/x.ts"],
      [pkg("", { deps: new Set(["@sveltejs/kit"]) })],
    );
    expect(got["src/routes/+page.ts"]).toBe("SvelteKit convention file");
    expect(got["src/hooks.server.ts"]).toBe("SvelteKit convention file");
    expect(got["src/lib/x.ts"]).toBeUndefined();
  });
});

describe("looksLikeEntryName", () => {
  it("recognises names that are usually started directly", () => {
    expect(["src/index.ts", "server.js", "src/main.tsx", "worker.ts", "src/app.module.ts"].map(looksLikeEntryName)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(["src/format.ts", "src/application.ts", "src/indexer.ts"].map(looksLikeEntryName)).toEqual([false, false, false]);
  });
});
