import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { err, ok } from "../findings/types.js";
import { collectSourceFiles } from "../graph/collect.js";
import { FileIndex, PackageIndex, loadPackages, resolvePackageEntries } from "../graph/packages.js";
import { parseModule } from "../graph/parse.js";
import { type Resolver, createResolver } from "../graph/resolve.js";
import type { BuildPatch, GhostFinding, Patch, PatchError, PatchFile } from "./types.js";

const MAX_SOURCE_BYTES = 1_000_000;
/** Marks "every export of this file" in the list of things a removal takes away. */
const WHOLE_FILE = "*";

interface Range {
  start: number;
  end: number;
}

/** Thrown inside this module only; `buildPatch` turns it into an `err` result. */
class Refusal extends Error {
  constructor(
    readonly kind: PatchError["kind"],
    message: string,
  ) {
    super(message);
  }
}

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (/\.[cm]?ts$/.test(file)) return ts.ScriptKind.TS;
  if (/\.jsx?$/.test(file)) return ts.ScriptKind.JSX;
  return ts.ScriptKind.JS;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((m) => m.kind === kind) ?? false);
}

function inRanges(pos: number, ranges: readonly Range[]): boolean {
  return ranges.some((r) => pos >= r.start && pos < r.end);
}

/** One source file and the character ranges to cut out of its original text. */
class FileEdit {
  readonly sf: ts.SourceFile;
  readonly ranges: Range[] = [];

  constructor(
    readonly file: string,
    readonly text: string,
  ) {
    this.sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  }

  remove(...ranges: Range[]): void {
    this.ranges.push(...ranges);
  }

  /** The text with every range removed. Lines outside the ranges are kept byte for byte. */
  result(): string {
    return applyRanges(this.text, this.ranges);
  }
}

function applyRanges(text: string, ranges: readonly Range[]): string {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Range[] = [];
  for (const r of sorted) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  if (merged.length === 0) return text;
  let out = "";
  let pos = 0;
  const cuts: number[] = [];
  for (const r of merged) {
    out += text.slice(pos, r.start);
    cuts.push(out.length);
    pos = r.end;
  }
  out += text.slice(pos);
  for (let i = cuts.length - 1; i >= 0; i--) out = tidyBlankLines(out, cuts[i] ?? 0);
  return /^\s*$/.test(out) ? "" : out;
}

/** Removing whole lines can leave two blank lines in a row, or one at the edge of the file: drop the extra one. */
function tidyBlankLines(text: string, cut: number): string {
  if (cut > 0 && text[cut - 1] !== "\n") return text;
  const before = text.slice(0, cut);
  const after = text.slice(cut);
  const blankAfter = /^(?:[ \t]*\r?\n)+/.exec(after)?.[0] ?? "";
  if (/^\s*$/.test(before)) return before + after.slice(blankAfter.length);
  const blankBefore = /\n[ \t]*\r?\n$/.test(before);
  if (/^\s*$/.test(after)) return blankBefore ? before.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1") : text;
  if (blankBefore && blankAfter !== "") return before + after.replace(/^[ \t]*\r?\n/, "");
  return text;
}

