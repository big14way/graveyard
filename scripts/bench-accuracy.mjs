#!/usr/bin/env node
// Accuracy benchmark for ghost detection (Requirement 10).
//
//   pnpm bench:accuracy                 sample ghosts and gather evidence -> bench/samples.csv
//   pnpm bench:accuracy -- --report     compute precision from the verdicts -> docs/accuracy.md
//
// Repositories and commits are pinned in bench/repos.json. For each one the engine runs at that
// commit and a seeded sample of up to 50 `certain` ghosts is drawn. Every sampled ghost is then
// checked independently of the engine with a plain text search over the whole repository:
//   - no other occurrence of the name anywhere  -> verdict TP, checked_by "search"
//   - anything else                              -> left for a person to judge, checked_by "manual"
// Verdicts already present in bench/samples.csv are kept when the script is run again.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectSourceFiles, findGhosts } from "../packages/engine/dist/index.js";

const SAMPLE_SIZE = 50;
const SEED = 20261122;
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pinned = JSON.parse(readFileSync(path.join(root, "bench/repos.json"), "utf8"));
const samplesPath = path.join(root, "bench/samples.csv");
const cacheDir = path.join(root, ".bench");
const COLUMNS = [
  "repo",
  "sha",
  "subtype",
  "path",
  "line",
  "symbol",
  "dead_lines",
  "other_files",
  "same_file_refs",
  "evidence",
  "verdict",
  "checked_by",
  "note",
];

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? (args[index + 1] ?? "") : undefined;
};
const from = flag("--from");

