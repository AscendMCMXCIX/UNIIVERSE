# Phase 9, client sync: the final design (rerun, 11 Dec 2026)

This design covers the desktop side of the sync: the client, its status, its cadence and its recovery. It revises the judged design (L45 as the base, with grafts from L49) and folds in the skeptic's eight findings, after checking each one (section 10).

**Sources.** Everything was read only; nothing in any worktree was edited, built or run.
- The code at /home/user/uniiverse-p7, HEAD f1c91e2 (phase 7 merged; the tree is clean).
- /home/user/p9-designs/BRIEF-rerun.txt. Its premises 1–13 bind.
- ADR 0022, at /home/user/p7-m1-docs/docs/2.0/decisions/0022-connectivity-required.md.
- /home/user/p8-designs/: PLAN-phase8.md, encryption-gate.md, desktop-session.md and certification-account.md.
- The other two final phase 9 designs: /home/user/p9-designs/server.md (the protocol and the endpoints) and /home/user/p9-designs/catalogue-privacy.md (the rules, the sync state and the write paths).
- Vendor pages and sources, each cited where it is used, with its date.

**How to read the references.**
- "server.md §n" and "catalogue §n" refer to the two final designs above.
- "8x" and "Kn" are sub-steps and interfaces of PLAN-phase8.md. This design is written against them and does not redesign them.
- Verification levels are PLAN.md §1's: Tested locally, Tested in CI, Tested in an isolated environment, Tested on Windows, Verified against production.

**Personal data.** None appears in this document.

---

## 1. Scope

**What this design builds:**
- **The client's half of protocol 2** (server.md §3.1): the requests, the applying of answers through the six write paths W1–W6 (catalogue §3.8), and the sync state kept inside the copy.
- **The desktop's sync runtime:**
  - one interface for a copy on disk and in memory;
  - the write guard;
  - one run per copy;
  - the transport;
  - the status model;
  - the cadence;
  - the start gate;
  - reaching a write's cursor;
  - storing on-demand answers;
  - the caches;
  - the lock's mechanics (phase 12 draws the screens on top).
- **The shell's `connection_state` command,** which holds the 10-minute rule's age, the window's visibility, wake events, page loads and the boot time. Two changes to the relay go with it:
  - a stamp on every relayed sync answer;
  - the certificate-date detail.
- **Recovery:**
  - interrupted runs;
  - resyncs and refills;
  - a check after a power cut, by fingerprints;
  - two breakers.

**What it does not build:**
- The server's routes, capture and counts (server.md).
- The catalogue's rules and maps (catalogue §3).
- Phase 8's interfaces: K1, 8s, 8k, 8l, 8v, 8ab, 8q, 8z and K4.
- Phase 10's pages: the certification display, the visit action, the on-demand fetchers' pages and the consequential-write guards.
- Phase 12's screens: the banner, the lock screen, the web view's `IsVisible`, and the runner's simulations.

---

## 2. What exists today (file:line, at f1c91e2)

| Where | What it does now | What this design does with it |
|---|---|---|
| src/sync/protocol.ts:11 | `SYNC_PROTOCOL = 1` | Protocol 2 (server S1) |
| src/sync/protocol.ts:19-26 | `encodeCursor`/`decodeCursor`: a two-part cursor, `/^(\d{1,20})\.(\d{1,20})$/` | The version 2 cursor `"<xid>.<id>.<e8>.<u8>"`; `parseCursor` and `compareCursor` (3.7) |
| src/sync/protocol.ts:36-45, :81 | ScopeView v1; the page `digest` | ScopeView v2; pages carry `scopeTag` (server.md §3.4) |
| src/sync/client.ts:37-41, :43-52 | `SyncState {cursor, scope}`; `SyncStateStore {load, save, exclusive}` | SyncStateV2 inside the copy (3.2) |
| src/sync/client.ts:81-85 | `clearCopy` deletes the REPLICATED tables | Replaced by W6 `emptyCopy` (catalogue §3.8) |
| src/sync/client.ts:96-111 | First sync: start, clearCopy, `readTable` for each table, enforceScope, save | The full sync of 3.11, resumable |
| src/sync/client.ts:115-120 | On a resync: `store.save(null)`, then it calls itself again, so rows can stay with no state (F3) | W6 (rows and state in one transaction) before the snapshot |
| src/sync/client.ts:122-148 | heldScope saved before enforceScope (:122-127); applyChanges (:128); growth reads (:131-142); save (:143-144); `complete` on `!more` even with growth unread (:145-148, F2) | `caughtUpAt` only when the copy is whole (3.11) |
| src/sync/apply.ts:43-45, :51-60 | `copyWrite`: read-write, `SET LOCAL session_replication_role = replica`, and nesting refused | Gains a path, a guard and marks (3.3) |
| src/sync/apply.ts:67-90 | `writeRows` writes every column the local table has, never filtered by the catalogue (F1; comment :70-72) | Every row goes through `redactRow` first (catalogue §3.3) |
| src/sync/apply.ts:130-164, :167, :175-212 | enforceScope; `NOTHING_HELD` with digest `""`; heldScope; scopeGrowth | Version 2 (catalogue §3.8 "Growth reads") |
| src/sync/apply.ts:219-235 | `pruneRetention` | Removed (catalogue §3.7) |
| src/server/sync/pull.ts:227-230 | `cursorAfterWrites` returns `encodeCursor({xid: xmax, id: "0"})`, the two-part form | Server S7 emits `"<xmax>.0.<e8>.<u8>"` (server.md §3.10) |
| src/server/desktop/action-call.ts:205-207 | The cursor is sent only when `mayWrite(entry)`; the 200 and both JSON 500s carry `...after` | Unchanged; reach reads it (3.13) |
| apps/desktop/src/platform/server-actions.ts:172-175 | The 500 `failed`/`unanswerable` path refreshes at once and ignores `fields.cursor` (F5) | Reach, then the refresh (3.13) |
| server-actions.ts:201-211 | On a 200: `if (answer.refresh) router?.refresh()`, then the redirect | Reach, at most 4 s, before either |
| server-actions.ts:58, :66, :140, :163 | Messages that name the product | Not phase 9's; listed for Q4's sweep (P12) |
| apps/desktop/src/platform/native.ts:140-143, :178-188 | `ServerReply {status, body}`; `serverRequest` reports signed out on a 401 | Gains `disk` (8ab) and `stamp` (3.8) |
| apps/desktop/src/platform/session-state.ts:39-42 | `setDesktopSession`, with no order or version check | Unchanged; start.ts stays its only caller (3.12) |
| apps/desktop/src/platform/start-inputs.test.ts:157-168 | Asserts that only start.ts calls `setDesktopSession` and `setServerFacts` | Kept, as a guard of 3.12 |
| apps/desktop/src/platform/db-prepare.ts:55-79 | precheck; migrations (:64); postcheck (:70); `SET default_transaction_read_only = on` (:74) | Gains `prepareSyncSchema` and `checkSyncState` (3.2) |
| apps/desktop/src/platform/db-check.ts:110, :112, :120-148, :155-166 | CATALOGUED; `to_regclass(format('public.%I', n))`; first pages in `public` only; postcheck throws `damaged`/`missing-table` | Unchanged for `public`; the state table gets its own step (3.2) |
| apps/desktop/src/platform/copy-lifecycle.ts:134, :186, :196, :203 | `StartStage`; `OpenedCopy`; `MemoryCopy`; `MAX_AUTO_REBUILDS_24H = 2` | Gains the sync stages and `OpenedCopy.origin` (3.9, 7.2) |
| apps/desktop/src/platform/start-screen-model.ts:37, :46, :58 | A string naming the product (:37); `stageLine` (:46); `SLOW_NOTICE` names the product (:58) | New kinds and stages; :37 and :58 listed for Q4's sweep |
| apps/desktop/src/router/app.tsx:225, :281; router/context.ts:46 | `refresh`; `prepareInitial`; `currentRouter` | Used by the gate, reach and the lock |
| src/components/ui/freshness-watcher.tsx:16-21, :41, :49 | `on = "pace"` or `"return"` (admin pages: no timer); the timer runs only for `"pace"`; `fetch('/api/freshness')` | Swapped on the desktop (3.14) |
| src/server/ops/freshness.ts:94, :106, :114 | The web's `now` pace requires `riotConfigured`; a watched page starts the next history slice | Informs the busy pace (3.10) |
| src/domain/account-status.ts:70, :79-81, :93 | `describeAccountSync`: `syncing` while history is incomplete; `pending` forever while Riot is not configured | The busy pace reads it (3.10) |
| docs/2.0/SYNC.md:125, :126, :207 | "phase 9 bounds the wait"; the three actions that start an account's sync; 10–30 s pulls only "while a sync the member started is running" | Reach and the busy pace follow them |
| .github/workflows/data-jobs.yml:32-33 | The scheduler runs hourly (`17 * * * *`) | History moves by schedule, not by desktop views |
| src/server/observability/cache.ts:37, :58, :79, :92, :97 | `cachedFor`, its stale-on-failure, `invalidateAllCaches`, `registerLocalCache`, `clearLocalCaches` | `afterCommit` (3.14) |
| apps/desktop/src-tauri/src/server.rs:43, :44, :48, :100-106, :109-115, :289-316 | 16 MiB cap; the `/api/desktop/` prefix; 60 s timeout; `timeout_for`; `send_error`; `request()` deletes the token on a 401 | Gains the stamp and the certificate-date detail (3.7, 3.8) |
| apps/desktop/src-tauri/src/window.rs:88; lib.rs:96; build.rs:8-9; Cargo.toml:48; capabilities/main.json | `on_page_load`; `generate_handler`; the command list; windows-sys features; six permissions | The new command and its permission (3.8) |
| node_modules/@electric-sql/pglite (0.6.1) dist/chunk-GE4YWJAD.js | `defaultStartParams = ["--single","-F",…]`: fsync is off | The fingerprint check (3.4) |
| /home/user/p7-designs/local-db-lifecycle.md:472-475 | Data files can lag the WAL after a power cut; the "mitigation" says the sync state regresses with the data | Wrong; replaced by 3.4 |

---

## 3. The design, by component

### 3.1 Files

**Shared (src/).** Both sides import these; one codebase, per ADR 0003.
- `src/sync/protocol.ts`. Server S1 writes the contract and the cursor codec. C0 adds, if S1 has not:
  - `parseCursor(s): {xid: bigint; id: bigint; e8: string; u8: string} | null`;
  - `compareCursor(a, b): -1 | 0 | 1 | "unknown"`. It returns "unknown" unless e8 and u8 are equal;
  - `MAX_VISIBLE_WAIT_MS = 480_000`.
- `src/sync/state.ts` (new):
  - `SyncStateV2` with its `client` member, and the strict parser `parseSyncState`;
  - `readState(db)` and `writeStateSql`;
  - `prepareSyncSchema(client, tables)`;
  - `fpExpr(alias)`, the one SQL expression for a row's fingerprint.
- `src/sync/apply.ts` (changed): `copyWrite(db, path, guard, marks, write)`; the functions for W1–W6; `writeRows` through `redactRow`; enforce at version 2; `pruneRetention` removed.
- `src/sync/client.ts` (changed): the transport-free runner core of 3.11. It never calls `save(null)`.
- `src/sync/redact.ts` and `src/sync/rules.ts`: the catalogue's. `rules.ts` also holds `CERT_FORMS`, the shared certification patterns (11.2).

**Desktop page side (apps/desktop/src/platform/).** All files are new except where marked.

| File | What it holds |
|---|---|
| `sync-copy.ts` | `SyncCopy`; `DiskGuard`; `MemoryGuard` (3.3, 11.1) |
| `sync-lock.ts` | One run per copy (3.5) |
| `sync-transport.ts` | `syncRequest` (3.6) |
| `sync-status.ts` | Kinds, stops, `SyncStatus`, `summarizeSync` (3.7) |
| `connection.ts` | The page's side of `connection_state` (3.8) |
| `sync-gate.ts` | The start gate (3.9) |
| `sync-cadence.ts` | When runs start (3.10) |
| `sync-runner.ts` | Runs, verification, refills, resyncs, breakers (3.11) |
| `sync-session.ts` | Snapshot fields in answers, compared canonically (3.12) |
| `sync-reach.ts` | Reaching a write's cursor (3.13) |
| `sync-ondemand.ts` | W4 with `readAt` (3.13) |
| `sync-caches.ts` | `afterCommit` (3.14) |
| `connection-lock.tsx` | The lock's mechanics (3.14) |
| `freshness-watcher.tsx` | The desktop's swap of the web's watcher (3.14) |
| Changed | `server-actions.ts`, `start.ts`, `start-screen-model.ts`, `native.ts`, `db-prepare.ts`, `db-check.ts`, `copy-lifecycle.ts` |

**Build.** `apps/desktop/vite.config.ts`'s `SWAPS` gains the freshness watcher: `` [`${webSrc}/components/ui/freshness-watcher`]: `${platform}/freshness-watcher.tsx` ``.

