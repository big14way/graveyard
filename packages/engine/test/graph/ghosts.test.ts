import { describe, expect, it } from "vitest";
import { analyseGhosts, ghostsOf } from "../helpers.js";

const app = JSON.stringify({ name: "app", private: true, scripts: { start: "tsx src/main.ts" } });

describe("findGhosts: dead exports", () => {
  it("reports exports nothing imports, with evidence (Requirements 2.2, 2.6)", async () => {
    const { findings } = await analyseGhosts({
      "package.json": app,
      "src/main.ts": 'import { used } from "./lib";\nused();',
      "src/lib.ts": "export function used() {}\n\n/** Old. */\nexport function unused() {\n  return 1;\n}\n",
    });
    expect(findings).toEqual([
      {
        kind: "ghost",
        subtype: "export",
        path: "src/lib.ts",
        line: 4,
        symbol: "unused",
        lastModified: "",
        reason: "Exported but never imported by any module, and not referenced inside its own file.",
        confidence: "certain",
        deadLines: 4,
      },
    ]);
  });

  it("matches default, aliased, namespace and type-only imports to the right export", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": [
          'import Thing, { a as renamed, type T } from "./lib";',
          'import * as all from "./whole";',
          "void [Thing, renamed, all]; let t: T; void t;",
        ].join("\n"),
        "src/lib.ts":
          "export default function Named() {}\nexport const a = 1;\nexport const b = 2;\nexport type T = 1;\nexport type U = 2;",
        "src/whole.ts": "export const x = 1;\nexport const y = 2;",
      }),
    ).toEqual(["src/lib.ts#b certain", "src/lib.ts#U certain"]);
  });

  it("reports an unused default export of a file that is otherwise used", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": 'import { a } from "./lib";\nvoid a;',
        "src/lib.ts": "export const a = 1;\nexport default class Old {}",
      }),
    ).toEqual(["src/lib.ts#default certain"]);
  });

  it("does not report exports that are still used inside their own file", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": 'import { run } from "./lib";\nrun();',
        "src/lib.ts":
          "export const LIMIT = 5;\nexport interface Options { n: number }\nexport function run(o: Options = { n: LIMIT }) { return o; }",
      }),
    ).toEqual([]);
  });

  it("follows re-exports through barrels to the original declaration", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": 'import { a, renamed, ns } from "./barrel";\nvoid [a, renamed, ns];',
        "src/barrel.ts": 'export * from "./one";\nexport { c as renamed, d } from "./two";\nexport * as ns from "./three";',
        "src/one.ts": "export const a = 1;\nexport const b = 2;",
        "src/two.ts": "export const c = 1;\nexport const d = 2;\nexport const e = 3;",
        "src/three.ts": "export const f = 1;",
      }),
    ).toEqual(["src/one.ts#b certain", "src/two.ts#d certain", "src/two.ts#e certain"]);
  });

  it("treats everything behind an entry barrel as public", async () => {
    expect(
      await ghostsOf({
        "package.json": JSON.stringify({ name: "lib", main: "./dist/index.js", types: "./dist/index.d.ts" }),
        "src/index.ts": 'export * from "./api";\nexport { helper } from "./helpers";',
        "src/api.ts": "export const a = 1;\nexport const b = 2;",
        "src/helpers.ts": "export const helper = 1;\nexport const internalOnly = 2;",
      }),
    ).toEqual(["src/helpers.ts#internalOnly certain"]);
  });

  it("marks every export used for literal dynamic imports, require and import types", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts":
          'const lazy = () => import("./lazy");\nconst legacy = require("./legacy");\ntype O = import("./types").Options;\nlet o: O; void [lazy, legacy, o];',
        "src/lazy.ts": "export const a = 1;\nexport default 2;",
        "src/legacy.ts": "export const b = 1;",
        "src/types.ts": "export interface Options {}\nexport interface Other {}",
      }),
    ).toEqual([]);
  });

  it("never reports individual exports of CommonJS modules or @public symbols", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": 'import { a } from "./esm";\nimport "./cjs";\nvoid a;',
        "src/esm.ts": "export const a = 1;\n/** @public */\nexport const api = 2;",
        "src/cjs.js": "exports.one = 1;\nmodule.exports.two = 2;",
      }),
    ).toEqual([]);
  });

  it("reports a binding once when it is exported under several names", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": 'import { kept } from "./lib";\nimport "./other";\nvoid kept;',
        "src/lib.ts": "const impl = 1;\nexport { impl as kept, impl as alsoKept };",
        "src/other.ts": "function gone() {}\nexport { gone, gone as goneToo };\nexport default gone;",
      }),
    ).toEqual(["src/other.ts#gone certain"]);
  });

  it("uses tsconfig paths and workspace package names when matching imports", async () => {
    expect(
      await ghostsOf({
        "package.json": JSON.stringify({ name: "root", private: true }),
        "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@shared/*": ["packages/shared/src/*"] } } }),
        "packages/shared/package.json": JSON.stringify({ name: "@acme/shared", main: "dist/index.js" }),
        "packages/shared/src/index.ts": 'export { a } from "./a";',
        "packages/shared/src/a.ts": "export const a = 1;\nexport const viaAlias = 2;\nexport const dead = 3;",
        "apps/web/package.json": JSON.stringify({ name: "web", scripts: { dev: "tsx src/main.ts" } }),
        "apps/web/src/main.ts": 'import { a } from "@acme/shared";\nimport { viaAlias } from "@shared/a";\nvoid [a, viaAlias];',
      }),
    ).toEqual(["packages/shared/src/a.ts#dead certain"]);
  });
});

