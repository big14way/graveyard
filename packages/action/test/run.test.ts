import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execa } from "execa";
import { describe, expect, it } from "vitest";
import { buildFixtureRepo } from "../../engine/test/fixtures/build.js";
import { type CommentClient, MARKER } from "../src/comment.js";
import { runAction } from "../src/run.js";

const daysAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString();
const ann = { name: "Ann", email: "ann@example.com" };

describe("runAction", () => {
  it("comments on a pull request that adds a ghost and touches a cursed file (Requirements 9.2 to 9.5)", async () => {
    const hot = (n: number): string => `export const value = ${n};\n`;
    const repo = await buildFixtureRepo({
      files: {
        "package.json": JSON.stringify({ name: "demo", scripts: { start: "node src/main.js" } }),
        "src/main.js": 'import { value } from "./hot.js";\nimport { used } from "./lib.js";\nconsole.log(value, used);\n',
        "src/lib.js": "export const used = 1;\nexport const alreadyDead = 2;\n",
        "src/hot.js": hot(0),
      },
      commits: [
        { message: "feat: initial", author: ann, date: daysAgo(60), changes: {} },
        { message: "fix: one", author: ann, date: daysAgo(50), changes: { "src/hot.js": hot(1) } },
        { message: "fix: two", author: ann, date: daysAgo(40), changes: { "src/hot.js": hot(2) } },
        { message: "fix: three", author: ann, date: daysAgo(30), changes: { "src/hot.js": hot(3) } },
        {
          message: "feat: add helper",
          author: ann,
          date: daysAgo(1),
          changes: {
            "src/lib.js": "export const used = 1;\nexport const alreadyDead = 2;\n\nexport const fresh = 3;\n",
            "src/hot.js": hot(4),
          },
        },
      ],
    });
    try {
      const { stdout: base } = await execa("git", ["rev-parse", "HEAD~1"], { cwd: repo.dir });
      const { stdout: head } = await execa("git", ["rev-parse", "HEAD"], { cwd: repo.dir });
      const eventPath = join(repo.dir, "event.json");
      await writeFile(
        eventPath,
        JSON.stringify({ pull_request: { number: 7, base: { sha: String(base).trim() }, head: { sha: String(head).trim() } } }),
      );

      const comments: Array<{ id: number; body: string }> = [];
      const client: CommentClient = {
        listComments: () => Promise.resolve(comments.map((c) => ({ ...c }))),
        createComment: (body) => {
          comments.push({ id: 1, body });
          return Promise.resolve();
        },
        updateComment: (_id, body) => {
          comments[0] = { id: 1, body };
          return Promise.resolve();
        },
      };
      const log: string[] = [];
      const env = { workspace: repo.dir, repository: "acme/demo", eventPath, token: undefined, log: (m: string) => log.push(m) };

      expect(await runAction(env, client)).toEqual({ newGhosts: 1, cursedTouched: 1, comment: "created" });
      expect(log).toEqual(["1 new ghost(s), 1 cursed file(s) touched."]);
      const body = comments[0]?.body ?? "";
      expect(body.startsWith(MARKER)).toBe(true);
      expect(body).toContain("### 1 new ghost");
      expect(body).toContain(
        `| \`fresh\` | [\`src/lib.js\`](https://github.com/acme/demo/blob/${String(head).trim()}/src/lib.js#L4) | certain |`,
      );
      expect(body).not.toContain("alreadyDead");
      expect(body).toContain("### 1 cursed file touched");
      expect(body).toMatch(/\| \[`src\/hot\.js`\]\([^)]+\) \| 3 \| 5 \| fix: three \|/);

      // A second push with the same findings leaves the single comment alone.
      expect(await runAction(env, client)).toEqual({ newGhosts: 1, cursedTouched: 1, comment: "unchanged" });
      expect(comments).toHaveLength(1);
      // The temporary worktree for the base commit is gone.
      const { stdout: worktrees } = await execa("git", ["worktree", "list"], { cwd: repo.dir });
      expect(String(worktrees).trim().split("\n")).toHaveLength(1);
    } finally {
      await repo.cleanup();
    }
  });

  it("does nothing outside a pull request and survives a failing comment API", async () => {
    const repo = await buildFixtureRepo({ files: { "package.json": "{}", "index.js": "export const a = 1;\n" } });
    try {
      const eventPath = join(repo.dir, "event.json");
      await writeFile(eventPath, JSON.stringify({ push: true }));
      const env = { workspace: repo.dir, repository: "acme/demo", eventPath, token: undefined, log: () => undefined };
      expect(await runAction(env)).toEqual({ newGhosts: 0, cursedTouched: 0, comment: "not-a-pull-request" });

      const { stdout: head } = await execa("git", ["rev-parse", "HEAD"], { cwd: repo.dir });
      await writeFile(
        eventPath,
        JSON.stringify({ pull_request: { number: 1, base: { sha: String(head).trim() }, head: { sha: String(head).trim() } } }),
      );
      const failing: CommentClient = {
        listComments: () => Promise.reject(new Error("Resource not accessible by integration")),
        createComment: () => Promise.resolve(),
        updateComment: () => Promise.resolve(),
      };
      expect(await runAction(env, failing)).toEqual({ newGhosts: 0, cursedTouched: 0, comment: "failed" });
    } finally {
      await repo.cleanup();
    }
  });
});
