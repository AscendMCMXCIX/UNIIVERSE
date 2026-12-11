import { existsSync } from "node:fs";
import type { Plugin } from "vite";
import { idPath, realKey, WINDOWS } from "./paths.ts";

/*
  The embedded migrations, without their leading comments, in the desktop's build only. The
  migration files' comments explain the web's changes to the people who read them, and some name
  the server's variables (0056 names UNIIVERSE_AUTH_SECRET); the desktop's bundle is to carry no
  server variable. So this step rewrites src/server/db/migrations.generated.ts as the build loads it
  (in the page's build and the worker's: the worker migrates the local copy, and the test flavor's
  in-memory store migrates on the main thread):
    - the module must have exactly the generator's shape (scripts/embed-migrations.ts): its header,
      then `export const EMBEDDED_MIGRATIONS: EmbeddedMigration[] = ` followed by the entries as
      JSON.stringify(entries, null, 2) writes them, then `;` and a line end. Anything else stops the
      build ("unexpected migrations module shape"): a generator that changed is to be read again
      before its output is rewritten;
    - each statement loses its leading full-line `--` comments (and blank lines among them): the
      lines before its first line of SQL, which no string or dollar-quoted body can hold. A comment
      anywhere else stays, since inside a dollar-quoted body it is part of a function's stored text;
    - nothing else changes: each entry's idx, tag and hash, its number of statements, and every
      other character of each statement. A statement that is all comment stops the build, since it
      would become empty;
    - but the two migrations that change the production deployment's own accounts, picked by the
      names written into their SQL (0009, a separate administrator account; 0055, the owner's
      account restored), run a no-op in each statement's place (ADR 0026). A copy runs them only
      when it is made, before any sync, and holds no account then, so on a copy their statements
      change nothing, and the package no longer carries the names their statements hold.
      Their idx, tag, hash and number of statements stay, so a copy's ledger is the one the web
      would record, and the module keeps its lines. Each is known by its idx and its file's hash:
      an entry at that idx with another hash stops the build. 0055's tag, which names an account,
      stays (ADR 0026: the test flavor's copy, made from the web's demo image, is held to the
      build's tags).
  The hash is the migration file's (the generator hashes the raw file), so a copy migrated by either
  build, or by the web, records the same ledger. The web's own migrator reads the module unchanged.
*/

/** The line that starts the entries, as the generator writes it. */
export const MIGRATIONS_EXPORT = "export const EMBEDDED_MIGRATIONS: EmbeddedMigration[] = ";

/** One entry of the module, as the generator writes it. */
interface Entry {
  idx: number;
  tag: string;
  hash: string;
  statements: string[];
}

const KEYS = ["idx", "tag", "hash", "statements"];

function unexpected(why: string): never {
  throw new Error(`unexpected migrations module shape: ${why} (build/migration-comments.ts expects scripts/embed-migrations.ts's output)`);
}

function isEntry(value: unknown): value is Entry {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    JSON.stringify(Object.keys(entry)) === JSON.stringify(KEYS) &&
    Number.isInteger(entry.idx) &&
    typeof entry.tag === "string" &&
    typeof entry.hash === "string" &&
    /^[0-9a-f]{64}$/.test(entry.hash) &&
    Array.isArray(entry.statements) &&
    entry.statements.every((statement) => typeof statement === "string")
  );
}

/** A line of a statement's leading comment: a full-line `--` comment, or a blank line among them. */
const LEADING_LINE = /^[ \t\r]*(?:--[^\n]*)?(?:\n|$)/;

/**
 * A statement without its leading full-line comments: the lines before its first line of SQL. Throws
 * when nothing is left, naming the statement's migration as `of` says (by idx, never by tag: a tag
 * can name an account, and the build's output is public).
 */
export function withoutLeadingComments(statement: string, of = "a migration"): string {
  let rest = statement;
  for (;;) {
    const line = LEADING_LINE.exec(rest);
    if (!line || line[0] === "") break;
    rest = rest.slice(line[0].length);
  }
  if (rest.trim() === "") unexpected(`a statement of ${of} is all comment, and would be left empty`);
  return rest;
}

/** The module's entries, after its shape is checked. */
export function parseMigrationsModule(code: string): { head: string; entries: Entry[] } {
  const at = code.indexOf(MIGRATIONS_EXPORT);
  if (at < 0) unexpected(`no "${MIGRATIONS_EXPORT.trim()}"`);
  if (code.indexOf("EMBEDDED_MIGRATIONS", code.indexOf("EMBEDDED_MIGRATIONS") + 1) >= 0) unexpected("EMBEDDED_MIGRATIONS is named more than once");
  if (at > 0 && code[at - 1] !== "\n") unexpected("the export does not start a line");
  const tail = code.slice(at + MIGRATIONS_EXPORT.length);
  if (!tail.endsWith("];\n")) unexpected("the entries do not end the module with `];` and a line end");
  const json = tail.slice(0, -2);
  let entries: unknown;
  try {
    entries = JSON.parse(json);
  } catch (error) {
    unexpected(`the entries are not JSON (${(error as Error).message})`);
  }
  if (!Array.isArray(entries) || !entries.length) unexpected("the entries are not a list of migrations");
  if (!entries.every(isEntry)) unexpected("an entry is not { idx, tag, hash, statements }");
  if (JSON.stringify(entries, null, 2) !== json) unexpected("the entries are not written as JSON.stringify(entries, null, 2) writes them");
  return { head: code.slice(0, at), entries };
}

