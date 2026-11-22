import type { Commit } from "./log.js";

/**
 * Rewrite every file change so that `path` is the file's current path, following renames.
 *
 * Commits are walked newest to oldest while a map from "name at this point in history" to
 * "name today" is maintained. A change to a path that was later replaced by a different file
 * (something else was renamed onto it) belongs to no current file and is dropped.
 *
 * `commits` must be newest first, as `readHistory` returns them. `oldPath` is removed from the result.
 */
export function followRenames(commits: readonly Commit[]): Commit[] {
  const current = new Map<string, string | null>();
  const result: Commit[] = [];
  for (const commit of commits) {
    const files: Commit["files"] = [];
    const renames: Array<{ oldPath: string; path: string; target: string | null }> = [];
    for (const change of commit.files) {
      const mapped = current.get(change.path);
      const target = mapped === undefined ? change.path : mapped;
      if (target !== null) files.push({ path: target, added: change.added, deleted: change.deleted });
      if (change.oldPath !== undefined && change.oldPath !== change.path) {
        renames.push({ oldPath: change.oldPath, path: change.path, target });
      }
    }
    // Before this commit the new name did not hold this file; the old name did.
    for (const rename of renames) current.set(rename.path, null);
    for (const rename of renames) current.set(rename.oldPath, rename.target);
    result.push({ ...commit, files });
  }
  return result;
}

/** ISO date of the newest commit touching each current path. Expects output of {@link followRenames}. */
export function lastModifiedByPath(commits: readonly Commit[]): Map<string, string> {
  const latest = new Map<string, string>();
  for (const commit of commits) {
    for (const change of commit.files) {
      const known = latest.get(change.path);
      if (known === undefined || commit.date > known) latest.set(change.path, commit.date);
    }
  }
  return latest;
}
