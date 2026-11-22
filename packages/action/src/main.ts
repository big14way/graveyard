import { appendFileSync } from "node:fs";
import { runAction } from "./run.js";

function input(name: string): string | undefined {
  const value = process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

async function main(): Promise<void> {
  const workspace = process.env["GITHUB_WORKSPACE"];
  const repository = process.env["GITHUB_REPOSITORY"];
  const eventPath = process.env["GITHUB_EVENT_PATH"];
  if (!workspace || !repository || !eventPath) throw new Error("This action must run inside GitHub Actions.");

  const result = await runAction({
    workspace,
    repository,
    eventPath,
    token: input("github-token") ?? process.env["GITHUB_TOKEN"],
    log: (message) => console.log(message),
  });

  const outputFile = process.env["GITHUB_OUTPUT"];
  if (outputFile) appendFileSync(outputFile, `new-ghosts=${result.newGhosts}\ncursed-touched=${result.cursedTouched}\n`);
  if (input("fail-on-new-ghosts") === "true" && result.newGhosts > 0) {
    console.log(`::error::This pull request adds ${result.newGhosts} new ghost(s).`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.log(`::error::${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
