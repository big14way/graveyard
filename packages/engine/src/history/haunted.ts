import type { Finding } from "../findings/types.js";
import { normaliseEmail } from "./authors.js";
import type { Commit } from "./log.js";

export type HauntedFinding = Extract<Finding, { kind: "haunted" }>;

export const HAUNTED_MIN_SHARE = 0.8;
export const HAUNTED_ABSENCE_DAYS = 180;
export const HAUNTED_MIN_LINES = 20;
const DAY_MS = 86_400_000;

export interface HauntedOptions {
  now: Date;
  /** Only these paths can be haunted (the source files that exist today). */
  currentFiles: ReadonlySet<string>;
  /** Shallow-clone boundary commits: their line counts are ignored and files they touch are skipped. */
  boundary?: ReadonlySet<string>;
}

export interface Ownership {
  /** Added lines per normalised author email. */
  byAuthor: Map<string, number>;
  total: number;
}

/** Added lines per author for every path. Expects commits whose paths already follow renames. */
export function ownershipByPath(commits: readonly Commit[], boundary: ReadonlySet<string> = new Set()): Map<string, Ownership> {
  const ownership = new Map<string, Ownership>();
  for (const commit of commits) {
    if (boundary.has(commit.sha)) continue;
    const author = normaliseEmail(commit.email);
    for (const change of commit.files) {
      if (change.added === 0) continue;
      let entry = ownership.get(change.path);
      if (!entry) {
        entry = { byAuthor: new Map(), total: 0 };
        ownership.set(change.path, entry);
      }
      entry.byAuthor.set(author, (entry.byAuthor.get(author) ?? 0) + change.added);
      entry.total += change.added;
    }
  }
  return ownership;
}

/**
 * Requirement 3: a file is a haunted house when one author accounts for at least 80% of its
 * added lines and that author has not committed anywhere in the repository for at least 180 days.
 * Files with fewer than 20 added lines are ignored.
 */
export function findHaunted(commits: readonly Commit[], opts: HauntedOptions): HauntedFinding[] {
  const boundary = opts.boundary ?? new Set<string>();
  const lastCommit = new Map<string, { date: string; name: string }>();
  const unknownOrigin = new Set<string>();
  for (const commit of commits) {
    const author = normaliseEmail(commit.email);
    const known = lastCommit.get(author);
    if (!known || commit.date > known.date) lastCommit.set(author, { date: commit.date, name: commit.name });
    if (boundary.has(commit.sha)) for (const change of commit.files) unknownOrigin.add(change.path);
  }

  const now = opts.now.getTime();
  const findings: HauntedFinding[] = [];
  for (const [path, entry] of ownershipByPath(commits, boundary)) {
    if (!opts.currentFiles.has(path) || unknownOrigin.has(path) || entry.total < HAUNTED_MIN_LINES) continue;
    let owner = "";
    let ownerLines = -1;
    for (const [author, lines] of entry.byAuthor) {
      if (lines > ownerLines || (lines === ownerLines && author < owner)) {
        owner = author;
        ownerLines = lines;
      }
    }
    if (ownerLines * 5 < entry.total * 4) continue; // share < 80%, in integers
    const last = lastCommit.get(owner);
    if (!last) continue;
    const absentDays = (now - new Date(last.date).getTime()) / DAY_MS;
    if (absentDays < HAUNTED_ABSENCE_DAYS) continue;
    findings.push({
      kind: "haunted",
      path,
      owner: last.name,
      ownerShare: Math.round((ownerLines / entry.total) * 10_000) / 10_000,
      ownerLastCommit: last.date,
      totalLines: entry.total,
    });
  }
  return findings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
