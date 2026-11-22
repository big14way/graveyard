import fs from "node:fs";
import path from "node:path";
import fg from "fast-glob";
import { EXCLUDE_GLOBS, SOURCE_EXTENSIONS } from "./collect.js";

const posix = path.posix;

/** Strips a JS/TS (or declaration) extension from a path. */
export function stripSourceExt(p: string): string {
  return p.replace(/(\.d)?\.[cm]?[jt]sx?$/, "");
}

/** Fast lookups over the collected source files: exact files, directories and module-style resolution. */
export class FileIndex {
  readonly files: Set<string>;
  readonly dirs = new Set<string>();
  /** For each path suffix of two or more segments (without extension): the files that end with it. */
  private readonly bySuffix = new Map<string, string[]>();

  constructor(readonly list: readonly string[]) {
    this.files = new Set(list);
    for (const file of list) {
      let d = posix.dirname(file);
      while (d !== "." && !this.dirs.has(d)) {
        this.dirs.add(d);
        d = posix.dirname(d);
      }
      const segments = stripSourceExt(file).split("/");
      for (let i = 1; i <= segments.length - 2; i++) {
        const suffix = segments.slice(i).join("/");
        const bucket = this.bySuffix.get(suffix);
        if (bucket) bucket.push(file);
        else this.bySuffix.set(suffix, [file]);
      }
    }
  }

  /**
   * Resolve a repo-relative path the way a bundler would: exact file, `.js` -> `.ts` style
   * extension swaps, an added extension, or a directory index.
   */
  lookup(base: string): string | undefined {
    let p = posix.normalize(base);
    if (p.startsWith("./")) p = p.slice(2);
    if (p === "." || p === "") p = "";
    if (p.startsWith("../") || p === "..") return undefined;
    if (p.endsWith("/")) p = p.slice(0, -1);

    if (this.files.has(p)) return p;
    const swap = /\.([cm]?)jsx?$/.exec(p);
    if (swap) {
      const stem = p.slice(0, swap.index);
      for (const ext of [`.${swap[1]}ts`, `.${swap[1]}tsx`, ".ts", ".tsx"]) {
        if (this.files.has(stem + ext)) return stem + ext;
      }
    }
    if (p !== "") {
      for (const ext of SOURCE_EXTENSIONS) {
        if (this.files.has(`${p}.${ext}`)) return `${p}.${ext}`;
      }
    }
    if (p === "" || this.dirs.has(p)) {
      const prefix = p === "" ? "" : `${p}/`;
      for (const ext of SOURCE_EXTENSIONS) {
        if (this.files.has(`${prefix}index.${ext}`)) return `${prefix}index.${ext}`;
      }
    }
    return undefined;
  }

  /** Files whose path (without extension) ends with the given multi-segment suffix. */
  withSuffix(suffix: string): readonly string[] {
    return this.bySuffix.get(stripSourceExt(suffix)) ?? [];
  }

  /** Files inside a directory, recursively. */
  under(dir: string): string[] {
    if (dir === "" || dir === ".") return [...this.list];
    const prefix = dir.endsWith("/") ? dir : `${dir}/`;
    return this.list.filter((f) => f.startsWith(prefix));
  }
}

export interface PackageInfo {
  /** Repo-relative directory of the package.json ("" for the repository root). */
  dir: string;
  name: string | undefined;
  /** True when the package declares main/module/exports/bin/types. */
  declaresEntry: boolean;
  /** Raw entry targets from the manifest, relative to the package directory. */
  entryTargets: string[];
  /** The subset of entry targets that a bare `import "<name>"` resolves to. */
  rootTargets: string[];
  /** The raw `exports` field, used to resolve subpath imports of workspace packages. */
  exportsField: unknown;
  /** Paths of JS/TS files named in `scripts`. */
  scriptTargets: string[];
  /** Every dependency name, of any kind. */
  deps: Set<string>;
  /** Source files the entry targets were mapped to (filled by `resolvePackageEntries`). */
  entries: string[];
}

const ENTRY_FIELDS = [
  "source",
  "main",
  "module",
  "browser",
  "types",
  "typings",
  "react-native",
  "unpkg",
  "jsdelivr",
  "esnext",
  "jsnext:main",
] as const;

const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
}

const SCRIPT_FILE = /(?:^|[\s"'=(])((?:\.{0,2}\/)?[\w@.\-/]+\.[cm]?[jt]sx?)(?=$|[\s"');&|])/g;

/** Read every package.json in the checkout (outside dependency and build directories). */
export function loadPackages(dir: string): PackageInfo[] {
  const manifests = fg
    .sync("**/package.json", {
      cwd: dir,
      ignore: EXCLUDE_GLOBS,
      onlyFiles: true,
      dot: false,
      followSymbolicLinks: false,
    })
    .sort();
  const packages: PackageInfo[] = [];
  for (const manifest of manifests) {
    let json: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, manifest), "utf8"));
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      json = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const entryTargets: string[] = [];
    for (const field of ENTRY_FIELDS) collectStrings(json[field], entryTargets);
    const rootTargets = [...entryTargets];
    const exportsField = json["exports"];
    if (exportsField !== null && typeof exportsField === "object" && !Array.isArray(exportsField)) {
      const keys = Object.keys(exportsField);
      if (keys.some((k) => k.startsWith("."))) collectStrings((exportsField as Record<string, unknown>)["."], rootTargets);
      else collectStrings(exportsField, rootTargets);
    } else {
      collectStrings(exportsField, rootTargets);
    }
    collectStrings(json["bin"], entryTargets);
    collectStrings(exportsField, entryTargets);

    const scriptTargets: string[] = [];
    const scripts: string[] = [];
    collectStrings(json["scripts"], scripts);
    for (const script of scripts) {
      for (const match of script.matchAll(SCRIPT_FILE)) {
        if (match[1] !== undefined) scriptTargets.push(match[1]);
      }
    }

    const deps = new Set<string>();
    for (const field of DEP_FIELDS) {
      const block = json[field];
      if (block !== null && typeof block === "object") {
        for (const name of Object.keys(block)) deps.add(name);
      }
    }

    const pkgDir = posix.dirname(manifest);
    packages.push({
      dir: pkgDir === "." ? "" : pkgDir,
      name: typeof json["name"] === "string" ? json["name"] : undefined,
      declaresEntry: entryTargets.length > 0,
      entryTargets: entryTargets.filter((t) => !/^[a-z]+:\/\//i.test(t)),
      rootTargets,
      exportsField,
      scriptTargets,
      deps,
      entries: [],
    });
  }
  return packages;
}

