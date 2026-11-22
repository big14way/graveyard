import fc from "fast-check";

// Message pools - bug-fix messages (must match /\b(fix|fixes|fixed|bug|hotfix|revert|regression)\b/i)
const bugFixMessages = [
  "fix: resolve issue #123",
  "fixes: resolve issue #456",
  "fixed: the bug in parser",
  "bug: critical error",
  "hotfix: security patch",
  "revert: revert broken change",
  "regression: fix regression in search",
];
// Non bug-fix messages (must NOT match the pattern)
const nonBugFixMessages = [
  "feat: add search",
  "docs: update readme",
  "chore: bump deps",
  "prefix: rename module",
  "refactor: clean up code",
  "test: add tests",
  "perf: improve performance",
  "style: format code",
];

// Import spec: describes what to import from which module
type ImportSpec = {
  sourceIdx: number;
  targetIdx: number;
  exportIndices: number[];
};

export const arbModuleGraph = (): fc.Arbitrary<{
  modules: Record<string, { exports: string[]; imports: Record<string, string[]> }>;
  usedExports: Record<string, string[]>;
  entries: string[];
}> => {
  return fc
    .integer({ min: 1, max: 15 })
    .chain((numModules) => {
      // Generate module paths
      const modulePaths: string[] = [];
      for (let i = 0; i < numModules; i++) {
        modulePaths.push(`src/m${i}.ts`);
      }

      // Generate exports for each module: 0-4 exports named m{i}_e{j}
      const modulesExportsArb = fc.record(
        Object.fromEntries(
          modulePaths.map((path, moduleIndex) => {
            const exportCountArb = fc.integer({ min: 0, max: 4 });
            return [
              path,
              exportCountArb.map((count) => {
                const exports: string[] = [];
                for (let e = 0; e < count; e++) {
                  exports.push(`m${moduleIndex}_e${e}`);
                }
                return exports;
              }),
            ];
          }),
        ),
      );

      // Generate entries: non-empty subset of module paths
      const entriesArb = fc
        .subarray(modulePaths, { minLength: 1, maxLength: modulePaths.length })
        .map((subset) => subset.sort());

      // Generate import specs: for each source, which targets and which exports
      // Only generate when numModules >= 2 (otherwise no valid imports possible)
      const importSpecsArb = numModules >= 2
        ? fc
            .array(
              fc.record({
                sourceIdx: fc.integer({ min: 0, max: numModules - 2 }),
                targetIdx: fc.integer({ min: 1, max: numModules - 1 }),
                exportIndices: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 5 }),
              }),
              { minLength: 0, maxLength: 20 },
            )
            .map((specs) => {
              // Dedupe and filter: source must be < target (to avoid cycles), exportIndices must be valid
              const seen = new Set<string>();
              const filtered: ImportSpec[] = [];
              for (const spec of specs) {
                if (spec.sourceIdx >= spec.targetIdx) continue; // No self-imports or backward imports
                const key = `${spec.sourceIdx}->${spec.targetIdx}`;
                if (seen.has(key)) continue;
                seen.add(key);
                filtered.push(spec);
              }
              return filtered;
            })
        : fc.constant<ImportSpec[]>([]);

      return fc.tuple(modulesExportsArb, entriesArb, importSpecsArb).map(([exports, entries, importSpecs]) => {
        const modules: Record<string, { exports: string[]; imports: Record<string, string[]> }> = {};
        const usedExports: Record<string, string[]> = {};

        // Initialize modules with exports
        for (const path of modulePaths) {
          modules[path] = {
            exports: exports[path] ?? [],
            imports: {},
          };
          usedExports[path] = [];
        }

        // Apply import specs - only include exports that actually exist
        for (const spec of importSpecs) {
          const sourcePath = modulePaths[spec.sourceIdx];
          const targetPath = modulePaths[spec.targetIdx];
          const targetExports = modules[targetPath].exports;

          if (targetExports.length === 0) continue;

          // Filter export indices to only those that exist, and deduplicate
          const validExports = [...new Set(
            spec.exportIndices
              .filter((idx) => idx < targetExports.length)
              .map((idx) => targetExports[idx])
          )];

          if (validExports.length === 0) continue;

          // Convert target path to relative specifier "./mX"
          const targetSpec = `./m${spec.targetIdx}`;
          modules[sourcePath].imports[targetSpec] = validExports;
          usedExports[targetPath] = [...new Set([...usedExports[targetPath], ...validExports])];
        }

        return { modules, usedExports, entries };
      });
    });
};

