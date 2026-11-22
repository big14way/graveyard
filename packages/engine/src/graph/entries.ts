import path from "node:path";
import { OUTPUT_DIRS } from "./collect.js";
import type { PackageIndex } from "./packages.js";

const posix = path.posix;

/**
 * Path-only conventions: files a tool runs or reads directly (tests, configs, scripts, declarations).
 * These are entry points, and what they do with paths says nothing about how the product loads code.
 */
export function toolingReason(file: string): string | undefined {
  const segments = file.split("/");
  const base = segments[segments.length - 1] ?? file;
  const dirs = segments.slice(0, -1);

  if (/\.d\.[cm]?ts$/.test(base)) return "type declaration file";
  if (segments.some((s) => s.startsWith("."))) return "tooling file in a dot directory";

  if (/\.(test|spec|e2e|cy|bench|stories|story)\.[cm]?[jt]sx?$/.test(base)) return "test or story file";
  const conventional = dirs.find((d) => CONVENTION_DIRS.has(d) || OUTPUT.has(d) || TEST_DIR.test(d));
  if (conventional !== undefined) return `inside ${conventional}/`;

  if (/\.(config|conf|setup)\.[cm]?[jt]sx?$/.test(base) || /rc\.[cm]?[jt]s$/.test(base)) return "config file";
  if (CONFIG_NAMES.test(base)) return "config file";
  return undefined;
}

/**
 * Entry-point rules from `.kiro/steering/safe-deletion.md` ("Never flag as dead").
 * Returns a short reason when the file is an entry point, otherwise undefined.
 * Entry points are never ghosts and every export they have counts as used.
 */
export function entryReason(file: string, packages: PackageIndex): string | undefined {
  const tooling = toolingReason(file);
  if (tooling !== undefined) return tooling;

  const pkg = packages.nearest(file);
  if (pkg?.entries.includes(file)) return "package entry point or script";
  return frameworkReason(file, pkg?.dir ?? "", packages.depsFor(file));
}

const OUTPUT = new Set<string>(OUTPUT_DIRS);
const TEST_DIR = /^(tests?|testing|e2e|specs?|type-?tests?)[-_.]\w+$/i;

/** Directories whose files are run by a tool or by hand rather than imported. */
const CONVENTION_DIRS = new Set([
  "__tests__",
  "__mocks__",
  "__fixtures__",
  "__snapshots__",
  "fixtures",
  "fixture",
  "test",
  "tests",
  "e2e",
  "spec",
  "specs",
  "cypress",
  "playwright",
  "mocks",
  "stories",
  "examples",
  "example",
  "demo",
  "demos",
  "docs",
  "scripts",
  "script",
  "bin",
  "tools",
  "benchmarks",
  "benchmark",
  "bench",
  "migrations",
  "seeds",
  "seeders",
  "public",
  "static",
  "templates",
  "template",
]);

const CONFIG_NAMES =
  /^(gulpfile|gruntfile|jakefile|webpack\..+|rollup\..+|vite\..+|vitest\..+|jest\..+|karma\..+|knexfile|ecosystem|wallaby|setuptests|setup-tests|test-setup|testsetup|setup|gatsby-.+|next-env|service-worker|sw)\.[cm]?[jt]sx?$/i;

const NEXT_APP_FILES =
  /(^|\/)app\/(.*\/)?(page|layout|route|loading|error|not-found|template|default|global-error|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.[cm]?[jt]sx?$/;

/** Framework file-system conventions, applied only when the framework is a dependency. */
function frameworkReason(file: string, pkgDir: string, deps: Set<string>): string | undefined {
  const rel = pkgDir === "" ? file : posix.relative(pkgDir, file);
  const inDir = (...dirs: string[]): boolean => dirs.some((d) => rel.startsWith(`${d}/`));
  const named = (re: RegExp): boolean => re.test(rel);
  const has = (...names: string[]): boolean => names.some((n) => deps.has(n));
  const hasScope = (scope: string): boolean => [...deps].some((d) => d.startsWith(scope));

  if (has("next")) {
    if (NEXT_APP_FILES.test(rel)) return "Next.js app router file";
    if (inDir("pages", "src/pages")) return "Next.js page";
    if (named(/^(src\/)?(middleware|proxy|instrumentation|instrumentation-client|mdx-components)\.[cm]?[jt]sx?$/)) {
      return "Next.js convention file";
    }
  }
  if (hasScope("@remix-run/") || has("@react-router/dev")) {
    if (inDir("app/routes") || named(/^app\/(root|routes|entry\.(client|server))\.[cm]?[jt]sx?$/)) {
      return "Remix / React Router route file";
    }
  }
  if (has("@sveltejs/kit")) {
    if (inDir("src/routes", "src/params") || named(/^src\/(hooks|service-worker)(\.[\w-]+)*\.[cm]?[jt]s$/)) {
      return "SvelteKit convention file";
    }
  }
  if (has("astro")) {
    if (inDir("src/pages", "src/actions", "src/content") || named(/^src\/(middleware|content\.config)\.[cm]?[jt]s$/)) {
      return "Astro convention file";
    }
  }
  if (has("gatsby")) {
    if (inDir("src/pages", "src/templates", "src/api")) return "Gatsby convention file";
  }
  if (has("expo-router")) {
    if (inDir("app", "src/app")) return "Expo Router route";
  }
  if (has("@docusaurus/core")) {
    if (inDir("src/pages", "src/theme") || named(/^sidebars[\w.-]*\.[cm]?[jt]s$/)) return "Docusaurus convention file";
  }
  if (has("nuxt", "nuxt3", "nuxt-edge")) {
    if (inDir("pages", "layouts", "middleware", "plugins", "server", "composables", "components", "utils", "stores", "modules", "app")) {
      return "Nuxt auto-imported directory";
    }
  }
  return undefined;
}

/** Dependencies that load files by convention or auto-import, so "nothing imports it" proves little. */
const AUTOLOAD_DEPS = [
  "nuxt",
  "nuxt3",
  "@strapi/strapi",
  "@medusajs/medusa",
  "@redwoodjs/core",
  "sails",
  "@adonisjs/core",
  "ember-source",
  "meteor-node-stubs",
  "@fastify/autoload",
  "fastify-autoload",
  "require-dir",
  "require-all",
  "unplugin-auto-import",
  "unplugin-vue-components",
  "payload",
  "@payloadcms/next",
];

export function autoloadDependency(deps: Set<string>): string | undefined {
  return AUTOLOAD_DEPS.find((d) => deps.has(d));
}

/** File names that are usually started directly even when nothing imports them. */
export function looksLikeEntryName(file: string): boolean {
  const base = posix.basename(file).replace(/\.[cm]?[jt]sx?$/, "");
  return /^(index|main|app|server|cli|entry|bootstrap|start|worker|background|content|popup|options|preload|renderer|client|register|polyfills?|instrumentation|globals?|env|init)([.-].*)?$/i.test(
    base,
  );
}
