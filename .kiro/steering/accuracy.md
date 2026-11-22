---
inclusion: manual
---

# Accuracy benchmark (use with #accuracy)

Graveyard's credibility rests on measured precision. Keep `docs/accuracy.md` current.

## Method
1. Pick 5–10 public JS/TS repositories of different shapes: a Next.js app, a React component library, a Node CLI, a monorepo, a small utility package.
2. Pin each to a commit SHA and run `graveyard analyze`.
3. Sample up to 50 ghost findings per repo at random (seeded, so the sample is reproducible).
4. Verify each by hand: search the repo for usages, check entry points and dynamic imports, and where possible delete it and run the repo's build and tests.
5. Record precision = confirmed / sampled, per repo and overall, and every false positive with its cause.

## Rules
- Every false positive becomes a fixture test before the cause is fixed.
- Report the numbers honestly in the README, including the worst repo.
- Target: >= 95% precision on `certain` ghosts. Anything lower blocks the demo.
