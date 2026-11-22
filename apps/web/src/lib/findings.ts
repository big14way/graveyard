import type { AnalysisResult, Finding } from "@graveyard/engine";

export type Kind = Finding["kind"];

export const KIND_LABEL: Record<Kind, { one: string; many: string; meaning: string }> = {
  ghost: { one: "Ghost", many: "Ghosts", meaning: "Dead code: an export or file nothing uses" },
  haunted: { one: "Haunted house", many: "Haunted houses", meaning: "A file only one person wrote, and they have left" },
  cursed: { one: "Cursed file", many: "Cursed files", meaning: "A file that keeps changing and keeps needing bug fixes" },
  grave: { one: "Grave", many: "Graves", meaning: "A branch that was never merged and has gone quiet" },
};

/** Stable identifier for a finding, used for selection, layout seeds and React keys. */
export function findingId(finding: Finding): string {
  switch (finding.kind) {
    case "ghost":
      return `ghost:${finding.path}:${finding.symbol ?? ""}:${finding.line}`;
    case "grave":
      return `grave:${finding.branch}`;
    default:
      return `${finding.kind}:${finding.path}`;
  }
}

/** Short name shown on hover and in lists. */
export function findingTitle(finding: Finding): string {
  switch (finding.kind) {
    case "ghost":
      return finding.subtype === "file" ? baseName(finding.path) : `${finding.symbol ?? "export"}`;
    case "grave":
      return finding.branch;
    default:
      return baseName(finding.path);
  }
}

export function findingLocation(finding: Finding): string {
  if (finding.kind === "grave") return finding.branch;
  if (finding.kind === "ghost" && finding.subtype === "export") return `${finding.path}:${finding.line}`;
  return finding.path;
}

/** The date that best says "how long has this been like this", if the finding has one. */
export function findingDate(finding: Finding): string {
  switch (finding.kind) {
    case "ghost":
      return finding.lastModified;
    case "haunted":
      return finding.ownerLastCommit;
    case "grave":
      return finding.lastCommit;
    default:
      return "";
  }
}

export function findingDetail(finding: Finding): string {
  switch (finding.kind) {
    case "ghost":
      return finding.subtype === "file"
        ? `Unused file, ${plural(finding.deadLines, "line")}`
        : `Unused export ${finding.symbol ?? ""}, ${plural(finding.deadLines, "line")}`;
    case "haunted":
      return `${finding.owner} wrote ${percent(finding.ownerShare)} of ${plural(finding.totalLines, "line")}`;
    case "cursed":
      return `${plural(finding.changeCount, "change")} in 12 months, ${plural(finding.bugFixCount, "bug fix", "bug fixes")}`;
    case "grave":
      return `Last commit by ${finding.lastAuthor}, ${plural(finding.behindBy, "commit")} behind`;
  }
}

export function githubUrl(result: Pick<AnalysisResult, "repo" | "sha">, finding: Finding): string {
  const base = `https://github.com/${result.repo}`;
  if (finding.kind === "grave") return `${base}/tree/${encodeURIComponent(finding.branch).replace(/%2F/g, "/")}`;
  const path = finding.path.split("/").map(encodeURIComponent).join("/");
  const anchor = finding.kind === "ghost" && finding.subtype === "export" ? `#L${finding.line}` : "";
  return `${base}/blob/${result.sha}/${path}${anchor}`;
}

export function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** "3 months ago" style distance between an ISO date and `now`; empty when the date is unknown. */
export function timeAgo(iso: string, now: Date): string {
  const then = Date.parse(iso);
  if (iso === "" || Number.isNaN(then)) return "";
  const days = Math.max(0, Math.floor((now.getTime() - then) / 86_400_000));
  if (days === 0) return "today";
  if (days < 30) return `${plural(days, "day")} ago`;
  if (days < 365) return `${plural(Math.floor(days / 30), "month")} ago`;
  const years = Math.floor(days / 365);
  return `${plural(years, "year")} ago`;
}

export function shortDate(iso: string): string {
  return iso === "" || Number.isNaN(Date.parse(iso)) ? "" : iso.slice(0, 10);
}
