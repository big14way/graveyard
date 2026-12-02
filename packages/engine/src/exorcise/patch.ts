import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { err, ok, type Result } from "../findings/types.js";
import { collectSourceFiles } from "../graph/collect.js";
import { FileIndex, PackageIndex, loadPackages, resolvePackageEntries } from "../graph/packages.js";
import { parseModule } from "../graph/parse.js";
import { createResolver } from "../graph/resolve.js";
import type { GhostFinding } from "../graph/ghosts.js";
import type { BuildPatch, Patch, PatchError, PatchFile } from "./types.js";

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (/\.[cm]?ts$/.test(file)) return ts.ScriptKind.TS;
  if (/\.jsx?$/.test(file)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

/** Read file content, returns empty string if file doesn't exist. */
function readFile(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/** Remove a character range from text. */
function removeRange(text: string, start: number, end: number): string {
  return text.slice(0, start) + text.slice(end);
}

/** Collapse multiple blank lines to at most one. */
function collapseBlankLines(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n");
}

/** Build a unified diff. */
function buildDiff(files: PatchFile[]): string {
  const hunks: string[] = [];

  for (const file of files) {
    if (file.after === null) {
      // Deleted file
      hunks.push(`diff --git a/${file.path} b/${file.path}\ndeleted file mode 100644\n--- a/${file.path}\n+++ /dev/null`);
    } else if (file.before !== file.after) {
      // Modified file - simple line-by-line diff
      const oldLines = file.before.split("\n");
      const newLines = file.after.split("\n");

      hunks.push(`diff --git a/${file.path} b/${file.path}\n--- a/${file.path}\n+++ b/${file.path}`);

      // Simple diff: show all lines
      const maxLen = Math.max(oldLines.length, newLines.length);
      for (let i = 0; i < maxLen; i++) {
        const oldLine = oldLines[i];
        const newLine = newLines[i];
        if (oldLine === newLine) {
          if (oldLine !== undefined) {
            hunks.push(` ${oldLine}`);
          }
        } else {
          if (oldLine !== undefined) {
            hunks.push(`- ${oldLine}`);
          }
          if (newLine !== undefined) {
            hunks.push(`+ ${newLine}`);
          }
        }
      }
    }
  }

  return hunks.join("\n");
}

/** Resolve a module specifier to a file path. */
function resolveSpecifier(fromFile: string, specifier: string): string {
  if (specifier.startsWith(".")) {
    const dir = path.posix.dirname(fromFile);
    const resolved = path.posix.normalize(path.posix.join(dir, specifier));
    return resolved.replace(/^\.\//, "");
  }
  return specifier;
}

/** Remove import statements from text by indices. */
function removeImportsFromText(file: string, text: string, indicesToRemove: number[]): string {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));

  const sortedIndices = [...indicesToRemove].sort((a, b) => b - a);
  let newText = text;

  for (const idx of sortedIndices) {
    let importCount = 0;
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt)) {
        if (importCount === idx) {
          newText = removeRange(newText, stmt.getFullStart(), stmt.getEnd());
          break;
        }
        importCount++;
      }
    }
  }

  return newText;
}

/** Get string literal value from a node. */
function getStringLiteral(node: ts.Node): string | undefined {
  if (ts.isStringLiteral(node)) return node.text;
  return undefined;
}

