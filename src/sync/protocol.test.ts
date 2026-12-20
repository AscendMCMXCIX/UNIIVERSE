import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { Capability, Permission, Session } from "@/server/auth/permissions";
import * as schema from "@/server/db/schema";
import type { DesktopServerFacts } from "@/server/desktop/server-facts";
import type { DesktopRefusalReason } from "@/server/desktop/session-call";
import { REPLICATED } from "./catalogue";
import {
  CHANGE_LOG_RETENTION_DAYS,
  HIDDEN_COPY_MAX_DAYS,
  MAX_VISIBLE_WAIT_MS,
  PROTOCOL_KEYS,
  SUPPORTED_PROTOCOLS,
  SYNC_ERRORS,
  SYNC_PROTOCOL,
  compareCursor,
  cursorFrom,
  encodeCursor,
  identityTags,
  parseCursor,
  type FullCause,
  type FullMark,
  type Known,
  type MemoryReason,
  type Pace,
  type PullAnswer,
  type PullRequest,
  type Resync,
  type SchemaMark,
  type ScopeView,
  type ShellFacts,
  type SnapshotAnswer,
  type SnapshotRequest,
  type StartAnswer,
  type StartRequest,
  type SyncCursor,
  type SyncErrorCode,
  type SyncErrorKind,
  type SyncRefusal,
  type TableChanges,
  type TableRows,
} from "./protocol";

/*
  The sync's contract with installed desktops (src/sync/protocol.ts; docs/2.0/design/phase-9/
  server.md §3.1, PLAN-phase9 9h): the version 2 cursor, the keys, and protocol 2's shapes, whose
  fields are only ever added. The shapes' half is checked when the tests are type-checked (`pnpm
  typecheck`, which `pnpm verify` and CI run): types do not exist when the tests run.
*/

const ROOT = path.resolve(__dirname, "..", "..");
const XID_MAX = 2n ** 64n - 1n; // xid8
const ID_MAX = 2n ** 63n - 1n; // sync_log.id, a bigint
const TAG_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const randomBig = (max: bigint) => BigInt(`0x${randomBytes(8).toString("hex")}`) % (max + 1n);
const randomTag = () => Array.from(randomBytes(8), (b) => TAG_CHARS[b % 64]).join("");
const cursor = (xid: bigint, id: bigint, e8 = "AAAAAAAA", u8 = "BBBBBBBB"): SyncCursor => ({ xid, id, e8, u8 });
/** The order a cursor stands for: its transaction id, then its entry id, as numbers. */
const order = (a: SyncCursor, b: SyncCursor) => (a.xid !== b.xid ? (a.xid < b.xid ? -1 : 1) : a.id !== b.id ? (a.id < b.id ? -1 : 1) : 0);
/** The first 8 base64url characters of sha256(text), computed apart from protocol.ts. */
const tag = (text: string) => createHash("sha256").update(text, "utf8").digest("base64url").slice(0, 8);