describe("findGhosts: unused files", () => {
  it("reports a file nothing references (Requirement 2.3)", async () => {
    const { findings } = await analyseGhosts({
      "package.json": app,
      "src/main.ts": 'import "./used";',
      "src/used.ts": "export {};",
      "src/orphan.ts": "export const a = 1;\nexport const b = 2;\n",
    });
    expect(findings).toEqual([
      {
        kind: "ghost",
        subtype: "file",
        path: "src/orphan.ts",
        line: 1,
        lastModified: "",
        reason: "No module imports this file and it matches no entry-point rule.",
        confidence: "certain",
        deadLines: 2,
      },
    ]);
  });

  it("never reports entry points or their exports (Requirement 2.4)", async () => {
    expect(
      await ghostsOf({
        "package.json": JSON.stringify({
          name: "pkg",
          main: "dist/index.js",
          bin: { tool: "./dist/cli.js" },
          dependencies: { next: "15" },
        }),
        "src/index.ts": "export const api = 1;",
        "src/cli.ts": "#!/usr/bin/env node\nexport const run = 1;",
        "src/thing.test.ts": "export const helper = 1;",
        "test/fixtures/sample.ts": "export const fixture = 1;",
        "vitest.config.ts": "export default {};",
        "src/generated.ts": "// @generated\nexport const gen = 1;",
        "src/env.d.ts": "export type Env = string;",
        "app/page.tsx": "export default function Page() { return null; }\nexport const metadata = {};",
        "pages/api/hello.ts": "export default function handler() {}",
        "scripts/seed.ts": "export const seed = 1;",
        "tools/run.js": "#!/usr/bin/env node\nconsole.log(1);",
      }),
    ).toEqual([]);
  });

  it("counts imports from Vue, Svelte, Astro, MDX and HTML files", async () => {
    expect(
      await ghostsOf({
        "package.json": JSON.stringify({ name: "site", private: true }),
        "index.html": '<script type="module" src="/src/boot.ts"></script>',
        "src/boot.ts": "export {};",
        "src/App.vue": '<script setup lang="ts">\nimport { useThing } from "./composables/thing";\n</script>',
        "src/composables/thing.ts": "export const useThing = 1;\nexport const other = 2;",
        "src/Card.svelte": '<script>import helper from "./svelte-helper.js";</script>',
        "src/svelte-helper.ts": "export default 1;",
        "src/post.mdx": 'import { Chart } from "./chart"\n\n# Hi',
        "src/chart.tsx": "export const Chart = () => null;",
        "src/lonely.ts": "export const x = 1;",
      }),
    ).toEqual(["src/lonely.ts certain"]);
  });

  it("reads committed scripts in build/ and vendor/ as importers but never reports them", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": 'import { a } from "./lib";\nvoid a;',
        "src/lib.ts": "export const a = 1;\nexport const usedByBuild = 2;\nexport const dead = 3;",
        "build/gen-readme.ts": 'import { usedByBuild } from "../src/lib";\nvoid usedByBuild;\nexport const unused = 1;',
        "vendor/thing.js": "export const v = 1;",
      }),
    ).toEqual(["src/lib.ts#dead certain"]);
  });

  it("counts files referenced by path strings, globs and require.context", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": [
          'new Worker(new URL("./worker.ts", import.meta.url));',
          'const pages = import.meta.glob("./pages/*.tsx");',
          'const icons = require.context("./icons", true);',
          'jest.mock("./mocked");',
          "void [pages, icons];",
        ].join("\n"),
        "src/worker.ts": "export {};",
        "src/pages/home.tsx": "export default 1;",
        "src/pages/nested/deep.tsx": "export default 1;",
        "src/icons/a.ts": "export default 1;",
        "src/mocked.ts": "export const m = 1;",
      }),
    ).toEqual(["src/pages/nested/deep.tsx certain"]);
  });
});

