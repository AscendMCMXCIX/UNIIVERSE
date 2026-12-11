import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { embeddedMigrations, embeddedModule } from "../../../scripts/migrations-embedding";
import { EMBEDDED_MIGRATIONS } from "./migrations.generated";

/*
  The embedded migrations are drizzle/'s, worked out again (scripts/migrations-embedding.ts, the
  generator's own code): tags, journal order, hashes and statements. A migration edited or added
  without `pnpm db:generate` fails here, before any database runs the stale list. The module's text
  is held too: the desktop's release build is to parse its EMBEDDED_MIGRATIONS array.
*/

const root = path.resolve(__dirname, "../../..");
const drizzle = path.join(root, "drizzle");
const temporary: string[] = [];

/** A copy of drizzle/'s journal and SQL files (not its snapshots) in a temporary folder. */
function copyOfDrizzle(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "uniiverse-migrations-"));
  temporary.push(dir);
  mkdirSync(path.join(dir, "meta"));
  copyFileSync(path.join(drizzle, "meta", "_journal.json"), path.join(dir, "meta", "_journal.json"));
  for (const file of readdirSync(drizzle).filter((f) => f.endsWith(".sql"))) copyFileSync(path.join(drizzle, file), path.join(dir, file));
  return dir;
}

afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the embedded migrations", () => {
  it("are drizzle/'s, worked out again: tags, journal order, hashes and statements", () => {
    const worked = embeddedMigrations(drizzle);
    expect(worked.map((m) => m.tag)).toEqual(EMBEDDED_MIGRATIONS.map((m) => m.tag));
    expect(worked).toEqual(EMBEDDED_MIGRATIONS);
  });

  it("are written exactly as the generator writes them, the array as JSON.stringify(entries, null, 2)", () => {
    const text = readFileSync(path.join(root, "src", "server", "db", "migrations.generated.ts"), "utf8");
    expect(text).toBe(embeddedModule(embeddedMigrations(drizzle)));
    const declaration = "\nexport const EMBEDDED_MIGRATIONS: EmbeddedMigration[] = ";
    expect(text.split(declaration)).toHaveLength(2);
    expect(text.split(declaration)[1]).toBe(`${JSON.stringify(EMBEDDED_MIGRATIONS, null, 2)};\n`);
  });

  it("notice one changed byte in a migration file", () => {
    const dir = copyOfDrizzle();
    expect(embeddedMigrations(dir)).toEqual(EMBEDDED_MIGRATIONS);
    const target = EMBEDDED_MIGRATIONS[Math.floor(EMBEDDED_MIGRATIONS.length / 2)]!;
    const file = path.join(dir, `${target.tag}.sql`);
    const bytes = readFileSync(file);
    const at = bytes.indexOf("TABLE");
    expect(at).toBeGreaterThanOrEqual(0);
    bytes[at] = "t".charCodeAt(0);
    writeFileSync(file, bytes);
    const worked = embeddedMigrations(dir);
    expect(worked).not.toEqual(EMBEDDED_MIGRATIONS);
    const changed = worked.filter((m, i) => JSON.stringify(m) !== JSON.stringify(EMBEDDED_MIGRATIONS[i]));
    expect(changed.map((m) => m.tag)).toEqual([target.tag]);
    expect(changed[0]!.hash).not.toBe(target.hash);
  });

  it("follow the journal's idx order, whatever order its entries are written in", () => {
    const dir = copyOfDrizzle();
    const journalFile = path.join(dir, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalFile, "utf8")) as { entries: unknown[] };
    journal.entries.reverse();
    writeFileSync(journalFile, JSON.stringify(journal));
    expect(embeddedMigrations(dir)).toEqual(EMBEDDED_MIGRATIONS);
  });

  it("refuse a journal entry whose file is missing", () => {
    const dir = copyOfDrizzle();
    const last = EMBEDDED_MIGRATIONS.at(-1)!;
    rmSync(path.join(dir, `${last.tag}.sql`));
    expect(() => embeddedMigrations(dir)).toThrow(`Migration file missing for journal entry ${last.tag}`);
  });

  it("split each file on drizzle-kit's breakpoints, trimmed and with no empty statement, and hash the whole file", () => {
    // A synthetic folder: drizzle/'s own files happen to have no empty piece to drop.
    const dir = mkdtempSync(path.join(tmpdir(), "uniiverse-migrations-"));
    temporary.push(dir);
    mkdirSync(path.join(dir, "meta"));
    writeFileSync(path.join(dir, "meta", "_journal.json"), JSON.stringify({ entries: [{ idx: 0, tag: "0000_probe", when: 1 }] }));
    const text = "CREATE TABLE probe (id integer);\n--> statement-breakpoint\n\n  CREATE INDEX probe_id ON probe (id);--> statement-breakpoint\n\n";
    writeFileSync(path.join(dir, "0000_probe.sql"), text);
    expect(embeddedMigrations(dir)).toEqual([
      { idx: 0, tag: "0000_probe", hash: createHash("sha256").update(text).digest("hex"), statements: ["CREATE TABLE probe (id integer);", "CREATE INDEX probe_id ON probe (id);"] },
    ]);
  });
});
