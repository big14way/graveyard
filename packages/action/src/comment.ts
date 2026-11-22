import type { CursedFinding, GhostFinding } from "@graveyard/engine";

/** Hidden marker that identifies Graveyard's one comment on a pull request (Requirement 9.5). */
export const MARKER = "<!-- graveyard -->";
const MAX_ROWS = 20;

/** Identity of a ghost across commits. The line is left out because unrelated edits move it. */
export function ghostKey(ghost: GhostFinding): string {
  return `${ghost.subtype}:${ghost.path}:${ghost.symbol ?? ""}`;
}

/** Requirement 9.3: ghosts present at the head of the pull request that were not at its base. */
export function newGhosts(base: readonly GhostFinding[], head: readonly GhostFinding[]): GhostFinding[] {
  const known = new Set(base.map(ghostKey));
  return head.filter((ghost) => !known.has(ghostKey(ghost)));
}

/** Requirement 9.4: cursed files that the pull request modifies. */
export function touchedCursed(cursed: readonly CursedFinding[], changedFiles: readonly string[]): CursedFinding[] {
  const changed = new Set(changedFiles);
  return cursed.filter((file) => changed.has(file.path));
}

function code(text: string): string {
  return `\`${text.replace(/`/g, "'")}\``;
}

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function limited<T>(items: readonly T[], row: (item: T) => string): string[] {
  const rows = items.slice(0, MAX_ROWS).map(row);
  if (items.length > MAX_ROWS) rows.push(`| ...and ${items.length - MAX_ROWS} more | | |`);
  return rows;
}

export interface CommentInput {
  repo: string;
  headSha: string;
  ghosts: readonly GhostFinding[];
  cursed: readonly CursedFinding[];
}

/** The body of Graveyard's comment. Always starts with {@link MARKER}. */
export function renderComment(input: CommentInput): string {
  const { repo, headSha, ghosts, cursed } = input;
  const link = (path: string, line?: number): string =>
    `[${code(path)}](https://github.com/${repo}/blob/${headSha}/${path.split("/").map(encodeURIComponent).join("/")}${line === undefined ? "" : `#L${line}`})`;
  const lines = [MARKER, "## Graveyard"];

  if (ghosts.length === 0 && cursed.length === 0) {
    lines.push("", "No new ghosts, and no cursed files were disturbed. Rest easy.");
  }
  if (ghosts.length > 0) {
    const certain = ghosts.filter((g) => g.confidence === "certain");
    const sorted = [...certain, ...ghosts.filter((g) => g.confidence !== "certain")];
    lines.push(
      "",
      `### ${ghosts.length === 1 ? "1 new ghost" : `${ghosts.length} new ghosts`}`,
      "",
      "This pull request adds code that nothing uses.",
      "",
      "| Symbol | File | Confidence |",
      "|---|---|---|",
      ...limited(
        sorted,
        (g) =>
          `| ${g.subtype === "file" ? "*(whole file)*" : code(g.symbol ?? "")} | ${link(g.path, g.subtype === "file" ? undefined : g.line)} | ${g.confidence} |`,
      ),
    );
    if (certain.length < ghosts.length) {
      lines.push("", "Uncertain means the code might be loaded dynamically or by a framework, so Graveyard cannot prove it is unused.");
    }
  }
  if (cursed.length > 0) {
    lines.push(
      "",
      `### ${cursed.length === 1 ? "1 cursed file" : `${cursed.length} cursed files`} touched`,
      "",
      "These files change often and have needed repeated bug fixes in the last 12 months. Review changes to them with extra care.",
      "",
      "| File | Bug fixes | Changes | Most recent fix |",
      "|---|---:|---:|---|",
      ...limited(cursed, (c) => `| ${link(c.path)} | ${c.bugFixCount} | ${c.changeCount} | ${cell(c.recentFixes[0] ?? "")} |`),
    );
  }
  lines.push("", `<sub>Checked at ${headSha.slice(0, 7)} by [Graveyard](https://github.com/big14way/graveyard).</sub>`);
  return `${lines.join("\n")}\n`;
}

/** The slice of the GitHub API needed to keep one comment up to date. */
export interface CommentClient {
  listComments(): Promise<Array<{ id: number; body: string }>>;
  createComment(body: string): Promise<void>;
  updateComment(id: number, body: string): Promise<void>;
}

export type UpsertOutcome = "created" | "updated" | "unchanged" | "skipped";

/**
 * Requirement 9.5: update Graveyard's existing comment instead of adding another. When there is
 * nothing to report and no earlier comment, stay silent.
 */
export async function upsertComment(client: CommentClient, body: string, hasFindings: boolean): Promise<UpsertOutcome> {
  const existing = (await client.listComments()).find((comment) => comment.body.includes(MARKER));
  if (!existing) {
    if (!hasFindings) return "skipped";
    await client.createComment(body);
    return "created";
  }
  if (existing.body === body) return "unchanged";
  await client.updateComment(existing.id, body);
  return "updated";
}
