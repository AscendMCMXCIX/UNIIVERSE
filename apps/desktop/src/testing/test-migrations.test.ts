import { describe, expect, it } from "vitest";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";
import { expectSameList } from "../../build/migration-checks.ts";
import { parseMigrations, TEST_FIXTURES, testMigrationList } from "./test-migrations";

/*
  The test migrations (test-migrations.ts): ?migrations= read by the test start inputs, and the list
  the test worker makes of it. The release entry ignoring the request is db-worker-body.test.ts's;
  the release scan refusing the tags in any release file is scripts/release-scan.mjs's (check d).
*/

describe("?migrations=", () => {
  it("reads upto:<n> and extra:<fixture>,…, and nothing when absent or empty", () => {
    expect(parseMigrations("upto:70")).toEqual({ upto: 70 });
    expect(parseMigrations("extra:e2e-table,e2e-not-null")).toEqual({ extra: ["e2e-table", "e2e-not-null"] });
    expect(parseMigrations(null)).toBeUndefined();
    expect(parseMigrations("")).toBeUndefined();
  });

  it("refuses a fixture it does not have, and any other form", () => {
    expect(() => parseMigrations("extra:e2e-table,e2e-missing")).toThrow('no test migration "e2e-missing"');
    expect(() => parseMigrations("extra:toString")).toThrow('no test migration "toString"');
    expect(() => parseMigrations("upto:x")).toThrow("takes upto:<n> or extra:<fixture>");
    expect(() => parseMigrations("all")).toThrow("takes upto:<n> or extra:<fixture>");
  });
});

describe("the list a request makes", () => {
  // Compared without printing a tag or a statement (build/migration-checks.ts): a list that went
  // wrong could hold every migration, 9 and 55 among them.
  it("upto: this build's first n migrations, in order", () => {
    expectSameList(testMigrationList({ upto: 3 }, EMBEDDED_MIGRATIONS), EMBEDDED_MIGRATIONS.slice(0, 3), "upto:3");
    expectSameList(testMigrationList({ upto: EMBEDDED_MIGRATIONS.length }, EMBEDDED_MIGRATIONS), EMBEDDED_MIGRATIONS, `upto:${EMBEDDED_MIGRATIONS.length}`);
  });

  it("extra: this build's migrations, then the fixtures in the order asked", () => {
    const list = testMigrationList({ extra: ["e2e-table", "e2e-not-null"] }, EMBEDDED_MIGRATIONS);
    expectSameList(list.slice(0, EMBEDDED_MIGRATIONS.length), EMBEDDED_MIGRATIONS, "extra: this build's migrations first");
    expectSameList(list.slice(EMBEDDED_MIGRATIONS.length), [TEST_FIXTURES["e2e-table"]!, TEST_FIXTURES["e2e-not-null"]!], "extra: then the fixtures asked");
  });

  it("refuses an upto outside this build's migrations, and a fixture it does not have", () => {
    for (const upto of [0, -1, 1.5, EMBEDDED_MIGRATIONS.length + 1]) expect(() => testMigrationList({ upto }, EMBEDDED_MIGRATIONS)).toThrow(`this build has migrations 1 to ${EMBEDDED_MIGRATIONS.length}`);
    expect(() => testMigrationList({ extra: ["e2e-missing"] }, EMBEDDED_MIGRATIONS)).toThrow('no test migration "e2e-missing"');
  });

  it("has the five fixtures, each tagged e2e_ with a fixed hash; the edited one is e2e-table's tag with other SQL and another hash", () => {
    expect(Object.keys(TEST_FIXTURES).sort()).toEqual(["e2e-broken", "e2e-not-null", "e2e-slow", "e2e-table", "e2e-table-edited"]);
    for (const migration of Object.values(TEST_FIXTURES)) {
      expect(migration.tag).toMatch(/^e2e_/);
      expect(migration.hash).toMatch(/^e2e_[a-z_]+-fixture(-edited)?$/);
      expect(EMBEDDED_MIGRATIONS.some((embedded) => embedded.tag === migration.tag)).toBe(false);
    }
    const [table, edited] = [TEST_FIXTURES["e2e-table"], TEST_FIXTURES["e2e-table-edited"]];
    expect(edited?.tag).toBe(table?.tag);
    expect(edited?.hash).not.toBe(table?.hash);
    expect(edited?.statements).not.toEqual(table?.statements);
    expect(TEST_FIXTURES["e2e-slow"]?.statements).toContain("SELECT pg_sleep(4)");
  });
});
