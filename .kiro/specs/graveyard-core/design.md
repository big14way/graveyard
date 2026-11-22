# Design Document

## Overview

Graveyard is a pnpm monorepo with one analysis engine shared by three front doors: a web app, a CLI and a GitHub Action. The engine takes a repository checkout on disk and returns a typed `AnalysisResult`. The web app renders that result as a PixiJS graveyard with an evidence panel and a table ("boring mode"), and drives exorcism pull requests through the GitHub API.

Analysis needs a real `git` binary and a writable disk, which serverless functions do not reliably provide. Analysis therefore runs in a **worker** (a small Node container with `git` installed). The web app on Vercel only reads cached results and enqueues jobs.

## Architecture

```mermaid
flowchart LR
  U[User] --> W[Next.js web app on Vercel]
  W -->|cache hit| C[(Result cache: owner/repo@sha -> JSON)]
  W -->|cache miss: enqueue| K[Worker container: Node + git]
  K -->|git clone --filter=blob:none --shallow-since=13.months| G[(GitHub)]
  K --> E[Engine]
  E --> C
  W -->|exorcise via Octokit| G
  A[GitHub Action] --> E
  L[CLI] --> E
```

### Request flow
1. `POST /api/analyze { repo }` validates input, resolves the default-branch SHA through the GitHub API, and checks the cache for `owner/repo@sha`.
2. On a miss it enqueues a job and returns `{ jobId }`. The client polls `GET /api/jobs/:id` for `{ stage, result? }`.
3. The worker clones, runs the engine stage by stage, reports progress, and writes the result to the cache.

## Components and Interfaces

### Engine (`packages/engine`)

```ts
export type Confidence = 'certain' | 'uncertain';

export type Finding =
  | { kind: 'ghost'; subtype: 'export' | 'file'; path: string; line: number; symbol?: string;
      lastModified: string; reason: string; confidence: Confidence; deadLines: number }
  | { kind: 'haunted'; path: string; owner: string; ownerShare: number; ownerLastCommit: string; totalLines: number }
  | { kind: 'cursed'; path: string; changeCount: number; bugFixCount: number; recentFixes: string[] }
  | { kind: 'grave'; branch: string; lastCommit: string; lastAuthor: string; behindBy: number };

export interface AnalysisResult {
  repo: string; sha: string; analyzedAt: string;
  findings: Finding[];
  summary: { ghosts: number; haunted: number; cursed: number; graves: number; deadLines: number };
  stats: { sourceFiles: number; commits: number; branches: number };   // how much was examined
  warnings: string[];            // e.g. "graves skipped: GitHub rate limit reached"
}

export type Stage = 'cloning' | 'graph' | 'history' | 'branches' | 'scoring';

export function analyze(opts: {
  dir: string; repo: string; sha: string; defaultBranch?: string;
  github?: GitHubClient; onStage?: (s: Stage) => void; now?: Date;
}): Promise<Result<AnalysisResult, AnalyzeError>>;
```

`now` is injected so date-based rules are deterministic in tests.

#### Graph module: dead code
1. Collect source files: `**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}` excluding `node_modules` and tool caches (`.next`, `.turbo`, ...). In a git checkout only tracked files count. Files in `dist`, `build`, `out`, `vendor`, `coverage` are read as importers but never reported.
2. Resolve each import specifier to a file in the repo: relative paths (with `.js` -> `.ts` and index lookup), workspace package names (through `main` / `exports`, mapped from build output back to source), `tsconfig*.json` / `jsconfig.json` `paths` and `baseUrl` through `ts.resolveModuleName`, then common bundler aliases (`@/`, `~/`). External specifiers are ignored.
3. Parse each file with `ts.createSourceFile` (no type checker, for speed) and record:
   - its exports (named, default, re-exports) with the local binding, line span, whether the binding is referenced elsewhere in the file, decorators and `@public` tags;
   - its imports as edges `(fromFile -> toFile, names[])`, where `import * as ns` marks **all** of the target's exports as used (conservative);
   - re-exports (`export { a as b } from`, `export * from`), kept as links so that usage of the barrel's name is followed to the original declaration;
   - dynamic `import()` / `require()` calls: literal arguments become edges for all exports; non-literal arguments are recorded with their static directory prefix, if any;
   - path-like strings, `import.meta.glob` patterns and `require.context` directories.
4. Imports from `.vue`, `.svelte`, `.astro`, `.mdx` and `.html` files are read with a regular expression and mark all exports of the target as used. Path mentions in config files (`*.json`, `*.yml`, `Dockerfile`, ...) are collected for the downgrade rules.
5. Entry points come from the safe-deletion steering rules. Every export of an entry point is used.
6. A ghost export is an export whose name is never used by an incoming edge (directly or through a barrel), which is not exported from an entry point, and whose binding is not referenced inside its own file. An unused-file ghost is a non-entry file with no incoming edges.
7. Confidence follows the safe-deletion downgrade rules. A non-literal dynamic load in product code downgrades its package (or only the directory of its static prefix); it never raises confidence.
8. `deadLines` is the line span of the declaration including its doc comment (or of the whole file).
9. A file that fails to parse is skipped with a warning and its exports are treated as used.

