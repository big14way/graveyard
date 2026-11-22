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
  warnings: string[];
}

export type Stage = "cloning" | "graph" | "history" | "branches" | "scoring";

export interface AnalyzeError {
  message: string;
  code: string;
}
