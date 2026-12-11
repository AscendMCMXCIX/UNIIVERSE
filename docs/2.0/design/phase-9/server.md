# Phase 9 server side: change capture, endpoints, versions, limits and costs

Final design, revised on 11 Dec 2026. This is the rerun after ADR 0022 (connectivity required).

**Inputs.** Earlier items in this list override later ones:
- /home/user/p9-designs/BRIEF-rerun.txt (premises 1–13);
- ADR 0022;
- ADR 0021's D2 and D4;
- /home/user/p8-designs/PLAN-phase8.md, encryption-gate.md and certification-account.md;
- the stopped run's judgement L53, which is the basis here, and the designs it drew on: L04, L20, L33, L43 and L47;
- /home/user/p9-designs/catalogue-privacy.md;
- the skeptic's findings S1–S7 (section 10).

"Lnn:mmm" means line mmm of /home/user/p9-designs/stopped-run/Lnn-<label>.md.

**Verification level.**
- Nothing here is built.
- Claims about code cite the phase 7 tree (/home/user/uniiverse-p7), as read on 11 Dec 2026.
- Claims about PostgreSQL, PGlite, Vercel and Supabase cite a vendor page with its date, or a local probe with its version (section 2.3).
- Every cost is an estimate until step S10 measures it.
- Phase 8 is designed but not built. Where this design uses a phase 8 interface, it says "designed against" and names the sub-step. It does not redesign phase 8's parts.

**Personal data.** No personal data appears in this document or in any output of the tests it specifies. Test outputs are counts and booleans only.

---

## 1. Scope

**In scope:**
- **Change capture:** the `sync_log` table, its statement triggers, what is logged and what is not.
- **The three sync endpoints:** `start`, `snapshot` and `pull`. This covers the order of their checks, their answers, their statuses and their messages.
- **Versions:** the protocol number, the schema mark, and moving from one protocol to the next.
- **Limits:** sizes, the token bucket, the byte allowances, the pace and every `wait`.
- **Costs** against ADR 0009, and how each one is measured.
- **The server's part of other systems:**
  - the erasure and the reconcile;
  - the action call's read positions and write cursors;
  - the refresh tick on the action route.
- **The counts premise 8 requires**, and the alerts that reach the owner.
- **Premise 13's server part, the certification account.** Section 11 covers it, read with the catalogue's §3.14.

**Not in scope.** These are owned elsewhere; this design uses them and does not decide them:
- **The catalogue** (catalogue-privacy.md and its step-4 revision) decides:
  - which tables, rows and columns each viewer receives;
  - the owner rule per table;
  - the stand-in function and the digest functions;
  - the certification sets and column map, the allowed paths of every sent JSON value, and the forms of mapped values (its §3.14).
- **The client design** decides apply, the status model, the cadence, the start gate's screens, W1–W6 (catalogue-privacy.md:584-593) and the copy's garbage collection.
- **Phase 8** decides:
  - sessions and the prelude (`runDesktopSessionCall`);
  - the native refresh and the session snapshot;
  - the encryption gate and the shell's `disk` mark;
  - `PAGE_REQUESTS` and its kinds;
  - the age limit for a hidden copy (8q);
  - the certification window.
- **Phase 10** decides how pages use cut values and what each action allows. **Phase 12** decides the banner, the lock screen and suspend handling.

**What changed from L53.** Each change is traced to the brief or to section 10.
- **Premise 2.** There is no native pull, the start's statuses map to screens, and limit B4 lies on every start's path.
- **Premise 3.** Only an applied pull resets the age. The server marks which answers can be applied: a 200 with no `resync`.
- **Premise 4.** The new order of checks.
- **Premise 5.** "Visible" replaces "in front". The pace and every `wait` are capped at 480 s.
- **Premise 6.** `CHANGE_LOG_RETENTION_DAYS` is a cache policy. `HIDDEN_COPY_MAX_DAYS` lives in `src/sync/protocol.ts`.
- **Premise 8.** The memory-only limit row, the daily counts and N.
- **Premise 9.** Cold pulls are an estimate, with a sensitivity row.
- **Premise 13.** The certification account (section 11).
- **The skeptic's findings S1–S7** (section 10).
- **Offline reasoning is dropped from the designs L53 drew on:**
  - L20:456's "and for offline use" goes;
  - L20:532's floor path reads "away";
  - L47:457 goes;
  - L47:703's "a week offline" becomes "a week away";
  - L04:185's "retention longer than any device stays offline" is replaced by premise 6.

  Nothing in this design queues, replays or holds pending changes.

---

## 2. What exists today

### 2.1 Code (prototype from phase 6; no desktop reaches it yet)

| What | Where | State |
|---|---|---|
| Protocol constants and shapes | `src/sync/protocol.ts:11` (`SYNC_PROTOCOL = 1`); `SyncCursor` :14, `TableChanges` :29, `ScopeView` :36, `PullResult` :47, `StartResult` :62, `SnapshotPage` :71 | Prototype; protocol 1 never shipped |
| Server pull | `src/server/sync/pull.ts` (247 lines): `tablesFor` :68; `startSync` :73–76; `snapshotPage` :87–109, paging by raw key; `logFilter` :122–137; `pullChanges` :146; rows :186–214, with raw keys at :192 and :210; `cursorAfterWrites` :227–230; `pruneLog` :233–247 | Prototype. Defects F1–F10 below |
| Capture | `src/server/sync/capture.ts` (110 lines): `to_jsonb(row)` comparison at :41–44; owner change at :61–66; `captureStatements` :88; `installCapture` :106 | A test helper. No migration installs capture today |
| Scope | `src/server/sync/scope.ts`: `SCOPE_RIGHTS` :27, `SyncScope` :29, `syncScope(db, session)` :46–60 | Queries the database inside the scope code |
| Columns sent | `src/sync/columns.ts:17` (`tableColumns`, the live columns) | Sends columns the build does not know (F9) |
| Catalogue's undecided tables | `src/sync/catalogue.ts:186–203` (`audit_events`, `permission_presets` at :197–199) | The catalogue decides |
| The client's empty scope digest | `src/sync/client.ts:119–128` (`NOTHING_HELD`); `src/sync/apply.ts:165–183` (`heldScope`); both use digest `""` | `""` must never match (S1) |
| The prelude | `src/server/desktop/session-call.ts:24–39` (`runDesktopSessionCall(request, work, refusal, stopped)`), :39–61 | Built. Phase 8 adds the browser 403, `accountEnded`, `logDesktopStop` and the certification option |
| The action call | `src/server/desktop/action-call.ts`: `readBody` :81–109; `prepare` :154–170; `cursorAfterWrites` used at :206 | Built. Returns no read position (S2) |
| Version refusal | `src/server/desktop/client-version.ts:26`, :141 (`MIN_DESKTOP_VERSION`, `desktopVersionRefused`); `src/proxy.ts:53–60` (426 `outdated`) | Built |
| Server facts | `src/server/desktop/server-facts.ts:30` (`desktopServerFacts`) | Built |
| Setup check | `src/server/auth/session-record.ts:18–20` (`needsSetup`) | Built. False for the certification account |
| Session secret | `src/server/auth/mode.ts:47` (`sessionSecretValue`) | Built. Rotation is in docs/TRANSFER.md:30–45 |
| Deployment id | `src/server/ops/deployment.ts:2` (`deploymentInfo().commit`) | Built |
| Sessions table | `src/server/db/schema/auth.ts:93–108` (`id`, `user_id`, `token_hash` unique, …) | Phase 8's 0077 extends it |
| Account labels | `src/server/db/schema/accounts.ts:34` (`label`, default `main`); values `main`, `alt` and `demo` are set by code (`src/server/accounts/repository.ts:172–176`; `change-riot-id.ts:57`) | Not free text |
| Erasure | `src/server/privacy/erasure.ts`: `tokensFor` :549–557 (tags user, player, account, puuid and riotid); `eraseSubject` :564–584; `applyPlan` deletes `last_known_ranks` at :651–652 | Built. Does not touch a change log |
| Reconcile | `src/server/privacy/reconcile.ts:49` (`reconcileErasures`, modes `recent`, `full` and `count`); `src/server/privacy/tokens.ts:4–24` (the HMAC key never enters the database) | Built |
| Participant ranks | `src/server/accounts/participant-ranks.ts:48` (`RANK_LOOKUPS_PER_DAY = 1000`); insert at :221 | Built. Its rows are on-demand (Tier C) |
| Daily job | `src/server/jobs/integrity.ts:60–63` (`reconcileErasures` in `recent` mode, then `clearCachesAfterErasure`) | Built |
| Egress accounting | `src/server/db/egress.ts` (`db_egress_daily` per query shape per day, flushed every few minutes per instance; `egressDailyBudgetMb` 120) | Built |
| Health | `src/app/api/health/route.ts` (`failingJobs`, notices); notices warn and do not fail | Built |
| Hourly check | `.github/workflows/data-jobs.yml`, cron `17 * * * *`. A scheduled run fails on unhealthy, which emails the owner | Built |
| Backups | `scripts/backup-db.sh:67` (`CHURN`) | Built |
| Measurement | `scripts/sync-measure.ts` | Prototype |
| Shell limits | `apps/desktop/src-tauri/src/server.rs:43` (`MAX_RESPONSE_BYTES` 16 MiB), :48 (`REQUEST_TIMEOUT` 60 s), :52 (`ACTION_TIMEOUT` 310 s) | Built. `PAGE_REQUESTS` comes in phase 8 (K6, 8k, 8ab) |
| Copy preparation | `apps/desktop/src/platform/db-prepare.ts:56–75`; `runMigrations` at :64 | Built. Phase 9 adds the copy flag |
| Desktop routes | `src/app/api/desktop/`: only `actions/run` and `images/` | No sync route yet |

### 2.2 Defects in the prototype that this design fixes (from L53 B1)

| # | Defect | Fix (section) |
|---|---|---|
| F1 | The prune is not atomic (`pull.ts:233–247`) | One statement per batch, a floor tagged with the epoch, a horizon guard (3.12) |
| F2 | The floor and the entries are read in different snapshots (`pull.ts:150–169`) | Every read of an answer comes from one snapshot (3.6) |
| F3 | Scope is computed before the horizon is read (`pull.ts:73–76`) | Scope is computed from inputs read in the answer's snapshot, on every request (3.4) |
| F4 | Capture is not production-ready, and is defined outside Drizzle | Generated, `public.`-qualified, `search_path = ''`, installed by a migration (3.2) |
| F5 | A copy would capture its own writes | The `uniiverse.copy` flag (3.2) |
| F6 | Any 401 signs the member out | Only the session check answers 401 (3.5) |
| F7 | Answers travel uncompressed | Sizes are budgeted as uncompressed JSON (3.6) |
| F8 | An erasure leaves the person's ids in the log | `forgetInSyncLog` in the erasure's transaction (3.9) |
| F9 | Live columns are sent (`columns.ts:17`) | Only columns the build knows (3.6) |
| F10 | Tier C is invalidated on insert | Updates and deletes only (3.2) |

### 2.3 Vendor facts and probes this design relies on

**Vercel, "Functions Limits"** (page last updated 2026-08-24, read 11 Dec 2026):
- unstreamed responses are limited to 4.5 MB (`FUNCTION_RESPONSE_PAYLOAD_TOO_LARGE`);
- request bodies are limited to 4.5 MB;
- Hobby's maximum duration is 300 s;
- Active CPU excludes waiting for I/O.

**Vercel, "Fluid compute pricing"** (last updated 2026-06-16, read 11 Dec 2026):
- Hobby includes 4 hours of Active CPU, 360 GB-hours of Provisioned Memory and 1,000,000 invocations;
- Active CPU is not billed during I/O;
- Provisioned Memory continues billing during I/O;
- a paused Hobby team does not resume on its own.

ADR 0009's budget table (`docs/2.0/decisions/0009-infrastructure-and-budget.md:16–19`) agrees.

**Supabase, egress documentation** (no date shown, read 11 Dec 2026):
- the Free plan includes 5 GB of uncached and 5 GB of cached egress a month;
- database egress to a client counts;
- going over brings a notification, then a grace period, then Fair Use restrictions;
- DECISION_REGISTER's AW5 (:597–600) records that a repeat gets no further grace period.

**Local probe, PostgreSQL 16.15** (TEMP tables only, 11 Dec 2026):
- the built-in `sha256(bytea)` works;
- `jsonb_agg(… ORDER BY …)::text` is deterministic, because jsonb's text form is canonical;
- one statement sees one snapshot across its subqueries;
- `CREATE TABLE … REFERENCES sessions(id)` takes `ShareRowExclusiveLock` (and `AccessShareLock`) on the referenced table. That blocks writers, not readers.

**Local probe, PGlite 0.6.1** (it reports "PostgreSQL 19.0"; 11 Dec 2026):
- `sha256`, `convert_to` and `encode(…,'base64')` work, with the same digest as PostgreSQL;
- jsonb text is canonical;
- `pg_snapshot_xmin(pg_current_snapshot())` is readable.

**Carried from L53** (PostgreSQL 16 documentation, fetched 11 Dec 2026, and its probes):
- `lock_timeout` applies to each lock;
- a `statement_timeout` set by the previous statement bounds a whole DO block;
- `pg_current_xact_id()` assigns a transaction id even in a read-only transaction.

---

## 3. The design, by component

### 3.1 The contract: `src/sync/protocol.ts`

The module is shared by the client and the server. It replaces the prototype's shapes.

```ts
export const SYNC_PROTOCOL = 2;                         // what this build speaks
export const SUPPORTED_PROTOCOLS: readonly number[] = [2]; // what this server answers; [N, N+1] during a transition (3.8)
export const HIDDEN_COPY_MAX_DAYS = 30;                 // premise 6; phase 8's 8q applies it; raising it is the owner's decision

export type FullCause = "memory-start" | "memory-loss" | "rebuild" | "first" | "resync" | "unknown";
export type MemoryReason = "off" | "clearKey" | "converting" | "decrypting" | "suspended" | "locked" | "unknown";
export interface SchemaMark { idx: number; tag: string }       // the build's newest embedded migration
export interface Known { session: string; facts: string; shell: string }
export interface FullMark { cause: FullCause; reason?: MemoryReason }
export interface Pace { min: number; idle: number }            // seconds

export interface StartRequest { protocol: number; schema: SchemaMark; full: FullMark; known?: Known }
export interface SnapshotRequest {
  protocol: number; schema: SchemaMark;
  cursor: string;               // the start cursor (a full sync) or the held cursor (a refill): identity only, never moved
  table: string;
  after?: string;               // the previous page's `next`, verbatim
  owners?: string[];            // narrows the table's owners; intersected with scope (members), mapped back (certification)
  full?: FullMark;              // a full sync's page (its bytes count under this cause) ...
  refill?: true;                // ... or a refill page; exactly one of the two
  limit?: number;               // rows: default 1,000, at most 5,000
}
export interface PullRequest {
  protocol: number; schema: SchemaMark;
  cursor: string; scopeDigest: string; tablesDigest: string; keyId: string; heldFrom: number;
  known: Known;
  limit?: number;               // entries: default 2,000, at most 5,000
}

interface Common { ok: true; protocol: number; serverTime: number /* ms, phase 8's K5 */; schema: SchemaMark }
export interface StartAnswer extends Common {
  cursor: string; pace: Pace; wait?: number; digests: Known;
  session?: SessionSnapshot;    // members: always (the copy is empty); certification: never (11.8)
  facts: ServerFacts; shell: ShellFacts; scope: ScopeView;
  keyId: string; heldFrom: number; tablesDigest: string; tables: Record<string, string>;
  resync?: "floor" | "foreign"; // with resync, nothing else is applied
}
export interface SnapshotAnswer extends Common {
  table: string; rows: TableRows; next: string | null; scopeTag: string; tableDigest: string;
  resync?: "floor" | "foreign"; wait?: number;   // with resync: no rows
}
export interface PullAnswer extends Common {
  cursor: string; more: boolean; pending: boolean; unchanged?: true;
  pace: Pace; wait?: number; digests: Known;
  session?: SessionSnapshot; facts?: ServerFacts; shell?: ShellFacts; scope?: ScopeView;
  keyId: string; heldFrom: number; tablesDigest: string; tables?: Record<string, string>;
  changes?: TableChanges[]; games?: string[]; ranks?: string[]; reread?: string[];
  resync?: "floor" | "foreign";
}
export type SyncErrorKind =
  | "badRequest" | "tooLarge" | "signedOut" | "accountEnded" | "browser" | "setup" | "certification"
  | "protocol" | "ahead" | "slowDown" | "allowance" | "failed" | "unavailable";
export interface SyncRefusal { ok: false; error: SyncErrorKind; wait?: number; errorDigest?: string; supported?: [number, number] }
```

**The cursor (version 2).**
- **Format:** `"<xid>.<id>.<e8>.<u8>"`.
  - `xid` is a decimal xid8 and `id` a decimal bigint.
  - `e8` is the first 8 base64url characters of sha256(epoch uuid).
  - `u8` is the first 8 base64url characters of sha256(epoch uuid ‖ `":"` ‖ userId).
- **The `cursorFrom(h, epoch, userId)` codec** lives here, with its tests.
- **Version 2 everywhere.** The action call's write cursors and read positions use this form too (3.10).
- **Certification:** its cursors are sealed (section 11.6).

