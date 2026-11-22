# Implementation Plan

- [ ] 1. Set up the monorepo
  - Create pnpm workspace with `packages/engine`, `packages/cli`, `packages/action`, `apps/web`
  - Configure TypeScript strict, ESLint, Prettier, Vitest and fast-check at the root
  - Add CI workflow running lint, typecheck and tests
  - _Requirements: 9.1_

- [ ] 2. Engine types and fixture builder
  - [ ] 2.1 Define `Finding`, `AnalysisResult`, `Stage`, `Result` types in `packages/engine/src/findings/types.ts`
    - _Requirements: 2.6, 3.3, 4.4, 5.3_
  - [ ] 2.2 Write `test/fixtures/build.ts` that creates synthetic repos (files + git history with controllable authors, dates, messages and renames) in a temp dir
    - _Requirements: 10.1_
  - [ ] 2.3 Write fast-check arbitraries for random module graphs and commit histories
    - _Requirements: 2.2, 3.1_

- [ ] 3. Import graph and ghosts
  - [ ] 3.1 Collect source files with exclusions and enforce the 5,000-file limit and JS/TS check
    - _Requirements: 1.3, 1.4, 2.1_
  - [ ] 3.2 Resolve imports with `ts.resolveModuleName` using every tsconfig's paths/baseUrl
    - _Requirements: 2.1_
  - [ ] 3.3 Extract exports, import edges, namespace/star imports, re-exports and dynamic imports
    - _Requirements: 2.2, 2.3_
  - [ ] 3.4 Implement entry-point rules from the safe-deletion steering file
    - _Requirements: 2.4_
  - [ ] 3.5 Detect ghost exports and unused files; compute `deadLines` and `lastModified`
    - _Requirements: 2.2, 2.3, 2.6_
  - [ ] 3.6 Apply confidence downgrade rules
    - _Requirements: 2.5_
  - [ ]* 3.7 Property tests for Properties 1, 2 and 3
    - _Requirements: 2.2, 2.3, 2.4, 2.5_

- [ ] 4. Git history: haunted and cursed
  - [ ] 4.1 Parse `git log --no-merges --numstat` with the record/field separators from the design, including rename forms
    - _Requirements: 3.1, 4.1_
  - [ ] 4.2 Ownership per file with email normalisation; haunted-house rule with injected `now`
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
  - [ ] 4.3 Change counts, bug-fix classification and cursed rule
    - _Requirements: 4.1, 4.2, 4.3, 4.4_
  - [ ]* 4.4 Property tests for Properties 5, 6 and 7
    - _Requirements: 3.1, 3.2, 4.1, 4.3_

- [ ] 5. Branches: graves
  - [ ] 5.1 GitHub client interface + Octokit implementation (injected, mockable)
    - _Requirements: 5.1_
  - [ ] 5.2 Grave detection with compare API, rate-limit handling and warnings
    - _Requirements: 5.2, 5.3, 5.4_

- [ ] 6. `analyze()` orchestration
  - [ ] 6.1 Wire stages with `onStage` callbacks, summary totals and warnings
    - _Requirements: 1.6, 6.5_
  - [ ]* 6.2 Property test for Property 8 (determinism)
    - _Requirements: 1.5_

- [ ] 7. Checkpoint: run all engine tests and fix failures before continuing

- [ ] 8. CLI
  - Implement `graveyard analyze <path> [--repo] [--out]` writing `graveyard.json`
  - _Requirements: 9.1_

- [ ] 9. Accuracy benchmark
  - [ ] 9.1 `pnpm bench:accuracy`: clone pinned repos, run engine, seeded sample of 50 ghosts, write CSV for manual verification
    - _Requirements: 10.1_
  - [ ] 9.2 Fill `docs/accuracy.md` with verified precision; turn every false positive into a fixture test and fix it
    - _Requirements: 10.2, 10.3_

- [ ] 10. Worker and cache
  - [ ] 10.1 Worker container (Node + git): clone with `--filter=blob:none --shallow-since`, run engine, report stage, write result to cache keyed by `owner/repo@sha`
    - _Requirements: 1.1, 1.5, 1.6_
  - [ ] 10.2 `POST /api/analyze` (validation, SHA lookup, cache check, enqueue) and `GET /api/jobs/:id`
    - _Requirements: 1.1, 1.2, 1.5, 1.6_

- [ ] 11. Web: graveyard scene
  - [ ] 11.1 Input page with cached example repos
    - _Requirements: 1.1, 1.2_
  - [ ] 11.2 PixiJS scene: plots per top-level directory, seeded stable layout, sprites per finding kind, faint uncertain ghosts
    - _Requirements: 6.1, 6.2, 6.4_
  - [ ] 11.3 Evidence panel and summary bar
    - _Requirements: 6.3, 6.5_
  - [ ] 11.4 Keyboard navigation, screen-reader mirror list, reduced motion
    - _Requirements: 6.6, 6.7_
  - [ ] 11.5 Boring mode table with sorting and JSON/CSV export
    - _Requirements: 7.1, 7.2, 7.3_

- [ ] 12. Exorcism
  - [ ] 12.1 `buildPatch` with refusal of uncertain ghosts
    - _Requirements: 8.1, 8.2_
  - [ ]* 12.2 Property test for Property 4
    - _Requirements: 8.2_
  - [ ] 12.3 GitHub OAuth sign-in with session-only token
    - _Requirements: 8.6_
  - [ ] 12.4 Fork, branch, commit, draft PR, poll checks, mark ready or report failure
    - _Requirements: 8.3, 8.4, 8.5_

- [ ] 13. GitHub Action
  - Diff ghosts between base and head, flag touched cursed files, upsert one marked comment
  - _Requirements: 9.2, 9.3, 9.4, 9.5_

- [ ] 14. Checkpoint: full test suite, Playwright end-to-end, accuracy >= 95% on certain ghosts
