import fs from "node:fs";
import path from "node:path";
import { Finding, Confidence } from "../findings/types.js";
import { createResolver } from "./resolve.js";
import { parseModule } from "./parse.js";
import { createEntryContext, isEntryPoint } from "./entries.js";

export interface FindGhostsOptions {
  lastModified: (path: string) => string;
}

interface ImportEdge {
  target: string;
  names: string[] | "*";
}

interface FileGraph {
  path: string;
  exports: Array<{ name: string; line: number; startLine: number; endLine: number; isTypeOnly: boolean }>;
  imports: ImportEdge[];
  reExports: ImportEdge[];
  hasStarReExport: boolean;
}

/**
 * Find ghost exports and unused files.
 */
export function findGhosts(
  dir: string,
  files: string[],
  opts: FindGhostsOptions,
): Finding[] {
  const findings: Finding[] = [];
  const graph = new Map<string, FileGraph>();
  const resolver = createResolver(dir, files);
  const entryCtx = createEntryContext(dir, files);

  // First pass: parse all files and build the graph
  for (const file of files) {
    const fullPath = path.join(dir, file);
    let text: string;
    try {
      text = fs.readFileSync(fullPath, "utf-8");
    } catch {
      continue;
    }

    const parsed = parseModule(file, text);
    
    const imports: ImportEdge[] = [];
    const reExports: ImportEdge[] = [];
    let hasStarReExport = parsed.exports.some(e => e.name === "*");

    for (const imp of parsed.imports) {
      const target = resolver(file, imp.specifier);
      if (!target) continue;

      // Determine if this import is actually a re-export
      // A re-export is when the file both imports from X and exports to someone else
      const isReExport = parsed.exports.some(e => 
        (e.isReExport && imp.names !== "*") || hasStarReExport
      );

      if (isReExport || hasStarReExport) {
        reExports.push({ target, names: imp.names });
      } else {
        imports.push({ target, names: imp.names });
      }
    }

    graph.set(file, {
      path: file,
      exports: parsed.exports.filter(e => e.name !== "*"),
      imports,
      reExports,
      hasStarReExport,
    });
  }

  // Compute entry files
  const entryFiles = new Set<string>();
  for (const file of files) {
    if (isEntryPoint(file, entryCtx)) {
      entryFiles.add(file);
    }
  }

  // Compute used exports - propagate from entries through imports
  const usedExports = new Map<string, Set<string>>();
  
  // Initialize with empty sets
  for (const file of files) {
    usedExports.set(file, new Set<string>());
  }

  // Add all exports of entry points as used
  for (const file of entryFiles) {
    const g = graph.get(file);
    if (g) {
      for (const exp of g.exports) {
        usedExports.get(file)!.add(exp.name);
      }
    }
  }

  // Propagate usage through imports (fixed-point iteration)
  let changed = true;
  let iterations = 0;
  const maxIterations = files.length * 2; // Prevent infinite loops
  
  while (changed && iterations < maxIterations) {
    changed = false;
    iterations++;

    for (const [file, g] of graph) {
      const fileUsed = usedExports.get(file)!;
      const prevSize = fileUsed.size;

      // Process regular imports - these make the imported names used in the target
      for (const imp of g.imports) {
        const targetUsed = usedExports.get(imp.target);
        if (!targetUsed) continue;

        if (imp.names === "*") {
          // Import * marks all exports as used
          const targetGraph = graph.get(imp.target);
          if (targetGraph) {
            for (const exp of targetGraph.exports) {
              if (!targetUsed.has(exp.name)) {
                targetUsed.add(exp.name);
                changed = true;
              }
            }
          }
        } else {
          // Import specific names
          for (const name of imp.names) {
            if (!targetUsed.has(name)) {
              targetUsed.add(name);
              changed = true;
            }
          }
        }
      }

      // Process re-exports - propagate usage through the chain
      for (const re of g.reExports) {
        const reExportUsed = usedExports.get(re.target);
        if (!reExportUsed) continue;

        if (re.names === "*") {
          // Re-export all: import everything from target and re-export it
          const targetGraph = graph.get(re.target);
          if (targetGraph) {
            for (const exp of targetGraph.exports) {
              if (!reExportUsed.has(exp.name)) {
                reExportUsed.add(exp.name);
                changed = true;
              }
            }
          }
          // And the current file's exports are also used (re-exported)
          for (const exp of g.exports) {
            if (!fileUsed.has(exp.name)) {
              fileUsed.add(exp.name);
              changed = true;
            }
          }
        } else {
          // Re-export specific names
          for (const name of re.names) {
            if (!reExportUsed.has(name)) {
              reExportUsed.add(name);
              changed = true;
            }
          }
          // The re-exported names are used from this file too
          for (const name of re.names) {
            if (!fileUsed.has(name)) {
              fileUsed.add(name);
              changed = true;
            }
          }
        }
      }

      // If this file has star re-export, propagate all its imports as its exports
      if (g.hasStarReExport) {
        for (const imp of g.imports) {
          const targetUsed = usedExports.get(imp.target);
          if (targetUsed) {
            for (const name of targetUsed) {
              if (!fileUsed.has(name)) {
                fileUsed.add(name);
                changed = true;
              }
            }
          }
        }
      }

      usedExports.set(file, fileUsed);
    }
  }

  // Check for dynamic non-literal anywhere in the repo
  let hasDynamicNonLiteral = false;
  for (const file of files) {
    const fullPath = path.join(dir, file);
    try {
      const text = fs.readFileSync(fullPath, "utf-8");
      // Simple heuristic: if file has import( or require( with a variable
      if (text.includes("import(") || text.includes("require(")) {
        // Check if it's not a string literal
        const importMatch = text.match(/import\s*\(\s*[^'"]/);
        const requireMatch = text.match(/require\s*\(\s*[^'"]/);
        if (importMatch || requireMatch) {
          hasDynamicNonLiteral = true;
        }
      }
    } catch {
      // Skip
    }
  }

  // Check if this is a library (has exports or main in package.json)
  let isLibrary = false;
  for (const file of files) {
    if (file.endsWith("package.json")) {
      try {
        const fullPath = path.join(dir, file);
        const content = fs.readFileSync(fullPath, "utf-8");
        const pkg = JSON.parse(content);
        if (pkg.exports || pkg.main) {
          isLibrary = true;
          break;
        }
      } catch {
        // Skip
      }
    }
  }

  // Determine confidence for a file
  const getConfidence = (filePath: string): Confidence => {
    if (hasDynamicNonLiteral) return "uncertain";
    if (isLibrary && !entryFiles.has(filePath)) return "uncertain";
    return "certain";
  };

  // Find unused files (no incoming edges)
  const incomingEdges = new Map<string, Set<string>>();
  
  for (const [file, g] of graph) {
    for (const imp of g.imports) {
      if (!incomingEdges.has(imp.target)) {
        incomingEdges.set(imp.target, new Set());
      }
      incomingEdges.get(imp.target)!.add(file);
    }
    for (const re of g.reExports) {
      if (!incomingEdges.has(re.target)) {
        incomingEdges.set(re.target, new Set());
      }
      incomingEdges.get(re.target)!.add(file);
    }
    // Side-effect imports also count
    // Note: imp is ImportEdge but doesn't have specifier - we need to track it differently
    // For now, skip side-effect import edge tracking
  }

  // Report unused files and ghosts
  for (const [file, g] of graph) {
    const incoming = incomingEdges.get(file);
    const isUnusedFile = (!incoming || incoming.size === 0) && !entryFiles.has(file);
    const used = usedExports.get(file) || new Set<string>();

    // Check if file is generated
    const fullPath = path.join(dir, file);
    let isGenerated = false;
    try {
      const text = fs.readFileSync(fullPath, "utf-8");
      const lines = text.split("\n").slice(0, 5).join("\n").toLowerCase();
      isGenerated = lines.includes("@generated") || lines.includes("do not edit");
    } catch {
      // Skip
    }

    // Skip generated files entirely
    if (isGenerated) continue;

    // Report unused file
    if (isUnusedFile) {
      let lineCount = 1;
      try {
        const text = fs.readFileSync(fullPath, "utf-8");
        lineCount = text.split("\n").length;
      } catch {
        // Use default
      }

      findings.push({
        kind: "ghost",
        subtype: "file",
        path: file,
        line: 1,
        symbol: undefined,
        lastModified: opts.lastModified(file),
        reason: "file has no imports or side-effect references",
        confidence: getConfidence(file),
        deadLines: lineCount,
      });
      continue;
    }

    // Report ghost exports
    for (const exp of g.exports) {
      // Skip default exports
      if (exp.name === "default") continue;
      
      // Skip type-only exports in ghost detection (they're not runtime dead code)
      if (exp.isTypeOnly) continue;

      if (!used.has(exp.name)) {
        findings.push({
          kind: "ghost",
          subtype: "export",
          path: file,
          line: exp.line,
          symbol: exp.name,
          lastModified: opts.lastModified(file),
          reason: `exported but never imported by any module`,
          confidence: getConfidence(file),
          deadLines: exp.endLine - exp.startLine + 1,
        });
      }
    }
  }

  return findings;
}