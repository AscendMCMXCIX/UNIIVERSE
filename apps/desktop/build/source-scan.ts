import ts from "typescript";

/*
  Source text read as TypeScript reads it, so that code is told from comments and strings: for the
  tests that hold what a module may load or read (src/platform/start-inputs.test.ts,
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
