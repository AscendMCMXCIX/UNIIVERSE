# ADR 0004: PGlite in a worker, on the origin-private file system

- **Amended by [ADR 0017](0017-local-copy-lifecycle.md)**, 11 Dec 2026: the copy's lifecycle (one sealed copy, its migrations, its checks and its replacement) is decided there. The copy keeps PGlite's default durability, which is fsync off: it holds nothing the server lacks, and the outbox that durability was to protect was retired by ADR 0022.
- **Amended by [ADR 0021](0021-owner-decisions-11-december.md)**, 11 Dec 2026 (D4): the owner accepts option B with ADR 0019's additions, and requires protection before anything sensitive is downloaded: no member data is written to a disk whose encryption cannot be confirmed. And by [ADR 0022](0022-connectivity-required.md) (connectivity): the copy serves performance and the desktop requires the internet, so "offline" in the Context below no longer holds. No change waits on the device, so there is no outbox to keep through a crash, to offer at sign-out or to send before a move. The copy's durability serves the copy alone, which is rebuilt if damaged (phase 7).
- **Amended by [ADR 0019](0019-decisions-under-delegation.md)**, 10 Dec 2026 (D4): the at-rest analysis below overstates its case; a copy outlives a session that expires (it stays on disk, hidden, until the next sign-in or until a later start deletes it); and the at-rest design gains the additions that record lists. The "Signing out" and "At rest" bullets and the "Encryption" consequence are read with that record. The at-rest protection is still the owner's to acknowledge, now by approving Q1a, or to strengthen with encryption inside the app or a PIN at each start (D4).
- **Status:** Accepted, 9 Dec 2026, on the evidence of prototypes P1 and P2 (`docs/2.0/FEASIBILITY.md`). The at-rest protection below is put to the owner for acknowledgement in the plan's decision checkpoint.

## Context

The desktop must work from a local, embedded database: offline, quickly, with configurable retention. The pages it renders are the web's own (ADR 0003). Their queries are PostgreSQL through Drizzle, and they use PostgreSQL's features (jsonb, window functions, `generate_series` and others).

## Decision

- **PGlite** (0.6.1, PostgreSQL 19 compiled to WebAssembly) is the local database. The web's queries run on it unchanged. The web's own database tests already run on both PGlite and PostgreSQL 16, production's engine (`tests/db`, with and without `TEST_DATABASE_URL`). That is the guard against the two engines drifting apart for the queries the app uses.
- **It runs in a dedicated worker** (`apps/desktop/src/platform/db.worker.ts`), so queries never block the interface.
- **Its files live in the origin-private file system** of WebView2, through the access-handle pool backend (`OpfsAhpFS`) with 3,000 handles. It keeps PGlite's default durability, so the outbox of pending changes survives a crash.
- **In the product the copy is created by the first sync's snapshot** (ADR 0005). The demo database image is for development and the tests only; release builds leave it out.
- **Retention is local** (`docs/2.0/SYNC.md` §8). By default the copy keeps the current ranked season, and never less than any page aggregates over. Changing the retention prunes the device's copy and never deletes anything on the server; a test counts the server's rows before and after.
- **Signing out deletes the device's copy.** Changes still waiting to be sent are offered first; if the device is offline, discarding them needs an explicit confirmation. A copy therefore never outlives the session that was allowed to see it.
- **At rest**, the copy is protected by the Windows account. WebView2's data lives in the user's own `%LOCALAPPDATA%` profile, readable by that account and the machine's administrators, and by device encryption (BitLocker or Device Encryption) where the owner's machines have it on. It holds only what its signed-in member may see (the scope of ADR 0005). There is no extra application-level encryption: PGlite has none, and a key kept in the same account would protect against little that the account's own protection does not.

## Alternatives considered

| Alternative | Why not |
|---|---|
| SQLite (a Tauri plugin, or SQLite compiled to WebAssembly) | Every query of the web app would need a second, SQLite version, and the two would drift. |
| IndexedDB or a hand-written store | It would mean rewriting the data layer. |
| A real PostgreSQL server installed on the PC | It needs administrator rights, a background service and a heavy install. |
| PGlite's in-memory "mirror" backend | P2 measured it 3–4 times slower to start, and it keeps the whole database in memory. |

## Consequences

- **Size.** The database engine adds about 15 MB to the app (9 MB of WebAssembly and 6 MB of data files). It is compressed in the installer.
- **One query at a time.** PGlite runs one query at a time. Pages that issue many queries need batching or caching across navigations (P2's measured levers; `docs/2.0/PERFORMANCE.md`).
- **The origin is fixed** (ADR 0002). A future need to move the data would mean a fresh sync, after the outbox is sent.
- **Encryption.** If the owner wants application-level encryption (for shared Windows accounts, say), the cost is a different storage layer or an encrypted file-system backend for PGlite, a significant piece of work. That is the trade-off presented at the checkpoint.

## Evidence

P2 (`docs/2.0/FEASIBILITY.md`), all in Chromium; the same on WebView2 is to be confirmed on Windows:

- the database opens in 0.52–0.58 s on later starts;
- 2.4–2.7 s from launch to the page on screen, of which about 1.1 s is loading the scripts and about 1.4 s the first page's render (`docs/2.0/PERFORMANCE.md` §3; the start target is 1.5 s);
- navigation in 0.34–0.81 s;
- the main thread idle about 45% of a navigation.

P4 found that WebKitGTK (Linux) has no origin-private file system; Linux is not a 2.0 target.
