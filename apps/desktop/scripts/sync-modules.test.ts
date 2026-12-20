import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/*
  The sync's modules, read as TypeScript reads them (PLAN-phase9 9s; client.md §4, P9, P12 and P14):

  - P9: no import of src/server/riot/** or src/server/jobs/**, so no installed client multiplies
    Riot requests or starts the server's jobs;
  - P14: no localStorage, sessionStorage or IndexedDB (nor PGlite's idb:// store): a copy in memory
    writes no sync data to disk;
  - P12: no string names the product (Q4). The strings that already do, outside these modules, are
    listed below for Q4's sweep.

  The modules are apps/desktop/src/platform/sync-*.ts(x), every module of src/sync, and three page
  modules outside that glob, by name: connection.ts (9ab), freshness-watcher.tsx (9v) and
  connection-lock.tsx (9w). A named module not written yet counts as absent; PLAN-phase9 §8, step 9,
  requires all three present. Test files are left out. The output is counts.
*/

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../..");
const platform = join(repo, "apps/desktop/src/platform");
const shared = join(repo, "src/sync");
const NAMED = ["connection.ts", "freshness-watcher.tsx", "connection-lock.tsx"].map((name) => join(platform, name));

/** The existing strings that name the product, outside the modules scanned here: Q4's sweep (client.md §4, P12). */
const Q4_SWEEP: ReadonlyArray<readonly [file: string, text: string]> = [
  ["apps/desktop/src/platform/start-screen-model.ts", "It was made by a different version of UNIIVERSE."],
  ["apps/desktop/src/platform/start-screen-model.ts", "This is taking longer than usual. UNIIVERSE is still working."],
  ["apps/desktop/src/platform/server-actions.ts", "UNIIVERSE could not reach the server, so nothing was sent. Check the connection and try again."],
  ["apps/desktop/src/platform/server-actions.ts", "This version of UNIIVERSE does not match the server's. Update the app to continue."],
  ["apps/desktop/src/platform/server-actions.ts", "UNIIVERSE could not send that request: "],
  ["apps/desktop/src/platform/server-actions.ts", "UNIIVERSE could not send that request ("],
];

const isTest = (name: string) => /\.test\.tsx?$/.test(name);
const isSource = (name: string) => /\.tsx?$/.test(name) && !name.endsWith(".d.ts") && !isTest(name);

function scanned(): { files: string[]; named: number; present: number } {
  const own = readdirSync(platform)
    .filter((name) => /^sync-/.test(name) && isSource(name))
    .map((name) => join(platform, name));
  const lib = readdirSync(shared)
    .filter(isSource)
    .map((name) => join(shared, name));
  const named = NAMED.filter((file) => existsSync(file));
  return { files: [...new Set([...own, ...lib, ...named])].sort(), named: NAMED.length, present: named.length };
}

function parse(text: string): ts.SourceFile {
  return ts.createSourceFile("module.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(source: ts.SourceFile, visit: (node: ts.Node) => void): void {
  const each = (node: ts.Node) => {
    visit(node);
    ts.forEachChild(node, each);
  };
  each(source);
}

const lineOf = (source: ts.SourceFile, node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

/** Every module a file names: imports and re-exports (type-only ones too), dynamic imports and require. */
export function specifiers(text: string): string[] {
  const source = parse(text);
  const found: string[] = [];
  walk(source, (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.push(node.moduleSpecifier.text);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) found.push(node.moduleReference.expression.text);
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      const [first] = node.arguments;
      found.push(first && ts.isStringLiteralLike(first) ? first.text : `(computed, line ${lineOf(source, node)})`);
    }
  });
  return found;
}

/** P9: the imports that reach the server's Riot or jobs code, as repository paths. */
export function riotOrJobs(file: string, text: string): string[] {
  return specifiers(text).filter((spec) => {
    if (spec.startsWith("(computed")) return true;
    const target = spec.startsWith("@/") ? join(repo, "src", spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(file), spec) : null;
    if (!target) return false;
    const path = relative(repo, target).split(sep).join("/");
    return /^src\/server\/(riot|jobs)(\/|$)/.test(path);
  });
}

const STORAGE = new Set(["localStorage", "sessionStorage", "indexedDB", "IDBFactory", "IDBDatabase", "IDBObjectStore", "IDBTransaction", "IDBRequest", "IDBKeyRange", "IDBIndex", "IDBCursor"]);

