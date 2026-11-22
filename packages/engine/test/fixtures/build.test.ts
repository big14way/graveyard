import { expect, test } from "vitest";
import { buildFixtureRepo } from "./build.js";
import { readFile } from "fs/promises";
import { execa } from "execa";

test("buildFixtureRepo creates files", async () => {
  const spec = {
    files: {
      "src/index.ts": "export const hello = () => 'world';",
      "src/utils.ts": "export const add = (a: number, b: number) => a + b;",
    },
  };
  const { dir, cleanup } = await buildFixtureRepo(spec);

  try {
    const indexContent = await readFile(`${dir}/src/index.ts`, "utf-8");
    const utilsContent = await readFile(`${dir}/src/utils.ts`, "utf-8");

    expect(indexContent).toBe("export const hello = () => 'world';");
    expect(utilsContent).toBe("export const add = (a: number, b: number) => a + b;");
  } finally {
    await cleanup();
  }
});

test("buildFixtureRepo creates commits with correct author and date", async () => {
  const spec = {
    files: {
      "src/index.ts": "export const hello = () => 'world';",
    },
    commits: [
      {
        message: "Add initial file",
        author: { name: "Test User", email: "test@example.com" },
        date: "2024-01-15T10:30:00Z",
        changes: { "src/index.ts": "export const hello = () => 'world';" },
      },
    ],
  };
  const { dir, cleanup } = await buildFixtureRepo(spec);

  try {
    // Check commit count - files are staged once, then one commit per entry in spec.commits
    const { stdout: logOutput } = await execa("git", ["-C", dir, "log", "--oneline"]);
    const commits = logOutput
      .trim()
      .split("\n")
      .filter((l) => l.length > 0);
    expect(commits).toHaveLength(1); // One commit from spec.commits

    // Check author/date of last commit
    const { stdout: commitInfo } = await execa("git", ["-C", dir, "log", "-1", "--format=%an|%ae|%ai|%s"]);
    const [name, email, date, message] = commitInfo.trim().split("|");
    expect(name).toBe("Test User");
    expect(email).toBe("test@example.com");
    expect(message).toBe("Add initial file");
    expect(date).toContain("2024-01-15");
  } finally {
    await cleanup();
  }
});

test("buildFixtureRepo creates multiple commits", async () => {
  const spec = {
    files: {
      "src/index.ts": "export const hello = () => 'world';",
    },
    commits: [
      {
        message: "Add initial file",
        author: { name: "Test User", email: "test@example.com" },
        date: "2024-01-15T10:30:00Z",
        changes: { "src/index.ts": "export const hello = () => 'world';" },
      },
      {
        message: "Update function",
        author: { name: "Test User", email: "test@example.com" },
        date: "2024-02-15T10:30:00Z",
        changes: { "src/index.ts": "export const hello = () => 'universe';" },
      },
    ],
  };
  const { dir, cleanup } = await buildFixtureRepo(spec);

  try {
    // Check commit count
    const { stdout: logOutput } = await execa("git", ["-C", dir, "log", "--oneline"]);
    const commits = logOutput
      .trim()
      .split("\n")
      .filter((l) => l.length > 0);
    expect(commits).toHaveLength(2); // Two commits from spec.commits
  } finally {
    await cleanup();
  }
});

test("buildFixtureRepo handles renames", async () => {
  const spec = {
    files: {
      "src/old.ts": "export const foo = 1;",
    },
    commits: [
      {
        message: "Rename file",
        author: { name: "Test User", email: "test@example.com" },
        date: "2024-01-15T10:30:00Z",
        changes: {},
        renames: { "src/old.ts": "src/new.ts" },
      },
    ],
  };
  const { dir, cleanup } = await buildFixtureRepo(spec);

  try {
    // Check that new file exists and old doesn't
    const { stdout: lsOld } = await execa("git", ["-C", dir, "ls-files", "src/old.ts"]);
    const { stdout: lsNew } = await execa("git", ["-C", dir, "ls-files", "src/new.ts"]);

    expect(lsOld.trim()).toBe("");
    expect(lsNew.trim()).toBe("src/new.ts");

    // Verify git log follows the rename
    const { stdout: log } = await execa("git", ["-C", dir, "log", "--follow", '--format="%s"', "--", "src/new.ts"]);
    expect(log).toContain("Rename file");
  } finally {
    await cleanup();
  }
});