/** Comments that belong to the file rather than to the statement under them. */
function isFileLevelComment(text: string, comment: ts.CommentRange): boolean {
  const body = text.slice(comment.pos, comment.end);
  if (/^\/\/\/\s*</.test(body) || body.startsWith("/*!")) return true;
  if (/^\/[/*]\s*@ts-(?:check|nocheck)\b/.test(body)) return true;
  if (/^\/[/*]\s*eslint-(?:disable|enable|env)\b(?!-)/.test(body) || /^\/\*\s*globals?\b/.test(body)) return true;
  if (/@(?:license|preserve|copyright|file|fileoverview|module|packageDocumentation|flow|jsx|jsxImportSource)\b/i.test(body)) return true;
  if (/\b(?:copyright|spdx-license-identifier)\b/i.test(body)) return true;
  const firstInFile = /^(?:#![^\n]*\n)?\s*$/.test(text.slice(0, comment.pos));
  return firstInFile && !body.startsWith("/**");
}

/**
 * The range that removes a statement: its own lines, the doc or line comments directly above it
 * (no blank line between) and the rest of its last line.
 */
function statementRange(edit: FileEdit, node: ts.Node): Range {
  const { sf, text } = edit;
  let start = node.getStart(sf);
  const comments = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [];
  for (let i = comments.length - 1; i >= 0; i--) {
    const comment = comments[i];
    if (!comment) break;
    if (!/^[ \t]*(?:\r?\n)?[ \t]*$/.test(text.slice(comment.end, start))) break;
    if (isFileLevelComment(text, comment)) break;
    start = comment.pos;
  }
  let end = node.getEnd();
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const restOfLine = /[ \t]*(?:\/\/[^\n]*|\/\*[^\n]*?\*\/[ \t]*)?(?:\r?\n|$)/y;
  restOfLine.lastIndex = end;
  const tail = restOfLine.exec(text);
  if (/^[ \t]*$/.test(text.slice(lineStart, start)) && tail) return { start: lineStart, end: end + tail[0].length };
  while (text[end] === " " || text[end] === "\t") end++;
  return { start, end };
}

/** Ranges that remove some elements of a comma-separated list, each with exactly one comma. Not for removing all of them. */
function listRanges<T extends ts.Node>(edit: FileEdit, elements: readonly T[], gone: ReadonlySet<T>): Range[] {
  const out: Range[] = [];
  let i = 0;
  while (i < elements.length) {
    const first = elements[i];
    if (!first || !gone.has(first)) {
      i++;
      continue;
    }
    let j = i;
    for (let next = elements[j + 1]; next && gone.has(next); next = elements[j + 1]) j++;
    const following = elements[j + 1];
    const previous = elements[i - 1];
    const last = elements[j] ?? first;
    if (following) out.push({ start: first.getStart(edit.sf), end: following.getStart(edit.sf) });
    else if (previous) out.push({ start: previous.getEnd(), end: last.getEnd() });
    i = j + 1;
  }
  return out;
}

/** Is this identifier a use of a binding in scope (rather than a property name, a label or part of an import)? */
function isReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name !== node;
  if (ts.isQualifiedName(parent)) return parent.right !== node;
  if (ts.isPropertyAssignment(parent)) return parent.name !== node;
  if (ts.isBindingElement(parent)) return parent.propertyName !== node;
  if (ts.isJsxAttribute(parent)) return parent.name !== node;
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent) || ts.isNamespaceExport(parent))
    return false;
  if (ts.isImportEqualsDeclaration(parent)) return parent.name !== node;
  if (ts.isExportSpecifier(parent)) {
    return parent.parent.parent.moduleSpecifier === undefined && (parent.propertyName ?? parent.name) === node;
  }
  if (
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name !== node;
  }
  if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return parent.label !== node;
  return true;
}

/** Start positions of every reference to the given names. */
function referencePositions(sf: ts.SourceFile, names: ReadonlySet<string>): Map<string, number[]> {
  const found = new Map<string, number[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && names.has(node.text) && isReference(node)) {
      const bucket = found.get(node.text);
      if (bucket) bucket.push(node.getStart(sf));
      else found.set(node.text, [node.getStart(sf)]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function bindingNames(name: ts.BindingName, out: string[] = []): string[] {
  if (ts.isIdentifier(name)) out.push(name.text);
  else {
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) bindingNames(element.name, out);
    }
  }
  return out;
}

type NamedDeclaration =
  ts.FunctionDeclaration | ts.ClassDeclaration | ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration;

function isNamedDeclaration(node: ts.Node): node is NamedDeclaration {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node)
  );
}

