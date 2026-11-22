import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { collectSourceFiles } from "../src/graph/collect.js";
import { type GhostAnalysis, findGhosts } from "../src/graph/ghosts.js";

/** Write files into a fresh temp directory (no git). */
export async function tempRepo(files: Record<string, string>): Promise<{ dir: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "graveyard-graph-"));
  for (const [file, content] of Object.entries(files)) {
    const full = join(dir, file);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content, "utf8");
  }
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Run ghost detection over an in-memory file map. */
export async function analyseGhosts(files: Record<string, string>): Promise<GhostAnalysis> {
  const repo = await tempRepo(files);
  try {
    const collected = await collectSourceFiles(repo.dir);
    if (!collected.ok) throw new Error(collected.error.message);
    return findGhosts(repo.dir, collected.value);
  } finally {
    await repo.cleanup();
  }
}

/** Compact, order-stable view of ghost findings: `path#symbol confidence`. */
export async function ghostsOf(files: Record<string, string>): Promise<string[]> {
  const { findings } = await analyseGhosts(files);
  return findings.map((f) => `${f.path}${f.symbol === undefined ? "" : `#${f.symbol}`} ${f.confidence}`);
}
