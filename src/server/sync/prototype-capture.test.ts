import { describe, expect, it } from "vitest";
import { REPLICATED as PROTOTYPE } from "@/sync/prototype-catalogue";
import { captureTables } from "./capture";
import { prototypeCaptureTables } from "./prototype-capture";

/*
  The capture the sync prototype's reader filters the log by (prototype-capture.ts), until the read
  path replaces that reader (PLAN-phase9 9m): the generator's tables, keys and held projections,
  with the prototype model's owners and filters.
*/

describe("the prototype's capture", () => {
  it("is the generator's, but for the prototype's owners and filters: riot_accounts by its player, and every lineup with its places", () => {
    const generated = captureTables();
    const prototype = prototypeCaptureTables();
    expect(prototype.map((t) => t.table)).toEqual(generated.map((t) => t.table));
    for (const [i, t] of prototype.entries()) expect({ ...t, owner: null, filter: null }, t.table).toEqual({ ...generated[i]!, owner: null, filter: null });
    const differs = prototype.filter((t, i) => t.owner !== generated[i]!.owner || t.filter !== generated[i]!.filter).map((t) => t.table);
    expect(differs).toEqual(["riot_accounts", "lineups", "lineup_slots", "lineup_substitutes"]);

    const spec = (name: string) => prototype.find((t) => t.table === name)!;
    expect(spec("riot_accounts")).toMatchObject({ owner: 't."player_id"', filter: "t.owner_type = 'player'" });
    for (const name of ["lineups", "lineup_slots", "lineup_substitutes"]) expect(spec(name), name).toMatchObject({ owner: null, filter: null });
    // Every table the prototype reads is logged under the owner its reader filters by, with its row filter.
    for (const p of PROTOTYPE) {
      expect(spec(p.table).owner, p.table).toBe(p.audience.kind === "player" ? `t."${p.audience.owner.column}"` : null);
      expect(spec(p.table).filter, p.table).toBe(p.rows ?? null);
    }
  });
});
