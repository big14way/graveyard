# Accuracy

Graveyard only offers to delete code it marks `certain`, so the number that matters is **precision on `certain` ghosts**: of the things Graveyard says are dead, how many really are. The bar for release is 95% (Requirement 10.3).

## Result

<!-- bench:start -->

| Repository                                                                                                      | Commit    | Sampled |    True | False | Unverified |  Precision |
| --------------------------------------------------------------------------------------------------------------- | --------- | ------: | ------: | ----: | ---------: | ---------: |
| [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw/tree/9c2e462ec23e54c4cf0493328840d6a27191c674) | `9c2e462` |      15 |      15 |     0 |          0 |     100.0% |
| [documenso/documenso](https://github.com/documenso/documenso/tree/80550e78b3e4852f87e9968e24b1984c427e4430)     | `80550e7` |      50 |      50 |     0 |          0 |     100.0% |
| [dubinc/dub](https://github.com/dubinc/dub/tree/6b463b4bdd9ed2fd9aa416f67b5b77d317b1471e)                       | `6b463b4` |      50 |      50 |     0 |          0 |     100.0% |
| [trpc/trpc](https://github.com/trpc/trpc/tree/0813cebf5c04e692e93f9cbc01b7f8678faa53b3)                         | `0813ceb` |       6 |       6 |     0 |          0 |     100.0% |
| [vercel/commerce](https://github.com/vercel/commerce/tree/f7521d57d29f0eb3d23c1399cf9bb299d61fcd21)             | `f7521d5` |       1 |       1 |     0 |          0 |     100.0% |
| [colinhacks/zod](https://github.com/colinhacks/zod/tree/2a343ed2a4ffbea73fb83862ee1e317662292481)               | `2a343ed` |       1 |       1 |     0 |          0 |     100.0% |
| **All**                                                                                                         |           | **123** | **123** | **0** |      **0** | **100.0%** |

<!-- bench:end -->

Measured on 2026-11-22. `Unverified` must be 0 for the number to count.

## Method

1. **Pinned inputs.** The repositories and exact commits are listed in [`bench/repos.json`](../bench/repos.json). They were chosen to cover different shapes: a pnpm/yarn monorepo with a web app (excalidraw), a Remix app with shared packages (documenso), a large Next.js app (dub), a published library monorepo (trpc), a small Next.js template (commerce) and a library with almost no dead code (zod).
2. **Seeded sample.** For each repository the engine runs at the pinned commit and up to 50 `certain` ghosts are drawn with a fixed seed. Repositories with fewer than 50 are checked in full.
3. **Independent check.** Each sampled ghost is checked without using the engine, by a plain text search (`git grep -w`) over every tracked file:
   - if the name appears nowhere else in the repository, the ghost is a true positive (`checked_by: search`);
   - otherwise a person reads every other occurrence and records `TP` or `FP` with a note (`checked_by: manual`). Typical reasons a match is not a real use: a different symbol with the same name in another file, a re-export from a barrel that nobody imports, a commented-out line.
4. **Everything is recorded.** [`bench/samples.csv`](../bench/samples.csv) holds every sampled ghost, the evidence and the verdict, so anyone can audit a row by opening the file at the pinned commit.

Reproduce it:

```sh
pnpm install
pnpm bench:accuracy              # re-samples and re-checks; keeps the manual verdicts
pnpm bench:accuracy -- --report  # rewrites the table above
```

## What this does and does not show

- It measures **precision**, not recall. Graveyard is deliberately conservative: anything it cannot prove unused is marked `uncertain` (drawn faint, never offered for deletion) or not reported at all. The rules are in [`.kiro/steering/safe-deletion.md`](../.kiro/steering/safe-deletion.md).
- "Dead" here means _not referenced anywhere in the repository_. For a published library, a symbol that is not reachable from any package entry point is dead by this definition; symbols reachable from an entry point are never reported.
- The check is a text search plus reading, not a build. The stronger test is exorcism itself: a draft pull request that removes the code and only becomes ready when the repository's own CI passes.

## False positives found while building

Every false positive found on a real repository became a rule and a test before this benchmark was run:

| Found in          | What went wrong                                                                                            | Fix                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| trpc              | A symbol used only by a script in `www/build/` was reported, because `build/` was skipped as build output. | Files in `build/`, `dist/`, `vendor/` are read as importers (never reported). In a git checkout only tracked files count.        |
| zod               | Hand-run experiment files in a package with no entry point were reported as unused files.                  | An unused file is only `certain` in a package whose entry point is known.                                                        |
| ky                | Self-imports by package name could not be resolved because the build directory was called `distribution`.  | Entry mapping no longer depends on a fixed list of build directory names.                                                        |
| excalidraw, umami | One `require(variable)` in a release script made every ghost in the repository `uncertain`.                | Computed loads in scripts, tests and configs only affect the directory they point into; in product code they affect the package. |
