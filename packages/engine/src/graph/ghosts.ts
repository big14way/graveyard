import fs from "node:fs";
import path from "node:path";
import fg from "fast-glob";
import type { Finding } from "../findings/types.js";
import { EXCLUDE_GLOBS } from "./collect.js";
import { autoloadDependency, entryReason, looksLikeEntryName, toolingReason } from "./entries.js";
import { FileIndex, PackageIndex, loadPackages, mapTargetToSource, resolvePackageEntries } from "./packages.js";
import { type ParsedModule, parseModule } from "./parse.js";
import { createResolver } from "./resolve.js";

const posix = path.posix;

export type GhostFinding = Extract<Finding, { kind: "ghost" }>;

export interface FindGhostsOptions {
  /** ISO date of the last commit that touched a path. Unknown paths yield an empty string. */
  lastModified?: (path: string) => string | undefined;
}

export interface GhostAnalysis {
  findings: GhostFinding[];
  warnings: string[];
}

const MAX_SOURCE_BYTES = 1_000_000;
const MAX_TEXT_BYTES = 512_000;
const MAX_TEXT_FILES = 4000;

/** Non-JS files that can import modules; their imports mark every export of the target as used. */
const FOREIGN_IMPORTERS = /\.(vue|svelte|astro|mdx|html?)$/i;
const TEXT_GLOB =
  "**/{*.{json,json5,jsonc,yml,yaml,toml,html,htm,sh,bash,vue,svelte,astro,mdx,ejs,hbs,pug,njk,tf,ini,cfg,xml,gradle,plist},Dockerfile*,Makefile,Procfile,Jenkinsfile,.babelrc,.eslintrc,.mocharc,.nycrc,.swcrc}";
const TEXT_IGNORE = [
  ...EXCLUDE_GLOBS,
  "**/package-lock.json",
  "**/pnpm-lock.yaml",
  "**/yarn.lock",
  "**/npm-shrinkwrap.json",
  "**/tsconfig*.json",
  "**/jsconfig*.json",
  "**/*.map",
  "**/*.min.*",
];
const FOREIGN_SPECIFIERS = [
  /(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*['"]([^'"\n]+)['"]/g,
  /\bimport\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\bsrc\s*=\s*['"]([^'"\n]+\.[cm]?[jt]sx?)['"]/g,
];
const PATH_TOKEN = /[\w@.\-/]*[\w@-]\/[\w@.\-/]+|[\w@.-]+\.[cm]?[jt]sx?\b/g;
/** `*.entity.ts`, `*.handler.{js,ts}`: a naming convention some loader globs for. */
const CONVENTION_GLOB = /\*\.([a-z][\w-]*)\.(?:\{[^}]*\}|[cm]?[jt]sx?|\*)/gi;
const IGNORED_INFIXES = new Set(["test", "spec", "d", "config", "stories", "story", "min", "e2e", "cy", "bench"]);

function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] ?? "";
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else out += ".*";
      } else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else if (c === "{") {
      const close = glob.indexOf("}", i);
      if (close < 0) out += "\\{";
      else {
        const options = glob.slice(i + 1, close).split(",");
        out += `(?:${options.map((o) => o.replace(/[.+^$()|[\]\\]/g, "\\$&")).join("|")})`;
        i = close;
      }
    } else out += c.replace(/[.+^$()|[\]\\}]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/**
 * Detect ghosts: exports that nothing imports and files that nothing references.
 * Conservative by construction; see `.kiro/steering/safe-deletion.md` for the rules.
 */
