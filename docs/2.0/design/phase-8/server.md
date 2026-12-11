# Phase 8: the server side of desktop sessions (final design)

- **Status:** final design, revised from the judged combined design after checking the skeptic's eight findings (P8-ATK-1 to 8). All eight hold in substance. Section 9 gives the resolution of each and the sub-options rejected.
- **Verification level:** Designed (`docs/2.0/PLAN.md` §1). Nothing was edited, built or tested in any worktree.
- **Code read, 11 Dec 2026, read-only:**
  - the base, `2.0/phase-7-desktop-foundation` at 74a4a02;
  - the lanes: images c2274a8, settings 6bfbba5, local-copy df644db, release-build 2c9aa8f, window-shell 34ed17c, windows-ci 054077f, decision-register 6f31d0b.
  - Line numbers are the base's unless a lane is named ("images:", "settings:" and so on).
- **Vendor sources:**
  - from node_modules: drizzle-orm 0.45.4, postgres 3.4.9, next 16.4.6;
  - from `~/.cargo/registry`: reqwest 0.13.5, hyper-util 0.1.21, tauri-plugin-updater 2.14.1;
  - read 11 Dec 2026: PostgreSQL 16's `explicit-locking.html` and `transaction-iso.html`; the Fetch standard ("Last Updated 8 December 2026"); `actions/runner-images` `images/windows/Windows2025-Readme.md` for image 20261129.346.1;
  - read 10 Dec 2026: Node's `child_process` docs (v22).
- **Run outside the worktrees:**
  - `cargo tree -e features -i reqwest --target x86_64-pc-windows-msvc --offline --locked`, on a scratch copy of the images lane's `Cargo.toml` and `Cargo.lock`;
  - a probe of the headers that Node's `fetch` sends, on Node 22.23.5 and 24.22.3.
- **Conventions:** paths are relative to the repository root. No personal data appears.

## 1. Scope

**In scope:** the server side of desktop sessions, and the harness that tests it on Windows.

1. Desktop tokens (`d1.`), and the rule that keeps them apart from the website's (`s1.`).
2. Migration 0077: `sessions.client`, nullable.
3. The session store, session resolution and the bearer check in the shared guards.
4. Refusing browsers: in the proxy, the shared prelude and the session handlers.
5. Logging desktop failures without values.
6. One shared sign-in core, and a locked opening of the session. Desktop sign-ins use it, and the web's sign-in moves onto it in a separable step.
7. Three endpoints: `POST /api/desktop/session` (sign-in), `GET /api/desktop/session` (refresh) and `POST /api/desktop/session/end` (sign-out).
8. One new server fact, `changeLogRetentionDays`, which ADR 0019's D4 #4 needs in phase 8.
9. The password-change attempt limit (PLAN §8:414).
10. Revocation across both kinds of session.
11. The Windows harness:
    - a portable local server;
    - HTTP checks on a production build;
    - the native check's real mode;
    - steps in the existing Windows job that run on dispatch only.
12. Document changes:
    - an implementation note in ADR 0006, and a new record amending ADR 0006:33;
    - PLAN §8 rows;
    - TESTING rows;
    - D8's list and Q1a's lines.

**Out of scope here; the desktop design owns it:**
- the sign-in screen;
- the snapshot store;
- deleting the copy;
- the desktop parts of D4 #1, #2, #3 and #5.

This design states only:
- the server contract those parts rely on (§3.9, §3.17);
- the shell behaviour the server's guarantees assume (§3.16).

**Not in phase 8:**
- sync (phase 9);
- the queue of unsent changes (phase 12);
- the update endpoint (phase 16);
- anything on production (D8).

## 2. What exists today (file:line)

### 2.1 Sessions and tokens (base)

- **`src/server/auth/sessions.ts`:**
  - `hashSessionToken` 15-17: the SHA-256 of the whole token, prefix included.
  - `SESSION_TOKEN_PREFIX = "s1."` :20.
  - `looksLikeSessionToken` 22-24: `s1.` and at least 40 characters.
  - `createSession` 26-32: 32 random bytes in base64url, expiring 24 h after `now`, as a Drizzle insert.
  - `findSession` 46-55:
    - it matches the hash, `expires_at > now` and `created_at > now − 24 h`;
    - it updates `last_seen_at` at most once an hour (53);
    - its lookup returns `expiresAt` (39-43).
  - `revokeSession` 57-60: any `s1.` token, any row.
  - `revokeAllSessions` 63-66.
  - `revokeOtherSessions` 69-76: it keeps a row only for an `s1.` keep token, so a `d1.` token would delete the caller's own row.
  - `ENDED_SESSION_KEEP_MS` (7 days) :79; `deleteEndedSessions` 88-95.
- **`src/server/auth/config.ts`:** `SESSION_MAX_AGE_MS` (24 h) :7; `SESSION_TOUCH_INTERVAL_MS` (1 h) :18.
- **`src/server/db/schema/auth.ts:93-108`:** `sessions`, with no `client` column.
- **`src/server/auth/account-jar.ts`:**
  - `parseJar` 27-36 (`looksLikeSessionToken` :32);
  - `signOutOfAll` 50-52;
  - `sessionUser` 55-63, which nothing calls on any of the eight branches (`git grep`).
- **`src/sync/catalogue.ts:168-169`:** `sessions` and `auth_failures` are `secret`, never synced.
- **`src/app/privacy/page.tsx:27-30`:** "Signing out deletes it at once. Otherwise a session ends 24 hours after signing in and is deleted … about a week later".

### 2.2 Sign-in, the throttle and password checks (base)