describe("the version 2 cursor", () => {
  it("round-trips through encodeCursor and parseCursor, at the bounds and at random", () => {
    const cursors = [
      cursor(0n, 0n),
      cursor(1n, 0n, "-_-_-_-_", "zz09AZaz"),
      cursor(2n ** 32n, 1n),
      cursor(2n ** 53n + 1n, 2n ** 53n + 1n), // past a JavaScript number's exact integers
      cursor(XID_MAX, ID_MAX),
      ...Array.from({ length: 200 }, () => cursor(randomBig(XID_MAX), randomBig(ID_MAX), randomTag(), randomTag())),
    ];
    for (const c of cursors) {
      const text = encodeCursor(c);
      expect(text).toBe(`${c.xid}.${c.id}.${c.e8}.${c.u8}`);
      expect(parseCursor(text)).toEqual(c);
      expect(encodeCursor(parseCursor(text)!)).toBe(text);
    }
  });

  it("never encodes what parseCursor would refuse", () => {
    for (const bad of [cursor(-1n, 0n), cursor(XID_MAX + 1n, 0n), cursor(0n, -1n), cursor(0n, ID_MAX + 1n), cursor(0n, 0n, "AAAAAAA"), cursor(0n, 0n, "AAAAAAAA", "BBBBBBB+"), cursor(0n, 0n, "AAAA=AAA")]) {
      expect(() => encodeCursor(bad), JSON.stringify(bad, (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v))).toThrow(RangeError);
    }
    expect(() => encodeCursor({ xid: 1 as unknown as bigint, id: 0n, e8: "AAAAAAAA", u8: "BBBBBBBB" })).toThrow(RangeError);
  });

  it("orders cursors of one database and member by transaction id, then entry id, as numbers", () => {
    // Text would put "10" before "9": the order is the numbers'.
    expect(compareCursor(encodeCursor(cursor(9n, 0n)), encodeCursor(cursor(10n, 0n)))).toBe(-1);
    expect(compareCursor(encodeCursor(cursor(7n, 10n)), encodeCursor(cursor(7n, 9n)))).toBe(1);
    expect(compareCursor(encodeCursor(cursor(XID_MAX - 1n, ID_MAX)), encodeCursor(cursor(XID_MAX, 0n)))).toBe(-1);
    expect(compareCursor(encodeCursor(cursor(5n, 5n)), encodeCursor(cursor(5n, 5n)))).toBe(0);

    // Small numbers make equal parts frequent, large ones test the range.
    const pool = [
      ...Array.from({ length: 60 }, () => cursor(randomBig(3n), randomBig(3n))),
      ...Array.from({ length: 60 }, () => cursor(randomBig(XID_MAX), randomBig(ID_MAX))),
    ];
    for (const a of pool) {
      for (const b of pool) {
        const expected = order(a, b);
        expect(compareCursor(a, b)).toBe(expected);
        expect(compareCursor(encodeCursor(a), encodeCursor(b))).toBe(expected);
        expect(compareCursor(encodeCursor(a), b)).toBe(expected);
        expect(compareCursor(b, a)).toBe(-expected || 0);
      }
    }
    // A sort by compareCursor is the numbers' sort (so the order is transitive).
    const sorted = [...pool].sort((a, b) => compareCursor(a, b) as number);
    expect(sorted).toEqual([...pool].sort(order));
  });

  it("compares nothing across databases or members: \"unknown\" unless e8 and u8 are both equal", () => {
    const here = cursor(10n, 5n, "EpochAAA", "MemberAA");
    for (const other of [
      { ...here, e8: "EpochBBB" }, // another database (a restore, a reset)
      { ...here, u8: "MemberBB" }, // a copy left behind by another member
      { ...here, e8: "EpochBBB", u8: "MemberBB" },
      { ...here, xid: 1n, e8: "EpochBBB" }, // whatever the numbers say
      { ...here, xid: 99n, u8: "MemberBB" },
      { ...here, e8: "epochAAA" }, // case counts: base64url is case-sensitive
    ]) {
      expect(compareCursor(here, other)).toBe("unknown");
      expect(compareCursor(other, here)).toBe("unknown");
      expect(compareCursor(encodeCursor(here), encodeCursor(other))).toBe("unknown");
    }
  });

  it("refuses malformed cursors: parseCursor gives null and compareCursor \"unknown\", even against itself", () => {
    const good = "12.3.AAAAAAAA.BBBBBBBB";
    expect(parseCursor(good)).toEqual(cursor(12n, 3n));
    const malformed: unknown[] = [
      "",
      "12.3", // protocol 1's two-part cursor (the prototype's)
      "12.3.AAAAAAAA", // a part missing
      "12.3.AAAAAAAA.BBBBBBBB.CCCCCCCC", // a part too many
      "12.3.AAAAAAAA.BBBBBBBB.",
      ".12.3.AAAAAAAA.BBBBBBBB",
      "12..AAAAAAAA.BBBBBBBB",
      ".3.AAAAAAAA.BBBBBBBB",
      "012.3.AAAAAAAA.BBBBBBBB", // not the canonical decimal
      "12.03.AAAAAAAA.BBBBBBBB",
      "00.0.AAAAAAAA.BBBBBBBB",
      "-12.3.AAAAAAAA.BBBBBBBB",
      "+12.3.AAAAAAAA.BBBBBBBB",
      "12.-3.AAAAAAAA.BBBBBBBB",
      "1e3.3.AAAAAAAA.BBBBBBBB",
      "0x12.3.AAAAAAAA.BBBBBBBB",
      "12.5.3.AAAAAAAA",
      " 12.3.AAAAAAAA.BBBBBBBB",
      "12.3.AAAAAAAA.BBBBBBBB ",
      "12.3.AAAAAAAA.BBBBBBBB\n",
      "12 .3.AAAAAAAA.BBBBBBBB",
      "\u0661\u0662.3.AAAAAAAA.BBBBBBBB", // digits of another script
      "\uff11\uff12.3.AAAAAAAA.BBBBBBBB", // full-width digits
      `${XID_MAX + 1n}.3.AAAAAAAA.BBBBBBBB`, // above xid8
      `12.${ID_MAX + 1n}.AAAAAAAA.BBBBBBBB`, // above bigint
      `1${"0".repeat(40)}.3.AAAAAAAA.BBBBBBBB`,
      "12.3.AAAAAAA.BBBBBBBB", // a tag of 7 characters
      "12.3.AAAAAAAAA.BBBBBBBB", // of 9
      "12.3.AAAAAAAA.BBBBBBB",
      "12.3.AAAA+AAA.BBBBBBBB", // base64's own characters, not base64url's
      "12.3.AAAAAAAA.BBBB/BBB",
      "12.3.AAAAAA==.BBBBBBBB", // padding
      "12.3.AAAA AAA.BBBBBBBB",
      "12.3.AAAAAAA\u00e9.BBBBBBBB",
      "s1.window01.c2VhbGVkLWN1cnNvci1ieXRlcw", // a certification cursor is sealed (server.md §11.6)
      "s1.AAAAAAAA.BBBBBBBB.CCCCCCCC",
      null,
      undefined,
      12,
      12n,
      {},
      { xid: "12", id: "3", e8: "AAAAAAAA", u8: "BBBBBBBB" },
      ["12", "3", "AAAAAAAA", "BBBBBBBB"],
    ];
    for (const value of malformed) {
      expect(parseCursor(value), String(value)).toBeNull();
      if (typeof value !== "string") continue;
      expect(compareCursor(value, good), value).toBe("unknown");
      expect(compareCursor(good, value), value).toBe("unknown");
      expect(compareCursor(value, value), value).toBe("unknown");
    }
    expect(compareCursor(null, good)).toBe("unknown");
    expect(compareCursor(good, undefined)).toBe("unknown");
    // A cursor object out of range is no cursor either.
    expect(compareCursor(cursor(-1n, 0n), cursor(0n, 0n))).toBe("unknown");
    expect(compareCursor(cursor(0n, 0n), cursor(0n, 0n, "AAAAAAA"))).toBe("unknown");
  });
});

