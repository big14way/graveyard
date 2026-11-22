import { describe, expect, it } from "vitest";
import { normaliseEmail } from "../../src/history/authors.js";
import { parseLog, parseRename, readHistory } from "../../src/history/log.js";
import { followRenames, lastModifiedByPath } from "../../src/history/paths.js";
import { buildFixtureRepo } from "../fixtures/build.js";

const record = (fields: string[], lines: string[] = []): string =>
  `\x1e${fields.join("\x1f")}\n${lines.length > 0 ? `\n${lines.join("\n")}\n` : ""}`;

describe("parseLog", () => {
  it("parses commits with numstat lines", () => {
    const text =
      record(["abc123", "Ann@Example.com", "Ann", "2026-03-01T10:00:00+01:00", "fix: parser"], ["10\t2\tsrc/a.ts", "0\t5\tsrc/b.ts"]) +
      record(["def456", "bob@example.com", "Bob", "2026-02-01T00:00:00Z", "feat: add"], ["3\t0\tREADME.md"]);
    expect(parseLog(text)).toEqual([
      {
        sha: "abc123",
        email: "Ann@Example.com",
        name: "Ann",
        date: "2026-03-01T09:00:00.000Z",
        subject: "fix: parser",
        files: [
          { path: "src/a.ts", added: 10, deleted: 2 },
          { path: "src/b.ts", added: 0, deleted: 5 },
        ],
      },
      {
        sha: "def456",
        email: "bob@example.com",
        name: "Bob",
        date: "2026-02-01T00:00:00.000Z",
        subject: "feat: add",
        files: [{ path: "README.md", added: 3, deleted: 0 }],
      },
    ]);
  });

  it("treats binary files as zero lines and keeps commits without files", () => {
    const text =
      record(["a1", "a@x.io", "A", "2026-01-01T00:00:00Z", "add logo"], ["-\t-\tlogo.png"]) +
      record(["b2", "a@x.io", "A", "2026-01-02T00:00:00Z", "empty"]);
    const commits = parseLog(text);
    expect(commits[0]?.files).toEqual([{ path: "logo.png", added: 0, deleted: 0 }]);
    expect(commits[1]).toMatchObject({ sha: "b2", files: [] });
  });

  it("keeps empty subjects and subjects containing tabs or the field separator", () => {
    const commits = parseLog(
      record(["a1", "a@x.io", "A", "2026-01-01T00:00:00Z", ""], ["1\t0\ta.ts"]) +
        record(["b2", "a@x.io", "A", "2026-01-02T00:00:00Z", "tab\there", "and more"], ["1\t0\tb.ts"]),
    );
    expect(commits.map((c) => c.subject)).toEqual(["", "tab\there\x1fand more"]);
    expect(commits[1]?.files).toEqual([{ path: "b.ts", added: 1, deleted: 0 }]);
  });

  it("returns nothing for empty or malformed input", () => {
    expect(parseLog("")).toEqual([]);
    expect(parseLog("\x1enot a record\n")).toEqual([]);
  });
});

describe("parseRename", () => {
  it("expands every rename form git prints", () => {
    expect(parseRename("src/a.ts")).toEqual({ path: "src/a.ts" });
    expect(parseRename("old.ts => new.ts")).toEqual({ oldPath: "old.ts", path: "new.ts" });
    expect(parseRename("src/{a => b}/x.ts")).toEqual({ oldPath: "src/a/x.ts", path: "src/b/x.ts" });
    expect(parseRename("src/{old.ts => new.ts}")).toEqual({ oldPath: "src/old.ts", path: "src/new.ts" });
    expect(parseRename("{lib => src}/x.ts")).toEqual({ oldPath: "lib/x.ts", path: "src/x.ts" });
    expect(parseRename("src/{ => core}/x.ts")).toEqual({ oldPath: "src/x.ts", path: "src/core/x.ts" });
    expect(parseRename("src/{core => }/x.ts")).toEqual({ oldPath: "src/core/x.ts", path: "src/x.ts" });
  });
});

