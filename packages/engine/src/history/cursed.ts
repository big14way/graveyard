import type { Finding } from "../findings/types.js";
import type { Commit } from "./log.js";

export type CursedFinding = Extract<Finding, { kind: "cursed" }>;

/** Glossary: a bug-fix commit is one whose subject matches this pattern. */
export const BUG_FIX_PATTERN = /\b(fix|fixes|fixed|bug|hotfix|revert|regression)\b/i;
export const CURSED_WINDOW_DAYS = 365;
export const CURSED_MIN_FIXES = 3;
export const CURSED_TOP_FRACTION = 0.1;
const DAY_MS = 86_400_000;

export interface CursedOptions {
  now: Date;
  /** Only these paths are ranked and reported (the source files that exist today). */
  currentFiles: ReadonlySet<string>;
  /** Shallow-clone boundary commits, which touch every file and are not real changes. */
  boundary?: ReadonlySet<string>;
}

export function isBugFix(subject: string): boolean {
  return BUG_FIX_PATTERN.test(subject);
}

interface Activity {
  changeCount: number;
  fixes: Array<{ date: string; subject: string }>;
}

/** Commits and bug-fix commits per path over the last 12 months. Expects rename-followed commits. */
export function activityByPath(commits: readonly Commit[], opts: CursedOptions): Map<string, Activity> {
  const cutoff = opts.now.getTime() - CURSED_WINDOW_DAYS * DAY_MS;
  const activity = new Map<string, Activity>();
  for (const commit of commits) {
    if (opts.boundary?.has(commit.sha)) continue;
    const time = new Date(commit.date).getTime();
    if (!(time > cutoff) || time > opts.now.getTime()) continue;
    const fix = isBugFix(commit.subject);
    const seen = new Set<string>();
    for (const change of commit.files) {
      if (!opts.currentFiles.has(change.path) || seen.has(change.path)) continue;
      seen.add(change.path);
      let entry = activity.get(change.path);
      if (!entry) {
        entry = { changeCount: 0, fixes: [] };
        activity.set(change.path, entry);
      }
      entry.changeCount++;
      if (fix) entry.fixes.push({ date: commit.date, subject: commit.subject });
    }
  }
  return activity;
}

/** The change count a file needs to be in the top 10% of changed files (ties included). */
export function topTenPercentThreshold(changeCounts: readonly number[]): number {
  if (changeCounts.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...changeCounts].sort((a, b) => b - a);
  const top = Math.ceil(sorted.length * CURSED_TOP_FRACTION);
  return sorted[top - 1] ?? Number.POSITIVE_INFINITY;
}

/**
 * Requirement 4: a file is cursed when it is in the top 10% of files by commits in the last
 * 12 months and at least 3 of those commits are bug fixes.
 */
export function findCursed(commits: readonly Commit[], opts: CursedOptions): CursedFinding[] {
  const activity = activityByPath(commits, opts);
  const threshold = topTenPercentThreshold([...activity.values()].map((a) => a.changeCount));
  const findings: CursedFinding[] = [];
  for (const [path, entry] of activity) {
    if (entry.changeCount < threshold || entry.fixes.length < CURSED_MIN_FIXES) continue;
    const recent = [...entry.fixes].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    findings.push({
      kind: "cursed",
      path,
      changeCount: entry.changeCount,
      bugFixCount: entry.fixes.length,
      recentFixes: recent.slice(0, 3).map((f) => f.subject),
    });
  }
  return findings.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