**`PROTOCOL_KEYS`: `Record<table, readonly string[]>`.**
- It lists each replicated table's key columns, in order. It is append-only.
- A table's key never changes in place; a new key becomes a new table.
- `protocol.test.ts` fails if an existing entry changes.

**Answer shapes are a contract with installed desktops.** Within a protocol, fields are only ever added.

### 3.2 The change log and capture

#### Schema

`src/server/db/schema/sync.ts` defines three tables, with a small `xid8` custom type:
- drizzle-kit generates the tables;
- the triggers are custom SQL in the same migration, as migration 0070 did;
- `pnpm db:generate` regenerates `src/server/db/migrations.generated.ts`, where each file is hashed (`scripts/migrations-embedding.ts:8–45`).

The migration takes the next free number at merge: 0078 if phase 8's 0077 lands first.

```sql
CREATE TABLE "sync_log" (
  "xid" xid8 DEFAULT pg_current_xact_id() NOT NULL,
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "sync_log_id_seq"),
  "tbl" text NOT NULL, "k" jsonb NOT NULL,
  "op" text NOT NULL CONSTRAINT "sync_log_op_check" CHECK ("op" IN ('u','d')),
  "owner" uuid, "at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sync_log_pkey" PRIMARY KEY ("xid","id"));   -- serves cursor reads, prune and compaction
CREATE UNIQUE INDEX "sync_log_epoch_idx" ON "sync_log" ("tbl") WHERE "tbl" = '~epoch';

CREATE TABLE "sync_counts" (                               -- premise 8's counts: no account, session id or address
  "day" date NOT NULL,                                     -- UTC
  "kind" text NOT NULL CONSTRAINT "sync_counts_kind_check" CHECK ("kind" IN
    ('full','full-cert','refill','memory-start','memory-session','pull','allowance','alert')),
  "class" text NOT NULL,
  "n" integer DEFAULT 0 NOT NULL, "bytes" bigint DEFAULT 0 NOT NULL,
  "first_at" timestamptz,                                  -- set only on 'alert' rows
  CONSTRAINT "sync_counts_pkey" PRIMARY KEY ("day","kind","class"));

CREATE TABLE "desktop_sync_usage" (                        -- the per-session allowance meter (3.13); today only
  "session_id" uuid PRIMARY KEY REFERENCES "sessions"("id") ON DELETE CASCADE,
  "day" date NOT NULL, "bytes" bigint DEFAULT 0 NOT NULL,
  "full_syncs" integer DEFAULT 0 NOT NULL, "memory_classes" smallint DEFAULT 0 NOT NULL);

ALTER TABLE "sync_log" ENABLE ROW LEVEL SECURITY;          -- and the same for the other two
-- docs/DATABASE_PERMISSIONS.md's grants block for the three tables and sync_log_id_seq:
-- nothing for Supabase's Data API roles, SELECT for the backup role (migration-grants.ts rules)
```

**Locks taken by `desktop_sync_usage`.**
- Its foreign key takes `ShareRowExclusiveLock` on `sessions`, as the probe in 2.3 showed.
- This blocks sign-ins and `last_seen_at` updates for the migration's few seconds. Readers are not blocked.
- `sessions` itself is not altered. Phase 8 owns that table, and adding a column would take `AccessExclusiveLock`.

**Erasure.**
- A user's sessions are deleted with the user, and the usage rows go with them by the cascade.
- `tests/db/privacy-erasure.test.ts`'s table list (:78, :202–211) gains `desktop_sync_usage`, with that rule.
- `sync_counts` holds no ids.

#### The generated functions

`src/server/sync/capture.ts` keeps `captureStatements(tables)` as the single generator. The migration and the tests both use its output. The rules are in `src/server/sync/capture-rules.ts`:

```ts
export interface CaptureRule {
  quiet?: readonly string[];                                 // a change to these alone logs nothing
  buckets?: readonly { column: string; seconds: number }[];  // compared by floor(epoch / seconds)
  flush?: { partition: readonly string[]; order: string };   // on insert, also log the partition's previous row
}
export const CAPTURE_RULES: Partial<Record<string, CaptureRule>>;
export const TIER_C = { match_details: { key: ["match_id"] }, match_timelines: { key: ["match_id"] } } as const;
export const RANKS = { last_known_ranks: { key: ["puuid"] } } as const;   // S3
```

`SCOPE_INPUT_COLUMNS` and its recorder argument are dropped. Scope is now checked on every request (3.4).

**What the functions are.**
- Each captured table gets `public.sync_capture_<table>_{ins,upd,del}`, and there is one `public.sync_capture_truncate()`.
- They are plpgsql with `SET search_path = ''`, as migration 0070's functions are.
- Every name is qualified with `public.`.
- They run with the caller's rights (SECURITY INVOKER).
- They write only `public.sync_log`.

**The triggers.** They are AFTER INSERT, UPDATE and DELETE triggers, `REFERENCING` transition tables, `FOR EACH STATEMENT`, plus AFTER TRUNCATE.

**An example of the generated shape** (an update, with a row filter):

```sql
CREATE OR REPLACE FUNCTION public.sync_capture_riot_accounts_upd() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.sync_log (tbl, k, op, owner)            -- left the filter, or changed key or owner: 'd' under the old
  SELECT 'riot_accounts', jsonb_build_array(o.id), 'd', <owner expression over o>
  FROM old_rows o LEFT JOIN new_rows n ON n.id = o.id
  WHERE <filter over o> AND (n.id IS NULL OR NOT (<filter over n>) OR <owner over n> IS DISTINCT FROM <owner over o>);
  INSERT INTO public.sync_log (tbl, k, op, owner)            -- passes the filter and a sent column changed: 'u'
  SELECT 'riot_accounts', jsonb_build_array(n.id), 'u', <owner expression over n>
  FROM new_rows n LEFT JOIN old_rows o ON o.id = n.id
  WHERE <filter over n> AND (o.id IS NULL OR NOT (<filter over o>) OR <owner over o> IS DISTINCT FROM <owner over n>
     OR ROW(n.<sent, not quiet columns>) IS DISTINCT FROM ROW(o.<same>));   -- bucketed columns compared by bucket
  RETURN NULL;
END $$;
```

The filter and the owner expression come from the catalogue (its row filters and owner rule, catalogue-privacy.md §3.12).

**When a row is logged** (L53 B2, kept):
- **Changes are found by an explicit column list from the build's catalogue.**
  - The list is the sent columns, minus the quiet ones. Bucketed columns are compared by bucket.
  - A column the build has not catalogued logs nothing.
- **The catalogue's row filter is applied at capture:**
  - an insert that passes it logs `u`;
  - an update from passing to failing logs `d` under the old owner;
  - a change of owner or key logs `d` under the old one and `u` under the new one;
  - a delete that passed logs `d`.
- **`flush`, for `rank_snapshots`:** an insert also logs the previous reading of its (account, queue). That reading's exact `confirmed_at` is LP evidence (`src/server/jobs/rank-watch.ts` header).
- **TRUNCATE of a captured table** runs `sync_capture_truncate()`. It deletes the epoch row, so every device starts again. No application code truncates these tables.
- **Tier C (`match_details`, `match_timelines`)** logs only updates whose content changed, and deletes.
  - The key is `[match_id]` and the owner is NULL.
  - Inserts are not logged: a device never holds a game it was not sent.
- **`last_known_ranks` (S3)** logs inserts, updates and deletes with the raw key `[puuid]`.
  - The owner is the linked player account of a current member: `team_member`, `archived_at` NULL, `owner_type 'player'`.
  - With no such account the owner is NULL, the catalogue's "ranks" group.

    ```sql
    (SELECT ra.id FROM public.riot_accounts ra JOIN public.players p ON p.id = ra.player_id
      WHERE ra.puuid = n.puuid AND ra.owner_type = 'player' AND p.team_member AND p.archived_at IS NULL
      ORDER BY ra.id LIMIT 1)
    ```
  - Raw PUUID keys exist only for this table, and only server-side. A key is turned into a stand-in in the server process before it leaves (3.9). It never travels raw.
  - The volume is at most `RANK_LOOKUPS_PER_DAY` = 1,000 a day (`participant-ranks.ts:48`).

**Not captured:**
- `match_multikills`: only 0070's trigger and the cascade write it.
- Global builds: they are anonymous and rewritten in bulk, and the device keeps them as answers with their time.
- `sync_log`, `sync_counts` and `desktop_sync_usage`.
- Every table outside the catalogue's replicated and on-demand lists.

**Recommendations to the catalogue.** These are its decision, and its design has not adopted them:
- `rank_snapshots.confirmed_at` as a 1-hour bucket, with the flush rule. That would make it a cost lever at five times the team (section 5).
- `riot_accounts.last_sync_at` stays logged.
- A replicated `app_settings` row is captured with a row filter on `key`.

#### The migration's capture block (L53 B3, kept)

```sql
-- the generated CREATE OR REPLACE FUNCTION statements (they take no table lock)
SELECT set_config('uniiverse.saved_lock_timeout', current_setting('lock_timeout'), true);
SELECT set_config('uniiverse.saved_statement_timeout', current_setting('statement_timeout'), true);
SELECT set_config('lock_timeout', '2s', true);
SELECT set_config('statement_timeout', '5s', true);   -- bounds the whole block below
DO $$ BEGIN
  IF current_setting('uniiverse.copy', true) = 'on' THEN RETURN; END IF;     -- a desktop copy gets no capture
  LOCK TABLE <catalogue tables, parents first, then Tier C and last_known_ranks> IN SHARE ROW EXCLUSIVE MODE;
  -- the generated CREATE TRIGGER statements
  INSERT INTO public.sync_log (tbl, k, op)
    VALUES ('~epoch', jsonb_build_array(gen_random_uuid()::text, 'public.sync_log'::regclass::oid::text), 'u');
END $$;
SELECT set_config('lock_timeout', current_setting('uniiverse.saved_lock_timeout'), true);
SELECT set_config('statement_timeout', current_setting('uniiverse.saved_statement_timeout'), true);
```

**Failure and lock behaviour.**
- There is no exception handler. A lock that is not free in time fails the whole batch, and nothing is recorded as applied. The request that started the migration fails, and a later request tries again.
- An attempt waits at most 5 s in total, including when phase 8's 0077 holds `sessions` in the same transaction.
- Later catalogue changes replace functions with `CREATE OR REPLACE FUNCTION`, which takes no lock. They lock only the tables that gain triggers.

**Desktop copies.**
- `prepareLocalDatabase` runs `SET uniiverse.copy = 'on'` before `runMigrations` (`db-prepare.ts:64`). Phase 9 adds this line in S2.
- The empty-schema image that the copy and the memory-only start open is built the same way.
- So a copy gets the empty tables and no triggers. `pruneRetention` in a copy therefore logs nothing.

**In the same change set:**
- `sync_log`, `sync_counts` and `desktop_sync_usage` join `CHURN` (`scripts/backup-db.sh:67`). `src/server/ops/backup-script.test.ts` requires each to be created by a migration.
- Three rows go into docs/DATABASE_PERMISSIONS.md, and its table count is updated.
- The catalogue's not-replicated list gains the three tables.
- A new decision record covers:
  - L53's wording change to ADR 0011: "every update and delete; a game insert invalidates nothing";
  - logged `last_known_ranks` inserts;
  - raw PUUID keys server-side, delivered as stand-ins;
  - the erasure's stand-in deletes.

  It amends ADR 0011:8, :21–22 and :46, and SYNC.md §10.

### 3.3 Identity: epoch, cursor, floor and reset (L53 B4, kept)

**The epoch** is the single `~epoch` row, with `k = [uuid, oid of sync_log]`. It is never pruned or compacted.

**A cursor gets `resync: "foreign"`** when its `e8` or `u8` differs, or when it is malformed. That covers:
- another database;
- a reset;
- a copy left behind by another member.

The device empties the copy and starts again. A hidden copy resumed by the same member (premise 7) keeps its `u8` and simply pulls.

**The floor** is the `app_settings` row `sync_log_floor` = `{xid, id, epoch}`.
- It is ignored unless its epoch matches.
- A cursor below it gets `resync: "floor"`: the copy is emptied, then start and snapshot run behind the progress screen.

**Reset conditions.** The state statement reads them (3.6):
- the epoch row is missing;
- its OID differs from `'public.sync_log'::regclass::oid`, meaning a logical restore recreated the table;
- the newest entry's xid is at or above `pg_snapshot_xmax`, meaning entries from a cluster with higher xids.

**`resetSyncLog(db)`** (`src/server/sync/maintenance.ts`):
- runs one transaction, with `pg_advisory_xact_lock` and a 2 s `lock_timeout`;
- checks the conditions again, runs `TRUNCATE public.sync_log`, then inserts a new epoch;
- devices then get `resync: "foreign"` with `wait`, a random 0–480 s (premise 5).

**pg_upgrade** keeps OIDs and xids, so it causes no reset.

**Runbook (docs/BACKUPS.md):**
- After any repair that bypassed triggers (`session_replication_role` or `--disable-triggers`), and after a physical point-in-time restore, run `TRUNCATE public.sync_log;`.
- To make devices re-read named tables, insert a marker: `INSERT INTO public.sync_log (tbl, k, op) VALUES ('~reread', '["<table>"]', 'u');`.

### 3.4 Scope on every request (S1)

The server computes the viewer's scope on every start, snapshot and pull, the idle fast path included. It computes it from inputs read in that answer's own snapshot. The desktop's held scope is never trusted.

**`readScopeInputs(session)`** (`src/server/sync/scope-inputs.ts`).
- It is a SQL builder that returns one canonical jsonb document of the raw inputs to the catalogue's sets (catalogue-privacy.md:236–312):
  - players' membership and archive columns;
  - accounts' owner columns;
  - the current lineup's slot and substitute players;
  - the bookmark set;
  - the session user's own links ("self").
- Each array is built with `jsonb_agg(… ORDER BY <key>)`, and jsonb's text form is canonical (2.3). The document's text, and so its digest, depends only on the data.

**`computeScope(session, inputs, ca?)`** (`src/server/sync/scope.ts`).
- It is pure: it takes no database handle. An import-graph test checks this.
- It returns `{scope, view}`, where `view` is the ScopeView v2 and the digest is the catalogue's.
- It throws `CertificationOnMemberPath` if `session.certification` is true (premise 13; section 11.2).
- A recorder test shows that a member-path request issues exactly one inputs statement.