/** Find export declaration in file. */
function findExportDeclaration(
  file: string,
  text: string,
  exportName: string,
): { node: ts.Declaration; type: string } | null {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));

  // Handle export default
  if (exportName === "default") {
    for (const stmt of sf.statements) {
      if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
        return { node: stmt, type: "default" };
      }
      // export default function() {}
      if (ts.isFunctionDeclaration(stmt)) {
        const mod = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
        if (mod?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) {
          return { node: stmt, type: "default" };
        }
      }
      // export default class {}
      if (ts.isClassDeclaration(stmt)) {
        const mod = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
        if (mod?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) {
          return { node: stmt, type: "default" };
        }
      }
    }
  }

  // Handle export function/class/interface/type/enum
  for (const stmt of sf.statements) {
    const hasExport = ts.canHaveModifiers(stmt) && (ts.getModifiers(stmt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false);
    if (!hasExport) continue;

    // Handle function declarations
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.name.text === exportName) {
      return { node: stmt, type: "function" };
    }
    // Handle class declarations
    if (ts.isClassDeclaration(stmt) && stmt.name && stmt.name.text === exportName) {
      return { node: stmt, type: "class" };
    }
    // Handle interface declarations
    if (ts.isInterfaceDeclaration(stmt) && stmt.name && stmt.name.text === exportName) {
      return { node: stmt, type: "interface" };
    }
    // Handle type alias declarations
    if (ts.isTypeAliasDeclaration(stmt) && stmt.name && stmt.name.text === exportName) {
      return { node: stmt, type: "type" };
    }
    // Handle enum declarations
    if (ts.isEnumDeclaration(stmt) && stmt.name && stmt.name.text === exportName) {
      return { node: stmt, type: "enum" };
    }

    // Handle export const/let/var
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === exportName) {
          return { node: stmt as unknown as ts.Declaration, type: "const" };
        }
      }
    }
  }

  // Handle export { x } or export { x as y }
  for (const stmt of sf.statements) {
    if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const specifier of stmt.exportClause.elements) {
        const localName = (specifier.propertyName ?? specifier.name).text;
        if (localName === exportName) {
          return { node: specifier, type: "re-export" };
        }
      }
    }
  }

  return null;
}

/** Find local declaration for export { x } */
function findLocalDeclarationForExport(
  file: string,
  text: string,
  exportName: string,
): { declStmt: ts.Statement; exportStmt: ts.ExportDeclaration } | null {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));

  for (const exportStmt of sf.statements) {
    if (!ts.isExportDeclaration(exportStmt) || !exportStmt.exportClause || !ts.isNamedExports(exportStmt.exportClause)) continue;

    for (const specifier of exportStmt.exportClause.elements) {
      const localName = (specifier.propertyName ?? specifier.name).text;
      if (localName !== exportName) continue;

      // Find the local declaration
      const bindingName = specifier.name.text;
      for (const stmt of sf.statements) {
        let foundStmt: ts.Statement | null = null;
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.name.text === bindingName) {
              foundStmt = stmt;
              break;
            }
          }
        } else if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === bindingName) {
          foundStmt = stmt;
        } else if (ts.isClassDeclaration(stmt) && stmt.name?.text === bindingName) {
          foundStmt = stmt;
        }
        if (foundStmt) {
          return { declStmt: foundStmt, exportStmt };
        }
      }
    }
  }

  return null;
}

/** Remove export specifier from export { } statement. */
function removeExportSpecifier(text: string, exportStmt: ts.ExportDeclaration, specifier: ts.ExportSpecifier): string {
  if (!exportStmt.exportClause || !ts.isNamedExports(exportStmt.exportClause)) return text;

  const elements = exportStmt.exportClause.elements;
  if (elements.length === 1) {
    return removeRange(text, exportStmt.getFullStart(), exportStmt.getEnd());
  }

  // Remove just this specifier
  let start = specifier.getFullStart();
  let end = specifier.getEnd();

  // Handle comma after
  while (end < text.length && (text[end] === "," || text[end] === " ")) {
    end++;
  }

  // Handle comma before
  while (start > 0 && (text[start - 1] === "," || text[start - 1] === " ")) {
    start--;
  }

  return removeRange(text, start, end);
}

