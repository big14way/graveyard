import ts from "typescript";

export interface ExportInfo {
  /** Exported name; `default` for the default export. */
  name: string;
  /** Name of the local binding behind the export, when there is one. */
  localName?: string;
  /** 1-based line of the declaration. */
  line: number;
  /** Lines the declaration occupies, including its doc comment. */
  deadLines: number;
  /** Set for re-exports: where the binding really comes from (`name` is `*` for a whole namespace). */
  from?: { specifier: string; name: string };
  /** The local binding is referenced elsewhere in this file, so the code is not dead. */
  locallyReferenced: boolean;
  /** A decorator is applied, so a framework may use the declaration reflectively. */
  decorated: boolean;
  /** Marked `@public` or `@api` in its doc comment. */
  publicTag: boolean;
}

export type ImportKind = "static" | "dynamic" | "require" | "reference" | "type";

export interface ImportInfo {
  specifier: string;
  /** Imported names; `*` when every export of the target must be treated as used. */
  names: string[] | "*";
  kind: ImportKind;
}

export interface ParsedModule {
  exports: ExportInfo[];
  /** Specifiers of `export * from "..."`. */
  starReExports: string[];
  imports: ImportInfo[];
  /** Non-literal `import()` / `require()` calls; `prefix` is the static relative path prefix, if any. */
  dynamicLoads: Array<{ prefix?: string }>;
  /** Path-like values built in code (`./x`, `path.join(__dirname, "x")`), relative to this file. */
  pathRefs: string[];
  /** Glob patterns handed to `import.meta.glob`, relative to this file. */
  globs: string[];
  /** Directories handed to `require.context`, relative to this file. */
  contextDirs: string[];
  /** String literals that are not module specifiers. */
  strings: string[];
  /** Uses `module.exports` / `exports.x` / `export =`: individual exports are not tracked. */
  isCommonJs: boolean;
  hasParseErrors: boolean;
  /** Carries a generated-code header (`@generated`, `DO NOT EDIT`). */
  generated: boolean;
  /** Starts with `#!`: an executable script. */
  shebang: boolean;
  lineCount: number;
}

const MAX_STRING = 300;

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (/\.[cm]?ts$/.test(file)) return ts.ScriptKind.TS;
  if (/\.jsx?$/.test(file)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((m) => m.kind === kind) ?? false);
}

function boundNames(name: ts.BindingName, out: string[]): void {
  if (ts.isIdentifier(name)) out.push(name.text);
  else {
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) boundNames(element.name, out);
    }
  }
}

function literalText(node: ts.Node | undefined): string | undefined {
  if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) return node.text;
  return undefined;
}

function isDirnameAnchor(node: ts.Node): boolean {
  if (ts.isIdentifier(node)) return node.text === "__dirname";
  return ts.isPropertyAccessExpression(node) && isImportMeta(node.expression) && node.name.text === "dirname";
}

/** Leading string-literal arguments of `path.join(__dirname, "a", "b", ...)`, if the call has that shape. */
function dirnameJoinParts(node: ts.Node): string[] | undefined {
  if (!ts.isCallExpression(node)) return undefined;
  const callee = node.expression;
  const fn = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
  const first = node.arguments[0];
  if ((fn !== "join" && fn !== "resolve") || !first || !isDirnameAnchor(first)) return undefined;
  const parts: string[] = [];
  for (const argument of node.arguments.slice(1)) {
    const value = literalText(argument);
    if (value === undefined) break;
    parts.push(value);
  }
  return parts;
}

/**
 * The static text a dynamic specifier starts with, relative to the file:
 * "./locales/" for `./locales/${lang}.js`, `${__dirname}/locales/${lang}` or `path.join(__dirname, "locales", lang)`.
 */
function staticPrefix(node: ts.Node): string | undefined {
  if (ts.isTemplateExpression(node)) {
    const firstSpan = node.templateSpans[0];
    if (node.head.text === "" && firstSpan && isDirnameAnchor(firstSpan.expression)) return `.${firstSpan.literal.text}`;
    return node.head.text;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    if (isDirnameAnchor(node.left)) {
      const right = literalText(node.right);
      return right === undefined ? undefined : `.${right}`;
    }
    const left = literalText(node.left) ?? staticPrefix(node.left);
    return left;
  }
  if (ts.isParenthesizedExpression(node)) return staticPrefix(node.expression);
  const parts = dirnameJoinParts(node);
  if (parts !== undefined && parts.length > 0) return `./${parts.join("/")}/`;
  return undefined;
}

