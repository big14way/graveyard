---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/graph/**", "packages/engine/src/exorcise/**", "packages/engine/src/findings/**"]
---

# Safe-deletion rules (dead code detection and exorcism)

A symbol or file is a ghost ONLY if all of these hold. If any check cannot be made, the finding is `uncertain` and is never auto-exorcised.

## Never flag as dead
- Package entry points: `main`, `module`, `exports`, `bin`, `types` in any `package.json`.
- Framework conventions: Next.js `app/**/page|layout|route|loading|error|not-found`, `pages/**`, `middleware.ts`; config files (`*.config.*`); Storybook `*.stories.*`.
- Test files and fixtures: `**/*.test.*`, `**/*.spec.*`, `__tests__/**`, `__mocks__/**`, `fixtures/**`.
- Generated code: files with a `@generated` or `DO NOT EDIT` header, and anything in `dist/`, `build/`, `.next/`, `node_modules/`.
- Type declaration files (`*.d.ts`) and anything referenced by a `/// <reference>` directive.
- Exports used via dynamic `import()` with a string literal, `require()` with a string literal, or re-exported through a barrel (`export * from`) that is itself used.

## Downgrade to `uncertain`
- The module is referenced by a dynamic `import()` or `require()` with a non-literal argument anywhere in the repo.
- The symbol name appears as a string literal elsewhere (possible reflection or plugin registry).
- The repository is a published library (has `exports` or `main`) and the symbol is reachable from the public entry.

## Exorcism patches
- Remove only the unused export or file. Never reformat unrelated lines.
- Clean up imports that become unused because of the removal, and nothing else.
- The patch is opened as a **draft** pull request. It becomes ready for review only after the repository's own CI passes.
