import { describe, expect, it } from "vitest";
import { CACHED, REPLICATED, replicatedTable, storedTable, type TableRule } from "./catalogue";
import { canonicalTable, tableDigest } from "./digest";

/*
  Per-table digests (catalogue-privacy.md §3.8): taken over canonical JSON built from the rule
  objects, so neither the order they are written in nor a CRLF checkout of the files that hold them
  changes a digest; and each thing a digest covers (the key, the row rule, the build's columns and
  their rules, the retention bounds, the stand-in key) changes it.
*/

const columnsOf = (rule: TableRule) => Object.keys(rule.columns);

/** The same value with every object's keys in reverse order, at every depth. */
function reversed<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reversed) as T;
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reversed(v)])) as T;
  return value;
}

describe("a table's digest", () => {
  it("is 22 base64url characters, and differs between the catalogue's tables", async () => {
    const digests = await Promise.all([...REPLICATED, ...CACHED].map((rule) => tableDigest(rule, { columns: columnsOf(rule), keyId: "0123456789abcdef", heldFrom: 1_767_830_400_000 })));
    for (const digest of digests) expect(digest).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(new Set(digests).size).toBe(digests.length);
  });

  it("does not depend on the order of the rule's keys, of its columns, of its set lists, or of the build's column list", async () => {
    for (const rule of [...REPLICATED, ...CACHED]) {
      const inputs = { columns: columnsOf(rule), keyId: "k", heldFrom: 1 };
      const shuffled: TableRule = {
        ...reversed(rule),
        // The key keeps its order: it is the order the key's values travel in.
        key: rule.key,
        columns: Object.fromEntries(
          Object.entries(rule.columns)
            .reverse()
            .map(([column, r]) => [column, r.kind === "to" ? reversed({ ...r, sets: [...r.sets].reverse() }) : reversed(r)]),
        ),
        rows: { ...reversed(rule.rows), ...(rule.rows.sets ? { sets: [...rule.rows.sets].reverse() } : {}) },
      };
      expect(await tableDigest(shuffled, { ...inputs, columns: [...inputs.columns].reverse() }), rule.table).toBe(await tableDigest(rule, inputs));
    }
  });

  it("does not depend on line endings or white space in the SQL it holds (a CRLF checkout)", async () => {
    for (const rule of [...REPLICATED, ...CACHED].filter((r) => r.rows.filter || r.rows.gates)) {
      const crlf: TableRule = {
        ...rule,
        rows: {
          ...rule.rows,
          ...(rule.rows.filter ? { filter: `\r\n  ${rule.rows.filter.replace(/ /g, "\r\n    ")}\r\n` } : {}),
          ...(rule.rows.gates ? { gates: rule.rows.gates.map((g) => ({ ...g, where: g.where.replace(/ /g, "\r\n\t") })) } : {}),
        },
      };
      const inputs = { columns: columnsOf(rule) };
      expect(await tableDigest(crlf, inputs), rule.table).toBe(await tableDigest(rule, inputs));
    }
  });

  it("changes with the key's order, the row rule, a column's rule, and a column the build adds or lacks", async () => {
    const players = replicatedTable("players")!;
    const inputs = { columns: columnsOf(players) };
    const base = await tableDigest(players, inputs);
    const changed: TableRule[] = [
      { ...players, rows: { ...players.rows, sets: ["R", "K", "D", "self"] } },
      { ...players, rows: { ...players.rows, filter: "t.archived_at IS NULL" } },
      { ...players, columns: { ...players.columns, notes: { kind: "send" } } },
      { ...players, columns: { ...players.columns, riot_id: { kind: "to", sets: ["self", "D"], by: "player", else: { null: true } } } },
    ];
    for (const rule of changed) expect(await tableDigest(rule, inputs)).not.toBe(base);
    expect(await tableDigest(players, { columns: inputs.columns.filter((c) => c !== "riot_id") })).not.toBe(base);
    const pools = storedTable("player_role_pools")!;
    expect(await tableDigest({ ...pools, key: [...pools.key].reverse() }, { columns: columnsOf(pools) })).not.toBe(await tableDigest(pools, { columns: columnsOf(pools) }));
  });

  it("holds the stand-in key's check only for tables with stand-ins, and the retention floor only for tables with retention", async () => {
    for (const rule of [...REPLICATED, ...CACHED]) {
      const columns = columnsOf(rule);
      const standIns = Object.values(rule.columns).some((r) => r.kind === "standIn");
      const a = await tableDigest(rule, { columns, keyId: "aaaaaaaaaaaaaaaa", heldFrom: 1 });
      expect(a !== (await tableDigest(rule, { columns, keyId: "bbbbbbbbbbbbbbbb", heldFrom: 1 })), `${rule.table}: keyId`).toBe(standIns);
      expect(a !== (await tableDigest(rule, { columns, keyId: "aaaaaaaaaaaaaaaa", heldFrom: 2 })), `${rule.table}: heldFrom`).toBe(Boolean(rule.retention));
    }
    expect([...REPLICATED, ...CACHED].filter((r) => Object.values(r.columns).some((c) => c.kind === "standIn")).map((r) => r.table)).toEqual(["riot_accounts", "match_details", "match_timelines", "last_known_ranks"]);
    expect(REPLICATED.filter((r) => r.retention).map((r) => r.table)).toEqual(["account_matches", "rank_snapshots"]);
  });

  it("is taken over the rule objects, not the text of the files that hold them", () => {
    const text = canonicalTable(replicatedTable("app_settings")!, { columns: ["key", "value", "updated_at"] });
    expect(text).not.toMatch(/\r|\n|  /);
    expect(JSON.parse(text)).toMatchObject({ table: "app_settings", key: ["key"] });
  });
});
