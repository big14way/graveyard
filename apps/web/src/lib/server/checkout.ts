import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { x as extract } from "tar";

/**
 * A throwaway copy of one commit of a public repository, downloaded as a tarball.
 * Needs no git binary, so it also works on serverless hosts.
 */
export async function checkoutAt(repo: string, sha: string): Promise<{ dir: string; dispose: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "graveyard-exorcise-"));
  const dispose = async (): Promise<void> => {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  };
  try {
    const response = await fetch(`https://codeload.github.com/${repo}/tar.gz/${sha}`, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body) throw new Error(`Could not download ${repo}@${sha.slice(0, 7)} (HTTP ${response.status}).`);
    // The archive has one top-level folder; strip it. Links are skipped: only regular source files matter.
    await pipeline(
      Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>),
      extract({
        cwd: dir,
        strip: 1,
        filter: (_entryPath, entry) => "type" in entry && (entry.type === "File" || entry.type === "Directory"),
      }),
    );
    return { dir, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
