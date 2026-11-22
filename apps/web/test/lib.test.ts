import type { AnalysisResult, Finding } from "@graveyard/engine";
import { describe, expect, it } from "vitest";
import { exportFileName, sortFindings, toCsv, toJson } from "@/lib/export";
import { findingDetail, findingId, findingLocation, githubUrl, timeAgo } from "@/lib/findings";
import { parseRepoInput } from "@/lib/repo";

const ghostExport: Finding = {
  kind: "ghost",
  subtype: "export",
  path: "src/lib/a.ts",
  line: 12,
  symbol: "unused",
  lastModified: "2025-01-10T00:00:00.000Z",
  reason: 'Exported, "never" imported',
  confidence: "certain",
  deadLines: 4,
};
const ghostFile: Finding = {
  ...ghostExport,
  subtype: "file",
  path: "src/Old File.ts",
  line: 1,
  symbol: undefined,
  confidence: "uncertain",
  lastModified: "",
  deadLines: 1,
};
const haunted: Finding = {
  kind: "haunted",
  path: "src/core.ts",
  owner: "Ann",
  ownerShare: 0.914,
  ownerLastCommit: "2024-03-01T00:00:00.000Z",
  totalLines: 220,
};
const cursed: Finding = {
  kind: "cursed",
  path: "src/api.ts",
  changeCount: 31,
  bugFixCount: 9,
  recentFixes: ["fix: a, b", "=HYPERLINK(1)"],
};
const grave: Finding = {
  kind: "grave",
  branch: "feature/old idea",
  lastCommit: "2023-06-01T00:00:00.000Z",
  lastAuthor: "Bob",
  behindBy: 1,
};
const all = [ghostExport, ghostFile, haunted, cursed, grave];
const result: AnalysisResult = {
  repo: "acme/demo",
  sha: "abc123",
  analyzedAt: "2026-06-01T00:00:00.000Z",
  findings: all,
  summary: { ghosts: 2, haunted: 1, cursed: 1, graves: 1, deadLines: 5 },
  stats: { sourceFiles: 10, commits: 20, branches: 2 },
  warnings: [],
};

describe("parseRepoInput (Requirement 1.2)", () => {
  it("accepts slugs and GitHub URLs", () => {
    const expected = { owner: "vercel", name: "next.js" };
    for (const input of [
      "vercel/next.js",
      "  vercel/next.js  ",
      "github.com/vercel/next.js",
      "https://github.com/vercel/next.js",
      "http://www.github.com/vercel/next.js/",
      "https://github.com/vercel/next.js.git",
      "https://github.com/vercel/next.js/tree/canary/packages?tab=readme#top",
      "git@github.com:vercel/next.js.git",
    ]) {
      expect(parseRepoInput(input), input).toEqual(expected);
    }
  });
  it("rejects everything else", () => {
    for (const input of [
      "",
      "next.js",
      "vercel/",
      "/next.js",
      "vercel/next.js/extra",
      "https://gitlab.com/vercel/next.js",
      "https://github.com/vercel",
      "ver cel/next.js",
      "vercel/next.js?x=1",
      "user@host:vercel/next.js",
      "vercel/..",
      "-bad/repo",
      "ftp://github.com/vercel/next.js",
      "vercel/<script>",
    ]) {
      expect(parseRepoInput(input), input).toBeUndefined();
    }
  });
});

