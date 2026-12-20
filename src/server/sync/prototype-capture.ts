import { replicatedTable } from "@/sync/prototype-catalogue";
import { captureTables, type CaptureTable } from "./capture";

/*
  The capture the sync prototype's reader filters the log by (src/server/sync/pull.ts), until the
  read path replaces that reader (PLAN-phase9 9m): the generator's tables, keys, held projections
  and rules (capture.ts), with the owners and row filters of the prototype's own model
  (src/sync/prototype-catalogue.ts). It differs from the catalogue's rule model in two places:
  - riot_accounts is logged under its player, whose profile the prototype's scope tests; the rule
    model logs it under the account itself, for its account sets, and a move between players
    reaches a device through the scope's digest, which the prototype's narrowing cannot read;
  - every lineup and its places are logged, as the prototype sends every lineup; the rule model
    logs the current lineup's alone.
  Only the prototype's suite and scripts install it (tests/db/sync-protocol.test.ts,
  scripts/sync-measure.ts, apps/desktop/scripts/make-scale-data.ts). The migration installs the
  generator's own (PLAN-phase9 9j), and this file goes with pull.ts.
*/

/** The generator's tables, each that the prototype reads with the prototype's owner and filter. */
export function prototypeCaptureTables(): CaptureTable[] {
  return captureTables().map((t) => {
    const prototype = t.kind === "replicated" ? replicatedTable(t.table) : undefined;
    if (!prototype) return t;
    const owner = prototype.audience.kind === "player" ? `t."${prototype.audience.owner.column}"` : null;
    return { ...t, owner, filter: prototype.rows ?? null };
  });
}
