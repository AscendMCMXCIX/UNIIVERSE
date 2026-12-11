import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { build, type Plugin } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { envExampleNames } from "./env.ts";
import { migrationComments, MIGRATIONS_EXPORT, parseMigrationsModule, withoutLeadingComments, withoutMigrationComments } from "./migration-comments.ts";
import { realDir } from "./paths.ts";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "../../../src/server/db/migrations.generated";
import { prepareLocalDatabase } from "../src/platform/db-prepare";

/*
  The embedded migrations without their leading comments, in the desktop's build only
  (build/migration-comments.ts), held on the real generated module: only the statements' leading
  full-line comments go, every other character stays, and a module of any other shape stops the
  build. A real build shows the rewrite runs on the module's own text, before Vite's TypeScript
  step would change it. The two owner-only account migrations (9 and 55) ship a no-op in place of
  each statement, and a new copy prepared with the list the build ships is the one the web's list
  makes (ADR 0026).
*/

const desktop = realDir(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const repo = realDir(resolve(desktop, "../.."));
const modulePath = join(repo, "src", "server", "db", "migrations.generated.ts");
const real = readFileSync(modulePath, "utf8");

/** A line of a statement's leading comment, judged on its own: a full-line `--` comment, or blank. */
const isCommentLine = (line: string) => /^\s*(--.*)?$/.test(line);

type Entries = readonly EmbeddedMigration[];

/*
  The comment rewrite's checks on a whole list. A failure names a migration by its idx alone, never
  by its tag or a statement: CI's logs are public, and 0009's and 0055's tags and statements name
  accounts (ADR 0026). "a failure of the rewrite's checks" below makes each fail and reads what it
  prints.
*/

/** Each migration keeps its idx, tag and hash, and its number of statements. */
function expectEntriesKept(before: Entries, after: Entries): void {
  expect(after.length, "the number of migrations").toBe(before.length);
  const changed = before.filter((was, i) => {
    const now = after[i];
    return !now || now.idx !== was.idx || now.tag !== was.tag || now.hash !== was.hash || now.statements.length !== was.statements.length;
  });
  expect(changed.map((was) => was.idx), "the migrations whose idx, tag, hash or number of statements changed").toEqual([]);
}

/** Only each statement's leading full-line comments went: every other character stays. Returns how many statements lost a comment. */
function expectOnlyLeadingCommentsRemoved(before: Entries, after: Entries): number {
  let changed = 0;
  before.forEach((entry, i) =>
    entry.statements.forEach((statement, j) => {
      const kept = after[i]!.statements[j]!;
      const label = `migration ${entry.idx}, statement ${j}`;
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
  return changed;
}

/** Every line from a statement's first line of SQL on stays, a comment among them too. Returns how many such comment lines there are. */
function expectLinesFromTheSqlKept(before: Entries, after: Entries): number {
  let inner = 0;
  before.forEach((entry, i) =>
    entry.statements.forEach((statement, j) => {
      const lines = statement.split("\n");
      const first = lines.findIndex((line) => !isCommentLine(line));
      inner += lines.slice(first).filter((line) => /^\s*--/.test(line)).length;
      const same = JSON.stringify(after[i]!.statements[j]!.split("\n")) === JSON.stringify(lines.slice(first));
      expect(same, `migration ${entry.idx}, statement ${j}: its lines from the first line of SQL on`).toBe(true);
    }),
  );
  return inner;
}

/** No statement is left empty. */
function expectNoStatementEmpty(after: Entries): void {
  expect(after.filter((entry) => entry.statements.some((statement) => statement.trim() === "")).map((entry) => entry.idx), "the migrations with an empty statement").toEqual([]);
}

/*
  The checks on a whole module. A failure prints what it names, never the module, which holds every
  tag and statement: toContain would print it whole, and toBe the lines around the difference.
*/

/** The module names `name`. */
function expectModuleNames(code: string, name: string): void {
  expect(code.includes(name), `the module names ${name}`).toBe(true);
}

/**
 * What a step changed in a module, by the part alone: its shape, its head, the first migration that
 * differs (by idx) or the number of migrations. Never their text.
 */
function whatChanged(was: string, now: string): string {
  const read = (code: string) => {
    try {
      return parseMigrationsModule(code);
    } catch {
      // Not passed on: a message about a module of another shape can quote it (JSON.parse's does).
      return null;
    }
  };
  const before = read(was);
  const after = read(now);
  if (!before || !after) return "left a module of another shape";
  if (after.head !== before.head) return "changed the module's head";
  const at = before.entries.findIndex((entry, i) => i < after.entries.length && !isDeepStrictEqual(entry, after.entries[i]));
  if (at >= 0) return `changed migration ${before.entries[at]!.idx}`;
  if (after.entries.length !== before.entries.length) return `changed the number of migrations from ${before.entries.length} to ${after.entries.length}`;
  return "changed the module's text";
}

/** The step leaves the module as it was. */
function expectStepKeeps(step: (code: string) => string, code: string, what: string): void {
  const again = step(code);
  const same = again === code;
  expect(same, same ? what : `${what}: it ${whatChanged(code, again)}`).toBe(true);
}

describe("the real embedded migrations, rewritten", () => {
  const before = parseMigrationsModule(real);
  const rewritten = withoutMigrationComments(real);
  const after = parseMigrationsModule(rewritten);

  it("keeps every migration's idx, tag and hash, and its number of statements", () => {
    expect(before.entries.length).toBeGreaterThanOrEqual(76);
    expectEntriesKept(before.entries, after.entries);
  });

  it("removes only each statement's leading full-line comments: every other character stays", () => {
    // Today 54 statements open with comments; the count may grow, never fall to none.
    expect(expectOnlyLeadingCommentsRemoved(before.entries, after.entries)).toBeGreaterThanOrEqual(50);
  });

  it("keeps every line from the first line of SQL on, a comment among them too, as inside a function's body, where it is part of the stored text", () => {
    // 0055's DO block holds such comments.
    expect(expectLinesFromTheSqlKept(before.entries, after.entries)).toBeGreaterThanOrEqual(1);
  });

  it("leaves no statement empty", () => {
    expectNoStatementEmpty(after.entries);
  });

  it("leaves no name of .env.example in the module (0056's comment named UNIIVERSE_AUTH_SECRET)", () => {
    const names = envExampleNames(readFileSync(join(repo, ".env.example"), "utf8"));
    expect(names).toContain("UNIIVERSE_AUTH_SECRET");
    expectModuleNames(real, "UNIIVERSE_AUTH_SECRET");
    expect(names.filter((name) => rewritten.includes(name))).toEqual([]);
  });

  it("keeps the module's head and its lines, so the source map's lines hold, and rewrites a rewritten module to itself", () => {
    expect(after.head).toBe(before.head);
    expect(rewritten.split("\n")).toHaveLength(real.split("\n").length);
    expect(rewritten.endsWith("];\n")).toBe(true);
    expectStepKeeps(withoutMigrationComments, rewritten, "the comment rewrite, run on its own output");
  });
});

describe("a failure of the rewrite's checks", () => {
  // CI's logs are public, and 0009's and 0055's tags and statements name accounts: a failure names a
  // migration by its idx alone. Each check is made to fail on a list whose tag and statement carry
  // a mark, and what it would print must not hold the mark.
  const MARK = "MARKED_NAME";
  const was: Entries = [{ idx: 7, tag: `0007_${MARK}`, hash: "a".repeat(64), statements: [`-- why\nSELECT '${MARK}';`] }];
  const broken: Entries = [{ idx: 7, tag: `0007_${MARK}_x`, hash: "b".repeat(64), statements: [`-- ${MARK}\nSELECT '${MARK}' ;`] }];
  /** What a failure prints: its message, and the two values a reporter compares. */
  const printed = (check: () => unknown): string | null => {
    try {
      check();
    } catch (error) {
      const { message, actual, expected } = error as { message?: unknown; actual?: unknown; expected?: unknown };
      return [message, actual, expected].map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join("\n");
    }
    return null;
  };

  it.each([
    ["each migration's idx, tag, hash and count", () => expectEntriesKept(was, broken)],
    ["only leading comments removed", () => expectOnlyLeadingCommentsRemoved(was, broken)],
    ["the lines from the first line of SQL kept", () => expectLinesFromTheSqlKept(was, broken)],
    ["no statement empty", () => expectNoStatementEmpty([{ ...was[0]!, statements: ["  "] }])],
  ])("prints the migration's idx, never its tag or a statement: %s", (_, check) => {
    const text = printed(check);
    expect(text, "the check fails on this list").not.toBeNull();
    expect(text!.includes(MARK), "the failure prints a tag or a statement").toBe(false);
    expect(text).toContain("7");
  });

  // The checks on a whole module, on a module of the marked list: it names no server variable, and
  // each step changes it.
  const moduleOf = (entries: Entries) => `// GENERATED FILE\nexport interface EmbeddedMigration {}\n\n${MIGRATIONS_EXPORT}${JSON.stringify(entries, null, 2)};\n`;
  const marked = moduleOf(was);
  const statement = `SELECT '${MARK}';`;
  it.each([
    ["the module names UNIIVERSE_AUTH_SECRET", () => expectModuleNames(marked, "UNIIVERSE_AUTH_SECRET"), "UNIIVERSE_AUTH_SECRET"],
    ["a step that changes the marked statement", () => expectStepKeeps((code) => code.replace(statement, `SELECT '${MARK}' ;`), marked, "the step"), "migration 7"],
    ["a step that adds a migration", () => expectStepKeeps(() => moduleOf([...was, { ...was[0]!, idx: 8, tag: `0008_${MARK}` }]), marked, "the step"), "the number of migrations"],
    ["a step that leaves a module of another shape", () => expectStepKeeps((code) => code.replace(statement, `SELECT "${MARK}";`), marked, "the step"), "another shape"],
  ])("prints what the check names, never the module: %s", (_, check, names) => {
    const text = printed(check);
    expect(text, "the check fails on this module").not.toBeNull();
    expect(text!.includes(MARK), "the failure prints the module").toBe(false);
    expect(text).toContain(names);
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

  it("stops the build when a statement is all comment, which would be left empty, naming its migration by idx, never by tag", () => {
    let message = "";
    try {
      withoutMigrationComments(generated([{ ...entry(["SELECT 1;", "-- nothing but this\n-- and this"]), tag: "0000_MARKED_NAME" }]));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^unexpected migrations module shape: a statement of migration 0 is all comment/);
    expect(message.includes("MARKED_NAME"), "the message names the tag").toBe(false);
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

describe("the owner-only account migrations, as the desktop's builds ship them", () => {
  // What the build's transform makes of the real module (both flavors run it), against the module.
  const shipped = hooks(migrationComments({ module: modulePath })).transform.call({}, real, modulePath)!.code;
  const before = parseMigrationsModule(real);
  const after = parseMigrationsModule(shipped);
  const commentsOnly = parseMigrationsModule(withoutMigrationComments(real));
  /** A statement that picks an account by its name, written into the SQL (M1-BLD-2's reviewer's pattern). */
  const NAMED_ACCOUNT = /lower\((?:\w+\.)?"username"\) = '[^']+'/g;
  const named = (entries: { statements: string[] }[]) => entries.flatMap((entry) => entry.statements.flatMap((statement) => statement.match(NAMED_ACCOUNT) ?? [])).length;
  const OWNER_ONLY = [9, 55];

  it("leave no statement that picks an account by a name written into it (the module itself holds 6)", () => {
    expect(named(before.entries)).toBe(6);
    expect(named(after.entries)).toBe(0);
  });

  // These assertions compare without printing the statements or the tags: a failure's output, in a
  // public job's log too, names no account.
  it("run a no-op in place of each statement of migrations 9 and 55, whose idx, tag, hash and number of statements stay", () => {
    for (const idx of OWNER_ONLY) {
      const was = before.entries.find((entry) => entry.idx === idx)!;
      const now = after.entries.find((entry) => entry.idx === idx)!;
      expect(now.statements.length, `migration ${idx}: its number of statements`).toBe(was.statements.length);
      expect(now.statements.every((statement) => statement === "SELECT 1;"), `migration ${idx}: every statement is the no-op`).toBe(true);
      expect(now.tag === was.tag && now.hash === was.hash, `migration ${idx}: its tag and hash stay`).toBe(true);
    }
  });

  it("leave every other migration as the comment rewrite leaves it, and the module's lines, and rewrite their own output to itself", () => {
    expect(after.entries.filter((entry) => !OWNER_ONLY.includes(entry.idx))).toEqual(commentsOnly.entries.filter((entry) => !OWNER_ONLY.includes(entry.idx)));
    expect(after.entries).toHaveLength(before.entries.length);
    expect(after.head).toBe(before.head);
    expect(shipped.split("\n")).toHaveLength(real.split("\n").length);
    const step = hooks(migrationComments({ module: modulePath }));
    expectStepKeeps((code) => step.transform.call({}, code, modulePath)!.code, shipped, "the build's step, run on its own output");
  });

  it("make, through the copy's own preparation, the copy the web's list makes: its ledger, schema and rows", async () => {
    // What a copy holds after each list, on a fresh in-memory PGlite: compared as text, so a failure
    // prints no tag.
    const made = async (migrations: readonly EmbeddedMigration[]) => {
      const pg = new PGlite();
      try {
        const { applied } = await prepareLocalDatabase(pg, { migrations });
        const rows = async (query: string) => JSON.stringify((await pg.query(query)).rows);
        const tables = (await pg.query<{ name: string }>("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows.map((row) => row.name);
        const counts: number[] = [];
        for (const table of tables) counts.push((await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM public."${table}"`)).rows[0]!.n);
        return {
          applied: applied.length,
          ledger: await rows("SELECT tag, hash FROM uniiverse_migrations ORDER BY tag"),
          columns: await rows("SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2"),
          indexes: await rows("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"),
          constraints: await rows("SELECT conrelid::regclass::text AS on_table, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2"),
          rows: JSON.stringify(tables.map((table, i) => [table, counts[i]])),
        };
      } finally {
        await pg.close();
      }
    };
    const web = await made(EMBEDDED_MIGRATIONS);
    const desktop = await made(after.entries);
    expect(web.applied).toBe(before.entries.length);
    expect(desktop.applied).toBe(before.entries.length);
    for (const part of ["ledger", "columns", "indexes", "constraints", "rows"] as const) expect(desktop[part] === web[part], `the copy's ${part}`).toBe(true);
  }, 120_000);

  it("stop the build when migration 9 or 55 is not the file whose statements are left out: its hash changed", () => {
    const step = hooks(migrationComments({ module: modulePath }));
    for (const idx of OWNER_ONLY) {
      const changed = `${MIGRATIONS_EXPORT}${JSON.stringify([{ idx, tag: "0000_test", hash: "b".repeat(64), statements: ["SELECT 1;"] }], null, 2)};\n`;
      expect(() => step.transform.call({}, changed, modulePath), `migration ${idx}`).toThrow(new RegExp(`^unexpected migrations module shape: migration ${idx} is not the owner-only account migration`));
    }
  });
});