describe("findGhosts: confidence downgrades (Requirement 2.5)", () => {
  const base = {
    "package.json": app,
    "src/main.ts": 'import { a } from "./lib";\nvoid a;',
    "src/lib.ts": "export const a = 1;\nexport const dead = 2;",
    "src/orphan.ts": "export const o = 1;",
  };

  it("is certain without any downgrade", async () => {
    expect(await ghostsOf(base)).toEqual(["src/lib.ts#dead certain", "src/orphan.ts certain"]);
  });

  it("downgrades the whole package for a non-literal import() or require()", async () => {
    const { findings } = await analyseGhosts({ ...base, "src/loader.ts": "export const load = (n: string) => import(n);" });
    expect(findings.map((f) => [f.path, f.symbol, f.confidence])).toEqual([
      ["src/lib.ts", "dead", "uncertain"],
      ["src/loader.ts", undefined, "uncertain"],
      ["src/orphan.ts", undefined, "uncertain"],
    ]);
    expect(findings[0]?.reason).toBe("Exported but never imported by any module; src/loader.ts loads modules by a computed path.");
  });

  it("limits a dynamic load with a static prefix to that directory", async () => {
    expect(
      await ghostsOf({
        ...base,
        "src/main.ts": 'import { a } from "./lib";\nvoid a;\nexport const t = (l: string) => import(`./locales/${l}.ts`);',
        "src/locales/en.ts": "export default {};",
        "src/locales/fr.ts": "export default {};",
      }),
    ).toEqual(["src/lib.ts#dead certain", "src/locales/en.ts uncertain", "src/locales/fr.ts uncertain", "src/orphan.ts certain"]);
  });

  it("keeps a dynamic load in one workspace package from downgrading another", async () => {
    expect(
      await ghostsOf({
        "package.json": JSON.stringify({ name: "root", private: true }),
        "packages/a/package.json": JSON.stringify({ name: "a", scripts: { start: "node src/main.js" } }),
        "packages/a/src/main.js": "export const load = (n) => require(n);",
        "packages/a/src/orphan.js": "export const x = 1;",
        "packages/b/package.json": JSON.stringify({ name: "b", scripts: { start: "node src/main.js" } }),
        "packages/b/src/main.js": "export {};",
        "packages/b/src/orphan.js": "export const y = 1;",
      }),
    ).toEqual(["packages/a/src/orphan.js uncertain", "packages/b/src/orphan.js certain"]);
  });

  it("ignores computed paths in scripts, tests and configs unless they point into a directory", async () => {
    expect(
      await ghostsOf({
        ...base,
        "scripts/release.js": "const pkg = require(process.argv[2]);\nvoid pkg;",
        "src/lib.test.ts": "export const load = (n: string) => import(n);",
        "vite.config.ts": 'import path from "node:path";\nexport default { alias: { "@": path.resolve(__dirname, "src") } };',
        "scripts/locales.js": "const load = (l) => require(`${__dirname}/../src/locales/${l}`);\nvoid load;",
        "src/locales/en.ts": "export default {};",
      }),
    ).toEqual(["src/lib.ts#dead certain", "src/locales/en.ts uncertain", "src/orphan.ts certain"]);
  });

  it("treats a directory path built in product code as loaded by convention", async () => {
    expect(
      await ghostsOf({
        ...base,
        "src/main.ts":
          'import path from "node:path";\nimport { a } from "./lib";\nimport { b } from "./commands/used";\nloadAll(path.join(__dirname, "commands"));\nvoid [a, b];',
        "src/commands/deploy.ts": "export const run = 1;",
        "src/commands/used.ts": "export const b = 1;\nexport const extra = 2;",
      }),
    ).toEqual([
      "src/commands/deploy.ts uncertain",
      "src/commands/used.ts#extra certain",
      "src/lib.ts#dead certain",
      "src/orphan.ts certain",
    ]);
  });

  it("downgrades a symbol whose name appears as a string, and decorated classes", async () => {
    expect(
      await ghostsOf({
        "package.json": app,
        "src/main.ts": 'import { a } from "./lib";\nvoid a;\nregistry.get("PluginA");',
        "src/lib.ts": "export const a = 1;\nexport class PluginA {}\n@Entity()\nexport class User {}\nexport class Plain {}",
      }),
    ).toEqual(["src/lib.ts#PluginA uncertain", "src/lib.ts#User uncertain", "src/lib.ts#Plain certain"]);
  });

  it("downgrades files mentioned in config, matching a loader glob, or named like an entry", async () => {
    const { findings } = await analyseGhosts({
      "package.json": app,
      "serverless.yml": "functions:\n  hello:\n    handler: src/handlers/hello.main\n",
      Dockerfile: 'CMD ["node", "dist/jobs/nightly.js"]',
      "src/main.ts": 'export const entities = ["src/**/*.entity.ts"];',
      "src/handlers/hello.ts": "export const main = 1;",
      "src/jobs/nightly.ts": "export const run = 1;",
      "src/user.entity.ts": "export class User {}",
      "src/server.ts": "export const s = 1;",
      "src/no-exports.ts": "console.log(1);",
      "src/plain.ts": "export const p = 1;",
    });
    expect(findings.map((f) => [f.path, f.confidence, f.reason])).toEqual([
      ["src/handlers/hello.ts", "uncertain", "No module imports this file, but its path is mentioned in serverless.yml."],
      ["src/jobs/nightly.ts", "uncertain", "No module imports this file, but its path is mentioned in Dockerfile."],
      [
        "src/no-exports.ts",
        "uncertain",
        "No module imports this file, but it exports nothing, so it may be a script that is run directly.",
      ],
      ["src/plain.ts", "certain", "No module imports this file and it matches no entry-point rule."],
      ["src/server.ts", "uncertain", "No module imports this file, but its name suggests it is started directly."],
      ["src/user.entity.ts", "uncertain", "No module imports this file, but src/main.ts loads *.entity.* files by pattern."],
    ]);
  });

  it("downgrades when a workspace import cannot be resolved or the package entry is unknown", async () => {
    expect(
      await ghostsOf({
        "package.json": JSON.stringify({ name: "root", private: true }),
        "packages/core/package.json": JSON.stringify({ name: "core", main: "./compiled/bundle.js" }),
        "packages/core/lib/a.ts": "export const a = 1;",
        "packages/core/lib/b.ts": 'import { a } from "./a";\nexport const b = a;\nexport const c = 2;',
        "packages/app/package.json": JSON.stringify({ name: "app", scripts: { start: "tsx main.ts" } }),
        "packages/app/main.ts": 'import x from "core/unknown/path";\nvoid x;',
        "packages/app/orphan.ts": "export const z = 1;",
      }),
    ).toEqual(["packages/app/orphan.ts certain", "packages/core/lib/b.ts uncertain"]);
  });

  it("is uncertain about unused files in a package with no known entry point", async () => {
    expect(
      await ghostsOf({
        "package.json": JSON.stringify({ name: "root", private: true }),
        "packages/experiments/package.json": JSON.stringify({ name: "experiments", scripts: { bundle: "rollup --input" } }),
        "packages/experiments/case-a.ts": "export const schema = 1;",
        "packages/experiments/rollup.config.js": "export default {};",
        "packages/cra/package.json": JSON.stringify({ name: "cra", dependencies: { "react-scripts": "5" } }),
        "packages/cra/src/index.tsx": 'import "./App";',
        "packages/cra/src/App.tsx": "export {};",
        "packages/cra/src/Old.tsx": "export const Old = 1;",
        "loose/file.ts": "export const x = 1;",
      }),
    ).toEqual(["loose/file.ts uncertain", "packages/cra/src/Old.tsx certain", "packages/experiments/case-a.ts uncertain"]);
  });

  it("skips files with syntax errors and warns", async () => {
    const { findings, warnings } = await analyseGhosts({
      "package.json": app,
      "src/main.ts": 'import "./broken";',
      "src/broken.ts": "export const = ;\nexport const dead = 1;",
      "src/alone-broken.ts": "export const = ;",
    });
    expect(findings).toEqual([]);
    expect(warnings).toEqual(["2 files could not be parsed (src/alone-broken.ts, src/broken.ts); their exports are treated as used."]);
  });
});