describe("normaliseEmail", () => {
  it("lowercases and merges GitHub noreply forms", () => {
    expect(normaliseEmail("Ann@Example.COM ")).toBe("ann@example.com");
    expect(normaliseEmail("12345+Octo-Cat@users.noreply.github.com")).toBe("octo-cat@users.noreply.github.com");
    expect(normaliseEmail("octo-cat@users.noreply.github.com")).toBe("octo-cat@users.noreply.github.com");
  });
});

describe("followRenames", () => {
  const commit = (sha: string, files: Array<{ path: string; oldPath?: string }>) => ({
    sha,
    email: "a@x.io",
    name: "A",
    date: "2026-01-01T00:00:00.000Z",
    subject: sha,
    files: files.map((f) => ({ ...f, added: 1, deleted: 0 })),
  });

  it("attributes old names to the current path through a chain of renames", () => {
    const followed = followRenames([
      commit("c4", [{ path: "c.ts" }]),
      commit("c3", [{ path: "c.ts", oldPath: "b.ts" }]),
      commit("c2", [{ path: "b.ts", oldPath: "a.ts" }]),
      commit("c1", [{ path: "a.ts" }, { path: "other.ts" }]),
    ]);
    expect(followed.map((c) => c.files.map((f) => f.path))).toEqual([["c.ts"], ["c.ts"], ["c.ts"], ["c.ts", "other.ts"]]);
    expect(followed.every((c) => c.files.every((f) => !("oldPath" in f)))).toBe(true);
  });

  it("does not credit a reused path with the history of the file it replaced", () => {
    const followed = followRenames([
      commit("c3", [{ path: "b.ts", oldPath: "a.ts" }]),
      commit("c2", [{ path: "a.ts" }]),
      commit("c1", [{ path: "b.ts" }]),
    ]);
    expect(followed.map((c) => c.files.map((f) => f.path))).toEqual([["b.ts"], ["b.ts"], []]);
  });
});

describe("readHistory", () => {
  it("reads a real repository and follows a rename to the new path", async () => {
    const ann = { name: "Ann", email: "ann@example.com" };
    const bob = { name: "Bob", email: "1+bob@users.noreply.github.com" };
    const body = Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i};`).join("\n");
    const repo = await buildFixtureRepo({
      files: { "src/old-name.ts": `${body}\n`, "README.md": "# hi\n" },
      commits: [
        { message: "feat: start", author: ann, date: "2025-01-10T12:00:00Z", changes: {} },
        {
          message: "refactor: move",
          author: bob,
          date: "2025-02-10T12:00:00Z",
          changes: {},
          renames: { "src/old-name.ts": "src/new-name.ts" },
        },
        {
          message: "fix: tweak",
          author: bob,
          date: "2025-03-10T12:00:00Z",
          changes: { "src/new-name.ts": `${body}\nexport const extra = 1;\n` },
        },
      ],
    });
    try {
      const history = await readHistory(repo.dir);
      expect(history.ok).toBe(true);
      if (!history.ok) return;
      expect(history.value.boundary.size).toBe(0);
      expect(history.value.commits.map((c) => [c.subject, c.name, c.date])).toEqual([
        ["fix: tweak", "Bob", "2025-03-10T12:00:00.000Z"],
        ["refactor: move", "Bob", "2025-02-10T12:00:00.000Z"],
        ["feat: start", "Ann", "2025-01-10T12:00:00.000Z"],
      ]);
      expect(history.value.commits[1]?.files).toEqual([{ oldPath: "src/old-name.ts", path: "src/new-name.ts", added: 0, deleted: 0 }]);
      const followed = followRenames(history.value.commits);
      expect(followed[2]?.files.map((f) => [f.path, f.added]).sort()).toEqual([
        ["README.md", 1],
        ["src/new-name.ts", 30],
      ]);
      expect(lastModifiedByPath(followed).get("src/new-name.ts")).toBe("2025-03-10T12:00:00.000Z");
    } finally {
      await repo.cleanup();
    }
  });

  it("reports an error for a directory that is not a repository", async () => {
    const result = await readHistory("/nonexistent/graveyard/path");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("internal");
  });
});
