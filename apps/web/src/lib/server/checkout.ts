import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execa } from "execa";

/** A throwaway checkout of one commit of a public repository (no history). */
export async function checkoutAt(repo: string, sha: string): Promise<{ dir: string; dispose: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "graveyard-exorcise-"));
  const dispose = async (): Promise<void> => {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  };
  const git = (args: string[]): Promise<unknown> =>
    execa("git", args, { cwd: dir, timeout: 120_000, env: { GIT_TERMINAL_PROMPT: "0" }, stdio: "ignore" });
  try {
    await git(["init", "--quiet"]);
    await git(["remote", "add", "origin", `https://github.com/${repo}.git`]);
    await git(["fetch", "--quiet", "--depth", "1", "origin", sha]);
    await git(["checkout", "--quiet", "FETCH_HEAD"]);
    return { dir, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
