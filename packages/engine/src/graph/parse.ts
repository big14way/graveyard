import * as ts from "typescript";

export interface ExportInfo {
  name: string; // 'default' for default
  line: number;
  startLine: number;
  endLine: number;
  isReExport: boolean;
  isTypeOnly: boolean;
}

export interface ImportInfo {
  specifier: string;
  names: string[] | "*";
  typeOnly: boolean;
}

export interface ParsedModule {
  exports: ExportInfo[];
  imports: ImportInfo[];
  dynamicNonLiteral: boolean;
  stringLiterals: Set<string>;
  generated: boolean;
  hasReferenceDirective: boolean;
}

/**
 * Check if the file appears to be generated.
 */
function isGenerated(text: string): boolean {
  const lines = text.split("\n").slice(0, 5);
  const header = lines.join("\n").toLowerCase();
  return header.includes("@generated") || header.includes("do not edit");
}

/**
 * Extract all string literals from a source file.
 */
function extractStringLiterals(sourceFile: ts.SourceFile): Set<string> {
  const literals = new Set<string>();
  
  function visit(node: ts.Node) {
    if (ts.isStringLiteral(node)) {
      literals.add(node.text);
    }
    ts.forEachChild(node, visit);
  }
  
  visit(sourceFile);
  return literals;
}

/**
 * Parse a module file and extract exports and imports.
 */
