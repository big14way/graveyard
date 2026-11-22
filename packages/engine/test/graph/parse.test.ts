import { describe, expect, it } from "vitest";
import { parseModule } from "../../src/graph/parse.js";

const names = (text: string, file = "a.ts"): string[] => parseModule(file, text).exports.map((e) => e.name);

describe("parseModule: exports", () => {
  it("finds every declaration form", () => {
    const text = [
      "export const a = 1, b = 2;",
      "export let { c, d: [e] } = obj;",
      "export function f() {}",
      "export class G {}",
      "export interface H {}",
      "export type I = string;",
      "export enum J { X }",
      "export namespace K { export const inner = 1; }",
    ].join("\n");
    expect(names(text)).toEqual(["a", "b", "c", "e", "f", "G", "H", "I", "J", "K"]);
  });

  it("names every default export `default`", () => {
    expect(names("export default function foo() {}")).toEqual(["default"]);
    expect(names("export default class {}")).toEqual(["default"]);
    expect(names("export default { a: 1 };")).toEqual(["default"]);
    expect(names("const x = 1;\nexport default x;")).toEqual(["default"]);
  });

  it("records the local binding and span for `export { x as y }`", () => {
    const mod = parseModule("a.ts", "function x() {\n  return 1;\n}\n\nexport { x as y };");
    expect(mod.exports).toEqual([expect.objectContaining({ name: "y", localName: "x", line: 1, deadLines: 3, locallyReferenced: false })]);
  });

  it("maps aliased re-exports to the original name", () => {
    const mod = parseModule("a.ts", 'export { a as z, b } from "./x";\nexport * as ns from "./y";\nexport * from "./w";');
    expect(mod.exports.map((e) => [e.name, e.from])).toEqual([
      ["z", { specifier: "./x", name: "a" }],
      ["b", { specifier: "./x", name: "b" }],
      ["ns", { specifier: "./y", name: "*" }],
    ]);
    expect(mod.starReExports).toEqual(["./w"]);
  });

  it("treats `import x; export { x }` as a re-export", () => {
    const mod = parseModule("a.ts", 'import { a as local } from "./x";\nexport { local as b };');
    expect(mod.exports[0]).toMatchObject({ name: "b", from: { specifier: "./x", name: "a" } });
  });

  it("merges overloads and a const with a type of the same name", () => {
    const text = [
      "export function f(a: string): void;",
      "export function f(a: number): void;",
      "export function f(a: unknown): void {}",
      "export const S = { A: 1 } as const;",
      "export type S = (typeof S)[keyof typeof S];",
    ].join("\n");
    const mod = parseModule("a.ts", text);
    expect(mod.exports.map((e) => [e.name, e.deadLines, e.locallyReferenced])).toEqual([
      ["f", 3, false],
      ["S", 2, false],
    ]);
  });

  it("detects local references but ignores recursion and member names", () => {
    const used = parseModule("a.ts", "export const a = 1;\nconst b = a + 1;\nvoid b;");
    expect(used.exports[0]?.locallyReferenced).toBe(true);
    const recursive = parseModule("a.ts", "export function fact(n: number): number { return n ? n * fact(n - 1) : 1; }");
    expect(recursive.exports[0]?.locallyReferenced).toBe(false);
    const member = parseModule("a.ts", "export const get = 1;\nconst m = new Map();\nm.get(1);\nconst o = { get: 2 };\nvoid o;");
    expect(member.exports[0]?.locallyReferenced).toBe(false);
    const shorthand = parseModule("a.ts", "export const a = 1;\nexport const o = { a };");
    expect(shorthand.exports[0]?.locallyReferenced).toBe(true);
    const typeUse = parseModule("a.ts", "export interface P { x: number }\nexport function f(p: P) { return p; }");
    expect(typeUse.exports[0]?.locallyReferenced).toBe(true);
  });

  it("counts the doc comment in deadLines and reads @public and decorators", () => {
    const mod = parseModule("a.ts", "/**\n * Doc.\n * @public\n */\nexport function f() {}\n\n@Injectable()\nexport class S {}");
    expect(mod.exports[0]).toMatchObject({ name: "f", line: 5, deadLines: 5, publicTag: true, decorated: false });
    expect(mod.exports[1]).toMatchObject({ name: "S", decorated: true, publicTag: false });
  });

  it("parses JSX in .tsx and .js files without errors", () => {
    const tsx = parseModule("a.tsx", 'export const A = () => <div className="x">hi</div>;');
    expect(tsx.hasParseErrors).toBe(false);
    expect(tsx.exports.map((e) => e.name)).toEqual(["A"]);
    expect(parseModule("a.js", "export const A = () => <div />;").hasParseErrors).toBe(false);
    expect(parseModule("a.ts", "const x = <T,>(v: T) => v;\nexport const y = <string>(x as unknown);").hasParseErrors).toBe(false);
  });

  it("flags syntax errors instead of throwing", () => {
    expect(parseModule("a.ts", "export const = ;").hasParseErrors).toBe(true);
  });

  it("detects CommonJS modules", () => {
    expect(parseModule("a.js", "module.exports = { a: 1 };").isCommonJs).toBe(true);
    expect(parseModule("a.js", "exports.a = 1;").isCommonJs).toBe(true);
    expect(parseModule("a.ts", "const x = 1;\nexport = x;").isCommonJs).toBe(true);
    expect(parseModule("a.js", "export const a = 1;").isCommonJs).toBe(false);
  });

  it("ignores exports inside ambient module blocks", () => {
    expect(names('declare module "x" { export const a: number; }\ndeclare global { interface Window { y: 1 } }\nexport {};')).toEqual([]);
  });
});