describe("the cursor's identity: e8 and u8", () => {
  it("are the first 8 base64url characters of sha256(epoch) and sha256(epoch ‖ \":\" ‖ userId)", async () => {
    for (let i = 0; i < 20; i++) {
      const epoch = randomUUID();
      const userId = randomUUID();
      expect(await identityTags(epoch, userId)).toEqual({ e8: tag(epoch), u8: tag(`${epoch}:${userId}`) });
    }
    // A value whose UTF-8 is more than its characters hashes as UTF-8.
    expect(await identityTags("épóch", "ü")).toEqual({ e8: tag("épóch"), u8: tag("épóch:ü") });
  });

  it("cursorFrom(h, epoch, userId) is the cursor (h, 0) of that database and member", async () => {
    const epoch = randomUUID();
    const userId = randomUUID();
    for (const h of [0n, 3n, 2n ** 40n + 7n, XID_MAX]) {
      for (const given of [h, String(h)]) {
        const text = await cursorFrom(given, epoch, userId);
        expect(text).toBe(`${h}.0.${tag(epoch)}.${tag(`${epoch}:${userId}`)}`);
        expect(parseCursor(text)).toEqual({ xid: h, id: 0n, e8: tag(epoch), u8: tag(`${epoch}:${userId}`) });
      }
    }
    for (const bad of [-1n, XID_MAX + 1n, "", "-1", "007", "1.5", " 1", "1e3", `${XID_MAX + 1n}`]) {
      await expect(cursorFrom(bad, epoch, userId), String(bad)).rejects.toThrow(RangeError);
    }
  });

  it("makes cursors of another database, or of another member, incomparable", async () => {
    const [epoch, otherEpoch, member, otherMember] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const at = (h: bigint, e = epoch, u = member) => cursorFrom(h, e, u);
    expect(compareCursor(await at(5n), await at(6n))).toBe(-1);
    expect(compareCursor(await at(6n), await at(6n))).toBe(0);
    expect(compareCursor(await at(5n), await at(6n, otherEpoch))).toBe("unknown"); // a restore or a reset
    expect(compareCursor(await at(5n), await at(6n, epoch, otherMember))).toBe("unknown"); // another member's copy
    expect(compareCursor(await at(5n, otherEpoch, otherMember), await at(6n))).toBe("unknown");
    // The member is part of u8 only: e8 names the database for every member.
    expect(parseCursor(await at(5n))!.e8).toBe(parseCursor(await at(5n, epoch, otherMember))!.e8);
  });
});