export const toFiles = (graph: {
  modules: Record<string, { exports: string[]; imports: Record<string, string[]> }>;
  usedExports: Record<string, string[]>;
}): Record<string, string> => {
  const files: Record<string, string> = {};
  for (const [p, mod] of Object.entries(graph.modules)) {
    const importLines: string[] = [];
    const importedNames: string[] = [];

    // Group imports by target module
    const importsByTarget: Record<string, string[]> = {};
    const modImports = mod.imports ?? {};
    for (const [spec, exports] of Object.entries(modImports)) {
      if (exports && exports.length > 0) {
        // Convert spec to relative path without extension
        const targetBase = spec.replace(/\.ts$/, "").replace(/^.\//, "");
        importsByTarget[targetBase] = exports;
        importedNames.push(...exports);
      }
    }

    // Generate import statements
    for (const [targetBase, exports] of Object.entries(importsByTarget)) {
      importLines.push(`import { ${exports.join(", ")} } from "./${targetBase}";`);
    }

    // Generate export declarations
    const bodyLines: string[] = [];
    const modExports = mod.exports ?? [];
    for (const exp of modExports) {
      bodyLines.push(`export const ${exp} = 1;`);
    }

    // Add void expression referencing imported names so they're not unused
    if (importedNames.length > 0) {
      bodyLines.push(`void [${importedNames.join(", ")}];`);
    }

    files[p] = [importLines.join("\n"), bodyLines.join("\n")]
      .filter((l) => l.length > 0)
      .join("\n\n");
  }
  return files;
};

export const arbHistory = (now: Date): fc.Arbitrary<
  Array<{
    message: string;
    author: { name: string; email: string };
    date: string;
    path: string;
  }>
> => {
  // Authors pool: a0..a5 with emails a{i}@example.com
  const authorsArb = fc
    .tuple(
      fc.integer({ min: 0, max: 5 }),
      fc.integer({ min: 0, max: 5 }),
    )
    .map(([nameIdx, emailIdx]) => ({
      name: `a${nameIdx}`,
      email: `a${emailIdx}@example.com`,
    }));

  // File paths pool: src/f0.ts..src/f9.ts
  const filePathsArb = fc.integer({ min: 0, max: 9 }).map((i) => `src/f${i}.ts`);

  // Messages: mix of bug-fix and non-bug-fix
  const messagesArb = fc.constantFrom(...bugFixMessages, ...nonBugFixMessages);

  // Day offsets: 0..730
  const dayOffsetArb = fc.integer({ min: 0, max: 730 });

  // Number of commits: 1..40
  const numCommitsArb = fc.integer({ min: 1, max: 40 });

  return numCommitsArb.chain((numCommits) => {
    return fc
      .tuple(
        fc.array(messagesArb, { minLength: numCommits, maxLength: numCommits }),
        fc.array(authorsArb, { minLength: numCommits, maxLength: numCommits }),
        fc.array(dayOffsetArb, { minLength: numCommits, maxLength: numCommits }),
        fc.array(filePathsArb, { minLength: numCommits, maxLength: numCommits }),
      )
      .map(([messages, authors, dayOffsets, paths]) => {
        const commits = messages.map((message, i) => {
          const date = new Date(now);
          date.setDate(date.getDate() - dayOffsets[i]);
          return {
            message,
            author: authors[i],
            date: date.toISOString(),
            path: paths[i],
          };
        });
        // Sort by date ascending
        return commits.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
      });
  });
};

// Test helper: validate that rendered TypeScript compiles
export const arbValidModuleGraph = (): fc.Arbitrary<{
  modules: Record<string, { exports: string[]; imports: Record<string, string[]> }>;
  entries: string[];
}> => {
  return arbModuleGraph().map((result) => ({
    modules: result.modules,
    entries: result.entries,
  }));
};