export function findGhosts(dir: string, files: readonly string[], opts: FindGhostsOptions = {}): GhostAnalysis {
  const warnings: string[] = [];
  const index = new FileIndex([...files].sort());
  const packageList = loadPackages(dir);
  resolvePackageEntries(packageList, index);
  const packages = new PackageIndex(packageList);
  const resolve = createResolver(dir, index, packages);

  // 1. Parse every source file.
  const modules = new Map<string, ParsedModule>();
  const unparsed = new Set<string>();
  for (const file of index.list) {
    let text: string;
    try {
      const abs = path.join(dir, file);
      if (fs.statSync(abs).size > MAX_SOURCE_BYTES) {
        unparsed.add(file);
        continue;
      }
      text = fs.readFileSync(abs, "utf8");
    } catch {
      unparsed.add(file);
      continue;
    }
    const parsed = parseModule(file, text);
    modules.set(file, parsed);
    if (parsed.hasParseErrors) unparsed.add(file);
  }
  if (unparsed.size > 0) {
    warnings.push(
      `${unparsed.size} file${unparsed.size === 1 ? "" : "s"} could not be parsed (${[...unparsed].slice(0, 3).join(", ")}${unparsed.size > 3 ? ", ..." : ""}); their exports are treated as used.`,
    );
  }

  // 2. Build edges and collect everything that can lower confidence.
  const incoming = new Map<string, Set<string>>();
  const usedNames = new Map<string, Set<string>>();
  const allUsed = new Set<string>();
  const namedTargets = new Map<string, Map<string, string[]>>();
  const starTargets = new Map<string, string[]>();
  const dynamicPackages = new Map<string, string>();
  const dynamicDirs = new Map<string, string>();
  const pathDirs = new Map<string, string>();
  const opaquePackages = new Set<string>();
  const mentioned = new Map<string, string>();
  const stringNames = new Set<string>();
  const conventionInfixes = new Map<string, string>();

  const link = (from: string, to: string): void => {
    if (from === to) return;
    const bucket = incoming.get(to);
    if (bucket) bucket.add(from);
    else incoming.set(to, new Set([from]));
  };
  const markName = (file: string, name: string): void => {
    if (allUsed.has(file)) return;
    let used = usedNames.get(file);
    if (!used) {
      used = new Set();
      usedNames.set(file, used);
    }
    if (used.has(name)) return;
    used.add(name);
    const mod = modules.get(file);
    const own = mod?.exports.find((e) => e.name === name);
    if (own?.from) {
      for (const target of namedTargets.get(file)?.get(name) ?? []) {
        if (own.from.name === "*") markAll(target);
        else markName(target, own.from.name);
      }
    } else if (!own && name !== "default") {
      for (const target of starTargets.get(file) ?? []) markName(target, name);
    }
  };
  const markAll = (file: string): void => {
    if (allUsed.has(file)) return;
    allUsed.add(file);
    const mod = modules.get(file);
    if (!mod) return;
    for (const e of mod.exports) {
      if (!e.from) continue;
      for (const target of namedTargets.get(file)?.get(e.name) ?? []) {
        if (e.from.name === "*") markAll(target);
        else markName(target, e.from.name);
      }
    }
    for (const target of starTargets.get(file) ?? []) markAll(target);
  };
  const noteOpaque = (pkgDir: string | undefined): void => {
    if (pkgDir !== undefined) opaquePackages.add(pkgDir);
  };
  const noteInfixes = (text: string, source: string): void => {
    for (const match of text.matchAll(CONVENTION_GLOB)) {
      const infix = match[1]?.toLowerCase();
      if (infix !== undefined && !IGNORED_INFIXES.has(infix) && !conventionInfixes.has(infix)) {
        conventionInfixes.set(infix, source);
      }
    }
  };
  /** A path-like token found in a config file or string: remember the source file it points at. */
  const noteMention = (token: string, source: string): void => {
    const cleaned = token.replace(/^\.\//, "").replace(/^\/+/, "");
    if (cleaned.length < 3) return;
    const sourceDir = posix.dirname(source);
    const pkgDir = packages.dirOf(source);
    const variants = [cleaned];
    const lastDot = cleaned.lastIndexOf(".");
    if (lastDot > cleaned.lastIndexOf("/") && lastDot > 0) variants.push(cleaned.slice(0, lastDot));
    for (const variant of variants) {
      const bases = new Set([sourceDir === "." ? "" : sourceDir, pkgDir, ""]);
      for (const base of bases) {
        const hits = [index.lookup(base === "" ? variant : `${base}/${variant}`), ...mapTargetToSource(base, variant, index)];
        for (const hit of hits) {
          if (hit !== undefined && hit !== source && !mentioned.has(hit)) mentioned.set(hit, source);
        }
      }
      if (variant.includes("/")) {
        const bySuffix = index.withSuffix(variant);
        const only = bySuffix.length === 1 ? bySuffix[0] : undefined;
        if (only !== undefined && only !== source && !mentioned.has(only)) mentioned.set(only, source);
      }
    }
  };

  const seeds: Array<() => void> = [];
  for (const [file, mod] of modules) {
    for (const imp of mod.imports) {
      const resolution = resolve(file, imp.specifier);
      noteOpaque(resolution.opaquePackage);
      for (const target of resolution.files) {
        link(file, target);
        if (target === file) continue;
        if (imp.names === "*") seeds.push(() => markAll(target));
        else {
          const names = imp.names;
          seeds.push(() => {
            for (const name of names) markName(target, name);
          });
        }
      }
    }
    const named = new Map<string, string[]>();
    for (const e of mod.exports) {
      if (!e.from) continue;
      const resolution = resolve(file, e.from.specifier);
      noteOpaque(resolution.opaquePackage);
      named.set(
        e.name,
        resolution.files.filter((t) => t !== file),
      );
      for (const target of resolution.files) link(file, target);
    }
    if (named.size > 0) namedTargets.set(file, named);
    const stars: string[] = [];
    for (const specifier of mod.starReExports) {
      const resolution = resolve(file, specifier);
      noteOpaque(resolution.opaquePackage);
      for (const target of resolution.files) {
        link(file, target);
        if (target !== file) stars.push(target);
      }
    }
    if (stars.length > 0) starTargets.set(file, stars);

    const here = posix.dirname(file);
    const tooling = toolingReason(file) !== undefined;
    for (const ref of mod.pathRefs) {
      const joined = posix.normalize(posix.join(here, ref)).replace(/\/$/, "");
      if (joined.startsWith("..")) continue;
      const target = index.lookup(joined);
      if (target !== undefined) {
        link(file, target);
        seeds.push(() => markAll(target));
      }
      // A directory handed around as a path in product code is often loaded file by file
      // (plugin folders, command folders). Config and test files build such paths for other reasons.
      const isDir = index.dirs.has(joined);
      const containsSelf = joined === "." || file.startsWith(`${joined}/`);
      if (isDir && !containsSelf && !packages.isPackageRoot(joined) && !tooling) {
        if (!pathDirs.has(joined)) pathDirs.set(joined, file);
      }
    }
    for (const glob of mod.globs) {
      const negated = glob.startsWith("!");
      if (negated) continue;
      const base = glob.startsWith("/") ? packages.dirOf(file) : here === "." ? "" : here;
      const pattern = posix.normalize(posix.join(base, glob.replace(/^\//, "")));
      const re = globToRegExp(pattern);
      for (const target of index.list) {
        if (target !== file && re.test(target)) {
          link(file, target);
          seeds.push(() => markAll(target));
        }
      }
    }
    for (const contextDir of mod.contextDirs) {
      const resolved = posix.normalize(posix.join(here, contextDir));
      for (const target of index.under(resolved)) {
        if (target !== file) {
          link(file, target);
          seeds.push(() => markAll(target));
        }
      }
    }
    for (const load of mod.dynamicLoads) {
      if (load.prefix !== undefined) {
        const joined = posix.normalize(posix.join(here, load.prefix));
        const scope = load.prefix.endsWith("/") ? joined.replace(/\/$/, "") : posix.dirname(joined);
        const key = scope === "." ? "" : scope;
        if (!key.startsWith("..") && !dynamicDirs.has(key)) dynamicDirs.set(key, file);
      } else if (!tooling) {
        // Scripts, tests and configs compute paths to manifests, fixtures and build output;
        // only product code that does so puts its package in doubt.
        const pkgDir = packages.dirOf(file);
        if (!dynamicPackages.has(pkgDir)) dynamicPackages.set(pkgDir, file);
      }
    }
    for (const value of mod.strings) {
      if (/^[A-Za-z_$][\w$]*$/.test(value)) stringNames.add(value);
      else if (value.includes("*")) noteInfixes(value, file);
      else if (!/\s/.test(value) && (value.includes("/") || /\.[cm]?[jt]sx?$/.test(value))) noteMention(value, file);
    }
  }

  // 3. Non-JS files: imports from templates and components, and path mentions in config.
  const textFiles = fg
    .sync(TEXT_GLOB, { cwd: dir, ignore: TEXT_IGNORE, onlyFiles: true, dot: true, followSymbolicLinks: false })
    .sort()
    .slice(0, MAX_TEXT_FILES);
  for (const textFile of textFiles) {
    let text: string;
    try {
      const abs = path.join(dir, textFile);
      if (fs.statSync(abs).size > MAX_TEXT_BYTES) continue;
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    if (FOREIGN_IMPORTERS.test(textFile)) {
      for (const pattern of FOREIGN_SPECIFIERS) {
        for (const match of text.matchAll(pattern)) {
          const specifier = match[1];
          if (specifier === undefined) continue;
          const resolution = resolve(textFile, specifier);
          noteOpaque(resolution.opaquePackage);
          for (const target of resolution.files) {
            link(textFile, target);
            seeds.push(() => markAll(target));
          }
        }
      }
    }
    noteInfixes(text, textFile);
    for (const match of text.matchAll(PATH_TOKEN)) noteMention(match[0], textFile);
  }

  // 4. Entry points: never ghosts, and everything they export is used.
  const entries = new Map<string, string>();
  for (const file of index.list) {
    const mod = modules.get(file);
    const reason =
      entryReason(file, packages) ?? (mod?.generated ? "generated file" : undefined) ?? (mod?.shebang ? "executable script" : undefined);
    if (reason !== undefined) {
      entries.set(file, reason);
      markAll(file);
    }
  }
  for (const seed of seeds) seed();

  // Packages whose way in is known: a manifest entry, a script, a framework route or an HTML page.
  // Elsewhere "nothing imports this file" proves little, because files may simply be run by hand.
  const understood = new Set<string>();
  for (const [file, reason] of entries) {
    if (toolingReason(file) === undefined && reason !== "generated file") understood.add(packages.dirOf(file));
  }
  for (const [target, importers] of incoming) {
    for (const importer of importers) {
      if (!index.files.has(importer)) understood.add(packages.dirOf(target));
    }
  }

  // 5. Report.
  const inScope = (map: Map<string, string>, file: string): string | undefined => {
    for (const [scope, source] of map) {
      if (scope === "" || file.startsWith(`${scope}/`)) return source;
    }
    return undefined;
  };
  const sharedDoubt = (file: string): string | undefined => {
    const dynamicDir = inScope(dynamicDirs, file);
    if (dynamicDir !== undefined) return `${dynamicDir} imports from this directory by a computed path`;
    const dynamicPackage = dynamicPackages.get(packages.dirOf(file));
    if (dynamicPackage !== undefined) return `${dynamicPackage} loads modules by a computed path`;
    const pkgDir = packages.dirOf(file);
    if (opaquePackages.has(pkgDir)) {
      return "another workspace package imports from this package through a path that could not be resolved";
    }
    const mention = mentioned.get(file);
    if (mention !== undefined) return `its path is mentioned in ${mention}`;
    const infix = /\.([a-z][\w-]*)\.[cm]?[jt]sx?$/i.exec(posix.basename(file))?.[1]?.toLowerCase();
    const convention = infix === undefined ? undefined : conventionInfixes.get(infix);
    if (convention !== undefined) return `${convention} loads *.${infix}.* files by pattern`;
    return undefined;
  };

  const lastModified = (file: string): string => opts.lastModified?.(file) ?? "";
  const findings: GhostFinding[] = [];

  for (const file of index.list) {
    const mod = modules.get(file);
    if (!mod || unparsed.has(file) || entries.has(file)) continue;

    const importers = incoming.get(file);
    if (!importers || importers.size === 0) {
      const pkg = packages.nearest(file);
      const autoload = autoloadDependency(packages.depsFor(file));
      const pathDir = inScope(pathDirs, file);
      const doubt =
        sharedDoubt(file) ??
        (pathDir !== undefined
          ? `${pathDir} passes this directory around as a path, so its files may be loaded by convention`
          : undefined) ??
        (autoload !== undefined ? `${autoload} can load files by convention` : undefined) ??
        (!pkg || !understood.has(pkg.dir)
          ? "Graveyard found no entry point for this package, so its files may be run directly"
          : undefined) ??
        (looksLikeEntryName(file) ? "its name suggests it is started directly" : undefined) ??
        (mod.exports.length === 0 && mod.starReExports.length === 0 && !mod.isCommonJs
          ? "it exports nothing, so it may be a script that is run directly"
          : undefined);
      findings.push({
        kind: "ghost",
        subtype: "file",
        path: file,
        line: 1,
        lastModified: lastModified(file),
        reason:
          doubt === undefined
            ? "No module imports this file and it matches no entry-point rule."
            : `No module imports this file, but ${doubt}.`,
        confidence: doubt === undefined ? "certain" : "uncertain",
        deadLines: mod.lineCount,
      });
      continue;
    }

    if (allUsed.has(file) || mod.isCommonJs) continue;
    const used = usedNames.get(file) ?? new Set<string>();
    const reported = new Set<string>();
    const doubtForFile = sharedDoubt(file);
    for (const e of mod.exports) {
      if (e.from || used.has(e.name) || e.publicTag || e.locallyReferenced) continue;
      const binding = e.localName ?? `\0${e.name}`;
      if (reported.has(binding)) continue;
      const aliases = mod.exports.filter((o) => o !== e && o.localName !== undefined && o.localName === e.localName);
      if (aliases.some((o) => used.has(o.name) || o.publicTag)) continue;
      reported.add(binding);
      const shown = aliases.find((o) => o.name === e.localName) ?? e;
      const doubt =
        doubtForFile ??
        (e.decorated ? "it has a decorator, so a framework may use it by reflection" : undefined) ??
        (shown.name !== "default" && stringNames.has(shown.name)
          ? `the name "${shown.name}" also appears as a string, so it may be looked up dynamically`
          : undefined);
      findings.push({
        kind: "ghost",
        subtype: "export",
        path: file,
        line: shown.line,
        symbol: shown.name,
        lastModified: lastModified(file),
        reason:
          doubt === undefined
            ? "Exported but never imported by any module, and not referenced inside its own file."
            : `Exported but never imported by any module; ${doubt}.`,
        confidence: doubt === undefined ? "certain" : "uncertain",
        deadLines: e.deadLines,
      });
    }
  }

  findings.sort(
    (a, b) =>
      (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
      a.line - b.line ||
      ((a.symbol ?? "") < (b.symbol ?? "") ? -1 : (a.symbol ?? "") > (b.symbol ?? "") ? 1 : 0),
  );
  return { findings, warnings };
}
