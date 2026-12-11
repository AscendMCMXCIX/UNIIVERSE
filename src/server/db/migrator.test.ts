import { describe, expect, it } from "vitest";
import { ledgerState, type LedgerRow } from "./migrator";
import { EMBEDDED_MIGRATIONS, type EmbeddedMigration } from "./migrations.generated";

/*
  ledgerState: how a database's ledger stands against a build's list. The migrator applies by tag
  alone (tests/db/migrate.test.ts holds runMigrations to the same answers on a real database), and
  the desktop's opening check (local copy step 2) is to refuse a copy with unknown tags or changed
  hashes before migrating it. Synthetic migrations only.
*/

const migration = (idx: number, tag: string): EmbeddedMigration => ({ idx, tag, hash: `sha-${tag}`, statements: [`SELECT ${idx}`] });
const row = (m: EmbeddedMigration, hash = m.hash): LedgerRow => ({ tag: m.tag, hash });

const a = migration(0, "0001_a");
const b = migration(1, "0002_b");
const c = migration(2, "0003_c");
const list = [a, b, c];

describe("ledgerState", () => {
  it("has every migration pending, in journal order, on an empty ledger", () => {
    expect(ledgerState([], list)).toEqual({ pending: ["0001_a", "0002_b", "0003_c"], unknown: [], changed: [] });
  });

  it("has nothing pending, unknown or changed when the ledger holds the whole list, in any row order", () => {
    expect(ledgerState([row(c), row(a), row(b)], list)).toEqual({ pending: [], unknown: [], changed: [] });
  });

  it("has the missing tags pending wherever they sit, in journal order", () => {
    expect(ledgerState([row(b)], list).pending).toEqual(["0001_a", "0003_c"]);
    expect(ledgerState([row(a), row(c)], list).pending).toEqual(["0002_b"]);
  });

  it("keeps journal order, never tag order, for tags out of order: a held 0066 merged after 0067", () => {
    // The held migration keeps its lower number but lands later in the journal.
    const before = migration(0, "0065_before");
    const later = migration(1, "0067_later");
    const held = migration(2, "0066_held");
    const journal = [before, later, held];
    expect(ledgerState([row(before)], journal).pending).toEqual(["0067_later", "0066_held"]);
    // 0067 already applied: 0066 is still pending, never skipped for coming after it.
    expect(ledgerState([row(before), row(later)], journal).pending).toEqual(["0066_held"]);
  });

  it("names ledger tags the build lacks as unknown, in ledger order, and nothing else", () => {
    const newer = { tag: "0004_newer", hash: "sha-0004_newer" };
    const newest = { tag: "0005_newest", hash: "sha-0005_newest" };
    expect(ledgerState([row(a), newest, row(b), newer, row(c)], list)).toEqual({ pending: [], unknown: ["0005_newest", "0004_newer"], changed: [] });
    // A copy a newer build made can also lack a migration this build has.
    expect(ledgerState([row(a), newer], list)).toEqual({ pending: ["0002_b", "0003_c"], unknown: ["0004_newer"], changed: [] });
  });

  it("names shared tags whose hash differs as changed, in journal order, and never as pending", () => {
    expect(ledgerState([row(c, "edited"), row(a), row(b, "edited too")], list)).toEqual({ pending: [], unknown: [], changed: ["0002_b", "0003_c"] });
    expect(ledgerState([row(b, "edited")], list)).toEqual({ pending: ["0001_a", "0003_c"], unknown: [], changed: ["0002_b"] });
  });

  it("compares with the embedded list by default", () => {
    const tags = EMBEDDED_MIGRATIONS.map((m) => m.tag);
    expect(ledgerState([])).toEqual({ pending: tags, unknown: [], changed: [] });
    expect(ledgerState(EMBEDDED_MIGRATIONS.map((m) => row(m)))).toEqual({ pending: [], unknown: [], changed: [] });
    const [first, ...rest] = EMBEDDED_MIGRATIONS;
    expect(ledgerState(rest.map((m) => row(m)))).toEqual({ pending: [first!.tag], unknown: [], changed: [] });
  });
});