describe("parseModule: imports", () => {
  it("uses the imported name, not the local alias", () => {
    const mod = parseModule(
      "a.ts",
      'import bar, { a as b, type C } from "./x";\nimport * as ns from "./y";\nimport "./z";\nimport type D from "./w";',
    );
    expect(mod.imports).toEqual([
      { specifier: "./x", names: ["default", "a", "C"], kind: "static" },
      { specifier: "./y", names: "*", kind: "static" },
      { specifier: "./z", names: [], kind: "static" },
      { specifier: "./w", names: ["default"], kind: "static" },
    ]);
  });

  it("turns literal dynamic imports and requires into whole-module edges", () => {
    const mod = parseModule(
      "a.ts",
      'const a = import("./a");\nconst b = require("./b");\nconst c = require.resolve("./c");\nimport d = require("./d");\ntype E = import("./e").E;\nvoid [a, b, c, d];\nexport type { E };',
    );
    expect(mod.imports.map((i) => [i.specifier, i.names])).toEqual([
      ["./d", "*"],
      ["./a", "*"],
      ["./b", "*"],
      ["./c", "*"],
      ["./e", "*"],
    ]);
    expect(mod.dynamicLoads).toEqual([]);
  });

  it("records non-literal dynamic loading with its static prefix", () => {
    const mod = parseModule(
      "a.ts",
      [
        "import(name);",
        "require(`./locales/${lang}.js`);",
        "require('./plugins/' + id);",
        "require(`${root}/x`);",
        "require(`${__dirname}/../data/${name}`);",
        "require(__dirname + '/cmds/' + name);",
        "require(path.join(__dirname, 'handlers', name));",
        "require(path.join(__dirname, name));",
      ].join("\n"),
    );
    expect(mod.dynamicLoads).toEqual([
      {},
      { prefix: "./locales/" },
      { prefix: "./plugins/" },
      {},
      { prefix: "./../data/" },
      { prefix: "./cmds/" },
      { prefix: "./handlers/" },
      {},
    ]);
  });

  it("finds JSDoc import types and triple-slash references", () => {
    const mod = parseModule(
      "a.js",
      '/// <reference path="./globals.d.ts" />\n/** @param {import("./types").Options} o */\nexport function f(o) { return o; }',
    );
    expect(mod.imports).toEqual(
      expect.arrayContaining([
        { specifier: "./types", names: "*", kind: "type" },
        { specifier: "./globals.d.ts", names: "*", kind: "reference" },
      ]),
    );
  });

  it("collects path-like strings, globs and require.context", () => {
    const mod = parseModule(
      "a.ts",
      [
        'new Worker(new URL("./worker.ts", import.meta.url));',
        'const dir = path.join(__dirname, "commands", "all");',
        'const mods = import.meta.glob("./modules/*.ts");',
        'const ctx = require.context("./icons", true);',
        'register("UserService");',
      ].join("\n"),
    );
    expect(mod.pathRefs).toEqual(["./worker.ts", "./commands/all", "./icons"]);
    expect(mod.globs).toEqual(["./modules/*.ts"]);
    expect(mod.contextDirs).toEqual(["./icons"]);
    expect(mod.strings).toContain("UserService");
  });

  it("does not record module specifiers as plain strings", () => {
    const mod = parseModule("a.ts", 'import { a } from "./x";\nexport { b } from "./y";\nconst z = import("./z");\nvoid [a, z];');
    expect(mod.strings).toEqual([]);
    expect(mod.pathRefs).toEqual([]);
  });

  it("reads headers: generated code, shebang and line count", () => {
    expect(parseModule("a.ts", "// @generated by codegen\nexport const a = 1;\n").generated).toBe(true);
    expect(parseModule("a.ts", "/* eslint-disable */\n// DO NOT EDIT\nexport const a = 1;").generated).toBe(true);
    expect(parseModule("a.js", "#!/usr/bin/env node\nconsole.log(1);\n")).toMatchObject({ shebang: true, lineCount: 2 });
    expect(parseModule("a.ts", "export const a = 1;")).toMatchObject({ generated: false, shebang: false, lineCount: 1 });
  });
});