**The memo.**
- It is an LRU of 64 entries in instance memory.
- The key is sha256(`deploymentInfo().commit` ‖ the session's scope fields), where the scope fields are what `computeScope` reads from the session.
- The value is `{inputsDigest, view}`.
- A hit is safe: the same inputs, commit and session fields give the same view, because `computeScope` is pure.

**The inputs digest is computed in SQL**, inside the fast statement (3.6):
- `inputs_digest = encode(sha256(convert_to(doc::text,'UTF8')),'base64')`;
- the document itself is returned only when that digest differs from the memo's expected digest. On a memo hit, only the digest travels.

**Restricted viewers** are non-administrators without `view-players` who have co-accounts (CA).
- CA depends on games, and the memo cannot verify it.
- So every pull of a restricted viewer runs in one `REPEATABLE READ READ ONLY` transaction:
  1. the inputs statement;
  2. `computeScope`, which gives SA;
  3. the catalogue's CA statement with SA as a parameter;
  4. the view, with CA.
- SA never has to be expressed in SQL.
- The cost is about +1 ms of CPU and +1.6 KB a pull (section 5).

**`unchanged`.** A pull answers `{unchanged: true}` only when all of the following hold:
- the state is fine: the epoch is present and here, there is no reset condition, `e8` and `u8` match, and the cursor is at or above the floor;
- the request's `tablesDigest`, `keyId` and `heldFrom` equal the server's (S4);
- the scope digest just computed equals the request's `scopeDigest`, and `""` never matches;
- no entry of any table lies in (cursor, h).

The last condition is global, not filtered by scope. Filtering it by scope is part of the scope pass lever (section 5), which is documented but not built.

**The session digest** decides only whether `session` is shipped. It can ride on an `unchanged` answer. It is sha256(the canonical session snapshot ‖ commit).

**When the scope or digests changed but no entry did:**
- the answer comes from the fast statement's own snapshot: the new `scope` and/or `tables`, with cursor `max(cursor, (h,0))`;
- for a restricted viewer it comes from the transaction's snapshot;
- one snapshot covers the scope and the horizon (probe in 2.3).

**When there are entries,** the full path runs (3.6).

**Snapshot pages carry `scopeTag`, never the scope digest.**
- `scopeTag` = base64url(sha256("uniiverse:sync-page:v1" ‖ scopeDigest ‖ tableDigest))[0..22].
- The client compares it with the value it computes from its held scope.
- A tag sent back as `scopeDigest` can never produce `unchanged`.
- The session, facts and shell digests are not on pages.

### 3.5 The routes and the order of checks (premise 4)

**Routes.** `src/app/api/desktop/sync/{start,snapshot,pull}/route.ts` are each POST, with `runtime = "nodejs"`, `dynamic = "force-dynamic"` and `maxDuration = 30`. The shell waits 60 s (`server.rs:48`). Each returns `runDesktopSyncCall(request, "<kind>")`.

**`runDesktopSyncCall(request, kind)`** (`src/server/desktop/sync-call.ts`).
- It must not import `src/server/jobs/**` or the Riot client (limit B13). A test reads the routes' `.nft.json` traces after `next build`.
- Every answer goes through phase 8's `answer()`, with `Cache-Control: no-store`.

**The order of checks.** The step number is premise 4's.

| # | Check | Refusal |
|---|---|---|
| 1 | Token bucket keyed by sha256(bearer token), in instance memory, before any database work (3.11) | 429 `{error: "slowDown", wait}` |
| 2a | Body size at most 16 KiB | 413 `{error: "tooLarge"}` |
| 2b | **The envelope only:** a JSON object; `protocol` an integer from 1 to 999; `schema` absent, or `{idx: integer ≥ 0, tag: string ≤ 64}` | 400 `{error: "badRequest"}` |
| 3 | `runDesktopSessionCall`, with the prelude option `{certification: "allow"}` (designed against 8e and 8z) | 401 `signedOut` or `accountEnded`; 403 `browser`; 503 `unavailable` |
| 4 | `protocol` below `min(SUPPORTED_PROTOCOLS)` | 409 `{error: "protocol", supported}` |
| 4 | `protocol` above the max, or `schema` ahead (a higher index, or the same index with another tag) | 409 `{error: "ahead"}` |
| 5 | `needsSetup(session)` (`session-record.ts:18–20`; false for certification) | 403 `{error: "setup"}` |
| 6a | The protocol-specific parse, with the enums: an out-of-range `full.cause` or `reason` maps to `unknown`, not 400 | 400 `{error: "badRequest"}` |
| 6b | For start and snapshot only: the allowances (3.13). Pulls are never refused by an allowance | 429 `{error: "allowance", wait: 480}` |
| 6c | The work (3.6). A certification session takes section 11's branch | 200; 500 `{error: "tooLarge" \| "failed", errorDigest}` |

So an ended account sees `accountEnded` even while the protocols differ (premise 4). Only step 3 answers 401.

**The shell.**
- Phase 9 adds three entries to `PAGE_REQUESTS`: `POST /api/desktop/sync/start`, `…/snapshot` and `…/pull`, each of phase 8's copy-only kind, with the Rust test (designed against K6, 8k and 8ab).
- The start route is copy-only too, because its answer writes the sync state.
- In a Disk process whose protection changed or could not be read, the shell refuses these routes with `protectionChanged` or `protectionUnread`. It marks every relayed answer with `disk` (encryption-gate.md §2.5).
- The server sees none of this. It answers a memory-only PC exactly as it answers any PC (P8-M, section 8).
- The routes stay behind the proxy, which checks the version (426) and the bearer's shape.

**Statuses, and what the start does with each** (premise 2; the client's design owns the screens):

| Status | Body | At start (premise 2) | While running |
|---|---|---|---|
| 200 | an answer | applied. `unchanged` counts as an applied pull (premise 3) | applied |
| 400, 413 | `badRequest`, `tooLarge` | the error screen, reported as a fault | the same; the copy and the token are kept |
| 401 | `signedOut` | sign-in, with the copy hidden | the same |
| 401 | `accountEnded` | removal | the same, at the next pull, even during a 409 `ahead` period (premise 11) |
| 403 | `setup` | `setupOnWebsite` | the same |
| 403 | `certification` | only if the certification branch is missing: a refusal, never member rows (11.2) | — |
| 409 | `protocol` | the update screen | the update screen |
| 409 | `ahead` | "The server is being updated." | the copy is shown only within the 10 minutes after the last applied pull, then the lock (premise 4) |
| 426 | from the proxy (`src/proxy.ts:60`) | the update screen | the cadence stops |
| 429 | `slowDown` | a wait if `wait` ends within 15 s, otherwise treated as no answer | waits `wait` (at most 480 s) |
| 429 | `allowance` | treated as no answer; the last failure's kind is "answering but no pull applied" | the same |
| 500, 503 | `tooLarge`, `failed`, `unavailable` | `connectionNeeded`, with ADR 0022's retries | backoff per premise 5 |

### 3.6 The read path

**The fast statement.** Every pull runs it after step 6b. It is one autocommit statement, so it reads one snapshot:

```sql
WITH s AS (SELECT pg_current_snapshot() AS snap),
i AS (SELECT <readScopeInputs document> AS doc),
d AS (SELECT i.doc, encode(sha256(convert_to(i.doc::text, 'UTF8')), 'base64') AS digest FROM i)
SELECT pg_snapshot_xmin(s.snap)::text AS h, pg_snapshot_xmax(s.snap)::text AS x, now() AS server_time,
  e.k->>0 AS epoch, (e.k->>1)::oid = 'public.sync_log'::regclass::oid AS epoch_here,
  (SELECT l.xid::text FROM public.sync_log l ORDER BY l.xid DESC, l.id DESC LIMIT 1) AS newest,
  (SELECT value FROM public.app_settings WHERE key = 'sync_log_floor') AS floor,
  (SELECT value FROM public.app_settings WHERE key = 'desktop_sync_pace') AS pace,
  d.digest AS inputs_digest,
  CASE WHEN d.digest = $3 THEN NULL ELSE d.doc END AS inputs,          -- $3: the memo's expected digest, or ''
  EXISTS (SELECT 1 FROM public.sync_log l WHERE (l.xid, l.id) > ($1::xid8, $2::bigint)
          AND l.xid < pg_snapshot_xmin(s.snap) AND l.tbl <> '~epoch') AS any_entry,
  EXISTS (SELECT 1 FROM public.sync_log l WHERE l.xid >= pg_snapshot_xmin(s.snap) AND l.tbl <> '~epoch') AS pending
FROM s CROSS JOIN d LEFT JOIN public.sync_log e ON e.tbl = '~epoch';
```

- **No transaction id is assigned:** the statement reads xmax and never calls `pg_current_xact_id()`.
- **The checks, in order:**
  1. the reset conditions, and then a reset if they hold;
  2. `e8` and `u8`, otherwise `foreign`;
  3. the floor, otherwise `floor`;
  4. the scope, from the memo or `computeScope(session, inputs)`;
  5. the `unchanged` conditions (3.4).
- **Restricted viewers** run the same statement as the first statement of their REPEATABLE READ transaction, followed by the CA statement.

**The full path** (when `any_entry` is true). It is one `REPEATABLE READ READ ONLY` transaction with `SET LOCAL statement_timeout = '10s'`:
1. **The inputs statement.** It is the first statement, so it fixes the snapshot. Then `computeScope`, and for a restricted viewer the CA statement.
2. **The window statement.** It reads:
   - the state columns;
   - a page of entries above the cursor and below h, ordered by (xid, id), with LIMIT n + 1;
   - `pending`, with the same filter.

   An entry is in the page if any of these holds:
   - `logFilter(scope)` passes;
   - it is a `~reread` marker;
   - it is a Tier C entry and `gamesVisibleTo(scope)` passes on `k->>0` (3.9);
   - it is a `last_known_ranks` entry with `owner IS NULL OR owner = ANY(SA)` (member sessions only).
3. **The rows, per table,** with only the columns the build knows and the catalogue's reductions for this viewer:
   - each key's last operation is used;
   - an upsert whose row is missing becomes a delete;
   - Tier C entries become `games` (match ids);
   - ranks entries become `ranks`: stand-ins made in the process, and a key already in the `~1.` form passes unchanged;
   - markers become `reread`.
4. **The cursor** is the last entry when `more` is true, otherwise `max(cursor, (h,0))`. It never moves back.

**Start.** It uses the same transaction shape and returns:
- the cursor `(h, 0, e8, u8)`, after the reset check;
- `scope` and `tables`: a digest per table from the catalogue's digest function, over `tablesFor(scope)`;
- `tablesDigest`, `keyId` and `heldFrom`;
- `session` (members only; never for certification, 11.8), `facts` and `shell`.

Start reads no rows. It is called only for a full sync, so its request always carries `full`.

**Snapshot.** It uses the same transaction shape. It:
- checks identity against the request's cursor (its epoch, `e8` and `u8`), otherwise it answers with `resync`;
- computes the scope in its own snapshot;
- intersects `owners` with the scope for members; certification maps them back (11.5);
- reads one page with the table's retention rule (`since`; for `rank_snapshots` it also keeps each (account, queue)'s latest reading before `since`);
- returns `rows`, `next`, `scopeTag`, `tableDigest` and `serverTime`.

It never moves the cursor. L53's `before` parameter is dropped: a widened window changes the table's digest, and the table is refilled.

**Columns the build knows.** `syncedColumns(table, buildColumns(table))`, where `buildColumns` reads the Drizzle table (`getTableColumns`, by database name) instead of `tableColumns` (`columns.ts:17`).

**Sizes.**
- A pull reads 2,000 entries by default and 5,000 at most. Snapshot pages hold 1,000 rows by default and 5,000 at most.
- **The byte guard:** if the serialized answer is over 3,500,000 bytes, halve the limit and read again, at most three times. If one entry or one row is still over, answer 500 `{error: "tooLarge", errorDigest}`, logged through `logDesktopStop`.
- This keeps answers under Vercel's 4.5 MB limit for unstreamed responses (2.3). The shell reads whole bodies up to 16 MiB (`server.rs:43`).
- **Never streamed:** a failure after a 200 would leave a truncated body.

### 3.7 What answers carry besides rows

| Field | In | Notes |
|---|---|---|
| `ok`, `protocol` | all | the protocol the answer was built for (3.8) |
| `cursor`, `more`, `pending` | start (cursor only), pull | `pending`: committed entries are held back by an older open transaction. The client does not show "up to date", and pulls again no sooner than `pace.min` |
| `unchanged` | pull (members only) | 3.4's conditions. It is an applied pull |
| `serverTime` | all | the database's `now()` in ms (phase 8's K5) |
| `schema {idx, tag}` | all | the build's newest embedded migration. It lets the client check again after a server rollback |
| `pace {min, idle}`, `wait` | start, pull; `wait` also on refusals and resyncs | 3.11 |
| `digests {session, facts, shell}` | start, pull | the device sends them back as `known` |
| `session`, `facts`, `shell` | when their digest differs (start: always, except `session` for certification) | `session` and `facts` exactly as phase 8's snapshot builds them (designed against 8g). `facts` carries `changeLogRetentionDays` (K4). `shell` comes from `loadShellFacts`, cached 30 s |
| `scope` | start; pull when the digest differs | ScopeView v2 |
| `keyId`, `heldFrom`, `tablesDigest` | start, pull | always. `keyId` = hex(HMAC(stand-in key, "key-check"))[0..16] (catalogue-privacy.md:355–375); `heldFrom` = `RANKED_YEAR_START` in ms; `tablesDigest` = sha256 of the sorted (table, digest) pairs |
| `tables` | start; pull when `tablesDigest` differs | the client refills each table whose digest changed (S4) |
| `changes`, `games`, `ranks`, `reread`, `resync` | pull | 3.6, 3.9. `resync` is `floor` or `foreign` |
| `scopeTag`, `tableDigest`, `next` | snapshot | 3.4, 3.6 |

**Never carried:**
- the minimum client version, the token and `expiresAt` (phase 8's refresh carries it);
- any raw PUUID;
- for certification, any raw id or key (section 11).

`known.catalogue` and `resync: "catalogue"` are dropped. Per-table digests replace them (S4).

### 3.8 Versions (S5; L53 B9 amended)

**Protocols.**
- The server answers each protocol in `SUPPORTED_PROTOCOLS`, routed by the request's `protocol`. There is one answer builder per protocol: `BUILDERS: Record<number, {start, snapshot, pull}>`. Today only builder 2 exists.
- The check order is in 3.5: an envelope-only check before the session, then 409 `protocol` or `ahead` after it, then the protocol-specific parse.
- So an old desktop with an old body and an old cursor gets 401, `accountEnded` or 409, never 400.

**Raising the protocol from N to N+1** (only for an answer shape that cannot be extended by adding fields):
1. The server deploys `SUPPORTED_PROTOCOLS = [N, N+1]`, with both builders.
2. The release that speaks N+1 is published. Store certification may take up to 3 business days.
3. Once that release is offered, the AW3 minimum-version raise follows (DECISION_REGISTER:585–590). Older builds then get the proxy's 426 and the update screen.
4. N is removed from `SUPPORTED_PROTOCOLS`, with its builder.

So nobody is refused before an update is offered (AW3).

**Keys.**
- Keys never change in place (`PROTOCOL_KEYS`, 3.1), so a builder never has to translate keys.
- If one ever had to, the capture would log the previous key shape for the transition. That is designed, not built.

**A desktop ahead of the server** (a higher schema index, the same index with another tag, or a higher protocol):
- it gets 409 `ahead`;
- the client writes nothing to the copy, shows it only within the 10 minutes, then locks (premise 4).

**A desktop behind the server.**
- Rows go out with the build's columns (`cols` per table), and the client keeps what its schema holds.
- A column is dropped from replication only after the minimum version excludes every build that needs it.

**Catalogue and local migration changes.**
- A table's digest changes, the pull carries `tables`, and the client refills that table.
- A desktop update that migrates its copy re-reads the touched tables in the same way.

### 3.9 Tier C, ranks and the erasure (L53 B10; S3)

**Who is told about a game.**
- `gamesVisibleTo(scope)` (`src/server/sync/scope.ts`) is `EXISTS (SELECT 1 FROM public.account_matches am WHERE am.match_id = <id> AND am.account_id = ANY(<scope accounts>))`, using `account_matches_match_idx`.
- The on-demand read in the action call uses the same function. A test checks that both callers do.
- A randomized test holds it equal to the match-history read guard (`src/server/players/match-history.ts:851–858`).

**Ranks (S3).**
- `ranks: string[]` carries the stand-ins of `last_known_ranks` keys that changed (`standIn(puuid)` = `"~1."` + base64url(HMAC(key, "puuid:" + puuid))[0..22], under the stand-in key; catalogue-privacy.md:355–375).
- Visibility:
  - owner NULL goes to every member session;
  - an owned entry goes only where the owner is in SA;
  - certification never receives ranks.
- The client applies the catalogue's drop rule 2 to them.

**`forgetInSyncLog(tx, subject)`** (`src/server/sync/maintenance.ts`).
- It runs as the last statements of `eraseSubject`'s transaction (`erasure.ts:564`), after `applyPlan` has deleted `last_known_ranks` (:651–652) and every trigger and cascade has fired.
- `$1` holds the subject's user, player and account ids. `$2` holds their PUUIDs. `$3` holds the games only they played, from the erasure plan.

```sql
WITH gone AS (
  DELETE FROM public.sync_log l
  WHERE l.tbl NOT LIKE '~%' AND (
        l.owner::text = ANY($1) OR l.k ?| $1
     OR (l.tbl IN ('match_details','match_timelines') AND l.k->>0 = ANY($3))
     OR (l.tbl = 'last_known_ranks' AND l.k->>0 = ANY($2)))
  RETURNING l.tbl, l.owner)
INSERT INTO public.sync_log (tbl, k, op)
SELECT '~reread', jsonb_agg(DISTINCT g.tbl), 'u' FROM gone g
WHERE g.tbl NOT IN ('match_details','match_timelines','last_known_ranks')
  AND (g.owner IS NULL OR NOT (g.owner::text = ANY($1)))
HAVING count(*) > 0;
INSERT INTO public.sync_log (tbl, k, op, owner)               -- $4: stand-ins of $2, made in the server process
SELECT 'last_known_ranks', jsonb_build_array(s), 'd', NULL FROM unnest($4::text[]) AS s;
```

**How each kind of row leaves devices:**
- the person's own rows, by scope narrowing;
- rows of other owners keyed by the person, by the `~reread` marker;
- shared games, by their Tier C redaction entries;
- cached ranks, by the stand-in deletes.

Afterwards no raw PUUID of the person remains in `sync_log`.

**The stand-in deletes.** Each stand-in delete is a keyed pseudonym of the person's PUUID. It is the same class of value the erasure records already keep (`tokens.ts:4–24`). It is pruned with the log.

**The reconcile.**
- `reconcileErasures` (`reconcile.ts:49`) tokenises the log's distinct owners and key ids, and the raw PUUID keys of `last_known_ranks`, with `tokensFor`'s tags (user, player, account, puuid).
  - The `recent` mode covers entries logged in the last 2 days.
  - The `full` mode covers all.
- For a match found only in the log (the rows are already gone: an erasure made while 1.0 ran during a D8 rollback), `forgetInSyncLog` runs directly with the matched ids.

**The erased person's own device** gets 401, because the user row is gone. Phase 8 decides what happens to that copy.

**The end-to-end test, `tests/db/sync-erasure.test.ts`.**
- The server runs on PostgreSQL 16, with two or three PGlite copies synced through the real client and the route handlers called in process with phase 8's bearer fixture.
- After the erasure and one pull each, every table of each copy and the on-demand cache must pass the erasure test's trace scan.
- Each of these mutations must make the test fail:
  - no forget;
  - no Tier C update capture;
  - no garbage collection;
  - no re-read (if the catalogue has a row of another owner keyed by a person; otherwise recorded as not applicable);
  - no scope enforcement;
  - no ranks stand-in delete;
  - no read-position check (3.10).

### 3.10 The action call: read positions, write cursors, the tick and the guard

**Read positions (S2).**
- For every read action (kind `"read"`, which includes `stores` reads and kept cross-game answers), the action call runs one statement before the action:

  ```sql
  SELECT pg_snapshot_xmin(pg_current_snapshot())::text AS h,
         (SELECT k->>0 FROM public.sync_log WHERE tbl = '~epoch') AS epoch
  ```

- It answers with `readAt = "<h>.0.<e8>.<u8>"`. If there is no epoch, it omits `readAt`, and the answer is shown but never stored.
- **The client's contract (W4, the client design's to build).** Under the copy's write lock, store the answer only if both hold:
  - the copy's applied cursor (xid, id) is at or below (readAt's xid, 0);
  - `e8` and `u8` are equal.

  Otherwise discard the answer and fetch once more.
