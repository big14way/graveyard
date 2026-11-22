import { mkdtemp, writeFile, rm, mkdir, rename } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { execa } from "execa";

type CommitChange = Record<string, string | null>;
type Commit = {
  message: string;
  author: { name: string; email: string };
  date: string; // ISO
  changes: CommitChange;
  renames?: Record<string, string>;
};

export type FixtureSpec = {
  files: Record<string, string>;
  commits?: Commit[];
};

export async function buildFixtureRepo(spec: FixtureSpec): Promise<{ dir: string; cleanup(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "graveyard-fixture-"));
  const cleanup = async () => {
    try {
      await rm(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  };

  try {
    // Initialize git repo
    await execa("git", ["init", "-b", "main"], { cwd: dir });
    await execa("git", ["config", "user.name", "Test User"], { cwd: dir });
    await execa("git", ["config", "user.email", "test@example.com"], { cwd: dir });

    // Determine if we need commits
    const hasCommits = spec.commits !== undefined && spec.commits.length > 0;

    // Write initial files
    for (const [path, content] of Object.entries(spec.files)) {
      const fullPath = join(dir, path);
      const parentDir = join(fullPath, "..");
      await mkdir(parentDir, { recursive: true });
      await writeFile(fullPath, content, "utf-8");
    }

    // Stage all initial files
    await execa("git", ["add", "."], { cwd: dir });

    if (!hasCommits || spec.commits!.length === 0) {
      // No commits specified or empty commits array - commit everything in one "Initial commit"
      await execa("git", ["commit", "-m", "Initial commit"], { cwd: dir });
    } else {
      // There are commits - apply each commit in order
      // The first commit's changes apply to the already-committed initial files
      for (let i = 0; i < spec.commits.length; i++) {
        const commit = spec.commits[i];

        // Apply renames first (if any) - files must be tracked already
        if (commit.renames) {
          for (const [oldPath, newPath] of Object.entries(commit.renames)) {
            const newFullPath = join(dir, newPath);
            const newParentDir = join(newFullPath, "..");
            await mkdir(newParentDir, { recursive: true });
            // Move the actual file
            const oldFullPath = join(dir, oldPath);
            await rename(oldFullPath, newFullPath);
            // Use git add/rm instead of git mv since file was moved externally
            await execa("git", ["rm", "--cached", oldPath], { cwd: dir });
            await execa("git", ["add", newPath], { cwd: dir });
          }
        }

        // Apply changes
        for (const [path, content] of Object.entries(commit.changes)) {
          if (content === null) {
            // Delete file
            const fullPath = join(dir, path);
            try {
              await rm(fullPath, { force: true });
              await execa("git", ["rm", "--cached", path], { cwd: dir });
            } catch {
              // File might not exist
            }
          } else {
            // Write file
            const fullPath = join(dir, path);
            const parentDir = join(fullPath, "..");
            await mkdir(parentDir, { recursive: true });
            await writeFile(fullPath, content, "utf-8");
            await execa("git", ["add", path], { cwd: dir });
          }
        }

        // Commit with specified author and date
        const env = {
          ...process.env,
          GIT_AUTHOR_DATE: commit.date,
          GIT_COMMITTER_DATE: commit.date,
        };
        const author = `${commit.author.name} <${commit.author.email}>`;
        await execa(
          "git",
          ["commit", "-m", commit.message, "--author", author],
          {
            cwd: dir,
            env,
          },
        );
      }
    }

    return { dir, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
