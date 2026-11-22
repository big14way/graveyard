import fg from "fast-glob";
import path from "node:path";
import { Result, err, ok } from "../findings/types.js";

export type CollectError = { kind: "too-large" } | { kind: "no-js-ts" };

const EXCLUDED_DIRS = [
  "node_modules",
  "dist",
  "build",
  ".next",
  "out",
  "coverage",
  ".git",
  "vendor",
];

const JS_TS_EXTENSIONS = [
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "mts",
  "cts",
];

/**
 * Collect all source files in a directory matching JS/TS extensions.
 * Returns repo-relative paths (posix format).
 */
export async function collectSourceFiles(
  dir: string,
): Promise<Result<string[], CollectError>> {
  const patterns: string[] = [];

  for (const ext of JS_TS_EXTENSIONS) {
    patterns.push(`**/*.${ext}`);
  }

  const entries = await fg(patterns, {
    cwd: dir,
    absolute: false,
    ignore: EXCLUDED_DIRS.map((d) => `**/${d}/**`),
    onlyFiles: true,
    dot: false,
  });

  // Convert to posix paths relative to the directory
  const files = entries.map((f) => path.posix.normalize(f));

  if (files.length === 0) {
    return err({ kind: "no-js-ts", message: "No JavaScript or TypeScript files found" });
  }

  if (files.length > 5000) {
    return err({
      kind: "too-large",
      message: `Found ${files.length} source files, exceeding limit of 5000`,
    });
  }

  return ok(files);
}