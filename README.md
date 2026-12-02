# Graveyard

**Your repo, haunted by its own code.** Paste a GitHub repository and walk through a pixel-art graveyard where every ghost is real dead code, every haunted house is a file only one person understands, every cursed tombstone is a file that keeps breaking, and every grave is an abandoned branch. Click a ghost to see the evidence. Click **Exorcise** and Graveyard opens a pull request that removes it, and only marks it ready once your own CI passes.

> Built for Kiroween 2026 with [Kiro](https://kiro.dev). Live at **https://graveyardhq.vercel.app**.

## What it finds

| In the graveyard    | What it means              | How it is detected                                              |
| ------------------- | -------------------------- | --------------------------------------------------------------- |
| 👻 Ghost            | Dead export or unused file | Static import graph (TypeScript compiler API)                   |
| 🏚️ Haunted house    | Bus factor of 1            | One author owns ≥ 80% of the lines and has been gone ≥ 180 days |
| 🪦 Cursed tombstone | Bug-prone hotspot          | Top 10% by changes in 12 months **and** ≥ 3 bug-fix commits     |
| ⚰️ Grave            | Abandoned branch           | Unmerged, no commits in ≥ 90 days                               |

Prefer a spreadsheet? **Boring mode** shows the same findings as a sortable table with JSON/CSV export.

## Use it

**In the browser.** Paste a repository on the home page, or open one of the saved examples.

**From the command line.** In a checkout of your repository:

```sh
graveyard analyze . --out graveyard.json
```

Set `GITHUB_TOKEN` to include abandoned branches.

**On every pull request.** Graveyard comments once, and keeps that comment up to date, when a pull request adds dead code or changes a cursed file:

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

## Accuracy

Graveyard only offers to delete what it marks `certain`. On a seeded sample of 123 `certain` ghosts from six pinned public repositories, **123 were really dead (100% precision)**. The sample, the evidence for every row and the method are in [docs/accuracy.md](docs/accuracy.md), and `pnpm bench:accuracy` reproduces it.

## How Kiro was used

Specs, steering, hooks and MCP live in [`.kiro/`](.kiro). The running log is in [docs/kiro-usage.md](docs/kiro-usage.md).

## License

[MIT](LICENSE)
