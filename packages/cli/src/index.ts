#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { type AnalysisResult, REPO_PATTERN, type Stage, analyze, createOctokitClient } from "@graveyard/engine";
import { execa } from "execa";

export interface Io {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Record<string, string | undefined>;
  cwd: string;
}

const USAGE = `Usage: graveyard analyze <path> [options]

Options:
  --repo <owner/name>   GitHub repository (default: the origin remote)
  --out <file>          Where to write the findings (default: graveyard.json)
  --no-branches         Do not ask GitHub about abandoned branches
  -h, --help            Show this help

Set GITHUB_TOKEN to look for abandoned branches (graves).`;

const STAGE_LABELS: Record<Stage, string> = {
  cloning: "Cloning",
  graph: "Building the import graph",
  history: "Reading git history",
  branches: "Checking branches",
  scoring: "Scoring",
};

/** `owner/name` from a GitHub remote URL (https, ssh or git protocol), or undefined. */
export function parseRemoteUrl(url: string): string | undefined {
  const match = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
  if (!match) return undefined;
  const repo = `${match[1]}/${match[2]}`;
  return REPO_PATTERN.test(repo) ? repo : undefined;
}

async function git(dir: string, args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await execa("git", ["-C", dir, ...args]);
    const value = String(stdout).trim();
    return value === "" ? undefined : value;
  } catch {
    return undefined;
  }
}

export function summarise(result: AnalysisResult): string {
  const { ghosts, haunted, cursed, graves, deadLines } = result.summary;
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
  return [
    plural(ghosts, "ghost", "ghosts") + ` (${plural(deadLines, "dead line", "dead lines")})`,
    plural(haunted, "haunted house", "haunted houses"),
    plural(cursed, "cursed file", "cursed files"),
    plural(graves, "grave", "graves"),
  ].join(", ");
}

/** Run the CLI. Returns the process exit code. */
export async function run(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        repo: { type: "string" },
        out: { type: "string" },
        "no-branches": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}\n`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.stdout(`${USAGE}\n`);
    return 0;
  }
  const [command, target] = positionals;
  if (command !== "analyze" || target === undefined || positionals.length > 2) {
    io.stderr(`${USAGE}\n`);
    return 1;
  }

  const dir = path.resolve(io.cwd, target);
  let repo = values.repo;
  if (repo === undefined) {
    const remote = await git(dir, ["remote", "get-url", "origin"]);
    repo = remote === undefined ? undefined : parseRemoteUrl(remote);
    if (repo === undefined) {
      io.stderr("Could not work out the GitHub repository from the origin remote. Pass --repo owner/name.\n");
      return 1;
    }
  }
  const sha = (await git(dir, ["rev-parse", "HEAD"])) ?? "unknown";
  const remoteHead = await git(dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const defaultBranch = remoteHead?.replace(/^origin\//, "") ?? (await git(dir, ["branch", "--show-current"]));

  const token = io.env["GITHUB_TOKEN"];
  const useGitHub = !values["no-branches"] && token !== undefined && token !== "" && defaultBranch !== undefined;
  const result = await analyze({
    dir,
    repo,
    sha,
    ...(defaultBranch !== undefined ? { defaultBranch } : {}),
    ...(useGitHub ? { github: createOctokitClient(token) } : {}),
    onStage: (stage) => io.stderr(`${STAGE_LABELS[stage]}...\n`),
  });
  if (!result.ok) {
    io.stderr(`${result.error.message}\n`);
    return 1;
  }

  const out = path.resolve(io.cwd, values.out ?? "graveyard.json");
  try {
    await writeFile(out, `${JSON.stringify(result.value, null, 2)}\n`, "utf8");
  } catch (error) {
    io.stderr(`Could not write ${out}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  for (const warning of result.value.warnings) io.stderr(`Note: ${warning}\n`);
  io.stdout(`${repo}: ${summarise(result.value)}. Findings written to ${out}\n`);
  return 0;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  const code = await run(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    env: process.env,
    cwd: process.cwd(),
  });
  process.exit(code);
}