/** The module with each statement's leading full-line comments removed, written as the generator writes it. */
export function withoutMigrationComments(code: string): string {
  const { head, entries } = parseMigrationsModule(code);
  return `${head}${MIGRATIONS_EXPORT}${JSON.stringify(withoutComments(entries), null, 2)};\n`;
}

const withoutComments = (entries: Entry[]): Entry[] => entries.map((entry) => ({ ...entry, statements: entry.statements.map((statement) => withoutLeadingComments(statement, `migration ${entry.idx}`)) }));

/**
 * The migrations that change the production deployment's own accounts, picked by names written into
 * their SQL: idx → the SHA-256 of the migration's file, as the module records it.
 */
export const OWNER_ACCOUNT_MIGRATIONS: Readonly<Record<number, string>> = Object.freeze({
  9: "95f8e116f59255f81da6efa7dd74a907140a3c5c52789050c98f36ed124230e9",
  55: "23acb851d8aaef73d1f6458f2433bb3e10c70f9aac8cac0cd9e088775754b64f",
});

/** What the desktop runs in place of each of their statements. */
export const OWNER_ACCOUNT_NO_OP = "SELECT 1;";

/**
 * The entries with a no-op in place of each statement of the owner-only account migrations, their
 * idx, tag, hash and number of statements kept. Throws, naming the idx alone (never the tag, which
 * can name an account), when an entry at one of their idx has another file's hash.
 */
export function withoutOwnerAccountMigrations(entries: readonly Entry[]): Entry[] {
  return entries.map((entry) => {
    const hash = OWNER_ACCOUNT_MIGRATIONS[entry.idx];
    if (hash === undefined) return entry;
    if (entry.hash !== hash) unexpected(`migration ${entry.idx} is not the owner-only account migration whose statements the desktop leaves out: its file's hash changed`);
    return { ...entry, statements: entry.statements.map(() => OWNER_ACCOUNT_NO_OP) };
  });
}

/** The module as the desktop's builds ship it: without its leading comments and without the owner-only account migrations' statements. */
export function desktopMigrations(code: string): string {
  const { head, entries } = parseMigrationsModule(code);
  return `${head}${MIGRATIONS_EXPORT}${JSON.stringify(withoutOwnerAccountMigrations(withoutComments(entries)), null, 2)};\n`;
}

const bare = (id: string) => id.split("?")[0]!;
/** The file name the module goes by, in any spelling of its id (separators, case on Windows). */
const fileName = (id: string) => idPath(bare(id), true).split("/").pop()!.toLowerCase();

export interface MigrationCommentsOptions {
  /** src/server/db/migrations.generated.ts. */
  module: string;
  /** Whether paths follow Windows' rules; the host's by default (the tests pass it). */
  windows?: boolean;
}

/**
 * Rewrites the embedded migrations module without its statements' leading comments and without the
 * owner-only account migrations' statements (desktopMigrations). The build fails if the module is
 * missing, and, at its end, if a module of that file name is in the build's graph unrewritten (its
 * id spelled so that the rewrite missed it).
 */
export function migrationComments(options: MigrationCommentsOptions): Plugin {
  const windows = options.windows ?? WINDOWS;
  const target = realKey(options.module, windows);
  const name = fileName(options.module);
  /** The ids rewritten in this build. */
  const rewritten = new Set<string>();
  let building = false;
  return {
    name: "uniiverse:migration-comments",
    // Before Vite turns the TypeScript into JavaScript, which would rewrite the module's text.
    enforce: "pre",
    configResolved(config) {
      building = config.command === "build";
    },
    buildStart() {
      rewritten.clear();
      if (!existsSync(options.module)) this.error(`${options.module}, the embedded migrations that build/migration-comments.ts rewrites, does not exist: if the module has moved, change vite.config.ts`);
    },
    transform(code, id) {
      if (fileName(id) !== name || realKey(bare(id), windows) !== target) return null;
      rewritten.add(bare(id));
      // Only characters inside the statements' strings change, never a line: the module keeps its
      // lines, so the source map's lines stay right.
      return { code: desktopMigrations(code), map: null };
    },
    buildEnd(error) {
      if (!building || error) return;
      const missed = [...this.getModuleIds()].filter((id) => !id.startsWith("\0") && fileName(id) === name && !rewritten.has(bare(id)));
      if (missed.length) {
        this.error(`${JSON.stringify(missed)}: the embedded migrations, in the build without the rewrite that drops their comments (build/migration-comments.ts). Its id did not match ${options.module} by real path`);
      }
    },
  };
}
