import { type GitHubClient, findGraves } from "./branches/index.js";
import { type AnalysisResult, type AnalyzeError, type Finding, type Result, type Stage, err, ok } from "./findings/types.js";
import { OUTPUT_DIRS, collectSourceFiles, findGhosts } from "./graph/index.js";
import { findCursed, findHaunted, followRenames, lastModifiedByPath, readHistory } from "./history/index.js";

export interface AnalyzeOptions {
  /** Checkout on disk. */
  dir: string;
  /** `owner/name` on GitHub. */
  repo: string;
  /** Commit the checkout is at. */
  sha: string;
  /** Needed, together with `github`, to look for graves. */
  defaultBranch?: string;
  github?: GitHubClient;
  onStage?: (stage: Stage) => void;
  /** Reference time for every date rule. Defaults to the current time. */
  now?: Date;
}

export const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const KIND_ORDER: Record<Finding["kind"], number> = { ghost: 0, haunted: 1, cursed: 2, grave: 3 };
const OUTPUT = new Set<string>(OUTPUT_DIRS);

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Deterministic order: kind, then path or branch, then line, then symbol. */
export function compareFindings(a: Finding, b: Finding): number {
  if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if (a.kind === "grave" && b.kind === "grave") return compareText(a.branch, b.branch);
  if (a.kind === "ghost" && b.kind === "ghost") {
    return compareText(a.path, b.path) || a.line - b.line || compareText(a.symbol ?? "", b.symbol ?? "");
  }
  if (a.kind !== "grave" && b.kind !== "grave") return compareText(a.path, b.path);
  return 0;
}

/**
 * Analyse a checkout and return every finding. Stages run in order (graph, history, branches,
 * scoring) and `onStage` is called before each. Never throws: failures come back as `err`.
 */
export async function analyze(opts: AnalyzeOptions): Promise<Result<AnalysisResult, AnalyzeError>> {
  if (!REPO_PATTERN.test(opts.repo)) {
    return err({ kind: "invalid-repo", message: `"${opts.repo}" is not a repository. Expected the form owner/name.` });
  }
  const now = opts.now ?? new Date();
  const warnings: string[] = [];
  const findings: Finding[] = [];
  try {
    opts.onStage?.("graph");
    const collected = await collectSourceFiles(opts.dir);
    if (!collected.ok) return err(collected.error);
    const sourceFiles = collected.value;
    const ghosts = findGhosts(opts.dir, sourceFiles);
    warnings.push(...ghosts.warnings);

    opts.onStage?.("history");
    let commitCount = 0;
    const history = await readHistory(opts.dir);
    if (!history.ok) {
      warnings.push(`haunted houses and cursed files skipped: ${history.error.message}`);
      findings.push(...ghosts.findings);
    } else {
      const { boundary } = history.value;
      const commits = followRenames(history.value.commits);
      commitCount = commits.length;
      if (boundary.size > 0) {
        warnings.push(
          "this is a shallow clone: haunted houses are only reported for files created within the fetched history",
        );
      }
      const lastModified = lastModifiedByPath(commits);
      for (const ghost of ghosts.findings) {
        findings.push({ ...ghost, lastModified: lastModified.get(ghost.path) ?? "" });
      }
      const currentFiles = new Set(sourceFiles.filter((f) => !f.split("/").some((segment) => OUTPUT.has(segment))));
      findings.push(...findHaunted(commits, { now, currentFiles, boundary }));
      findings.push(...findCursed(commits, { now, currentFiles, boundary }));
    }

    opts.onStage?.("branches");
    let branches = 0;
    if (opts.github && opts.defaultBranch !== undefined) {
      const [owner = "", name = ""] = opts.repo.split("/");
      const graves = await findGraves({ client: opts.github, owner, repo: name, defaultBranch: opts.defaultBranch, now });
      findings.push(...graves.findings);
      warnings.push(...graves.warnings);
      branches = graves.branchesChecked;
    } else {
      warnings.push("graves skipped: no GitHub client");
    }

    opts.onStage?.("scoring");
    findings.sort(compareFindings);
    const summary = { ghosts: 0, haunted: 0, cursed: 0, graves: 0, deadLines: 0 };
    for (const finding of findings) {
      if (finding.kind === "ghost") {
        summary.ghosts++;
        summary.deadLines += finding.deadLines;
      } else if (finding.kind === "haunted") summary.haunted++;
      else if (finding.kind === "cursed") summary.cursed++;
      else summary.graves++;
    }
    return ok({
      repo: opts.repo,
      sha: opts.sha,
      analyzedAt: now.toISOString(),
      findings,
      summary,
      stats: { sourceFiles: sourceFiles.length, commits: commitCount, branches },
      warnings,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return err({ kind: "internal", message: `Analysis failed: ${message.split("\n")[0] ?? message}` });
  }
}
