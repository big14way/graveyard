---
inclusion: fileMatch
fileMatchPattern: ["packages/engine/src/graph/**", "packages/engine/src/exorcise/**", "packages/engine/src/findings/**"]
---

# Safe-deletion rules (dead code detection and exorcism)

A symbol or file is a ghost ONLY if all of these hold. If any check cannot be made, the finding is `uncertain` and is never auto-exorcised.

## Never flag as dead
- Package entry points: `main`, `module`, `exports`, `bin`, `types` in any `package.json`, mapped from build output back to source (`dist/index.js` -> `src/index.ts`), and JS/TS files named in `scripts`. A package with none of these falls back to `src/index`, `src/main`, `index`, `main`.
- Framework conventions, applied only when the framework is a dependency: Next.js `app/**/page|layout|route|loading|error|not-found|...`, `pages/**`, `middleware.ts`; Remix / React Router routes; SvelteKit `src/routes/**`; Astro, Gatsby, Docusaurus and Expo Router pages.
- Config files (`*.config.*`, `*.setup.*`, `*rc.js`, gulpfile, webpack.*, ...), Storybook `*.stories.*`, and anything in a dot directory.
- Test files and fixtures: `**/*.test.*`, `**/*.spec.*`, `__tests__/**`, `__mocks__/**`, `fixtures/**`, `test/**`, `e2e/**`.
- Files run by hand or by a tool: `scripts/**`, `bin/**`, `tools/**`, `examples/**`, `docs/**`, `benchmarks/**`, `migrations/**`, `seeds/**`, `public/**`, `templates/**`, and files starting with `#!`.
- Generated code: files with a `@generated` or `DO NOT EDIT` header. `node_modules/` and tool caches are not read at all. Files in `dist/`, `build/`, `out/`, `vendor/`, `coverage/` are read (committed scripts there can import real source) but never reported.
- Type declaration files (`*.d.ts`) and anything referenced by a `/// <reference>` directive.
- Everything exported by a file that is the target of: `import * as ns`, a dynamic `import()` or `require()` with a string literal, an `import("...")` type, a path string (`new URL("./worker.ts", import.meta.url)`, `jest.mock("./x")`), `import.meta.glob`, `require.context`, or an import from a `.vue`, `.svelte`, `.astro`, `.mdx` or `.html` file.
- Exports re-exported through a barrel (`export * from`, `export { a as b } from`) that is itself used. Usage is followed through the barrel to the original declaration.
- Exports that are still referenced inside their own file (that is an unnecessary `export`, not dead code), exports tagged `@public` or `@api`, files that failed to parse, and individual exports of CommonJS modules.

## Downgrade to `uncertain`
- Product code (not a test, config or script) calls `import()` or `require()` with a non-literal argument: every ghost in that package is uncertain. If the argument has a static directory prefix (`./locales/${lang}`, `path.join(__dirname, "handlers", name)`), only that directory is affected, wherever the call is.
- The symbol name appears as a string literal elsewhere (possible reflection or plugin registry), or the declaration has a decorator.
- The file's path is mentioned in a config file (`*.json`, `*.yml`, `Dockerfile`, ...) or in a string in code, or its name matches a pattern some loader globs for (`*.entity.ts`).
- Another workspace package imports from this package through a path that cannot be resolved to a source file.
- For unused files only: the package has no known entry point; the directory is passed around as a path in product code (`path.join(__dirname, "commands")`); an auto-loading framework is a dependency (Nuxt, Strapi, AdonisJS, ...); the file exports nothing; or its name suggests it is started directly (`server.ts`, `worker.ts`, `main.ts`).

## Exorcism patches
- Remove only the unused export or file. Never reformat unrelated lines.
- Clean up imports that become unused because of the removal, and nothing else.
- The patch is opened as a **draft** pull request. It becomes ready for review only after the repository's own CI passes.
