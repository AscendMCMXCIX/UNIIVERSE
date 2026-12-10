import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { envExampleNames } from "./env.ts";
import { migrationComments, MIGRATIONS_EXPORT, parseMigrationsModule, withoutLeadingComments, withoutMigrationComments } from "./migration-comments.ts";
import { realDir } from "./paths.ts";

/*
  The embedded migrations without their leading comments, in the desktop's build only
  (build/migration-comments.ts), held on the real generated module: only the statements' leading
  full-line comments go, every other character stays, and a module of any other shape stops the
  build. A real build shows the rewrite runs on the module's own text, before Vite's TypeScript
  step would change it.
*/

const desktop = realDir(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const repo = realDir(resolve(desktop, "../.."));
const modulePath = join(repo, "src", "server", "db", "migrations.generated.ts");
const real = readFileSync(modulePath, "utf8");

/** A line of a statement's leading comment, judged on its own: a full-line `--` comment, or blank. */
const isCommentLine = (line: string) => /^\s*(--.*)?$/.test(line);

describe("the real embedded migrations, rewritten", () => {
  const before = parseMigrationsModule(real);
  const rewritten = withoutMigrationComments(real);
  const after = parseMigrationsModule(rewritten);

  it("keeps every migration's idx, tag and hash, and its number of statements", () => {
    expect(before.entries.length).toBeGreaterThanOrEqual(76);
    expect(after.entries.map(({ idx, tag, hash, statements }) => ({ idx, tag, hash, count: statements.length }))).toEqual(
      before.entries.map(({ idx, tag, hash, statements }) => ({ idx, tag, hash, count: statements.length })),
    );
  });

  it("removes only each statement's leading full-line comments: every other character stays", () => {
    let changed = 0;
    before.entries.forEach((entry, i) =>
      entry.statements.forEach((statement, j) => {
        const kept = after.entries[i]!.statements[j]!;
        const label = `${entry.tag} #${j}`;
        // What was kept is the statement's end, unchanged; what went is its first lines, all comment.
        expect(statement.endsWith(kept), label).toBe(true);
        const removed = statement.slice(0, statement.length - kept.length);
        expect(removed === "" || removed.endsWith("\n"), label).toBe(true);
        expect(removed.split("\n").slice(0, -1).every(isCommentLine), label).toBe(true);
        // What starts the kept text is SQL, not one more comment line.
        expect(isCommentLine(kept.split("\n")[0]!), label).toBe(false);
        if (removed) changed += 1;
      }),
    );
    // Today 54 statements open with comments; the count may grow, never fall to none.
    expect(changed).toBeGreaterThanOrEqual(50);
  });

  it("keeps every line from the first line of SQL on, a comment among them too, as inside a function's body, where it is part of the stored text", () => {
    let inner = 0;
    before.entries.forEach((entry, i) =>
      entry.statements.forEach((statement, j) => {
        const lines = statement.split("\n");
        const first = lines.findIndex((line) => !isCommentLine(line));
        inner += lines.slice(first).filter((line) => /^\s*--/.test(line)).length;
        expect(after.entries[i]!.statements[j]!.split("\n"), `${entry.tag} #${j}`).toEqual(lines.slice(first));
      }),
    );
    // 0055's DO block holds such comments.
    expect(inner).toBeGreaterThanOrEqual(1);
  });

  it("leaves no statement empty", () => {
    expect(after.entries.flatMap((entry) => entry.statements.filter((statement) => statement.trim() === "").map(() => entry.tag))).toEqual([]);
  });

  it("leaves no name of .env.example in the module (0056's comment named UNIIVERSE_AUTH_SECRET)", () => {
    const names = envExampleNames(readFileSync(join(repo, ".env.example"), "utf8"));
    expect(names).toContain("UNIIVERSE_AUTH_SECRET");
    expect(real).toContain("UNIIVERSE_AUTH_SECRET");
    expect(names.filter((name) => rewritten.includes(name))).toEqual([]);
  });

  it("keeps the module's head and its lines, so the source map's lines hold, and rewrites a rewritten module to itself", () => {
    expect(after.head).toBe(before.head);
    expect(rewritten.split("\n")).toHaveLength(real.split("\n").length);
    expect(rewritten.endsWith("];\n")).toBe(true);
    expect(withoutMigrationComments(rewritten)).toBe(rewritten);
  });
});

describe("a module of another shape", () => {
  const entry = (statements: string[]) => ({ idx: 0, tag: "0000_test", hash: "a".repeat(64), statements });
  const generated = (entries: unknown, head = "// GENERATED FILE\nexport interface EmbeddedMigration {}\n\n") => `${head}${MIGRATIONS_EXPORT}${JSON.stringify(entries, null, 2)};\n`;

  it("is the generator's shape when it is: the fixture itself is accepted", () => {
    expect(withoutMigrationComments(generated([entry(["-- why\nSELECT 1;"])]))).toBe(generated([entry(["SELECT 1;"])]));
  });

  it.each([
    ["the export without its type", (text: string) => text.replace(MIGRATIONS_EXPORT, "export const EMBEDDED_MIGRATIONS = ")],
    ["the export renamed", (text: string) => text.replace("EMBEDDED_MIGRATIONS", "MIGRATIONS")],
    ["the entries written with four spaces", () => generated([entry(["SELECT 1;"])]).replace(/\n( +)/g, (_, spaces: string) => `\n${spaces}${spaces}`)],
    ["the entries on one line", () => `// GENERATED FILE\n${MIGRATIONS_EXPORT}${JSON.stringify([entry(["SELECT 1;"])])};\n`],
    ["code after the entries", (text: string) => `${text}export const MORE = 1;\n`],
    ["no semicolon", (text: string) => text.replace("];\n", "]\n")],
    ["the export mid-line", (text: string) => text.replace(`\n${MIGRATIONS_EXPORT}`, ` ${MIGRATIONS_EXPORT}`)],
    ["a second export of the entries", (text: string) => `${text.replace(MIGRATIONS_EXPORT, "export const EMBEDDED_MIGRATIONS_TOO = []; " + MIGRATIONS_EXPORT)}`],
    ["an entry with one more key", () => generated([{ ...entry(["SELECT 1;"]), when: 1 }])],
    ["an entry's keys in another order", () => generated([{ tag: "0000_test", idx: 0, hash: "a".repeat(64), statements: ["SELECT 1;"] }])],
    ["a hash that is not sha256 hex", () => generated([{ ...entry(["SELECT 1;"]), hash: "not-a-hash" }])],
    ["a statement that is not text", () => generated([{ ...entry(["SELECT 1;"]), statements: [1] }])],
    ["no entries", () => generated([])],
    ["entries that are not JSON", (text: string) => text.replace('"idx": 0', "idx: 0")],
  ])("stops the build: %s", (_, change) => {
    expect(() => withoutMigrationComments(change(generated([entry(["SELECT 1;"])])))).toThrow(/^unexpected migrations module shape/);
  });

  it("stops the build when a statement is all comment, which would be left empty", () => {
    expect(() => withoutMigrationComments(generated([entry(["SELECT 1;", "-- nothing but this\n-- and this"])]))).toThrow(/0000_test is all comment/);
  });
});

describe("a statement's leading comment", () => {
  it("is every comment line and blank line before its first line of SQL, however indented, and nothing after", () => {
    expect(withoutLeadingComments("-- a\n  -- b\n\n\t-- c\nCREATE TABLE t (\n  -- inside\n  id int\n);")).toBe("CREATE TABLE t (\n  -- inside\n  id int\n);");
    expect(withoutLeadingComments("-- a\n  SELECT 1; -- after")).toBe("  SELECT 1; -- after");
    expect(withoutLeadingComments("-- a\r\n\r\nSELECT 1;\r\n-- b")).toBe("SELECT 1;\r\n-- b");
    expect(withoutLeadingComments("SELECT 1;\n-- b")).toBe("SELECT 1;\n-- b");
    expect(withoutLeadingComments("SELECT '--';")).toBe("SELECT '--';");
    expect(withoutLeadingComments("/* block */\nSELECT 1;")).toBe("/* block */\nSELECT 1;");
  });
});

type Hooks = {
  transform: (this: unknown, code: string, id: string) => { code: string } | null;
  configResolved: (this: unknown, config: { command: string }) => void;
  buildEnd: (this: unknown, error?: Error) => void;
};
const hooks = (plugin: Plugin) => plugin as unknown as Hooks;
const graph = (ids: string[]) => ({
  getModuleIds: () => ids.values(),
  error(message: string): never {
    throw new Error(message);
  },
});

describe("the step in a build", () => {
  const sample = `${MIGRATIONS_EXPORT}${JSON.stringify([{ idx: 0, tag: "0000_test", hash: "a".repeat(64), statements: ["-- names FIXTURE_SECRET_NAME\nSELECT 1;"] }], null, 2)};\n`;

  it("rewrites the module by its real path, with or without a query, and nothing else", () => {
    const step = hooks(migrationComments({ module: modulePath }));
    expect(step.transform.call({}, sample, modulePath)?.code).not.toContain("FIXTURE_SECRET_NAME");
    expect(step.transform.call({}, sample, `${modulePath}?worker_file`)?.code).not.toContain("FIXTURE_SECRET_NAME");
    expect(step.transform.call({}, sample, join(repo, "src", "server", "db", "migrator.ts"))).toBeNull();
  });

  it("rewrites it on Windows however the build spells its id: either separator, any case", () => {
    const step = hooks(migrationComments({ module: "C:\\repo\\src\\server\\db\\migrations.generated.ts", windows: true }));
    expect(step.transform.call({}, sample, "c:/repo/src/server/db/Migrations.Generated.ts")?.code).not.toContain("FIXTURE_SECRET_NAME");
    expect(step.transform.call({}, sample, "C:/elsewhere/src/server/db/migrations.generated.ts")).toBeNull();
  });

  it("fails the build when the module is in it unrewritten, as an id the rewrite did not match", () => {
    const step = hooks(migrationComments({ module: modulePath }));
    step.configResolved.call({}, { command: "build" });
    step.transform.call({}, sample, modulePath);
    expect(() => step.buildEnd.call(graph([modulePath, "\0virtual"]))).not.toThrow();
    expect(() => step.buildEnd.call(graph([modulePath, "/elsewhere/migrations.generated.ts"]))).toThrow(/without the rewrite that drops their comments/);
    // Not a build: the development server rewrites the module when it is asked for.
    const serve = hooks(migrationComments({ module: modulePath }));
    serve.configResolved.call({}, { command: "serve" });
    expect(() => serve.buildEnd.call(graph(["/elsewhere/migrations.generated.ts"]))).not.toThrow();
  });

  const root = mkdtempSync(join(tmpdir(), "desktop-migrations-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("runs on the module's own text, before Vite's TypeScript step, and the bundle keeps no comment", async () => {
    mkdirSync(join(root, "src"), { recursive: true });
    const fixture = join(root, "src", "migrations.generated.ts");
    writeFileSync(fixture, `// GENERATED FILE\nexport interface EmbeddedMigration {\n  idx: number;\n  tag: string;\n  hash: string;\n  statements: string[];\n}\n\n${sample}`);
    writeFileSync(join(root, "src", "main.ts"), 'import { EMBEDDED_MIGRATIONS } from "./migrations.generated";\nexport const statements = EMBEDDED_MIGRATIONS.flatMap((m) => m.statements);\n');
    const result = await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [migrationComments({ module: fixture })],
      build: { write: false, outDir: join(root, "dist"), rolldownOptions: { input: join(root, "src", "main.ts"), preserveEntrySignatures: "strict" } },
    });
    const code = (Array.isArray(result) ? result : [result])
      .flatMap((output) => ("output" in output ? output.output : []))
      .flatMap((file) => (file.type === "chunk" ? [file.code] : []))
      .join("\n");
    expect(code).toContain("SELECT 1;");
    expect(code).not.toContain("FIXTURE_SECRET_NAME");
  }, 60_000);
});
