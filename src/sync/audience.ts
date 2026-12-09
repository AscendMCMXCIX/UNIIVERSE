import type { ReplicatedTable } from "./catalogue";

/*
  Who receives a replicated table's rows (docs/2.0/SYNC.md §2): the rule both sides read from the
  catalogue. The server filters what it sends with it (src/server/sync/pull.ts), and the device
  removes what a narrowed scope no longer covers with it (apply.ts). The scope itself, from the
  stored session, is computed only on the server (src/server/sync/scope.ts).
*/

/** The sets of player ids a scope carries, by what a viewer may see of those players. */
export type ScopeSet = "profile" | "stats" | "accounts";

/** Which of the scope's sets a table's rows are filtered by (on which column), or "all" / null (none of it for this viewer). */
export function audienceSet(table: ReplicatedTable, scope: { admin: boolean; rights: readonly string[] }): "all" | null | { column: string; set: ScopeSet } {
  const a = table.audience;
  switch (a.kind) {
    case "signed-in":
      return "all";
    case "admin":
      return scope.admin ? "all" : null;
    case "team":
      return scope.admin || a.anyOf.some((p) => scope.rights.includes(p)) ? "all" : null;
    case "player":
      if (a.owner.kind === "player") return { column: a.owner.column, set: a.need === "stats" ? "stats" : "profile" };
      if (a.need !== "stats") throw new Error(`sync catalogue: ${table.table} is owned by an account, so it needs "stats"`);
      return { column: a.owner.column, set: "accounts" };
  }
}
