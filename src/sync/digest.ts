import type { ColumnRule, RowRule, TableRule } from "./catalogue";

/*
  Per-table digests (docs/2.0/design/phase-9/catalogue-privacy.md §3.8).

  A table's digest is sha256 over canonical JSON built from its rule objects, never from file text,
  so neither the order things are written in nor a CRLF checkout changes it: object keys are sorted,
  set lists are sorted, the SQL of filters has its white space collapsed. It covers the key, the row
  rule, the rules of the columns the build knows, the retention bounds and, for a table that holds
  stand-ins, the stand-in key's check (keyId). The server sends `tables: {name: digest}` from its own
  build; the device works out its own from its catalogue and the copy's migrated columns, and tracks
  the two apart, so differing builds do not loop. A changed digest refills the table.

  Web Crypto, not node:crypto: the device computes it too (src/app/client-imports.test.ts).
*/

/**
 * The semantics the rule objects do not show: how rules.ts and redact.ts apply them. Raised with any
 * change to either that changes what a viewer holds, so every table refills once.
 */
export const RULES_VERSION = 1;

export interface DigestInputs {
  /** The columns the build knows: the server's compiled schema, or the copy's migrated columns. */
  columns: readonly string[];
  /** The stand-in key's check (src/server/sync/stand-in.ts standInKeyId), for tables with stand-ins. */
  keyId?: string | null;
  /** The retention floor in milliseconds (heldFrom), for tables with retention. */
  heldFrom?: number | null;
}

const sqlText = (text: string): string => text.replace(/\s+/g, " ").trim();

function rowsValue(rows: RowRule): unknown {
  return {
    viewers: rows.viewers,
    sets: rows.sets ? [...rows.sets].sort() : null,
    all: rows.all ?? null,
    filter: rows.filter === undefined ? null : sqlText(rows.filter),
    gates: rows.gates ? rows.gates.map((g) => ({ where: sqlText(g.where), viewers: g.viewers })).sort((a, b) => (a.where < b.where ? -1 : a.where > b.where ? 1 : 0)) : null,
    together: rows.together ?? null,
  };
}

function columnValue(rule: ColumnRule): unknown {
  return rule.kind === "to" ? { ...rule, sets: [...rule.sets].sort() } : rule;
}

/** Object keys sorted at every depth; arrays kept in their order; undefined dropped. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/** The canonical JSON a table's digest is taken over. */
export function canonicalTable(rule: TableRule, inputs: DigestInputs): string {
  const known = new Set(inputs.columns);
  const standIns = Object.values(rule.columns).some((r) => r.kind === "standIn");
  return JSON.stringify(
    canonical({
      digest: "uniiverse:sync-table:v1",
      rules: RULES_VERSION,
      table: rule.table,
      // In its order: a key's order is the order its values travel in.
      key: [...rule.key],
      ids: rule.ids ?? null,
      rows: rowsValue(rule.rows),
      columns: Object.fromEntries(
        Object.entries(rule.columns)
          .filter(([column]) => known.has(column))
          .map(([column, r]) => [column, columnValue(r)]),
      ),
      retention: rule.retention ? { kind: rule.retention, heldFrom: inputs.heldFrom ?? null } : null,
      keyId: standIns ? (inputs.keyId ?? null) : null,
    }),
  );
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A table's digest: base64url(sha256(canonical JSON)), its first 22 characters (132 bits). */
export async function tableDigest(rule: TableRule, inputs: DigestInputs): Promise<string> {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalTable(rule, inputs))));
  return base64url(digest).slice(0, 22);
}