**Shell (apps/desktop/src-tauri/):**
- `src/connection.rs` (new);
- the `connection_state` command in `src/commands.rs`;
- its registration at `lib.rs:96` and in `build.rs:8-9`'s list;
- `capabilities/main.json` gains `allow-connection-state`;
- `window.rs:88`: page loads, and the window subclass;
- `Cargo.toml:48` gains the feature `Win32_System_RemoteDesktop`;
- `src/server.rs`: the stamp and the certificate-date detail.

**Record.** One decision record, "The connection state in the shell", at the next free number when it merges. Per CLAUDE.md §9, a named command needs its own permission, tests and record.

### 3.2 The sync state in the copy

**The table.** It is the catalogue's (§3.8, :562-565), unchanged: `desktop.sync_state (id int PRIMARY KEY CHECK (id = 1), state jsonb NOT NULL)`. It holds `SyncStateV2`. This design adds one member, `client`, as a request to the catalogue lane (7.3), and one table, `desktop.table_fp` (3.4).

```ts
// src/sync/state.ts
export interface ClientState {
  v: 1;
  copyId: string | null;            // the seal's copyId (copy-lifecycle.ts:186); null in Memory
  generation: number;               // +1 at every W6
  firstCaughtUpAt: number | null;   // serverTime (ms) of the first whole catch-up of this generation
  snapshot: null | {                // an interrupted full sync, resumable
    full: FullMark;                 // the cause it started with; resumed pages send the same mark
    cursor: string;                 // the start answer's cursor: identity only, never moved
    scopeDigest: string; tablesDigest: string;
    done: string[]; table: string | null; after: string | null; limit: number;
  };
  resyncs: number[];                // serverTime (ms) of floor and foreign resyncs in the last 24 h
  fp: Record<string, [fp: string, n: number]>;  // per SYNC_WRITTEN table, copied from desktop.table_fp in the same commit (3.4)
}
export interface SyncStateV2 { /* catalogue §3.8's fields */ client: ClientState }
```

**What the state never holds:**
- a failure, a backoff, the session or the facts;
- the `known` digests (they live in memory and are sent as `""` after each start; 3.12).

So W1–W6 stay the copy's only writers, and nothing is kept "for offline starts".

**Where the table is made.** `prepareLocalDatabase` (db-prepare.ts:55) runs, in order:
1. the precheck;
2. `SET uniiverse.copy = 'on'` (server S2, before :64);
3. the migrations;
4. **`prepareSyncSchema(client, SYNC_WRITTEN)`** (new). It creates, only where missing (one catalog query first):
   - the `desktop` schema;
   - `desktop.sync_state` and `desktop.table_fp`;
   - the fingerprint functions and triggers (3.4);
5. the postcheck (:70), unchanged: `desktop.sync_state` is not added to CATALOGUED;
6. **`checkSyncState(client)`** (new);
7. `SET default_transaction_read_only = on` (:74).

The memory image (8s, `loadDataDir`) goes through the same steps.

**`checkSyncState`** is the postcheck's separate step (finding POSTCHECK-STATE-TABLE):

```sql
SELECT to_regclass('desktop.sync_state') IS NOT NULL AND to_regclass('desktop.table_fp') IS NOT NULL AS present;
SELECT state::text FROM desktop.sync_state;   -- reads the state's page
SELECT count(*) FROM desktop.table_fp;        -- reads the accumulator's pages
```

- An error of SQLSTATE class XX (data corrupted), or a missing table, throws `StageError("postcheck", …, {kind: "damaged", reason: "sync-state"})`. That is phase 7's damaged path: a rebuild, counted against `MAX_AUTO_REBUILDS_24H` (copy-lifecycle.ts:203).
- The JSON itself is not judged in the worker. The runner's `readState` parses it strictly. A state that does not parse is treated as no state: W6, then a full sync with cause `rebuild`.
- Counts are not compared in the worker. The postcheck can only throw (and so rebuild), while a count mismatch needs a refill of one table. Counts are compared by the runner (3.4, 3.11).

### 3.3 One transaction per write path, and the write guard

**Each write path is one `copyWrite` transaction** (apply.ts:51-60: read-write, `session_replication_role = replica`). It writes its rows and the state together.

```ts
// src/sync/apply.ts
export type WritePath = "W1" | "W2" | "W3" | "W4" | "W5" | "W6";
export interface WriteGuard {
  begin(path: WritePath, marks: readonly boolean[]): Promise<void>;  // before BEGIN; throws WriteRefused
  commit(path: WritePath): Promise<void>;                            // just before COMMIT; throws WriteRefused, and the transaction rolls back
}
export class WriteRefused extends Error {
  constructor(readonly path: WritePath, readonly why: "unmarked" | "latched" | "unread" | "stale" | "unverified") { super(why) }
}
export async function copyWrite<T>(db: Db, path: WritePath, guard: WriteGuard, marks: readonly boolean[], write: (tx: Db) => Promise<T>): Promise<T>;
// marks: the relay's `disk` mark for each answer whose data this path writes (W3: one per page). The server's tests pass NO_GUARD.
```

| Path | Function | What it writes | Ends with | On a Disk copy it needs | After the latch |
|---|---|---|---|---|---|
| W1 | `applyPull` | a pull's changes: upserts through `redactRow`, deletes, game drops and on-demand drops with GC (catalogue §3.6); W5 inside it when the scope narrows | enforce over the written tables and their descendants; counts; state | the marks, the permit, the confirm, verification done | refused |
| W2 | `applySnapshotPage` | one page of a full sync or a growth read; `ANALYZE t` after a table's last full-sync page | the same | the same | refused |
| W3 | `swapRefill` | `DELETE FROM t` (no cascade), then every held page, in one commit (F4) | enforce over t and its descendants; counts; digests; state | the same, with every page marked | refused |
| W4 | `storeOnDemand` | an on-demand answer, after the stand-in, scope-digest and `readAt` checks (3.13) | enforce over the on-demand tables | the same; otherwise shown from memory only | refused |
| W5 | `narrow`, `verifyCopy` | enforce over every table; on-demand drops if the scope digest changed; refill marks; the fingerprint reset (3.4) | counts; state | nothing | allowed |
| W6 | `emptyCopy` | `TRUNCATE <SYNC_WRITTEN> CASCADE`; `desktop.table_fp` zeroed | state reset: `generation + 1`; `resyncs` kept | nothing | allowed |

Today's callers become path calls:
- `applyChanges` (apply.ts:104) → W1;
- `applySnapshotPage` (:121) → W2;
- `enforceScope` (:132) → inside the path that ends with it, or W5;
- `clearCopy` (client.ts:82) → W6.

**The Disk guard** (`DiskGuard` in sync-copy.ts). This is the fold-in of DISK-MARK-CHECKED-AT-ARRIVAL. For W1–W4 it checks at BEGIN and again at COMMIT, not only when the answer arrives:

