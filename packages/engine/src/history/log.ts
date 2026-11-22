import fs from "node:fs";
import path from "node:path";
import { execa } from "execa";
import { type AnalyzeError, type Result, err, ok } from "../findings/types.js";

export interface FileChange {
  /** Path after the commit. */
  path: string;
  /** Path before the commit, when the commit renamed the file. */
  oldPath?: string;
  added: number;
  deleted: number;
}

export interface Commit {
  sha: string;
  /** Author email as recorded by git. */
  email: string;
  name: string;
  /** Author date, ISO 8601 in UTC. */
  date: string;
  subject: string;
  files: FileChange[];
}

export interface History {
  /** Non-merge commits, newest first. */
  commits: Commit[];
  /**
   * Commits at the edge of a shallow clone. Git reports the whole tree as "added" by them,
   * so their line counts say nothing about who wrote what.
   */
  boundary: Set<string>;
}

const RECORD = "\x1e";
const FIELD = "\x1f";
export const LOG_FORMAT = `--format=${"%x1e%H%x1f%aE%x1f%aN%x1f%aI%x1f%s"}`;

/** Expand git's rename notation: `old => new`, `src/{a => b}/x.ts`, `{ => dir}/x.ts`, `{dir => }/x.ts`. */
export function parseRename(raw: string): { path: string; oldPath?: string } {
  const brace = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(raw);
  if (brace) {
    const [, head = "", from = "", to = "", tail = ""] = brace;
    const clean = (p: string): string => p.replace(/\/{2,}/g, "/");
    return { oldPath: clean(head + from + tail), path: clean(head + to + tail) };
  }
  const arrow = raw.indexOf(" => ");
  if (arrow >= 0) return { oldPath: raw.slice(0, arrow), path: raw.slice(arrow + 4) };
  return { path: raw };
}

function toIso(date: string): string {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toISOString();
}

function parseRecord(record: string): Commit | undefined {
  const newline = record.indexOf("\n");
  const header = newline < 0 ? record : record.slice(0, newline);
  const fields = header.split(FIELD);
  if (fields.length < 5) return undefined;
  const [sha = "", email = "", name = "", date = "", ...subject] = fields;
  if (sha === "") return undefined;
  const files: FileChange[] = [];
  if (newline >= 0) {
    for (const line of record.slice(newline + 1).split("\n")) {
      if (line === "") continue;
      const firstTab = line.indexOf("\t");
      const secondTab = line.indexOf("\t", firstTab + 1);
      if (firstTab < 0 || secondTab < 0) continue;
      const added = line.slice(0, firstTab);
      const deleted = line.slice(firstTab + 1, secondTab);
      const rename = parseRename(line.slice(secondTab + 1));
      files.push({
        ...rename,
        added: added === "-" ? 0 : Number.parseInt(added, 10) || 0,
        deleted: deleted === "-" ? 0 : Number.parseInt(deleted, 10) || 0,
      });
    }
  }
  return { sha, email, name, date: toIso(date), subject: subject.join(FIELD), files };
}

/** Parse the output of `git log --numstat` produced with {@link LOG_FORMAT}. Pure. */
export function parseLog(text: string): Commit[] {
  const commits: Commit[] = [];
  for (const record of text.split(RECORD)) {
    const commit = parseRecord(record);
    if (commit) commits.push(commit);
  }
  return commits;
}

/** Read the non-merge history of a checkout, newest commit first. */
export async function readHistory(dir: string): Promise<Result<History, AnalyzeError>> {
  const commits: Commit[] = [];
  try {
    const subprocess = execa("git", ["-c", "core.quotepath=off", "log", "--no-merges", "--numstat", "-M", LOG_FORMAT], {
      cwd: dir,
      buffer: false,
      stdout: "pipe",
      stderr: "pipe",
      encoding: "utf8",
    });
    let pending = "";
    const flush = (final: boolean): void => {
      const records = pending.split(RECORD);
      pending = final ? "" : (records.pop() ?? "");
      for (const record of records) {
        const commit = parseRecord(record);
        if (commit) commits.push(commit);
      }
    };
    const decoder = new TextDecoder();
    for await (const chunk of subprocess.stdout as AsyncIterable<string | Uint8Array>) {
      pending += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      if (pending.length > 1_000_000) flush(false);
    }
    pending += decoder.decode();
    flush(true);
    await subprocess;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/does not have any commits yet|bad default revision/i.test(message)) {
      return ok({ commits: [], boundary: new Set() });
    }
    return err({ kind: "internal", message: `Could not read git history: ${message.split("\n")[0] ?? message}` });
  }

  const boundary = new Set<string>();
  try {
    const gitDir = path.join(dir, ".git");
    const shallow = fs.readFileSync(path.join(gitDir, "shallow"), "utf8");
    for (const line of shallow.split("\n")) if (line.trim() !== "") boundary.add(line.trim());
  } catch {
    // Not a shallow clone.
  }
  return ok({ commits, boundary });
}
