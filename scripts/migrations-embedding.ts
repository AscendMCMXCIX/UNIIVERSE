/*
  The embedded migrations, worked out from a drizzle folder: the pure part of
  scripts/embed-migrations.ts, which writes src/server/db/migrations.generated.ts, and of
  src/server/db/migrations-embedded.test.ts, which holds the committed module equal to what it
  would write, so the module cannot drift from drizzle/.

  - the journal's entries in idx order, each with its file (a journal entry without its file throws);
  - each file's statements, split on drizzle-kit's "--> statement-breakpoint";
  - each file's sha256, which the ledger records (the desktop's opening check is to compare it);
  - the module's text. Its shape is a contract: the desktop's release build (phase 7, release
    build step 4) is to parse the EMBEDDED_MIGRATIONS array (JSON.stringify(entries, null, 2)) to
    drop the statements' leading comments, refusing any other shape.

  .gitattributes keeps every text file LF, so the hashes are the same on every host.
*/
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** One embedded migration, as src/server/db/migrations.generated.ts declares it. */
export interface EmbeddedEntry {
  idx: number;
  tag: string;
  hash: string;
  statements: string[];
}

/** The migrations of a drizzle folder (its meta/_journal.json and its .sql files), in journal order. */
export function embeddedMigrations(dir: string): EmbeddedEntry[] {
  const journal = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: Array<{ idx: number; tag: string; when: number }>;
  };

  const files = new Set(readdirSync(dir).filter((f) => f.endsWith(".sql")));
  return journal.entries
    .sort((a, b) => a.idx - b.idx)
    .map((e) => {
      const file = `${e.tag}.sql`;
      if (!files.has(file)) throw new Error(`Migration file missing for journal entry ${e.tag}`);
      const sql = readFileSync(join(dir, file), "utf8");
      const statements = sql
        .split("--> statement-breakpoint")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      return { idx: e.idx, tag: e.tag, hash: createHash("sha256").update(sql).digest("hex"), statements };
    });
}

/** The text of src/server/db/migrations.generated.ts for these entries. */
export function embeddedModule(entries: readonly EmbeddedEntry[]): string {
  return `// GENERATED FILE — do not edit. Run \`pnpm db:generate\` to regenerate.
// Embedded copies of the SQL migrations under ./drizzle so the app can migrate itself at startup
// on any host without filesystem access to the migrations folder.
export interface EmbeddedMigration {
  idx: number;
  tag: string;
  hash: string;
  statements: string[];
}

export const EMBEDDED_MIGRATIONS: EmbeddedMigration[] = ${JSON.stringify(entries, null, 2)};
`;
}