/** What has to go to remove some declarations: whole statements, single declarators, single export specifiers. */
class Removal {
  readonly statements = new Set<ts.Statement>();
  readonly declarators = new Map<ts.VariableStatement, Set<ts.VariableDeclaration>>();
  readonly specifiers = new Map<ts.ExportDeclaration, Set<ts.ExportSpecifier>>();

  declarator(statement: ts.VariableStatement, declaration: ts.VariableDeclaration): void {
    const bucket = this.declarators.get(statement);
    if (bucket) bucket.add(declaration);
    else this.declarators.set(statement, new Set([declaration]));
  }

  specifier(statement: ts.ExportDeclaration, element: ts.ExportSpecifier): void {
    const bucket = this.specifiers.get(statement);
    if (bucket) bucket.add(element);
    else this.specifiers.set(statement, new Set([element]));
  }

  get empty(): boolean {
    return this.statements.size === 0 && this.declarators.size === 0 && this.specifiers.size === 0;
  }

  ranges(edit: FileEdit): Range[] {
    const out: Range[] = [];
    for (const statement of this.statements) out.push(statementRange(edit, statement));
    for (const [statement, gone] of this.declarators) {
      const all = statement.declarationList.declarations;
      if (gone.size === all.length) out.push(statementRange(edit, statement));
      else out.push(...listRanges(edit, all, gone));
    }
    for (const [statement, gone] of this.specifiers) {
      const all = statement.exportClause && ts.isNamedExports(statement.exportClause) ? statement.exportClause.elements : undefined;
      if (!all) continue;
      if (gone.size === all.length) out.push(statementRange(edit, statement));
      else out.push(...listRanges(edit, all, gone));
    }
    return out;
  }
}

/** Top-level declarations of a local binding that are not exported where they are declared. */
function localDeclarations(sf: ts.SourceFile, name: string): Removal | undefined {
  const removal = new Removal();
  for (const statement of sf.statements) {
    if (isNamedDeclaration(statement) && statement.name?.text === name) {
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) return undefined;
      removal.statements.add(statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!bindingNames(declaration.name).includes(name)) continue;
        if (!ts.isIdentifier(declaration.name) || hasModifier(statement, ts.SyntaxKind.ExportKeyword)) return undefined;
        removal.declarator(statement, declaration);
      }
    }
  }
  return removal.empty ? undefined : removal;
}

/** Rule 3: the ranges that remove the export `symbol` from its own file. */
function removeExport(edit: FileEdit, symbol: string): Range[] {
  const { sf } = edit;
  const removal = new Removal();
  const declared = new Set<string>();
  let local: string | undefined;

  for (const statement of sf.statements) {
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
    if (symbol === "default") {
      if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
        removal.statements.add(statement);
        if (ts.isIdentifier(statement.expression)) local = statement.expression.text;
      } else if (exported && isDefault && isNamedDeclaration(statement)) {
        removal.statements.add(statement);
        if (statement.name) declared.add(statement.name.text);
      }
    } else if (exported && !isDefault) {
      if (isNamedDeclaration(statement) && statement.name?.text === symbol) {
        removal.statements.add(statement);
        declared.add(symbol);
      } else if ((ts.isModuleDeclaration(statement) || ts.isImportEqualsDeclaration(statement)) && statement.name.text === symbol) {
        throw new Refusal("unsupported", `\`${symbol}\` is a namespace or an import alias, which Graveyard does not remove.`);
      } else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (!bindingNames(declaration.name).includes(symbol)) continue;
          if (!ts.isIdentifier(declaration.name)) {
            throw new Refusal("unsupported", `\`${symbol}\` is declared by destructuring, which cannot be removed on its own.`);
          }
          removal.declarator(statement, declaration);
          declared.add(symbol);
        }
      }
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause) {
      if (ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          if (element.name.text !== symbol) continue;
          removal.specifier(statement, element);
          if (!statement.moduleSpecifier) local = (element.propertyName ?? element.name).text;
        }
      } else if (statement.exportClause.name.text === symbol) {
        removal.statements.add(statement);
      }
    }
  }
  if (removal.empty) throw new Refusal("stale", `The export \`${symbol}\` is no longer in ${edit.file}.`);

  let ranges = removal.ranges(edit);
  const names = new Set(declared);
  if (local !== undefined) names.add(local);
  const references = referencePositions(sf, names);

  // `export { x }` and `export default x`: the declaration of x goes too, unless something else still uses it.
  if (local !== undefined && !declared.has(local)) {
    const declaration = localDeclarations(sf, local);
    if (declaration) {
      const candidate = [...ranges, ...declaration.ranges(edit)];
      if (!(references.get(local) ?? []).some((pos) => !inRanges(pos, candidate))) ranges = candidate;
    }
  }
  for (const name of declared) {
    if ((references.get(name) ?? []).some((pos) => !inRanges(pos, ranges))) {
      throw new Refusal("unsupported", `\`${name}\` is still referenced inside ${edit.file}, so it cannot be removed.`);
    }
  }
  return ranges;
}

