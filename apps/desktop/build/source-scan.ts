import ts from "typescript";

/*
  Source text read as TypeScript reads it, so that code is told from comments and strings: for the
  tests that hold what a module may load, read or call (src/platform/start-inputs.test.ts,
  build/config.test.ts). A finding is named with its line, never with the file's other text.
*/

function parse(text: string): ts.SourceFile {
  return ts.createSourceFile("source.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(source: ts.SourceFile, visit: (node: ts.Node) => void): void {
  const each = (node: ts.Node) => {
    visit(node);
    ts.forEachChild(node, each);
  };
  each(source);
}

const lineOf = (source: ts.SourceFile, node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

/**
 * The modules a module loads when it runs: its imports, side-effect imports, re-exports and dynamic
 * imports. `import type` and `export type` are left out, since they are erased. An import whose
 * names are each marked `type` is kept: whether it is erased depends on the compiler's settings.
 */
export function valueImports(text: string): string[] {
  const source = parse(text);
  const found: string[] = [];
  walk(source, (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.importClause?.isTypeOnly) found.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      found.push(specifier && ts.isStringLiteralLike(specifier) ? specifier.text : `(computed, line ${lineOf(source, node)})`);
    }
  });
  return found;
}

/** Globals that hold the address, the history or the window's own state. */
const PAGE_GLOBALS = new Set(["window", "self", "globalThis", "top", "parent", "frames", "opener", "location", "history", "URLSearchParams", "localStorage", "sessionStorage"]);
/** What document says of the address. */
const DOCUMENT_ADDRESS = new Set(["location", "URL", "documentURI", "baseURI", "referrer", "cookie"]);

/** An identifier that names a property or a member rather than reading a variable. */
function isPropertyName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent)) return parent.name === node;
  if (ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent) || ts.isGetAccessorDeclaration(parent) || ts.isSetAccessorDeclaration(parent)) return parent.name === node;
  return false;
}

/**
 * What a module reads from the page rather than being given: a global that holds the address, the
 * history or the window's state (window, location, URLSearchParams and the like), what document
 * says of the address, and any name, property or text with "__desktop" (the test hooks).
 */
export function pageReads(text: string): string[] {
  const source = parse(text);
  const found: string[] = [];
  walk(source, (node) => {
    if (ts.isIdentifier(node)) {
      if (node.text.includes("__desktop")) found.push(`${node.text} (line ${lineOf(source, node)})`);
      else if (PAGE_GLOBALS.has(node.text) && !isPropertyName(node)) found.push(`${node.text} (line ${lineOf(source, node)})`);
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (node.text.includes("__desktop")) found.push(`"__desktop" in text (line ${lineOf(source, node)})`);
    } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "document" && DOCUMENT_ADDRESS.has(node.name.text)) {
      found.push(`document.${node.name.text} (line ${lineOf(source, node)})`);
    }
  });
  return found;
}

/** Globals that are the page's address or its history, which the window also holds under their names. */
const ADDRESS_GLOBALS = new Set(["location", "history", "navigation"]);
/** The window, by any of its names. */
const WINDOW_NAMES = new Set(["window", "self", "globalThis", "top", "parent", "frames", "opener"]);
/** What document says of the address (not its cookies). */
const DOCUMENT_URL = new Set(["location", "URL", "documentURI", "baseURI", "referrer"]);

/** The address a property read takes, if it is one: `window.location`, `self["history"]`, `document.URL` and the like. */
function addressProperty(holder: ts.Expression, name: string): string | null {
  if (!ts.isIdentifier(holder)) return null;
  if (WINDOW_NAMES.has(holder.text) && ADDRESS_GLOBALS.has(name)) return `${holder.text}.${name}`;
  if (holder.text === "document" && DOCUMENT_URL.has(name)) return `document.${name}`;
  return null;
}

/**
 * Where a module reads the page's address or its history: location, history and navigation, read
 * as globals or through the window (window, self, globalThis and the like) or document (location,
 * URL, documentURI, baseURI, referrer), with a property or a quoted name. Narrower than pageReads:
 * the window's other properties (the shell's bridge, crypto, the globals a module installs) and
 * document's cookies are not the address. A local variable that takes one of these names counts
 * too, since the scan cannot tell it from the global.
 */
export function addressReads(text: string): string[] {
  const source = parse(text);
  const found: string[] = [];
  walk(source, (node) => {
    if (ts.isIdentifier(node)) {
      if (ADDRESS_GLOBALS.has(node.text) && !isPropertyName(node)) found.push(`${node.text} (line ${lineOf(source, node)})`);
    } else if (ts.isPropertyAccessExpression(node)) {
      const read = addressProperty(node.expression, node.name.text);
      if (read) found.push(`${read} (line ${lineOf(source, node)})`);
    } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      const read = addressProperty(node.expression, node.argumentExpression.text);
      if (read) found.push(`${read} (line ${lineOf(source, node)})`);
    }
  });
  return found;
}

/** Every name a module's code uses (its identifiers: variables, imports, properties, types), and none from a comment or a string. */
export function codeNames(text: string): Set<string> {
  const source = parse(text);
  const names = new Set<string>();
  walk(source, (node) => {
    if (ts.isIdentifier(node)) names.add(node.text);
  });
  return names;
}

/**
 * The properties of import.meta a module reads: "url", "glob", "env" and so on; "[name]" for a
 * computed one, and "(whole)" where import.meta itself is passed on or taken apart.
 */
export function importMetaReads(text: string): string[] {
  const source = parse(text);
  const found: string[] = [];
  walk(source, (node) => {
    if (!ts.isMetaProperty(node) || node.keywordToken !== ts.SyntaxKind.ImportKeyword || node.name.text !== "meta") return;
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) found.push(parent.name.text);
    else if (ts.isElementAccessExpression(parent) && parent.expression === node) {
      found.push(ts.isStringLiteralLike(parent.argumentExpression) ? `[${parent.argumentExpression.text}]` : "[computed]");
    } else found.push("(whole)");
  });
  return found;
}

/**
 * Every text a module writes out, with its line: its strings, each part of its template literals
 * between their substitutions, and the text of its JSX elements; never a comment. For the test that
 * holds the app's advice to one module (src/platform/device-advice.test.ts: no other module writes
 * one of its sentences out itself).
 */
export function textLiterals(text: string): Array<{ text: string; line: number }> {
  const source = parse(text);
  const found: Array<{ text: string; line: number }> = [];
  walk(source, (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      found.push({ text: node.text, line: lineOf(source, node) });
    }
  });
  return found;
}