/** P14: web storage named in code, as an identifier or property, or as text (and PGlite's IndexedDB store, idb://). */
export function webStorage(text: string): string[] {
  const source = parse(text);
  const found: string[] = [];
  walk(source, (node) => {
    if ((ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) && STORAGE.has(node.text)) found.push(`${node.text} (line ${lineOf(source, node)})`);
    else if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (STORAGE.has(node.text) || node.text.includes("idb://")) found.push(`storage in text (line ${lineOf(source, node)})`);
    }
  });
  return found;
}

/** The product's name as a message writes it; the protocol's own lowercase tags ("uniiverse:sync-page:v1") are not messages. */
const PRODUCT = /UNIIVERSE|Uniiverse/;

/** P12: strings, template parts and JSX text that name the product, by line. */
export function productNames(text: string): string[] {
  const source = parse(text);
  const found: string[] = [];
  walk(source, (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      if (PRODUCT.test(node.text)) found.push(`line ${lineOf(source, node)}`);
    }
  });
  return found;
}

describe("the scanners", () => {
  it("find what each rule forbids, and only in code", () => {
    const file = join(platform, "sync-example.ts");
    expect(riotOrJobs(file, `import { riotFetch } from "@/server/riot/client";`)).toEqual(["@/server/riot/client"]);
    expect(riotOrJobs(file, `import type { Job } from "../../../../src/server/jobs/types";`)).toHaveLength(1);
    expect(riotOrJobs(file, `export * from "@/server/jobs";\nconst m = await import(name);`)).toHaveLength(2);
    expect(riotOrJobs(file, `import { sql } from "drizzle-orm";\nimport { REPLICATED } from "@/sync/catalogue";\n// import "@/server/riot/client"`)).toEqual([]);
    expect(webStorage(`const v = window.localStorage.getItem("k");`)).toHaveLength(1);
    expect(webStorage(`const db = new PGlite("idb://copy");\nconst s = globalThis["sessionStorage"];`)).toHaveLength(2);
    expect(webStorage(`// never localStorage or indexedDB here\n/* sessionStorage */ const x = 1;`)).toEqual([]);
    expect(productNames(`const m = "UNIIVERSE could not reach the server";\nconst t = \`\${n} in Uniiverse\`;\nconst j = <p>UNIIVERSE</p>;`)).toEqual(["line 1", "line 2", "line 3"]);
    expect(productNames(`const tag = "uniiverse:sync-page:v1";\n// UNIIVERSE in a comment\nconst UNIIVERSE_KEY = 1;`)).toEqual([]);
  });
});

describe("the sync's modules (client.md §4)", () => {
  const { files, named, present } = scanned();
  const sources = files.map((file) => ({ file, path: relative(repo, file).split(sep).join("/"), text: readFileSync(file, "utf8") }));
  it("scans the shared sync library and the desktop's sync modules", () => {
    // Counts only: the modules named, how many of those exist yet, and every module scanned.
    console.log(`sync-modules: named ${named}, present ${present}, scanned ${files.length}`);
    expect(sources.some((s) => s.path === "src/sync/client.ts")).toBe(true);
    expect(sources.some((s) => s.path === "src/sync/apply.ts")).toBe(true);
    expect(sources.every((s) => !isTest(s.path))).toBe(true);
    expect(present).toBeLessThanOrEqual(named);
  });

  it("imports no Riot or jobs code (P9)", () => {
    expect(sources.flatMap((s) => riotOrJobs(s.file, s.text).map((spec) => `${s.path}: ${spec}`))).toEqual([]);
  });

  it("uses no localStorage, sessionStorage or IndexedDB (P14)", () => {
    expect(sources.flatMap((s) => webStorage(s.text).map((where) => `${s.path}: ${where}`))).toEqual([]);
  });

  it("names no product in its strings (P12, Q4)", () => {
    expect(sources.flatMap((s) => productNames(s.text).map((where) => `${s.path}: ${where}`))).toEqual([]);
  });

  it("keeps the list for Q4's sweep true: each listed string is where it says", () => {
    const missing = Q4_SWEEP.filter(([file, text]) => !readFileSync(join(repo, file), "utf8").includes(text));
    expect(missing).toEqual([]);
  });
});