/** Rule 4: imports of this file whose last use was inside the removed ranges. */
function removeOrphanedImports(edit: FileEdit, removed: readonly Range[]): Range[] {
  const { sf, text } = edit;
  const imports = sf.statements.filter(ts.isImportDeclaration).filter((s) => s.importClause !== undefined);
  if (imports.length === 0) return [];
  const names = new Set<string>();
  for (const statement of imports) {
    const clause = statement.importClause;
    if (clause?.name) names.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
    else if (bindings) for (const element of bindings.elements) names.add(element.name.text);
  }
  const references = referencePositions(sf, names);
  // In JavaScript a binding can also be used from a JSDoc type, which is not part of the syntax tree.
  const isJs = !/\.[cm]?tsx?$/.test(edit.file);
  const kept = isJs ? applyRanges(text, [...removed, ...imports.map((s) => ({ start: s.getStart(sf), end: s.getEnd() }))]) : "";
  const orphaned = (name: string): boolean => {
    const positions = references.get(name) ?? [];
    if (!positions.some((pos) => inRanges(pos, removed)) || positions.some((pos) => !inRanges(pos, removed))) return false;
    return !isJs || !new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`).test(kept);
  };

  const out: Range[] = [];
  for (const statement of imports) {
    const clause = statement.importClause;
    if (!clause) continue;
    const bindings = clause.namedBindings;
    const defaultGone = clause.name !== undefined && orphaned(clause.name.text);
    const defaultStays = clause.name !== undefined && !defaultGone;
    if (bindings && ts.isNamedImports(bindings)) {
      const gone = new Set(bindings.elements.filter((element) => orphaned(element.name.text)));
      const namedStay = gone.size < bindings.elements.length;
      if (!defaultGone && gone.size === 0) continue;
      if (!defaultStays && !namedStay) out.push(statementRange(edit, statement));
      else if (!namedStay && clause.name) out.push({ start: clause.name.getEnd(), end: bindings.getEnd() });
      else {
        if (defaultGone && clause.name) out.push({ start: clause.name.getStart(sf), end: bindings.getStart(sf) });
        out.push(...listRanges(edit, bindings.elements, gone));
      }
    } else if (bindings) {
      const namespaceGone = orphaned(bindings.name.text);
      if (!defaultGone && !namespaceGone) continue;
      if (!defaultStays && namespaceGone) out.push(statementRange(edit, statement));
      else if (namespaceGone && clause.name) out.push({ start: clause.name.getEnd(), end: bindings.getEnd() });
      else if (clause.name) out.push({ start: clause.name.getStart(sf), end: bindings.getStart(sf) });
    } else if (defaultGone) out.push(statementRange(edit, statement));
  }
  return out;
}

interface ReExport {
  edit: FileEdit;
  statement: ts.ExportDeclaration;
}

interface ImportUse {
  file: string;
  /** Imported names (`default` for a default import, none for a side-effect import); `*` for a namespace import. */
  names: Set<string> | "*";
}

/** Every `export ... from` and `import ... from` in the repository, keyed by the file it points at. */
function indexModuleLinks(dir: string, files: readonly string[], skip: string) {
  const index = new FileIndex([...files].sort());
  const packageList = loadPackages(dir);
  resolvePackageEntries(packageList, index);
  const resolve: Resolver = createResolver(dir, index, new PackageIndex(packageList));
  const reExports = new Map<string, ReExport[]>();
  const importers = new Map<string, ImportUse[]>();
  const push = <T>(map: Map<string, T[]>, key: string, value: T): void => {
    const bucket = map.get(key);
    if (bucket) bucket.push(value);
    else map.set(key, [value]);
  };

  for (const file of index.list) {
    if (file === skip) continue;
    let text: string;
    try {
      const abs = path.join(dir, file);
      if (fs.statSync(abs).size > MAX_SOURCE_BYTES) continue;
      text = fs.readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    if (!/\bfrom\b|\bimport\b/.test(text)) continue;
    const edit = new FileEdit(file, text);
    for (const statement of edit.sf.statements) {
      if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        for (const target of resolve(file, statement.moduleSpecifier.text).files) {
          if (target === file) continue;
          push(reExports, target, { edit, statement });
        }
      } else if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const clause = statement.importClause;
        const bindings = clause?.namedBindings;
        let names: Set<string> | "*" = new Set(clause?.name ? ["default"] : []);
        if (bindings && ts.isNamespaceImport(bindings)) names = "*";
        else if (bindings) for (const element of bindings.elements) names.add((element.propertyName ?? element.name).text);
        for (const target of resolve(file, statement.moduleSpecifier.text).files) {
          if (target !== file) push(importers, target, { file, names });
        }
      }
    }
  }
  return { reExports, importers };
}

/**
 * Rule 5: re-exports elsewhere that point at what was removed. Removing one takes a name away from
 * that file too, so the walk continues through chains of barrel files.
 */
function removeReExports(dir: string, files: readonly string[], ghost: GhostFinding, ghostText: string): Map<string, FileEdit> {
  const { reExports, importers } = indexModuleLinks(dir, files, ghost.path);
  const removals = new Map<FileEdit, Removal>();
  const removalFor = (edit: FileEdit): Removal => {
    let removal = removals.get(edit);
    if (!removal) {
      removal = new Removal();
      removals.set(edit, removal);
    }
    return removal;
  };
  /** Names a module exports with a declaration or an export list of its own (not through `export *`). */
  const ownExports = new Map<string, Set<string>>();
  const exportsOf = (file: string, text: string): Set<string> => {
    let names = ownExports.get(file);
    if (!names) {
      names = new Set(parseModule(file, text).exports.map((e) => e.name));
      ownExports.set(file, names);
    }
    return names;
  };

  const queue: Array<{ file: string; name: string }> = [
    { file: ghost.path, name: ghost.subtype === "file" ? WHOLE_FILE : (ghost.symbol ?? "") },
  ];
  const seen = new Set<string>();
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { file, name } = next;
    const key = `${file}\0${name}`;
    if (seen.has(key)) continue;
    seen.add(key);

    for (const use of importers.get(file) ?? []) {
      if (name === WHOLE_FILE || use.names === "*" || use.names.has(name)) {
        const what = name === WHOLE_FILE ? file : `\`${name}\` from ${file}`;
        throw new Refusal("stale", `${use.file} imports ${what}, so it is in use and will not be removed.`);
      }
    }
    for (const { edit, statement } of reExports.get(file) ?? []) {
      const clause = statement.exportClause;
      const removal = removalFor(edit);
      if (name === WHOLE_FILE) {
        removal.statements.add(statement);
        if (!clause) {
          const own = exportsOf(edit.file, edit.text);
          for (const lost of exportsOf(file, ghostText)) {
            if (lost !== "default" && !own.has(lost)) queue.push({ file: edit.file, name: lost });
          }
        } else if (ts.isNamedExports(clause)) {
          for (const element of clause.elements) queue.push({ file: edit.file, name: element.name.text });
        } else queue.push({ file: edit.file, name: clause.name.text });
      } else if (!clause) {
        if (name !== "default" && !exportsOf(edit.file, edit.text).has(name)) queue.push({ file: edit.file, name });
      } else if (ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          if ((element.propertyName ?? element.name).text !== name) continue;
          removal.specifier(statement, element);
          queue.push({ file: edit.file, name: element.name.text });
        }
      }
    }
  }

  const changed = new Map<string, FileEdit>();
  for (const [edit, removal] of removals) {
    if (removal.empty) continue;
    edit.remove(...removal.ranges(edit));
    changed.set(edit.file, edit);
  }
  return changed;
}