describe("finding helpers", () => {
  it("gives every finding a unique, stable id", () => {
    expect(all.map(findingId)).toEqual([
      "ghost:src/lib/a.ts:unused:12",
      "ghost:src/Old File.ts::1",
      "haunted:src/core.ts",
      "cursed:src/api.ts",
      "grave:feature/old idea",
    ]);
  });
  it("describes location and detail in plain words", () => {
    expect(all.map(findingLocation)).toEqual(["src/lib/a.ts:12", "src/Old File.ts", "src/core.ts", "src/api.ts", "feature/old idea"]);
    expect(all.map(findingDetail)).toEqual([
      "Unused export unused, 4 lines",
      "Unused file, 1 line",
      "Ann wrote 91% of 220 lines",
      "31 changes in 12 months, 9 bug fixes",
      "Last commit by Bob, 1 commit behind",
    ]);
  });
  it("links to the exact line, file or branch on GitHub", () => {
    expect(all.map((f) => githubUrl(result, f))).toEqual([
      "https://github.com/acme/demo/blob/abc123/src/lib/a.ts#L12",
      "https://github.com/acme/demo/blob/abc123/src/Old%20File.ts",
      "https://github.com/acme/demo/blob/abc123/src/core.ts",
      "https://github.com/acme/demo/blob/abc123/src/api.ts",
      "https://github.com/acme/demo/tree/feature/old%20idea",
    ]);
  });
  it("formats elapsed time", () => {
    const now = new Date("2026-06-01T00:00:00.000Z");
    expect(
      [
        "2026-06-01T00:00:00Z",
        "2026-05-31T00:00:00Z",
        "2026-03-01T00:00:00Z",
        "2025-05-01T00:00:00Z",
        "2023-01-01T00:00:00Z",
        "",
        "nonsense",
      ].map((d) => timeAgo(d, now)),
    ).toEqual(["today", "1 day ago", "3 months ago", "1 year ago", "3 years ago", "", ""]);
  });
});

describe("boring mode (Requirement 7)", () => {
  it("sorts by kind, path, confidence and date in both directions", () => {
    const ids = (list: Finding[]) => list.map((f) => f.kind + (f.kind === "ghost" ? `:${f.subtype}` : ""));
    expect(ids(sortFindings(all, "kind", "desc"))).toEqual(["grave", "cursed", "haunted", "ghost:export", "ghost:file"]);
    expect(sortFindings(all, "path", "asc").map(findingLocation)).toEqual([
      "feature/old idea",
      "src/api.ts",
      "src/core.ts",
      "src/lib/a.ts:12",
      "src/Old File.ts",
    ]);
    expect(ids(sortFindings(all, "confidence", "asc"))).toEqual(["ghost:export", "ghost:file", "haunted", "cursed", "grave"]);
    expect(ids(sortFindings(all, "date", "asc"))).toEqual(["grave", "haunted", "ghost:export", "ghost:file", "cursed"]);
    expect(ids(sortFindings(all, "date", "desc"))).toEqual(["ghost:export", "haunted", "grave", "ghost:file", "cursed"]);
    expect(all[0]).toBe(ghostExport);
  });
  it("exports CSV with quoting and formula protection", () => {
    expect(toCsv(result).split("\r\n")).toEqual([
      "kind,location,symbol,confidence,date,detail,reason",
      'ghost,src/lib/a.ts:12,unused,certain,2025-01-10T00:00:00.000Z,"Unused export unused, 4 lines","Exported, ""never"" imported"',
      'ghost,src/Old File.ts,,uncertain,,"Unused file, 1 line","Exported, ""never"" imported"',
      "haunted,src/core.ts,,,2024-03-01T00:00:00.000Z,Ann wrote 91% of 220 lines,",
      'cursed,src/api.ts,,,,"31 changes in 12 months, 9 bug fixes","fix: a, b | =HYPERLINK(1)"',
      'grave,feature/old idea,,,2023-06-01T00:00:00.000Z,"Last commit by Bob, 1 commit behind",',
      "",
    ]);
    expect(toCsv({ findings: [{ ...cursed, recentFixes: ["=cmd()"] }] })).toContain(",'=cmd()\r\n");
  });
  it("exports the full result as JSON and names files safely", () => {
    expect(JSON.parse(toJson(result))).toEqual(JSON.parse(JSON.stringify(result)));
    expect(exportFileName("acme/demo repo", "csv")).toBe("graveyard-acme-demo-repo.csv");
  });
});