describe("the protocol's numbers", () => {
  it("supports the protocol this build speaks, within the envelope's range, one or two at a time (server.md §3.8)", () => {
    expect(SUPPORTED_PROTOCOLS).toContain(SYNC_PROTOCOL);
    expect(SUPPORTED_PROTOCOLS.length).toBeGreaterThanOrEqual(1);
    expect(SUPPORTED_PROTOCOLS.length).toBeLessThanOrEqual(2);
    for (const [i, p] of SUPPORTED_PROTOCOLS.entries()) {
      expect(Number.isInteger(p) && p >= 1 && p <= 999, String(p)).toBe(true);
      if (i > 0) expect(p).toBe(SUPPORTED_PROTOCOLS[i - 1]! + 1);
    }
    expect(Object.isFrozen(SUPPORTED_PROTOCOLS)).toBe(true);
  });

  it("caps every wait a member sees at 8 minutes", () => {
    expect(MAX_VISIBLE_WAIT_MS).toBe(480_000);
  });

  it("keeps phase 8's two constants as the shell reads them: one `export const NAME = <integer>;` line each", () => {
    // apps/desktop/src-tauri/src/session.rs reads these lines (protocol_days) and requires the shell's
    // defaults to match: exactly one such line, and nothing after the integer but the semicolon.
    const lines = fs.readFileSync(path.join(ROOT, "src/sync/protocol.ts"), "utf8").split(/\r?\n/);
    for (const [name, value] of [
      ["CHANGE_LOG_RETENTION_DAYS", CHANGE_LOG_RETENTION_DAYS],
      ["HIDDEN_COPY_MAX_DAYS", HIDDEN_COPY_MAX_DAYS],
    ] as const) {
      const found = lines.filter((line) => line.startsWith(`export const ${name} = `));
      expect(found, name).toHaveLength(1);
      expect(found[0], name).toMatch(new RegExp(`^export const ${name} = [0-9]+;$`));
      expect(Number(found[0]!.slice(`export const ${name} = `.length, -1)), name).toBe(value);
    }
    expect(CHANGE_LOG_RETENTION_DAYS).toBe(30);
    expect(HIDDEN_COPY_MAX_DAYS).toBe(30);
  });
});

/** Each replicated table's key, as 9h wrote it. A key never changes in place: a new key is a new table. */
const KEYS_AT_9H: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["teams", ["id"]],
  ["patches", ["id"]],
  ["champions", ["id"]],
  ["champion_skins", ["champion_id", "num"]],
  ["players", ["id"]],
  ["users", ["id"]],
  ["player_champion_pools", ["id"]],
  ["player_role_pools", ["player_id", "role", "champion_id"]],
  ["riot_accounts", ["id"]],
  ["account_matches", ["account_id", "match_id"]],
  ["account_mastery", ["account_id", "champion_id"]],
  ["account_champion_history", ["account_id", "champion_id", "role", "queue_group", "patch"]],
  ["rank_snapshots", ["id"]],
  ["lineups", ["id"]],
  ["lineup_slots", ["lineup_id", "role"]],
  ["lineup_substitutes", ["lineup_id", "role"]],
  ["app_settings", ["key"]],
  ["team_bookmarks", ["id"]],
  ["brand_assets", ["kind"]],
];

describe("PROTOCOL_KEYS", () => {
  it("is unchanged: every key 9h wrote is still there, with the same columns in the same order", () => {
    for (const [table, key] of KEYS_AT_9H) expect(PROTOCOL_KEYS[table], table).toEqual(key);
    // Append-only: a table added later goes after these.
    expect(Object.keys(PROTOCOL_KEYS).slice(0, KEYS_AT_9H.length)).toEqual(KEYS_AT_9H.map(([table]) => table));
  });

  it("cannot be changed in place by a caller", () => {
    expect(Object.isFrozen(PROTOCOL_KEYS)).toBe(true);
    for (const key of Object.values(PROTOCOL_KEYS)) expect(Object.isFrozen(key)).toBe(true);
  });

  it("holds each replicated table's key as the catalogue declares it", () => {
    for (const table of REPLICATED) expect(PROTOCOL_KEYS[table.table], table.table).toEqual([...table.key]);
  });

  it("names, for each table, its primary key or a whole-table unique key of the schema, in order", () => {
    const tables = new Map<string, PgTable>();
    for (const value of Object.values(schema)) if (is(value, PgTable)) tables.set(getTableConfig(value).name, value);
    for (const [table, key] of Object.entries(PROTOCOL_KEYS)) {
      const definition = tables.get(table);
      expect(definition, `${table} is not in the schema`).toBeDefined();
      const config = getTableConfig(definition!);
      const primary = config.columns.filter((c) => c.primary).map((c) => c.name);
      const keys = [
        primary,
        ...config.primaryKeys.map((k) => k.columns.map((c) => c.name)),
        ...config.uniqueConstraints.map((u) => u.columns.map((c) => c.name)),
        ...config.indexes.filter((i) => i.config.unique && !i.config.where).map((i) => i.config.columns.map((c) => ("name" in c ? c.name : null))),
      ];
      expect(keys, table).toContainEqual([...key]);
      expect(new Set(key).size, table).toBe(key.length);
    }
  });
});