- **Why this is sound.** Every invalidation the copy has applied came from a transaction whose xid is below the cursor's, and so below `h`. Such a transaction had committed before the read's snapshot, so the action's later reads already saw its effect. Invalidations above `h` are not yet applied. The pull that applies them drops the stored answer.
- **The test** is in `sync-erasure.test.ts`: read G, commit a former subject's erasure, apply a pull, then store. The copy must not hold the participant. Removing the check must make the test fail.

**Write cursors.** `cursorAfterWrites` (moved from `pull.ts:227–230` to `src/server/sync/read.ts`, and used at `action-call.ts:206`) emits the version 2 form `"<xmax>.0.<e8>.<u8>"`, read after the write commits. The client pulls up to it before the page renders again (premise 10).

**The tick (L53 B12, kept).**
- `after(() => runTickIfDue(db))` runs on the action route, as the web layouts do (`src/app/(admin)/layout.tsx:41`).
- It never runs on the sync routes (`src/server/jobs/background.ts:96–114`).
- The tick lease is global, so desktops cannot multiply Riot requests.
- It is kept only if limit B12 passes.

**The guard (L53 B13, kept).** An action answer over 4,000,000 bytes becomes 500 `{ok: false, error: "tooLarge", errorDigest}`.

### 3.11 Pace, waits and the bucket (premise 5)

**Pace.**
- The defaults are `min` 10 s (between pulls while `pending`, and the floor of every retry) and `idle` 180 s while visible.
- "Visible" means not minimised, not hidden, and the Windows session not locked.
- The `app_settings` row `desktop_sync_pace` = `{min, idle}` is read in the state statement, so it costs no extra query.
- The effective value is the larger of the default and the row, capped at 480 s.
- The owner can slow every desktop with one SQL update. It needs no deploy and no desktop update.

**`wait`** is always capped at 480 s:
- a random 0–480 s on a reset;
- 0 on a floor resync;
- the seconds until the next token on `slowDown`;
- 480 s on `allowance`.

There is no heartbeat. Retries follow premise 5's ladder on the client.

**The token bucket** (`src/server/sync/bucket.ts`):
- It is keyed by sha256(bearer token) and covers all three routes.
- Capacity is 120. It refills one token per 10 s.
- The map is an LRU bounded at 10,000 keys, so a flood of distinct tokens cannot grow memory.
- Over the limit, it answers 429 `slowDown` with `wait`. Each instance logs one line an hour with the count of throttled keys, and no token-derived value.
- It does not stop floods across instances: the database-backed allowances in 3.13 do that for bytes.

### 3.12 Daily maintenance (L53 B11; premise 6)

These steps go in `src/server/jobs/integrity.ts`, after `reconcileErasures` and `clearCachesAfterErasure` (:60–63). Each is wrapped in `.catch` and reports degraded on failure. Together they run within a 5 s budget.

1. **`checkSyncCapture(db)`.** It checks that:
   - the expected triggers are present and enabled (`tgenabled = 'O'`);
   - the function bodies equal `captureStatements()`;
   - no other table has capture;
   - the epoch row is present and belongs to this table;
   - no entry is at or above xmax (otherwise it runs `resetSyncLog`);
   - the log is under its size cap.

   The summary holds counts only.
2. **`compactLog(db, {batch: 20000})`:**

   ```sql
   WITH h AS (SELECT pg_snapshot_xmin(pg_current_snapshot()) AS x),
   latest AS (SELECT DISTINCT ON (tbl, k, owner) tbl, k, owner, xid, id FROM public.sync_log, h
              WHERE tbl NOT LIKE '~%' AND xid < h.x ORDER BY tbl, k, owner, xid DESC, id DESC),
   v AS (SELECT l.xid, l.id FROM public.sync_log l JOIN latest t
           ON l.tbl = t.tbl AND l.k = t.k AND l.owner IS NOT DISTINCT FROM t.owner
         WHERE (l.xid, l.id) < (t.xid, t.id) LIMIT $1)
   DELETE FROM public.sync_log s USING v WHERE s.xid = v.xid AND s.id = v.id;
   ```

   - Grouping by owner keeps the `d` entries that an owner change writes.
   - The superseding entry lies below the horizon, so a device below a deleted entry still receives the later one.
3. **`pruneLog(db, before)`.** `before` = now − `CHANGE_LOG_RETENTION_DAYS` days. The default is 30, the range 1–365. The value is phase 8's K4 fact (`facts.changeLogRetentionDays`). Each batch is one statement:

   ```sql
   WITH h AS (SELECT pg_snapshot_xmin(pg_current_snapshot()) AS x),
   ep AS (SELECT k->>0 AS epoch FROM public.sync_log WHERE tbl = '~epoch'),
   victims AS (SELECT l.xid, l.id FROM public.sync_log l, h
               WHERE EXISTS (SELECT 1 FROM ep) AND l.at < $1 AND l.xid < h.x AND l.tbl <> '~epoch'
               ORDER BY l.xid, l.id LIMIT $2),
   gone AS (DELETE FROM public.sync_log l USING victims v WHERE l.xid = v.xid AND l.id = v.id RETURNING l.xid, l.id),
   top AS (SELECT xid, id FROM gone ORDER BY xid DESC, id DESC LIMIT 1)
   INSERT INTO public.app_settings (key, value, updated_at)
   SELECT 'sync_log_floor', jsonb_build_object('xid', top.xid::text, 'id', top.id, 'epoch', ep.epoch), now() FROM top, ep
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
   WHERE app_settings.value->>'epoch' IS DISTINCT FROM EXCLUDED.value->>'epoch'
      OR ((EXCLUDED.value->>'xid')::xid8, (EXCLUDED.value->>'id')::bigint)
       > ((app_settings.value->>'xid')::xid8, (app_settings.value->>'id')::bigint);
   ```

   - **The size cap:** past 150,000 entries, the oldest go whatever their age, and the floor moves.
   - **Retention is a cache policy (premise 6).** It weighs the compacted log's size (limit B11) against the egress of fresh snapshots, 2.5–4 MB each. A longer log can save egress.
   - **A device away longer than the retention** gets `resync: "floor"`.
   - **A hidden copy** older than the smaller of `HIDDEN_COPY_MAX_DAYS` and the retention is deleted at the next start, before anything is shown. Phase 8's 8q applies this.
4. **Usage cleanup:** `DELETE FROM public.desktop_sync_usage WHERE day < (now() AT TIME ZONE 'UTC')::date`.
5. **N** (3.13): the job computes it and stores it in the `app_settings` row `sync_owner_n`. That key is not replicated.

`db-usage` already lists every table's rows and bytes (`src/server/jobs/db-usage.ts:57–60`). That is how D8 watches the log.

### 3.13 Counts, allowances and alerts (premise 8; S6, S7)

All of this lives in `src/server/sync/counts.ts`, with the constants in `src/server/sync/limits.ts`.

**What is counted, per UTC day, in `sync_counts`:**

| kind | class | n | bytes |
|---|---|---|---|
| `full` (members) | cause: `memory-start`, `memory-loss`, `rebuild`, `first`, `resync`, `unknown` | +1 at the start request | the start answer, plus every snapshot page whose request carries `full` with this cause |
| `full-cert` (certification) | the same causes | the same | the same |
| `refill` | the table | +1 per refill page | page bytes |
| `memory-start` | reason: `off`, `clearKey`, `converting`, `decrypting`, `suspended`, `locked`, `unknown` | +1 per memory start or memory loss carrying a reason | — |
| `memory-session` | reason | distinct sessions that made a memory start with this reason today | — |
| `pull` | `cold` or `warm` | +1 per pull | answer bytes |
| `allowance` | `report`, `fuse` or `global` | the first crossing of the report line per session; each fuse refusal | — |
| `alert` | `desktop-memory` or `desktop-sync-allowance` | first crossing; `first_at` set | — |

**How counts are written.**
- **Full syncs, refills and allowances** are written exactly, in `after()`, by one upsert:

  ```sql
  INSERT INTO public.sync_counts AS c (day, kind, class, n, bytes, first_at)
  VALUES ($1, $2, $3, $4, $5, CASE WHEN $2 = 'alert' THEN now() END)
  ON CONFLICT (day, kind, class) DO UPDATE SET n = c.n + EXCLUDED.n, bytes = c.bytes + EXCLUDED.bytes;
  ```

- **Pulls** are counted in instance memory and flushed every 5 minutes by the same upsert, as `db/egress.ts` does. An instance that dies loses at most 5 minutes of pull counts.
- **`cold` versus `warm`.** A pull is `cold` when it is the first request of its instance (a module-level flag). This measures the cold share on production.
- **Causes and reasons are desktop-supplied.** They are used only for counting, never for a decision. Anything outside the enums counts as `unknown`.

**Distinct memory sessions.** On a start request carrying a memory reason, one small transaction runs:
1. `INSERT … ON CONFLICT DO NOTHING` the session's usage row;
2. `SELECT day, memory_classes … FOR UPDATE`;
3. set the reason's bit, after resetting the bits if `day` is not today;
4. if the bit was new, increment `memory-session`.

So a reload loop counts one session.

**The privacy of the usage row.**
- The session id with the day's reason bits and bytes lives only in `desktop_sync_usage`. That row is the allowance meter.
- It is linkable to an account through `sessions` until the end of its UTC day.
- It is deleted by the daily cleanup and with the session.
- `sync_counts` holds no account, session id or address.

**Allowances (S6).** They apply to start and snapshot requests only, after the parse. Pulls are never refused.

| Line | Value | Effect |
|---|---|---|
| Report | 40 MB of answer bytes in one session's UTC day | The first crossing counts as `allowance/report` and shows an `/api/health` notice (warn-only). The private admin System view lists the accounts over 40 MB today |
| Session fuse | 120 MB in one session's UTC day: 20–30 full syncs, the whole daily alert line for one session | 429 `{error: "allowance", wait: 480}`; `allowance/fuse`; the `desktop-sync-allowance` alert |
| Global fuse | 500 MB of `full`, `full-cert` and `refill` bytes across all sessions in a UTC day | the same answer and alert; `allowance/global` |

- **The check before the work** is one statement:

  ```sql
  SELECT (SELECT bytes FROM public.desktop_sync_usage WHERE session_id = $1 AND day = $2) AS mine,
         (SELECT coalesce(sum(bytes), 0) FROM public.sync_counts
           WHERE day = $2 AND kind IN ('full','full-cert','refill')) AS everyone
  ```

- **After the answer,** `after()` upserts the session's row (bytes, `full_syncs`), resetting it on a new day.
- **Concurrent requests** of one session can overshoot by one page each.
- **Why these values.**
  - A working PC's budget is 3 full syncs a day (premise 8): 7.5–12 MB, or 13.5–18 MB with pictures at P = 2.
  - The report line is 2–5 times that budget, and the session fuse 7–16 times (20–30 full syncs).
  - A forced refill of every PC at five times the team (55 PCs × 4–6 MB) stays under the global fuse. So do certification days (30–48 MB).
  - So no line acts on a working PC, or on the limit row (premise 8). They stop loops, leaked tokens and resyncs that never converge (S6).
- **The owner's lever** is phase 8's "sign out everywhere" (8h).
- **The client's breaker** is a requirement on the client design: after 3 memory losses in 10 minutes, stop automatic restarts.

**N and the alerts (premise 8; S7).**
- The daily job computes N = floor((96 − P_pulls − P_1.0) ÷ (12 + 3 × P)):
  - `P_pulls` is the 30-day p90 of the daily database egress of the sync's pull query shapes (`db_egress_daily`, shapes tagged `sync:pull`);
  - `P_1.0` is the 30-day p90 of the daily total minus every `sync:` shape;
  - P is `MEMORY_START_PICTURES_MB` = 2 until phase 8's 8w measures it; a commit then sets the measured value.
- The result goes in the `app_settings` row `sync_owner_n`.
- **`/api/health`** gains:
  - `desktop-memory` in `failingJobs`, for 2 hours after `first_at`, when today's `memory-session/unknown` count exceeds N. After that, a notice for the rest of the UTC day;
  - `desktop-sync-allowance` in `failingJobs`, for 2 hours after a fuse first trips that day, then a notice;
  - a notice when today's memory sessions, any reason, exceed N.
- **No new schedule is added.** The existing hourly Data jobs run (`data-jobs.yml`, `17 * * * *`) fails on unhealthy, and that emails the owner within the hour, once or twice and not every hour.
- The Production check also reports the alert while it lasts. That is intended.

**The memory-only lever** (designed, not built).
- The lever is a smaller first snapshot, with the rest on demand. The games table is about 1.9 MB (SYNC.md:194).
- It is built before phase 18 if the predicted count of memory-only PCs reaches N − 1.
- Once built: when today's memory-start full-sync bytes reach N × (12 + 3P) MB, start answers for memory starts list the reduced tables for the rest of the UTC day. Nothing is refused.

### 3.14 Measurement (L53 B14, extended)

**The method.** It extends `scripts/sync-measure.ts` and is a D7 harness run (ADR 0019).
- **Build and data.**
  - `next build` and `next start`, with accounts required, against a local PostgreSQL 16.
  - Synthetic data at production scale (11 members, 14 accounts, about 5,200 games, 7,555 records and 4,898 timelines) and at five times that scale.
  - Sessions are signed in through phase 8's local sign-in (designed against 8b and 8w: `local-server.mjs`, `createSyntheticMember`).
- **CPU.**
  - The server is pinned to one CPU.
  - CPU comes from per-thread scheduler counters (`/proc/<pid>/task/*/schedstat`).
  - There are 5 warm-up runs, then at least 15 measured runs per scenario, reported as median and p90.
  - Calibration: `/api/freshness` in the same harness (7–8 ms on production). Raw and calibrated figures are both reported.
- **Egress** comes from `src/server/db/egress.ts`'s accounting, cross-checked with the byte-counting proxy of `tests/db/egress.test.ts`.
- **Answer bytes** are uncompressed body lengths.
- **The label.** Every local figure is labelled "local: no network, no cold start". A "cold" local figure is the first request after a server restart, which covers module load only, not Vercel's cold start.

**Scenarios:**
- the refusals: 401, 409, 413, 426, 429 `slowDown` and 429 `allowance`;
- a fast-path pull (memo hit and miss);
- a restricted viewer's pull;
- a full pull with nothing in scope;
- a busy pull;
- a ranks day (1,000 `last_known_ranks` writes replayed);
- start, each table's pages, and a whole first sync;
- a week away at five times the team;
- floor and foreign resyncs;
- the erasure pull;
- the largest action answers;
- the action route's cold start, with and without the tick;
- **premise 2, launch to first page:** the native refresh, then the copy opening, then the first pull, warm and cold, on the path where the pull leaves after the copy opens;
- **premise 8:** a memory start's apply in PGlite's memory file system, opened from the empty-schema image, against 8ac's target (≤ 10 s median and ≤ 15 s p95 on 10 Mbit/s, with the check and the full sync);
- **premise 9:** warm pulls at 180 s and at 480 s spacing, with the production pool settings, because an idle database connection may have to reconnect at the longer spacing; a cold pull; and the return after more than 10 minutes hidden, warm and cold, against PERFORMANCE.md's target. The share of pulls that land cold cannot be observed locally, because a local server never reclaims an instance. D8's measuring run measures it from the `pull` cold and warm counts;
- **write overhead and log growth:** a replayed day of writes, with and without capture.

**Limits.**
- The ×1 column blocks release.
- At ×5, a number over its limit needs a named lever, with its switch-on scale recorded in HOSTING_USAGE.md.

| # | Measure | Blocks at ×1 above | ×5 limit |
|---|---|---|---|
| B1 | Fast-path pull, warm CPU, including the proxy | 10 ms | 12 ms |
| B2 | Full pull with nothing in scope | 15 ms | 25 ms |
| B3 | Busy pull | 25 ms | 40 ms |
| B4 | Cold first request of a sync route; on every start's path (premise 2) | 0.6 s (the web's member cold start) | same |
| B5 | Whole first sync | 3 CPU-s and 6 MB | 15 CPU-s and 30 MB |
| B6 | Largest single answer | 2 MB | 3 MB (the guard is 3.5 MB) |
| B7 | Modelled day, sync CPU (outside the two rows below) | 48 CPU-s (10% of 480) | 120 CPU-s |
| B8 | Modelled day, sync database egress (outside the two rows below) | 12 MB (10% of 120) | 30 MB |
| B9 | Invocations a month (two per request) | 150k | 400k (of 1,000,000) |
| B10 | Write overhead | rank-watch database time +20%; erasure wall time ×2 | same |
| B11 | Steady-state log size at 30 days, after compaction | 15 MB | 50 MB |
| B12 | Action route cold start with the tick call | +0.1 s, otherwise drop the call | — |
| B13 | Sync route traced files | any jobs or Riot client code | — |
| Memory-only row | Memory-only PCs' full syncs (premise 8) | N × 3 × (2.5–4 + P) MB and about 9 CPU-s per PC a day; never refused at this row | — |
| Certification line | The certification account's full syncs (premise 13) | testers' PCs × starts a day × 2.5–4 MB; may cross the 96 MB line | — |

