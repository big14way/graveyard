import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { findCursed } from "../../src/history/cursed.js";
import { findHaunted, ownershipByPath } from "../../src/history/haunted.js";
import type { Commit } from "../../src/history/log.js";
import { followRenames } from "../../src/history/paths.js";
import { arbHistory } from "../arbitraries.js";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const RUNS = 200;
const DAY = 86_400_000;
const FIX = /\b(fix|fixes|fixed|bug|hotfix|revert|regression)\b/i;

/** Generated history as engine commits, newest first, with a random number of added lines each. */
const arbCommits: fc.Arbitrary<Commit[]> = arbHistory(NOW).chain((history) =>
  fc.array(fc.integer({ min: 0, max: 60 }), { minLength: history.length, maxLength: history.length }).map((lines) =>
    history
      .map((entry, i) => ({
        sha: `c${i}`,
        email: entry.author.email,
        name: entry.author.name,
        date: entry.date,
        subject: entry.message,
        files: [{ path: entry.path, added: lines[i] ?? 0, deleted: 0 }],
      }))
      .reverse(),
  ),
);
const ALL_FILES = new Set(Array.from({ length: 10 }, (_, i) => `src/f${i}.ts`));

describe("history properties", () => {
  // Feature: graveyard-core, Property 5: Ownership shares sum to 100%.
  // Validates: Requirements 3.1, 3.2
  it("Property 5: shares sum to 100% and haunted holds exactly when the rule does", () => {
    fc.assert(
      fc.property(arbCommits, (commits) => {
        const ownership = ownershipByPath(commits);
        for (const entry of ownership.values()) {
          let sum = 0;
          for (const lines of entry.byAuthor.values()) sum += lines / entry.total;
          expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
        }

        // Independent model: totals per (path, email) and last commit per email.
        const lastSeen = new Map<string, number>();
        const lines = new Map<string, Map<string, number>>();
        for (const c of commits) {
          lastSeen.set(c.email, Math.max(lastSeen.get(c.email) ?? 0, Date.parse(c.date)));
          for (const f of c.files) {
            const perAuthor = lines.get(f.path) ?? new Map<string, number>();
            perAuthor.set(c.email, (perAuthor.get(c.email) ?? 0) + f.added);
            lines.set(f.path, perAuthor);
          }
        }
        const expected: string[] = [];
        for (const [path, perAuthor] of lines) {
          const total = [...perAuthor.values()].reduce((a, b) => a + b, 0);
          if (total < 20) continue;
          const top = Math.max(...perAuthor.values());
          const owners = [...perAuthor]
            .filter(([, n]) => n === top)
            .map(([email]) => email)
            .sort();
          const owner = owners[0] ?? "";
          const goneDays = (NOW.getTime() - (lastSeen.get(owner) ?? 0)) / DAY;
          if (top / total >= 0.8 && goneDays >= 180) expected.push(path);
        }

        const findings = findHaunted(commits, { now: NOW, currentFiles: ALL_FILES });
        expect(findings.map((f) => f.path)).toEqual(expected.sort());
        for (const finding of findings) {
          expect(finding.ownerShare).toBeGreaterThanOrEqual(0.8);
          expect(finding.ownerShare).toBeLessThanOrEqual(1);
          expect(NOW.getTime() - Date.parse(finding.ownerLastCommit)).toBeGreaterThanOrEqual(180 * DAY);
        }
      }),
      { numRuns: RUNS },
    );
  });

  // Feature: graveyard-core, Property 6: Cursed means exactly both conditions.
  // Validates: Requirements 4.1, 4.2, 4.3
  it("Property 6: a file is cursed if and only if both conditions hold", () => {
    fc.assert(
      fc.property(arbCommits, (commits) => {
        const changes = new Map<string, number>();
        const fixes = new Map<string, number>();
        for (const c of commits) {
          const age = NOW.getTime() - Date.parse(c.date);
          if (age >= 365 * DAY || age < 0) continue;
          for (const f of c.files) {
            changes.set(f.path, (changes.get(f.path) ?? 0) + 1);
            if (FIX.test(c.subject)) fixes.set(f.path, (fixes.get(f.path) ?? 0) + 1);
          }
        }
        const ranked = [...changes.values()].sort((a, b) => b - a);
        const cut = ranked[Math.ceil(ranked.length * 0.1) - 1] ?? Number.POSITIVE_INFINITY;
        const expected = [...changes]
          .filter(([path, count]) => count >= cut && (fixes.get(path) ?? 0) >= 3)
          .map(([path]) => path)
          .sort();

        const findings = findCursed(commits, { now: NOW, currentFiles: ALL_FILES });
        expect(findings.map((f) => f.path)).toEqual(expected);
        for (const finding of findings) {
          expect(finding.changeCount).toBe(changes.get(finding.path));
          expect(finding.bugFixCount).toBe(fixes.get(finding.path));
          expect(finding.recentFixes.length).toBe(Math.min(3, finding.bugFixCount));
          expect(finding.recentFixes.every((s) => FIX.test(s))).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });

  // Feature: graveyard-core, Property 7: Rename following.
  // Validates: Requirements 3.1, 4.1
  it("Property 7: with renames, changes land on the current path and totals are unchanged", () => {
    const arbRenamed = arbCommits.chain((commits) =>
      fc.array(fc.nat({ max: Math.max(commits.length - 1, 0) }), { maxLength: 6 }).map((points) => ({ commits, points: new Set(points) })),
    );
    fc.assert(
      fc.property(arbRenamed, ({ commits, points }) => {
        // Replay oldest to newest; at each chosen commit the file it touches is renamed first.
        const nameOf = new Map<string, string>();
        let renames = 0;
        const replayed: Commit[] = [];
        const oldestFirst = [...commits].reverse();
        oldestFirst.forEach((c, i) => {
          const files = c.files.map((f) => {
            const lineage = f.path;
            const before = nameOf.get(lineage) ?? lineage;
            if (!points.has(i)) return { ...f, path: before };
            const after = `src/renamed-${renames++}.ts`;
            nameOf.set(lineage, after);
            return { ...f, path: after, oldPath: before };
          });
          replayed.push({ ...c, files });
        });
        const followed = followRenames(replayed.reverse());

        const count = (list: readonly Commit[]): Map<string, number> => {
          const counts = new Map<string, number>();
          for (const c of list) for (const f of c.files) counts.set(f.path, (counts.get(f.path) ?? 0) + 1);
          return counts;
        };
        const original = count(commits);
        const after = count(followed);
        const total = (m: Map<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);
        expect(total(after)).toBe(total(original));
        for (const [lineage, n] of original) expect(after.get(nameOf.get(lineage) ?? lineage)).toBe(n);
        expect(followed.every((c) => c.files.every((f) => !("oldPath" in f)))).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });
});