/** Every refusal of protocol 2 as 9h wrote it: its HTTP status and the code in `error`, kebab-case (kickoff answers §5.1). */
const ERRORS_AT_9H = {
  badRequest: { status: 400, code: "bad-request" },
  tooLarge: { status: 413, code: "too-large" },
  signedOut: { status: 401, code: "signed-out" },
  accountEnded: { status: 401, code: "account-ended" },
  browser: { status: 403, code: "browser" },
  setup: { status: 403, code: "setup" },
  certification: { status: 403, code: "certification" },
  protocol: { status: 409, code: "protocol" },
  ahead: { status: 409, code: "ahead" },
  slowDown: { status: 429, code: "slow-down" },
  allowance: { status: 429, code: "allowance" },
  answerTooLarge: { status: 500, code: "answer-too-large" },
  failed: { status: 500, code: "failed" },
  unavailable: { status: 503, code: "unavailable" },
} as const satisfies Record<string, { status: number; code: string }>;

describe("the refusals' codes", () => {
  it("are only ever added: each code 9h wrote keeps its status and its text", () => {
    for (const [kind, expected] of Object.entries(ERRORS_AT_9H)) expect(SYNC_ERRORS[kind as SyncErrorKind], kind).toEqual(expected);
    // The codes stay literal types, so that a code outside the table does not type-check.
    expectTypeOf<string extends SyncErrorCode ? "any text" : "the table's codes">().toEqualTypeOf<"the table's codes">();
    expect(Object.isFrozen(SYNC_ERRORS)).toBe(true);
    for (const entry of Object.values(SYNC_ERRORS)) expect(Object.isFrozen(entry)).toBe(true);
  });

  it("are kebab-case on the wire, one meaning each", () => {
    const codes = Object.values(SYNC_ERRORS).map((e) => e.code);
    for (const code of codes) expect(code).toMatch(/^[a-z]+(-[a-z]+)*$/);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("share the session prelude's 401s, and the shell matches account-ended as phase 8 built it", () => {
    // The prelude's refusal reasons (src/server/desktop/session-call.ts) are sync codes, letter for letter.
    expectTypeOf<DesktopRefusalReason>().toExtend<SyncErrorCode>();
    const shell = fs.readFileSync(path.join(ROOT, "apps/desktop/src-tauri/src/commands.rs"), "utf8");
    const body = /fn account_ended\([^)]*\)[^{]*\{([^}]*)\}/.exec(shell)?.[1];
    expect(body, "commands.rs: fn account_ended").toBeDefined();
    expect(/Some\("([^"]+)"\)/.exec(body!)?.[1]).toBe(SYNC_ERRORS.accountEnded.code);
    expect(SYNC_ERRORS.signedOut.status).toBe(401);
    expect(SYNC_ERRORS.accountEnded.status).toBe(401);
  });
});

/*
  Protocol 2's shapes as 9h wrote them. A field may be added, and is then optional; none is removed,
  renamed, retyped or made required, and a value is never taken from one of the enums. A shape that
  holds another refers to it by its current name, and that one has its own entry here:
    - protocol.ts's own shapes and enums;
    - the web's types that the answers carry whole, Session and DesktopServerFacts. The server's
      types may gain fields, required ones too: a desktop reads them field by field and ignores
      what it does not know (apps/desktop/src/platform/session-snapshot.ts, server-facts.ts);
    - the web's unions whose values the answers carry: Capability, in a session's capabilities, and
      Permission, in a scope's rights (SCOPE_RIGHTS). They only ever gain values.
  A session's role is held to its three values: a desktop refuses a session whose role it does not
  know (readSession), so a new role needs a new protocol too. The test after the shapes lists the
  types protocol.ts imports, so a type it takes from another module cannot go without an entry.
*/
interface SchemaMarkAt9h { idx: number; tag: string }
interface KnownAt9h { session: string; facts: string; shell: string }
interface FullMarkAt9h { cause: FullCause; reason?: MemoryReason }
interface PaceAt9h { min: number; idle: number }
interface StartRequestAt9h { protocol: number; schema: SchemaMark; full: FullMark; known?: Known }
interface SnapshotCommonAt9h { protocol: number; schema: SchemaMark; cursor: string; table: string; after?: string; owners?: string[]; limit?: number }
interface SnapshotFullAt9h extends SnapshotCommonAt9h { full: FullMark; refill?: never }
interface SnapshotRefillAt9h extends SnapshotCommonAt9h { refill: true; full?: never }
interface PullRequestAt9h { protocol: number; schema: SchemaMark; cursor: string; scopeDigest: string; tablesDigest: string; keyId: string; heldFrom: number; known: Known; limit?: number }
interface CommonAt9h { ok: true; protocol: number; serverTime: number; schema: SchemaMark }
interface StartAnswerAt9h extends CommonAt9h {
  cursor: string; pace: Pace; wait?: number; digests: Known;
  session?: Session; facts: DesktopServerFacts; shell: ShellFacts; scope: ScopeView;
  keyId: string; heldFrom: number; tablesDigest: string; tables: Record<string, string>;
  resync?: Resync; asOf?: number;
}
interface SnapshotAnswerAt9h extends CommonAt9h { table: string; rows: TableRows; next: string | null; scopeTag: string; tableDigest: string; resync?: Resync; wait?: number }
interface PullAnswerAt9h extends CommonAt9h {
  cursor: string; more: boolean; pending: boolean; unchanged?: true;
  pace: Pace; wait?: number; digests: Known;
  session?: Session; facts?: DesktopServerFacts; shell?: ShellFacts; scope?: ScopeView;
  keyId: string; heldFrom: number; tablesDigest: string; tables?: Record<string, string>;
  changes?: TableChanges[]; games?: string[]; ranks?: string[]; reread?: string[];
  resync?: Resync; asOf?: number;
}
interface RefusalAt9h { ok: false; error: SyncErrorCode; wait?: number; errorDigest?: string; supported?: [number, number] }
interface TableRowsAt9h { cols: string[]; rows: unknown[][] }
interface TableChangesAt9h { t: string; cols: string[]; rows: unknown[][]; del: unknown[][] }
interface ShellFactsAt9h { patch: { id: string; isFixture: boolean } | null; staticUpdatedAt: number | null; warnings: string[] }
interface ScopeViewAt9h {
  userId: string; self: string | null; admin: boolean; rights: Permission[];
  roster: string[]; kept: string[]; directory: string[]; stats: string[]; coPlayers: string[];
  linked: string[]; accounts: string[]; coAccounts: string[]; digest: string;
}
/** The web's Session (src/server/auth/permissions.ts), as start and pull answers carry it. */
interface SessionAt9h {
  userId: string | null; role: "owner" | "coach" | "player"; label: string; playerId: string | null; username: string | null;
  hasPassword: boolean; mustChangePassword: boolean; setupComplete: boolean;
  capabilities?: readonly Capability[]; avatarVersion?: number | null; localDev?: boolean; teamMember?: boolean; admin?: boolean; certification?: true;
}
/** The server's facts (src/server/desktop/server-facts.ts), as start and pull answers carry them. */
interface DesktopServerFactsAt9h { riotConfigured: boolean; publicRiotData: boolean; timeZone: string; defaultRiotPlatform: string; changeLogRetentionDays: number }
type FullCauseAt9h = "memory-start" | "memory-loss" | "rebuild" | "first" | "resync" | "unknown";
type MemoryReasonAt9h = "off" | "clearKey" | "converting" | "decrypting" | "suspended" | "locked" | "unknown";
type ResyncAt9h = "floor" | "foreign";
/** A session's capabilities: the web's Capability keys. A desktop keeps those it knows (readSession). */
type CapabilityAt9h = "view-team" | "view-players" | "view-teammate-stats" | "view-matches" | "edit-own-profile" | "manage-own-riot-accounts" | "manage-lineup" | "manage-players" | "manage-matches";
/** A scope's rights: the Permission values of SCOPE_RIGHTS (src/server/sync/scope.ts). */
type ScopeRightAt9h = "view-team" | "view-players" | "view-teammate-stats" | "view-matches" | "manage-lineup" | "manage-players" | "manage-matches";
/** The types protocol.ts imports, each with the entry above that holds what the answers carry of it. */
const IMPORTED_TYPES = { Permission: "ScopeRightAt9h", Session: "SessionAt9h", DesktopServerFacts: "DesktopServerFactsAt9h" } as const;

type OptionalKeys<T> = { [K in keyof T]-?: Partial<Pick<T, K>> extends Pick<T, K> ? K : never }[keyof T];
type RequiredKeys<T> = Exclude<keyof T, OptionalKeys<T>>;
/** The fields `Then` had, as `Now` has them: equal to `Then` while none was removed, renamed, retyped or made optional or required. */
type Kept<Now, Then> = Pick<Now, keyof Then & keyof Now>;
/** The required fields `Now` adds to `Then`: none, since an older desktop never sends them (or an older server never answers them). */
type NewRequired<Now, Then> = Exclude<RequiredKeys<Now>, keyof Then>;
/** The snapshot request's two forms (K2): with `full`, or with `refill`. */
type SnapshotFull = Extract<SnapshotRequest, { full: FullMark }>;
type SnapshotRefill = Extract<SnapshotRequest, { refill: true }>;

describe("protocol 2's shapes", () => {
  it("only ever gain fields (checked by the type-check)", () => {
    expectTypeOf<Kept<SchemaMark, SchemaMarkAt9h>>().toEqualTypeOf<SchemaMarkAt9h>();
    expectTypeOf<NewRequired<SchemaMark, SchemaMarkAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<Known, KnownAt9h>>().toEqualTypeOf<KnownAt9h>();
    expectTypeOf<NewRequired<Known, KnownAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<FullMark, FullMarkAt9h>>().toEqualTypeOf<FullMarkAt9h>();
    expectTypeOf<NewRequired<FullMark, FullMarkAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<Pace, PaceAt9h>>().toEqualTypeOf<PaceAt9h>();
    expectTypeOf<NewRequired<Pace, PaceAt9h>>().toEqualTypeOf<never>();

    expectTypeOf<Kept<StartRequest, StartRequestAt9h>>().toEqualTypeOf<StartRequestAt9h>();
    expectTypeOf<NewRequired<StartRequest, StartRequestAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<SnapshotFull, SnapshotFullAt9h>>().toEqualTypeOf<SnapshotFullAt9h>();
    expectTypeOf<NewRequired<SnapshotFull, SnapshotFullAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<SnapshotRefill, SnapshotRefillAt9h>>().toEqualTypeOf<SnapshotRefillAt9h>();
    expectTypeOf<NewRequired<SnapshotRefill, SnapshotRefillAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<PullRequest, PullRequestAt9h>>().toEqualTypeOf<PullRequestAt9h>();
    expectTypeOf<NewRequired<PullRequest, PullRequestAt9h>>().toEqualTypeOf<never>();

    expectTypeOf<Kept<StartAnswer, StartAnswerAt9h>>().toEqualTypeOf<StartAnswerAt9h>();
    expectTypeOf<NewRequired<StartAnswer, StartAnswerAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<SnapshotAnswer, SnapshotAnswerAt9h>>().toEqualTypeOf<SnapshotAnswerAt9h>();
    expectTypeOf<NewRequired<SnapshotAnswer, SnapshotAnswerAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<PullAnswer, PullAnswerAt9h>>().toEqualTypeOf<PullAnswerAt9h>();
    expectTypeOf<NewRequired<PullAnswer, PullAnswerAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<SyncRefusal, RefusalAt9h>>().toEqualTypeOf<RefusalAt9h>();
    expectTypeOf<NewRequired<SyncRefusal, RefusalAt9h>>().toEqualTypeOf<never>();

    expectTypeOf<Kept<TableRows, TableRowsAt9h>>().toEqualTypeOf<TableRowsAt9h>();
    expectTypeOf<NewRequired<TableRows, TableRowsAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<TableChanges, TableChangesAt9h>>().toEqualTypeOf<TableChangesAt9h>();
    expectTypeOf<NewRequired<TableChanges, TableChangesAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<ShellFacts, ShellFactsAt9h>>().toEqualTypeOf<ShellFactsAt9h>();
    expectTypeOf<NewRequired<ShellFacts, ShellFactsAt9h>>().toEqualTypeOf<never>();
    expectTypeOf<Kept<ScopeView, ScopeViewAt9h>>().toEqualTypeOf<ScopeViewAt9h>();
    expectTypeOf<NewRequired<ScopeView, ScopeViewAt9h>>().toEqualTypeOf<never>();

    // The web's own types the answers carry, held by Kept alone: they may gain fields, required or not,
    // but none is removed, renamed, retyped or made optional or required.
    expectTypeOf<Kept<Session, SessionAt9h>>().toEqualTypeOf<SessionAt9h>();
    expectTypeOf<Kept<DesktopServerFacts, DesktopServerFactsAt9h>>().toEqualTypeOf<DesktopServerFactsAt9h>();

    // The enums only gain values: the server reads an unknown cause or reason as "unknown" (server.md §3.5, 6a).
    expectTypeOf<Exclude<FullCauseAt9h, FullCause>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<MemoryReasonAt9h, MemoryReason>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<ResyncAt9h, Resync>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<keyof typeof ERRORS_AT_9H, SyncErrorKind>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<(typeof ERRORS_AT_9H)[keyof typeof ERRORS_AT_9H]["code"], SyncErrorCode>>().toEqualTypeOf<never>();
    // So do the web's unions whose values the answers carry: a capability or a right a desktop checks for is never renamed or removed.
    expectTypeOf<Exclude<CapabilityAt9h, Capability>>().toEqualTypeOf<never>();
    expectTypeOf<Exclude<ScopeRightAt9h, Permission>>().toEqualTypeOf<never>();
  });

  it("holds every type protocol.ts imports: each has its entry here", () => {
    const source = fs.readFileSync(path.join(ROOT, "src/sync/protocol.ts"), "utf8");
    const imports = source.match(/^import\b[^;]*;/gm) ?? [];
    const names = imports.flatMap((statement) => {
      const list = /^import type \{([^}]*)\} from "[^"]+";$/.exec(statement)?.[1];
      expect(list, `${statement}: protocol.ts imports types only, as \`import type { … } from "…";\``).toBeDefined();
      return list!.split(",").map((name) => name.trim()).filter(Boolean);
    });
    expect(names.sort(), "a type protocol.ts imports needs a frozen entry here, and a row in IMPORTED_TYPES").toEqual(Object.keys(IMPORTED_TYPES).sort());
  });

  it("asks a table snapshot for exactly one of a full sync's page and a refill's (K2)", () => {
    const common = { protocol: SYNC_PROTOCOL, schema: { idx: 77, tag: "t" }, cursor: "1.0.AAAAAAAA.BBBBBBBB", table: "players" };
    expectTypeOf({ ...common, full: { cause: "first" as const } }).toExtend<SnapshotRequest>();
    expectTypeOf({ ...common, refill: true as const, after: "k", owners: ["p"] }).toExtend<SnapshotRequest>();
    expectTypeOf(common).not.toExtend<SnapshotRequest>();
    expectTypeOf({ ...common, full: { cause: "first" as const }, refill: true as const }).not.toExtend<SnapshotRequest>();
  });

  it("carries the certification account's date, asOf, on start and pull answers only, as an optional field", () => {
    expectTypeOf<StartAnswer["asOf"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<PullAnswer["asOf"]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<"asOf">().not.toExtend<RequiredKeys<StartAnswer> | RequiredKeys<PullAnswer> | keyof SnapshotAnswer>();
  });
});