#### History module: haunted and cursed
- One streamed pass over `git log --no-merges --numstat -M --format=%x1e%H%x1f%aE%x1f%aN%x1f%aI%x1f%s` produces commit records with per-file added/deleted line counts.
- Rename lines (`old => new` and `{a => b}` forms) are resolved so history follows the file to its current path. A path that was later replaced by a different file does not inherit that file's history.
- Ownership: sum of added lines per author email per current path. Emails are lowercased; GitHub noreply addresses are normalised to the login. Only JS/TS source files that exist today are reported.
- Hotspots: commits per path within the last 12 months (relative to `now`); bug-fix commits by the glossary regex. "Top 10%" means a change count at or above that of the file at position `ceil(10% of changed files)`, ties included.
- Shallow clones: the commits listed in `.git/shallow` report the whole tree as added, so their line counts are ignored and files they touch are not reported as haunted. The analysis carries a warning.

#### Branches module: graves
- `GET /repos/{o}/{r}/branches` (paginated), then one compare request per branch (`GET /repos/{o}/{r}/compare/{branch}...{default}`, whose `base_commit` is the branch tip, giving its date and author in the same call). A branch with no commits of its own is treated as merged.
- At most 200 branches are compared, six at a time. A rate limit skips graves entirely with a warning; a failure on one branch skips that branch with a warning.

#### Exorcise module
- `buildPatch(dir, ghost)` returns `Result<Patch, PatchError>`. A `Patch` lists every changed file with its content before and after (`after: null` deletes the file), the same change as a unified diff, and a one-line summary. It removes the declaration (or the file) and any imports and re-exports that only existed for it. It refuses `uncertain` ghosts.
- The web layer checks out the analysed commit, builds the patch, forks the repository if the user cannot push to it, creates branch `graveyard/exorcise-<symbol>-<shortsha>` with one commit through the Git Data API, and opens a **draft** PR whose body carries the evidence. An open PR for the same branch is reused.
- The page then polls the PR's check runs and commit statuses. All `success` -> `markPullRequestReadyForReview`; any `failure` -> stays draft and reports the check names; no checks after three minutes -> stays draft and says so.

### Web app (`apps/web`)
- `/` input page with example repos (cached, instant).
- `/r/[owner]/[repo]` graveyard scene (PixiJS canvas), summary bar, evidence panel, boring-mode toggle, export JSON/CSV.
- Layout: plots per top-level directory placed on a grid; within a plot, sprites are placed by a seeded hash of the path so the layout is stable between visits.
- Accessibility: a hidden, focusable list mirrors the sprites so arrow keys and screen readers work; `prefers-reduced-motion` disables ambient animation.
- Auth for exorcism: the GitHub OAuth web flow with the `public_repo` scope. The token is kept only in an AES-256-GCM encrypted, HttpOnly session cookie (no expiry, so it ends with the browser session) and is never sent to the page.

### CLI (`packages/cli`)
`graveyard analyze <path> [--repo owner/repo] [--out graveyard.json]` runs the engine on a local checkout.

### GitHub Action (`packages/action`)
Runs the engine on the PR head and base, diffs the ghost sets, checks touched files against the cursed list, and upserts one comment identified by a hidden marker `<!-- graveyard -->`.

## Correctness Properties

Properties are implemented with `fast-check` over generated synthetic repositories (a generator builds random module graphs and commit histories in a temp directory).

- **Property 1: No used export is a ghost.** For any generated module graph, no symbol that is imported by a reachable module is reported as a ghost. _Validates: Requirements 2.2, 2.3_
- **Property 2: Entry points are never ghosts.** For any graph, no file matching an entry-point rule, and no symbol it exports, is reported as a ghost. _Validates: Requirements 2.4_
- **Property 3: Dynamic loading only lowers confidence.** For any graph, adding a non-literal dynamic import never turns an `uncertain` ghost `certain` and never adds new `certain` ghosts. _Validates: Requirements 2.5_
- **Property 4: Exorcism preserves the rest of the graph.** For any `certain` ghost, applying `buildPatch` and re-analysing yields the original findings minus that ghost (and imports made unused by it); no previously-live symbol becomes unresolved. _Validates: Requirements 8.2_
- **Property 5: Ownership shares sum to 100%.** For any generated history, per-file author shares sum to 100% (within rounding) and a file is haunted only if its top share is at least 80% and that author's last commit is at least 180 days before `now`. _Validates: Requirements 3.1, 3.2_
- **Property 6: Cursed means exactly both conditions.** For any history, a file is reported cursed if and only if its 12-month change count is in the top 10% of files and it appears in at least 3 bug-fix commits. _Validates: Requirements 4.1, 4.2, 4.3_
- **Property 7: Rename following.** For any history with renames, change counts attribute to the current path and sum to the same total as without renames. _Validates: Requirements 3.1, 4.1_
- **Property 8: Analysis is deterministic.** For the same checkout and `now`, two runs produce identical results. _Validates: Requirements 1.5_

## Error Handling

| Condition | Behaviour |
|---|---|
| Invalid repo string | 400 with expected format (Req 1.2) |
| Private or missing repo | 404 "repository not found or private" |
| Over 5,000 source files | Job fails with size-limit message (Req 1.3) |
| No JS/TS files | Job fails with language message (Req 1.4) |
| GitHub rate limit during branches | Graves skipped, warning added (Req 5.4) |
| Parse error in one file | File skipped, warning added; its exports treated as used (safe default) |
| Clone timeout (> 120 s) | Job fails with retry hint |

## Testing Strategy

- **Unit tests** (Vitest) for each parser and rule, using small fixture repos built by `test/fixtures/build.ts`.
- **Property tests** (fast-check) for Properties 1–8, 200 runs each in CI, seed printed on failure.
- **Accuracy benchmark** (`pnpm bench:accuracy`): pinned public repos, seeded sample of 50 ghosts each, results written to `docs/accuracy.md` (Req 10).
- **End-to-end** (Playwright): paste a cached example repo, open a ghost's evidence, toggle boring mode, export CSV.
