export type Confidence = "certain" | "uncertain";

export type Finding =
  | {
      kind: "ghost";
      subtype: "export" | "file";
      path: string;
      line: number;
      symbol?: string;
      lastModified: string;
      reason: string;
      confidence: Confidence;
      deadLines: number;
    }
  | {
      kind: "haunted";
      path: string;
      owner: string;
      ownerShare: number;
      ownerLastCommit: string;
      totalLines: number;
    }
  | {
      kind: "cursed";
      path: string;
      changeCount: number;
      bugFixCount: number;
      recentFixes: string[];
    }
  | {
      kind: "grave";
      branch: string;
      lastCommit: string;
      lastAuthor: string;
      behindBy: number;
    };

export interface AnalysisResult {
  repo: string;
  sha: string;
  analyzedAt: string;
  findings: Finding[];
  summary: { ghosts: number; haunted: number; cursed: number; graves: number; deadLines: number };
  /** How much was examined, so a clean result can be told apart from an empty scan. */
  stats: { sourceFiles: number; commits: number; branches: number };
  warnings: string[];
}

export type Stage = "cloning" | "graph" | "history" | "branches" | "scoring";

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export function ok<T, E>(value: T): Result<T, E> {
  return { ok: true, value };
}

export function err<T, E>(error: E): Result<T, E> {
  return { ok: false, error };
}

export type AnalyzeError =
  | { kind: "invalid-repo"; message: string }
  | { kind: "not-found"; message: string }
  | { kind: "too-large"; message: string }
  | { kind: "no-js-ts"; message: string }
  | { kind: "clone-timeout"; message: string }
  | { kind: "internal"; message: string };
