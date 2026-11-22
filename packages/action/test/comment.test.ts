import type { CursedFinding, GhostFinding } from "@graveyard/engine";
import { describe, expect, it } from "vitest";
import { type CommentClient, MARKER, ghostKey, newGhosts, renderComment, touchedCursed, upsertComment } from "../src/comment.js";

const ghost = (path: string, symbol: string | undefined, line = 1, confidence: GhostFinding["confidence"] = "certain"): GhostFinding => ({
  kind: "ghost",
  subtype: symbol === undefined ? "file" : "export",
  path,
  line,
  ...(symbol === undefined ? {} : { symbol }),
  lastModified: "",
  reason: "",
  confidence,
  deadLines: 1,
});
const cursed = (path: string, bugFixCount = 3): CursedFinding => ({
  kind: "cursed",
  path,
  changeCount: 12,
  bugFixCount,
  recentFixes: ["fix: a | b\nbody", "fix: older"],
});

function memoryClient(initial: Array<{ id: number; body: string }> = []) {
  const comments = [...initial];
  const calls: string[] = [];
  const client: CommentClient = {
    listComments: () => Promise.resolve(comments.map((c) => ({ ...c }))),
    createComment: (body) => {
      calls.push("create");
      comments.push({ id: comments.length + 100, body });
      return Promise.resolve();
    },
    updateComment: (id, body) => {
      calls.push(`update:${id}`);
      const target = comments.find((c) => c.id === id);
      if (target) target.body = body;
      return Promise.resolve();
    },
  };
  return { client, comments, calls };
}

describe("newGhosts (Requirement 9.3)", () => {
  it("reports ghosts that are at the head but not at the base, ignoring line moves", () => {
    const base = [ghost("a.ts", "old", 10), ghost("b.ts", undefined)];
    const head = [
      ghost("a.ts", "old", 42),
      ghost("a.ts", "fresh", 50),
      ghost("b.ts", undefined),
      ghost("c.ts", undefined),
      ghost("c.ts", "old"),
    ];
    expect(newGhosts(base, head).map(ghostKey)).toEqual(["export:a.ts:fresh", "file:c.ts:", "export:c.ts:old"]);
    expect(newGhosts(head, head)).toEqual([]);
    expect(newGhosts([], [])).toEqual([]);
  });
});

describe("touchedCursed (Requirement 9.4)", () => {
  it("keeps only the cursed files the pull request changes", () => {
    expect(touchedCursed([cursed("src/a.ts"), cursed("src/b.ts")], ["src/b.ts", "README.md"]).map((c) => c.path)).toEqual(["src/b.ts"]);
    expect(touchedCursed([cursed("src/a.ts")], [])).toEqual([]);
  });
});

describe("renderComment", () => {
  const base = { repo: "acme/demo", headSha: "abcdef1234567890" };

  it("names each new ghost with its symbol and file, certain ones first", () => {
    const body = renderComment({
      ...base,
      ghosts: [ghost("src/x y.ts", "maybe", 7, "uncertain"), ghost("src/a.ts", "fresh", 12), ghost("src/dead.ts", undefined)],
      cursed: [],
    });
    expect(body.startsWith(`${MARKER}\n## Graveyard\n`)).toBe(true);
    expect(body).toContain("### 3 new ghosts");
    const rows = body.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| Symbol"));
    expect(rows).toEqual([
      "| `fresh` | [`src/a.ts`](https://github.com/acme/demo/blob/abcdef1234567890/src/a.ts#L12) | certain |",
      "| *(whole file)* | [`src/dead.ts`](https://github.com/acme/demo/blob/abcdef1234567890/src/dead.ts) | certain |",
      "| `maybe` | [`src/x y.ts`](https://github.com/acme/demo/blob/abcdef1234567890/src/x%20y.ts#L7) | uncertain |",
    ]);
    expect(body).toContain("Uncertain means");
    expect(body).toContain("Checked at abcdef1");
  });

  it("names each touched cursed file with its bug-fix count", () => {
    const body = renderComment({ ...base, ghosts: [], cursed: [cursed("src/hot.ts", 9)] });
    expect(body).toContain("### 1 cursed file touched");
    expect(body).toContain(
      "| [`src/hot.ts`](https://github.com/acme/demo/blob/abcdef1234567890/src/hot.ts) | 9 | 12 | fix: a \\| b body |",
    );
    expect(body).not.toContain("new ghost");
  });

  it("says so when there is nothing to report, and truncates long lists", () => {
    expect(renderComment({ ...base, ghosts: [], cursed: [] })).toContain("No new ghosts, and no cursed files were disturbed.");
    const many = Array.from({ length: 25 }, (_, i) => ghost(`src/f${i}.ts`, `s${i}`));
    const body = renderComment({ ...base, ghosts: many, cursed: [] });
    expect(body).toContain("### 25 new ghosts");
    expect(body).toContain("| ...and 5 more | | |");
    expect(body.split("\n").filter((l) => l.startsWith("| `s")).length).toBe(20);
  });
});

describe("upsertComment (Requirement 9.5)", () => {
  it("creates one comment, then updates that same comment", async () => {
    const { client, comments, calls } = memoryClient([{ id: 1, body: "someone else's comment" }]);
    expect(await upsertComment(client, `${MARKER}\nfirst`, true)).toBe("created");
    expect(await upsertComment(client, `${MARKER}\nsecond`, true)).toBe("updated");
    expect(await upsertComment(client, `${MARKER}\nsecond`, true)).toBe("unchanged");
    expect(await upsertComment(client, `${MARKER}\nall clear`, false)).toBe("updated");
    expect(calls).toEqual(["create", "update:101", "update:101"]);
    expect(comments.map((c) => c.body)).toEqual(["someone else's comment", `${MARKER}\nall clear`]);
  });

  it("stays silent when there is nothing to report and no earlier comment", async () => {
    const { client, calls } = memoryClient();
    expect(await upsertComment(client, `${MARKER}\nall clear`, false)).toBe("skipped");
    expect(calls).toEqual([]);
  });
});