### 3.15 Server tests

They run in CI's PostgreSQL 16 job (`ci.yml:152`), each also on PGlite. On the Windows runner they run on PostgreSQL 17.12 and PGlite, labelled as such.

- **`tests/db/sync-capture.test.ts`:**
  - every trigger kind;
  - one statement trigger per cascade;
  - zero-row statements;
  - ON CONFLICT;
  - owner change (`d`, then `u`);
  - row-filter transitions;
  - quiet columns, buckets and flush;
  - TRUNCATE rotates the epoch;
  - Tier C logs updates and deletes only;
  - `last_known_ranks` logs inserts, updates and deletes, with the owner rule;
  - the app role writes with capture on.
- **`tests/db/sync-capture-drift.test.ts`:**
  - replays every migration;
  - checks the triggers per table;
  - checks the function bodies equal `captureStatements()`;
  - checks nothing outside the catalogue is captured;
  - checks a copy migrated with the flag on has no triggers.
- **`tests/db/sync-protocol.test.ts`** (route transport):
  - a prune committed during a pull gives a complete answer or a resync, never a gap;
  - an open transaction gives `pending` and loses nothing;
  - scope, horizon and rows come from one snapshot;
  - a database-only column is not sent;
  - retention in effect.
- **`tests/db/sync-prune.test.ts`:**
  - atomic prune;
  - the floor carries the epoch;
  - nothing is pruned without an epoch;
  - the size cap;
  - the compaction property test (for random histories and cursors, the end state with a compacted log equals the end state with the full log);
  - a superseding entry at or above the horizon is never used.
- **`tests/db/sync-identity.test.ts`:**
  - an OID change, and a dump and restore where `pg_dump` exists;
  - entries above xmax;
  - another user's cursor gets `foreign`;
  - a malformed cursor.
- **`tests/db/sync-scope.test.ts` (S1):**
  - a random permission matrix compared with the web's guards;
  - `computeScope` imports no database module;
  - a member pull issues one inputs statement;
  - **tests that fail first:**
    - a preset-only narrowing made while hidden, then a refresh and a quiet log: the first pull carries the narrowed scope;
    - a held `""` on a quiet log gets the scope;
    - a page's `scopeTag` sent back as `scopeDigest` never gives `unchanged`;
  - a restricted viewer's CA change arrives in the same answer as the games.
- **`tests/db/sync-endpoints.test.ts`:**
  - the order of checks (3.5);
  - 401 only from the session check;
  - the byte guard (jsonb rows of about 600 KB);
  - on a quiet log the fast path answers what the full path would;
  - a new deployment commit ships the session once;
  - the pace override and its 480 s cap;
  - an allowlist of answer fields (no version, no token, no raw PUUID);
  - `PROTOCOL_KEYS`;
  - **S4:** rotate the session secret with the same commit. The next pull is not `unchanged`, it carries `tables` with `riot_accounts` changed, and after the refill the copy holds no old-key stand-in.
- **`tests/db/sync-versions.test.ts` (S5):**
  - a synthetic N+1 builder with `SUPPORTED_PROTOCOLS = [N, N+1]`: a protocol-N desktop keeps syncing;
  - a protocol-1 body with a protocol-1 cursor gets 401, `accountEnded` or 409, never 400;
  - an ended account gets `accountEnded` during a 409 `ahead` period (premise 11).
- **`tests/db/sync-tier-c.test.ts`:** `gamesVisibleTo` equals the match-history permission for random viewers and games, and both callers use the shared function.
- **`tests/db/sync-erasure.test.ts`:**
  - 3.9's mutations;
  - the S2 interleaving (3.10);
  - a former subject's erasure while a rank row is cached;
  - no raw PUUID left in `sync_log`.
- **`tests/db/sync-counts.test.ts` (S6, S7):**
  - a reload loop counts one session;
  - page bytes add up by cause;
  - `sync_counts` has no id column;
  - an unknown cause or reason counts as `unknown`;
  - a session looping snapshots is refused after 120 MB, the count shows it, and its pulls are still served;
  - the global fuse;
  - the usage cleanup;
  - the N formula;
  - the health items and their 2-hour window.
- **`tests/db/sync-certification.test.ts`:** section 11.10.
- **Existing suites must still pass:** `privacy-erasure` (with `desktop_sync_usage` added to its list), `migration-grants`, `permissions-doc`, `data-api-grants` and `backup-script`.
- **A Riot fetch counter:** every sync suite asserts zero Riot requests.
- **The routes' trace test:** after `next build`, no jobs or Riot code appears in the sync routes' `.nft.json` (B13).
- **Desktop unit test:**
  - a copy prepared through `prepareLocalDatabase` has no `sync_capture_%` trigger;
  - `pruneRetention` adds no `sync_log` row.

---

## 4. Privacy, permission and integrity properties

"Windows" means the test runs on the Windows runner through the existing Desktop workflow's dispatch-only steps (section 6). PostgreSQL 16 in Linux CI is the reference. Nothing counts as "tested on Windows" until a dispatched run has passed.

| # | Property | How it is enforced | Test that shows it | Runs on Windows |
|---|---|---|---|---|
| P1 | Nothing outside the viewer's scope reaches a copy | Scope computed by the server on every request, from inputs read in the answer's snapshot (3.4); log filter; `owners` intersected; per-viewer reductions; only columns the build knows | `sync-scope` (matrix vs the web's guards); `sync-protocol`'s database-only column | Yes (PG 17.12, PGlite) |
| P2 | Lost access leaves at the next applied pull | The scope digest is compared every pull; `""` never matches; page tags are domain-separated; the client's enforceScope | S1's three tests; revoke rights, unset `team_member`, move an account, then scan the copy | Yes |
| P3 | No device keeps an erased person's data | Capture with cascades; Tier C updates; ranks capture with stand-in deletes; forget and re-read; scope; read positions (S2) | `sync-erasure` with its mutations; `privacy-erasure` unchanged; no raw PUUID in `sync_log` | Yes (PGlite copies in Node) |
| P4 | No change is lost | Triggers in the writing transaction; horizon cursor; one snapshot; atomic prune; the compaction rule; reset on restore | `sync-protocol`, `sync-prune` (property test), `sync-identity` | Yes |
| P5 | Nothing is shown as current when it is not | `pending`; `more`; `serverTime`; 409 `ahead`; resyncs empty before refilling; `unchanged` only under 3.4's conditions; `readAt` | Open-transaction tests; `sync-versions`; the S2 test | Yes (server side). The 10-minute rule is the client's and phase 12's |
| P6 | Capture never fails a write | Caller's rights; no foreign key on `sync_log`; identity primary key; constant checks | Writes as the app role; zero-row and ON CONFLICT cases | Yes |
| P7 | Copies never capture | The `uniiverse.copy` flag, checked by the migration | Desktop unit test after `pruneRetention` | Yes (the existing job's desktop unit tests) |
| P8 | Log keys hold no personal data, except `last_known_ranks`' raw PUUIDs, which stay server-side, leave only as stand-ins and are forgotten at erasure | Catalogue keys; stand-ins made in the process; `forgetInSyncLog` | The key-column allowlist test (amended: one raw-PUUID table); an answer scan for a seeded PUUID; the erasure test | Yes |
| P9 | Local retention never deletes server data | No sync route writes member data; the server prunes only `sync_log`; copies do not capture | Server row counts unchanged across a sync session with local pruning; a recorder lists the sync routes' writes (`sync_counts` and `desktop_sync_usage` only) | Yes |
| P10 | No rate, version, setup or allowance answer signs anyone out | 401 only from the session check | `sync-endpoints` | Yes |
| P11 | The desktop is never an authority | Every scope and permission is decided per request on the server; `owners` intersected, or mapped back for certification; causes and reasons only counted; client digests only choose what to send | Forged `owners`, digests, causes and cursors in `sync-endpoints` and `sync-counts` | Yes |
| P12 | Counts keep no account, session id or address | `sync_counts` has no id column. The usage row is today's allowance meter, deleted daily and with the session | `sync-counts` (schema and cleanup) | Yes |
| P13 | Egress is bounded per request, per session and per day | Byte guard; bucket (LRU-bounded); session fuse; global fuse; pulls never refused | `sync-endpoints`, `sync-counts` | Yes |
| P14 | No sync request reaches Riot; desktops never multiply Riot requests | Traced files (B13); global tick lease; ranks invalidation travels by the log, not by refetching | The Riot fetch counter in every sync suite; the trace test | The counter: yes. The trace: no (Linux CI, after `next build`; the trace is platform-independent) |
| P15 | A protocol raise strands no desktop | `SUPPORTED_PROTOCOLS`; envelope-only check before the session; the transition procedure (3.8) | `sync-versions` | Yes |
| P16 | Certification sees only its projection | Section 11 | Section 11.10 | Section 11.10 |

---

## 5. Costs

All figures are estimates until S10 (local) and S12 (production) measure them. "Local" figures are D7 harness figures, labelled "local: no network, no cold start". ADR 0009's limits (`0009-infrastructure-and-budget.md:16–19`, :38 "Measured, not assumed"; its :5 records ADR 0019's amendment) are:
- **Vercel Hobby:** about 480 CPU-s of Active CPU a day for everything, 1,000,000 invocations and 360 GB-hours a month.
- **Supabase Free:** 5 GB of egress a month. The project's own daily budget is 120 MB (`egress.ts`).

B7 and B8 give the sync 10% of each at ×1.

### 5.1 Per request

| Request | Active CPU | Database egress | Answer | Limit | How measured |
|---|---|---|---|---|---|
| Idle pull, fast path, memo hit | about 7–8 ms (the shape of the freshness poll; the inputs digest is database time, not Active CPU) | about 1.3 KB (session lookup about 1 KB; statement about 0.3 KB) | about 0.5 KB | B1 10 / 12 ms | Harness, warm; local: no network, no cold start; calibrated against `/api/freshness` |
| … memo miss (a new instance, or changed inputs) | +about 0.5 ms | +2–4 KB at ×1 (the inputs document) | same | B1 | same |
| … restricted viewer | +about 1 ms | +about 1.6 KB (the CA statement) | same | B1 | same |
| Full pull, nothing in scope | about 9–10 ms | about 2.5 KB | about 0.5 KB | B2 15 / 25 ms | same |
| Busy pull (about 20–25 keys) | about 12–15 ms | about 8–12 KB | about 5 KB | B3 25 / 40 ms | same |
| Ranks, per entry per device | — | about 100–160 B (log plus answer) | included | B8 | The ranks-day scenario |
| Cold first request | +about 0.6 s | — | — | B4 0.6 s | Locally: the first request after a restart (module load only). On production: the `pull` cold count in D8's run |
| Refusals before the database (429 `slowDown`, 413, 400) | under 1 ms | none | under 0.1 KB | — | Harness |

### 5.2 Per start

- **A launch with a disk copy.**
  - Phase 8's native refresh (phase 8's cost), then one pull. When the instance is cold, add about 0.6 s (B4), which is now on every start's path (premise 2).
  - About 33 launches a day at ×1 (11 members × 3) cost about 20 CPU-s a day if every one is cold. That is part of the cold share below.
  - **Launch to first page** is measured locally, warm and cold (local: no network, no cold start), then in D8's run.
- **A week away (×1):** pulls of up to 2,000 entries each, back to back behind the progress screen. Egress is comparable to one fresh snapshot. This is the trade retention makes (premise 6).
- **A full sync** (first, rebuild, resync, memory start, memory loss):
  - 1–3 CPU-s and 2.5–4 MB, the answers about the same uncompressed (B5: 3 CPU-s and 6 MB at ×1);
  - a memory start adds the members' pictures, P (2 MB until 8w measures it). They are served by phase 8's image route.

### 5.3 Per day

| Day | Active CPU | Database egress | Within |
|---|---|---|---|
| ×1, warm only (about 880 pulls; a heavy day about 2,000) | about 8–12 CPU-s (heavy: 18–27) | about 6–7 MB: pulls about 5 MB, ranks 1–1.8 MB, restricted viewers up to 0.4 MB | B7 48, B8 12 |
| … at L53's 3–5% cold (the launches plus quiet-hour pulls) | about 14–38 CPU-s | same | B7 |
| Sensitivity (premise 9): 5% / 10% / 25% cold | +26 / +53 / +132 CPU-s, giving about 34–38 / 61–65 / 140–144 | same | 5%: within B7. 10%: over B7's ×1 limit (48). 25%: over even ×5's 120 |
| ×5 (about 4,400 pulls, mostly warm) | about 75–90 CPU-s | about 50–56 MB without the bucket (ranks about 5.5 MB); about 25 MB with the 1-hour bucket | CPU within B7 ×5. Egress over B8 ×5 (30 MB) without the bucket |
| Memory-only row | about 9 CPU-s per PC | N × 3 × (2.5–4 + P) MB; at P = 2, 13.5–18 MB per PC | its own row, outside B7 and B8 |
| Certification line (in a window) | 12–36 CPU-s for 12 full syncs | testers' PCs × starts × 2.5–4 MB; for example 3 × 4: 30–48 MB a day, 0.21–0.34 GB per 7-day window | its own line, outside N; may cross 96 MB |

**Other monthly and size figures:**
- **Invocations:** about 55k–120k a month at ×1 (B9: 150k), and about 270k–330k at ×5 (B9: 400k).
- **Provisioned Memory:** about 0.02–0.05 GB-hours a day, against about 12 a day (360 a month).
- **Log size:**
  - about 1.7 MB a day raw at ×1 without the bucket, plus ranks of up to 1,000 entries a day;
  - after compaction, about 10–12 MB at 30 days at ×1 (B11: 15 MB), and 20–30 MB at ×5 (B11: 50 MB);
  - ranks alone are at most about 8.4 MB at 30 days (catalogue §5).
- **Counts and allowances:**
  - one or two small statements per full sync or page, in `after()`;
  - one flush per instance every 5 minutes for pulls;
  - one indexed read per start or snapshot.

**What the cold rows mean.**
- At ×1, B7 holds only if fewer than about 7% of pulls land cold (48 − 10 warm CPU-s = 38 CPU-s, about 63 cold pulls of 880).
- A slower pace saves CPU only while pulls stay warm. At 480 s, if every pull landed cold, 330 pulls a day would cost about 200 CPU-s, more than 880 warm pulls at 180 s.
- So the pace stays at 180 s by default, and the D8 run measures the cold share at both spacings before any slowdown.
- **Levers, in order**, if the measured cold share breaks B7:
  1. reduce the routes' cold start (traced files, lazy imports);
  2. serve the three kinds from one route, so that the routes keep each other warm; whether Vercel places the three routes in one function is measured, not assumed;
  3. the pace, only where pulls stay warm.