describe("the prototype's version 1 shapes (src/sync/prototype-protocol.ts)", () => {
  it("gain no importer: the modules that still use them move to protocol 2 in 9c, 9m and 9s", () => {
    const allowed = [
      "apps/desktop/src/testing/memory-prototype.ts",
      "src/server/sync/pull.ts",
      "src/sync/apply.test.ts",
      "src/sync/apply.ts",
      "src/sync/client.ts",
      "tests/db/desktop-actions.test.ts",
      "tests/db/sync-protocol.test.ts",
    ];
    const files = (dir: string): string[] =>
      fs.existsSync(dir)
        ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) return e.name === "node_modules" || e.name === "target" || e.name.startsWith(".") ? [] : files(p);
            return /\.(ts|tsx|mts|mjs|js)$/.test(e.name) ? [p] : [];
          })
        : [];
    const importers = ["src", "tests", "scripts", "apps/desktop/src", "apps/desktop/scripts", "apps/desktop/e2e"]
      .flatMap((dir) => files(path.join(ROOT, dir)))
      .filter((f) => /["'](?:@\/sync\/|\.\/|\.\.\/sync\/)prototype-protocol["']/.test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(ROOT, f).split(path.sep).join("/"))
      .filter((f) => f !== "src/sync/protocol.test.ts")
      .sort();
    expect(importers.length).toBeGreaterThan(0);
    expect(importers.filter((f) => !allowed.includes(f))).toEqual([]);
  });
});