/** Check if identifier appears more than once (i.e., not just in import). */
function isIdentifierUsed(file: string, text: string, name: string): boolean {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  let count = 0;

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === name) {
      const parent = node.parent;
      // Don't count imports or exports
      if (!ts.isImportSpecifier(parent) && !ts.isExportSpecifier(parent)) {
        count++;
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return count > 0;
}

/** Main buildPatch implementation. */
export async function buildPatch(dir: string, ghost: GhostFinding): Promise<Result<Patch, PatchError>> {
  // Rule 1: uncertain ghosts are not removed
  if (ghost.confidence === "uncertain") {
    return err({
      kind: "uncertain",
      message: "Graveyard cannot prove this code is unused, so it will not remove it.",
    });
  }

  const absPath = path.join(dir, ghost.path);
  const originalText = readFile(absPath);

  if (ghost.subtype === "file") {
    // Rule 2: file ghost - delete the file
    if (!fs.existsSync(absPath)) {
      return err({ kind: "stale", message: `File ${ghost.path} no longer exists.` });
    }

    const collected = await collectSourceFiles(dir);
    if (!collected.ok) {
      return err({ kind: "unsupported", message: collected.error.message });
    }

    const files: PatchFile[] = [];
    const allFiles = collected.value;

    // Add deleted file entry
    files.push({
      path: ghost.path,
      before: originalText,
      after: null,
    });

    const normalizedGhostPath = ghost.path.replace(/^\.\//, "");

    // Rule 5: Clean up re-exports and imports in other files
    for (const otherFile of allFiles) {
      if (otherFile === ghost.path) continue;

      const otherAbs = path.join(dir, otherFile);
      let otherText = readFile(otherAbs);
      let modified = false;

      const parsed = parseModule(otherFile, otherText);

      // Check star re-exports
      for (const starExport of parsed.starReExports) {
        const resolved = resolveSpecifier(otherFile, starExport);
        if (resolved === normalizedGhostPath || resolved === ghost.path) {
          // Remove the whole export * statement
          const sf = ts.createSourceFile(otherFile, otherText, ts.ScriptTarget.Latest, true, scriptKind(otherFile));
          for (const stmt of sf.statements) {
            if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier) {
              const spec = getStringLiteral(stmt.moduleSpecifier);
              if (spec && (resolveSpecifier(otherFile, spec) === normalizedGhostPath || resolveSpecifier(otherFile, spec) === ghost.path)) {
                otherText = removeRange(otherText, stmt.getFullStart(), stmt.getEnd());
                modified = true;
              }
            }
          }
        }
      }

      // Check named re-exports
      const sf = ts.createSourceFile(otherFile, otherText, ts.ScriptTarget.Latest, true, scriptKind(otherFile));
      for (const stmt of sf.statements) {
        if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier) {
          const spec = getStringLiteral(stmt.moduleSpecifier);
          if (spec) {
            const resolved = resolveSpecifier(otherFile, spec);
            if (resolved === normalizedGhostPath || resolved === ghost.path) {
              if (!stmt.exportClause) {
                otherText = removeRange(otherText, stmt.getFullStart(), stmt.getEnd());
                modified = true;
              } else if (ts.isNamespaceExport(stmt.exportClause)) {
                otherText = removeRange(otherText, stmt.getFullStart(), stmt.getEnd());
                modified = true;
              }
            }
          }
        }
      }

      // Remove imports
      const importsToRemove: number[] = [];
      for (let i = 0; i < parsed.imports.length; i++) {
        const imp = parsed.imports[i];
        if (!imp || imp.names === "*" || imp.names.length === 0) continue;
        const resolved = resolveSpecifier(otherFile, imp.specifier);
        if (resolved === normalizedGhostPath || resolved === ghost.path) {
          importsToRemove.push(i);
        }
      }

      if (importsToRemove.length > 0) {
        otherText = removeImportsFromText(otherFile, otherText, importsToRemove);
        modified = true;
      }

      if (modified) {
        otherText = collapseBlankLines(otherText);
        files.push({
          path: otherFile,
          before: readFile(otherAbs),
          after: otherText,
        });
      }
    }

    if (files.length === 0) {
      return err({ kind: "stale", message: "No changes would be made to the repository." });
    }

    files.sort((a, b) => a.path.localeCompare(b.path));
    const diff = buildDiff(files);
    const summary = `Remove unused file ${ghost.path}`;

    return ok({ files, diff, summary });
  }

  // Rule 3: export ghost
  const symbol = ghost.symbol;
  if (symbol === undefined) {
    return err({ kind: "unsupported", message: "Export ghost missing symbol name." });
  }

  if (!fs.existsSync(absPath)) {
    return err({ kind: "stale", message: `File ${ghost.path} no longer exists.` });
  }

  const exportDecl = findExportDeclaration(ghost.path, originalText, symbol);
  if (!exportDecl) {
    return err({ kind: "stale", message: `Export ${symbol} not found in ${ghost.path}.` });
  }

  let modifiedText = originalText;

  // Handle based on type
  if (exportDecl.type === "re-export") {
    // Rule 3d: export { x } - find and remove local declaration too
    const localInfo = findLocalDeclarationForExport(ghost.path, originalText, symbol);
    if (localInfo) {
      // Remove export specifier
      modifiedText = removeExportSpecifier(modifiedText, localInfo.exportStmt, exportDecl.node as ts.ExportSpecifier);

      // Check if local binding is used elsewhere
      const bindingName = localInfo.exportStmt.exportClause && ts.isNamedExports(localInfo.exportStmt.exportClause)
        ? localInfo.exportStmt.exportClause.elements.find((e) => (e.propertyName ?? e.name).text === symbol)?.name.text
        : undefined;

      if (bindingName && !isIdentifierUsed(ghost.path, modifiedText, bindingName)) {
        // Remove local declaration
        const sf = ts.createSourceFile(ghost.path, modifiedText, ts.ScriptTarget.Latest, true, scriptKind(ghost.path));
        for (const stmt of sf.statements) {
          if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) {
              if (ts.isIdentifier(decl.name) && decl.name.text === bindingName) {
                modifiedText = removeRange(modifiedText, stmt.getFullStart(), stmt.getEnd());
                break;
              }
            }
          }
          if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === bindingName) {
            modifiedText = removeRange(modifiedText, stmt.getFullStart(), stmt.getEnd());
            break;
          }
          if (ts.isClassDeclaration(stmt) && stmt.name?.text === bindingName) {
            modifiedText = removeRange(modifiedText, stmt.getFullStart(), stmt.getEnd());
            break;
          }
        }
      }
    }
  } else if (exportDecl.type === "default") {
    // Rule 3c: export default
    modifiedText = removeRange(modifiedText, exportDecl.node.getFullStart(), exportDecl.node.getEnd());

    // Check for export default foo; - may need to remove foo too
    if (ts.isExportAssignment(exportDecl.node) && ts.isIdentifier(exportDecl.node.expression)) {
      const localName = exportDecl.node.expression.text;
      // Check if this identifier is used elsewhere in the file
      if (!isIdentifierUsed(ghost.path, modifiedText, localName)) {
        const sf = ts.createSourceFile(ghost.path, modifiedText, ts.ScriptTarget.Latest, true, scriptKind(ghost.path));
        for (const stmt of sf.statements) {
          if (ts.isVariableStatement(stmt)) {
            for (const decl of stmt.declarationList.declarations) {
              if (ts.isIdentifier(decl.name) && decl.name.text === localName) {
                modifiedText = removeRange(modifiedText, stmt.getFullStart(), stmt.getEnd());
                break;
              }
            }
          }
          if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === localName) {
            modifiedText = removeRange(modifiedText, stmt.getFullStart(), stmt.getEnd());
            break;
          }
          if (ts.isClassDeclaration(stmt) && stmt.name?.text === localName) {
            modifiedText = removeRange(modifiedText, stmt.getFullStart(), stmt.getEnd());
            break;
          }
        }
      }
    }
  } else if (exportDecl.type === "const" && ts.isVariableStatement(exportDecl.node)) {
    // Rule 3b: export const
    modifiedText = removeRange(modifiedText, exportDecl.node.getFullStart(), exportDecl.node.getEnd());
  } else {
    // Rule 3a: function, class, interface, type, enum
    modifiedText = removeRange(modifiedText, exportDecl.node.getFullStart(), exportDecl.node.getEnd());
  }

  modifiedText = collapseBlankLines(modifiedText);

  // Rule 4: Remove unused imports in the same file
  const parsed = parseModule(ghost.path, modifiedText);
  const importsToRemove: number[] = [];

  for (let i = 0; i < parsed.imports.length; i++) {
    const imp = parsed.imports[i];
    if (!imp || imp.names === "*" || imp.names.length === 0) continue;

    for (const name of imp.names) {
      if (!isIdentifierUsed(ghost.path, modifiedText, name)) {
        importsToRemove.push(i);
        break;
      }
    }
  }

  if (importsToRemove.length > 0) {
    modifiedText = removeImportsFromText(ghost.path, modifiedText, importsToRemove);
  }

  // Check if anything changed
  const isOnlyWhitespace = modifiedText.trim().length === 0;
  if (modifiedText === originalText && !isOnlyWhitespace) {
    return err({ kind: "stale", message: "No changes would be made to the repository." });
  }

  // Rule 5: Clean up re-exports in OTHER files
  const collected = await collectSourceFiles(dir);
  if (!collected.ok) {
    return err({ kind: "unsupported", message: collected.error.message });
  }

  const allFiles = collected.value;
  const files: PatchFile[] = [{
    path: ghost.path,
    before: originalText,
    after: modifiedText,
  }];

  const normalizedPath = ghost.path.replace(/^\.\//, "").replace(/\.ts$/, "").replace(/\.tsx$/, "");

  for (const otherFile of allFiles) {
    if (otherFile === ghost.path) continue;

    const otherAbs = path.join(dir, otherFile);
    let otherText = readFile(otherAbs);
    let modified = false;

    const parsedOther = parseModule(otherFile, otherText);
    const sfOther = ts.createSourceFile(otherFile, otherText, ts.ScriptTarget.Latest, true, scriptKind(otherFile));

    // Remove re-exports
    for (const stmt of sfOther.statements) {
      if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier) {
        const spec = getStringLiteral(stmt.moduleSpecifier);
        if (spec) {
          const resolved = resolveSpecifier(otherFile, spec).replace(/\.ts$/, "").replace(/\.tsx$/, "");
          if (resolved === normalizedPath) {
            if (!stmt.exportClause) {
              otherText = removeRange(otherText, stmt.getFullStart(), stmt.getEnd());
              modified = true;
            } else if (ts.isNamespaceExport(stmt.exportClause)) {
              otherText = removeRange(otherText, stmt.getFullStart(), stmt.getEnd());
              modified = true;
            } else if (ts.isNamedExports(stmt.exportClause)) {
              const elements = stmt.exportClause.elements;
              for (const el of elements) {
                const localName = (el.propertyName ?? el.name).text;
                if (localName === symbol) {
                  if (elements.length === 1) {
                    otherText = removeRange(otherText, stmt.getFullStart(), stmt.getEnd());
                  } else {
                    let start = el.getFullStart();
                    let end = el.getEnd();
                    while (end < otherText.length && (otherText[end] === "," || otherText[end] === " ")) end++;
                    while (start > 0 && (otherText[start - 1] === "," || otherText[start - 1] === " ")) start--;
                    otherText = removeRange(otherText, start, end);
                  }
                  modified = true;
                  break;
                }
              }
            }
          }
        }
      }

      // Handle local re-exports (export { x } without from)
      if (ts.isExportDeclaration(stmt) && !stmt.moduleSpecifier && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          const localName = (el.propertyName ?? el.name).text;
          if (localName === symbol) {
            if (stmt.exportClause.elements.length === 1) {
              otherText = removeRange(otherText, stmt.getFullStart(), stmt.getEnd());
            } else {
              let start = el.getFullStart();
              let end = el.getEnd();
              while (end < otherText.length && (otherText[end] === "," || otherText[end] === " ")) end++;
              while (start > 0 && (otherText[start - 1] === "," || otherText[start - 1] === " ")) start--;
              otherText = removeRange(otherText, start, end);
            }
            modified = true;
            break;
          }
        }
      }
    }

    // Remove imports of the symbol
    const importIndices: number[] = [];
    for (let i = 0; i < parsedOther.imports.length; i++) {
      const imp = parsedOther.imports[i];
      if (!imp || imp.names === "*" || imp.names.length === 0) continue;

      const resolved = resolveSpecifier(otherFile, imp.specifier).replace(/\.ts$/, "").replace(/\.tsx$/, "");
      if (resolved === normalizedPath && Array.isArray(imp.names) && imp.names.includes(symbol)) {
        importIndices.push(i);
      }
    }

    if (importIndices.length > 0) {
      otherText = removeImportsFromText(otherFile, otherText, importIndices);
      modified = true;
    }

    if (modified) {
      otherText = collapseBlankLines(otherText);
      files.push({
        path: otherFile,
        before: readFile(otherAbs),
        after: otherText,
      });
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const diff = buildDiff(files);

  const summary = symbol === "default"
    ? `Remove unused default export from ${ghost.path}`
    : `Remove unused export \`${symbol}\` from ${ghost.path}`;

  return ok({ files, diff, summary });
}