- **`src/server/actions/auth.ts`** (`"use server"):
  - `clientIp` 34-37.
  - `loginAction` 63-93:
    - the keys :69; the claim :72; the sentence :73; empty fields 74-77;
    - `authenticate`, withdrawing the claim on a throw, 78-81;
    - on failure, 400 ms and `explainLoginFailure`, 82-86;
    - on success, withdraw and `clearFailures(keys[0])`, 87-88;
    - the `/welcome` rule :89;
    - `signIn` :91, outside any catch; the redirect :92.
  - `setupOwnerAction` 101-130 (`signIn` :123).
  - `setPermanentPasswordAction` 157-177 (`setPassword(..., { keepSessions })`, then `revokeOtherSessions(currentSessionToken)`, 170-171).
- **`src/server/actions/recovery.ts:60`:** `signIn` after a recovery.
- **`src/server/repositories/users.ts`:**
  - `standInHash` 164-169.
  - `authenticate` 176-190:
    - unknown, inactive and passwordless accounts all verify against the stand-in (177-182), so an inactive account's real password is never checked;
    - an expired temporary password is refused after the verify (186).
  - `updateUser`: deactivation calls `revokeAllSessions` (206).
  - `setPassword` 210-213: an UPDATE, then `revokeAllSessions` unless `keepSessions`, with no transaction.
- **`src/server/auth/throttle.ts`:** `WINDOW_MS` 15 min :12; `MAX_FAILURES` 8 :13; `throttleKey` 15-17; `claimAttempt` 50-59 (claimed before the check); `clearFailures` 79-81.
- **`src/domain/login-messages.ts:2-5`:** `explainLoginFailure`.
- **`src/server/actions/users.ts:263-284`, `changeOwnPasswordAction`:**
  - it checks the current password (274) with no attempt limit;
  - then `setPassword` (276) and `revokeOtherSessions` (277).
- **`src/server/auth/password.ts`:**
  - the format is `scrypt$16384$salt$hash`, base64url, with a 16-byte salt, a 64-byte key and the password in NFKC (8-16);
  - `verifyPassword` 18-24.
- **A race the code already documents:** `src/server/jobs/verify-account.ts:132-136` says "A sign-in that checked the derived password just before the withdrawal can create its session just after it". The job works around it by revoking again at its next run (136).

### 2.3 Revocation paths (base)

- **`src/server/auth/account-admin.ts`:**
  - `setAccountActive` 187-200: an UPDATE, then `revokeAllSessions` (198). Line 186 says "reactivating restores it with the same password".
  - `reactivateWithTemporaryPassword` 209-223.
  - `deleteAccount` 231-247: one transaction that deletes the sessions (238) before the user (239). So it locks the session rows before the users row.
  - `resetPasswordToTemporary` 342-350.
  - `withdrawTemporaryPassword` 363-382: users, then sessions (379).
- **Elsewhere:**
  - `src/server/auth/member-admin.ts:69`;
  - `src/server/actions/account.ts:145-147`, "sign out other devices", which calls `revokeOtherSessions(currentSessionToken)`;
  - `src/server/auth/recovery.ts:75`;
  - `verify-account.ts:125-128, 164-167`.

### 2.4 Resolving the session (base)

- **`src/server/auth/session-state.ts`:**
  - `signIn` 61-73: it throws in a desktop request (64), ends this browser's sessions, creates the row with the browser's user agent, and sets the cookies.
  - `signOut` 76-85; `clearSessionCookie` 87-92.
  - `sessionForToken` 103-109.
  - `getAuthState = cache(...)` 115-117.
  - `resolveAuthState` 119-156: the desktop branch, by the bearer alone (122-126); the cookie branch (127-136).
  - `currentSessionToken` 211-215.
- **`src/server/auth/desktop-request.ts`:**
  - `DesktopRequest` 19-24: `{ token: string | null; session?: Promise<Session | null>; revalidated?: boolean }`;
  - `runAsDesktopRequest` 29-31;
  - `bearerToken` 39-42: `/^Bearer ([A-Za-z0-9._~+/=-]{1,512})$/`.
- **`src/server/auth/session-record.ts`:** `sessionFromUser` 10-12; `needsSetup` 18-20.
- **`apps/desktop/src/platform/session-state.ts:76`** (settings :78): the desktop build's stub of `sessionForToken`.

### 2.5 The proxy and the version gate (settings lane)

- **`src/proxy.ts`:**
  - `desktopBearerShaped` 27-30: `s1.` and at least 40 characters;
  - the version gate 59-61: a 426 before anything else, in every mode;
  - `if (!requiresAccounts()) return NextResponse.next()` :63;
  - the desktop branch 64-66;
  - the cookie's shape :72.
- **`src/server/desktop/client-version.ts`:**
  - `parseVersion` 54-59; `desktopVersion` 102-108;
  - `DESKTOP_VERSION_EXEMPT` 119-123: POST `/api/desktop/session`, POST `/api/desktop/session/end`, and the update GET. GET `/api/desktop/session` is gated.

### 2.6 The prelude and the action call (images lane)

- **`src/server/desktop/session-call.ts`:**
  - the rule "Each endpoint words its own refusals" :20;
  - `DesktopRefusal = 401 | 503` :24;
  - `errorDigest` 27-32;
  - `runDesktopSessionCall` 39-61:
    - `bearerToken` gives the 401; missing setup gives the 503; then `runAsDesktopRequest`;
    - it logs the whole error object (56);
    - `work` runs outside the try (59).
- **`src/server/desktop/action-call.ts`:**
  - `answer` 74-76, with `cache-control: no-store`;
  - `readBody` 78-109: a byte limit and strict UTF-8;
  - `refusal` 176-178;
  - whole-error log lines at 188, 211 and 221.
- **`src/lib/desktop-actions.ts`** allows `getMatchDetailAction` (`src/server/actions/match-history.ts:51-60`, which has no catch), so a database failure there reaches `action-call.ts:211`.

### 2.7 Server facts (settings lane; 7k parts 2 and 3 are built)

- **`src/server/desktop/server-facts.ts`:**
  - comment 13-16: "Phase 8's session snapshot sends them … a new one is optional for the device, which ignores what it does not know";
  - `DesktopServerFacts` 19-28: `riotConfigured`, `publicRiotData`, `timeZone`, `defaultRiotPlatform`;
  - `desktopServerFacts()` 30-32.
- **`apps/desktop/src/platform/server-facts.ts`:** `readServerFacts` 55-67 drops unknown fields; `TakesServerFacts` :84.
- **Change-log pruning exists, unused:** `pruneLog(db, before)` (local-copy: `src/server/sync/pull.ts:233`) is called only by `tests/db/sync-protocol.test.ts`. SYNC.md §14:280 leaves the retention open.

### 2.8 The shell (images lane)

- **`apps/desktop/src-tauri/src/server.rs`:**
  - the client 179-194: no redirects; a 10 s connect timeout; https only for an https origin (185); user agent `UNIIVERSE-Desktop/<CARGO_PKG_VERSION>` (186).
  - `sign_in` 248-272:
    - it sends JSON, with no Authorization or Cookie;
    - it stores the token only on a 200 (259-266), and strips `token` from the answer (268-270).
  - `sign_out` 274-282: it ignores the server's answer and forgets the token whatever happens.
  - `request` 285-311: any 401 deletes whatever token is stored (303-306).
- **`commands.rs`:** `sign_in` :61, `sign_out` :80, `server_request` :94.
- **`secure.rs`:** service `UNIIVERSE` (12); account `desktop-session@<host>` (33); Local persistence on Windows (90).
- **`Cargo.toml`:**
  - reqwest 0.13 with default features off (`rustls-no-provider`, `json`);
  - tauri-plugin-updater 2.14.1 with its default features.
- **The system proxy is on.**
  - tauri-plugin-updater 2.14.1's default features include `system-proxy = ["reqwest/system-proxy"]`, and Cargo unifies features.
  - `cargo tree` shows one reqwest, 0.13.5, with `system-proxy` on, for the Windows target.
  - reqwest then adds `ProxyMatcher::system()` while `auto_sys_proxy` is on (`src/async_impl/client.rs:310, 417-418`).
  - hyper-util 0.1.21 reads HKCU's Internet Settings (`src/client/proxy/matcher.rs:238-249, 657-723`).
  - Phase 7's note that the shell ignores the system proxy is wrong.
- **TLS roots:** reqwest 0.13.5's `rustls-no-provider` uses `rustls-platform-verifier` (`Cargo.toml:174-175`), so it trusts the Windows certificate store.

### 2.9 Migrations

- **`src/server/db/migrator.ts`:**
  - it decides by tag alone (24-28) and skips applied tags (36-37);
  - its fast path applies nothing when every tag is recorded (48-54);
  - it runs one transaction under an advisory lock (57-61);
  - PGlite runs one transaction per migration (63-74).
- **`src/server/db/client.ts:12-20`:** after a failure, the next request tries again.
- **`scripts/embed-migrations.ts:27`:** the stored hash covers the whole file, comments included.
- **The copy's migrator** (local-copy: `src/server/db/migrator.ts:54-64`) refuses unknown tags (61) and changed hashes (62).
- **Precedents:**
  - `drizzle/0076_retire_match_prep.sql`: the earlier `lock_timeout` saved :57, 2 s :64, the error caught :80, the setting restored :88;
  - `0074_retire_high_elo.sql` catches its error at 63-64;
  - `0052_data_api_grants.sql:30-31` grants SELECT per table.
- **`docs/DATABASE_PERMISSIONS.md:63`:** "All 51 tables … after migration 0076".
- **Tests that list migration tags:**
  - `migrate.test.ts` (66, 171, 293, 357, 381, 427);
  - `branding.test.ts` (228, 265);
  - `auth-phase1.test.ts:384`;
  - `main-accounts.test.ts:127`;
  - `restore-owner.test.ts` (142, 170);
  - `retire-high-elo.test.ts:23` (`AFTER`);
  - the ten `toEqual([TAG])` in `retire-match-prep.test.ts` (112, 142, 159, 173, 186, 200, 229, 255, 275, 325);
  - `social-links-migration.test.ts:66`.
- **Sessions on old schemas:** `restore-owner.test.ts:59-60` and `:169` create sessions with `createSession`, a Drizzle insert, on databases migrated below the newest tag.

### 2.10 Errors and logs

- **drizzle-orm 0.45.4:**
  - `errors.js:10-20`: `DrizzleQueryError` sets no `name`, so it reads "Error". Its message is `Failed query: <sql>\nparams: <values>`. `query` and `params` are enumerable, and the driver's error is its `cause`.
  - `pg-core/session.js:36-100` wraps every query failure that way; `postgres-js/session.js:33, 45, 69` uses it.
  - `pg-core/dialect.js:356-392`: an insert names every column of the schema.
- **postgres 3.4.9 (`cjs/src/errors.js`):** `PostgresError` copies the server's fields onto itself (`code`, `detail` …), as enumerable properties.
- **`src/server/errors.ts`:**
  - `publicErrorMessage` 9-15 logs the statement without its parameters;
  - `errorLabel` 21-24;
  - `isInternal` 26-32 tests `name === "DrizzleQueryError"` (27), which never matches; only the `Failed query:` test (28) catches it.
- **`src/server/observability/log.ts:10`:** `SECRET_VALUE` redacts `s1\.[A-Za-z0-9_-]{30,}`.
- **next 16.4.6:**
  - `create-error-handler.js:63-125` logs an uncaught error's message;
  - `base-server.js:604` keeps a client's `x-forwarded-for` under `next start` (`??=`);
  - `request/headers.js:37-46`: `headers()` throws in `cache` and `unstable-cache` scopes;
  - `request/utils.js:40-75` allows it in `after()`.

### 2.11 The Windows runner and the harness (windows-ci lane, register)

- **`.github/workflows/desktop.yml`:**
  - header 19-30: ready pull requests and by hand, "Never on a push or a schedule";
  - triggers 57-70;
  - Node 24 (`setup-node` at :100 and :234);
  - the Windows job's limit, 75 min (:176);
  - the native check step, 347-352, with 15 min of its own.
- **`apps/desktop/scripts/desktop-workflow.test.ts`:**
  - exactly two triggers, 97-108, and a dispatch with no inputs (102);
  - `INPUTS` 80-92, and `NOT_INPUTS` (94), which holds `next.config.ts`;
  - the path filter's rule, 110-121;
  - the job limit of 75 and a check of at most 15 min, 123-134.
- **The register on Windows runs** (`docs/2.0/DECISION_REGISTER.md:275-276`):
  - the push trigger was removed on 10 Dec, and bringing it back is the owner's decision (criterion 9);
  - runs by hand go through GitHub's API.
- **`apps/desktop/scripts/server-check.mjs`:**
  - `spawn("pnpm", …, { detached: true })` 78-93, and `process.kill(-pid)` :141: POSIX only;
  - an account and an `s1.` session written straight to the database, 103-107.
- **`apps/desktop/scripts/native-check.mjs`:**
  - the server origin `http://127.0.0.1:3000` (:28, :104);
  - the `taskkill` tree, 480-486;
  - the synthetic server, 495-526, which records each request's `Sec-Fetch-*` headers;
  - the sign-in checks, 1225-1263.
- **The windows-2025 image** (readme for 20261129.346.1, lines 187-197): PostgreSQL 17.12, service `postgresql-x64-17`, Stopped and Disabled. Its user and password are documented there.
- **Node's `fetch`**, on Node 22.23.5 and 24.22.3 (the probe):
  - it sends `accept`, `accept-encoding`, `accept-language`, `connection`, `host`, `sec-fetch-mode` and `user-agent`, plus `content-length` and `content-type` on a POST;
  - it never sends `Origin` or `Sec-Fetch-Site`.
- **The Fetch standard (8 Dec 2026):** `Origin` is added to CORS requests and to every method other than GET and HEAD.

### 2.12 Decisions in force

- **ADR 0006:**
  - :26 the web's checks;
  - :27 the token, the column and the user agent;
  - :28 the bearer; "a 401 makes the device forget the token";
  - :29 Credential Manager;
  - :31 sign-out;
  - :32 revocation;
  - :33 after expiry: "deleted first if a different member signs in, or if the server refuses the account".
- **ADR 0019:**
  - :12, the nine criteria that keep a decision with the owner, including "lowers agreed security" and "the privacy notice's wording";
  - D1, 18-25;
  - D4, 27-59: #4 at :48, and "All five are built in phase 8" at :51;
  - D7, 81-89;
  - :191: "A decision here changes only through a new record."
- **Register D8, 312-337:**
  - the list :318-325, including :320 "shared server changes the web also runs" and :321 "additive migrations";
  - the gates :327; the rollback :329.

## 3. The design, by component

### 3.0 The design in brief

1. **Tokens.**
   - A desktop token is `d1.` plus 32 random bytes in base64url: 46 characters, with an exact shape.
   - The database stores only its SHA-256, in `sessions`.
2. **One additive column, and one small table** (the table: PLAN-phase8.md K3).
   - `sessions.client text NULL`: NULL is a web session, `'desktop'` a desktop one.
   - `ended_desktop_sessions`: a note for each desktop session the server deletes other than by that PC's own sign-out (a revocation, an account's end, and the daily housekeeping under P8-R's recommended window): the token's hash, the account's id (NULL once the account is deleted, or reactivated with a new temporary password) and the end of the session's 24 hours. The housekeeping deletes a note once that end is longer ago than P8-R's window (`CHANGE_LOG_RETENTION_DAYS`, as recommended).
   - Migration 0077 waits at most 2 s for each lock and does not catch the error.
   - Its comment is frozen with the file's hash, so it states only the structure, the lock waits, and that neither change is ever dropped by hand. Who is told, how long a note lasts and the rollback step are the sessions record's (PLAN-phase8.md §5).
3. **The two kinds never overlap.**
   - The cookie path takes `s1.` tokens on rows where `client IS NULL`. The bearer path takes `d1.` tokens on rows where `client = 'desktop'`.
   - `findSession` reads the kind from the prefix.
   - The bearer path names the kind it expects.
   - The proxy refuses a web token sent as a bearer.
4. **Sign-in.**
   - It runs the web's own check (`attemptSignIn`, moved unchanged from `loginAction`).
   - It opens the session under a lock on the users row taken by id, comparing the conditions in code.
   - It writes the row and builds the snapshot in one transaction.
   - The web's `loginAction` moves onto the same opening (step 4b).
5. **Sign-out** deletes that token's desktop row, ended or not, and always answers 200. The shell retries it until it reaches the server.
6. **Refresh:** `GET /api/desktop/session` gives the snapshot without the token. It is version-gated.
7. **Browsers are refused** by `Origin` or `Sec-Fetch-Site`: in the proxy (in every mode), the prelude and the session handlers.
   - Sign-in takes JSON only.
   - No CORS header is ever sent.
   - No cookie is read or set.
8. **The bearer check stays in the shared guards.** The desktop branch is decided outside React's `cache()`, and a `headers()` probe makes it fail inside cached callbacks.
9. **What the answers carry:**
   - the token, once, in the sign-in answer;
   - the web's own `Session`;
   - 7k's facts plus `changeLogRetentionDays`;
   - `serverTime` and `expiresAt`;
   - never a version number.
   - Fields and codes are only ever added. No sign-in refusal is a signal to delete the copy. One bearer refusal is: `account-ended`, for a desktop token whose own account was deactivated, deleted or erased since, or reactivated with a new temporary password (PLAN-phase8.md K3).
10. **Failures.**
    - Every refusal is explicit. An unexpected failure answers 503, and the device keeps its token. A 401 means only "no live desktop session".
    - Logs carry the stage, the digest, the error's class names down its causes and the first code found there. Never a message, a statement or a value.
11. **The password-change attempt limit** shares the sign-in budget (PLAN §8:414).
12. **No cap on desktop sessions.** The website has none either. See §8 and P8-ATK-8.
13. **Windows first:**
    - the harness is portable, and runs on the Windows runner by dispatch before any endpoint exists;
    - each later step adds HTTP checks there;
    - the native check gains a real mode against the real endpoints.

### 3.1 Token shapes: new `src/server/auth/token-shape.ts`

It imports nothing, because the proxy loads it.

```ts
export type SessionClient = "web" | "desktop";
export const SESSION_TOKEN_PREFIX = "s1.";   // moved from sessions.ts:20, re-exported there
export const DESKTOP_TOKEN_PREFIX = "d1.";
/** Web tokens: today's rule, unchanged (sessions.ts:22-24): "s1." and at least 40 characters. */
export function looksLikeSessionToken(value: string | null | undefined): boolean;
/** Desktop tokens: exactly /^d1\.[A-Za-z0-9_-]{43}$/. */
export function looksLikeDesktopToken(value: string | null | undefined): boolean;
/** "web" or "desktop" by the two rules above, otherwise null. */
export function tokenClient(value: string | null | undefined): SessionClient | null;
/** The token in exactly "Bearer d1.<43>" (the scheme as the shell sends it), otherwise null. */
export function desktopBearer(authorization: string | null | undefined): string | null;
```

**Why the token has its own prefix:**
- The kind is known before any read.
- A rolled-back 1.0 server refuses `d1.` everywhere, because its `looksLikeSessionToken` requires `s1.`.
- Redaction and leak scans can match the prefix.
- The prefix is hashed with the rest (`sessions.ts:15-17`), so the client cannot change a token's kind.

**What it replaces:** `bearerToken` (`desktop-request.ts:39-42`) is replaced in the prelude by `desktopBearer`, and deleted once nothing uses it.

### 3.2 Migration `drizzle/0077_desktop_sessions.sql` and the schema

**Schema** (`src/server/db/schema/auth.ts:93-108`): `client: text("client", { enum: ["desktop"] })`.
- It is nullable, with no default, no index and no constraint.
- The enum exists only in TypeScript.
- `endedAccountSessions` (PLAN-phase8.md K3): `tokenHash` text primary key; `userId` uuid referencing `users.id` with `onDelete: "set null"`; `endedAt` timestamptz, not null.

**How the file is made:**
1. Run `pnpm db:generate`.
2. Edit the SQL by hand into the form below.
3. Run `pnpm exec tsx scripts/embed-migrations.ts` again, because the hash covers the comments.

**The file.** Its comment is part of the frozen hash, so it must be right the first time (P8-ATK-7):

```sql
-- Desktop sessions (docs/2.0/decisions/0006-desktop-auth.md; docs/2.0/PLAN.md, phase 8). Two additive changes.
-- 1. sessions gains client, NULL for a website session (every existing row, and every row the 1.0 code
--    writes) and 'desktop' for the desktop app's (its token starts "d1."; a website's "s1."): one nullable
--    column with no default, no constraint and no index, so the table is not rewritten and every existing
--    row reads NULL. The table's grants cover it (docs/DATABASE_PERMISSIONS.md).
-- 2. ended_desktop_sessions: rows about desktop sessions that have ended, with three columns:
--    token_hash, the SHA-256 of the session's token, as sessions stores it; user_id, the account's id,
--    which the foreign key sets to NULL when the account's row is deleted; and ended_at. Which
--    sessions get a row, and when a row is deleted, is the code's (src/server/auth/sessions.ts). Row Level
--    Security is on, and the grants follow, as for every new table (docs/DATABASE_PERMISSIONS.md).
-- The table is created first: its foreign key takes SHARE ROW EXCLUSIVE on users (writes wait, reads do
-- not). ADD COLUMN then takes ACCESS EXCLUSIVE on sessions, which every signed-in request reads. Each
-- waits at most 2 s, as 0076 does, and the setting is given back (later migrations run in the same
-- transaction). Unlike 0074 and 0076 the error is not caught: the code shipped with it names both, so if
-- a lock is not free the whole run rolls back and the next request tries again (src/server/db/migrator.ts,
-- src/server/db/client.ts). Never merged while a backup runs (D8).
-- 1.0 never names the column or the table, and refuses a "d1." token, so going back to it needs no
-- database change to run. Never drop the column or the table by hand: the ledger keeps this file's tag,
-- so a later deploy would skip this file, and sign-ins and account changes would then fail, because the
-- code names both. Removing either takes a new migration, once no server or desktop build that names it
-- runs.
DO $$
DECLARE
  previous_lock_timeout text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout', '2s', true);
  CREATE TABLE "ended_desktop_sessions" (
    "token_hash" text PRIMARY KEY NOT NULL,
    "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
    "ended_at" timestamp with time zone NOT NULL
  );
  ALTER TABLE "sessions" ADD COLUMN "client" text;
  PERFORM set_config('lock_timeout', previous_lock_timeout, true);
END $$;--> statement-breakpoint
ALTER TABLE "ended_desktop_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Closed to Supabase's Data API whatever the project's default privileges, and readable by the
-- backup role where it exists (docs/DATABASE_PERMISSIONS.md).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.ended_desktop_sessions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.ended_desktop_sessions FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'uniiverse_backup') THEN
    GRANT SELECT ON TABLE public.ended_desktop_sessions TO uniiverse_backup;
  END IF;
END $$;
```

**The choices:**
- **text, not boolean:** both checks are exact, and nothing would ever write `false`.
- **No CHECK constraint:** it would scan the table under ACCESS EXCLUSIVE.
- **No default:** 1.0's inserts write NULL, which is a web session.
- **No index:** lookups go by the unique `token_hash`.
- **No grants block for the column:** a column takes its table's privileges (0052:30-31). The new table gets Row Level Security and the grants block, from `docs/DATABASE_PERMISSIONS.md`'s "How a new table gets its grants".
- **No sync change for the column:** `sessions` is never synced (`catalogue.ts:168`). The new table goes into `NOT_REPLICATED` as `"secret"`.
- **The note's foreign key sets NULL, not CASCADE:** a deleted account keeps its notes, so its PCs still hear `account-ended`, but no account id remains.
- **A 2 s lock wait**, as 0076 (:64).
- **The error is not caught.** D8 says "an additive migration fails when the wait runs out" (register:329).

**Frozen once shipped:**
- Desktop copies apply the same file and refuse a changed hash (local-copy: `migrator.ts:54-64`).
- `docs/DATABASE_PERMISSIONS.md:63` becomes "52 tables after 0077, which adds a column and `ended_desktop_sessions`".

### 3.3 The session store: `src/server/auth/sessions.ts`

```ts
export { SESSION_TOKEN_PREFIX, DESKTOP_TOKEN_PREFIX, looksLikeSessionToken, looksLikeDesktopToken, tokenClient, type SessionClient } from "./token-shape";
/** client defaults to "web", so a forgotten option never mints a bearer. "desktop": a "d1." token and client = 'desktop'. */
export function createSession(db: Db, userId: string, options?: { client?: SessionClient; userAgent?: string | null; now?: Date }): Promise<{ token: string; expiresAt: Date }>;
/** tokenClient(token) null: no query. Otherwise today's conditions (51), plus client = 'desktop' for "d1." and client IS NULL for "s1.". */
export function findSession(db: Db, token: string, now?: Date): Promise<SessionLookup | null>;
/** Web only: the s1 shape and client IS NULL (the browser's own jar, account-jar.ts:51; the logout route). */
export function revokeSession(db: Db, token: string): Promise<void>;
/** Desktop only: the d1 shape and client = 'desktop'; ended rows too. Returns the number of rows deleted. */
export function endDesktopSession(db: Db, token: string): Promise<number>;
/** Keeps the row of a keep token of either kind (fixes 69-76); deletes the account's other rows of both kinds,
 *  noting the desktop ones (PLAN-phase8.md K3). */
export function revokeOtherSessions(db: Db, userId: string, keepToken: string | null | undefined): Promise<number>;
/** Deletes all the account's rows, noting the desktop ones (PLAN-phase8.md K3). */
export function revokeAllSessions(db: Db, userId: string): Promise<number>;
/** PLAN-phase8.md K3, inside the transaction that deactivates, deletes or erases the account: locks the users row
 *  FOR UPDATE, then deletes all its rows, noting every desktop row still there (live, or ended and not yet deleted). */
export function endAccountSessions(tx: Db, userId: string, now?: Date): Promise<number>;
/** PLAN-phase8.md K3, inside reactivateWithTemporaryPassword's transaction, after setTemporaryPassword: sets user_id
 *  to NULL on the account's notes, so every desktop token from before the reactivation keeps getting account-ended. */
export function detachEndedNotes(tx: Db, userId: string): Promise<number>;
/** True only for a "d1." token with a note whose user_id is NULL or whose account is inactive. */
export function accountEnded(db: Db, token: string): Promise<boolean>;
```

**How a note is written.** Each delete of desktop rows above (but `endDesktopSession`'s, the PC's own sign-out) is `DELETE … RETURNING`, then `INSERT INTO ended_desktop_sessions … ON CONFLICT DO NOTHING`, in the same statement or transaction, with the account's id and `ended_at = least(expires_at, created_at + 24 h)`: the end of the session's 24 hours, never the deletion's time, because a PC's hidden time starts no later than that (PLAN-phase8.md K3). Web rows are never noted.

**Unchanged:**
- `countSessions`. `deleteEndedSessions` changes only by notes (PLAN-phase8.md K3): under P8-R's recommended window it notes the ended desktop rows it deletes, and it deletes notes whose `ended_at` is more than `CHANGE_LOG_RETENTION_DAYS` ago, in bounded batches;
- `perf-probe.ts:124-145`;
- the test files that call `findSession`.

**Deleted:** `sessionUser` (`account-jar.ts:55-63`). Nothing calls it, and it is a second lookup that would skip the kind check.

### 3.4 Resolving the session, and the bearer check: `src/server/auth/session-state.ts`

```ts
export async function sessionForToken(db: Db, token: string | null | undefined, client: SessionClient): Promise<Session | null>;
// tokenClient(token) !== client: null before any query; otherwise findSession, getUser, isActive, sessionFromUser (103-109)

const webAuthState = cache(async (db: Db) => resolveWebAuthState(db)); // resolveAuthState without its desktop branch
export async function getAuthState(db: Db): Promise<AuthState> {
  if (missingProductionSetup().length > 0) return { mode: "locked", session: null };
  const desktop = desktopRequest();
  if (desktop) {
    await headers(); // throws inside "use cache" and unstable_cache, where the web's cookies() throws (headers.js:37-46)
    desktop.session ??= sessionForToken(db, desktop.token, "desktop");
    return { mode: "accounts", session: await desktop.session };
  }
  return webAuthState(db);
}
```

**What else changes:**
- The cookie branch keeps `looksLikeSessionToken` (129), so a `d1.` cookie never resolves.
- `currentSessionToken` (211-215) awaits `headers()` in its desktop branch too.
- `DesktopRequest` does not change, and `guards.ts` does not change.
- The desktop build's stub (`apps/desktop/src/platform/session-state.ts:76`) gains the unused parameter, and a throwing `signInChecked` beside its `signIn`.

**The keep fix:** with it, a password change, a finished temporary password and "sign out other devices" made from the desktop keep the desktop's own row, as the web keeps its cookie's.

### 3.5 Refusing browsers, and the proxy

**New `src/server/desktop/browser.ts`.** It imports nothing.

```ts
/** What only a browser sends: Origin (every request other than GET or HEAD, and every CORS request; the
 *  Fetch standard) or Sec-Fetch-Site (Fetch Metadata). Not Sec-Fetch-Mode: Node's fetch sends it. */
export function fromBrowser(headers: Pick<Headers, "has">): boolean; // has("origin") || has("sec-fetch-site")
```

**`src/proxy.ts`, on the settings lane's version:**
- **Right after the version gate (59-61), before `requiresAccounts` (63):** a path under `/api/desktop` from a browser gets `403 {ok:false, error:"browser"}` with `cache-control: no-store`. This applies in every mode.
- **The desktop branch (64-66) becomes:**
  - POST to exactly `/api/desktop/session` passes on;
  - every other desktop request needs `desktopBearer(authorization)`, or it gets `401 {error:"Unauthorised"}`;
  - GET and OPTIONS to `/session`, and every path beside or under it, get no exemption.
- **The cookie check (72)** calls `looksLikeSessionToken`, the same rule as today.
- **`desktopBearerShaped` (27-30) is deleted.**
- **A browser's preflight carries `Origin`,** so it gets the 403, with no `Access-Control-*` header.
- **Why this matters:** Next checks `Origin` for server actions only (next 16.4.6 `app-render/action-handler.js:434-454`), never for route handlers. Without this rule, a hostile page could make its visitors' browsers send sign-in guesses from many addresses.
- **Phase 16:** the updater's GET sends no bearer (`client-version.ts:110-118`), so phase 16 must add exactly that path shape to the proxy's no-bearer list. Phase 8 adds no exemption but sign-in's.

### 3.6 The prelude, the action call and logging

**`src/server/desktop/session-call.ts`** (images lane):
- `export type DesktopRefusal = 401 | 403 | 503`.
- `answer()` and `readBody()`/`TOO_LARGE` move here from `action-call.ts:74-109` and are exported.
- `logDesktopStop`, new:

```ts
/**
 * One line for a desktop request that stopped: the stage, the digest (errorDigest), the class names of
 * the error and of its causes, and the first code found among them. Never a message, a statement,
 * parameters, detail, a stack, a body, a header or a token.
 */
export function logDesktopStop(stage: string, error: unknown): void;
// walks error, error.cause, … (4 levels at most):
//   names: each one's constructor.name, if it matches /^[A-Za-z][A-Za-z0-9_]{0,40}$/, else "?"
//   code:  the first string `code` matching /^[A-Z0-9_]{1,32}$/ (a SQLSTATE such as 55P03, a Node or driver code)
// log("error", "desktop.stopped", { stage, digest, names, code })
```

**Why it walks the causes:**
- A failed query reaches the handler as `DrizzleQueryError` ("Error", no code), with the `PostgresError` as its cause (§2.10).
- So the line for 0077 meeting a held lock reads `names: ["DrizzleQueryError", "PostgresError"], code: "55P03"`.
- Class names are best effort, because a minified server build may rename them. The code is what identifies the failure.

**`runDesktopSessionCall`, in order:**
1. `fromBrowser`: refuse with 403.
2. `desktopBearer` is null: refuse with 401.
3. `missingProductionSetup()`: refuse with 503.
4. The rest as today (44-59). The catch at 53-57 calls `logDesktopStop(stopped, error)`. With no live session (51), the refusal is 401 `account-ended` when `accountEnded(db, bearer)`, otherwise 401 as today (PLAN-phase8.md K3).

**`src/server/desktop/action-call.ts`:**
- `refusal` (176-178) maps 403 to `{ok:false, error:"browser"}`, and the `account-ended` 401 to `{ok:false, error:"account-ended"}`.
- The lines at 188, 211 and 221 call `logDesktopStop`, with `[desktop action] <name> failed` (or `… returned what the wire cannot carry`) as the stage.
- `name` is an allowlisted export at that point (192).
- The device's answers, including the digest, are unchanged.

**The rule for every desktop route:** a 401 means exactly "no live desktop session", because the shell deletes its token on a 401. A refusal of permission, setup or input is never a 401.

**The image routes need no change.** Their `refused(status)` takes any status (images: `src/app/api/desktop/images/avatars/[userId]/route.ts:19`). They keep an empty 401, `account-ended` included: the shell never acts on a picture's 401.

### 3.7 The shared sign-in core and the locked opening: new `src/server/auth/sign-in.ts`

It is not a `"use server"` module, because every export of one becomes a callable action.

```ts
/** First x-forwarded-for entry, else x-real-ip: actions/auth.ts:34-37, moved unchanged. */
export function clientIp(headers: Pick<Headers, "get">): string | null;
/** actions/auth.ts:73's sentence, byte for byte. */
export function tooManyAttempts(waitSeconds: number): string;
export type SignedInUser = NonNullable<Awaited<ReturnType<typeof authenticate>>>;
export type SignInRefusal =
  | { ok: false; code: "throttled"; message: string; retryAfter: number }
  | { ok: false; code: "incomplete" | "credentials"; message: string };
/** actions/auth.ts:69-88, moved unchanged: the keys, the claim first, empty fields withdrawn, authenticate
 *  (withdrawn on a throw), 400 ms and explainLoginFailure on a failure, withdraw and clearFailures(keys[0]) on success. */
export function attemptSignIn(db: Db, input: { username: string; password: string; ip: string | null }): Promise<{ ok: true; user: SignedInUser } | SignInRefusal>;
/** Opens a session only if the password just checked is still the account's, and the account may still sign in. */
export function createSessionForSignIn(db: Db, user: { id: string; passwordHash: string | null }, o: { client: SessionClient; userAgent: string | null; now?: Date }): Promise<{ token: string; expiresAt: Date; session: Session } | null>;
```

**`createSessionForSignIn` is one transaction (`db.transaction`):**

1. **A locked read, by id only** (P8-ATK-2), so no secret is ever a bound value:

   ```sql
   SELECT password_hash, is_active, must_change_password, temporary_password_expires_at
     FROM users WHERE id = $1 FOR SHARE
   ```

   (Drizzle `.for("share")`.) Then, in code, null is returned unless all of these hold:
   - the row exists and `is_active`;
   - `password_hash` is not null and equals the hash `authenticate` verified;
   - it is not true that `must_change_password` is set and `temporary_password_expires_at` is at or before `now`.
2. `createSession(tx, user.id, { client, userAgent, now })`. The insert binds the token's hash, never the token, as today.
3. `getUser(tx, user.id)`, then `sessionFromUser`. A missing user throws, and so rolls back.

**What this gives:**
- **The race is closed.**
  - If a password change, a withdrawal or a deactivation commits first, the locked read waits for it, then reads the new row and refuses.
  - If the sign-in locks first, the change's UPDATE waits. The sign-in commits, and the change's revocation, a later statement, then deletes the new row.
  - The PostgreSQL 16 docs: "A shared lock blocks other transactions from performing UPDATE, DELETE, SELECT FOR UPDATE or SELECT FOR NO KEY UPDATE" (`explicit-locking.html`). In READ COMMITTED, a locking read waits for a concurrent update, then works on the updated row, and skips a deleted one (`transaction-iso.html`).
- **No orphan row.** Anything that throws inside rolls the row back.
- **No deadlock with any revocation path.**
  - The transaction holds one row lock, on the users row. Its own insert's foreign-key check asks for a weaker lock on that row, which it already holds.
  - It holds no lock on any other session row, and its new row is invisible until commit.
  - `deleteAccount` locks the old session rows, then waits for the users row. The opening never waits for those session rows. So no cycle forms, in either order.
  - If deletion commits first, the locked read finds no row: a 401. If the opening commits first, the deletion's cascade removes the new row: the next request gets a 401.
- **It lives here, not in `sessions.ts`,** which avoids an import cycle (`repositories/users.ts` imports `sessions.ts`).

**`src/server/actions/auth.ts` (step 4):**
- `loginAction` calls `attemptSignIn(db, {…, ip: clientIp(await headers())})` and returns its message on a refusal.
- `setupOwnerAction` uses `clientIp(await headers())`.
- The local `clientIp` goes.
- `tests/db/auth-actions.test.ts` and `throttle.test.ts` pass unchanged.

**The web onto the locked opening (step 4b, a separate commit):**
- A new `signInChecked(db, user: SignedInUser): Promise<string | null>` in `session-state.ts`:
  1. it throws in a desktop request;
  2. it calls `createSessionForSignIn(db, user, { client: "web", userAgent })`;
  3. on null, it changes nothing and returns null;
  4. otherwise it calls `signOutOfAll(jar)`, sets the cookies as `signIn` does (65-71), and returns the token.
- `loginAction` uses it. On null, it waits 400 ms and gives `explainLoginFailure(username)`.
- `signIn` stays for `setupOwnerAction` (123) and recovery (`recovery.ts:60`), which set the password in the same request.
- This closes for browsers the race that `verify-account.ts:132-136` documents. The job's second revocation stays, as a second guard.

### 3.8 Sign-in: `POST /api/desktop/session`

**Files:**
- `src/app/api/desktop/session/route.ts`:
  - `export const dynamic = "force-dynamic"`;
  - `export const maxDuration = 15`;
  - `POST = desktopSignIn`, `GET = desktopSessionSnapshot`.
- `src/server/desktop/session-endpoints.ts` holds the logic.

**Order of checks.** Steps 1-5 touch neither the database nor the throttle.
1. `fromBrowser`: 403 `browser`.
2. An `Authorization` or `Cookie` header: 400 `bad-request`.
   - The shell's `sign_in` sends neither (images: `server.rs:248-256`).
   - `server_request` always sends a bearer.
   - So page script cannot mint a token through `server_request`.
3. `missingProductionSetup()`: 503 `unavailable`.
4. A media type other than `application/json` (parameters allowed, any letter case): 415 `bad-request`.
5. `readBody(request, 4096)`:
   - too large: 413 `too-large`;
   - not UTF-8, not JSON, not a plain object, or `username` or `password` present but not a string: 400 `bad-request`;
   - a missing field reads as "";
   - unknown fields are ignored;
   - the parse error is dropped unlogged, because V8's message quotes the input.
6. `getAppDb()`. If it throws: 503, through `logDesktopStop`.
7. Inside `runAsDesktopRequest(null, …)`, so `signIn`, `signOut` and `clearSessionCookie` throw (`session-state.ts:64, 79, 88`), call `attemptSignIn(db, {username, password, ip: clientIp(request.headers)})`:
   - throttled: 429 `throttled`, with `message`, `retryAfter` and a `Retry-After` header (whole seconds, rounded up);
   - incomplete: 400 `incomplete`, with the web's sentence;
   - credentials: 401 `credentials`, with `explainLoginFailure(username)`.
8. `facts = desktopServerFacts()`.
9. `createSessionForSignIn(db, user, {client: "desktop", userAgent: storedDesktopAgent(ua)})`. On null: 400 ms, then the same 401 `credentials` body.
10. 200, with `Cache-Control: no-store` and `Pragma: no-cache`. Never `Set-Cookie`, never an `Access-Control-*` header.

**Errors and logs:**
- An exception in steps 6-9 answers 503 through `logDesktopStop("[desktop session] sign-in stopped", error)`.
- A refusal logs nothing.
- No audit row is written; the web writes none.

**The stored user agent:**
- `storedDesktopAgent(ua)` is `UNIIVERSE-Desktop/<version>`, rebuilt from `desktopVersion(ua)` (settings: `client-version.ts:102-108`). Otherwise it is "".
- So no free text from the client reaches the table (ADR 0006:27).

### 3.9 What the answers carry, and the contract

**Sign-in, 200:**

```json
{
  "ok": true,
  "token": "d1.<43 characters>",
  "session": { "userId": "<uuid>", "role": "<role>", "label": "<label>", "playerId": "<uuid or null>",
               "username": "<username>", "hasPassword": true, "mustChangePassword": false,
               "setupComplete": true, "capabilities": { "<capability>": true }, "avatarVersion": 0,
               "teamMember": true, "admin": false },
  "facts": { "riotConfigured": true, "publicRiotData": false, "timeZone": "<IANA zone>",
             "defaultRiotPlatform": "<platform>", "changeLogRetentionDays": 30 },
  "serverTime": "<ISO 8601>",
  "expiresAt": "<ISO 8601: 24 h after the row's created_at>"
}
```

- **`session`** is exactly `sessionFromUser`.
  - `userId` is the account id that the copy's seal and the picture folders key on (`/home/user/p7-designs/local-db-lifecycle.md:46, 410-417`).
  - The device sends a temporary password or unfinished setup to `/welcome` through the shared `needsSetup`. The server enforces the same rule.
- **`facts`** follows 7k's contract, plus `changeLogRetentionDays` (§3.12).
- **`serverTime` and `expiresAt`:** the shell passes no headers to the page, so the device cannot read `Date`. It needs both times to judge expiry and D4 #4 by the server's clock.
- **The token appears once,** at the top level, which the shell strips (images: `server.rs:268-270`).
- **No minimum version:** 7l keeps version numbers out of answers (`build-settings-and-errors.md:794`).

**Refusals:** `{ "ok": false, "error": <code>, "message"?: <the web's text>, "retryAfter"?: <seconds> }`.

| Status | error | When | message |
|---|---|---|---|
| 400 | bad-request | an Authorization or Cookie header; an unreadable body or JSON; a field that is not a string | none: the desktop words it |
| 400 | incomplete | an empty username or password | "Enter your username and your password." (`auth.ts:76`) |
| 401 | credentials | a wrong password; an unknown, inactive or passwordless account; an expired temporary password; a password changed during the sign-in | `explainLoginFailure(username)` |
| 403 | browser | `Origin` or `Sec-Fetch-Site` | none |
| 413 | too-large | a body over 4 KiB | none |
| 415 | bad-request | a media type other than JSON | none |
| 429 | throttled | the web's throttle | `tooManyAttempts(wait)`, plus `retryAfter` |
| 503 | unavailable | setup missing; the database unreachable; any unexpected error | none |

**The contract with every desktop ever released** (`build-settings-and-errors.md:200`):
- These codes and the 200's fields are only ever added to, never renamed or given another meaning.
- A desktop treats an unknown refusal code as a refusal that stores nothing and deletes nothing. It ignores fields it does not know.
- **No sign-in refusal means "delete the copy".**
  - `credentials` covers a typo and a refused account alike, on purpose (P6).
  - A later, distinct code stays possible, because codes are additive (§3.17).
  - One bearer refusal does mean it: `account-ended` on the refresh and the action call (PLAN-phase8.md K3).

### 3.10 Refresh: `GET /api/desktop/session` (`desktopSessionSnapshot`)

- It runs through `runDesktopSessionCall(request, work, refusal, "[desktop session] the snapshot stopped")`.
- **Its work, inside its own try/catch** (503 through `logDesktopStop`):
  1. `findSession(db, token)` gives the end; null gives the prelude's 401, `account-ended` included.
  2. The answer is 200 `{ok:true, session, facts, serverTime, expiresAt}`, never with the token.
- `session` is the one the prelude resolved.
- **Its refusals** are the action call's: 401 `signed-out` or `account-ended`, 403 `browser`, 503 `unavailable`. The proxy adds 426 `outdated`, because this path is gated.
- `expiresAt` never moves: there is no renewal (D1).
- **Why it exists:**
  - The token outlives a restart, but the snapshot is sent only at sign-in.
  - PLAN §8:412 asks for the server's snapshot, "refreshed … cleared when the server refuses the session".
  - It is also how a device learns a new `changeLogRetentionDays`.

### 3.11 Sign-out: `POST /api/desktop/session/end` (`desktopSignOut`)

**File:** `src/app/api/desktop/session/end/route.ts`.

**Order:**
1. `fromBrowser`: 403.
2. `desktopBearer` is null: 401 `signed-out`.
3. `missingProductionSetup()`: 503.
4. `getAppDb()`, then `endDesktopSession(db, token)`. A throw gives 503, logged.
5. 200 `{ok:true}`, whether or not a row matched.

**Properties:**
- It reads no body, never calls `getAuthState` and touches no cookie.
- An expired row is deleted too.
- A web row never matches.
- It is exempt from the version gate (settings: `client-version.ts:121`).
- **It is idempotent.** That is what lets the shell retry a sign-out that did not reach the server (§3.16), which the notice's "Signing out deletes it at once" needs (`privacy/page.tsx:30`).

### 3.12 Server facts: one new field

- **New constant:** `src/sync/protocol.ts` (shared by the server and the desktop) gains `export const CHANGE_LOG_RETENTION_DAYS = 30`, documented as "how long the server keeps its change log; a device away longer starts again from a snapshot (SYNC.md §5, §14)".
- **Settings: `src/server/desktop/server-facts.ts`:**
  - `DesktopServerFacts` gains `changeLogRetentionDays: number`, documented "the days the server keeps its change log (D4 #4)";
  - `desktopServerFacts()` returns `CHANGE_LOG_RETENTION_DAYS`.
- **Settings: `apps/desktop/src/platform/server-facts.ts`:** `readServerFacts` reads it as optional: an integer from 1 to 3650, otherwise absent. `TakesServerFacts` still holds.
- **Phase 9's duty:** its daily pruning must call `pruneLog(db, before)` with `before = now − CHANGE_LOG_RETENTION_DAYS days`, and test that. Until the first member release (phase 18), the value may change freely.
- **The device:**
  - it keeps the latest value it received, beside the copy;
  - it falls back to the compiled constant when it has none;
  - it applies D4 #4 at start (§3.17).

### 3.13 Revocation after phase 8

| Event | Code | Desktop sessions |
|---|---|---|
| Password change on the web | `actions/users.ts:276-277` | all end |
| Password change on the desktop | the same action, through the action call; `currentSessionToken` is the bearer | this one stays (keep fix); all others end |
| A permanent password after a temporary one | `auth.ts:170-171` | the same |
| "Sign out other devices" | `actions/account.ts:145-147` | all but the caller's |
| Admin reset, creation | `account-admin.ts:349, 104`, then `users.ts:227` | all |
| Reactivation with a new temporary password | `account-admin.ts:209-223` (219), then `users.ts:227` | none left to end; its notes lose the account's id, so every PC with a token from before is answered `account-ended` (PLAN-phase8.md K3) |
| Plain reactivation (the same password) | `account-admin.ts:187-200` | none left to end; its notes stay, so their tokens are answered `signed-out` again (P8-R) |
| A temporary password withdrawn | `account-admin.ts:363-382` (379) | all |
| Deactivation | `account-admin.ts:198`, `users.ts:206`, plus `isActive` read on every request | all, noted and answered `account-ended` (PLAN-phase8.md K3); refused at once even if a row survived |
| Deletion | `account-admin.ts:237-239`, `privacy/erasure.ts:682`, and the foreign key's cascade | all, noted and answered `account-ended` (PLAN-phase8.md K3); a sign-in racing it is refused or noted (§3.7) |
| Admin "sign out everywhere" | `member-admin.ts:69` | all |
| Owner recovery; the verify-account job | `recovery.ts:75`; `verify-account.ts:127, 136, 166` | all |
| Sign-out on the web | the logout route and `logoutAction`: the browser's own jar | none: another device (ADR 0006:17, 31) |
| Sign-out on the desktop | `/session/end`, retried until it reaches the server | this one |
| Expiry | `findSession`'s two time conditions | refused; deleted 7 days later (`sessions.ts:79-95`), and noted then under P8-R's recommended window |
| Password changed during a sign-in | `createSessionForSignIn` | never opened |

Every desktop row deleted here, but by the desktop's own sign-out, is noted in `ended_desktop_sessions` (PLAN-phase8.md K3). A noted token is answered `account-ended` only while its account is inactive, or once its note has no account; otherwise `signed-out`.

### 3.14 The password-change attempt limit (PLAN §8:414)

In `changeOwnPasswordAction` (`src/server/actions/users.ts:263-284`), when the account has a password:
- **Before the check at 274:** `claimAttempt(db, [throttleKey(user.username, ip), throttleKey("*", ip)])`, with `ip = clientIp(await headers())`.
- **Refused:** `{ok:false, error: tooManyAttempts(wait)}`.
- **Wrong:** the claim's rows stay, 400 ms pass, and today's error follows.
- **Right:** the claim is withdrawn, and `clearFailures(keys[0])`.

There is one budget per account and address, shared with sign-in, on both clients. This changes the web too, so it is a D8 line.

### 3.15 Logging

- **`src/server/observability/log.ts:10`:** in `SECRET_VALUE`, `s1\.` becomes `[sd]1\.`. `log.test.ts` gains a `d1.` case.
- **The session handlers** log nothing on a refusal. Every failure goes through `logDesktopStop`.
- **The prelude and the action call** go through `logDesktopStop` (§3.6).
- **On the web,** an action's uncaught database error is printed by Next's error handler, message and parameters included (`create-error-handler.js:63-125`). That is 1.0's behaviour, outside phase 8. It is proposed as a PLAN §8 row (§9, P8-ATK-2).

### 3.16 What the shell must do (the desktop design builds it; the server's guarantees assume it)

1. **Compare before deleting on a 401.** `request()` deletes whatever token is stored (images: `server.rs:303-306`).
   - It must delete only if the stored token is still the one it sent.
   - `TokenStore` gains a `delete_if(sent)` that reads, compares and deletes under one process-wide mutex, shared with `set` (`images.md:250`).
2. **`server_request` and the session paths.**
   - It refuses POST `/api/desktop/session` and every method to `/api/desktop/session/end`; `sign_in` and `sign_out` own those.
   - It allows GET `/api/desktop/session`, the refresh.
3. **The pending end** (P8-ATK-4).
   - At sign-out, the shell first moves the token into a second entry: service `UNIIVERSE`, account `desktop-session-end@<host>`, Local persistence.
   - It then deletes the main entry, so the app shows signed out at once, and sends `/session/end` with the moved token.
   - It deletes the second entry on a 200 or a 401, and keeps it otherwise: offline, a timeout or a 5xx.
   - At each start, and before any `sign_in`, it retries a kept entry first.
   - That entry is never used for anything else, and nothing reads it but the shell.
4. **Sign out before signing in** when a token is stored. The old token goes through the pending end.
5. **Make `sign_in` single-flight.** One mutex, so a command delivered twice (PLAN §8:415) never leaves an extra row.
6. **Copy no web-view headers upstream** on image fetches. An `Origin` there would be refused (R3 on Windows shows it).
7. **The system proxy is on** (§2.8), and TLS trusts the Windows store.
   - On a managed PC, a TLS-inspecting proxy whose root the PC trusts can read the bearer, as it can for any program there.
   - Keeping the proxy, which managed networks often require, or adding `.no_proxy()`, is the desktop design's decision. Either way, phase 7's note is corrected.

### 3.17 The copy-deletion contract (ADR 0006:33, amended; D4 #4)

**Amended by PLAN-phase8.md K3.** The server signals one deletion: `account-ended`, to a desktop token whose own account was deactivated, deleted or erased since, or reactivated with a new temporary password, and the device then removes that member's folder at once (case 4). A refused sign-in still never deletes, pending P8-R. The amendment quoted below was this design's first text; the P8-R record (PLAN-phase8.md §5) replaces it with the text that matches the owner's answer, `account-ended` included.

**The server signals no other deletion.** The device deletes the copy, through `deleteCopy` (local-copy: `apps/desktop/src/platform/copy-files.ts:205-232`), only:
1. at sign-out (ADR 0006:31), after offering pending changes;
2. when a sign-in answers 200 with a `session.userId` that differs from the seal's account (ADR 0006:33, first clause);
3. at start, before anything is shown, when the copy has been hidden longer than the stored `changeLogRetentionDays` (D4 #4).
   - "Hidden since" is the session's end, judged as for hiding: the earlier of `expiresAt` by the device's clock and receipt plus (`expiresAt` − `serverTime`).
   - The desktop design owns the details.
4. on a 401 `account-ended` for the token it sent (PLAN-phase8.md K3).

It never deletes on any other 401, on a 429, or on an unknown code.

**The amendment as first proposed** (superseded by the P8-R record, PLAN-phase8.md §5, which takes the next free number once the owner answers P8-R; 0020, 0021 and 0022 are taken or reserved):

> "After expiry the app asks for a new sign-in. While no session is live, the copy stays on disk but is not shown. At the next sign-in it is deleted first if a different member signs in. The copy of an account the server no longer accepts (deactivated or deleted) is deleted by ADR 0019's D4 #4, once hidden longer than the server keeps its change log, or by a different member's sign-in, whichever comes first. A refused sign-in never deletes the copy, because the server cannot tell a refused account from a mistyped password without telling a guesser which passwords are right."

The record explains why ADR 0006's own clause cannot be built as written, without lowering the sign-in's agreed security:
- **Deactivated accounts:** a distinct answer for one, given only for the right password, would let anyone who can reach the endpoint test that account's password. A plain reactivation keeps the same password (`account-admin.ts:186`), so a found password would work again. And ADR 0006:26 asks for the web's checks, which give no such answer.
- **Deleted accounts:** these cannot be told from unknown usernames without saying which usernames exist.

Section 7 says who decides it.

### 3.18 The Windows harness and checks

**New `apps/desktop/scripts/local-server.mjs`:**

```js
export async function startLocalServer({ databaseUrl, port, host = "127.0.0.1", record = null })
  // → { origin, output(): string, stop(): Promise<void>, restart(): Promise<void> }
export async function hashPasswordLikeTheApp(password) // scrypt$16384$<salt>$<key>: 16-byte salt, 64-byte key, NFKC (password.ts:8-16)
export async function createSyntheticMember(sql, { role = "player" } = {})
  // → { id, username, password }: a random password per run, never printed
```

- **Start:** `spawn(process.execPath, [<next/dist/bin/next>, "start", "-H", host, "-p", port], { windowsHide: true })`, with server-check's environment (`server-check.mjs:82-92`).
  - There is no shell and no `.cmd` file: Node's docs say a `.cmd` file needs a shell.
  - It is `detached` only off Windows.
- **Stop:** `taskkill /pid <pid> /T /F` on Windows (as `native-check.mjs:480-486`), the process group elsewhere, then a wait for exit.
- **No app code and no tsx.** The member and the session rows are written with SQL, the hash with `node:crypto`.
- **Output:** the server's output is kept for the leak search.
- **`record`:** a pass-through proxy on the build's origin (`127.0.0.1:3000`), in front of `next start` on another port.
  - It records only the method, the path without its query, the request and response header names, and the status.
  - It adds no header. In particular it adds no `X-Forwarded-For` (P8-ATK-6).

**`apps/desktop/scripts/server-check.mjs`:**
- It moves onto the harness, which replaces its POSIX-only start and stop (78-93, 141).
- Every check sends its own `x-forwarded-for` from 198.51.100.0/24, because `next start` keeps one the client sends (`base-server.js:604`).
- The throttle checks run last (P8-ATK-6).
- It runs on Windows by dispatch, and on Linux by hand in the dev container (PostgreSQL 16).

| # | Step | Check |
|---|---|---|
| S1 | 1 | Phase 7's checks: the action call through the proxy, the images, the 426 |
| S2 | 2 | The server applied 0077: `sessions.client` is nullable text, and the ledger records 0077 once |
| S3 | 3 | An `s1.` bearer gets 401 at the proxy; a seeded `d1.` desktop row is accepted; a `d1.` token whose row has `client IS NULL` gets 401; a `d1.` cookie is sent to `/login` |
| S4 | 3, 5 | `Origin` (cross-site, same-site, `null`) and `Sec-Fetch-Site` get 403 on the action call, an image route, and (from step 5) the session paths; `sec-fetch-mode` alone passes; OPTIONS with `Origin` gets 403 with no `access-control-*` header |
| S5 | 3 | "Sign out other devices" through the action call keeps the caller's desktop row, and deletes a second desktop row and a web row (counted by `client`) |
| S6 | 5 | Sign-in 200: the documented keys; the token's shape; no `Set-Cookie`; no-store and Pragma; the row has `client = 'desktop'` and a normalised agent; `expiresAt − serverTime` is 24 h ± 1 s |
| S7 | 5 | Refusals: a wrong password gets 401 `credentials`; `Authorization` or `Cookie` gets 400; `text/plain` gets 415; over 4 KiB gets 413; bad JSON gets 400. None writes an `auth_failures` row except the wrong password |
| S8 | 5 | The refresh: 200 without a token; an outdated agent signs in, but its GET gets 426 |
| S9 | 5 | Sign-out: 200, then the bearer gets 401; a repeat gets 200 |
| S10 | 6 | A password change through the action call with session A keeps A, and ends desktop session B and the web row |
| S11 | 6 | Deactivation through SQL: the bearer gets 401 at once |
| S12 | every step | The server's output holds no token, no password and no synthetic username |
| S13 | 5, last | The throttle: 8 wrong sign-ins from one address, then the 9th gets 429 with `Retry-After`; the right password still gets 429 |
| S14 | 6, last | The password-change limit: 4 wrong sign-ins and 4 wrong current passwords from one address, then the 9th attempt on either entrance is refused |

**`apps/desktop/scripts/native-check.mjs --real`** (new mode; the stub mode stays for pull requests):
- It starts `local-server.mjs` with `record`, creates a synthetic member, and drives the real shell against it.
- In stub mode, the synthetic server's sign-in answer (495-526) takes the real shape:
  - `{ok, token, session, facts, serverTime, expiresAt}`, and `/session/end` answers 200 for any bearer;
  - the check at 1225-1235 reads `body.session.username`.

| # | Check (all on Windows; R10 Windows only) |
|---|---|
| R1 | Sign-in through the page's form and `sign_in`: the page gets the 200 without the token; the snapshot's username equals the member's (compared, never printed) |
| R2 | No file in the app's data folder or the WebView2 profile matches `d1\.[A-Za-z0-9_-]{43}`; localStorage, sessionStorage, IndexedDB names and `document.cookie` hold none; the server's output holds none |
| R3 | From the recording: sign-in carries no `Authorization` and no `Cookie`; desktop requests carry `Authorization`, and requests outside `/api/desktop` do not; no request carries `Origin`, `Sec-Fetch-*` or `Cookie`; no path holds a token; no answer sets a cookie |
| R4 | The refresh through `server_request`: 200 without the token. Once the shell change lands, `server_request` refuses POST `/api/desktop/session` and `/session/end` without sending anything |
| R5 | A wrong password: the generic sentence, and nothing stored (Credential Manager count unchanged) |
| R7 | A second desktop session (the check signs in with `fetch`) changes the password through the action call: the app's next `server_request` gets 401, the token is gone, and the page shows signed out |
| R8 | `created_at` moved back 24 h through SQL: 401, and the token is gone |
| R9 | Sign-out: the row and the token are gone, and the folder scan is clean. This is the server's half of D4 #5; the desktop design adds the copy's and the pictures' folders |
| R10 | Credential Manager entries for the server's host (counted through the check's Win32 helper, never read): 1 after sign-in, 0 after sign-out |
| R11 | With the shell's pending end: the server stopped at sign-out leaves the main entry gone, the pending entry present, and the page signed out; after the server and the app restart, the recording shows `/session/end` with a bearer, the entries count 0, and the row is gone |
| R6 | Last, after `DELETE FROM auth_failures` through the check's SQL connection: 8 wrong sign-ins, then the 9th shows the throttle sentence and the retry time |

**Workflow steps** (`.github/workflows/desktop.yml`, Windows job, after the existing native check):
- **The steps:**
  1. `Set-Service postgresql-x64-17 -StartupType Manual; Start-Service postgresql-x64-17`.
  2. `CHECK_DATABASE_URL` pointing at it, with the image's documented user (readme 187-197).
  3. `pnpm build`.
  4. `node --no-warnings apps/desktop/scripts/server-check.mjs`, with a step limit of 15 min.
  5. `node scripts/native-check.mjs --real …`, with a step limit of 15 min.
- **When they run:** each step carries `if: github.event_name == 'workflow_dispatch' && !cancelled() && <its prerequisites>`. That is D7's "on demand" (ADR 0019:81-89; register:300).
- **The workflow test:**
  - `desktop-workflow.test.ts` asserts that every step running `pnpm build`, `server-check` or `--real` carries the dispatch condition;
  - `next.config.ts` stays in `NOT_INPUTS` (94), with its reason reworded as "read only by the dispatch-only steps".
  - The two triggers, the job limit of 75 and the 15-minute native check limit do not change.
- **How a run starts:** `gh workflow run desktop.yml --ref <branch>`, or the REST dispatch (register:276).
- **Before pushing:** run `actionlint` (`CLAUDE.md:67`).
- **Cost:** standard runners are free on a public repository.
- **Time:** about 19 min today (register, run 4), plus an estimated 15 min (not measured).

**What this proves:**
- **Tested on Windows:** WebView2, Credential Manager, reqwest under the runner's network settings, and the real endpoints of a production build.
- **Tested in an isolated environment:** server-check against `next start`, with its own database and synthetic data. That is PLAN §1:34's definition, through D7's local harness, and TESTING.md:42's requirement for authentication.

**What it does not prove:**
- PostgreSQL 16 claims come from CI and the dev container, because the runner has 17.
- Nothing here speaks for Vercel's headers, TLS or Supabase. Those wait for D8.

### 3.19 Files

**New:**
- **Server and routes:**
  - `src/server/auth/token-shape.ts`
  - `src/server/desktop/browser.ts`
  - `src/server/auth/sign-in.ts`
  - `src/server/desktop/session-endpoints.ts`
  - `src/app/api/desktop/session/route.ts`
  - `src/app/api/desktop/session/end/route.ts`
- **The migration:** `drizzle/0077_desktop_sessions.sql`, `drizzle/meta/0077_snapshot.json`, the journal entry, and the regenerated `src/server/db/migrations.generated.ts`.
- **Script:** `apps/desktop/scripts/local-server.mjs`.
- **Tests:**
  - in `tests/db`: `desktop-sign-in.test.ts`, `desktop-revocation.test.ts`, `desktop-sessions-migration.test.ts`, `desktop-session-cache.test.ts`;
  - `src/app/desktop-routes.test.ts`;
  - `src/server/auth/token-shape.test.ts`;
  - `src/server/desktop/browser.test.ts`;
  - `src/server/desktop/session-endpoints.test.ts`.

**Changed:**
- **Server:**
  - `src/server/db/schema/auth.ts`
  - `src/server/auth/sessions.ts`, `session-state.ts`, `account-jar.ts`
  - `src/server/actions/auth.ts`, `users.ts`
  - `src/server/desktop/session-call.ts`, `action-call.ts`, `server-facts.ts`
  - `src/sync/protocol.ts`
  - `src/proxy.ts`
  - `src/server/observability/log.ts`
- **Desktop and workflow:**
  - `apps/desktop/src/platform/session-state.ts`, `server-facts.ts`
  - `apps/desktop/scripts/server-check.mjs`, `native-check.mjs`, `desktop-workflow.test.ts`
  - `.github/workflows/desktop.yml`
- **Tests:**
  - `src/proxy.test.ts`, `log.test.ts`;
  - in `tests/db`: `desktop-session`, `desktop-actions`, `desktop-action-client`, `desktop-images`, `session-cleanup`, `data-api-grants`, `auth-actions`, `restore-owner`;
  - the tag lists of §2.9.
- **Documents:**
  - `docs/DATABASE_PERMISSIONS.md`
  - `docs/2.0/decisions/0006-desktop-auth.md`, plus the new amendment record
  - `docs/2.0/PLAN.md`, `TESTING.md`, `DECISION_REGISTER.md`

### 3.20 Risks

1. **A backup or a long transaction at deploy time.** `pg_dump`'s share lock makes the ALTER fail after 2 s, every pending migration rolls back, and requests fail until the lock frees. D8's gate (no backup running when a migration merges) is mandatory.
2. **ACCESS EXCLUSIVE is held until the migrator's single transaction commits**, so through any later migration in the same run. Phase 9 must not backfill inside a migration. If the D7 timing is slow, renumber 0077 to run last; that is possible until the first member release.
3. **Drizzle names every column in an insert.** Tools and tests that create sessions on databases older than 0077 break (`restore-owner`). Production migrates before its first query.
4. **Frozen contracts:** 0077's hash, and the session answers. Fields and codes may only be added.
5. **Gaps the server cannot close (§3.16):** the late 401, a command delivered twice, copied headers, an offline sign-out.
6. **The system proxy and the Windows root store (§3.16.7).**
7. **`X-Forwarded-For` can be spoofed under `next start`.** Vercel sets it. So throttle results from the harness say nothing about production.
8. **The snapshot is stale between refreshes, until phase 9.** It affects what the device shows; the server decides every write.
9. **Active CPU:** each successful sign-in costs one scrypt verify, as on the web.
10. **The `headers()` probe relies on Next throwing inside cache scopes.** Re-check it at each Next upgrade.
11. **The shared budget:** desktop typos count against the web from the same address, and the password-change limit changes the web. Both are intended, and both are D8 lines.
12. **The Windows job gets longer by hand** (a Next build), and its PostgreSQL is 17.
13. **`changeLogRetentionDays` is a promise phase 9 must keep.** If phase 9 prunes sooner, a copy within the stored value would need a full resync, not a deletion; that wastes a download, but loses nothing. Phase 9's pruning test closes it.
14. **The amendment of ADR 0006:33 is the main session's decision** (§7). Until it is recorded, the desktop design must not build any deletion on a refusal.

## 4. Security properties

Where tests run:
- "CI" is `.github/workflows/ci.yml` (`postgres:16` :159, `tests/db` :182, `TEST_DATABASE_URL` :184), plus local runs on PostgreSQL 16 and PGlite.
- "Windows" means a dispatched Desktop run: S# is a server-check check, R# a native check in real mode.

| # | Property | Enforced by | Test | On Windows |
|---|---|---|---|---|
| P1 | Tokens cannot be guessed and are never stored in clear | 32 random bytes; SHA-256 only | 1,000 distinct tokens of the exact shape; the row never holds the token (CI) | S6 shape |
| P2 | The two kinds never overlap | the shape rule before any query; the `client` filter; the proxy | proxy and route tests in both directions; hand-made mismatched rows refused both ways (CI) | S3 |
| P3 | 24 hours, absolute (D1) | `findSession`'s two time conditions; no renewal | refused at 24 h by `created_at` alone and by `expires_at` alone, accepted 1 s before; the refresh leaves `expiresAt` unchanged (CI) | R8 |
| P4 | The server decides every request | the prelude and the shared guards; the row and `isActive` read per request | deactivate between two calls, and the second gets 401; remove a right, and the next action is refused, not with 401; the refresh shows the new rights (CI) | S11 |
| P5 | The web's check and throttle, shared | `attemptSignIn` | the existing suites unchanged; the shared budget across entrances; a burst of 20 parallel wrong attempts checks at most 8 passwords (CI, PostgreSQL only) | S13, S14 |
| P6 | Refusals cannot be told apart, and no sign-in refusal is a deletion signal (`account-ended`: PLAN-phase8.md K3) | stand-in verify, 400 ms, one message; §3.9's contract | wrong password, unknown, inactive, passwordless and expired-temporary accounts, and a password changed mid-sign-in, give an identical status, body and headers (CI). The desktop design adds that no refusal deletes the copy | S7 (wrong password) |
| P7 | Revocation is complete and free of races | §3.13; `createSessionForSignIn` | one test per row of §3.13 (CI). On two connections, both orders, PostgreSQL only: password change, temporary password withdrawn, deactivation, deletion. Deterministic on both engines: verify, then change, then the opening returns null | S10, S11, R7 |
| P8 | Browsers refused; no cookies | `fromBrowser` in three places; JSON only; no CORS; `runAsDesktopRequest(null)`; static ban | 403 for `Origin` (including `null`) and `Sec-Fetch-Site`; a Node-style request passes; no cookie-jar reads; no `Set-Cookie` (CI) | S4, R3 |
| P9 | The token appears once, and never in logs, URLs or the web view | top level only; `Authorization` refused at sign-in; redaction | no `d1.`-shaped string in any other answer; a bearer at sign-in gives 400 and no row; `?token=` alone gives 401; console spies (CI) | R2, R3, S12 |
| P10 | Fails closed, with no orphan row | catch-all 503; the row written inside the transaction that builds the snapshot | a closed database gives 503 and no row; `desktopServerFacts` throwing gives 503 and no row; `getUser` made to throw after the INSERT (a `vi.mock` partial of the users repository) gives 503 and no row for the account; every 503 keeps the token (CI) | none (CI only) |
| P11 | Requests are bounded | 4 KiB, strict UTF-8 and JSON | unit tests | S7 |
| P12 | Desktop sessions resolve only in request scope | outside `cache()`; the `headers()` probe; `runAsDesktopRequest` only in `session-call.ts` and `session-endpoints.ts` | a memoising `cache` mock; a throwing `headers` mock; a static test of callers (CI) | none (CI only) |
| P13 | Every desktop route protects itself | the prelude, or one of the three session functions | static test `src/app/desktop-routes.test.ts` (CI) | none (CI only) |
| P14 | 401 means only "no live session" | the prelude's rule | permission and setup refusals through the action call are not 401 (CI) | R7 (the token goes only on 401) |
| P15 | Guessing through a password change is limited | §3.14 | web and desktop, the shared budget (CI) | S14 |
| P16 | Logs carry no values | `logDesktopStop`; `[sd]1\.` redaction | a real driver failure (0077 against a held lock, PostgreSQL only) passed through `logDesktopStop` writes `55P03` and the two class names, and no "params", "Failed query" or SQL; an action that throws a database error logs no parameter (CI) | S12 |
| P17 | The migration is additive, fails cleanly and needs no schema change to go back | 0077 | the migration tests below (CI; the lock test PostgreSQL only) | S2 |
| P18 | Sign-out ends the server session, even after an offline sign-out | idempotent `/session/end`; the shell's pending end | a repeat end gives 200; an expired row is deleted; a web row stays (CI) | R9, R11 |
| P19 | The real shell works with the real server | the native check's real mode | R1-R11 | yes |

**Migration tests** (`tests/db/desktop-sessions-migration.test.ts`), modelled on `retire-match-prep.test.ts:56-93`, on both engines unless marked:
- A session inserted at 0076 with 1.0's column list reads NULL after 0077. It works as a web session and never as a bearer.
- `pg_relation_filenode('sessions')` is unchanged, so the table was not rewritten (PostgreSQL only).
- 1.0's INSERT, SELECT and DELETE statements still run.
- The column is text, nullable, with no default, index, constraint or trigger.
- The ledger records 0077 once.
- The lock wait is given back inside `SET LOCAL lock_timeout = '7s'`.
- **PostgreSQL only:**
  - another connection holds `BEGIN; SELECT count(*) FROM sessions`;
  - a session read queued behind the ALTER waits under 3 s;
  - the run rejects with 55P03 within about 4 s, nothing is recorded, and the column is absent;
  - that rejection, passed through `logDesktopStop`, gives the line of P16;
  - after ROLLBACK, the run applies 0077.

## 5. Steps, in order

**At every step:**
- `pnpm verify`;
- `tests/db` locally on PostgreSQL 16 and on PGlite;
- the desktop's typecheck and unit tests;
- `cargo` checks where the shell changes;
- one commit, then one dispatched Desktop run on the lane branch. Runs are not looped (`CLAUDE.md` §5).

The levels named are targets. None is reached yet.

0. **Start after phase 7 merges.**
   - Phase 8 edits files that lanes own: `proxy.ts`, `client-version.ts` and `server-facts.ts` (settings); `session-call.ts`, `action-call.ts` and `server.rs` (images); `desktop.yml`, `server-check.mjs`, `native-check.mjs` and the workflow test (windows-ci); the migrator and the tag lists (local-copy).
1. **The Windows harness, with no phase 8 behaviour.**
   - **Files:** `local-server.mjs`; `server-check.mjs` on it, with an address per check; the dispatch-only steps; the workflow test's assertion.
   - **Tests:** the workflow test.
   - **Windows:** S1 (phase 7's server checks) against `next start` on PostgreSQL 17. Any Windows-only failure of `next build` is fixed here; it is a harness problem, not a production one.
   - **Level:** Tested on Windows for the harness and phase 7's server checks; Tested in an isolated environment, by hand in the dev container.
2. **Migration 0077 and the schema (§3.2).**
   - **Files:** the migration, its snapshot and journal, `migrations.generated.ts`, `schema/auth.ts`, `DATABASE_PERMISSIONS.md`.
   - **Tests:**
     - the migration test, and the grants test (the backup role can SELECT `sessions.client`; `anon` and `authenticated` cannot);
     - every tag list of §2.9, with retire-match-prep's ten assertions becoming `[TAG, ...AFTER]`;
     - `restore-owner.test.ts:59-60, 169` writing their sessions with SQL and 1.0's column list.
   - **Windows:** S2. As a side effect, the existing specs and native check apply 0077 to the PGlite copy in WebView2.
   - **Level:** Tested locally, then in CI.
3. **Token kinds, the store, resolution, the proxy, browser refusal, the prelude and logging (§3.1, 3.3-3.6, 3.15).**
   - **Tests:**
     - `token-shape`, `browser`, `proxy` (both kinds, both modes, the 403s, a `d1.` cookie, the 426 on the GET only);
     - `desktop-session`: the parity block gets one web and one desktop session per account, deep-equal; line 226 becomes the keep-fix test;
     - `desktop-actions`, `desktop-action-client` and `desktop-images` with `createSession(…, {client: "desktop"})`;
     - `session-cleanup`; the cache test (P12); the static route test (P13); `log.test.ts`; the `logDesktopStop` cases of P16.
   - **Windows:** S3, S4 and S5. Desktop rows are seeded with SQL until step 5.
   - **Level:** Tested locally, in CI, and on Windows for S3-S5.
4. **The shared core and the locked opening (§3.7), and the password-change limit (§3.14).**
   - **Tests:**
     - `auth-actions` and `throttle` pass unchanged;
     - the race tests of P7, including deletion; the failure injected after the INSERT (P10); P15.
   - **4b, a separate commit:** `signInChecked`, with the web's two-connection race test. It can be dropped without touching the desktop.
   - **Windows:** S1-S5 again, as a regression run. There is no new HTTP surface.
   - **Level:** Tested locally, then in CI.
5. **The endpoints and the new fact (§3.8-3.12).**
   - **Files:** `session-endpoints.ts`, both routes, `protocol.ts`, `server-facts.ts` on both sides.
   - **Tests:** `desktop-sign-in.test.ts`, with each test sending its own `x-forwarded-for` and cookie jars counted as in `desktop-actions.test.ts:30-43`. It covers:
     - success: the keys; `session` deep-equal to `sessionForToken(…, "desktop")` and to the web's; `facts` with five fields; 24 h; the headers; the row; zero cookie reads;
     - each refusal of §3.9, before any `auth_failures` or session row where stated;
     - the throttle; inactive accounts; temporary passwords (an unexpired one gives 200 with `mustChangePassword`, and ordinary actions then get the setup refusal); unfinished setup;
     - bearer refusal: expired at the boundary, revoked, deactivated, and malformed (no header, `Bearer abc`, the wrong scheme case, over 512 characters, a web token, mismatched rows), each on the action call, an image route and the GET;
     - the refresh; sign-out; no leaks.
   - **Also:** `session-endpoints.test.ts`; the native check's stub shape; server-check signing in through the endpoint.
   - **Windows:** S4 on the session paths, S6-S9, S12, then S13 last; R1-R10, with R6 last.
   - **Level:** Tested in CI; Tested on Windows. This is the first end-to-end sign-in on Windows.
6. **The revocation suite (§3.13).**
   - **Tests:** `desktop-revocation.test.ts`: one test per row, on both engines, asserting by the row's hash, because a lookup of the wrong kind proves nothing. It includes "a web sign-out leaves desktop sessions alone".
   - **Windows:** S10, S11, then S14 last.
   - **Level:** Tested in CI; Tested on Windows.
7. **Documents, review and the final run.**
   - **Documents:**
     - ADR 0006: an implementation note (`d1.`, `client`, the endpoints);
     - the new record amending ADR 0006:33 (§3.17);
     - PLAN §8: rows 413, 414 and 416 closed; the server's parts of 412 and 417 noted; 415's sign-in part moved to the shell's single-flight, with the call id left to phase 12;
     - a new PLAN §8 row for the web's uncaught action errors (§3.15);
     - TESTING.md: row 25 adds "Windows, by dispatch, PostgreSQL 17"; row 42 names server-check and the real mode; row 43 counts one web and one desktop session per account; a new row for the real mode;
     - D8's list and Q1a's lines (§7).
   - **Review:** several reviewers (`CLAUDE.md` §8: security, authentication and permissions). Each finding is fixed with a regression test, then one final dispatched run.
   - **The shell's items of §3.16** land with the desktop design's steps. R4's refusal part and R11 run once they do.

**Phase 8's exit, mapped:**
- the PostgreSQL 16 tests: steps 2-6;
- the native check against the real endpoints on a local server: step 5, on Windows;
- the reviewers' findings: step 7.

Nothing reaches production in phase 8 (D8).

## 6. What phase 7 must deliver first, and what phase 8 changes in it

| Phase 7 part | State (lane head) | Phase 8 needs | Phase 8 changes |
|---|---|---|---|
| 7l, the version gate | built (settings 6bfbba5) | the gate before the desktop rules; POST `/session` and `/session/end` exempt; GET `/session` gated | nothing; the proxy's new rules go after it |
| 7k parts 2-3, the server's facts | built (settings, commits 71a8401 and c121955) | `desktopServerFacts()`; `readServerFacts` | adds `changeLogRetentionDays` on both sides (§3.12) |
| 7p and 7q, images: the prelude, the action call, `sign_in` and `sign_out` with the images state | built (images c2274a8; `commands.rs:61, 80, 94`) | `runDesktopSessionCall`, `answer`, `readBody`; the shell's session commands | the prelude's 403, `desktopBearer` and `logDesktopStop`; the action call's three log lines; the shell items of §3.16 (compare-and-delete, the session paths in `server_request`, the pending end, sign-out before sign-in, single-flight `sign_in`, no copied headers, the proxy note) |
| D5 workflow, native check (Win32), server-check | built (windows-ci 054077f) | the Windows job, its Win32 helper, the stub server | the dispatch-only steps; the real mode; the portable harness; the stub's answer shape |
| 7m, the shared migrator | built (local-copy) | the copy refuses changed hashes (`migrator.ts:54-64`) | 0077 is frozen once shipped |
| 7n, the copy's files, seal and `deleteCopy` | built (local-copy df644db: `copy-files.ts` `Seal` 47-60, `deleteCopy` 205-232, "phase 8's sign-out and change of member") | `deleteCopy`'s contract | the desktop design adds `account` (= `session.userId`) to the seal (`local-db-lifecycle.md:46`), and keeps the session's end, the server-time offset and `changeLogRetentionDays` where the start can read them before anything is shown. The server only supplies the values |
| 7o, the orchestrator | planned (`/home/user/p7-designs/PLAN-phase7.md`) | where deletion runs at start and at sign-in | none on the server; the desktop design hooks the three deletion triggers of §3.17 into it |
| 7j, the test shell | the e2e stand-in `__TAURI_INTERNALS__` makes no server calls | nothing | its stub sign-in answer takes the real shape when the desktop design uses the fields |
| Release build, the single version source | built (release-build 2c9aa8f) | `CARGO_PKG_VERSION` equals the app's version, so the stored agent is the app's version (ADR 0006:27) | nothing |
| Window shell | built | nothing | nothing |

**Corrections to phase 7's notes:**
- the system proxy is on (§2.8);
- Windows runs are dispatches or ready pull requests, not pushes;
- 7k part 2 is built.

## 7. Questions that truly need the owner

**None new.** Two existing owner items gain lines, and the existing gates (A2, the backup, D8's go) still apply.

**D8's list (register:318-325) gains these lines:**
- **Endpoints:** sign-in, the session refresh (GET) and sign-out.
- **Shared server changes the web also runs:**
  - the web's sign-in moved into the shared core, and onto the locked opening (`loginAction`; `setupOwnerAction`'s address);
  - the password-change attempt limit;
  - the session store's kind rules: lookups by prefix, the web's sign-out limited to web rows, and "sign out other devices" keeping either kind;
  - the proxy's desktop rules: browsers refused on `/api/desktop`, and the desktop token's shape;
  - the redaction of desktop tokens in logs;
  - the notes (PLAN-phase8.md K3): every deletion of a desktop session but its own sign-out notes it (the revocations, the account ends, and the housekeeping under P8-R's recommended window); `setAccountActive` becomes one transaction; a reactivation with a new temporary password clears its notes' account id; the housekeeping deletes notes after P8-R's window;
  - the admin texts on deactivation, reactivation and the privacy requests page.
- **Rollback:**
  - 1.0 needs no database step to run. Its housekeeping never ages the notes, so a rollback also runs `DELETE FROM ended_desktop_sessions`, with the owner's approval; those PCs fall back to D4 #4. While 1.0 runs, its revocations and account changes write no notes;
  - ending every desktop session at once is `DELETE FROM sessions WHERE client = 'desktop'`, with the owner's approval. It writes no notes, so those PCs too fall back to D4 #4;
  - neither the column nor the table is ever dropped by hand.

**Q1a's paragraph gains facts for the owner to word** (ADR 0019:12 gives the notice's wording to the owner). PLAN-phase8.md §6 words them, seven since the ended-account answer: the session record and the notes of ended desktop sessions; the saved sign-in, kept to ask; the removal at sign-out and at `account-ended`; D4 #4; a deactivated, deleted or erased member's copy and its limits; the two sentences of the notice that change (`privacy/page.tsx:238, :245`); and WebView2's crash reports.

**The amendment of ADR 0006:33 (§3.17)** is no longer the main session's: PLAN-phase8.md K3 found that any bound on the register's "at the PC's next contact" (D4 item 5, accepted by the owner) lowers agreed security. It is part of P8-R (PLAN-phase8.md §6): how long `account-ended` can reach a PC, whether a plain reactivation stops it, and what a refused sign-in does on the PCs it cannot reach.

**The dispatch-only steps** need no new approval:
- they add no workflow, trigger, schedule or matrix job (`CLAUDE.md:66`);
- D7 already runs the harness "as steps in the Windows job … on demand" (register:300).

## 8. Alternatives rejected

**Refused accounts and the copy:**
1. **A distinct `account-refused` answer for an inactive account with the right password** (P8-ATK-1 option a).
   - It gives anyone who can reach the endpoint a way to test a deactivated account's password, which reactivation restores (`account-admin.ts:186`).
   - It answers with a code the web never gives (ADR 0006:26).
   - It cannot cover deleted accounts, which fall to D4 #4 anyway.
2. **A long-lived "copy key" with a status endpoint,** or an unauthenticated account-status query by id.
   - The first adds a table, an endpoint and a second device secret for one narrow case that D4 #4 already bounds.
   - The second tells anyone holding an id (ids appear in image paths) whether that account is active.
3. **Deleting the hidden copy on any `credentials` refusal.** A typo would delete the copy, and from phase 12 the unsent changes that ADR 0019:23 keeps across an expiry.
4. **Moving D4 #4 to phase 9** (P8-ATK-3's other option).
   - ADR 0019:51 puts all five additions in phase 8, and changing that needs a new record.
   - It would leave refused accounts' copies with no time limit in the meantime.

**Sessions and the sign-in:**
5. **A cap of 10 desktop sessions per account** (the judged design).
   - Every desktop row ends 24 h after sign-in, and the web has no cap.
   - It counted expired rows still waiting for housekeeping, so it could evict live sessions.
   - It addresses no threat: anyone with the password can sign in anyway.
   - It deadlocks with `deleteAccount` (P8-ATK-8), and its test missed a lost filter (P8-ATK-5).
6. **Reordering `deleteAccount` to lock users first.** That is only needed by the cap. Without the cap, either order is safe (§3.7).
7. **Locking with the hash in the SQL** (`WHERE password_hash = $2`). It binds the hash as a value, which Drizzle copies into its error's message and `params` (§2.10).
8. **Building the snapshot after the commit.** A failure would leave a live row that no device holds.
9. **A separate throttle budget for the desktop.** ADR 0006:26 asks for the web's checks and throttle.
10. **Ending desktop sessions at a web sign-out.** That goes beyond ADR 0006:17 and :31; it would need its own record.
11. **Retrying the sign-out without the idempotent server, or disclosing it in Q1a only.** Without a retry, a token copied earlier keeps working for up to 24 h after a sign-out the notice says ended it.

**Logging:**
12. **Logging `error.name` and `error.code` only** (the judged design). Every database failure would read "Error", with no code (P8-ATK-2).
13. **Logging the statement text** (`errorLabel`). It adds little beyond the code, and makes "never the message" conditional.

**Tokens, the proxy and the routes:**
14. **An explicit `findSession(…, kind)`.** It changes 14 callers for no gain, because the prefix already gives the kind.
15. **Restructuring `DesktopRequest`.** It is phase 6's shared interface, mirrored by the desktop's swapped module.
16. **Refusing browsers by `Origin` alone, or on the session endpoints alone.** A same-origin GET carries no `Origin`.
17. **The server wording the desktop's protocol errors.** It duplicates `apps/desktop/src/platform/server-actions.ts:52-66` and freezes the sentences into the contract; "each endpoint words its own refusals" (images: `session-call.ts:20`).
18. **A separate desktop sessions table.** ADR 0006:27 says the same table, with an additive nullable column. One table keeps every revocation path covering both kinds.
19. **A native command for the refresh.** `server_request` already carries GETs under `/api/desktop`, and ADR 0002 keeps the native surface narrow.

**The migration:**
20. **A boolean column, a CHECK constraint, a default or an index** (§3.2), and a 5 s lock wait (0076 chose 2 s).
21. **0077's reversal written as "DROP COLUMN"** (P8-ATK-7). With the ledger row also deleted, as the skeptic's alternative proposes, it works, but it is a destructive manual production change with nothing to gain: 1.0 ignores the column.

**The Windows harness:**
22. **The push trigger** for Windows runs. It was removed as unapproved, and bringing it back is the owner's decision (register:275).
23. **The website build on every pull request in the Desktop workflow.** `next.config.ts` would join the path filter, against D7's "on demand".
24. **Building the website on Linux and handing `.next` to the Windows job.** It adds an artifact, a job dependency and a download, and a Linux build is no evidence for the Windows harness.
25. **Installing PostgreSQL 16 on the Windows runner.** The image's 17 is installed and free. The PostgreSQL 16 claims come from CI and the dev container.
26. **`pnpm.cmd` through a shell, and tsx seeding on Windows.** Node needs a shell for `.cmd` files, with its quoting rules; app code on the runner adds failure modes the harness does not need.

## 9. The skeptic's findings, and their resolution

| Finding | Verdict | Resolution |
|---|---|---|
| P8-ATK-1, ADR 0006:33 unbuildable, and the codes frozen | **Holds.** ADR 0006:33 is real. `authenticate` refuses inactive, unknown and passwordless accounts alike (`users.ts:177-182`). The judged design never addressed the clause | Option (b), with conditions: no refusal is a deletion signal; the device deletes only at sign-out, at a 200 for another account, and by D4 #4 at start, built in phase 8 (P8-ATK-3); a new record amends ADR 0006:33 (§3.17); codes stay additive, and unknown codes delete nothing. Test: identical refusal bodies (P6, server); "no refusal deletes" (desktop design). **Rejected:** option (a) (§8.1). Owner: §7 |
| P8-ATK-2, the logging model is wrong for Drizzle | **Holds.** Checked `errors.js:10-20`, `pg-core/session.js:36-100`, `postgres-js/session.js:33, 45, 69`. `errors.ts:27` never matches. `getMatchDetailAction` reaches `action-call.ts:211` | 1. `logDesktopStop` walks the causes for names and the first code (§3.6). 2. `action-call.ts:188, 211, 221` and `session-call.ts:56` move to it in phase 8. 3. The opening locks by id only and compares in code (§3.7). 4. The test uses a real failure, 0077 against a held lock, and checks `55P03` and no "params" (P16). Also: the web's uncaught action errors are 1.0's behaviour, proposed as a PLAN §8 row (§3.15) |
| P8-ATK-3, D4 #4 not buildable in phase 8 | **Holds.** ADR 0019:48 and :51; the judged design deferred the value | `facts.changeLogRetentionDays`, from `CHANGE_LOG_RETENTION_DAYS = 30` in `src/sync/protocol.ts`; phase 9's `pruneLog` must use it (§3.12); devices keep the latest value. **Rejected:** moving D4 #4 to phase 9 (§8.4) |
| P8-ATK-4, the offline sign-out, and D8's list | **Holds,** both parts. `sign_out` ignores the answer (images: `server.rs:274-282`). The judged design's D8 lines left out the web's sign-in refactor, the proxy and the store's kind rules | (1) The pending end in Credential Manager, retried at each start (§3.16.3); an idempotent `/session/end` (§3.11); Q1a's second line; R11 on Windows. (2) D8's list gains every shared change (§7) |
| P8-ATK-5, two tests a broken build would pass | **(1) Holds. (2) Moot.** | (1) `getUser` made to throw after the INSERT gives 503 and no row for the account (P10). (2) The cap is gone (§8.5). A desktop sign-in or sign-out leaving web rows alone stays tested (S5, S10, `desktop-revocation`) |
| P8-ATK-6, throttle checks block later checks on Windows | **Holds.** `throttle.ts:12-13, 50-59, 79-81`; `auth.ts:69, 88`; the 15-minute step at `desktop.yml:349` | An address per check in server-check, from 198.51.100.0/24; throttle and limit checks last (S13, S14); R6 last, after clearing `auth_failures`; the recording proxy adds no `X-Forwarded-For` (§3.18) |
| P8-ATK-7, the reversal in 0077's comment breaks later deploys | **Holds.** `migrator.ts:24-28, 36-37, 48-54`; Drizzle names `client` in every insert; the hash covers comments (`embed-migrations.ts:27`); copies refuse a changed hash | The comment now says: going back to 1.0 needs no database change; ending desktop sessions is a DELETE, with approval; never drop the column by hand; removing it is a new migration once no build names it (§3.2). D8's rollback line says the same. **Rejected:** dropping the column and deleting the ledger row (§8.21) |
| P8-ATK-8, deadlock with account deletion | **Holds.** `deleteAccount` deletes sessions (238) before the user (239), so the cap's DELETE could form a cycle | The cap is dropped (§8.5), so no cycle remains (§3.7). Account deletion joins the two-connection race tests (P7). `deleteAccount` stays as it is. **Rejected:** reordering it, needed only by the cap (§8.6) |

**Other changes from the judged design:**
1. **The web's `loginAction` moves onto the locked opening** as step 4b, a separate commit. The judged design left this to the main session. It closes the race `verify-account.ts:132-136` documents, and it can be dropped without touching the desktop.
2. **7k parts 2 and 3 are built** on the settings lane, so the judged §3.12 fallback is gone. Phase 8 adds one field.
3. **`restore-owner.test.ts:59-60, 169` use `createSession`** (a Drizzle insert), not raw SQL. They must change to SQL with 1.0's column list.
4. **Lane heads moved:** window-shell 34ed17c, settings 6bfbba5, local-copy df644db (7n built), windows-ci 054077f, register 6f31d0b.
   - The native check's stub is at 495-526.
   - The Windows job runs Node 24, whose `fetch` was probed too.
5. **The system proxy is confirmed on by `cargo tree`,** and the TLS roots are the Windows store's (§2.8).
6. **`server_request`'s rule is now exact:** GET `/api/desktop/session` is allowed, and the two session POST paths are refused.
7. **Phase 16 must exempt the updater's GET from the proxy's bearer rule** (§3.5). The judged design did not say so.