interface Line {
  /** The line with its terminator, so a missing newline at the end of the file counts as a difference. */
  text: string;
}

function toLines(text: string): Line[] {
  if (text === "") return [];
  const parts = text.split("\n");
  const closed = parts[parts.length - 1] === "";
  if (closed) parts.pop();
  return parts.map((part, i) => ({ text: i < parts.length - 1 || closed ? `${part}\n` : part }));
}

type Op = { kind: " " | "-" | "+"; text: string };

/** Line diff: common prefix and suffix first, longest common subsequence for what is left. */
function diffLines(before: Line[], after: Line[]): Op[] {
  let head = 0;
  while (head < before.length && head < after.length && before[head]?.text === after[head]?.text) head++;
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail]?.text === after[after.length - 1 - tail]?.text
  ) {
    tail++;
  }
  const a = before.slice(head, before.length - tail).map((l) => l.text);
  const b = after.slice(head, after.length - tail).map((l) => l.text);
  const ops: Op[] = before.slice(0, head).map((l) => ({ kind: " ", text: l.text }));

  if (a.length * b.length > 4_000_000) {
    for (const text of a) ops.push({ kind: "-", text });
    for (const text of b) ops.push({ kind: "+", text });
  } else {
    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i * width + j] =
          a[i] === b[j]
            ? (table[(i + 1) * width + j + 1] ?? 0) + 1
            : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        ops.push({ kind: " ", text: a[i] ?? "" });
        i++;
        j++;
      } else if (i < a.length && (j >= b.length || (table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0))) {
        ops.push({ kind: "-", text: a[i] ?? "" });
        i++;
      } else {
        ops.push({ kind: "+", text: b[j] ?? "" });
        j++;
      }
    }
  }
  for (const line of before.slice(before.length - tail)) ops.push({ kind: " ", text: line.text });
  return ops;
}

