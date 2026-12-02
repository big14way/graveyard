# Graveyard

Graveyard is a web app, command-line tool and GitHub Action for people who maintain JavaScript and TypeScript repositories: it reads the import graph and the git history, shows the dead code, single-owner files, bug-prone files and abandoned branches as a pixel-art graveyard, and removes a proven-dead export with a draft pull request that is marked ready only when the repository's own checks pass.

**Your repo, haunted by its own code.**

- **Live:** https://graveyardhq.vercel.app
- **Demo video (2 min):** https://youtu.be/Hb1OPAP-qCI
- **Strongest evidence:** [pull request #1](https://github.com/big14way/graveyard/pull/1) in this repository was opened by Graveyard's own Exorcise button, on a dead export Graveyard found in its own code. All five checks passed and the pull request was then marked ready for review.

Built for Kiroween 2026, category **Costume Contest**, starting from a [Kiro](https://kiro.dev) spec.

## The problem

Unused exports and files stay in a codebase because deleting them feels risky: something might load them in a way a search does not show. Files that only one departed person understands, files that keep needing bug fixes and branches nobody finished are in the git history, but nobody looks there. Graveyard puts all four in one place a maintainer can walk through, and makes removing dead code a reviewed, tested step instead of a leap of faith.

## What is different

- **It separates what it can prove from what it suspects.** Every ghost is marked `certain` or `uncertain`. Anything that could be loaded in a way static analysis cannot see (a computed `import()`, a path mentioned in a config file, a naming convention a framework globs for) is `uncertain`, and Exorcise is switched off for it. The rules are in [`.kiro/steering/safe-deletion.md`](.kiro/steering/safe-deletion.md).
- **The repository's own CI is the judge of a deletion, not Graveyard.** Exorcise opens a _draft_ pull request with the evidence in its description. It becomes ready for review only after every check on it passes. If a check fails, it stays a draft and the failing check is shown.
- **The costume is the data.** Each sprite is one finding, each fenced plot is one top-level folder, and each kind of sprite is one kind of finding. Nothing on screen is decoration that stands for nothing.

## What it finds

| In the graveyard    | What it means              | How it is detected                                              |
| ------------------- | -------------------------- | --------------------------------------------------------------- |
| 👻 Ghost            | Dead export or unused file | Static import graph (TypeScript compiler API)                   |
| 🏚️ Haunted house    | Bus factor of 1            | One author owns ≥ 80% of the lines and has been gone ≥ 180 days |
| 🪦 Cursed tombstone | Bug-prone hotspot          | Top 10% by changes in 12 months **and** ≥ 3 bug-fix commits     |
| ⚰️ Grave            | Abandoned branch           | Unmerged, no commits in ≥ 90 days                               |

**Boring mode** shows the same findings as a sortable table with JSON and CSV export.

## Try it

**In the browser (no account, no keys)**

1. Open https://graveyardhq.vercel.app and click **excalidraw/excalidraw** under "Or walk through one we dug earlier". You should see a graveyard with 59 ghosts, 136 haunted houses, 49 cursed files and 179 graves in the header.
2. Click any sprite (or use the arrow keys and Enter). An evidence panel opens with the file, the line, the confidence and the reason.
3. Click **Boring mode**. The same 423 findings appear as a table; click a column header to sort, **Export CSV** to download.
4. Go back to the home page and click **big14way/graveyard**. This is Graveyard's analysis of its own code at commit `df6994f`: two ghosts, one of which is the export removed by pull request #1.

Pasting a repository of your own on the hosted site also works while the analysis worker is running (see [Not done and limits](#not-done-and-limits)). The steps below always work.

**On your machine (Node.js 22 or later, git, no keys)**

```sh
git clone https://github.com/big14way/graveyard.git
cd graveyard
npm install -g pnpm@10        # skip if you already have pnpm
pnpm install
pnpm test                     # 23 test files, 228 tests pass (about 10 seconds)
```

Analyse a repository from the command line (here, Graveyard itself):

```sh
pnpm --filter @graveyard/cli build
node packages/cli/dist/index.js analyze . --out graveyard.json
```

It prints one summary line, for example `big14way/graveyard: 2 ghosts (4 dead lines), 0 haunted houses, 0 cursed files, 0 graves`, and writes every finding to `graveyard.json`. (Abandoned branches need a `GITHUB_TOKEN`; everything else does not.)

Run the web app locally and paste any public repository:

```sh
pnpm --filter @graveyard/web build
pnpm --filter @graveyard/web start     # http://localhost:3000
```

If port 3000 is taken, use `PORT=3101 pnpm --filter @graveyard/web start`. Results are cached per commit in the system temp folder; set `GRAVEYARD_DATA_DIR` to an empty folder for a clean run.

Type `sindresorhus/ky` and press **Raise the dead**. You should see the stages (cloning, import graph, git history, branches, scoring) and then a small graveyard, in under a minute.

**On every pull request**

Graveyard comments once, and keeps that comment up to date, when a pull request adds dead code or changes a cursed file:

```yaml
# .github/workflows/graveyard.yml
name: Graveyard
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  graveyard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # full history, needed to find cursed files
      - uses: big14way/graveyard@main
```

## What ran where

| Claim                                                                                         | Where it ran                                                  | Proof                                                                                                                                                           |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exorcise works end to end: sign in, draft pull request, checks, marked ready                  | The live site, against this repository                        | [Pull request #1](https://github.com/big14way/graveyard/pull/1) and its [checks](https://github.com/big14way/graveyard/pull/1/checks)                           |
| The patch removes only the dead export and the re-exports that existed for it                 | Same pull request                                             | [Its two-file diff](https://github.com/big14way/graveyard/pull/1/files)                                                                                         |
| Of 123 sampled `certain` ghosts in six public repositories, 123 were really dead              | Local run at pinned commits                                   | [docs/accuracy.md](docs/accuracy.md), every row in [bench/samples.csv](bench/samples.csv), `pnpm bench:accuracy`                                                |
| Eight correctness properties from the design hold (property-based tests on generated cases)   | `pnpm test`, and CI on every push                             | Tests tagged `Feature: graveyard-core, Property N` under [packages/engine/test](packages/engine/test); [CI runs](https://github.com/big14way/graveyard/actions) |
| The web app works in a browser: open an example, keyboard navigation, boring mode, CSV export | Playwright in CI                                              | [apps/web/e2e](apps/web/e2e), job `e2e` in [CI](https://github.com/big14way/graveyard/actions)                                                                  |
| The GitHub Action runs on a pull request                                                      | This repository                                               | Check named `graveyard` on [pull request #1](https://github.com/big14way/graveyard/pull/1/checks), workflow in [.github/workflows](.github/workflows)           |
| Six saved example graveyards, one of them this repository                                     | Analysed at the commits shown on each page, then deployed     | [apps/web/src/data/examples](apps/web/src/data/examples), rebuilt by `pnpm examples`                                                                            |
| A pasted repository is analysed live on the hosted site                                       | A worker container (this repo's `Dockerfile`) behind the site | Works today; see the limit below. The same code path runs locally with the steps above. Layout in [docs/deploy.md](docs/deploy.md)                              |

### Not done and limits

- **JavaScript and TypeScript only**, public repositories only, up to 5,000 source files.
- **The hosted analysis worker is on a paid machine that may be switched off after December 7, 2026.** If it is, pasting a new repository on the hosted site answers "the analysis worker is waking up or unreachable"; the saved examples (Graveyard's own page among them) keep working, and the same analysis runs locally with the steps above.
- **Exorcise refuses what it cannot remove safely**: namespaces, destructured declarations, and anything still referenced in its own file. It never removes an `uncertain` ghost.
- **A helper that only dead code used is not removed in the same pull request.** It shows up as a new ghost on the next analysis.
- **A path mentioned in any JSON or config file lowers a ghost to `uncertain`.** That rule is deliberately broad, and this repository now trips it on itself: the saved example of its own analysis names its two ghosts' files, so a run at the current commit reports both as `uncertain`. The saved example and pull request #1 are from commit `df6994f`, before that file existed.
- **No accounts and no history between runs.** Results are cached per commit; the GitHub token from sign-in is kept only for the browser session.
- **Haunted houses, cursed files and graves are reported, not fixed.** Only ghosts have an action.

## How Kiro was used

Graveyard started as a spec in Kiro's format, and the spec is what the code is tested against. Kiro CLI then built from it.

- **Spec** ([`.kiro/specs/graveyard-core`](.kiro/specs/graveyard-core)): requirements in EARS form, a design with eight correctness properties, and a task list. Each property became a property-based test with fast-check, tagged with its number.
- **Steering** ([`.kiro/steering`](.kiro/steering)): five files. `safe-deletion.md` is loaded only when detection or exorcism code is open, and is the rule set the ghost detector implements line by line. `accuracy.md` defines how precision is measured.
- **Hooks** ([`.kiro/hooks`](.kiro/hooks)): three agent hooks are defined: check that a saved engine file still has unit and property tests, review detection changes against the safe-deletion rules, and keep `tasks.md` in step with the work.
- **MCP** ([`.kiro/settings/mcp.json`](.kiro/settings/mcp.json)): GitHub and Context7 servers are configured.
- **Kiro CLI** wrote the monorepo setup (task 1), the engine types, fixture builder and generators (task 2), and the first versions of the import graph (task 3) and the exorcism patch builder (task 12). Those two drafts are kept on the branches `kiro/task-3-wip` and `kiro/task-12-wip`, and the prompt and output of every Kiro run are in [docs/kiro-runs](docs/kiro-runs).

**What was not written by Kiro.** The spec, steering files and hooks themselves were drafted with Claude Code, in Kiro's formats, before the first Kiro run. The free Kiro plan's 50 monthly credits ran out twice during the build, so the rest of the code, and the rewrites of the two drafts after review, were also written with Claude Code, against the same spec, steering rules and correctness properties. There is no record of the hooks firing in the headless CLI runs. The dated log of who wrote what is in [docs/kiro-usage.md](docs/kiro-usage.md).

Without the spec there would be no definition of "safe to delete" to test against: the certain/uncertain rule, the eight properties and the accuracy bar all come from it.

## How this meets the Kiroween rules

| Requirement, in the organisers' words                                                                                                      | Where it is met                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Provide a public URL to your code repository on GitHub"                                                                                   | https://github.com/big14way/graveyard                                                                                                                                                       |
| "open source by including an open source license file"                                                                                     | [LICENSE](LICENSE) (MIT), shown in the repository's About section                                                                                                                           |
| "Your repo must contain the /.kiro directory at the root ... Do NOT add the /.kiro directory or sub-folders to .gitignore"                 | [`.kiro/`](.kiro) with specs, steering, hooks and settings; [.gitignore](.gitignore) does not list it                                                                                       |
| "Provide a URL to your functional application"                                                                                             | https://graveyardhq.vercel.app                                                                                                                                                              |
| "demonstration video ... less than three (3) minutes ... publicly visible on YouTube"                                                      | https://youtu.be/Hb1OPAP-qCI (2 minutes 2 seconds, public)                                                                                                                                  |
| "build a working software application using Kiro" and "a write up on how Kiro was used"                                                    | [How Kiro was used](#how-kiro-was-used) and [docs/kiro-usage.md](docs/kiro-usage.md)                                                                                                        |
| "Projects must be newly created by the Entrant after the start of the Hackathon Submission Period"                                         | New project: the first commit is dated November 22, 2026 ([history](https://github.com/big14way/graveyard/commits/main)). See [Disclosures](#disclosures)                                   |
| "Identify which category ... you are submitting into"                                                                                      | Costume Contest                                                                                                                                                                             |
| "The repository must contain all necessary source code, assets, and instructions required for the project to be functional"                | [Try it](#try-it); the sprites are drawn in code under [apps/web/src](apps/web/src)                                                                                                         |
| "must function as depicted in the video and/or expressed in the text description"                                                          | [What ran where](#what-ran-where)                                                                                                                                                           |
| "available free of charge and without any restriction, for testing ... until the Judging Period ends"                                      | The site, the saved examples and the repository are free and need no account. The limit on live analysis of pasted repositories is stated under [Not done and limits](#not-done-and-limits) |
| Potential Impact                                                                                                                           | [The problem](#the-problem); usable three ways (browser, CLI, GitHub Action); measured precision in [docs/accuracy.md](docs/accuracy.md)                                                    |
| Technological Implementation (use of Kiro)                                                                                                 | [How Kiro was used](#how-kiro-was-used), including what Kiro did not write                                                                                                                  |
| Design                                                                                                                                     | One flow from paste to pull request; keyboard navigation, a screen-reader list of findings, reduced-motion support and Boring mode                                                          |
| Innovation/Idea                                                                                                                            | [What is different](#what-is-different)                                                                                                                                                     |
| Presentation                                                                                                                               | The [demo video](https://youtu.be/Hb1OPAP-qCI) shows a live dig, the evidence panel and the real pull request                                                                               |
| Costume Contest: "a haunting user interface that's polished and unforgettable ... spooky design elements that enhance your app's function" | Every sprite is a finding and every plot is a folder, so the graveyard is the report; hand-drawn pixel sprites rendered with PixiJS                                                         |

## Disclosures

- **New project.** Started on November 22, 2026, inside the submission period. No code from earlier projects.
- **Libraries.** TypeScript compiler API, Next.js, React, PixiJS, Octokit, fast-check, Vitest, Playwright, execa, fast-glob. Full list in the `package.json` files.
- **AI-written code.** Kiro and Claude Code wrote the code, under the Kiro spec; the split is in [docs/kiro-usage.md](docs/kiro-usage.md). The demo video's narration is an AI voice.
- **Built by** Godswill Idolor ([@big14way](https://github.com/big14way)), solo.

## Accuracy

Graveyard only offers to delete what it marks `certain`. On a seeded sample of 123 `certain` ghosts from six pinned public repositories, **123 were really dead (100% precision)**. The sample, the evidence for every row and the method are in [docs/accuracy.md](docs/accuracy.md), and `pnpm bench:accuracy` reproduces it.

## License

[MIT](LICENSE)
