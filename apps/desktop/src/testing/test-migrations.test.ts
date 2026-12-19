import { describe, expect, it } from "vitest";
import { EMBEDDED_MIGRATIONS } from "@/server/db/migrations.generated";
import { expectSameList } from "../../build/migration-checks.ts";
import { appliedAsCompared } from "../../e2e/applied-migrations";
import { parseMigrations, TEST_FIXTURES, testMigrationList } from "./test-migrations";

/*
  The test migrations (test-migrations.ts): ?migrations= read by the test start inputs, the list the
  test worker makes of it, and how the lifecycle spec compares the migrations a start applied
  (e2e/applied-migrations.ts). The release entry ignoring the request is db-worker-body.test.ts's;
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
    // The rows e2e-slow writes after its wait are what a disk filled during it refuses (copy-lifecycle case 15).
    const slow = TEST_FIXTURES["e2e-slow"]?.statements ?? [];
    expect(slow.findIndex((statement) => statement.startsWith("INSERT INTO e2e_slow "))).toBeGreaterThan(slow.indexOf("SELECT pg_sleep(4)"));
  });
});

describe("a start's applied migrations, as the lifecycle spec compares them (e2e/applied-migrations.ts)", () => {
  it("keeps a fixture's tag and cuts any other to its number, so that a failed comparison prints no other tag", () => {
    const MARK = "MARKED_NAME";
    // A copy made empty applies every migration, 9 and 55 among them.
    const compared = appliedAsCompared([`0009_${MARK}`, `0055_${MARK}_too`, "e2e_table"]);
    expect(compared.some((label) => label.includes(MARK)), "a tag other than a fixture's, whole").toBe(false);
    expect(compared).toEqual(["0009", "0055", "e2e_table"]);
    // Every fixture by its tag; every migration of this build by a number (counted, never printed).
    const fixtures = Object.values(TEST_FIXTURES).map((fixture) => fixture.tag);
    expect(appliedAsCompared(fixtures)).toEqual(fixtures);
    const labels = appliedAsCompared(EMBEDDED_MIGRATIONS.map((migration) => migration.tag));
    expect(labels.filter((label) => !/^\d{4}$/.test(label)).length, "this build's migrations compared by more than their number").toBe(0);
    expect(labels).toHaveLength(EMBEDDED_MIGRATIONS.length);
  });
});
