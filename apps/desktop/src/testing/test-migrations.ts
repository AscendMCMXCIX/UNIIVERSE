/*
  The test migrations, for the browser tests of the local copy: this build's first n migrations
  (?migrations=upto:<n>), which make the copy an older release would have made, or this build's
  migrations followed by fixtures (?migrations=extra:<fixture>,…), which block an upgrade with data,
  slow one down, edit one already applied or break one. Each fixture is tagged e2e_… with a fixed
  hash.

  Test flavor only: the test start inputs parse the parameter (start-inputs.ts) and pass it to the
  test worker (db.worker.ts), which builds the list from it. The release build holds neither module,
  and its scan refuses the tags in any file (scripts/release-scan.mjs, check d).
*/
import type { EmbeddedMigration } from "../../../../src/server/db/migrations.generated";
import type { MigrationRequest } from "../platform/db-worker-body";

const fixture = (idx: number, tag: string, statements: string[], hash = `${tag}-fixture`): EmbeddedMigration => ({ idx, tag, hash, statements });

/** The fixtures, by the name ?migrations=extra: gives them. */
export const TEST_FIXTURES: Readonly<Record<string, EmbeddedMigration>> = {
  "e2e-table": fixture(9001, "e2e_table", ["CREATE TABLE e2e_t (x int)"]),
  // Fails with 23502 once e2e_t holds a NULL: an upgrade the data blocks.
  "e2e-not-null": fixture(9002, "e2e_not_null", ["ALTER TABLE e2e_t ALTER x SET NOT NULL"]),
  // pg_sleep waits in PGlite too: an upgrade long enough to see. The rows after it (about 3.6 MB, in a
  // table with no page yet) are writes a disk filled during the wait refuses (copy-lifecycle case 15):
  // empty tables alone can fit in space the copy's files already hold, as they do since 0077.
  "e2e-slow": fixture(9003, "e2e_slow", ["CREATE TABLE e2e_slow (x int)", "SELECT pg_sleep(4)", "INSERT INTO e2e_slow SELECT generate_series(1, 100000)"]),
  // e2e-table's tag with other SQL and another hash: a migration edited after it was applied.
  "e2e-table-edited": fixture(9001, "e2e_table", ["CREATE TABLE e2e_t (x int, y int)"], "e2e_table-fixture-edited"),
  // 42P01 on any database.
  "e2e-broken": fixture(9005, "e2e_broken", ["ALTER TABLE e2e_missing ADD COLUMN x int"]),
};

/** ?migrations=, read: upto:<n> or extra:<fixture>,…; absent or empty for this build's list. */
export function parseMigrations(value: string | null): MigrationRequest | undefined {
  if (value === null || value === "") return undefined;
  const upto = /^upto:([0-9]+)$/.exec(value);
  if (upto) return { upto: Number(upto[1]) };
  const extra = /^extra:(.+)$/.exec(value);
  if (extra) {
    const names = (extra[1] as string).split(",");
    const unknown = names.filter((name) => !Object.hasOwn(TEST_FIXTURES, name));
    if (unknown.length) throw new Error(`?migrations=: no test migration ${unknown.map((name) => JSON.stringify(name)).join(", ")} (there are ${Object.keys(TEST_FIXTURES).join(", ")})`);
    return { extra: names };
  }
  throw new Error(`?migrations= takes upto:<n> or extra:<fixture>,…, not ${JSON.stringify(value)}`);
}

/** The list a request makes of this build's migrations: the test worker's (db.worker.ts). */
export function testMigrationList(request: MigrationRequest, embedded: readonly EmbeddedMigration[]): EmbeddedMigration[] {
  const { upto, extra = [] } = request;
  if (upto !== undefined && !(Number.isInteger(upto) && upto >= 1 && upto <= embedded.length)) throw new Error(`?migrations=upto:${upto}: this build has migrations 1 to ${embedded.length}`);
  const fixtures = extra.map((name) => {
    const found = Object.hasOwn(TEST_FIXTURES, name) ? TEST_FIXTURES[name] : undefined;
    if (!found) throw new Error(`?migrations=: no test migration ${JSON.stringify(name)}`);
    return found;
  });
  return [...(upto === undefined ? embedded : embedded.slice(0, upto)), ...fixtures];
}