export function parseModule(filePath: string, text: string): ParsedModule {
  const sourceFile = ts.createSourceFile(
    filePath,
    text,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS,
  );

  const exports: ExportInfo[] = [];
  const imports: ImportInfo[] = [];
  let dynamicNonLiteral = false;
  const stringLiterals = extractStringLiterals(sourceFile);
  const generated = isGenerated(text);
  let hasReferenceDirective = false;

  // Check for reference directives - look for /// <reference> comments in the source
  const fullText = sourceFile.getFullText();
  if (fullText.includes("/// <reference")) {
    hasReferenceDirective = true;
  }

  // Get line numbers - safely
  const getLine = (pos: number): number => {
    try {
      return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
    } catch {
      return 1;
    }
  };
  
  const getLineRange = (node: ts.Node): { startLine: number; endLine: number } => {
    try {
      const start = node.getStart(sourceFile);
      const end = node.getEnd();
      return {
        startLine: start !== undefined ? getLine(start) : 1,
        endLine: getLine(end),
      };
    } catch {
      return { startLine: 1, endLine: 1 };
    }
  };

  // Helper to check if node has export modifier
  const hasExportModifier = (node: ts.Node): boolean => {
    if ("modifiers" in node) {
      const modifiers = (node as ts.Declaration).modifiers;
      return modifiers?.some((m: ts.Modifier) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false;
    }
    return false;
  };

  // Visit all nodes in the source file
  function visit(node: ts.Node) {
    try {
      // Handle export declarations
      if (ts.isExportDeclaration(node)) {
        const lineRange = getLineRange(node);
        
        if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
          const specifier = node.moduleSpecifier.text;
          
          if (node.exportClause && ts.isNamedExports(node.exportClause)) {
            // export { a, b } from 'module'
            for (const spec of node.exportClause.elements) {
              exports.push({
                name: spec.name.text,
                line: lineRange.startLine,
                startLine: lineRange.startLine,
                endLine: lineRange.endLine,
                isReExport: true,
                isTypeOnly: false,
              });
            }
            imports.push({
              specifier,
              names: node.exportClause.elements.map((s) => s.name.text),
              typeOnly: false,
            });
          } else if (!node.exportClause) {
            // export * from 'module'
            exports.push({
              name: "*",
              line: lineRange.startLine,
              startLine: lineRange.startLine,
              endLine: lineRange.endLine,
              isReExport: true,
              isTypeOnly: false,
            });
            imports.push({
              specifier,
              names: "*",
              typeOnly: false,
            });
          } else if (ts.isNamespaceExport(node.exportClause)) {
            // export * as ns from 'module'
            exports.push({
              name: node.exportClause.name.text,
              line: lineRange.startLine,
              startLine: lineRange.startLine,
              endLine: lineRange.endLine,
              isReExport: true,
              isTypeOnly: false,
            });
            imports.push({
              specifier,
              names: "*",
              typeOnly: false,
            });
          }
        } else if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          // export { a, b }
          for (const spec of node.exportClause.elements) {
            const exportedName = spec.name.text;
            const lineRange = getLineRange(spec);
            exports.push({
              name: exportedName,
              line: lineRange.startLine,
              startLine: lineRange.startLine,
              endLine: lineRange.endLine,
              isReExport: false,
              isTypeOnly: node.isTypeOnly,
            });
          }
        }
      }

      // Handle export default / export =
      if (ts.isExportAssignment(node)) {
        const lineRange = getLineRange(node);
        // Check if this is a function or class being exported as default
        if (node.expression && ts.isFunctionDeclaration(node.expression) && node.expression.name) {
          exports.push({
            name: node.expression.name.text,
            line: lineRange.startLine,
            startLine: lineRange.startLine,
            endLine: lineRange.endLine,
            isReExport: false,
            isTypeOnly: false,
          });
        } else if (node.expression && ts.isClassDeclaration(node.expression) && node.expression.name) {
          exports.push({
            name: node.expression.name.text,
            line: lineRange.startLine,
            startLine: lineRange.startLine,
            endLine: lineRange.endLine,
            isReExport: false,
            isTypeOnly: false,
          });
        } else {
          exports.push({
            name: "default",
            line: lineRange.startLine,
            startLine: lineRange.startLine,
            endLine: lineRange.endLine,
            isReExport: false,
            isTypeOnly: false,
          });
        }
      }

      // Handle function exports
      if (ts.isFunctionDeclaration(node) && node.name && hasExportModifier(node)) {
        const lineRange = getLineRange(node);
        exports.push({
          name: node.name.text,
          line: lineRange.startLine,
          startLine: lineRange.startLine,
          endLine: lineRange.endLine,
          isReExport: false,
          isTypeOnly: false,
        });
      }

      // Handle class exports
      if (ts.isClassDeclaration(node) && node.name && hasExportModifier(node)) {
        const lineRange = getLineRange(node);
        exports.push({
          name: node.name.text,
          line: lineRange.startLine,
          startLine: lineRange.startLine,
          endLine: lineRange.endLine,
          isReExport: false,
          isTypeOnly: false,
        });
      }

      // Handle const/let/var exports
      if (ts.isVariableStatement(node)) {
        const lineRange = getLineRange(node);
        for (const decl of node.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && hasExportModifier(decl)) {
            exports.push({
              name: decl.name.text,
              line: lineRange.startLine,
              startLine: lineRange.startLine,
              endLine: lineRange.endLine,
              isReExport: false,
              isTypeOnly: false,
            });
          }
        }
      }

      // Handle interface exports
      if (ts.isInterfaceDeclaration(node) && hasExportModifier(node)) {
        const lineRange = getLineRange(node);
        exports.push({
          name: node.name.text,
          line: lineRange.startLine,
          startLine: lineRange.startLine,
          endLine: lineRange.endLine,
          isReExport: false,
          isTypeOnly: true,
        });
      }

      // Handle type exports
      if (ts.isTypeAliasDeclaration(node) && hasExportModifier(node)) {
        const lineRange = getLineRange(node);
        exports.push({
          name: node.name.text,
          line: lineRange.startLine,
          startLine: lineRange.startLine,
          endLine: lineRange.endLine,
          isReExport: false,
          isTypeOnly: true,
        });
      }

      // Handle enum exports
      if (ts.isEnumDeclaration(node) && hasExportModifier(node)) {
        const lineRange = getLineRange(node);
        exports.push({
          name: node.name.text,
          line: lineRange.startLine,
          startLine: lineRange.startLine,
          endLine: lineRange.endLine,
          isReExport: false,
          isTypeOnly: false,
        });
      }

      // Handle import declarations
      if (ts.isImportDeclaration(node)) {
        const lineRange = getLineRange(node);
        
        if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) {
          ts.forEachChild(node, visit);
          return;
        }

        const specifier = node.moduleSpecifier.text;
        // Check for type-only import (has 'type' keyword)
        const typeOnly = node.importClause?.isTypeOnly ?? false;

        if (node.importClause) {
          if (node.importClause.namedBindings) {
            if (ts.isNamedImports(node.importClause.namedBindings)) {
              // import { a, b } from 'module'
              const names = node.importClause.namedBindings.elements.map((e) =>
                e.propertyName ? e.propertyName.text : e.name.text
              );
              imports.push({ specifier, names, typeOnly });
            } else if (ts.isNamespaceImport(node.importClause.namedBindings)) {
              // import * as ns from 'module'
              imports.push({ specifier, names: "*", typeOnly });
            }
          } else if (node.importClause.name) {
            // import default from 'module'
            imports.push({ specifier, names: [node.importClause.name.text], typeOnly });
          }
        } else {
          // import 'module' (side-effect import)
          imports.push({ specifier, names: [], typeOnly });
        }
      }

      // Handle require() calls
      if (ts.isCallExpression(node)) {
        const fn = node.expression.getText(sourceFile);
        if (fn === "require" && node.arguments.length > 0) {
          const arg = node.arguments[0];
          if (ts.isStringLiteral(arg)) {
            // require('module')
            imports.push({
              specifier: arg.text,
              names: "*",
              typeOnly: false,
            });
          } else {
            // require(variable) - non-literal
            dynamicNonLiteral = true;
          }
        }
      }
    } catch {
      // Skip nodes that cause errors
    }
    
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);

  return {
    exports,
    imports,
    dynamicNonLiteral,
    stringLiterals,
    generated,
    hasReferenceDirective,
  };
}