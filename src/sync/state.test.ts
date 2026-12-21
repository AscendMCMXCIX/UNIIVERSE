import { describe, expect, it } from "vitest";
import { encodeCursor } from "./protocol";
import { newState, parseSyncState, type SyncStateV2 } from "./state";

/*
  The state's strict parser (PLAN-phase9 K3; client.md 3.2): a state that is not exactly a version 2
  state is no state, and the runner empties the copy and syncs it in full (cause "rebuild").
*/

const cursor = encodeCursor({ xid: 812n, id: 4n, e8: "AbCdEfGh", u8: "Zz09_-Yx" });

function full(): SyncStateV2 {
  const state = newState({ schemaLevel: "77:tag", serverOrigin: "https://sync.invalid", copyId: "copy" });
  return {
    ...state,
    cursor,
    scope: { userId: "u", self: "p1", admin: false, rights: ["view-team"], roster: ["p1"], kept: [], directory: ["p2"], stats: ["p1"], coPlayers: [], linked: ["a1"], accounts: ["a1"], coAccounts: [], digest: "d" },
    keyId: "k1",
    heldFrom: 1_767_830_400_000,
    tables: { players: { server: "s", client: "c" }, lineups: { server: null, client: "c" } },
    refillPending: ["players"],
    counts: { players: 3 },
    caughtUpAt: null,
    client: {
      ...state.client,
      generation: 2,
      firstCaughtUpAt: 1_800_000_000_000,
      snapshot: { full: { cause: "memory-start", reason: "suspended" }, cursor, scopeDigest: "d", tablesDigest: "t", done: ["teams"], table: "players", after: "k", limit: 500 },
      resyncs: [1_800_000_000_000],
      fp: { players: ["-9223372036854775808", 3], teams: ["0", 0] },
      tablesDigest: "AbC-_1 opaque, as the server sent it",
    },
  };
}

describe("parseSyncState", () => {
  it("reads a new state and a full one, as copies", () => {
    const fresh = newState({ schemaLevel: "1:a", serverOrigin: "https://sync.invalid", copyId: null });
    expect(parseSyncState(fresh)).toEqual(fresh);
    const state = full();
    const read = parseSyncState(state)!;
    expect(read).toEqual(state);
    read.client.fp.players![1] = 99;
    expect(state.client.fp.players![1]).toBe(3);
  });

  it("refuses anything that is not exactly a version 2 state", () => {
    const changed = (change: (s: Record<string, unknown> & SyncStateV2) => void) => {
      const s = structuredClone(full()) as Record<string, unknown> & SyncStateV2;
      change(s);
      return parseSyncState(s);
    };
    const refused = [
      changed((s) => ((s as { protocol: number }).protocol = 1)),
      changed((s) => (s.extra = true)),
      changed((s) => delete (s as Partial<SyncStateV2>).asOf),
      changed((s) => (s.cursor = "812.4")),
      changed((s) => (s.cursor = "812.04.AbCdEfGh.Zz09_-Yx")),
      changed((s) => ((s.scope as unknown as Record<string, unknown>).extra = [])),
      changed((s) => ((s.scope as unknown as Record<string, unknown>).roster = [1])),
      changed((s) => ((s as { heldFrom: unknown }).heldFrom = -1)),
      changed((s) => ((s as { caughtUpAt: unknown }).caughtUpAt = "2026-12-20")),
      changed((s) => ((s.counts as Record<string, unknown>).players = 1.5)),
      changed((s) => ((s.tables as Record<string, unknown>).players = { server: "s" })),
      changed((s) => ((s.client as unknown as Record<string, unknown>).v = 2)),
      changed((s) => ((s.client.fp as Record<string, unknown>).players = ["0x1", 3])),
      changed((s) => ((s.client.fp as Record<string, unknown>).players = ["1", 3, 4])),
      changed((s) => ((s.client.snapshot as unknown as Record<string, unknown>).full = { cause: "later" })),
      changed((s) => ((s.client.snapshot as unknown as Record<string, unknown>).limit = 0)),
      changed((s) => ((s.client as unknown as Record<string, unknown>).resyncs = [Number.NaN])),
      changed((s) => delete (s.client as unknown as Record<string, unknown>).tablesDigest),
      changed((s) => ((s.client as unknown as Record<string, unknown>).tablesDigest = 7)),
    ];
    expect(refused.map((r) => r === null)).toEqual(refused.map(() => true));
    for (const value of [null, undefined, "{}", [], 2]) expect(parseSyncState(value)).toBeNull();
  });
});
