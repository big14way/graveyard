import type { AnalysisResult, Finding } from "@graveyard/engine";
import { findingDate, findingDetail, findingLocation } from "./findings";

export type SortKey = "kind" | "path" | "confidence" | "date";
export type SortDirection = "asc" | "desc";

const KIND_RANK: Record<Finding["kind"], number> = { ghost: 0, haunted: 1, cursed: 2, grave: 3 };

export function confidenceOf(finding: Finding): "certain" | "uncertain" | "" {
  return finding.kind === "ghost" ? finding.confidence : "";
}

/** Requirement 7.2: sort by kind, path, confidence or date. Ties keep the engine's order. */
export function sortFindings(findings: readonly Finding[], key: SortKey, direction: SortDirection): Finding[] {
  const value = (f: Finding): string | number => {
    switch (key) {
      case "kind":
        return KIND_RANK[f.kind];
      case "path":
        return findingLocation(f).toLowerCase();
      case "confidence":
        return confidenceOf(f) === "certain" ? 0 : confidenceOf(f) === "uncertain" ? 1 : 2;
      case "date":
        return findingDate(f);
    }
  };
  const sign = direction === "asc" ? 1 : -1;
  return findings
    .map((finding, index) => ({ finding, index, key: value(finding) }))
    .sort((a, b) => {
      // Findings without a date always sort last, whichever way the column is sorted.
      if (key === "date" && (a.key === "") !== (b.key === "")) return a.key === "" ? 1 : -1;
      if (a.key < b.key) return -sign;
      if (a.key > b.key) return sign;
      return a.index - b.index;
    })
    .map((entry) => entry.finding);
}

function csvCell(value: string | number): string {
  const text = String(value);
  // Leading =, +, -, @ would be run as a formula by spreadsheet apps.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const CSV_COLUMNS = ["kind", "location", "symbol", "confidence", "date", "detail", "reason"] as const;

/** Requirement 7.3: the findings as CSV, one row each. */
export function toCsv(result: Pick<AnalysisResult, "findings">): string {
  const rows = result.findings.map((f) =>
    [
      f.kind,
      findingLocation(f),
      f.kind === "ghost" ? (f.symbol ?? "") : "",
      confidenceOf(f),
      findingDate(f),
      findingDetail(f),
      f.kind === "ghost" ? f.reason : f.kind === "cursed" ? f.recentFixes.join(" | ") : "",
    ]
      .map(csvCell)
      .join(","),
  );
  return `${[CSV_COLUMNS.join(","), ...rows].join("\r\n")}\r\n`;
}

export function toJson(result: AnalysisResult): string {
  return `${JSON.stringify(result, null, 2)}\n`;
}

export function exportFileName(repo: string, extension: "json" | "csv"): string {
  return `graveyard-${repo.replace(/[^A-Za-z0-9_.-]+/g, "-")}.${extension}`;
}