const CONTEXT = 3;

function hunks(ops: Op[]): string {
  let out = "";
  let i = 0;
  let oldLine = 0;
  let newLine = 0;
  while (i < ops.length) {
    if (ops[i]?.kind === " ") {
      i++;
      oldLine++;
      newLine++;
      continue;
    }
    // A hunk runs from CONTEXT lines before this change to CONTEXT lines after the last change close to it.
    const start = Math.max(0, i - CONTEXT);
    let end = i;
    let lastChange = i;
    while (end < ops.length && end - lastChange <= CONTEXT * 2) {
      if (ops[end]?.kind !== " ") lastChange = end;
      end++;
    }
    end = Math.min(ops.length, lastChange + CONTEXT + 1);
    const slice = ops.slice(start, end);
    const oldStart = oldLine - (i - start);
    const newStart = newLine - (i - start);
    const oldCount = slice.filter((op) => op.kind !== "+").length;
    const newCount = slice.filter((op) => op.kind !== "-").length;
    out += `@@ -${oldCount === 0 ? oldStart : oldStart + 1},${oldCount} +${newCount === 0 ? newStart : newStart + 1},${newCount} @@\n`;
    for (const op of slice) {
      out += op.text.endsWith("\n") ? `${op.kind}${op.text}` : `${op.kind}${op.text}\n\\ No newline at end of file\n`;
    }
    for (let k = i; k < end; k++) {
      if (ops[k]?.kind !== "+") oldLine++;
      if (ops[k]?.kind !== "-") newLine++;
    }
    i = end;
  }
  return out;
}

