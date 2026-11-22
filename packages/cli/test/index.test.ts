import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildFixtureRepo } from "../../engine/test/fixtures/build.js";
import { type Io, parseRemoteUrl, run, summarise } from "../src/index.js";

function capture(cwd: string, env: Record<string, string | undefined> = {}): { io: Io; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t), env, cwd }, out, err };
}

describe("parseRemoteUrl", () => {
  it("reads owner/name from every GitHub remote form", () => {
    expect(parseRemoteUrl("https://github.com/acme/widgets.git")).toBe("acme/widgets");
    expect(parseRemoteUrl("https://github.com/acme/widgets")).toBe("acme/widgets");
    expect(parseRemoteUrl("https://github.com/acme/widgets/")).toBe("acme/widgets");
    expect(parseRemoteUrl("git@github.com:acme/widgets.git")).toBe("acme/widgets");
    expect(parseRemoteUrl("ssh://git@github.com/acme/widgets.git\n")).toBe("acme/widgets");
    expect(parseRemoteUrl("https://user:token@github.com/acme/my.repo-name.git")).toBe("acme/my.repo-name");
  });
  it("rejects anything else", () => {
    expect(parseRemoteUrl("https://gitlab.com/acme/widgets.git")).toBeUndefined();
    expect(parseRemoteUrl("https://github.com/acme")).toBeUndefined();
    expect(parseRemoteUrl("")).toBeUndefined();
  });
});

describe("summarise", () => {
  it("uses singular and plural forms", () => {
    const base = { repo: "a/b", sha: "x", analyzedAt: "", findings: [], warnings: [], stats: { sourceFiles: 0, commits: 0, branches: 0 } };
    expect(summarise({ ...base, summary: { ghosts: 1, haunted: 1, cursed: 1, graves: 1, deadLines: 1 } })).toBe(
      "1 ghost (1 dead line), 1 haunted house, 1 cursed file, 1 grave",
    );
    expect(summarise({ ...base, summary: { ghosts: 2, haunted: 0, cursed: 3, graves: 0, deadLines: 40 } })).toBe(
      "2 ghosts (40 dead lines), 0 haunted houses, 3 cursed files, 0 graves",
    );
  });
});

describe("graveyard analyze", () => {
  it("analyses a checkout and writes graveyard.json (Requirement 9.1)", async () => {
    const repo = await buildFixtureRepo({
      files: {
        "package.json": JSON.stringify({ name: "demo", scripts: { start: "node src/main.js" } }),
        "src/main.js": 'import { used } from "./lib.js";\nconsole.log(used);\n',
        "src/lib.js": "export const used = 1;\nexport const unused = 2;\n",
      },
    });
    try {
      const { io, out, err } = capture(repo.dir);
      const code = await run(["analyze", ".", "--repo", "acme/demo", "--out", "result.json"], io);
      expect(err.join("")).toBe(
        "Building the import graph...\nReading git history...\nChecking branches...\nScoring...\nNote: graves skipped: no GitHub client\n",
      );
      expect(code).toBe(0);
      expect(out.join("")).toBe(
        `acme/demo: 1 ghost (1 dead line), 0 haunted houses, 0 cursed files, 0 graves. Findings written to ${join(repo.dir, "result.json")}\n`,
      );
      const written = JSON.parse(await readFile(join(repo.dir, "result.json"), "utf8")) as {
        repo: string;
        sha: string;
        findings: Array<{ symbol?: string }>;
      };
      expect(written.repo).toBe("acme/demo");
      expect(written.sha).toMatch(/^[0-9a-f]{40}$/);
      expect(written.findings.map((f) => f.symbol)).toEqual(["unused"]);
    } finally {
      await repo.cleanup();
    }
  });

  it("explains how to fix a missing repository name", async () => {
    const repo = await buildFixtureRepo({ files: { "a.js": "export {};\n" } });
    try {
      const { io, err } = capture(repo.dir);
      expect(await run(["analyze", "."], io)).toBe(1);
      expect(err.join("")).toBe("Could not work out the GitHub repository from the origin remote. Pass --repo owner/name.\n");
    } finally {
      await repo.cleanup();
    }
  });

  it("prints usage for bad arguments and help", async () => {
    const bad = capture("/tmp");
    expect(await run(["frobnicate"], bad.io)).toBe(1);
    expect(bad.err.join("")).toMatch(/^Usage: graveyard analyze <path>/);
    const unknown = capture("/tmp");
    expect(await run(["analyze", ".", "--wat"], unknown.io)).toBe(1);
    expect(unknown.err.join("")).toMatch(/Unknown option '--wat'/);
    const help = capture("/tmp");
    expect(await run(["--help"], help.io)).toBe(0);
    expect(help.out.join("")).toMatch(/--no-branches/);
  });

  it("reports analysis errors with exit code 1", async () => {
    const { io, err } = capture("/tmp");
    expect(await run(["analyze", "/nonexistent/graveyard", "--repo", "acme/none"], io)).toBe(1);
    expect(err.join("")).toMatch(/No JavaScript or TypeScript source files were found/);
  });
});