function git(cwd, argv, allowFailure = false) {
  try {
    return execFileSync("git", argv, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    if (allowFailure) return "";
    throw error;
  }
}

/** A checkout of the pinned commit. Only that commit is fetched. */
function checkout({ slug, sha }) {
  const name = slug.split("/")[1];
  const local = from ? path.join(from, name) : undefined;
  if (local && existsSync(path.join(local, ".git")) && git(local, ["rev-parse", "HEAD"]).trim() === sha) return local;
  const dir = path.join(cacheDir, slug.replace("/", "__"));
  if (!existsSync(path.join(dir, ".git"))) {
    mkdirSync(dir, { recursive: true });
    git(dir, ["init", "--quiet"]);
    git(dir, ["remote", "add", "origin", `https://github.com/${slug}.git`]);
  }
  if (git(dir, ["rev-parse", "HEAD"], true).trim() !== sha) {
    console.error(`Fetching ${slug}@${sha.slice(0, 7)}...`);
    git(dir, ["fetch", "--quiet", "--depth", "1", "origin", sha]);
    git(dir, ["checkout", "--quiet", "--force", "FETCH_HEAD"]);
  }
  return dir;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
function sample(items, seed) {
  const pool = [...items];
  const random = mulberry32(seed);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, SAMPLE_SIZE);
}

const DOCS = /(^|\/)(CHANGELOG|HISTORY|README)[^/]*$|\.(md|markdown|txt|lock|snap|svg|map)$/i;

/** Independent evidence for one ghost: where else does its name appear in the repository? */
function evidenceFor(dir, ghost) {
  if (ghost.subtype === "file") {
    const base = path.posix.basename(ghost.path).replace(/\.[cm]?[jt]sx?$/, "");
    const needle = base === "index" ? path.posix.basename(path.posix.dirname(ghost.path)) : base;
    const files = git(dir, ["grep", "-l", "-F", "-w", "--", needle], true)
      .split("\n")
      .filter((f) => f !== "" && f !== ghost.path && !DOCS.test(f));
    return { otherFiles: files, sameFileRefs: 0 };
  }
  const name = ghost.symbol === "default" ? undefined : ghost.symbol;
  if (name === undefined) return { otherFiles: ["(default export: check importers of the file by hand)"], sameFileRefs: 0 };
  const files = git(dir, ["grep", "-l", "-F", "-w", "--", name], true)
    .split("\n")
    .filter((f) => f !== "" && f !== ghost.path && !DOCS.test(f));
  const word = new RegExp(`(^|[^\\w$])${name.replace(/[$]/g, "\\$")}($|[^\\w$])`);
  let sameFileRefs = 0;
  readFileSync(path.join(dir, ghost.path), "utf8")
    .split("\n")
    .forEach((text, index) => {
      const lineNumber = index + 1;
      const inDeclaration = lineNumber >= ghost.line && lineNumber < ghost.line + Math.max(ghost.deadLines, 1);
      if (!inDeclaration && word.test(text) && !/^\s*(\/\/|\*|\/\*)/.test(text)) sameFileRefs++;
    });
  return { otherFiles: files, sameFileRefs };
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  if (cell !== "" || row.length > 0) rows.push([...row, cell]);
  const [header = [], ...body] = rows;
  return body.filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
const keyOf = (r) => `${r.repo}@${r.sha}:${r.subtype}:${r.path}:${r.symbol ?? ""}`;
const loadSamples = () => (existsSync(samplesPath) ? parseCsv(readFileSync(samplesPath, "utf8")) : []);

async function collect() {
  const previous = new Map(loadSamples().map((r) => [keyOf(r), r]));
  const rows = [];
  for (const repo of pinned) {
    const dir = checkout(repo);
    const files = await collectSourceFiles(dir);
    if (!files.ok) throw new Error(`${repo.slug}: ${files.error.message}`);
    const { findings } = findGhosts(dir, files.value);
    const certain = findings.filter((f) => f.confidence === "certain");
    const sampled = sample(certain, SEED ^ hash(repo.slug)).sort((a, b) =>
      a.path + (a.symbol ?? "") < b.path + (b.symbol ?? "") ? -1 : 1,
    );
    console.error(
      `${repo.slug}: ${files.value.length} files, ${findings.length} ghosts, ${certain.length} certain, sampled ${sampled.length}`,
    );
    for (const ghost of sampled) {
      const { otherFiles, sameFileRefs } = evidenceFor(dir, ghost);
      const row = {
        repo: repo.slug,
        sha: repo.sha,
        subtype: ghost.subtype,
        path: ghost.path,
        line: ghost.line,
        symbol: ghost.symbol ?? "",
        dead_lines: ghost.deadLines,
        other_files: otherFiles.length,
        same_file_refs: sameFileRefs,
        evidence: otherFiles.slice(0, 4).join(" | "),
        verdict: "",
        checked_by: "",
        note: "",
      };
      const clean = otherFiles.length === 0 && sameFileRefs === 0;
      const before = previous.get(keyOf(row));
      if (before?.checked_by === "manual" && before.verdict !== "") {
        Object.assign(row, { verdict: before.verdict, checked_by: "manual", note: before.note });
      } else if (clean) {
        Object.assign(row, { verdict: "TP", checked_by: "search", note: "name appears nowhere else in the repository" });
      } else {
        row.checked_by = "manual";
      }
      rows.push(row);
    }
  }
  writeFileSync(samplesPath, `${[COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => csvCell(r[c])).join(","))].join("\n")}\n`);
  const open = rows.filter((r) => r.verdict === "").length;
  console.error(`Wrote ${rows.length} samples to bench/samples.csv (${open} need a manual verdict: TP or FP).`);
}

function report() {
  const rows = loadSamples();
  const lines = ["| Repository | Commit | Sampled | True | False | Unverified | Precision |", "|---|---|---:|---:|---:|---:|---:|"];
  let tp = 0;
  let fp = 0;
  let open = 0;
  for (const repo of pinned) {
    const mine = rows.filter((r) => r.repo === repo.slug && r.sha === repo.sha);
    const t = mine.filter((r) => r.verdict === "TP").length;
    const f = mine.filter((r) => r.verdict === "FP").length;
    const u = mine.length - t - f;
    tp += t;
    fp += f;
    open += u;
    const precision = t + f === 0 ? "n/a" : `${((t / (t + f)) * 100).toFixed(1)}%`;
    lines.push(
      `| [${repo.slug}](https://github.com/${repo.slug}/tree/${repo.sha}) | \`${repo.sha.slice(0, 7)}\` | ${mine.length} | ${t} | ${f} | ${u} | ${precision} |`,
    );
  }
  const overall = tp + fp === 0 ? "n/a" : `${((tp / (tp + fp)) * 100).toFixed(1)}%`;
  lines.push(`| **All** | | **${tp + fp + open}** | **${tp}** | **${fp}** | **${open}** | **${overall}** |`);
  const docPath = path.join(root, "docs/accuracy.md");
  const doc = readFileSync(docPath, "utf8");
  const start = "<!-- bench:start -->";
  const end = "<!-- bench:end -->";
  if (!doc.includes(start) || !doc.includes(end)) throw new Error("docs/accuracy.md is missing the bench markers");
  writeFileSync(docPath, `${doc.slice(0, doc.indexOf(start) + start.length)}\n${lines.join("\n")}\n${doc.slice(doc.indexOf(end))}`);
  console.error(lines.join("\n"));
  if (open > 0) console.error(`\n${open} samples still need a verdict.`);
}

if (args.includes("--report")) report();
else await collect();