**Levers at ×5 for egress, in order:**
1. the pace;
2. the 1-hour confirmation bucket (the catalogue's decision);
3. ranks sent only to devices whose on-demand cache is not empty;
4. the scope pass (a scope-filtered quiet check), documented but not built.

The scale at which each is switched on goes in HOSTING_USAGE.md.

**Write overhead (B10)** is measured by the replayed day.

---

## 6. Steps, in order

**Rules for every step.**
- Review depth follows ADR 0020. Sync, migrations, privacy and permissions are high risk, so the permissions and data-integrity reviewers read S2–S9 and the whole diff.
- **Windows runs** are dispatch-only steps added to the existing `windows` job of `.github/workflows/desktop.yml`, reusing phase 8's PostgreSQL steps (8b).
  - The existing job's desktop unit tests run as they do today.
  - The added steps run `tests/db/sync-*.test.ts` against PostgreSQL 17.12 (`TEST_DATABASE_URL`) and against PGlite.
  - No job, trigger, schedule or input is added (`desktop-workflow.test.ts:97–102`).
  - To run them: push `2.0/windows-check/<name>`, then `gh workflow run desktop.yml --ref 2.0/windows-check/<name>`.
- **No step connects to production.** The migration reaches production only in S12, with D8.

| Step | Work and files | Tests | Level reached (PLAN §1) | On the Windows runner |
|---|---|---|---|---|
| S0 | Phase 8 merged into `uniiverse-2.0` (section 7) | — | — | — |
| S1 | The contract: `src/sync/protocol.ts` (3.1), the cursor codec, `PROTOCOL_KEYS`, `HIDDEN_COPY_MAX_DAYS` | `src/sync/protocol.test.ts` | Tested locally; Tested in CI | Desktop unit tests |
| S2 | The migration: `src/server/db/schema/sync.ts` (three tables), the capture generator and rules, grants, `SET uniiverse.copy` in `db-prepare.ts:64` and the empty-schema image, `CHURN`, DATABASE_PERMISSIONS.md, the catalogue's not-replicated list, the new decision record (3.2) | `sync-capture`, `sync-capture-drift`, `privacy-erasure` (list amended), `backup-script`, `migration-grants`, `permissions-doc`, `data-api-grants`; the desktop copy test | Tested locally (PG 16, PGlite); Tested in CI | Migration replay on PG 17.12; the desktop copy test |
| S3 | Maintenance, forget and reconcile: `src/server/sync/maintenance.ts`, `erasure.ts` (forget last), `reconcile.ts`, `integrity.ts` (3.3, 3.9, 3.12) | `sync-prune`, `sync-identity`, the server half of `sync-erasure` | local; CI | The same suites on PG 17.12 and PGlite |
| S4 | Scope on every request: `scope-inputs.ts`, `computeScope`, the memo, `gamesVisibleTo`, ranks visibility (3.4) | `sync-scope`, `sync-tier-c` | local; CI | PG 17.12, PGlite |
| S5 | Routes and the call: the three route files, `sync-call.ts`, `read.ts`, `bucket.ts`, the byte guard; three `PAGE_REQUESTS` entries (Rust test); `desktop-routes.test.ts` allowlist entries (3.5–3.7, 3.11) | `sync-endpoints`, `sync-protocol`; the trace test after `next build`; `cargo test` | local; CI | `cargo test` in the existing job; the db suites |
| S6 | Versions: protocol routing, envelope check, the transition procedure written into SYNC.md §14 (3.8) | `sync-versions` | local; CI | The db suites |
| S7 | The action call: `readAt`, version 2 write cursors, the tick and the guard (3.10) | The S2 test in `sync-erasure`; action-call tests (`readAt` on read kinds, cursor form) | local; CI | The db suites |
| S8 | Counts, allowances, N, `/api/health` items, the admin System view's row (3.13) | `sync-counts`; health tests; the admin page's guard test | local; CI | The db suites |
| S9 | Certification: `src/server/sync/certification.ts` and the sync-call branch (section 11); then step 4a's attack, and one revision with each finding proven by a test that fails first | `sync-certification` (11.10) on PG 16 and PGlite | local; CI | `sync-certification` on PG 17.12 and PGlite; the marker check through 8w's harness (11.10) |
| S10 | Measurement (3.14), recorded in SYNC.md §12 and HOSTING_USAGE.md and judged against B1–B13 and the two rows | — | Tested in an isolated environment (D7) | A smoke run only, labelled as such (Windows has no `/proc`) |
| S11 | The native check, end to end. A WebView2 build against `next start` on the runner, through 8w's harness:<br>• sign in, then a first sync;<br>• `taskkill /F` mid-snapshot: the copy is not shown as current until the sync completes;<br>• a server change, then a pull;<br>• an erasure, then a pull;<br>• away longer than the retention: deleted before it is shown;<br>• 429 honoured; 426 stops the cadence;<br>• premise 8's row: after `changed`, an on-demand answer is shown and its marker is in no file | native check | Tested on Windows, only once it has run there | All of it |
| S12 | Docs (SYNC.md §5, 6, 9, 10, 12 and 14, and :10's exception C1; the BACKUPS.md runbook; HOSTING_USAGE.md levers and scales); then D8: a backup run that passes and the owner's approval; then D8's measuring run (the cold share, launch to first page, the day model) on the owner's device against production; then members | production readings | Verified against production | — |

---

## 7. What phases 7 and 8 must deliver first, and the changes phase 9 needs

### 7.1 Phase 8 (designed against; not redesigned here)

| Interface | Sub-step (PLAN-phase8.md) | Used in |
|---|---|---|
| Migration 0077 (sessions, `users.certification`, the certification window's record) | 8d (:641) | 3.2, 11 |
| `runDesktopSessionCall` with `accountEnded`, the browser 403, 503, `logDesktopStop`, `answer()` and `readBody()` moved into `session-call.ts`, and the prelude option `{certification: "allow"}` | 8e (:676), 8z (:829) | 3.5 |
| The session snapshot builder, exported; `facts.changeLogRetentionDays` (K4, :265); time fields in ms (K5, :283) | 8g (:767) | 3.4, 3.7, 3.12 |
| The revocation suite, including "sign out everywhere" | 8h (:802) | 3.13 |
| `syncScope` null for a certification session; `Session.certification` and its open window; CERTIFICATION.md | 8z (:829) | 11 |
| `PAGE_REQUESTS`, an exact allowlist, with copy-only kinds, the `disk` mark, and `protectionChanged` / `protectionUnread` | K6 (:291), 8k (:895), 8ab (:1255) | 3.5 |
| `desktop-routes.test.ts` and its allowlist | 8e, 8z | 3.5, 11 |
| The harness (`local-server.mjs`, `createSyntheticMember` with `administrator` and `certification` kinds) and P measured | 8b (:572), 8w (:1314) | 3.14, 6, 11.10 |
| The memory-only prototype and its start target | 8ac (:1298) | 3.14 |
| The hidden copy's age limit | 8q (:1036) | 3.12 |

**Changes phase 9 needs from phase 8:**
1. Export the session snapshot builder, and give a bearer-session fixture to `tests/db`.
2. `Session` must expose the fields `computeScope` reads: effective permissions including preset-derived capabilities, `playerId`, `isAdmin`, `certification`, and the open certification window's id.
3. The prelude's certification option must apply to the three sync routes.
4. Keep the 401 body free of copy instructions.
5. 8q reads `HIDDEN_COPY_MAX_DAYS` from `src/sync/protocol.ts`. If 8q lands first, it defines the constant there with the same value.

### 7.2 Phase 7

- `desktop.yml`'s `windows` job (D5): phase 9 adds dispatch-only steps there.
- `db-prepare.ts:64`: phase 9 adds the copy flag in S2.
- The empty-schema image the copy opens must be built with the flag as well.
- The copy worker's W1–W4 are the client design's work.

---

## 8. Questions that need the owner

**None.**

Phase 8's open owner questions are named here only as dependencies:
- **P8-M.** While it is open, the server answers a memory-only PC like any PC. If the owner withholds fields, that becomes a catalogue rule, not a change to the server.
- **P8-C.** The certification scope in section 11 is the design's default. A narrower answer narrows the map.
- **P8-R.** No server change depends on it.

Other items that are not questions now:
- The migration's production run is D8's standing approval.
- Raising `HIDDEN_COPY_MAX_DAYS` and changing `CHANGE_LOG_RETENTION_DAYS` are the owner's choices whenever wanted.
- AW5's no-further-grace rule is why the alerts exist.
- An optional Hobby WAF rate-limit rule is raised only if S12 sees floods.

---

## 9. Alternatives rejected

| Alternative | Why not |
|---|---|
| A native pull at launch | Premise 2. The cursor and the held scope live inside the copy and regress with it. |
| Fast path without a scope check (L53 B6) | S1. Rights changed through presets log nothing, so `unchanged` would keep a wider scope. |
| `SCOPE_INPUT_COLUMNS` and a recorder (L53) | It cannot cover inputs that are not logged. A digest of the inputs, read every request, can. |
| A per-device server-side cursor or scope table | State and writes per device on the server, extra egress, and a second source of truth. |
| Row-level triggers | One log insert per row. Statement triggers with transition tables batch the cascade. |
| `to_jsonb(row)` comparisons | They log uncatalogued columns, and log on any column change. |
| Logical replication, Supabase Realtime or a long-lived connection | A host that cannot hold connections (Vercel functions), and unbounded egress. A paid tier would be needed to make them reliable. |
| Streaming answers | A failure after the 200 truncates the body. |
| Leaving `last_known_ranks` uncaptured (L53) | S3. Cached ranks would stay as current, and an erased former subject's rank would stay on devices. |
| Stand-ins computed in SQL | The key would have to enter the database. |
| `resync: "catalogue"` for every catalogue change (L53) | It empties every table for any change. Per-table digests refill only what changed (S4). |
| Exactly one protocol (L53) | S5. Under Store certification it strands old or new desktops for days. |
| A shape check before the session | An old desktop would see fault screens, not account-ended or the update screen (S5). |
| An owner-set allowance near 3–10 full syncs | Premise 8 forbids refusing at the limit row. A line at 7–16 times a PC's daily budget refuses only loops. |
| Counting memory sessions by session id in `sync_counts`, or by a hashed session id in a separate table | The first breaks premise 8. The second is linkable within the day like the usage row, and adds a table. |
| A column on `sessions` for the counts (S7's suggestion) | Phase 8 owns the table, and `ALTER` takes an exclusive lock. A separate table with a cascade takes a weaker one. |
| A new schedule for the "at once" alert | The existing hourly Data jobs run already emails the owner through `/api/health`. |
| The 1-hour confirmation bucket as design | The catalogue's decision. It is a lever here. |
| Serving certification through the member path with filters | 8z: the member path refuses it. A filter is one missed rule from a leak. |
| Day cuts or pseudonyms in SQL for certification | The window key would enter the database. |

---

## 10. The skeptic's findings and their resolution

| Finding | Verdict | Resolution |
|---|---|---|
| **S1. The fast path skips scope.** L53 B6 answers `unchanged` without computing scope; preset-only narrowing logs nothing. | Holds; checked against `catalogue-privacy.md:243–282`, `client.ts:119–128` and `apply.ts:165–183` | 3.4: scope computed from inputs read in the answer's snapshot on every request, with a memo whose hit is verified by an inputs digest computed in SQL. Restricted viewers get one REPEATABLE READ transaction. `unchanged` needs equal scope, table, key and window digests, and `""` never matches. The session digest only decides shipping. Page tags are domain-separated. `SCOPE_INPUT_COLUMNS` is dropped. B1 and the costs are re-estimated (+0.5 ms on a memo miss; +1 ms and +1.6 KB for restricted viewers). Tests: the three named in 3.15. |
| **S2. An on-demand answer outlives its invalidation.** | Holds. ADR 0011:12–18 orders nothing between reads and pulls | 3.10: every read action answers with `readAt`, the xmin before it ran, in cursor form. W4 stores only if the applied cursor is not past it. Test: read, erasure, pull, store; removing the check fails it. |
| **S3. `last_known_ranks` capture conflicts with the catalogue.** | Holds. ADR 0011:8 and :22 include last known ranks; `tokensFor` already tags PUUIDs (`erasure.ts:554`) | 3.2, 3.9: capture inserts, updates and deletes with raw keys server-side; the owner rule; stand-ins made in the process; `ranks` in answers; forget deletes the raw entries and logs stand-in deletes; reconcile covers PUUID tokens. P8 is amended, B11 grows by up to 1,000 entries a day, and a new decision record is written. Tests: the catalogue's P8 cases; a former subject's cached rank; no raw PUUID in `sync_log`. |
| **S4. No keyId, heldFrom or per-table digests.** | Holds. A secret rotation keeps sessions and the commit (`TRANSFER.md:30–45`) | 3.4, 3.7: `keyId`, `heldFrom` and `tablesDigest` in every start and pull answer and every pull request; `tables` when the digest differs; a mismatch on the fast path gives a refill. `known.catalogue` and `resync: "catalogue"` are dropped. Test: rotate the secret with the same commit. |
| **S5. One protocol against Store certification.** | Holds | 3.5, 3.8: `SUPPORTED_PROTOCOLS`, one builder per protocol, an envelope-only check before the session, the four-step transition, and keys that never change in place. Tests: a synthetic N+1; an old body gets 401 or 409, never 400. |
| **S6. No byte bound per session.** | Holds in part | Folded in (3.13): a database-backed per-session meter (report at 40 MB, fuse at 120 MB), a global fuse at 500 MB, both for start and snapshot only; an LRU-bounded bucket; the `allowance` 429 with its own failure kind; alerts through `/api/health`; the client breaker as a requirement. **Not taken:** sending the threshold to the owner. Premise 8 forbids refusals at the limit row, which a fuse at 7–16 times a PC's daily budget never reaches. A working PC cannot reach 120 MB in a day. AW5 makes an engineering fuse necessary, not a matter for the owner. The owner keeps "sign out everywhere". |
| **S7. Premise 8's counts cannot be built as stated.** | Holds | 3.13: `sync_counts` (no ids, RLS, grants, not captured, `CHURN`); distinct sessions through the usage row's bits (today only, deleted daily and with the session) rather than a column on phase 8's `sessions`; `full` with every start and snapshot request, so page bytes land under their cause, with `resync` added as a cause; "at once" through `/api/health` and the existing hourly run, with no new schedule. Tests: a reload loop counts one session; bytes add up by cause; no id column. |
| **C4A-1. Arrival dates members' times of day** (step 4a, blocker). Rows, re-sent rows and `del` keys reached this account within a pull of being stored, and snapshots and replayed cursors read the rows as they stood at the request. | Holds; checked against the code at f1c91e2 and `server.before-4a.md`. The rank watch rewrites an account row when a reading changes (`src/server/jobs/rank-watch.ts:18–20`, :99–105; pg_cron every five minutes: `src/server/jobs/rank-schedule.ts:9`), and a change to a sent column logs `u` (3.2: :337, :345–346), so the account row was re-sent minutes after a game ended. Games are stored one transaction each (`src/server/accounts/sync.ts:801–823`), `last_sync_at` stays logged (:378), a profile visit can start a refresh (`src/server/ops/freshness.ts:92`), snapshots and pulls read current rows (`src/server/sync/pull.ts:104`, :196–202), and a sealed cursor could be replayed (`server.before-4a.md:1409–1412`). The old 11.9 was wrong: day stamps give the date, not the time | 11.3: **the frozen data.** The Owner's switch-on freezes this account's mapped answers once, into the server-only table `certification_frozen`, in one REPEATABLE READ transaction behind two locks, leaving out the games of the freeze's day. Every answer is served from it. Pulls read no log and carry only removals, recorded once (`gone`), so the served sets only shrink. An erasure deletes the frozen data under the lock. 11.2, 11.4–11.8 and 11.11 follow; 11.9 states the residuals (removal times, the freeze's moment, latency, the global allowance); 11.12 lists the changes elsewhere, the catalogue's Arrival limit and P8-C's wording among them. **Test that fails first:** "The freeze" in `tests/db/sync-certification.test.ts` (11.10). After the freeze, an LP change, a late game, a `last_sync_at` update, a rank reading and a bookmark leave a second snapshot equal to the first and a pull with the kept cursor empty. Before, the pull re-sends the account row and carries the game. Also "The freeze's day", and the guards (11.10) |
| **C4A-2. Answers kept the real order of a day's games** (step 4a, minor). | Holds: snapshot pages ran in raw key order and ended at a raw key (`pull.ts:104`, :108); pull rows and `del` keys followed log order (:179–185, :196–202, :210). The account sync stores Riot's newest-first list (`src/server/riot/api/client.ts:205`) one game per transaction (`sync.ts:801–823`). Nothing in section 11 sorted the mapped output | 11.3, 11.5: frozen rows are numbered in mapped-key order (`ord`), and pages, `del` keys, the ScopeView's lists and `own` follow that order. **Not taken:** ending pages only between accounts. In mapped order a page boundary splits an account's games by pseudonym, which says nothing of their play order. **Test that fails first:** "The order" (11.10): five games of one day, stored newest first; a snapshot with `limit` 2, and the pull after their deletion, list them in ascending mapped order. Before: raw order, then log order |
| **C4A-3. Pages would show figures computed from cut values** (step 4a, major). | Holds, in the pages: ages from day-cut times (`src/lib/format.ts:165`; `src/components/ui/data-status.tsx:71–75`, :132; `src/components/ui/relative-time.tsx:52–54`), sittings from day-cut `game_creation` (`src/domain/history-refine.ts:174`, :179–189, :209–235; `src/components/match-history/match-history-view.tsx:944–948`, :1132–1149), and mastery states from points of 0 (`src/domain/season-stats.ts:362–365`; `src/domain/leaderboard-records.ts:197–199`) | **The map's and the pages' part only:** catalogue §3.14's "What phase 10 must handle" and certification-account.md §8.1's e2e. The server sends the map's cut values, so there is no server change. The map's reviser takes it next. Under 11.3 the ages grow to days, so the handoff also needs the "as of" date (`asOf`, 11.8) |
| **C4A-4. `shell` carried the data jobs' warnings** (step 4a, minor). | Holds: `loadShellFacts` puts failed and degraded jobs, with their stored error text, and a staleness age into `warnings`, and adds `staticUpdatedAt` (`src/server/ops/shell.ts:27–50`: :38–39, :41–42, :47; `src/server/ops/refresh-status.ts:101`, :114; `src/server/jobs/registry.ts:94`). Job states are admin data, Hidden for this account (certification-account.md:294). The old 11.5 called `known.shell` free of member data | 11.8: for this account `shell` = `{patch, staticUpdatedAt: null, warnings: []}`, with the head's patch, and its digest is computed over that; `facts` carries its five fields only; 11.5's `known` row is corrected. **Test that fails first:** "The shell" (11.10): a degraded `rank-watch` with a marker, a job failed three times and a stale `version-check` give empty warnings and no marker. For 3.7, outside premise 13: the member path sends the warnings to every member, though the website shows them only in Admin Mode (`src/components/app-shell.tsx:30`). That is a question for this design (11.12) |
| **C4A-5. `readAt` would carry the transaction counter** (step 4a, minor). | Holds once phase 10 opens reads: 3.10 gives every read action `readAt` (the raw xmin), certification-account.md:520 allows this account some reads, and its sealed cursors make `readAt` useless to it. Today 8z's `prepare` refuses every action of this account (`PLAN-phase8.md:847`) | 11.2 (item 8), 11.8: the action call never adds `readAt` or a write cursor for a certification session, and the answer is shown, never stored. **Test that fails first:** "No read position" in `tests/db/desktop-actions.test.ts` (11.10). 3.10 gets the matching line (11.12) |
| **C4A-6. CI misses a wrong `send` classification** (step 4a, minor). | Holds, as a gap in the map's CI checks 3, 4 and 7 (catalogue-privacy.md:830, :831, :836). An integer epoch, free text under another name, or free text in a plain-text code column (`src/server/db/schema/accounts.ts:24`, :26, :34, :39–40, :46, :50) would pass | **The map's part only.** The map's reviser takes it next, with check 7's extension as its test. The server's side needs no protocol change: 11.4 applies every form the map gives when freezing, and freezes a value that fails as the column's fallback, never as itself (counted as `refused`) |

---

## 11. The certification account: the server part (premise 13)

It is read with the catalogue's §3.14. Its sources are:
- `/home/user/p8-designs/certification-account.md` §3–§5 (filed as `docs/2.0/CERTIFICATION.md`);
- phase 8's 8z (`PLAN-phase8.md:829`);
- premise 13 of the brief.

**This is the revision after step 4a** (11 Dec 2026). Section 10's rows C4A-1 to C4A-6 give each finding, how it was checked and how it is resolved. The text as it stood before this revision is kept in `/home/user/p9-designs/server.before-4a.md`.

**Who owns what** (reconciled with the catalogue before step 4a, 11 Dec 2026). The catalogue's §3.14 is the authority for the column map, the sets, the allowed paths of every sent JSON value, and the forms of mapped values (uuid pseudonyms, labels, match ids, PUUID stand-ins, day starts) with the window key W they are made under. This section is the authority for the protocol: the frozen data and its removals, keys and `del` keys, which tables send nothing, the order of what is sent, the digests and keyId with their window tag, the sealed `next` and pull cursor, the floor, the 400s, and the day model's certification line. Each refers to the other and restates nothing.

### 11.1 What the account is

- **The account:** a Microsoft Store certification account (ADR 0021's D2) that signs in only while a certification window is open (8z).
- **What it may read:**
  - members' games and ranks, labelled and cut, as they stood at its window's freeze, normally when the window was switched on (11.3);
  - the team's static data;
  - nothing it could use to identify a member, and nothing written by an administrator except the team's names, which the website's public pages show to anyone (branding's `productName`, `teamName` and `shortName`: the catalogue's §3.14).
- **What it may write:** nothing. The action call refuses its writes and its on-demand reads (8z).
- **Who decides:** the server decides its scope and projection on every request. The device's copy holds only what the server sent. The client re-applies the map, blanking every hidden column, as a second layer only. Nothing in the client decides either.

### 11.2 How a request reaches the certification branch

1. The three sync routes pass the prelude option `{certification: "allow"}` and are listed in `desktop-routes.test.ts`'s allowlist. Every other desktop route refuses the account.
2. **No open window** means the prelude answers 401 `accountEnded`, the ended account's answer. `certificationScope` checks the window again and throws if there is none.
3. **The branch.** `runDesktopSyncCall` sends a session with `certification` true to the certification branch (`src/server/sync/certification.ts`). Every other session goes to the member path.
4. **The member path refuses it, in two places:**
   - `syncScope` is null for a certification session (8z);
   - `computeScope` throws `CertificationOnMemberPath`.

   With the branch removed (a test mutation), the request gets 403 `{error: "certification"}`, never member rows.
5. `needsSetup` is false for this account (`session-record.ts:18–20`), so 403 `setup` never applies.
6. **No valid frozen data** (11.3): there is no head for the open window, or the head's key check is not the current one (11.4). A start then freezes (the fallback). A snapshot or pull gets `resync: "floor"`, so the device starts again.
7. **No `unchanged`.** Every certification pull is answered from the frozen data, with the same answer shape. An `unchanged` answer would reveal that nothing in the whole database changed (3.4's quiet check is global).
8. **The action call.** 8z's `prepare` refuses every action of this account (`PLAN-phase8.md:847`); phase 10's per-action marks will open some reads (certification-account.md:520). For this account the action call never adds `readAt` (3.10) or a write cursor, so an allowed read's answer is shown and never stored (C4A-5).

### 11.3 The scope and the frozen data

**The rule (C4A-1).** What this account can observe is a function of the database at one moment, the window's freeze, and of the removals made since. Nothing stored, changed or re-sent after the freeze reaches it: no row, key, `del`, ScopeView change, `more` or `pending`. Removals apply at once, and their times are a stated residual (11.9). So no answer tells when a member's game ended, an account synced, a rank was read or a row was edited.

**The scope: `certificationScope(tx, session)`** in `src/server/sync/certification.ts`. It computes the catalogue's certification sets (§3.14, "The sets"), and nothing else.
- **The query.** One statement reads R, L and the lineup. It runs inside the freeze's transaction. Every start's and pull's removal check (below) reads R and L again with it.
- **Never in any answer:**
  - an archived member;
  - a personal-use profile;
  - a lineup player outside R;
  - the verification account (no player);
  - the certification account itself (no player).

**The table.** `certification_frozen` is a fourth table in phase 9's migration (3.2). It has Row Level Security and the grants block (nothing for Supabase's Data API roles, `SELECT` for the backup role). It is not captured, never replicated (`NOT_REPLICATED`: `"server"`), and in `CHURN`, since a freeze and a close can change its count both ways while a dump runs.

```sql
CREATE TABLE "certification_frozen" (                       -- server only: one window's frozen answers
  "user_id" uuid NOT NULL REFERENCES "certification_windows"("user_id") ON DELETE CASCADE,
  "window_id" uuid NOT NULL, "freeze_id" uuid NOT NULL,
  "tbl" text NOT NULL,                                      -- a table of the map, or '~head'
  "ord" integer NOT NULL,                                   -- the row's place in mapped-key order; 0 for the head
  "owner" uuid,                                             -- raw player or account id; NULL for team and static rows
  "k" jsonb,                                                -- the raw key: users and account_matches only
  "mk" jsonb,                                               -- the mapped key, as sent
  "r" jsonb NOT NULL,                                       -- the mapped row, as sent; the head's values for '~head'
  "gone" boolean DEFAULT false NOT NULL,                    -- set by a removal, never cleared
  CONSTRAINT "certification_frozen_pkey" PRIMARY KEY ("freeze_id","tbl","ord"));
CREATE UNIQUE INDEX "certification_frozen_head_idx" ON "certification_frozen" ("window_id") WHERE "tbl" = '~head';
```

- **It never outlives its window.** 8z deletes the window's row when the window closes: `closeCertificationWindow`, the housekeeping, and `openCertificationWindow` over an ended window (`PLAN-phase8.md:834`, :836). The cascade then deletes the frozen data. Extending keeps the row (:835), and the frozen data with it.
- **Its foreign key** takes SHARE ROW EXCLUSIVE on `certification_windows` while the migration runs. Only 8z's open, extend and close write that small table.
- **The head** (`tbl = '~head'`, `ord` 0) holds:
  - `asOf`: the start of the freeze's local day, in ms;
  - the key check (11.4);
  - `heldFrom` and the games bound;
  - each table's rules as frozen;
  - the current patch, for `shell` (11.8);
  - the users pseudonym of the account's own id.

**Freezing: `freezeCertificationData(db, window)`** in `src/server/sync/certification.ts`.
- **When.** In 8z's "Switch on for certification" action (`src/server/actions/certification.ts`, `PLAN-phase8.md:838`), just after `openCertificationWindow` commits. This is designed against 8z: phase 9 adds this one call after 8z's transaction and changes nothing inside it. A failed freeze does not fail the switch-on.
- **The fallback.** A certification start freezes when the window has no valid frozen data (11.2, item 6): the switch-on's freeze failed, the window was opened without the switch-on (8w's harness opens it by SQL), an erasure deleted the data (below), or the secret was rotated.
- **One transaction,** REPEATABLE READ, with `lock_timeout` 5 s and `statement_timeout` 20 s set locally. Before any SELECT, it runs:

  ```sql
  LOCK TABLE public.certification_windows IN EXCLUSIVE MODE;
  LOCK TABLE public.certification_frozen IN SHARE ROW EXCLUSIVE MODE;
  ```

  - **Its view begins after both locks.** "A REPEATABLE READ or SERIALIZABLE transaction's view of data will be frozen when its first SELECT or data modification statement begins", and the LOCK must come before that statement (PostgreSQL 16, "LOCK", read 11 Dec 2026).
  - **One freeze at a time.** SHARE ROW EXCLUSIVE "is self-exclusive so that only one session can hold it at a time" (PostgreSQL 16, "Explicit Locking", read 11 Dec 2026). A second freeze, once granted, finds the first's head and stops.
  - **Erasures wait for a freeze, and a freeze waits for them.** SHARE ROW EXCLUSIVE conflicts with ROW EXCLUSIVE, which INSERT, UPDATE and DELETE take (same page). Plain reads never wait: "Only an ACCESS EXCLUSIVE lock blocks a SELECT".
  - **No deadlock with a close.** EXCLUSIVE on `certification_windows` conflicts with ROW SHARE and ROW EXCLUSIVE, which every row lock (`FOR UPDATE`, `FOR SHARE`, `FOR KEY SHARE`) and every write on that table take (same page).
    - So 8z's open, extend and close, and sign-in's `FOR SHARE` read of the window row, wait for a running freeze, or the freeze waits for them, before either touches the window row. A freeze that waited for a close finds no window and stops.
    - The freeze's own foreign-key checks lock that row too, and "a transaction never conflicts with itself" (same page).
    - Both the freeze and a close take `certification_windows` before `certification_frozen` (the close through its cascade), so neither holds what the other waits for.
    - Plain reads of the table go on. Only the certification account's sign-in waits, for the freeze's few seconds.
  - **The app's role may take both locks.** It deletes from both tables, and "If the user has UPDATE, DELETE, or TRUNCATE privileges on the table, any lockmode is permitted" ("LOCK").
- **What it does, in order:**
  1. check that the window is open, that it is the one asked for, and that it has no valid frozen data; otherwise stop;
  2. delete the account's earlier frozen data (a refreeze);
  3. compute the sets with `certificationScope`;
  4. read every table of the map (§3.14) with its row rule, except the tables whose rows are none for this account (11.5). Leave out every account_matches row whose `game_creation` is at or after `asOf`, that is, every game of the freeze's day;
  5. map every row and its key in the process, with the catalogue's forms under W (never in SQL: section 9);
  6. sort each table's rows by their mapped key and number them from 1 in that order (`ord`). Keep the raw owner, and the raw key for users and account_matches;
  7. insert the rows in batches, then the head.
- **Costs** (estimates until S10): one full read of the scope, 1–3 CPU-s and 2.5–4 MB of database egress, and 3–5 MB stored for the window's life. It counts in `sync_counts` as `full-cert` with the class `freeze`, with the frozen data's bytes. No allowance refuses it.

**Serving.** Every answer is built from the frozen data. A frozen row is served only if all of these hold:
- it is not `gone`;
- its owner is NULL or still served (below);
- for users and account_matches, its source row still exists (by its raw key).

The requests:
- **Start** reads the head and the frozen players and riot_accounts rows' keys and owners, for the ScopeView, after the removal check. It reads no other row.
- **Snapshot pages** read one table's rows in `ord` order, after the sealed `next`.
- **Pulls read no `sync_log`.** They run the removal check and send only what it finds.
- **One READ COMMITTED transaction** serves each request. The frozen rows change only by `gone`. A removal check's UPDATE waits for a concurrent one, then skips the rows it already marked: "The search condition of the command (the `WHERE` clause) is re-evaluated to see if the updated version of the row still matches" (PostgreSQL 16, "Transaction Isolation", read 11 Dec 2026).
- **The deployed map applies as a filter** (§3.14). A table or column it hides, or whose rule differs from the one the head records for it, is served hidden (its fallback). A JSON value keeps only the deployed skeleton's paths. So a deploy during a window can only take away. The per-table digests are computed from the deployed map, with the head's key check and games bound.

**Removals: the only changes that reach the device.** The removal check is one statement in every start and pull. It reads the current R and L with `certificationScope`'s query and sets `gone` on:
- a frozen players row whose player is no longer in R, and a frozen riot_accounts row whose account is no longer in L;
- a frozen users or account_matches row whose source row is gone.

A player or account is **served** while its frozen row is not `gone`. `gone` is never cleared, so the served sets only shrink. A member archived and restored, an account unlinked and linked again, or a row deleted and stored again, stays removed for the rest of the window. Pools and lineups are not checked by key: ordinary edits delete and re-insert them (`src/server/repositories/team.ts:225–232`, :439–445), so checking them would date the edits. They leave with their player.

How a removal reaches the device:
- **A player or account no longer served:** the ScopeView without it (its digest changes), and the client narrows in place (W5). The same answer re-sends `multikill-champion-rates` with `own` kept to the served players.
- **A gone users or account_matches row of a served owner:** a `del` key equal to the `mk` the snapshot sent, in `ord` order.
  - A pull sends the whole set of these keys when its digest differs from the one sealed in the device's cursor (11.6), and nothing otherwise. Applying a `del` twice changes nothing.
  - Over 2,000 keys gives `resync: "floor"`. The fresh snapshot, from the same frozen data, leaves them out.
- **`more` and `pending`** are always false.

**The erasure** (3.9).
- **`forgetFrozenCertificationData(tx)`** (`src/server/sync/maintenance.ts`) is two statements: `LOCK TABLE public.certification_frozen IN ROW EXCLUSIVE MODE`, then `DELETE FROM public.certification_frozen`. It runs as the last statements of `eraseSubject`'s transaction (`src/server/privacy/erasure.ts:564`, :566), beside `forgetInSyncLog`.
- **No frozen data made before an erasure survives it.**
  - That transaction is READ COMMITTED: erasure.ts sets no isolation level.
  - In READ COMMITTED, a DELETE finds the rows "committed as of the command start time" (PostgreSQL 16, "Transaction Isolation", read 11 Dec 2026). The DELETE starts only once the LOCK is granted.
  - So a freeze that held its lock first has committed, and is deleted. A freeze that asks later waits until the erasure commits, and its view begins after it.
- **The reconcile does the same.**
  - Its direct delete of stray accounts (`src/server/privacy/reconcile.ts:101`) runs in a transaction that ends with this call.
  - It tokenises the frozen owners and raw keys as it does the log's (3.9), and calls it on a match. An erasure made by 1.0 during a D8 rollback would otherwise leave frozen data behind.
- **Afterwards** the account's devices get `resync: "floor"`, and the next start freezes again.

**Not taken** (C4A-1's other options):
- **Holding changes back as a filter on the log:** snapshots read current rows, and a sealed cursor can be replayed, so a later answer still dates the change.
- **Pre-images kept by the capture functions while a window is open:** testers would see new games, but every capture function would change, and every member write during a window would write twice.
- **Freezing again every day:** each day would add its own partial values (11.9).

### 11.4 The window tag, keyId and the map

**The window key W, and the forms made under it, are the catalogue's** (§3.14, "The id mapping"): uuid pseudonyms, usernames and hidden Riot IDs, labels, match ids, PUUID stand-ins and day starts. A new window, or a rotated secret, changes them all, and the device then gets the floor (11.7). The protocol makes three more values under W: the window tag and keyId (below), and the seal key (11.6).
- **The window tag** = base64url(HMAC(W, "tag:" + freeze_id))[0..6]. It names the window and its freeze in every digest, in keyId and in every sealed value (11.5, 11.6). So a new window, a rotated secret and a refreeze each change it.
- **keyId** = windowTag + the key check, where the key check = hex(HMAC(W, "key-check"))[0..16].
  - The head records the key check when freezing. Frozen data whose key check differs from the current W's is not valid (11.2, item 6).
  - Start and pull answers carry keyId in place of the member keyId (3.7).

**The map is the catalogue's** (§3.14): the sets, every table's rows and columns, app_settings key by key, every JSON value's allowed paths, and any value form it gives a column.
- The server applies it in the process when freezing. Day cuts and pseudonyms are never made in SQL (section 9).
- A value that fails a form the map gives is frozen as the column's fallback, never as itself, and counted (`full-cert`, class `refused`).
- Every answer applies the deployed map again, as a filter (11.3).

### 11.5 Every id in and out

**Out.** Everything is mapped with the catalogue's forms (§3.14) when freezing:
- every id in the start answer, in snapshot rows and in pull rows;
- every `changes` key and every `del` key, column by column. A `del` key is the frozen row's `mk`, so a deleted game arrives as `del` keys equal to the pseudonyms the snapshot sent;
- the ScopeView, built from the served sets:
  - `userId` is the users pseudonym of the account's own id (from the head);
  - `self` null; `admin` false; `rights` the four views;
  - `roster`, `directory` and `stats` the served players;
  - `kept`, `coPlayers` and `coAccounts` empty;
  - `linked` and `accounts` the served accounts.

**The order of what is sent (C4A-2).** No order in an answer follows the real one:
- snapshot pages list a table's rows in `ord` order, which is mapped-key order. For account_matches that is the account's pseudonym, then the match's. Both are keyed, so the order is independent of play order;
- a page may end inside one account's games. Under this order the boundary splits them by pseudonym, which says nothing of their play order;
- `del` keys are sent in `ord` order;
- the ScopeView's lists, and JSON maps keyed by pseudonym (`own`), are in pseudonym order.

Before this revision, pages ran in raw key order and ended at a raw key (`src/server/sync/pull.ts:104`, :108), and pull rows and `del` keys came in log order (:179–185, :196–202).

**What sends nothing: the rule by rows.**
- Freezing, the start answer's `tables` and the snapshot leave out every table whose rows are none for this account, and every table the catalogue's map does not list.
- The tables whose rows are none are rank_snapshots, team_bookmarks and the three on-demand tables (match_details, match_timelines, last_known_ranks), with their key groups `games` and `ranks` (3.6, 3.9). Such a table sends no row, no key and no `del`.
- Pulls read no log. So no log entry of any table reaches this account, and neither does an app_settings key the map leaves out, such as `resources`.
- Before this revision the log filter let such entries through: it skips a table only when the table has no audience (`pull.ts:126`), and `:209–212` turns an upsert whose row is not sent into a `del`. The rule by rows was the guard then.

**The digests name their freeze.** The ScopeView digest = `windowTag` + base64url(sha256(freeze_id ‖ the canonical mapped view))[0..16]. `tablesDigest` and `keyId` carry the same `windowTag` prefix (11.4).

**In: what the client sends.** The floor comes first (11.7).

| Value | Rule |
|---|---|
| `owners` (`pull.ts:80–81`) | each must map back to a served player or account (the server reads pseudonym → id from the frozen rows). Anything else gets 400 |
| `after` | only a sealed value (11.6) |
| `scopeDigest`, `tablesDigest`, `keyId` | each names its window and freeze by its tag. A well-formed tag that is not the current one gets `resync: "floor"`. A value without a valid tag gets 400. The current tag with a stale value is a change within the freeze: a stale `scopeDigest` gets the ScopeView of the served sets, and the client narrows in place (W5); a stale `tablesDigest` gets `tables` |
| cursor | sealed (11.6) |
| `known.session` | ignored. `known.facts` and `known.shell` are compared with this account's `facts` and `shell`, which carry only 11.8's fields (C4A-4) |

This account's cursors carry the freeze and the epoch (11.6). `u8` is not used for it.

### 11.6 Sealed cursors

**Sealed values:**
- the snapshot's `next`, whose plaintext is the last row's `ord`;
- the pull cursor, whose plaintext is `"c1." + freeze_id + "." + e8 + "." + g`.
  - `g` = base64url(sha256(the `del` keys sent, in `ord` order))[0..16].
  - It holds no transaction counter, since the pull reads no log.

**How they are sealed:**
- **Form:** `"s1." + windowTag + "." + base64url(nonce ‖ ciphertext ‖ tag)`.
- **Cipher:** AES-256-GCM, under the seal key HMAC-SHA256(W, `"uniiverse:cert-next:v1"`).
- **Nonce:** 12 random bytes.
- **Additional data:** `"next:" + table` for page cursors, and `"cursor"` for the pull cursor. So a `next` cannot serve as a pull cursor or for another table.

**Opening:**
- another `windowTag` gives `resync: "floor"`;
- the same tag with failed authentication gives 400;
- a cursor of another freeze or epoch gives `resync: "floor"`;
- otherwise `g` decides whether the `del` keys are sent (11.3).

**Replay.** There is no single use, and none is needed. A replayed cursor gets the current removals and nothing else, so a replay dates nothing but removals (11.9).

The response's `next`, `cursor` and keys never carry a raw key.

### 11.7 The floor on a window change

- A cursor, `after`, digest or keyId from another window or freeze means `resync: "floor"`. The device gets a fresh snapshot behind the progress screen, never a narrowing pass.
- The floor comes first: a tag that is not the current one, on any value, is answered before any id the request carries is mapped. An id from another window in a request whose tagged values are all current gets 400 (11.5).
- A new window changes every label, pseudonym, stand-in and tag. So does a secret rotation. A refreeze in the same window changes the tag only.
- No valid frozen data (after an erasure, a rotation or a failed freeze) also gives the floor (11.2, item 6).
- Extending a window keeps its id and its frozen data, and so keeps the pseudonyms.

### 11.8 What certification answers carry, and what they never carry

**Carried:**
- the mapped rows, keys and ScopeView, from the frozen data, less the removals (11.3);
- `cursor` (sealed); `more` and `pending`, always false;
- `asOf` (start and pull): the start of the freeze's local day, in ms. The device holds the games played before that day, and every other value as it stood during that day, at the freeze. Pages show "as of" that date and never present this account's data as current ("Do not imply that information is current when it is not"). The pages' part is phase 10's (11.12);
- `serverTime`, `schema`, `pace`;
- `facts`, with its five fields only: `riotConfigured`, `publicRiotData`, `timeZone`, `defaultRiotPlatform` (`src/server/desktop/server-facts.ts:19–28`) and `changeLogRetentionDays` (K4);
- `shell` = `{patch, staticUpdatedAt: null, warnings: []}`, where `patch` is the head's. Its digest is computed over that (C4A-4);
- `keyId`, `heldFrom`, `tablesDigest` and `tables`, with the window tag. `heldFrom` and the games bound are the head's.

**Never carried:**
- `unchanged`;
- `session`. The native refresh supplies it, and through phase 8 the account's own real user id reaches the device (a stated limit: it is the account's own id, not a member's);
- `games`, `ranks` and `reread`;
- `readAt`, and the action call's write cursor (11.2, item 8);
- the data jobs' warnings, their stored error text, their ages and `staticUpdatedAt`, which members get from `loadShellFacts` (`src/server/ops/shell.ts:27–50`: :38–39, :41–42, :47). Job states are admin data, Hidden for this account (certification-account.md:294);
- any row, key or `del` of a table whose rows are none for this account, or of a left-out app_settings key such as `resources` (11.5);
- any raw id, key, match id, PUUID or picture version, and any name or free text except static Riot data and the team's names (11.1);
- any time finer than a day, except `serverTime`, which is the clock.

**A client requirement:** in the certification lane, never compare `ScopeView.userId` with `session.userId`.

**Counts:**
- certification full syncs count as `full-cert` in `sync_counts`, which holds no ids. A freeze counts as `full-cert` with the class `freeze`, and a refused value (11.4) with the class `refused`;
- the account's session has a usage row like any session;
- counts are admin data and never reach the account.

### 11.9 Residuals, stated

- **Riot data and the public team page.** Everything in certification-account.md §3.6 remains:
  - a member's real games, with their tier and division, can be matched against Riot's ladder by deliberate work;
  - the public team page links lineup labels to public names by role;
  - two windows' copies can be linked through identical game rows.

  The owner decides more through P8-C.
- **Removal times.** Removals apply at once (11.3). A tester who keeps the app open learns when one happened, to within seconds or minutes (the bucket allows a request every 10 s on average: 3.11):
  - a member was archived or left the team, or an account was unlinked, replaced or given another owner;
  - a member's login, profile or account was deleted, a member's own deletion included;
  - a game was deleted;
  - an erasure was made (the floor, then a new freeze).

  These are account actions, not games, and none yields a name, an id or a value. The owner decides more through P8-C.
- **The freeze's moment.** Values that change during a day are frozen as they stood at the freeze: tier and division, the day stamps (`last_sync_at`, `rank_updated_at`, `last_played_at`), per-champion counts and mastery levels, and the multikill rates. So a value of the freeze's day tells the tester that it changed earlier that day. Per-champion counts can include games of that day that the game list leaves out.
  - The games of the freeze's day are left out.
  - The freeze's moment is the Owner's switch-on, whose time the tester is not told.
  - After an erasure, a rotated secret or a failed switch-on freeze, the moment is the first certification start, which the tester chooses: at most one such moment per event, and the tester can cause none of these events.
- **Latency.** How long an answer takes varies with the database's load, which members' activity drives in part. It yields no value.
- **The global allowance.** A certification full sync is refused (429 `allowance`, 3.13) once the day's full syncs of all desktops pass 500 MB. The refusal tells the tester that desktops synced a great deal that day.
- **Sizes.** Answer sizes vary only with the frozen data and the removals.
- **Freshness.** The account sees no game played on or after the freeze's day, for the window's life (up to 21 days).

### 11.10 Tests

**`tests/db/sync-certification.test.ts`**, on PostgreSQL 16 and PGlite (and on PG 17.12 and PGlite on the Windows runner). Premise 11's list:
- for every table, the start answer, the snapshot and the pulls hold only the rows of the catalogue's sets, and every column follows its map (§3.14);
- markers are seeded into every member's name, username, display name, Riot ID, PUUID, match id and real row id, a custom resource, an edited default resource and the lineup's name. They are found nowhere, searched as JSON:
  - not in the start answer, a snapshot page, a pull or a pull after a scope change;
  - not in the device's stored sync state;
  - not in `certification_frozen`'s `mk` and `r` (its `owner` and `k` hold raw ids by design, on the server only);
- no LP, win, loss or mastery-points value, and no time finer than a day except `serverTime`, appears;
- the joins hold inside the payload: accounts to players, users to players, games to accounts, slots to players, pools to players;
- a game deleted on the server arrives as a `del` key equal to the pseudonym the snapshot sent;
- `next` and the cursor reveal no raw key, and the client cannot use a raw value in their place:
  - a tampered `after` gets 400;
  - `owners` holding a real player id gets 400;
  - an id from another window gets 400;
  - a digest or cursor from another window gets the floor;
  - a pull whose `scopeDigest` alone carries another window's tag (its cursor and keyId current) gets the floor. With no valid tag it gets 400, and with the current tag and a stale value it gets the ScopeView of the served sets (11.5);
- a new window changes every id and label;
- a rank_snapshots insert, a `confirmed_at` update on an SA account's reading (`src/server/accounts/rank-history.ts:60`, `:63`) and a team_bookmarks insert each leave the account's next pull with no entry and no `del` for those tables (11.5);
- an archived member, a personal-use profile, a kept lineup player outside R, the verification account and the certification account itself never appear;
- with the certification branch removed, the account gets a refusal, never member rows;
- every column has a certification rule (the catalogue test), and a new table or column is absent until it is classified;
- no Riot request is made (a counter on Riot's fetch);
- the catalogue's tests of its forms and paths (§3.14): the uuid validators, the DST days and the extra path (its CI check 8).

**Step 4a's tests, written first.** Each fails on this section as it stood (`server.before-4a.md`) and passes on the revision:
- **The freeze (C4A-1).**
  - Setup: an R member with an account; the window opened and frozen. Take a start and a full snapshot, and keep the start's cursor.
  - Then commit, as if at local 14:37: an LP change on the account, a new account_matches row of an earlier day, a `last_sync_at` update, a rank_snapshots insert and a team_bookmarks insert.
  - Assert: a second start and full snapshot equal the first (sealed values aside: rows, keys, ScopeView, digests, keyId and `asOf`). A pull with the kept cursor carries no `changes` and no `scope`, with `more` and `pending` false.
  - Before: the pull re-sends the account's row (a change to a sent column logs `u`: 3.2) and carries the game, and the second snapshot carries the game.
- **The freeze's day (C4A-1).** A game of the freeze's local day, stored before the freeze, is in no answer. Before: it is sent.
- **The order (C4A-2).**
  - Setup: one account with five games of one earlier local day, whose raw match ids rise with play order, stored newest first in five transactions before the freeze. The test fixes the window id so that the mapped order differs from the raw order and from its reverse, and asserts that first.
  - Assert: a snapshot of account_matches with `limit` 2 lists the five over three pages in ascending mapped order. Then they are deleted newest first, in five transactions, and the next pull's `del` keys are in ascending mapped order.
  - Before: raw order over the pages, and log order in the pull.
- **The shell (C4A-4).**
  - Setup: `rank-watch`'s `data_refresh_status` row (a key that `shell.ts:39` does not exclude) is `degraded` with a marker in `lastError`; another job has failed three times in a row; `version-check` last succeeded 30 hours ago.
  - Assert: the certification start and pull carry `shell.warnings` empty and `staticUpdatedAt` null, and the marker is in no answer (searched as JSON). The field-allowlist test checks `shell` and `facts` against 11.8's fields.
  - Before: `loadShellFacts`'s shell, with all three warnings.
- **No read position (C4A-5)**, in `tests/db/desktop-actions.test.ts`.
  - Setup: one read action marked allowed for this account by a test fixture (8z refuses them all until phase 10).
  - Assert: the certification answer carries no `readAt` and no decimal xid anywhere, and a member's answer to the same action keeps `readAt`.
  - Before: `readAt` on every read action (3.10).

**Guards on the freeze.** They keep it from freezing too much or too little:
- archiving the member after the freeze takes them out at the next pull: the ScopeView and `own` without them, and a fresh snapshot without their rows. Restoring them does not bring them back during the window;
- a deleted game that is stored again does not come back during the window;
- over 2,000 gone keys (with the bound lowered for the test) gives the floor, and the fresh snapshot leaves them out;
- a narrower deployed map (a test override that hides one column after the freeze) sends that column's fallback in the next snapshot, and the table's digest changes;
- on PostgreSQL 16 only, since PGlite has one connection ("PGlite is single user/connection": its README.md:126, version 0.6.1; as `tests/db/retire-high-elo.test.ts:197` already notes):
  - two starts with no frozen data, at once, freeze once;
  - an erasure whose forget runs while a freeze holds its lock, and a freeze asked for while an erasure holds the lock: in both orders, no frozen row holds the erased member afterwards, and the next pull gets the floor;
  - a close during a freeze ends with no frozen data and no deadlock;
- **`tests/db/privacy-erasure.test.ts`:** with a window open and frozen, the erasure's trace scan (:202–211, every table) finds nothing. Without the forget, it finds the member's ids in `certification_frozen`.

**The client's tests** belong to the client design:
- `apply.test.ts` stores a certification row without its hidden columns;
- an e2e spec.

**On the Windows runner** (dispatch, through 8w's harness: `createSyntheticMember` with the `certification` kind, which opens a window by SQL in 8z's format, with a random password that is never printed; the first start then freezes, the fallback):
- a certification sync runs against synthetic data whose names, usernames, Riot IDs, PUUIDs, match ids, resource entries and lineup name carry random markers per run;
- after the first sync, no marker is found in the member's web folder or the picture folders, and labelled rows are present (a count);
- the output is counts and booleans only;
- this becomes "Tested on Windows" only once a dispatched run has passed.

### 11.11 The day model's certification line

- **The line:** testers' PCs × starts a day × 2.5–4 MB, for each day of a window.
  - For example, 3 PCs × 4 starts: 30–48 MB a day, about 0.21–0.34 GB for a 7-day window.
  - About 12–36 CPU-s a day for 12 full syncs. This is an upper bound, since a full sync from the frozen data maps nothing.
  - **The freeze:** once per window, and once per fallback. It takes 1–3 CPU-s and 2.5–4 MB of database egress, and stores 3–5 MB for the window's life, against the 500 MB database (`src/domain/db-size.ts:16`).
  - **Pulls:** the removal check and the head, and no log. At production scale (about 5,200 games: 3.14) the check makes about 5,200 index lookups: a few to some tens of milliseconds of database time, and 1–2 KB. S10 measures it.
- **Where it sits:** it is outside premise 8's N and outside B7 and B8. Certification days may cross the 96 MB line.
- **Where it shows:** the daily count shows it as `full-cert`, and the freeze as `full-cert` with the class `freeze`.
- **Where it is checked:** the global fuse (500 MB a day, 3.13) is far above it.

### 11.12 Changes this revision needs elsewhere

This revision edits only sections 10 and 11. These changes follow from it, and are made when plan:phase9 is written:
- **3.1:** `StartAnswer` and `PullAnswer` gain `asOf?: number`, for certification only (fields are only ever added).
- **3.2:** `certification_frozen` (11.3) in phase 9's migration, with its grants block, and in the "Not captured" list; `docs/DATABASE_PERMISSIONS.md`; `CHURN` (`scripts/backup-db.sh:67`); and the catalogue's `NOT_REPLICATED` (`"server"`).
- **3.7:** this account's `shell` and `facts` (11.8). There is also a question for this design, outside premise 13: the member path sends the jobs' warnings and error text to every member, while the website shows them only in Admin Mode (`src/components/app-shell.tsx:30`).
- **3.9:** `forgetFrozenCertificationData` beside `forgetInSyncLog`, and the reconcile's direct path and its scan of the frozen data.
- **3.10:** no `readAt` and no write cursor for a certification session.
- **3.13:** the `full-cert` classes `freeze` and `refused`.
- **4, P9:** the sync routes also write `certification_frozen` for this account (a fallback freeze; the `gone` marks). It is derived data, and no sync route deletes member data.
- **5.3 and 6:** the day model's certification line (11.11). S9 covers the freeze and 11.10's tests.
- **7.1:** a sixth change phase 9 needs from phase 8: 8z's switch-on action calls `freezeCertificationData` after `openCertificationWindow` commits.
- **Outside this design**, for the map's reviser, the client and the plan:
  - catalogue §3.14's Arrival limit, which 11.3 closes (its residuals are 11.9's);
  - catalogue §3.14's handoff to phase 10 (C4A-3, with the "as of" date) and its CI checks 3, 4 and 7 (C4A-6);
  - the client: `asOf` shown as "as of <date>"; its note that every certification pull is a full one (client.md 11.2) becomes "every pull is one statement";
  - P8-C, Q1a fact 8 and certification-account.md §3.6 keep "without times of day" and add "as of the day the window was switched on", with 11.9's residuals. `CERTIFICATION_NOTES` (8z) says the data is as of that day.