/** Rule 7: the patch as a unified diff in git format. */
function buildDiff(dir: string, files: readonly PatchFile[]): string {
  let out = "";
  for (const file of files) {
    out += `diff --git a/${file.path} b/${file.path}\n`;
    const before = toLines(file.before);
    if (file.after === null) {
      let mode = "100644";
      try {
        if ((fs.statSync(path.join(dir, file.path)).mode & 0o111) !== 0) mode = "100755";
      } catch {
        // keep the default
      }
      out += `deleted file mode ${mode}\n`;
      if (before.length > 0) out += `--- a/${file.path}\n+++ /dev/null\n${hunks(before.map((l) => ({ kind: "-", text: l.text })))}`;
    } else {
      out += `--- a/${file.path}\n+++ b/${file.path}\n${hunks(diffLines(before, toLines(file.after)))}`;
    }
  }
  return out;
}

function build(dir: string, ghost: GhostFinding, sources: readonly string[]): Patch {
  const unsafePath = path.posix.isAbsolute(ghost.path) || ghost.path.split("/").includes("..");
  const abs = path.join(dir, ghost.path);
  if (unsafePath || !sources.includes(ghost.path) || !fs.existsSync(abs)) {
    throw new Refusal("stale", `${ghost.path} is no longer in the repository.`);
  }
  const text = fs.readFileSync(abs, "utf8");
  const files: PatchFile[] = [];
  let summary: string;

  if (ghost.subtype === "file") {
    files.push({ path: ghost.path, before: text, after: null });
    summary = `Remove unused file ${ghost.path}`;
  } else {
    const symbol = ghost.symbol;
    if (symbol === undefined || symbol === "") throw new Refusal("unsupported", "This finding does not name the export to remove.");
    const edit = new FileEdit(ghost.path, text);
    const removed = removeExport(edit, symbol);
    edit.remove(...removed, ...removeOrphanedImports(edit, removed));
    files.push({ path: ghost.path, before: text, after: edit.result() });
    summary =
      symbol === "default" ? `Remove unused default export from ${ghost.path}` : `Remove unused export \`${symbol}\` from ${ghost.path}`;
  }

  for (const edit of removeReExports(dir, sources, ghost, text).values()) {
    files.push({ path: edit.file, before: edit.text, after: edit.result() });
  }

  const changed = files.filter((file) => file.after !== file.before).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (changed.length === 0) throw new Refusal("stale", "Nothing in the repository would change.");
  for (const file of changed) {
    if (file.after === null || parseModule(file.path, file.before).hasParseErrors) continue;
    if (parseModule(file.path, file.after).hasParseErrors) {
      throw new Refusal("unsupported", `Removing this would leave ${file.path} with a syntax error.`);
    }
  }
  return { files: changed, diff: buildDiff(dir, changed), summary };
}

/**
 * Build the patch that removes one `certain` ghost: the declaration (or the whole file) and the
 * imports and re-exports that only existed for it (Requirements 8.1, 8.2). Nothing else is touched:
 * the text is edited by cutting character ranges, never by re-printing a file.
 */
export const buildPatch: BuildPatch = async (dir, ghost) => {
  if (ghost.confidence === "uncertain") {
    return err({ kind: "uncertain", message: "Graveyard cannot prove this code is unused, so it will not remove it." });
  }
  try {
    const collected = await collectSourceFiles(dir);
    if (!collected.ok) return err({ kind: "unsupported", message: collected.error.message });
    return ok(build(dir, ghost, collected.value));
  } catch (error) {
    if (error instanceof Refusal) return err({ kind: error.kind, message: error.message });
    return err({ kind: "unsupported", message: error instanceof Error ? error.message : String(error) });
  }
};