`begin(path, marks)`:
1. If the process is latched: refuse `latched`.
2. If this opening's verification (3.4) has not run: refuse `unverified`.
3. If any mark is false: refuse `unmarked`.
4. `p = await sessionStatus({write: true})`. This is a request to 8ab (7.2). In a Disk process with `changed` false, the shell makes sure of a full confirming reading no older than 45 s, renewing it if needed (up to 5 s, as phase 8's other writes do). It answers `changed` and `write: {ok, ageMs}`.
   - `p.changed` → latch, then refuse `latched`.
   - `!p.write.ok` → refuse `unread`.
   - Otherwise keep `{ageMs, t0: performance.now()}`.

`commit(path)`:
1. `s = await sessionStatus()`. This takes no reading.
2. `s.changed` → latch, then refuse `latched`.
3. `ageMs + (performance.now() − t0) > 60_000` → refuse `stale`. The runner retries once with a fresh permit, keeping the held data in memory.

**What each refusal leads to:**
- `unread`, or `stale` twice: the pull ends as `notApplied`. This is encryption-gate §2.5's `protectionUnread` case.
- `latched`: the stop `protectionChanged` (3.7).
- `unmarked`: `notApplied`.
- `unverified`: a programming error, reported as a fault.

**The latch** is set for the rest of the process by any of these:
- `changed: true` in any status reading: at start, at 8v's checks, in a permit or in a confirm;
- any `protectionChanged` refusal from the relay.

This meets encryption-gate.md's rules:
- :421: every write needs a full confirming reading no older than 60 s;
- :464: no new member data reaches the disk after a refusing reading.

It also closes the window between an answer's arrival and its commit:
- the gate's held answer (up to 15 s);
- held refill pages (until W3);
- a refusing reading taken in that window for a picture or the credential snapshot.

The arrival mark (:447) is still required as well.

**The Memory guard** allows every path. A Memory copy has nothing on disk to protect (11.1).

**Where the refusal lives.** Encryption-gate §2.5 places it "in the copy worker". The worker sees only SQL, so the refusal sits at the copy's single write entry, `copyWrite`. Three layers back it:
- the copy's read-only default (db-prepare.ts:74) makes any other write fail;
- a static test fails on any `READ WRITE` or `accessMode: "read write"` outside `copyWrite`, in src/ and apps/desktop/src;
- a static test requires every `copyWrite` call to name a literal path.

The record says why the refusal moved.

**No network inside a transaction.** `syncRequest` throws while a `copyWrite` is open, and a test proves it. The permit is taken before BEGIN. The confirm is a local call to the shell, not a network request.

### 3.4 After a power cut: fingerprints in the state's own row

**The fault** (finding POWER-LOSS-STATE-AHEAD-OF-ROWS, verified):
- PGlite 0.6.1 starts PostgreSQL with `-F`, so fsync is off (chunk-GE4YWJAD.js, `defaultStartParams`).
- Its OPFS pool flushes only WAL writes (local-db-lifecycle.md:472-475).
- The PostgreSQL 19 documentation (wal-configuration.html, read 11 Dec 2026) says crash recovery starts at "the latest checkpoint record", and that changes to data files before that point "are guaranteed to be already on disk". Without fsync, that guarantee does not hold.
- Full page images are logged only for "the first modification of a data page after each checkpoint" (the same page). runtime-config-wal.html (same date) says fsync off "can result in unrecoverable data corruption in the event of a power failure or system crash".

**What can go wrong.** After a power cut or an OS crash, a data page last written before the last checkpoint can be older than the state, whose page is rewritten at every commit and so is restored from the WAL. The cursor is then ahead of some rows:
- an update is lost and never pulled again;
- a deleted or blanked row comes back;
- the counts can still match.

**The mechanism.** Each table's fingerprint is kept in the same tuple as the cursor. It is maintained by triggers and checked at every Disk opening, before any W1–W4.

```sql
-- prepareSyncSchema, for each table t of SYNC_WRITTEN (generated; created only where missing)
CREATE TABLE IF NOT EXISTS desktop.table_fp (tbl text PRIMARY KEY, fp bigint NOT NULL DEFAULT 0, n bigint NOT NULL DEFAULT 0);

CREATE OR REPLACE FUNCTION desktop.fp_t_ins() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO desktop.table_fp AS f (tbl, fp, n)
  SELECT 't', coalesce(bit_xor(('x' || left(md5(r::text), 16))::bit(64)::bigint), 0), count(*) FROM new_rows r
  ON CONFLICT (tbl) DO UPDATE SET fp = f.fp # EXCLUDED.fp, n = f.n + EXCLUDED.n;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER desktop_fp_ins AFTER INSERT ON public.t REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION desktop.fp_t_ins();
ALTER TABLE public.t ENABLE ALWAYS TRIGGER desktop_fp_ins;
-- desktop.fp_t_upd: fp # xor(old_rows) # xor(new_rows), n unchanged; desktop.fp_t_del: fp # xor(old_rows), n - count(old_rows)
```

**Why it is built this way:**
- **Three triggers per table.** Transition tables allow one event per trigger: "Multiple events can be specified using OR, except when transition relations are requested" (PostgreSQL 16, sql-createtrigger.html, read 11 Dec 2026).
- **Upserts are covered.** An `INSERT … ON CONFLICT DO UPDATE` fires both kinds, and "an INSERT trigger will see only the inserted rows, while an UPDATE trigger will see only the updated rows" (the same page).
- **They fire inside copyWrite.** "Triggers configured as ENABLE ALWAYS will fire regardless of the current replication role" (sql-altertable.html, PostgreSQL 16, read 11 Dec 2026), and copyWrite runs under `replica`.
- **The aggregate exists on both databases.** `bit_xor(bigint)` is in PostgreSQL 16's aggregate table, "useful as a checksum for an unordered set of values" (functions-aggregate.html, version 16, read 11 Dec 2026).
- **Every path is covered, future ones included,** with no change to the SQL of `writeRows`, `deleteKeys` or enforce.

**Into the state, in the same commit.** `writeStateSql`, the last statement of every W path, copies the accumulator into the state's row:

```sql
INSERT INTO desktop.sync_state (id, state)
VALUES (1, jsonb_set($1::jsonb, '{client,fp}',
  (SELECT coalesce(jsonb_object_agg(tbl, jsonb_build_array(fp::text, n)), '{}'::jsonb) FROM desktop.table_fp)))
ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state;
```

So any version of the state's tuple holds a cursor and fingerprints from the same commit.

**`verifyCopy`, run at every Disk opening.** It is the first write of the opening, and copyWrite refuses W1–W4 until it has run (`unverified`). For each SYNC_WRITTEN table it reads:

```sql
SELECT coalesce(bit_xor(('x' || left(md5(r::text), 16))::bit(64)::bigint), 0)::text AS fp, count(*) AS n FROM public.t r;
```

Then it compares the result with `state.client.fp[t]`:
- **A replicated table that differs** goes through the catalogue's refill trigger (§3.8 step 2): W5 narrows it in place, it joins `refillPending`, and `caughtUpAt` is cleared. The gate does not mount until the refill's W3 is done (3.9).
- **An on-demand table that differs** loses its rows, and GC runs (catalogue §3.6).
- **Then** `desktop.table_fp` is set to the computed values for every table, and the state is written, all in one W5.
- **No state yet** (a new copy): nothing to compare.

**Why this catches the cases that matter:**
- **State ahead of rows.** The state's fingerprints differ from the stale table, so the table is refilled.
- **State behind rows.** The fingerprints differ too, so the table is refilled. That refill is not needed (re-pulling would have been idempotent), but it is harmless.
- **The table and the accumulator stale together.** They agree with each other, but not with the state's tuple. So keeping the fingerprints in the state, not only in `desktop.table_fp`, is what catches it.
- **A data migration** that rewrites copy rows at opening changes them under the triggers but not in the state, so those tables are refilled. That is correct, since the server's rows decide.

**Also:**
- **No explicit `CHECKPOINT`** anywhere in the sync's writes: a checkpoint makes older pages unrepairable from the WAL. `VACUUM FULL` is used only if the Windows remnant scan requires it (3.17, risk 1).
- **The catalogue's counts (F8) are kept as they are:** written at the end of W1–W3 and W5, and compared after any pull that applied nothing. A mismatch refills that table.
- **Cost:** one scan of every SYNC_WRITTEN table per Disk opening, in the worker, while the check's request is in flight. It is measured in C4 and C10 (section 5). The lever if it delays the first page at p95 is to run it only when `connection_state`'s `bootMs` differs from the one recorded at the last commit, since an OS crash or a power cut always reboots.
- **Residual:** a 64-bit collision (about 2^-64 per table).

### 3.5 One run at a time per copy, across documents

- **The lock** is a Web Lock: `uniiverse-sync:<copyId>` for a Disk copy, `uniiverse-sync:memory:<uuid of the document>` in Memory.
  - The page is a secure context: `useHttpsScheme: true` (tauri.conf.json:28).
  - PGlite's own worker already uses `navigator.locks`.
- **Background triggers** ask with `{ifAvailable: true}`. When the answer is `null`, they set `rerun`, and the holder runs once more when it finishes.
- **Explicit runs** (the gate, reach, Try again) queue for the lock. They may carry an AbortSignal, never combined with `ifAvailable`. That combination throws NotSupportedError (MDN, LockManager.request(), last modified 3 Nov 2025).
- **No run ever steals the lock.** MDN: the holder whose lock is stolen keeps running.
- **Unload.** A closing document's locks are released (W3C Web Locks, §2.6), and its worker's open transaction is lost uncommitted.
- **A second layer.** The OPFS pool opens a copy in one document at a time (phase 7's `busy` stop), and ADR 0016 denies a second window. So the only overlap is a reload. The e2e opens two pages.

### 3.6 Transport and requests

```ts
// apps/desktop/src/platform/sync-transport.ts
export type SyncKind = "start" | "snapshot" | "pull";
export type SyncReply<A> =
  | { ok: true; answer: A; disk: boolean; stamp: number | null; status: 200 }
  | { ok: false; failure: SyncFailure };   // 3.7
export function syncRequest<A>(kind: SyncKind, body: StartRequest | SnapshotRequest | PullRequest, opts?: { limitMs?: number }): Promise<SyncReply<A>>;
```

**How it sends:**
- It goes through `serverRequest("POST", "/api/desktop/sync/" + kind, body)` (native.ts:178-188).
- `ServerReply` gains `disk` (8ab; a missing `disk` reads as false) and `stamp` (3.8).
- The three paths are `PAGE_REQUESTS` entries of phase 8's copy-only kind (server S5; desktop-session.md:562).

**Time limits:**
- The shell's existing 60 s for non-action paths (server.rs:48, :100-106) stays. It is above the routes' `maxDuration = 30` (server.md:517), and a test keeps the two in that order.
- At start, the gate stops waiting after 15 s per request, the same as the check, and drops a late answer.

**Requests.** They follow server.md §3.1 exactly. Where catalogue §3.11 differs (`{tables, fresh: true}`), server.md's final shape wins (7.3).

| Route | The client sends |
|---|---|
| start | `protocol: 2`, `schema` (the build's newest embedded migration), `full: {cause, reason?}` (11.1). `known` is omitted: a start always ships the snapshot fields |
| snapshot, full sync | `protocol`, `schema`, `cursor` (the start answer's cursor, verbatim), `table`, `after` (the previous `next`, verbatim), `full` (the same mark as the start), `limit` (1,000, halved on `tooLarge`) |
| snapshot, refill or growth read | `protocol`, `schema`, `cursor` (the held pull cursor, verbatim), `table`, `after`, `owners` (growth reads only: the owners that joined a set), `refill: true`, `limit` |
| pull | `protocol`, `schema`, `cursor`, `scopeDigest`, `tablesDigest`, `keyId`, `heldFrom`, `known {session, facts, shell}` (in memory; `""` after each start), `limit` (2,000, halved on `tooLarge`) |

**What the client reads from answers.** The common fields (`ok`, `protocol`, `serverTime`, `schema`), then:
- `cursor`, `more`, `pending`, `unchanged`;
- `pace {min, idle}` and `wait`, both capped at `MAX_VISIBLE_WAIT_MS`;
- `digests`;
- `session`, `facts`, `shell` (3.12);
- `scope`, `keyId`, `heldFrom`, `tablesDigest`, `tables`;
- `changes`, `games`, `ranks`, `reread`, `resync` (`"floor" | "foreign"` only);
- on pages: `rows`, `next`, `scopeTag`, `tableDigest`.

**Sizes.**
- The native cap is 16 MiB (server.rs:43).
- On a `tooLarge` (413, the server's 500 byte guard, or the native kind), the client halves `limit`, down to at least 250, at most three times. After that it is a fault.

### 3.7 Kinds of failure, the status model, and the certificate-date detail

| Reply | Failure kind or stop | At start (3.9) |
|---|---|---|
| Native `unreachable` (nothing was sent) | `noConnection`, with the hint `captivePortal`, or `clock` when the native `detail` is `certificateDate` | connectionNeeded |
| Native `noAnswer`, or the gate's 15 s limit | `noAnswer` | connectionNeeded |
| A 5xx that is not the endpoint's JSON; 503 `unavailable`; a 200 without `ok` and `protocol` | `notServer` | connectionNeeded |
| 500 `failed`, or 500 `tooLarge` after halving | `notApplied` | connectionNeeded (server.md:562) |
| 429 `slowDown` | `notApplied`; the next attempt after `wait` (≤ 480 s) | a wait if `wait` ends within 15 s, otherwise as no answer |
| 429 `allowance` (start and snapshot only) | `notApplied`; the next attempt after 480 s | as no answer |
| 400, 413, 403 `browser`, 403 `certification` | `notApplied`, reported as a fault; three in a row stop with `fault` | `fault` |
| Relay `protectionUnread`; guard `unread` or `stale` | `notApplied` (a failed pull) | connectionNeeded |
| A network failure after an action call or the refresh has answered since the failures began | `notApplied` (`noteServerAnswered()`) | — |
| 409 `ahead` | `ahead` | `serverUpdating` |
| 409 `protocol`, 426 | stop `update` | `updateNeeded` |
| 401 `signedOut` | phase 8's sign-in with the copy hidden (8k); stop `signedOut` | the same |
| 401 `accountEnded` | phase 8's K3 removal; stop `accountEnded` | the same |
| 403 `setup` | stop `setup` | `setupOnWebsite` |
| Relay `protectionChanged`; guard `latched` | latch; stop `protectionChanged` (encryption-gate §5.4's line, from 8u); the lock follows at 10 minutes | `protectionChangedAtStart` (3.9) |
| Three floor or foreign resyncs in 24 h | stop `breaker` until Try again | `fault` (breaker text) |
| A third memory loss in 10 minutes (11.1) | stop `memoryBreaker` until Try again | `memoryBreaker` |

**Rules that go with the table:**
- The action call's JSON 500s (`failed`, `unanswerable`) never touch this status (premise 3; ADR 0022 decision 2).
- server-actions.ts and phase 8's refresh call `noteServerAnswered()` on any answer from the server. Only that note turns a network failure into `notApplied`.

```ts
// apps/desktop/src/platform/sync-status.ts
export type FailureKind = "noConnection" | "noAnswer" | "notServer" | "notApplied" | "ahead";
export type ConnectionState = "connected" | "retrying" | "locked";   // replaces L45's `offline` flag (L45:376)
export type SyncStop = "update" | "signedOut" | "accountEnded" | "setup" | "protectionChanged" | "breaker" | "memoryBreaker" | "fault";
export interface SyncStatus {
  connection: ConnectionState;   // "locked" comes from the shell (3.8); "retrying": a failure since the last applied pull
  lastAppliedAt: number | null;  // the shell's wall time of the last applied pull
  failure: { kind: FailureKind; hint?: "captivePortal" | "clock"; since: number; fault?: boolean } | null;
  nextAttemptAt: number | null;
  stop: SyncStop | null;
  running: null | { reason: SyncReason; since: number; progress?: { tables: number; done: number } };
  checkedThisSession: boolean;   // the check's 200 and a whole first run (3.9)
  caughtUpAt: number | null;     // serverTime (ms) of the last whole catch-up (3.11)
  current: boolean;              // caughtUpAt set; no `pending`, `more` or refill; counts matched; not locked
  store: "disk" | "memory";
}
export type SyncReason = "gate" | "idle" | "busy" | "return" | "activate" | "online" | "tryAgain" | "page" | "write" | "refill";
```

- There is no pending-changes, outbox or offline field (premise 1).
- `summarizeSync(status, now)` gives the status line. The banner's first sentence is ADR 0022's message for the kind (0022:193-201), then the copy's time and the retry time. For example: "No connection to the server. If this network asks you to sign in, as in a hotel or café, open a web browser first. Showing this PC's copy from 14:32. Trying again in 40 s." Phase 12 draws it. No message names the product (Q4).

**The certificate-date detail.** This is the fold-in of CERT-DATE-HINT-UNREACHABLE, verified by source and by a scratch program.
- **The fault.** The locked stack wraps the rustls error twice in `std::io::Error`:
  - tokio-rustls 0.26.6 wraps it with `io::Error::new(InvalidData, err)` (src/common/mod.rs:115);
  - hyper-rustls 0.27.10 wraps that with `io::Error::other` (src/connector.rs:116-120).
- **Why walking `source()` fails.** For a custom error, std's `io::Error::source()` returns the inner error's own source, not the inner error. A walk over `source()` never yields the rustls error; `get_ref()` does. This was checked with rustc 1.97.0 on a scratch model: `source_walk_finds_inner=false get_ref_finds_inner=true`.
- **The fix.** `send_error` (server.rs:109-115) keeps `is_connect()` for the kind. At each node of the chain it downcasts to `std::io::Error` and descends through `get_ref()` (twice in this stack), then matches `rustls::Error::InvalidCertificate(Expired | ExpiredContext | NotValidYet | NotValidYetContext)` (rustls 0.23.48 src/error.rs:383-403). On a match, `Unreachable` gets `detail: "certificateDate"`.
- **On Windows,** the platform verifier maps `CERT_E_EXPIRED` to `CertificateError::Expired` (rustls-platform-verifier 0.7.1, src/verification/windows.rs:685). reqwest 0.13.5 uses that verifier (async_impl/client.rs:759).
- **The test.** A cargo test in server.rs runs a local TLS server that presents an expired certificate, and one not yet valid, under a root the test client trusts. It asserts `Unreachable` with detail `certificateDate`. A mutant that walks `source()` instead must fail it.

### 3.8 The shell's age: the `connection_state` command (premise 3)

**`src-tauri/src/connection.rs`** holds:
- `CONNECTION_GRACE = 600 s`, and a tolerance of 5 minutes for a clock set back;
- one `Connection` per process, keyed by phase 8's session generation. Sign-in, sign-out and `end_account` call `connection.reset(generation)`.

**The age:**
- The shell keeps the wall-clock and monotonic times of the last applied pull.
- The age is the larger of the two differences.
- The window is locked when any of these holds:
  - no pull has been applied in this session;
  - the age is at least the grace;
  - the wall clock reads more than 5 minutes before the last applied pull.

**The relay's stamp:**
- `request()` (server.rs:289-316) gives each relayed 200 from the three sync routes a stamp id. It records both clocks at arrival in a ring of the last 16, tagged with the generation.
- `ServerReply.stamp` carries the id.
- `applied(stamp)` is accepted only for an unconsumed stamp of the current generation that is newer than the last applied one. Otherwise it returns the error kind `notRelayed`.
- So the age is measured from the server's answer, and a fault in the page cannot reset it without one.

```rust
#[tauri::command]
async fn connection_state(conn: State<'_, Arc<Connection>>, applied: Option<u64>, since: Option<u64>) -> Result<ConnectionSnapshot>
// applied: the stamp of the answer just applied (never waits). since: wait up to 30 s for version > since.
// ConnectionSnapshot (camelCase): { version, generation, lastAppliedMs: Option<i64>, ageMs: Option<u64>,
//   locked: bool, why: "never" | "grace" | "clockBack" | "none", graceMs: u64, visible: bool,
//   wake: { seq: u64, kind: "restore" | "activate" | "unlock" | "resume" | "shown" },
//   pageLoads: u32, recentLoads: u32 /* loads in the last 10 min, the process's first excluded */, bootMs: i64 }
```

**The version goes up when:**
- a pull is applied;
- the grace expires (a tokio timer, recomputed at every call and every wake, because the monotonic clock may stop during sleep);
- visibility changes;
- a wake arrives;
- a page load finishes.

The long-poll answers every waiting document at once. That is how every window learns the lock state without Tauri events, which would need a core permission (capabilities/main.json grants none).

**Visible (premise 5): not minimised, not hidden, and the session not locked.**
- **Minimise:** tauri 2.13's `WindowEvent::Resized` and `Window::is_minimized`. **Hidden:** `is_visible`.
- **Activate:** `Focused(true)` is a wake only. It never counts toward visibility.
- **On Windows,** a subclass on the window (`SetWindowSubclass`) is installed in window.rs next to the existing hook. It handles:
  - `WM_WTSSESSION_CHANGE` with `WTS_SESSION_LOCK` and `WTS_SESSION_UNLOCK`, after `WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION)`. This needs `Win32_System_RemoteDesktop`, the one feature to add at Cargo.toml:48. It unregisters on `WM_DESTROY`. If registration fails, it retries once; otherwise it treats the session as unlocked and logs it.
  - `WM_POWERBROADCAST` with `PBT_APMSUSPEND` and `PBT_APMRESUMEAUTOMATIC`.
  - Sources: Microsoft Learn, "WM_POWERBROADCAST" (updated 2025-07-16) and "WTSRegisterSessionNotification" (updated 2025-07-01), as read in the judged design on 11 Dec 2026.
- **Why the shell must say it.** wry skips `WM_SIZE` while minimised (wry 0.58.2 src/webview2/mod.rs:1383), so the page's own visibility API cannot report a minimise. Phase 12 reuses this subclass to hide the web view.

**Page loads.** `pageLoads` and `recentLoads` count `PageLoadEvent::Finished` for the app's own origins, in the existing hook at window.rs:88. A Memory page can tell a reload from a start without web storage, and apply the memory breaker (11.1).

**`bootMs`** is the boot time: wall time minus `GetTickCount64`, or `CLOCK_BOOTTIME` on the Linux test shell. It is used only for 3.4's lever.

**The page's side (connection.ts):**
- a loop of `connection_state({since})`;
- `reportApplied(stamp)`;
- `useConnection()` for phase 12;
- `CONNECTION_GRACE_MS = 600_000`. A test reads connection.rs and keeps the two values equal.

### 3.9 The start gate (premise 2)

The gate fits into phase 8's start order (8s, steps 1–7).

1. **Steps 1–4 are phase 8's:** the status, `currentCopy`, the notice marker and `decideStart`.
2. **During step 5,** the check's wait: at most 15 s, joining the native check sent at launch (K6).
   - **Disk, row 14.** As soon as the copy is open:
     - the runner takes the copy's lock;
     - it runs `verifyCopy` (3.4) in the worker;
     - at the same time it sends the first request from the copy's own state: a pull from the saved cursor, the next page of a resumable snapshot, or a start when there is no cursor.

     The answer is held in memory and not applied. Phase 8 lets the router prepare a page from the copy meanwhile.
   - **Memory.** Nothing is sent before the check's 200 (premise 2's last line). Phase 8 may build the empty schema meanwhile.
3. **At step 6, on the check's 200 for the stored account:**
   - **The snapshot.** start.ts, still the only writer, compares the check's snapshot with the held answer's `session` and `facts`, canonically (3.12).
     - If they differ, it adopts the newer by `serverTime`. The check's answer carries `serverTime` in ms (K5).
     - It decides rows 11–13 from the adopted snapshot.
     - The held answer is a 200, so it passed the server's own session check (premise 4) and is at least as authoritative as the check.
   - **Row 14, Disk:** the held answer is applied, through W1 (with W5 when the scope narrows) or W2.
   - **Rows 11–13, or any failure:** the held answer is dropped unapplied, and phase 8's flow continues.
   - **Row 14, Memory:** a start with `full: {cause: "memory-start" | "memory-loss", reason}` (11.1).
   - **A refusal of the held request itself** (401, `accountEnded`, 403 `setup`, 409, 426) acts at once. Under premise 4's order these come after the server's own session check.
4. **The run continues until `checkedThisSession`:**
   - verification done;
   - enforce run;
   - deletes and erasure entries applied;
   - growth read;
   - every refill's W3 done;
   - `more` false.

   A `pending: true` answer does not hold the mount: the copy is consistent up to the server's oldest open transaction. But `caughtUpAt` is not moved, so the freshness line keeps the previous time, and the next pull follows at `pace.min`.
5. **The progress screen.** From the second request on (`more`, a snapshot or a refill), the start screen shows a sync stage in place of the frame. `StartStage` (copy-lifecycle.ts:134) and `stageLine` (start-screen-model.ts:46) gain:
   - `downloading`: "Downloading this PC's copy…", with "n of m tables";
   - `catchingUp`: "Bringing this PC's copy up to date…".

   `firstCaughtUpAt` chooses between them. A floor resync shows a fresh snapshot behind the same screen.
6. **Mount.** The router's `prepareInitial` (router/app.tsx:281) prepares the page again after the commit. The page prepared meanwhile is kept only if the first pull applied nothing. Then `reportApplied(stamp)`, then the render.

**What each answer at start leads to:**

| Answer | Leads to |
|---|---|
| 401 `signedOut` | sign-in, with the copy hidden |
| 401 `accountEnded` | removal |
| 426, 409 `protocol` | `updateNeeded` |
| 409 `ahead` | the new kind `serverUpdating`: "The server is being updated.", with connectionNeeded's retries |
| 403 `setup` | `setupOnWebsite` |
| 429 `slowDown` | a wait if `wait` ends within 15 s; otherwise as no answer |
| 429 `allowance` | as no answer |
| 400, 413, three `tooLarge` | the new kind `fault`: "The server refused this PC's request.", with **Try again** and **Copy details**. Copy details lists only the status, the code, the route, the protocol and the build, never a row or the account. Nothing is sent anywhere |
| No connection, a 5xx, an answer that is not the server's, no answer in time, `protectionUnread` | connectionNeeded, with ADR 0022's reason text and retries |
| The resync breaker | `fault` with its own line: "This PC's copy could not be kept in step with the server. Try again." |
| The memory breaker | `memoryBreaker`: "This PC's copy had to be downloaded again three times in ten minutes. Try again to download it." |
| `protectionChanged` (a reload in a changed Disk process) | the gate cannot pass. The start screen shows encryption-gate §5.4's line, asks for a restart and offers **Sign out on this PC**. The text is a request to 8u |

**The measurement (premise 2).** Launch to first page, warm and cold.
- Stamps: the native check sent; the window; the copy open; verification done; the pull sent; the pull answered; the check answered; the apply; the mount.
- First locally, labelled "local: no network, no cold start"; then on the runner (C10); then in D8's run.
- Limit B4 (0.6 s, server.md §3.14) is on this path.

### 3.10 Cadence (premise 5)

| Trigger | When |
|---|---|
| Start | the gate (3.9) |
| Idle | every `pace.idle` while visible: 180 s by default, ±10% jitter, at most 480 s |
| Busy | only after this PC's own `finishSetupAction`, `createPlayerAccountAction` or `completeProfileAction` succeeds (SYNC.md:126), and only while `facts.riotConfigured` is true:<br>• every 10 s while an account in the copy shows `pending` or `verified` (`describeAccountSync`, account-status.ts:70), for at most 2 minutes after the action;<br>• then every 30 s while one shows `syncing`, until 15 minutes after the action;<br>• then idle.<br>One window per action; a new action restarts it; never faster than `pace.min` |
| Server `pending` | the next pull no sooner than `pace.min` (10 s) |
| Return: restore, unlock, resume, shown (the shell's wake) | at once, if at least 10 s have passed since the last attempt. The shell's wake reaches the page through the long-poll before the web view is shown (ADR 0022:173-176; phase 12 keeps the view hidden until then) |
| Activate | at once if the last applied pull is at least 60 s old; while failing, at once (at least 10 s apart) |
| The page's `online` event, Try again | at once (at least 10 s apart) |
| A page mounts (the swapped watcher) | if the last applied pull is at least 60 s old |
| Own write | reach (3.13) |
| Failure | after 5, 10, 20 and 40 s; then every 60 s until 10 minutes after the first failure; then every 5 minutes. A later `wait` (≤ 480 s) wins |
| Not visible | no attempt starts; a running run finishes; no heartbeat |

This is the fold-in of BUSY-PACE-AND-WARM-COST, verified:
- SYNC.md:207 decides 10–30 s pulls only "while a sync the member started is running".
- The web's fast pace needs `riotConfigured` (freshness.ts:94), and `describeAccountSync` reports `pending` indefinitely without it (account-status.ts:93).
- On the desktop no page view starts a history slice: the swapped watcher sends no request, and the visit action is phase 10's. History moves with the hourly scheduler (data-jobs.yml:32-33) and the action's own `after()` work.
- Pages that watch with `on="return"` (admin/data/page.tsx:86, admin/system/page.tsx:179) are on no timer here either.

**Also:**
- **Activate, as read here.** Premise 5 lists the at-once triggers inside its failure ladder, and ADR 0022 lists activate among the shell's attempts. When the copy is healthy, the 60-second rule keeps switching between windows (to a game and back) from doubling the pulls (3.17, risk 4).
- **Removed:** L49's input rule (L49:296) and its owner question (L49:579), and the `online` row (L49:293).
- **The backoff is not saved.** A restart starts the gate's own retries.

### 3.11 The run: pulls, full syncs, refills, growth, interruptions and breakers

```
run(reason): lock (3.5) → s = readState(copy)
  Disk and not yet verified in this process → verifyCopy (3.4)
  s null, unreadable, or s.cursor null → fullSync(s?.client.snapshot)
  loop:
    a = pull(...)                                    // 3.6; a failure → status (3.7), return
    a.resync ("floor" | "foreign") → resync breaker? stop : W6, then fullSync(cause "resync")
    W1(a) [with W5 for a narrowed scope; game and on-demand drops with GC; enforce; counts; fp; state]
          — the guard (3.3); `unchanged` with the same cursor writes nothing; afterCommit (3.14)
    snapshot fields → sync-session (3.12)
    growth (scopeGrowth), `reread`, or a changed `tables`/`keyId`/`heldFrom` digest → refill(those tables)
    !a.more → reportApplied(stamp); if !a.pending, refillPending empty, growth read and counts matched:
              caughtUpAt = a.serverTime (in that commit); break
    background run after 8 pulls → reschedule at pace.min (the gate has no pull limit)
fullSync(progress): progress valid (the same `full` mark, cursor accepted, scope and tables digests unchanged) → resume
  otherwise W6 first if the copy holds rows or state (F3), then start({full}) → state (scope, keyId, heldFrom, tables)
  → for each table, parents first: snapshot pages {cursor: start cursor, full, after} → scopeTag check → W2 (halving on tooLarge)
  → state.cursor = start cursor; client.snapshot = null → pulls until !more
  → firstCaughtUpAt (once per generation); ANALYZE each table read (inside its last W2)
```

**Applied.**
- A pull is applied when its W1 committed, or when `unchanged` came with the same cursor (server.md:551).
- `reportApplied` is called only on `!more`.
- A `pending` answer is applied (the copy is consistent), but `caughtUpAt` is not set.

**Scope tags.**
- Each page's `scopeTag` must equal `base64url(sha256("uniiverse:sync-page:v1" ‖ scopeDigest ‖ tableDigest))[0..22]`, computed from the held scope (server.md:509-511).
- A page that differs is not applied:
  - a full sync starts again, at most twice per run;
  - a refill fetches again after the next pull brings the new scope (catalogue §3.8 step 3);
  - a third mismatch ends the run as `notApplied`.

**Refill (catalogue F4).**
1. On the trigger, W5 narrows the table at once, the table joins `refillPending`, and `caughtUpAt` is cleared.
2. All pages are fetched with `refill: true` at the held cursor, held in memory, without moving the cursor.
3. W3 swaps them in one commit. Every page must be marked, and the permit is taken at W3's BEGIN.
4. A table the server's answer omits is emptied in place and treated as complete. A table the client does not know is ignored.
5. The progress screen shows only for a copy that has never completed a first sync.

**Growth reads** are pages with `owners` and `refill: true`, applied by W2. While any is unread, `caughtUpAt` stays unset (F2).

**While mounted, a resync** covers the page with connection-lock.tsx's cover (3.14) and the `downloading` lines, through W6 and the snapshot. It never shows an emptied copy as if it were data. The page stays mounted underneath.

**Rules for an interrupted run:**
1. **An interrupted process** (a crash, a closed window, a killed process) leaves the previous commit whole: every commit holds its rows, fingerprints and state together. **A power cut or an OS crash** is different. Data pages can be older than the state, and verification at the next opening finds every table that lost a commit and refills it before the page mounts (3.4). This replaces the judged design's rule 1, which said the cursor regresses with the rows.
2. A pull interrupted before its commit is simply pulled again.
3. A snapshot resumes from `client.snapshot` when the server still accepts its cursor and the scope tags match. Otherwise the server answers floor (another window's digest or cursor gets the floor, server.md §11.6), and the client runs W6 and starts again. A 400 during a resume restarts it once before it counts as a fault.
4. A refill interrupted before W3 leaves its table narrowed and listed in `refillPending`. The next run fetches it again.
5. Reach is not resumed. The next gate pulls the write.
6. A document closing mid-run releases the lock, and its uncommitted transaction is lost.

**The resync breaker (Disk).** Three floor or foreign resyncs in 24 hours (`client.resyncs`, by `serverTime`) stop the runner with `breaker` until Try again. The memory breaker is in 11.1.

### 3.12 Session, facts and shell in sync answers

This is the fold-in of SESSION-SNAPSHOT-WRITERS and DEPLOY-DISCARDS-LOCKED-INPUT, both verified. Phase 8's rule is followed, not changed:
- start.ts stays the only caller of `setDesktopSession` and `setServerFacts` (desktop-session.md:665; start-inputs.test.ts:157-168);
- "A snapshot that changes after the first render reloads the document once" (desktop-session.md:853-861; :702 `loadDocument(current)`).

```ts
// apps/desktop/src/platform/sync-session.ts
export function canonical(value: unknown): string;   // JSON with sorted keys
export type SnapshotOutcome = "same" | "reload";
export function onSnapshotFields(a: { session?: SessionSnapshot; facts?: ServerFacts; shell?: ShellFacts; digests: Known; serverTime: number },
                                 phase: "gate" | "mounted" | "locked"): SnapshotOutcome | { adopt: { session?: SessionSnapshot; facts?: ServerFacts; serverTime: number } };
```

**What happens to the fields:**
- **`known`** lives in memory. It starts as `{session: "", facts: "", shell: ""}` in each document, so the first pull ships all three (about 1 KB). Each answer's `digests` replace it.
- **"Changed" is decided on the snapshot, never on the digest.** The server's session digest includes the deployment's commit (server.md §3.4, "sha256(the canonical session snapshot ‖ commit)"), so every deployment changes the digest. `sessionFromUser` builds fields with no times in them (src/server/auth/session-record.ts:10-12), so the canonical text is stable across deployments.
- **At the gate:** the fields go to start.ts, which adopts the newer one (3.9).
- **Mounted:**
  - a `session` or `facts` canonically equal to the current one only updates `known`;
  - a different one calls phase 8's `loadDocument(currentPath)` once. The start then adopts it.
  - In Memory, that reload is a memory loss (cause `memory-loss`, counted by the server and by the memory breaker).
- **Locked:** 3.14.
- **`shell`** is kept in memory (`latestShellFacts()`) and never written to the copy. Nothing in phase 9 draws it: AppShell draws only `patch` (app-shell.tsx:60), which comes from the replicated `patches` table, and `loadShellFacts` reads `data_refresh_status` (src/server/ops/shell.ts:27-50), which is not replicated. Phase 10's admin pages may read it.

**The stated residual.** A name or picture change made elsewhere also reloads the page, and the page's unsent input is lost. That is phase 8's rule.

### 3.13 Writes: reaching their cursor, and storing on-demand answers (premise 10)

This is the fold-in of ACTION-CURSOR-FORMAT's client half. The server half is server S7: `cursorAfterWrites` emits `"<xmax>.0.<e8>.<u8>"` (server.md §3.10).

```ts
// apps/desktop/src/platform/sync-reach.ts
export function reachFor(answer: { cursor?: unknown }): Promise<void>;
// Resolves when the page may render again: this answer's target is reached, or 4 s have passed,
// or the target cannot be compared (after one pull), or the answer carries no cursor (at once).
```

**How `reachFor` treats a target:**
- **No `cursor`** (an action that may not write, or a refusal; action-call.ts:205-207): resolve at once.
- **A string that `parseCursor` rejects, or one whose `compareCursor` is "unknown"** (another `e8` or `u8`, or a sealed certification cursor): one pull, then resolve. Never the 8-pull loop, and never W6: only the server's `resync` empties the copy.
- **Otherwise:**
  - the target joins one pending maximum across writes;
  - the reach run pulls until `compareCursor(held, target) >= 0`: at once while `more`; no sooner than `pace.min` (10 s) after a `pending` answer; for at most 8 pulls or 60 s, after which the cadence carries on;
  - the page's wait resolves when the copy holds this answer's target, or at 4 s (SYNC.md:125, "phase 9 bounds the wait").

**Bucket.** 15 edits in two minutes coalesce into one or two runs of 1–8 pulls each, against the bucket's 120 tokens (server.md §3.11).

**server-actions.ts:**
- **200:** `await reachFor(answer)`, then `if (answer.refresh) router?.refresh()` (:204), then the redirect.
- **500 `failed` or `unanswerable`:** the error is thrown at once (:175). `reachFor(fields)` then refreshes only if `fields.refresh === true`, as today. After `unanswerable`, the change stands.
- **Every answer** calls `noteServerAnswered()`. None touches the sync status.

**Freshness** is the copy's `caughtUpAt`, never "saved and current". Nothing here is a pending change.

**Writes the server cannot receive** are refused at once, with the input kept (ADR 0022). Phase 10 owns the guards on consequential writes.

**On-demand answers (W4).**

```ts
// apps/desktop/src/platform/sync-ondemand.ts
export async function storeOnDemand(answer: OnDemandAnswer, reply: { disk: boolean }, refetch: () => Promise<OnDemandAnswer>): Promise<"stored" | "shown">;
```

An answer is stored, under the copy's lock, only if all of these hold:
- `readAt` is present;
- the held cursor `(xid, id)` is at or below `(readAt.xid, 0)`, with the same `e8` and `u8` (server.md §3.10);
- its scope digest equals the held one;
- every PUUID-bearing value passes the stand-in check (catalogue §3.6);
- on a Disk copy, the guard of 3.3 passes.

If the `readAt` check fails, the client fetches once more. If that fails too, or any other condition fails, the answer is shown from memory only. The drop rules of catalogue §3.6 run in W1.

### 3.14 Caches, the freshness watcher and the lock's mechanics

**`afterCommit()`** runs after every committed write path, never before:
1. `invalidateAllCaches()` (src/server/observability/cache.ts:79);
2. `clearLocalCaches()` (:97);
3. one `currentRouter()?.refresh()` (router/context.ts:46), debounced by 250 ms, while the page is mounted and not covered.

So `cachedFor`'s stale-on-failure (:58) cannot serve a value from before the commit. A static test fails on any module-level Map, WeakMap or memo in src/server's read paths that was not made through `cachedFor` or `registerLocalCache` (:92).

**The freshness watcher's swap** (`apps/desktop/src/platform/freshness-watcher.tsx`):
- it sends no fetch;
- on mount it asks for a pull under the 60-second rule, whatever `on` says;
- it sets no timer;
- it has no busy interest (3.10).

The refresh after an applied pull comes from `afterCommit`.

**The lock's mechanics (connection-lock.tsx).** Premise 11's tests need them; phase 12 draws the lock screen and the banner on top.
- While `locked` (or covered for a resync), the page is `inert`, `aria-hidden` and not displayed. It stays mounted.
- **The lock lifts only after an applied pull:**
  1. `reportApplied(stamp)`, and the shell's state reads unlocked;
  2. if the answer's `session` or `facts` differ canonically from the current ones, `loadDocument(currentPath)`. That discards the kept page and its unsent input, and the start prepares it again (ADR 0022:171);
  3. otherwise `afterCommit`;
  4. the router renders the current route again under `requirePageAccess`, awaited while the page is still hidden;
  5. the page shows. A deployment alone keeps the page and its input.
- Until phase 12, the view says only "Reconnecting…" and the time. It shows no member data and names no product.

### 3.15 Hidden copies, retention and version skew (premises 6 and 7)

- **Retention.** CHANGE_LOG_RETENTION_DAYS (phase 8's K4; the server sends 1–365) is a cache policy. The client uses it only for the hidden bound: 8q deletes a copy hidden longer than min(`HIDDEN_COPY_MAX_DAYS` = 30, retention), reading the constant from src/sync/protocol.ts.
- **`heldFrom`** follows catalogue §3.7. A move changes the digests of account_matches and rank_snapshots, so both are refilled. There is no local pruning.
- **A hidden copy** on a PC with confirmed encryption reopens for the same member and goes through 3.9's gate, verification included, from its saved cursor. A cursor below the floor gets `floor` or `foreign`, then W6 and a snapshot behind the progress screen.
- **Skew.** The server decides:
  - 409 `ahead`: keep showing within the 10 minutes, then the lock; at start, `serverUpdating`;
  - 409 `protocol` or 426: the update screen;
  - a table whose catalogue changed between builds has another digest, and is refilled.

  Nothing parses migrations on the client.

### 3.16 What is not built (the brief's removals)

| The brief's removal | Where it went |
|---|---|
| The outbox (L45:133; L49:266; L27:303) | Gone. Writes fail at once with their input kept (3.13) |
| pendingChanges (L45:377, :411) | Gone. No field anywhere |
| Offline starts (L49:418; L45:613) | connectionNeeded. A start without a connection shows no member data (3.9) |
| Facts kept for offline starts (L35:178, :508) | Gone. `ClientState` holds none (3.2) |
| "Integrity-first gating costs offline use" (L45:725) | No longer a cost |
| L49's input rule and owner question (:296, :579) | Gone (3.10) |
| L49's `online` row (:293) | Premise 5's backoff (3.10) |
| L45's `offline` flag (:376) | Renamed `connection` (3.7) |

**Also dropped:**
- From L45: the trigger-drop hook (copies get no capture, server S2), setShellSyncSource, routeNeedsCopy, client-side guesses about a newer schema, emptying first, and delete-then-read.
- From L49: the single route, `viewing` (phase 10 gets a visit action), `writesAllowed`, the saved backoff, the generated migrations file, the temp-table staging, and `VACUUM FULL` as a default.
- From the judged design: the 35 s sync timeout; the 60 s default already stays above `maxDuration` 30.

### 3.17 Risks and stated limits

1. **Physical remnants after narrowing.**
   - PGlite 0.6.1's OPFS pool truncates an unlinked file to 0 (dist/fs/opfs-ahp.js), so `VACUUM FULL` clears a table's old files. The WAL is not covered.
   - The Windows scan (C10) decides between adding `VACUUM FULL` to W5 for erasures, without `CHECKPOINT`, and recording the risk under D4's protection at rest.
2. **The apply holds the worker** across its transaction, and pages wait for it.
   - The budget is 100 ms at p95 for W1. W3 of the largest table is longer but rare.
   - The permit, the confirm and the fingerprint triggers are inside this measurement.
   - The fallback is applying in the worker.
3. **Verification time at opening** (3.4). It is measured; the lever is the boot check.
4. **The activate reading** (3.10).
5. **A reload after `changed`** cannot pass the gate until the app restarts (3.9).
6. **A snapshot change reloads the page,** and unsent input is lost (3.12, phase 8's rule).
7. **Torn renders** across a commit are transient; the refresh follows.
8. **Session-lock detection** depends on WTS registration succeeding (3.8).
9. **The fingerprint triggers rely on transition tables with upserts.** The C0 property test proves them on PostgreSQL 16 and PGlite.

---

## 4. Privacy, permission and integrity properties

| # | Property | How it is enforced | The test that shows it | On Windows |
|---|---|---|---|---|
| P1 | Nothing a member may not see is stored | The server computes the scope on every request (server.md §3.4); `redactRow` on every write; enforce with the held scope ends every path; a refused or missing scope is never treated as empty; on-demand drops (catalogue §3.6); W4's `readAt`, scope and stand-in checks (3.13) | tests/db: `sync-privacy-scan` (catalogue), `sync-erasure` with the S2 test (server), new `sync-client-apply.test.ts` (every path redacts and enforces); e2e: rights narrowed and a teammate erased while hidden or locked never show at start or at unlock (a MutationObserver records every text from the start); an admin demoted during a lock never sees the admin page again | The db suites on PostgreSQL 17.12 and PGlite through the dispatch steps; the e2e in WebView2 (C10) |
| P2 | In a Disk process, no member data from an answer reaches the disk without a confirming reading no older than 60 s at its commit, and none after a refusing reading | The arrival mark; the permit at BEGIN; the confirm before COMMIT; the latch; verification first; the read-only default; static tests (3.3) | Unit tests of `DiskGuard`; e2e with a stand-in shell that sets `changed`, makes a reading fail, or ages it past 60 s, between arrival and commit, for the gate's W1, for W2 and for W3; mutants 1, 2, 15, 16 | P8's disk pass (C10): after Suspend-BitLocker on the VHDX, a game not in the copy is opened, its answer is shown, and its marker is found in no file |
| P3 | Nothing reads as current when it is not | `caughtUpAt` only when the copy is whole (F2); `pending`, `more`, refills and count mismatches make it not current; the lock at 10 minutes; times from `serverTime` | Unit tests of `caughtUpAt`; e2e: a visible, unfocused window goes 30 minutes without locking; a hidden window locks at 10 minutes; a 409 `ahead` period shows the copy only within the 10 minutes | e2e in WebView2 (C10) |
| P4 | After a power cut, no lost change shows as current | Fingerprints in the state's own tuple, verified before any W1–W4 at each Disk opening (3.4) | tests/db `sync-client-fingerprint.test.ts`: a property test (the triggers' fingerprints equal a recomputation after random W1–W6 sequences, upserts included); a stale table emulated by changing rows with the fingerprint triggers disabled is narrowed and refilled before mount; a stale table and accumulator together are caught by the state's copy; mutants 16, 17 | The same suite on PGlite on the runner; a real power cut cannot be shown there |
| P5 | Local retention, emptying or narrowing never deletes server data | The client sends no deletes; W5 and W6 are local; copies never capture (`uniiverse.copy`, server S2) | The server's "a prepared copy has no `sync_capture_%` trigger"; a client unit test that W5 and W6 send no request | Desktop unit tests in the existing job |
| P6 | The desktop is never an authority | The scope is computed by the server; the held scope is sent only as a digest to compare; refusals stop the runner; writes go only through the action call | `sync-endpoints` (server); client unit tests of every refusal path | The db suites |
| P7 | Rows and state agree after any interruption of the process | One transaction per path, state included; no network inside a transaction; W6 before a snapshot (F3); resumable snapshots | A failure injected after the rows and before the state rolls back both; a reload during a snapshot (e2e); `taskkill /F` mid-snapshot (server S11); mutant 8 | The reload row in C10 |
| P8 | The 10-minute rule cannot be reset without a real server answer | Relay stamps; `applied` names an unconsumed stamp; the age is the larger of the wall and monotonic differences; a clock set back more than 5 minutes locks | cargo tests with injected clocks (3.8); mutant 14 | cargo tests in the existing job |
| P9 | Riot requests are not multiplied by installed clients | The sync routes import no Riot or jobs code (server B13); the client calls no Riot code; desktop views start no history slice; the tick's lease is global | The server's trace test; a static test that no `sync-*` module imports `src/server/riot/**` or `src/server/jobs/**` | Desktop unit tests |
| P10 | One run per copy | Web Lock; `ifAvailable` with `rerun`; never steal | e2e with two pages | C10 |
| P11 | An action's JSON 500 never reads as a lost connection | The status ignores those 500s; `noteServerAnswered` | Unit tests | Desktop unit tests |
| P12 | Messages name no product (Q4) | The new strings | A unit test scans the new modules' strings. The existing strings at start-screen-model.ts:37, :58 and server-actions.ts:58, :66, :140, :163 are listed for Q4's sweep | Desktop unit tests |
| P13 | Certification: no raw id on the device; hidden columns blank; no picture or external link | `redactRow`'s certification map; form checks against `CERT_FORMS`; opaque cursors; no on-demand storage (11.2) | `apply.test.ts` stores a certification row without its hidden columns; `sync-certification.test.ts` searches the stored state as JSON for every marker; `sync-certification.spec.ts`; mutant 7 | The marker scan through 8w's harness (C10) |
| P14 | A Memory process writes no sync data to disk | The state lives in the copy, in memory; nothing goes to web storage; Memory needs no permit because nothing is on disk (11.1) | A static test: no `localStorage`, `sessionStorage` or IndexedDB in `sync-*`; a Memory e2e | The Memory row of C10: a file scan for markers |

**Mutants.** Each must be killed.
1. W1 accepted without the mark.
2. No latch.
3. `caughtUpAt` set with refills pending.
4. Applied reported on `more: true`.
5. Applied reported on an unmarked answer.
6. A narrowing pass in place of W6 on another window's digest.
7. Certification redaction skipped.
8. State written in its own transaction.
9. Mounting before the check's 200.
10. Pulls while minimised.
11. `wait` not capped.
12. The 500 path ignores the cursor.
13. The lock lifts without rendering again.
14. The shell accepts an unstamped `applied`.
15. The permit taken only at arrival: no permit at BEGIN and no confirm at COMMIT.
16. W1 before verification.
17. Fingerprints not copied into the state in the same commit.
18. Reach loops 8 pulls on an incomparable target.
19. A deploy-only digest change discards the locked page.
20. A sync answer's session written outside start.ts. The existing test start-inputs.test.ts:157-168 kills it.
21. The busy pace without an own sync-starting action.
22. The certificate check walks `source()` instead of `get_ref()`.

---

## 5. Costs

**Sources and labels.**
- ADR 0009's limits (0009-infrastructure-and-budget.md:18-19): Vercel Hobby's Active CPU is 4 hours per 30 days, about 480 CPU-s a day for everything; Supabase Free's egress is 5 GB a month.
- B7 (48 CPU-s a day) and B8 (12 MB a day) give the sync 10% of each at ×1 (server.md §5).
- Server figures come from server.md §5.1 and the D7 harness: "local: no network, no cold start", until S10 and D8 measure them.
- Client figures are local: in the development container (C4) and on the runner (C10). "Verified against production" only after D8.

**Per request.**

| Request | Server Active CPU | Database egress | Answer | Client, local (no network, no cold start) |
|---|---|---|---|---|
| Idle pull (fast path, `unchanged`) | about 7–8 ms (B1 10/12 ms) | about 1.3 KB | about 0.5 KB | One relay call. No copy write if the cursor did not move; otherwise a state-only W1 with a permit and a confirm (two local calls), then `applied`. Measured in C4 and C10 |
| Busy pull (about 20–25 keys) | about 12–15 ms (B3 25/40 ms) | about 8–12 KB | about 5 KB | One W1 with rows and the fingerprint triggers; within W1's 100 ms p95 budget |
| Reach after a write | one or two pulls of the above; at most 8 per coalesced target | | | The page waits at most 4 s |
| Cold first request | +about 0.6 s (B4) | — | — | — |

**Per start.**
- **A Disk launch:** phase 8's native check, then one pull (more if the copy is behind). That is about 10 ms of server CPU warm, plus 0.6 s if the instance is cold, and about 1 KB of snapshot fields in the first pull's answer.
  - Locally, `verifyCopy` reads every SYNC_WRITTEN table once, in the worker, while the check is in flight. It has not been measured yet. Its budget is to end before the check's answer at p95 on the runner; otherwise the boot lever of 3.4 applies.
- **After a week away:** pulls of up to 2,000 entries back to back behind the progress screen, about the egress of one snapshot (server.md §5.2).
- **A full sync** (first, rebuild, resync, memory-start, memory-loss): 1–3 CPU-s and 2.5–4 MB. A memory start adds the members' pictures, P (2 MB until 8w measures it).

**Pulls per member-day under 3.10:**
- idle: 20 per visible hour;
- returns, activates and pages: 10–30;
- reach: 0–40 (1–2 a write);
- starts: 1–3;
- busy: at most 38 per sync-starting action (12 at 10 s, then 26 at 30 s). Those actions are rare.

**Per day, at ×1 (11 members).**

| Day | Pulls | Active CPU, warm | Within |
|---|---|---|---|
| Typical (3 visible hours, a few writes) | about 1,000 (server.md: 880) | about 8–10 CPU-s | B7 48 |
| Heavy (8 visible hours, 20 writes each) | about 2,600 | about 23 CPU-s at 9 ms | B7 |
| Extreme (12 visible hours, every member) | about 3,500 | about 35 CPU-s at 10 ms; **52 CPU-s if every pull took 15 ms, over B7's 48** | B7 is crossed warm only at the top of the range (finding BUSY-PACE; the judged design's "7–35" understated it) |
| Cold sensitivity (premise 9), about +0.5 s per cold pull | at about 1,060 pulls: +26 / +53 / +132 CPU-s at 5% / 10% / 25%; at 3,500: +88 / +175 / +438 | | 5% is within B7; 10% crosses it at ×1 (server.md §5.3: B7 holds only below about 7% cold) |
| Egress | about 6–7 MB a day (server.md §5.3: pulls about 5 MB, ranks 1–1.8 MB) | | B8 12 MB |
| Memory-only (premise 8) | 3 full syncs per PC-day: 7.5–12 MB plus 3P (6 MB at P = 2 MB), about 9 CPU-s | | Its own row; N = floor((96 − P_pulls − P_1.0) ÷ (12 + 3P)), about 1–3 (server.md §3.13) |
| Certification (premise 13) | 3 PCs × 4 starts × 2.5–4 MB = 30–48 MB a day, about 0.21–0.34 GB per 7-day window; 12–36 CPU-s; every pull takes the full path (no `unchanged`), about 10 ms | | Outside N, B7 and B8 (server.md §11.11) |
| Local | one waiting call per document, answered at least every 30 s; one permit and one confirm per committed W1–W4; one verification per Disk opening | | — |

**What to watch.** If members leave windows visible all day and any share of pulls lands cold, the sync crosses B7.
- The levers, in order: reduce the routes' cold start (server.md §5.3); the server's `desktop_sync_pace` (up to 480 s), only where pulls stay warm; then the owner.
- The client applies a new pace from the next pull.

**How it is measured.**
- Server CPU per request: S10 on the D7 harness.
- The client's apply, verification and launch-to-first-page: C4 locally and C10 on the runner, labelled "local: no network, no cold start".
- The cold share at 180 s and 480 s spacing, and launch to first page against production: D8's measuring run (server S12).

---

## 6. Steps, in order

**Rules for every step.**
- Review depth follows ADR 0020. Sync, privacy and permissions are high risk.
- **Windows runs** are dispatch-only steps in the existing `windows` job of `.github/workflows/desktop.yml`. To run them: push `2.0/windows-check/<name>`, then `gh workflow run desktop.yml --ref 2.0/windows-check/<name>`.
  - No workflow, job, trigger, schedule or input is added.
  - Output is counts and booleans only.
  - A step is "Tested on Windows" only once a dispatched run has passed.
- **Nothing connects to production.**

| Step | Work and files | Tests | Level at its end | On the Windows runner |
|---|---|---|---|---|
| C0 | The shared core:<br>• `src/sync/state.ts`: state, parser, `prepareSyncSchema` with `desktop.table_fp` and the triggers, `fpExpr`;<br>• `apply.ts`: `copyWrite` with path, guard and marks; W1–W6; `redactRow` in `writeRows`; enforce v2; `pruneRetention` removed;<br>• `client.ts`: the runner core: full sync with resume, the pull loop, refill, growth with `owners`, scope tags, `caughtUpAt`, W6 before a snapshot;<br>• `parseCursor`/`compareCursor`.<br>Needs server S1 and the catalogue's `redact.ts`/`rules.ts` | src/sync unit tests; tests/db `sync-client-apply` (paths, one transaction, failure injection, F2, F3, F4) and `sync-client-fingerprint` (property test, stale emulation), on PostgreSQL 16 and PGlite; mutants 3, 4, 8, 16, 17 | Tested locally; Tested in CI | The same db suites on PostgreSQL 17.12 and PGlite (the dispatch steps server S2–S9 add) |
| C1 | The copy side:<br>• `sync-copy.ts` (SyncCopy, DiskGuard, MemoryGuard);<br>• `db-prepare.ts` (`prepareSyncSchema`, `checkSyncState`);<br>• `db-check.ts` (the reason `sync-state`);<br>• `copy-lifecycle.ts` (`OpenedCopy.origin`);<br>• static tests (no other READ WRITE; literal paths; no network in a transaction).<br>Needs 8ab (mark, kinds, the permit of 7.2) and 8s | Unit tests; e2e with a stand-in shell for permit, confirm and latch on W1, W2 and W3; mutants 1, 2, 5, 15 | Tested locally; Tested in CI | The desktop unit tests in the existing job |
| C2 | Transport and status:<br>• `sync-transport.ts`, `sync-status.ts`;<br>• `native.ts` (`disk`, `stamp`, `detail`);<br>• `server.rs` (the stamp; the certificate-date detail).<br>Needs 8k, 8ab | Unit tests: every row of 3.7's table; cargo tests: a local TLS server with expired and not-yet-valid certificates; stamps; mutants 11, 22 | Tested locally; Tested in CI | cargo tests in the existing job |
| C3 | The shell's age:<br>• `connection.rs`, the command, its registration, the capability;<br>• the subclass, page loads, `bootMs`;<br>• `Cargo.toml:48`'s feature;<br>• `connection.ts`;<br>• the record.<br>Needs phase 8's session generation | cargo tests with injected clocks: the larger difference; a clock set back more than 5 minutes; grace expiry; an unstamped `applied` refused; the long-poll; visibility through minimise, lock and suspend; wake; loads; the TypeScript constant equal to the Rust one; mutant 14 | Tested locally (the native shell on WebKitGTK); Tested in CI | cargo tests in the existing job. The window messages are in C10 |
| C4 | `sync-lock.ts`, `sync-cadence.ts`, `sync-runner.ts`: verification at opening, breakers, refill, background limits.<br>Needs C0–C3 | Fake-timer cadence tests: the ladder; the 480 s caps; the 10-second floor; nothing while not visible; activate; busy only after an own action and with Riot configured. Runner tests against the real server code over PGlite. e2e: two pages; a reload during a snapshot. Local timings of `verifyCopy` and W1. Mutants 10, 21 | Tested locally; Tested in CI | Desktop unit tests |
| C5 | The gate:<br>• `sync-gate.ts`;<br>• `start.ts` (adoption by `serverTime`; mount after `checkedThisSession`);<br>• the start screen's kinds and stages;<br>• the measurement's stamps.<br>Needs 8s and K1 | `start-inputs.test.ts` (only start.ts writes the session); e2e: every start answer of 3.9; launch to first page locally; mutant 9 | Tested locally; Tested in CI | Desktop unit tests |
| C6 | Writes and caches:<br>• `sync-reach.ts`, `sync-ondemand.ts`;<br>• `server-actions.ts`;<br>• `sync-caches.ts`;<br>• the freshness watcher's swap in `vite.config.ts`;<br>• the static cache guard.<br>Needs C4 and server S7 | tests/db: a real write through the action call, one client pull, then `compareCursor(copy, target) >= 0`; unit tests for an unparsable, incomparable or missing target; W4's `readAt` test beside server S2's; e2e: a write's page renders after its pull; mutants 12, 18 | Tested locally; Tested in CI | The db suites |
| C7 | `connection-lock.tsx`; `sync-session.ts` (canonical comparison, reload); premise 11's e2e.<br>Needs C5 and C6 | e2e: rights narrowed and an erasure while locked; an admin demoted during a lock; a deploy-only digest change during a lock keeps the input; a rights change discards it; a 409 `ahead` period with the account ended shows account-ended at the next pull; a visible, unfocused window does not lock in 30 minutes; mutants 13, 19 | Tested locally; Tested in CI | — |
| C8 | The Memory part:<br>• the Memory guard;<br>• `full` causes and reasons;<br>• the memory breaker (`recentLoads`);<br>• the measurement in PGlite's memory file system from the empty-schema image.<br>Needs 8ac and 8s's Memory mode | Unit and e2e; the start request carries the right cause and reason; three losses in 10 minutes stop | Tested locally | — |
| C9 | The certification part (11.2): `redactRow`'s certification mode with `CERT_FORMS`; opaque cursors; the e2e spec.<br>Needs 8z, server S9 and the catalogue's map | `apply.test.ts`; the client's parts of `sync-certification.test.ts`; `sync-certification.spec.ts`; `opgg` cases; mutant 7 | Tested locally; Tested in CI | `sync-certification` on PostgreSQL 17.12 and PGlite |
| C10 | The Windows rows:<br>• a first sync at production volume, with `copyDiagnostics()` counts equal to the server's for the scope;<br>• `verifyCopy` and W1 timings at p95;<br>• launch to first page ("local: no network, no cold start");<br>• P8's disk pass;<br>• the Memory file scan;<br>• P13's marker scan;<br>• the remnant scan after narrowing, with and without `VACUUM FULL` (no `CHECKPOINT`);<br>• synthetic `WM_POWERBROADCAST` and `WM_WTSSESSION_CHANGE` posted to the window;<br>• a reload during a snapshot;<br>• the e2e set in WebView2 through 8w's harness.<br>Needs C1–C9 | Those rows | Tested on Windows, once a dispatched run passes | Everything in this row |

Nothing is "Verified against production" before D8: a backup that passes and the owner's approval, then the measuring run (server S12).

---

## 7. What phases 7 and 8 must deliver first, and the changes phase 9 needs

### 7.1 Phase 7 (merged at f1c91e2)

**Used as built:**
- the copy and its worker (copy-lifecycle.ts, copy-files.ts, db-worker-body.ts, db-prepare.ts);
- the router;
- the action call (server-actions.ts);
- the relay (native.ts, server.rs, commands.rs);
- the swaps (vite.config.ts);
- the Windows job (D5).

**Phase 9 changes phase 7's files,** reviewed by the local-copy lane:
- `db-prepare.ts`: `prepareSyncSchema` and `checkSyncState` (3.2), after server S2's flag;
- `db-check.ts`: the reason `sync-state`;
- `copy-lifecycle.ts`: the `downloading` and `catchingUp` stages, and `OpenedCopy.origin: "existing" | "new" | RebuildKind`, which picks `first` or `rebuild` for a Disk full sync;
- `start-screen-model.ts`: the new kinds;
- `window.rs`, `lib.rs`, `build.rs`, `capabilities/main.json`, `Cargo.toml` and `server.rs` (3.8, 3.7).

### 7.2 Phase 8 (designed against, not redesigned)

**Interfaces used:**
- K1's `decideStart` rows 10–14;
- 8s, the start order and Memory mode (`getDirectory` replaced; the worker's `"memory"` mode; `copy` from the status);
- 8k, `serverRequest`'s signed-out rule;
- 8l's timeouts (unchanged);
- 8v, session-watch (60 s checks while visible);
- 8ab, the `disk` mark, `protectionChanged` and `protectionUnread`, and session_status's `copy`, `reason` and `changed`;
- 8q, the hidden bound;
- 8z, certification sessions;
- K4, the retention days in the facts;
- K5, times in ms;
- 8g, the snapshot builder;
- `loadDocument` (desktop-session.md:661);
- 8u, the protection lines;
- 8ac, the memory-only prototype and its target;
- 8w, the harness.

**Changes phase 9 needs from phase 8:**
1. **8ab, the write permit** (DISK-MARK):
   - `session_status({write: true})`: in a Disk process with `changed` false, it makes sure of a full confirming reading no older than 45 s, renewing it for up to 5 s, and answers `write: {ok, ageMs}`;
   - plain `session_status()` takes no reading and reports `changed`.
2. **8ab, room in `ServerReply` for `stamp`** beside `disk`. Phase 9 adds the stamp in server.rs.
3. **8s, adoption at start.** start.ts adopts the newer of the check's snapshot and the gate pull's, by `serverTime`, and decides rows 11–13 from it. The check's answer must expose its `serverTime` to start.ts. Phase 9 writes this in start.ts, and start.ts stays the only writer.
4. **The session generation** (sign-in, sign-out, `end_account`) calls `connection.reset()`.
5. **8u,** the start screen's line for `protectionChanged` after a reload in a changed Disk process.
6. **Confirmed, not changed:** "with each sync, from phase 9 … reloads the document once" (desktop-session.md:853-861) is implemented by 3.12's canonical comparison.

The `PAGE_REQUESTS` entries for the three sync routes are server S5's. 8q reads `HIDDEN_COPY_MAX_DAYS` from protocol.ts (server.md §7.1, item 5).

### 7.3 Requests to the other phase 9 lanes

- **Catalogue lane:**
  - add the `client` member to `SyncStateV2` (3.2);
  - change the counts' "Limit" note (§3.8: "an older file with equal counts is not detected") to point to 3.4's fingerprints;
  - replace "Compared in phase 7's postcheck" with "compared by the runner" (3.2);
  - the table snapshot request is server.md §3.1's shape (`cursor`, `table`, `refill: true`), not §3.11's `{tables, fresh: true}`.
- **Catalogue and server lanes, on certification forms (11.2).** Settled before step 4a (11 Dec 2026), with the catalogue's §3.14 the authority for the forms:
  - uuid pseudonyms are version 8, variant 10;
  - labels have exactly 4 characters, never a fifth;
  - the pull cursor is sealed (server.md §11.6).

  Both sides must import `CERT_FORMS` from `src/sync/rules.ts`. A test generates pseudonyms with the server's function and checks them with the client's predicate.

---

## 8. Questions that truly need the owner

**None.**
- **Dependencies only:**
  - P8-M decides whether memory-only PCs get every field; the client withholds none until then (11.1);
  - P8-R and P8-C are phase 8's, and this design depends on them only through the phase 8 interfaces it uses (K1, 8s, 8z).
- **Owner levers not asked here:**
  - raising `HIDDEN_COPY_MAX_DAYS`;
  - CONNECTION_GRACE_MS, which is ADR 0022's;
  - the server's `desktop_sync_pace`.

---

## 9. Alternatives rejected, with reasons

| Alternative | Why it was rejected |
|---|---|
| The skeptic's `diskAt` with drop-and-repull on a stale reading | A refill held over a slow link would be fetched again and again; renewing the reading at BEGIN keeps the held data and meets the same rule |
| Putting protection fields in `connection_state` | Mixes phase 8's protection state into phase 9's command; one source (session_status) stays authoritative |
| Updating the session in place from sync answers, ordered by `serverTime` | Breaks phase 8's C3 (desktop-session.md:665, :1320) and its test; phase 8's reload rule already exists |
| A snapshot-only digest from the server | Needs a server change; the snapshot has no time fields, so a canonical comparison on the client is exact |
| Accepting the power-cut residual (local-db-lifecycle.md:475; catalogue §3.8's "Limit") | Its stated mitigation is false (3.4), and a lost delete can bring back an erased row |
| enforce over every table at every Disk opening | Fixes only lost blanks and deletes, not lost updates; the fingerprints cover all three |
| Fingerprints by key and `updated_at` | Not every table has `updated_at`; the whole row's text is uniform |
| Fingerprints only in `desktop.table_fp` | A stale table and a stale accumulator agree with each other; only the state's own tuple ties them to the cursor |
| Computing fingerprint deltas in `writeRows`, `deleteKeys` and enforce | More code paths, and enforce's updates would need their old rows; triggers cover every path, future ones included |
| An explicit `CHECKPOINT` after narrowing | Makes older pages unrepairable from the WAL (local-db-lifecycle.md:730 uses it for exactly that) |
| Verifying only after a reboot | Kept as the lever, not the default: the always-on check also finds other silent damage and overlaps the network wait |
| Counts in the worker's postcheck | It can only throw, which leads to a rebuild; a mismatch needs a refill of one table |
| The busy pace on watched scopes (judged B10) | Wider than SYNC.md:207, and it gains nothing on the desktop, where views start no history slice |
| Reach's 8-pull loop on an incomparable target | Never reaches; it drains the bucket (finding ACTION-CURSOR-FORMAT) |
| Retries at 150–1,200 ms while `pending` | The server says no sooner than `pace.min` (server.md §3.7) |
| A 35 s sync timeout in the shell | The 60 s default already exceeds `maxDuration` 30; one fewer change to phase 8 |
| Deferring a session reload until no input is unsent | No reliable signal exists; phase 8's rule stands, stated as a residual |
| Continuing a full sync across a scope-tag change | Correct only through later narrowing and growth, with rows fetched, deleted and fetched again; a restart (at most twice) is simpler |
| Outbox, offline starts, the input rule, `viewing`, a single route | The brief removes them (3.16) |

---

## 10. The skeptic's findings and their resolution

| Finding | Checked against | Verdict | Resolution |
|---|---|---|---|
| ACTION-CURSOR-FORMAT (major) | pull.ts:227-230 (two-part today); action-call.ts:205-207; protocol.ts:19-26; server.md §3.10 (version 2 write cursors, S7); server.md §3.11 (bucket of 120) | **Holds in part.** The server half is already fixed in the final server design (S7 emits `"<xmax>.0.<e8>.<u8>"`). The client half holds | 3.13: an unparsable, incomparable or sealed target gets one pull, then the refresh, never the 8-pull loop and never W6; a missing cursor resolves at once; one pending maximum across writes; `pace.min` while `pending`; at most 4 s before the page renders. Tests: tests/db real write, one pull, `compareCursor >= 0`; malformed-target unit tests; mutant 18. Costs corrected (section 5) |
| DISK-MARK-CHECKED-AT-ARRIVAL | encryption-gate.md:421, :447, :449-450, :464; the judged design's held answers (gate up to 15 s, refill pages until W3) | **Holds** | 3.3: the arrival mark plus a permit at BEGIN (a reading no older than 45 s, renewed) and a confirm before COMMIT (`changed`, and the age at most 60 s); the latch from every status reading. The skeptic's drop-and-repull is replaced by renewal (section 9). Request to 8ab (7.2). Tests: `changed`, a failing reading and an aged reading between arrival and commit for W1, W2 and W3; mutant 15 |
| POWER-LOSS-STATE-AHEAD-OF-ROWS | PGlite 0.6.1 `-F` (chunk-GE4YWJAD.js); local-db-lifecycle.md:472-475, :730; PostgreSQL 19 wal-configuration and runtime-config-wal (read 11 Dec 2026); catalogue §3.8 (the state is its own table) | **Holds** | 3.4: fingerprints maintained by `ENABLE ALWAYS` statement triggers, copied into the state's tuple in every commit, and verified at each Disk opening before any W1–W4; mismatches are narrowed and refilled before mount. No explicit `CHECKPOINT`. Rule 1 rewritten (3.11). Tests: property test and stale emulation; mutants 16, 17 |
| SESSION-SNAPSHOT-WRITERS | desktop-session.md:665, :853-861, :1320; start-inputs.test.ts:157-168; session-state.ts:39-42 | **Holds** | 3.12: phase 8's rule is followed. Only start.ts writes; at the gate it adopts the newer of the check's and the pull's snapshot by `serverTime`; after mount a canonical change calls `loadDocument` once. Memory reloads are counted as `memory-loss` and limited by the memory breaker; the cost row says so |
| DEPLOY-DISCARDS-LOCKED-INPUT | server.md §3.4 (the session digest includes the commit); ADR 0022:160, :171 | **Holds** | 3.12, 3.14: "changed" is decided by comparing the snapshot canonically, never by the digest. A deploy keeps the locked page and its input; a rights change discards it. e2e for both; mutant 19 |
| BUSY-PACE-AND-WARM-COST | SYNC.md:126, :207; freshness.ts:94, :106, :114; freshness-watcher.tsx:16-21, :41; admin pages' `on="return"`; account-status.ts:79-81, :93; data-jobs.yml:32-33 (hourly) | **Holds** | 3.10: the busy pace only after this PC's own three sync-starting actions, with Riot configured, one bounded window per action (at most 38 pulls); no timer for any page on the desktop. Costs corrected: the warm ceiling is 52 CPU-s at 3,500 pulls × 15 ms, over B7, stated in section 5 |
| POSTCHECK-STATE-TABLE | db-check.ts:110, :112, :120-148, :155-166; catalogue:568; copy-lifecycle.ts:203 | **Holds** | 3.2: the state table is not added to CATALOGUED; a separate `checkSyncState` step reads both desktop tables (damage goes to phase 7's damaged path); JSON is judged by `readState` (unreadable → W6); counts and fingerprints are compared by the runner and feed `refillPending` |
| CERT-DATE-HINT-UNREACHABLE | server.rs:109-115; reqwest 0.13.5 error.rs:158-172; hyper-rustls 0.27.10 connector.rs:116-120; tokio-rustls 0.26.6 common/mod.rs:115; my own rustc 1.97.0 check (`source_walk_finds_inner=false get_ref_finds_inner=true`) | **Holds** | 3.7: descend through `get_ref()` at each `io::Error` node before matching; a cargo test with a local TLS server presenting expired and not-yet-valid certificates; mutant 22 |

No finding was rejected outright.

---

## 11. Premise 8's and premise 13's client parts

### 11.1 Premise 8's client part: one interface, the disk mark, protectionChanged and protectionUnread

**One interface for a copy on disk and in memory.**

```ts
// apps/desktop/src/platform/sync-copy.ts
export interface SyncCopy {
  store: "disk" | "memory";      // from session_status's `copy`: anything but "disk", a missing field included, is memory (8s; PLAN-phase8.md:1093)
  copyId: string | null;         // OpenedCopy's seal (copy-lifecycle.ts:186); null for MemoryCopy (:196)
  origin: "existing" | "new" | RebuildKind;   // 7.1; picks the full cause for a Disk copy
  db: Db;                        // the same worker RPC and the same SQL in both
  guard: WriteGuard & { latched(): boolean; latch(): void; verified(): boolean };
  lockName: string;              // 3.5
}
```

The runner, the gate, the write paths, the status and the cadence are the same for both. Only four things depend on the store:

| | Disk | Memory |
|---|---|---|
| The guard | `DiskGuard`: marks, permit, confirm, latch, verification (3.3) | `MemoryGuard`: allows every path; nothing reaches the disk |
| The lock's name | `uniiverse-sync:<copyId>` | `uniiverse-sync:memory:<document uuid>` |
| Verification at opening | yes (3.4) | none: the copy is new in each process |
| The start | from the saved cursor | always a full sync |

A Memory process never writes the copy to disk:
- phase 8 replaces `getDirectory` and runs the worker's `"memory"` mode;
- this design keeps all sync state inside the copy;
- nothing goes to web storage (static test, P14).

**Full syncs, by cause and reason.**
- A Memory start sends `full: {cause: "memory-start", reason}`.
- A reload or a renderer crash in Memory (`pageLoads > 1`) sends `memory-loss`.
- A Disk copy sends:
  - `first` for a new copy (`origin: "new"`);
  - `rebuild` for phase 7's rebuilds and for a W6 after an unreadable state;
  - `resync` after a floor or foreign resync.
- An interrupted snapshot resumes with the mark it started with.
- `reason` is session_status's `reason` (`off`, `clearKey`, `converting`, `decrypting`, `suspended`, `locked`), and `unknown` when the field is missing or unknown.
- The server counts full syncs by cause with their bytes, memory starts by reason, and sessions that made a memory start, per UTC day (server.md §3.13).

**The memory breaker** (server.md:936). `connection_state`'s `recentLoads` counts the loads of the last 10 minutes, the process's first excluded. The third memory loss within 10 minutes does not start a full sync by itself. The start shows `memoryBreaker` with **Try again**, so a crash loop cannot download again and again.

**The disk mark.**
- W1–W4 on a Disk copy need every written answer marked `disk: true` (encryption-gate.md:447), plus the permit at BEGIN and the confirm at COMMIT (3.3).
- An on-demand answer without the mark is shown from memory only.
- W5 and W6 only remove data and are always allowed.
- native.ts reads a missing `disk` as false.

**protectionChanged and protectionUnread.**
- **`protectionChanged`** (a relay refusal), or `changed: true` in any status reading:
  - latch W1–W4 for the rest of the process;
  - stop the runner with `protectionChanged`, showing encryption-gate §5.4's mid-session line (8u);
  - the lock follows at 10 minutes, because no pull applies (encryption-gate.md:458).
  - At start, after a reload in a changed process, the gate cannot pass (3.9).
- **`protectionUnread`**, or the guard's `unread` or `stale` twice: a failed pull (`notApplied`). The next attempt reads again. If no reading succeeds for 10 minutes, ADR 0022's lock applies, with "The server is answering, but this PC's copy could not be brought up to date."

**No field is withheld** from a memory-only PC while the owner decides P8-M (catalogue §3.13).

**The measurement.** The snapshot's apply is timed in PGlite's memory file system, opened from the empty-schema image, against 8ac's target: at most 10 s median and 15 s at p95 at 10 Mbit/s, the check included.
- At 10 Mbit/s, 2.5–4 MB takes 2–3.2 s, and pictures (P = 2 MB) take 1.6 s.
- If the target is missed, the lever is a smaller first snapshot, with games (about 1.9 MB) fetched on demand.

### 11.2 Premise 13's client part: re-applying the map, and the certification flag

*Revised after step 4a, 11 Dec 2026, with catalogue §3.14 and server.md §11 as revised after the same attack. The text before is kept in `/home/user/p9-designs/client.before-4a.md`.*

**The flag and `asOf`.**
- `desktopSession()?.certification` comes from the server's session snapshot (8g, 8z), set by start.ts.
- The start answer never carries `session` for certification (server.md §3.1, §11.8), so only phase 8's check sets it.
- The flag reaches pages through `setDesktopSession`. Phase 10 builds the pages' part (catalogue §3.14, "What phase 10 must handle").
- **`asOf`** (C4A-1, C4A-3) comes with every certification start and pull answer: the start of the freeze's local day (server.md §11.8). The client writes it into the sync state in the commit that applies the answer's rows, so the copy and its date never disagree, and passes it to pages with the flag, through the sync status.
- **The status line** for this account says "As of <date>", `asOf`'s local date in the facts' `timeZone`, in place of the copy's time. It never says the data is current and never shows a time of day. The runner's own `current` (3.7) keeps its meaning.

**Re-applying the map.** The client decides neither the scope nor the projection; the server is the authority (server.md §11). The client re-applies the catalogue's certification map to every row it stores (`redactRow(table, row, {scope, certification: true})`, catalogue §3.14), as a second layer:
- `never` columns get their fallback, and `fixed` columns their value. A different value sent counts as a refusal. JSON values keep only their allowed paths (catalogue §3.14).
- **Sent values pass their value forms** (C4A-6; catalogue §3.14, "The value forms of sent values"), as far as the client can check them without the server's data: the code sets and patterns of the forms table, and for a champion id the app's own pattern `^[A-Za-z0-9]{1,40}$` (src/server/actions/players.ts:234) instead of the frozen champions. A value that fails gets the form's fallback, as the freeze would freeze it. Where that fallback is to leave the row out, the row is refused.
- `pseudonym` and `day` columns are stored as sent, if their form passes `CERT_FORMS` (src/sync/rules.ts, shared with the server's generator). The forms are the catalogue's (§3.14, "The id mapping"):
  - uuids of version 8, variant 10: `^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`;
  - `^CERT_\d{20}$`;
  - `"Player "` and exactly 4 characters of the alphabet;
  - `@` or `~` followed by such a uuid;
  - `^~1\.[A-Za-z0-9_-]{22}$`;
  - every time the start of a local day in the facts' `timeZone`, at or before `asOf`, and `account_matches.game_creation` before `asOf` (the freeze leaves out the freeze's day: server.md §11.3).
- A row that fails any check is refused, and every refusal and fallback is counted, as catalogue §3.3's stand-in check does. A test runs the server's generator, and the server's forms, through the client's predicates, so the two cannot drift.

**What else the client does for this account:**
- **Ids and cursors are opaque.** `owners`, `after`, `next`, digests and every cursor are echoed verbatim. Certification cursors are sealed (server.md §11.6), so reach treats them as incomparable: one pull, then the refresh (3.13).
- **Another window's or freeze's digest or cursor gets the floor:** W6, then a snapshot behind the progress screen, never a narrowing pass (mutant 6). A refreeze in the same window changes only the tag (server.md §11.4, §11.7), with the same result.
- **Never compare `ScopeView.userId` with `session.userId`** (server.md §11.8). A member switch is detected from phase 8's session.
- **The account never receives** `unchanged`, `session` in sync answers, `games`, `ranks` or `reread`. The client expects none. Every pull is answered from the frozen data after one removal check (server.md §11.3), so it carries only removals: a narrowed ScopeView, with the multikill row re-sent, or `del` keys. Its cost is server.md §11.11's.
- **Rows are stored in the order sent,** which is mapped-key order (server.md §11.5; C4A-2). The client sorts nothing by it and presents nothing as play order.
- **On-demand rows are never stored** for this account: 8z refuses their reads.
- **Pictures:** the picture columns are blank under the map, so `image-src.ts` builds no address.
- **External links:** `platformOfMatchId` (src/domain/opgg.ts:101-105) returns null for `CERT_…`, and an empty tag fails `riotIdProblem` (:59-70). Tests pin both. Nothing in src/ builds a League of Graphs link.
- **Tests** (C9):
  - `apply.test.ts` stores a certification row without its hidden columns;
  - `apply.test.ts`, "certification value forms (C4A-6)": an account row whose `label` is `"x y"` is stored with `''`, and a pool row whose champion id fails the pattern is refused, each counted. Before: both are stored as sent;
  - `apply.test.ts`, "certification asOf (C4A-1)": with `asOf` held, a game whose `game_creation` is `asOf`, and an account whose `last_sync_at` is the next day's start, are refused and counted. Before: both are stored;
  - `sync-status.test.ts`, "certification: as of (C4A-3)": with `asOf` held and the copy caught up, `summarizeSync` says "As of <date>", with no time of day and nothing that calls the data current. Before: no "As of", since `asOf` is not read;
  - `sync-certification.test.ts`'s client parts: the stored sync state, `client` included, searched as JSON for every marker; a `del` key equal to the snapshot's pseudonym; `next` and `after` opaque;
  - `sync-certification.spec.ts`: Team, Players, a profile, Matches and Leaderboards with labels; no image request; no op.gg or League of Graphs link; the status line "As of <date>".
  - On the runner: the marker scan through 8w's harness (C10).
- **Elsewhere,** when plan:phase9 is written: catalogue §3.8's `SyncStateV2` gains `asOf: number | null`, and 3.7's `SyncStatus` gains `asOf`; section 5's certification row reads "every pull is one removal check" (server.md §11.11); P13 and C9 gain the tests above.
