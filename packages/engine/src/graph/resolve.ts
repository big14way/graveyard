import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import fg from "fast-glob";
import ts from "typescript";
import { EXCLUDE_GLOBS } from "./collect.js";
import { type FileIndex, type PackageIndex, type PackageInfo, joinDir, mapTargetToSource } from "./packages.js";

const posix = path.posix;

export interface Resolution {
  /** Source files in the repository the specifier refers to (empty for external or unknown). */
  files: string[];
  /** Set when the specifier names a workspace package but no source file could be found for it. */
  opaquePackage?: string;
}

export type Resolver = (fromFile: string, specifier: string) => Resolution;

const NONE: Resolution = { files: [] };
const BUILTINS = new Set(builtinModules);
const ASSET_EXT =
  /\.(css|scss|sass|less|styl|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|eot|md|mdx|txt|html|graphql|gql|wasm|vue|svelte|astro|ya?ml)$/i;
const ALIAS_PREFIX = /^(?:@\/|~\/|#\/|~(?=[\w-])|src\/)/;

interface LoadedConfig {
  dir: string;
  options: ts.CompilerOptions;
}

function loadConfigs(absDir: string): LoadedConfig[] {
  const names = fg
    .sync(["**/tsconfig.json", "**/tsconfig.*.json", "**/jsconfig.json"], {
      cwd: absDir,
      ignore: EXCLUDE_GLOBS,
      onlyFiles: true,
      dot: false,
      followSymbolicLinks: false,
    })
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const parseHost: ts.ParseConfigHost = {
    useCaseSensitiveFileNames: true,
    readDirectory: () => [],
    fileExists: (f) => ts.sys.fileExists(f),
    readFile: (f) => ts.sys.readFile(f),
  };
  const configs: LoadedConfig[] = [];
  for (const name of names) {
    const abs = path.join(absDir, name);
    const raw = ts.readConfigFile(abs, (f) => ts.sys.readFile(f));
    if (raw.error || raw.config === undefined) continue;
    const parsed = ts.parseJsonConfigFileContent(raw.config, parseHost, path.dirname(abs), undefined, abs);
    if (parsed.options.paths === undefined && parsed.options.baseUrl === undefined) continue;
    const dir = posix.dirname(name);
    configs.push({
      dir: dir === "." ? "" : dir,
      options: {
        baseUrl: parsed.options.baseUrl,
        paths: parsed.options.paths,
        pathsBasePath: parsed.options.pathsBasePath,
        rootDirs: parsed.options.rootDirs,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        module: ts.ModuleKind.ESNext,
        allowJs: true,
      },
    });
  }
  return configs;
}

/** tsconfig.json before jsconfig.json before tsconfig.<variant>.json. */
function rank(name: string): number {
  const base = posix.basename(name);
  return base === "tsconfig.json" ? 0 : base === "jsconfig.json" ? 1 : 2;
}

function packageNameOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

function exportTargets(exportsField: unknown, subpath: string): string[] {
  if (exportsField === null || typeof exportsField !== "object" || Array.isArray(exportsField)) return [];
  const out: string[] = [];
  const collect = (value: unknown, star: string | undefined): void => {
    if (typeof value === "string") out.push(star === undefined ? value : value.split("*").join(star));
    else if (Array.isArray(value)) for (const v of value) collect(v, star);
    else if (value !== null && typeof value === "object") {
      for (const v of Object.values(value)) collect(v, star);
    }
  };
  const key = `./${subpath}`;
  for (const [pattern, value] of Object.entries(exportsField)) {
    if (pattern === key) collect(value, undefined);
    else if (pattern.includes("*")) {
      const [head = "", tail = ""] = pattern.split("*");
      if (key.startsWith(head) && key.endsWith(tail) && key.length >= head.length + tail.length) {
        collect(value, key.slice(head.length, key.length - tail.length));
      }
    }
  }
  return out;
}

/**
 * Build a resolver from import specifiers to repository source files. It understands relative
 * paths, workspace package names, tsconfig/jsconfig `paths` and `baseUrl` (through the TypeScript
 * resolver), and common bundler aliases such as `@/`.
 */
export function createResolver(absDir: string, index: FileIndex, packages: PackageIndex): Resolver {
  const configs = loadConfigs(absDir);
  const configsByDir = new Map<string, LoadedConfig[]>();
  for (const config of configs) {
    const bucket = configsByDir.get(config.dir);
    if (bucket) bucket.push(config);
    else configsByDir.set(config.dir, [config]);
  }

  const toRel = (abs: string): string => {
    const rel = path.relative(absDir, abs);
    return path.sep === "/" ? rel : rel.split(path.sep).join("/");
  };
  const host: ts.ModuleResolutionHost = {
    fileExists: (f) => index.files.has(toRel(f)),
    readFile: (f) => {
      try {
        return fs.readFileSync(f, "utf8");
      } catch {
        return undefined;
      }
    },
    directoryExists: (d) => {
      const rel = toRel(d);
      return rel === "" || index.dirs.has(rel);
    },
    getCurrentDirectory: () => absDir,
    realpath: (p) => p,
    useCaseSensitiveFileNames: true,
  };

  const configsFor = (file: string): LoadedConfig[] => {
    const found: LoadedConfig[] = [];
    let d = posix.dirname(file);
    for (;;) {
      const key = d === "." ? "" : d;
      const here = configsByDir.get(key);
      if (here) found.push(...here);
      if (key === "") break;
      d = posix.dirname(d);
    }
    return found;
  };

  const viaTsConfig = (fromFile: string, specifier: string): string | undefined => {
    for (const config of configsFor(fromFile)) {
      const result = ts.resolveModuleName(specifier, path.join(absDir, fromFile), config.options, host);
      const resolved = result.resolvedModule?.resolvedFileName;
      if (resolved === undefined) continue;
      const rel = toRel(resolved);
      if (index.files.has(rel)) return rel;
    }
    return undefined;
  };

  const viaWorkspace = (pkg: PackageInfo, subpath: string): Resolution => {
    if (subpath === "") {
      const roots = new Set<string>();
      for (const target of pkg.rootTargets) {
        for (const file of mapTargetToSource(pkg.dir, target, index)) roots.add(file);
      }
      if (roots.size > 0) return { files: [...roots].sort() };
      const guess = index.lookup(joinDir(pkg.dir, "src/index")) ?? index.lookup(joinDir(pkg.dir, "index"));
      return guess === undefined ? { files: [], opaquePackage: pkg.dir } : { files: [guess] };
    }
    if (ASSET_EXT.test(subpath)) return NONE;
    const hits = new Set<string>();
    for (const target of exportTargets(pkg.exportsField, subpath)) {
      for (const file of mapTargetToSource(pkg.dir, target, index)) hits.add(file);
    }
    if (hits.size === 0) {
      const direct =
        index.lookup(joinDir(pkg.dir, subpath)) ??
        index.lookup(joinDir(pkg.dir, `src/${subpath}`)) ??
        mapTargetToSource(pkg.dir, subpath, index)[0];
      if (direct !== undefined) hits.add(direct);
    }
    return hits.size === 0 ? { files: [], opaquePackage: pkg.dir } : { files: [...hits].sort() };
  };

  const viaAlias = (fromFile: string, rest: string): string | undefined => {
    let d = posix.dirname(fromFile);
    for (;;) {
      const base = d === "." ? "" : `${d}/`;
      const hit = index.lookup(`${base}src/${rest}`) ?? index.lookup(`${base}${rest}`);
      if (hit !== undefined) return hit;
      if (base === "") return undefined;
      d = posix.dirname(d);
    }
  };

  const cache = new Map<string, Resolution>();

  const resolveBare = (fromFile: string, specifier: string): Resolution => {
    const name = packageNameOf(specifier);
    const workspace = packages.byName.get(name);
    if (workspace) return viaWorkspace(workspace, specifier.slice(name.length + 1));

    const mapped = viaTsConfig(fromFile, specifier);
    if (mapped !== undefined) return { files: [mapped] };

    if (specifier.startsWith("node:") || BUILTINS.has(name) || packages.allDeps.has(name)) return NONE;
    if (ASSET_EXT.test(specifier)) return NONE;

    const alias = ALIAS_PREFIX.exec(specifier);
    if (alias) {
      const hit = viaAlias(fromFile, specifier.slice(alias[0].length));
      if (hit !== undefined) return { files: [hit] };
    }
    const direct = viaAlias(fromFile, specifier);
    if (direct !== undefined) return { files: [direct] };

    // Unknown bare specifier that is not a dependency: an alias we cannot see (webpack, babel).
    // Treat every file whose path ends with it as a possible target, which only ever marks more code as used.
    if (specifier.includes("/")) {
      const tail = alias ? specifier.slice(alias[0].length) : specifier.slice(specifier.indexOf("/") + 1);
      const hits = new Set<string>([...index.withSuffix(specifier), ...index.withSuffix(`${specifier}/index`)]);
      if (tail.includes("/")) {
        for (const f of index.withSuffix(tail)) hits.add(f);
        for (const f of index.withSuffix(`${tail}/index`)) hits.add(f);
      }
      if (hits.size > 0) return { files: [...hits].sort() };
    }
    return NONE;
  };

  return (fromFile, rawSpecifier) => {
    let specifier = rawSpecifier;
    const bang = specifier.lastIndexOf("!");
    if (bang >= 0) specifier = specifier.slice(bang + 1);
    specifier = specifier.replace(/\?.*$/, "");
    const hash = specifier.indexOf("#");
    if (hash > 0) specifier = specifier.slice(0, hash);
    if (specifier === "") return NONE;

    if (specifier.startsWith(".")) {
      const hit = index.lookup(posix.join(posix.dirname(fromFile), specifier));
      return hit === undefined ? NONE : { files: [hit] };
    }
    if (specifier.startsWith("/")) {
      const rest = specifier.slice(1);
      const pkgDir = packages.dirOf(fromFile);
      const hit =
        index.lookup(posix.join(posix.dirname(fromFile), rest)) ??
        (pkgDir === "" ? undefined : index.lookup(joinDir(pkgDir, rest))) ??
        index.lookup(rest);
      return hit === undefined ? NONE : { files: [hit] };
    }

    const key = `${posix.dirname(fromFile)}\0${specifier}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const result = resolveBare(fromFile, specifier);
    cache.set(key, result);
    return result;
  };
}
