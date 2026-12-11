import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { envExampleNames, FIXED_ENV, processEnvReads, serverEnvDefines, webSourceFiles } from "./env.ts";
import { idPath, realDir } from "./paths.ts";

/*
  The server's environment in the desktop build (build/env.ts): process.env is empty, every name the
  server can be configured with reads as undefined, and four values are fixed. The names are worked
  out here a second way, from TypeScript's own reading of the web's code, so the define's quicker
  pattern cannot miss one; and a real build shows what the define leaves in a bundle.
*/

const desktop = realDir(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const repo = realDir(resolve(desktop, "../.."));
const webSrc = join(repo, "src");
const envExample = join(repo, ".env.example");
const define = serverEnvDefines({ srcRoot: webSrc, envExample });

/** .env.example's names, read line by line: `NAME=…`, or the same commented out. */
function listedNames(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line.replace(/^\s*#?\s*/, ""));
    return match ? [match[1]!] : [];
  });
}

function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

/** `process.env`, as an expression. */
const isProcessEnv = (node: ts.Expression) => ts.isPropertyAccessExpression(node) && node.name.text === "env" && ts.isIdentifier(node.expression) && node.expression.text === "process";

/** The names a module reads directly from process.env, as TypeScript reads its code: process.env.NAME and process.env["NAME"]. */
function directReads(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && isProcessEnv(node.expression)) found.push(node.name.text);
    if (ts.isElementAccessExpression(node) && isProcessEnv(node.expression) && ts.isStringLiteralLike(node.argumentExpression)) found.push(node.argumentExpression.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** A name in a variable's form, which reads like a secret: what the release scan is to look for. */
const SECRET_SHAPED = /SECRET|KEY|PASSWORD|TOKEN|PASSPHRASE|DATABASE_URL/;
const VARIABLE_NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * The variable-shaped names a module reads from any object, the environment above all: env.NAME,
 * env["NAME"], or { NAME } taken apart from one. Reads through an `env = process.env` parameter
 * are among them.
 */
function variableReads(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && VARIABLE_NAME.test(node.name.text)) found.push(node.name.text);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && VARIABLE_NAME.test(node.argumentExpression.text)) found.push(node.argumentExpression.text);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;
      if ((ts.isIdentifier(name) || ts.isStringLiteral(name)) && VARIABLE_NAME.test(name.text)) found.push(name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Long enough for TypeScript to read the web's modules on a busy machine. */
const READS_ALL = 60_000;

describe("the server's environment, as the desktop build defines it", () => {
  const files = webSourceFiles(webSrc);
  const label = (file: string) => idPath(relative(repo, file));
  const texts = new Map(files.map((file) => [file, readFileSync(file, "utf8")] as const));
  /**
   * The web's modules whose text could hold what a test looks for, as TypeScript reads them. A
   * module without the words cannot hold the read, and reading all 700 takes seconds.
   */
  const sources = (could: (text: string) => boolean) => files.filter((file) => could(texts.get(file)!)).map((file) => parse(file, texts.get(file)!));

  it("reads the web's code: its .ts and .tsx files under src/, but no test", () => {
    expect(files.length).toBeGreaterThan(600);
    expect(files.filter((file) => /\.test\.tsx?$/.test(file)).map(label)).toEqual([]);
    expect(files.map(label)).toContain("src/server/riot/api/client.ts");
  });

  it("defines every name of .env.example, commented out or not, and every name the web's code reads from process.env", () => {
    const listed = listedNames(readFileSync(envExample, "utf8"));
    expect(listed.length).toBeGreaterThanOrEqual(28);
    // process.env.NAME holds the identifier process and the name env.
    const read = new Set(sources((text) => /\bprocess\b/.test(text) && /\benv\b/.test(text)).flatMap(directReads));
    expect(read.size).toBeGreaterThan(40);
    const missing = [...new Set([...listed, ...read])].filter((name) => !(`process.env.${name}` in define));
    expect(missing).toEqual([]);
  }, READS_ALL);

  it("makes each of them undefined, but for the four fixed values, and process.env an empty object", () => {
    expect(Object.keys(FIXED_ENV).sort()).toEqual(["NEXT_PHASE", "NODE_ENV", "UNIIVERSE_FIELD_METRICS", "VERCEL"]);
    expect(Object.entries(define).filter(([, value]) => value !== "undefined")).toEqual(
      expect.arrayContaining([
        ["process.env", "{}"],
        ["process.env.NODE_ENV", '"production"'],
        ["process.env.NEXT_PHASE", '""'],
        ["process.env.UNIIVERSE_FIELD_METRICS", '"off"'],
      ]),
    );
    expect(Object.entries(define).filter(([, value]) => value !== "undefined")).toHaveLength(4);
    expect(define["process.env.VERCEL"]).toBe("undefined");
    expect(Object.keys(define).filter((key) => key !== "process.env" && !/^process\.env\.[A-Za-z_][A-Za-z0-9_]*$/.test(key))).toEqual([]);
  });

  it("gives no time zone: the installation's zone folds to undefined like every other name (the server says it)", () => {
    expect(define["process.env.NEXT_PUBLIC_UNIIVERSE_TIME_ZONE"]).toBe("undefined");
  });

  it("lists in .env.example every secret-shaped name the web's code reads, so the release scan looks for it", () => {
    const listed = new Set(listedNames(readFileSync(envExample, "utf8")));
    const secrets = new Map<string, string>();
    for (const source of sources((text) => SECRET_SHAPED.test(text))) for (const name of variableReads(source)) if (SECRET_SHAPED.test(name) && !secrets.has(name)) secrets.set(name, label(source.fileName));
    expect(secrets.size).toBeGreaterThanOrEqual(5);
    expect([...secrets].filter(([name]) => !listed.has(name)).map(([name, file]) => `${name} (${file})`)).toEqual([]);
  }, READS_ALL);
});

describe("the names, as build/env.ts finds them", () => {
  it("from .env.example: a name set or commented out, never a word of the prose around them", () => {
    const text = ["# The database", "DATABASE_URL=", "# DATABASE_SSL=require", "  #  OLD_NAME = x", "export SHELL_NAME=1", "# Default: oc1.", "# e.g. 500:10,30000:600", "# Set FLAG=true to force it", "RIOT_API_KEY=RGAPI-0", "DATABASE_URL=again"].join("\n");
    expect(envExampleNames(text)).toEqual(["DATABASE_URL", "DATABASE_SSL", "OLD_NAME", "SHELL_NAME", "RIOT_API_KEY"]);
  });

  it("from code: process.env.NAME in each spelling, and no call of process.env's own methods or computed read", () => {
    const code = 'process.env.A; process.env?.B; process.env["C"]; process.env[ \'D\' ]; process.env.E.trim(); process.env.hasOwnProperty("F"); process.env[name]; env.G; processes.env.H';
    expect(processEnvReads(code)).toEqual(["A", "B", "C", "D", "E"]);
  });
});

describe("a build with the define", () => {
  const root = mkdtempSync(join(tmpdir(), "desktop-env-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src", "nested"), { recursive: true });
  writeFileSync(join(root, ".env.example"), ["# Fixture", "FIXTURE_LISTED_NAME=listed-value", "# FIXTURE_COMMENTED_NAME=", "FIXTURE_LISTED_ONLY_NAME=", ""].join("\n"));
  writeFileSync(
    join(root, "src", "main.ts"),
    [
      'export { check, readOnly } from "./nested/read";',
      "export const listed = process.env.FIXTURE_LISTED_NAME;",
      "export const commented = process.env.FIXTURE_COMMENTED_NAME;",
      "export const optional = process.env?.FIXTURE_OPTIONAL_NAME;",
      'export const bracket = process.env["FIXTURE_BRACKET_NAME"];',
      "export function viaParam(env: Record<string, string | undefined> = process.env) { return env.FIXTURE_PARAM_NAME; }",
      'export const gate = process.env.FIXTURE_GATE_NAME === "1" ? "fixture-gate-open" : "fixture-gate-closed";',
      "export const metrics = process.env.UNIIVERSE_FIELD_METRICS;",
      "export const nodeEnv = process.env.NODE_ENV;",
      "export const phase = process.env.NEXT_PHASE;",
      "export const vercel = process.env.VERCEL;",
      "export const keys = Object.keys(process.env).length;",
      "",
    ].join("\n"),
  );
  writeFileSync(join(root, "src", "nested", "read.ts"), 'export const readOnly = process.env.FIXTURE_READ_NAME ?? "fallback";\nconst check = process.env.FIXTURE_GATE_NAME;\nexport { check };\n');
  // A test's reads are not the app's: they get no define of their own.
  writeFileSync(join(root, "src", "main.test.ts"), "export const testOnly = process.env.FIXTURE_TEST_ONLY_NAME;\n");

  /** Long enough for Vite to build the fixture on a busy machine. */
  const BUILDS = 60_000;
  let built: Promise<string> | undefined;
  /** The fixture's bundle, built once. */
  const bundle = () => (built ??= buildFixture());
  async function buildFixture(): Promise<string> {
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      define: serverEnvDefines({ srcRoot: join(root, "src"), envExample: join(root, ".env.example") }),
      build: { write: false, outDir: join(root, "dist"), rolldownOptions: { input: join(root, "src", "main.ts"), preserveEntrySignatures: "strict" } },
    });
    const chunks = (Array.isArray(result) ? result : [result]).flatMap((output) => ("output" in output ? output.output : [])).flatMap((file) => (file.type === "chunk" ? [file] : []));
    expect(chunks).toHaveLength(1);
    return chunks[0]!.code;
  }

  it("defines the fixture's names: listed, commented out and read, but not a test's", () => {
    const names = Object.keys(serverEnvDefines({ srcRoot: join(root, "src"), envExample: join(root, ".env.example") }));
    // FIXTURE_LISTED_ONLY_NAME is in .env.example alone: no code of the fixture reads it.
    expect(names).toEqual(expect.arrayContaining(["process.env.FIXTURE_LISTED_NAME", "process.env.FIXTURE_COMMENTED_NAME", "process.env.FIXTURE_LISTED_ONLY_NAME", "process.env.FIXTURE_READ_NAME", "process.env.FIXTURE_OPTIONAL_NAME", "process.env.FIXTURE_BRACKET_NAME", "process.env.FIXTURE_GATE_NAME"]));
    expect(names).not.toContain("process.env.FIXTURE_TEST_ONLY_NAME");
    expect(names).not.toContain("process.env.FIXTURE_PARAM_NAME");
  });

  it("folds every direct read away, name and all: the per-name defines win over the empty process.env", async () => {
    const code = await bundle();
    for (const name of ["FIXTURE_LISTED_NAME", "FIXTURE_COMMENTED_NAME", "FIXTURE_OPTIONAL_NAME", "FIXTURE_BRACKET_NAME", "FIXTURE_READ_NAME", "FIXTURE_GATE_NAME", "UNIIVERSE_FIELD_METRICS", "NODE_ENV", "NEXT_PHASE", "VERCEL", "listed-value"]) {
      expect(code, name).not.toContain(name);
    }
    expect(code).not.toContain("process");
    // The branch a read guarded folds with it.
    expect(code).not.toContain("fixture-gate-open");
  }, BUILDS);

  it("keeps the name of a read through an env = process.env parameter, which finds nothing", async () => {
    const code = await bundle();
    expect(code).toContain("FIXTURE_PARAM_NAME");
  }, BUILDS);

  it("runs as the desktop: nothing set, the four fixed values, and an empty environment", async () => {
    const out = join(root, "bundle.mjs");
    writeFileSync(out, await bundle());
    const loaded = (await import(/* @vite-ignore */ pathToFileURL(out).href)) as Record<string, unknown> & { viaParam: () => unknown };
    expect(loaded).toMatchObject({ listed: undefined, commented: undefined, optional: undefined, bracket: undefined, readOnly: "fallback", check: undefined, gate: "fixture-gate-closed", metrics: "off", nodeEnv: "production", phase: "", vercel: undefined, keys: 0 });
    expect(loaded.viaParam()).toBeUndefined();
  }, BUILDS);
});
