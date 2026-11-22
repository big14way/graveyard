import fs from "node:fs";
import path from "node:path";
import { execa } from "execa";
import fg from "fast-glob";
import { type Result, err, ok } from "../findings/types.js";

/** Requirement 1.3: repositories above this many JS/TS source files are rejected. */
export const MAX_SOURCE_FILES = 5000;

export const SOURCE_EXTENSIONS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"] as const;

/**
 * Directories that are never first-party source: dependencies and tool caches.
 * They are skipped entirely.
 */
export const EXCLUDED_DIRS = [
  "node_modules",
  "bower_components",
  ".git",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".vercel",
  ".yarn",
  ".pnpm-store",
] as const;

/**
 * Directories that usually hold build output or third-party copies. Files in them are never
 * reported, but they are still read, because committed scripts in `build/` or `vendor/` can
 * import real source.
 */
export const OUTPUT_DIRS = ["dist", "build", "out", "coverage", "vendor", "storybook-static"] as const;

export const EXCLUDE_GLOBS: string[] = EXCLUDED_DIRS.map((d) => `**/${d}/**`);

export type CollectError =
  | { kind: "too-large"; message: string }
  | { kind: "no-js-ts"; message: string };

/**
 * Collect the JS/TS source files of a checkout as sorted, repo-relative posix paths.
 * Enforces Requirements 1.3 (size limit) and 1.4 (JS/TS only).
 */
export async function collectSourceFiles(dir: string): Promise<Result<string[], CollectError>> {
  let found = await fg(`**/*.{${SOURCE_EXTENSIONS.join(",")}}`, {
    cwd: dir,
    ignore: [...EXCLUDE_GLOBS, "**/*.min.js", "**/*.min.mjs", "**/*.min.cjs"],
    onlyFiles: true,
    dot: true,
    followSymbolicLinks: false,
  });
  // In a git checkout only tracked files count, so local build output and caches are ignored.
  const tracked = await trackedFiles(dir);
  if (tracked) found = found.filter((f) => tracked.has(f));

  if (found.length === 0) {
    return err({
      kind: "no-js-ts",
      message:
        "No JavaScript or TypeScript source files were found. Graveyard only supports JavaScript and TypeScript repositories.",
    });
  }
  if (found.length > MAX_SOURCE_FILES) {
    return err({
      kind: "too-large",
      message: `This repository has ${found.length.toLocaleString("en-US")} JS/TS source files. The limit is ${MAX_SOURCE_FILES.toLocaleString("en-US")}.`,
    });
  }
  return ok(found.sort());
}

/** Tracked files of the checkout, or undefined when `dir` is not the root of a git work tree. */
async function trackedFiles(dir: string): Promise<Set<string> | undefined> {
  if (!fs.existsSync(path.join(dir, ".git"))) return undefined;
  try {
    const { stdout } = await execa("git", ["ls-files", "-z"], { cwd: dir, maxBuffer: 256 * 1024 * 1024 });
    const files = stdout.split("\0").filter((f) => f.length > 0);
    return files.length === 0 ? undefined : new Set(files);
  } catch {
    return undefined;
  }
}