const SOURCE_DIRS = ["src", "source", "lib"];
const BUILD_SUBDIRS = new Set(["cjs", "esm", "es", "lib", "types", "umd", "module", "commonjs", "node", "browser", "default", "src"]);

export function joinDir(dir: string, rel: string): string {
  const joined = posix.normalize(dir === "" ? rel : `${dir}/${rel}`);
  return joined.startsWith("./") ? joined.slice(2) : joined;
}

/**
 * Map a manifest target such as `./dist/index.js` to the source file it is built from,
 * for example `src/index.ts`. Returns every match for wildcard targets.
 */
export function mapTargetToSource(pkgDir: string, target: string, index: FileIndex): string[] {
  const rel = posix.normalize(target.replace(/^\.\//, ""));
  if (rel.startsWith("../") || rel === "." || rel === "") {
    if (rel === "." || rel === "") {
      const hit = index.lookup(pkgDir === "" ? "index" : pkgDir);
      return hit === undefined ? [] : [hit];
    }
    return [];
  }
  const segments = stripSourceExt(rel).split("/");
  const variants: string[][] = [segments];
  if (segments.length > 1) {
    // The first directory is build output under some name (dist, lib, distribution, ...):
    // look for the same path under the usual source directories.
    const rest = segments.slice(1);
    for (const sourceDir of SOURCE_DIRS) variants.push([sourceDir, ...rest]);
    variants.push(rest);
    if (segments.length > 2 && BUILD_SUBDIRS.has(segments[1] ?? "")) {
      for (const sourceDir of SOURCE_DIRS) variants.push([sourceDir, ...segments.slice(2)]);
      variants.push(segments.slice(2));
    }
  }

  if (rel.includes("*")) {
    const hits = new Set<string>();
    for (const variant of variants) {
      const pattern = joinDir(pkgDir, variant.join("/"))
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");
      const re = new RegExp(`^${pattern}(?:/index)?$`);
      for (const file of index.list) if (re.test(stripSourceExt(file))) hits.add(file);
    }
    return [...hits].sort();
  }

  const exact = index.lookup(joinDir(pkgDir, rel));
  if (exact !== undefined) return [exact];
  for (const variant of variants) {
    const hit = index.lookup(joinDir(pkgDir, variant.join("/")));
    if (hit !== undefined) return [hit];
  }
  return [];
}

/** Fill `entries` on every package from its manifest targets and scripts. */
export function resolvePackageEntries(packages: PackageInfo[], index: FileIndex): void {
  for (const pkg of packages) {
    const entries = new Set<string>();
    for (const target of [...pkg.entryTargets, ...pkg.scriptTargets]) {
      for (const file of mapTargetToSource(pkg.dir, target, index)) entries.add(file);
    }
    if (entries.size === 0) {
      // No declared entry: fall back to the conventional ones, if they exist.
      for (const guess of ["src/index", "src/main", "index", "main"]) {
        const base = joinDir(pkg.dir, guess);
        const hit = index.lookup(base);
        if (hit !== undefined && stripSourceExt(hit) === base) entries.add(hit);
      }
    }
    pkg.entries = [...entries].sort();
  }
}

/** Finds the package that owns a file: the nearest package.json at or above it. */
export class PackageIndex {
  private readonly byDir = new Map<string, PackageInfo>();
  readonly byName = new Map<string, PackageInfo>();
  readonly allDeps = new Set<string>();

  constructor(readonly packages: readonly PackageInfo[]) {
    for (const pkg of packages) {
      this.byDir.set(pkg.dir, pkg);
      if (pkg.name !== undefined && !this.byName.has(pkg.name)) this.byName.set(pkg.name, pkg);
      for (const dep of pkg.deps) this.allDeps.add(dep);
    }
  }

  nearest(file: string): PackageInfo | undefined {
    let d = posix.dirname(file);
    for (;;) {
      const key = d === "." ? "" : d;
      const pkg = this.byDir.get(key);
      if (pkg) return pkg;
      if (key === "") return undefined;
      d = posix.dirname(d);
    }
  }

  isPackageRoot(dir: string): boolean {
    return this.byDir.has(dir === "." ? "" : dir);
  }

  /** Directory of the owning package ("" when there is none). */
  dirOf(file: string): string {
    return this.nearest(file)?.dir ?? "";
  }

  /** Dependencies visible to a file: its own package's and the repository root's. */
  depsFor(file: string): Set<string> {
    const own = this.nearest(file)?.deps ?? new Set<string>();
    const root = this.byDir.get("")?.deps;
    if (!root || root === own) return own;
    return new Set([...own, ...root]);
  }
}