function isImportMeta(node: ts.Node): boolean {
  return ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;
}

/** True for identifiers that name a member or property rather than refer to a binding. */
function isNonReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isQualifiedName(parent)) return parent.right === node;
  if (ts.isPropertyAssignment(parent)) return parent.name === node;
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  if (ts.isExportSpecifier(parent) || ts.isImportSpecifier(parent)) return true;
  if (ts.isJsxAttribute(parent)) return parent.name === node;
  if (
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name === node;
  }
  if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return parent.label === node;
  return false;
}

interface PendingExport {
  name: string;
  localName?: string;
  /** Nodes that make up the declaration (overloads, a const plus a type of the same name). */
  nodes: ts.Node[];
  /** Export specifiers / `export default x` statements that only mention the binding. */
  mentions: ts.Node[];
  from?: { specifier: string; name: string };
}

/**
 * Parse one module without a type checker and record everything the import graph needs:
 * exports, imports, re-exports, dynamic loading and path-like strings.
 */
export function parseModule(file: string, text: string): ParsedModule {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const parseDiagnostics = (sf as unknown as { parseDiagnostics?: readonly unknown[] }).parseDiagnostics;

  const imports: ImportInfo[] = [];
  const starReExports: string[] = [];
  const dynamicLoads: Array<{ prefix?: string }> = [];
  const pathRefs: string[] = [];
  const globs: string[] = [];
  const contextDirs: string[] = [];
  const strings: string[] = [];
  let isCommonJs = false;

  const localDecls = new Map<string, ts.Node[]>();
  const importBindings = new Map<string, { specifier: string; name: string }>();
  const pending = new Map<string, PendingExport>();

  const declare = (name: string, node: ts.Node): void => {
    const bucket = localDecls.get(name);
    if (bucket) bucket.push(node);
    else localDecls.set(name, [node]);
  };
  const exportAs = (name: string, patch: Partial<PendingExport>): void => {
    const existing = pending.get(name);
    if (existing) {
      existing.localName ??= patch.localName;
      existing.from ??= patch.from;
      existing.mentions.push(...(patch.mentions ?? []));
      existing.nodes.push(...(patch.nodes ?? []));
    } else {
      pending.set(name, { name, nodes: [], mentions: [], ...patch });
    }
  };

  // Pass 1: top-level declarations, imports and exports.
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const specifier = literalText(stmt.moduleSpecifier);
      if (specifier === undefined) continue;
      const clause = stmt.importClause;
      const names: string[] = [];
      let star = false;
      if (clause?.name) {
        names.push("default");
        importBindings.set(clause.name.text, { specifier, name: "default" });
      }
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) {
        star = true;
        importBindings.set(bindings.name.text, { specifier, name: "*" });
      } else if (bindings) {
        for (const element of bindings.elements) {
          const imported = (element.propertyName ?? element.name).text;
          names.push(imported);
          importBindings.set(element.name.text, { specifier, name: imported });
        }
      }
      imports.push({ specifier, names: star ? "*" : names, kind: "static" });
    } else if (ts.isImportEqualsDeclaration(stmt)) {
      if (ts.isExternalModuleReference(stmt.moduleReference)) {
        const specifier = literalText(stmt.moduleReference.expression);
        if (specifier !== undefined) {
          imports.push({ specifier, names: "*", kind: "require" });
          importBindings.set(stmt.name.text, { specifier, name: "*" });
        }
      }
    } else if (ts.isExportDeclaration(stmt)) {
      const specifier = literalText(stmt.moduleSpecifier);
      const clause = stmt.exportClause;
      if (specifier !== undefined) {
        if (!clause) starReExports.push(specifier);
        else if (ts.isNamespaceExport(clause)) {
          exportAs(clause.name.text, { from: { specifier, name: "*" }, mentions: [stmt] });
        } else {
          for (const element of clause.elements) {
            exportAs(element.name.text, {
              from: { specifier, name: (element.propertyName ?? element.name).text },
              mentions: [element],
            });
          }
        }
      } else if (clause && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          exportAs(element.name.text, {
            localName: (element.propertyName ?? element.name).text,
            mentions: [element],
          });
        }
      }
    } else if (ts.isExportAssignment(stmt)) {
      if (stmt.isExportEquals) isCommonJs = true;
      else if (ts.isIdentifier(stmt.expression)) {
        exportAs("default", { localName: stmt.expression.text, mentions: [stmt] });
      } else {
        exportAs("default", { nodes: [stmt] });
      }
    } else if (
      ts.isFunctionDeclaration(stmt) ||
      ts.isClassDeclaration(stmt) ||
      ts.isInterfaceDeclaration(stmt) ||
      ts.isTypeAliasDeclaration(stmt) ||
      ts.isEnumDeclaration(stmt) ||
      ts.isModuleDeclaration(stmt)
    ) {
      const exported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
      const isDefault = hasModifier(stmt, ts.SyntaxKind.DefaultKeyword);
      const name = stmt.name && ts.isIdentifier(stmt.name) ? stmt.name.text : undefined;
      if (name === "global" && ts.isModuleDeclaration(stmt)) continue;
      if (name !== undefined) declare(name, stmt);
      if (exported && isDefault) exportAs("default", name === undefined ? { nodes: [stmt] } : { localName: name });
      else if (exported && name !== undefined) exportAs(name, { localName: name });
    } else if (ts.isVariableStatement(stmt)) {
      const exported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
      const declarations = stmt.declarationList.declarations;
      for (const declaration of declarations) {
        const names: string[] = [];
        boundNames(declaration.name, names);
        const span = declarations.length === 1 ? stmt : declaration;
        for (const name of names) {
          declare(name, span);
          if (exported) exportAs(name, { localName: name });
        }
      }
    }
  }

  // Pass 2: every node. References to local bindings, dynamic loading, strings.
  const interesting = new Set<string>();
  for (const p of pending.values()) if (p.localName !== undefined) interesting.add(p.localName);
  const references = new Map<string, number[]>();

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      if (interesting.has(node.text) && !isNonReference(node)) {
        const bucket = references.get(node.text);
        if (bucket) bucket.push(node.getStart(sf));
        else references.set(node.text, [node.getStart(sf)]);
      }
      if (node.text === "exports" && ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node) {
        const grand = node.parent.parent;
        if (ts.isBinaryExpression(grand) && grand.left === node.parent) isCommonJs = true;
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "module" && node.name.text === "exports") {
        isCommonJs = true;
      }
    } else if (ts.isCallExpression(node)) {
      visitCall(node);
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      const specifier = ts.isLiteralTypeNode(argument) ? literalText(argument.literal) : undefined;
      if (specifier !== undefined) imports.push({ specifier, names: "*", kind: "type" });
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      visitString(node);
    }
    ts.forEachChild(node, visit);
  };

  const visitCall = (node: ts.CallExpression): void => {
    const callee = node.expression;
    const first = node.arguments[0];
    const firstText = literalText(first);
    const load = (kind: ImportKind): void => {
      if (firstText !== undefined) imports.push({ specifier: firstText, names: "*", kind });
      else if (first) {
        const prefix = staticPrefix(first);
        dynamicLoads.push(prefix !== undefined && /^\.{1,2}\/./.test(prefix) ? { prefix } : {});
      }
    };
    if (callee.kind === ts.SyntaxKind.ImportKeyword) {
      load("dynamic");
    } else if (ts.isIdentifier(callee) && callee.text === "require") {
      load("require");
    } else if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text;
      const target = callee.expression;
      if (ts.isIdentifier(target) && target.text === "require" && method === "resolve") {
        load("require");
      } else if (ts.isIdentifier(target) && target.text === "require" && method === "context") {
        if (firstText !== undefined) contextDirs.push(firstText);
        else dynamicLoads.push({});
      } else if (isImportMeta(target) && (method === "glob" || method === "globEager")) {
        const patterns = first && ts.isArrayLiteralExpression(first) ? first.elements : first ? [first] : [];
        for (const pattern of patterns) {
          const value = literalText(pattern);
          if (value !== undefined) globs.push(value);
          else dynamicLoads.push({});
        }
      }
    }
    // path.join(__dirname, "a", "b") and friends: a path relative to this file.
    const parts = dirnameJoinParts(node);
    if (parts !== undefined && parts.length > 0) pathRefs.push(`./${parts.join("/")}`);
  };

  const visitString = (node: ts.StringLiteral | ts.NoSubstitutionTemplateLiteral): void => {
    const parent = node.parent;
    if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)) return;
    if (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) return;
    if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
      const callee = parent.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword) return;
      if (ts.isIdentifier(callee) && callee.text === "require") return;
    }
    const value = node.text;
    if (value.length === 0 || value.length > MAX_STRING) return;
    strings.push(value);
    if (/^\.{1,2}\//.test(value) && !/[*\s]/.test(value)) pathRefs.push(value);
  };

  visit(sf);

  // JSDoc `import("./x")` types live in comments, which the walk above does not see.
  for (const match of text.matchAll(/\bimport\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
    const specifier = match[2];
    if (specifier !== undefined && !imports.some((i) => i.specifier === specifier && i.names === "*")) {
      imports.push({ specifier, names: "*", kind: "type" });
    }
  }
  for (const reference of sf.referencedFiles) {
    const name = reference.fileName;
    imports.push({ specifier: name.startsWith(".") ? name : `./${name}`, names: "*", kind: "reference" });
  }

  const lineOf = (pos: number): number => sf.getLineAndCharacterOfPosition(pos).line + 1;
  // A binding can be exported under several names; none of those mentions is a real use of it.
  const mentionsByLocal = new Map<string, Array<{ start: number; end: number }>>();
  for (const p of pending.values()) {
    if (p.localName === undefined) continue;
    const bucket = mentionsByLocal.get(p.localName) ?? [];
    for (const n of p.mentions) bucket.push({ start: n.getStart(sf), end: n.getEnd() });
    mentionsByLocal.set(p.localName, bucket);
  }
  const exports: ExportInfo[] = [];
  for (const p of pending.values()) {
    let from = p.from;
    let nodes = p.nodes;
    if (!from && p.localName !== undefined) {
      const binding = importBindings.get(p.localName);
      if (binding) from = binding;
      else nodes = [...nodes, ...(localDecls.get(p.localName) ?? [])];
    }
    const spans = (nodes.length > 0 ? nodes : p.mentions).map((n) => ({ start: n.getStart(sf, true), end: n.getEnd(), node: n }));
    const mentionSpans = p.localName === undefined ? [] : (mentionsByLocal.get(p.localName) ?? []);
    const inside = (pos: number): boolean =>
      spans.some((s) => pos >= s.start && pos < s.end) || mentionSpans.some((s) => pos >= s.start && pos < s.end);
    const locallyReferenced =
      !from && p.localName !== undefined && (references.get(p.localName) ?? []).some((pos) => !inside(pos));

    const firstNode = spans[0]?.node;
    let deadLines = 0;
    for (const s of spans) deadLines += lineOf(s.end) - lineOf(s.start) + 1;
    const leading = firstNode ? text.slice(firstNode.getFullStart(), firstNode.getStart(sf)) : "";
    exports.push({
      name: p.name,
      ...(p.localName !== undefined ? { localName: p.localName } : {}),
      line: firstNode ? lineOf(firstNode.getStart(sf)) : 1,
      deadLines: Math.max(deadLines, 1),
      ...(from ? { from } : {}),
      locallyReferenced,
      decorated: nodes.some((n) => ts.canHaveDecorators(n) && (ts.getDecorators(n)?.length ?? 0) > 0),
      publicTag: /@(public|api)\b/.test(leading),
    });
  }

  const head = text.slice(0, 600);
  return {
    exports,
    starReExports,
    imports,
    dynamicLoads,
    pathRefs,
    globs,
    contextDirs,
    strings,
    isCommonJs,
    hasParseErrors: (parseDiagnostics?.length ?? 0) > 0,
    generated: /@generated\b|DO NOT (EDIT|MODIFY)|auto-?generated/i.test(head),
    shebang: text.startsWith("#!"),
    lineCount: text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0),
  };
}
