---
inclusion: always
---

# Tech stack and conventions

- **Language:** TypeScript everywhere, `strict: true`. No `any` without a comment explaining why.
- **Runtime:** Node.js 22 LTS or later.
- **Package manager:** pnpm workspaces.
- **Web app:** Next.js (App Router) + React. Rendering of the graveyard scene with PixiJS v8 (2D, pixel art, nearest-neighbour scaling).
- **Analysis engine:** a standalone package with no web dependencies, so it runs the same in the CLI, the API route and the GitHub Action.
  - Import graph: the TypeScript compiler API (`typescript` package) with the repository's own `tsconfig.json` path aliases resolved.
  - Git history: `git` CLI via `execa`, parsed from `git log --numstat --format=...`. Never shell out with string-concatenated user input.
- **GitHub:** Octokit (`@octokit/rest`) for branches and pull requests. Token from `GITHUB_TOKEN` env var only; never logged, never sent to the client.
- **Tests:** Vitest. Property-based tests with `fast-check`. Fixture repositories live in `packages/engine/test/fixtures/` as small synthetic repos built by a script, not committed `.git` folders.
- **Lint/format:** ESLint (typescript-eslint) + Prettier.
- **Deploy:** Vercel for the web app. Analysis results are cached as JSON keyed by `owner/repo@sha`.

## Rules
- Every public function in the engine has a unit test; every finding rule has at least one property-based test.
- Errors are typed results (`{ ok: true, value } | { ok: false, error }`) at package boundaries, not thrown across them.
- No network calls inside the engine except through the injected GitHub client, so tests run offline.
