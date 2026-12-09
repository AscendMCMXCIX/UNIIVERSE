# ADR 0012: the desktop's action call

- **Status:** Accepted, 9 Dec 2026, within routine engineering. Its independent review (`CLAUDE.md` §8: security, permissions, data integrity) is pending; its findings will be recorded under "Evidence". It implements the action call that `docs/2.0/PLAN.md` (phase 6) and `docs/2.0/SYNC.md` §9 plan, and it moves the read path for server components to the cache that ADR 0011 describes (below).

## Context

The desktop renders the web app's own pages and components (ADR 0003). Those components call server actions: 94 exports in 16 `"use server"` modules, 82 of them called by the interface (`docs/2.0/FEATURE_PARITY.md`, "Writes").

On the web, Next.js gives the browser a reference to each action. Calling it posts to the page's server function, which runs the action with the cookie session. The answer carries the result, a redirect or a not-found, and whether the action revalidated. In production an action's error reaches the browser without its message, with a digest that the server's log names.

The desktop has no Next.js server of its own, and three constraints shape what it uses instead:

- **The server decides.** The directive forbids trusting the client as an authority for permissions or shared data. Prototype P1 bundled the actions and ran them against the device's copy: no server check, a copy that lacks what other members' writes need, and the actions' server code shipped inside the app. Every write must run on the server (`SYNC.md` §9).
- **The page cannot reach the server.** The web view's content security policy allows no remote connection. Requests go through the shell's `server_request` command, which sends only to the build's own server, only to `/api/desktop/` paths, with the session token from the operating system's store as a bearer header (ADRs 0002, 0006).
- **Next.js's own action endpoint does not fit.** It names actions by ids that each build derives and encrypts. It needs the cookie session and React's Flight protocol, and it refuses a request whose origin is another site; the desktop's pages run at `tauri.localhost`.

## Decision

**One endpoint runs the web's own actions for the desktop:** `POST /api/desktop/actions/run`, with the body `{ "action": "<exported name>", "args": [ ... ] }` (`src/server/desktop/action-call.ts`).

- **Who.** The bearer token alone, inside a desktop request in which no cookie is read (`src/server/auth/desktop-request.ts`).
  - A cookie cannot authorise a call, so a page on another site cannot use a member's browser session against the endpoint.
  - No session: 401, and the device forgets its token. A server missing its production setup: 503, and the device keeps its token.
  - A desktop request cannot start a browser session: `signIn` refuses inside one, so no action can send the device a session cookie.
- **What.** Only the actions in the catalogue (`src/lib/desktop-actions.ts`):
  - 79 entries: the 82 the interface calls, less `loginAction`, `setupOwnerAction` and `recoveryAction`, which start a browser session. The desktop signs in through its own command (phase 8).
  - Actions are named by their exported names and found by own property, so `constructor` and the like are not names. Anything else is 404, before its arguments are read.
  - The other 15 exports are in `NOT_ON_DESKTOP`, each with its reason.
  - `src/lib/desktop-actions.test.ts` fails when an export is in neither list, when the interface calls an action the catalogue lacks, or when a listed action takes or returns a type the wire cannot carry. It reads each action's parameter and result types with TypeScript.
- **How.** The action itself: the same function the web runs, with its own guard (`src/server/actions/guards.test.ts` holds every action to establishing who is asking first), its own input checks and its `after()` work.
  - Its `revalidatePath` goes through `src/server/revalidate.ts`, which also tells the desktop request that the action revalidated. The web's cached pages are revalidated too, so web visitors see a desktop's change as they see each other's.
  - The endpoint grants nothing.
- **The wire** (`src/lib/action-wire.ts): JSON, with tags for `undefined`, dates, `NaN`, the infinities and `-0`, and a wrapper for objects that have a `$` key.
  - It refuses Maps, Sets, BigInts, functions, symbols, class instances, binary data, cycles, `__proto__` keys and nesting deeper than 64. A date decodes only from its canonical ISO form.
  - Files cross as the strings the web's components already send: data URLs, bounded by each action's own limit (a picture's 600 KB, a banner's 620 KB).
- **Size and time.**
  - The body may hold 5 MB, the web's own limit (`next.config.ts`, `serverActions.bodySizeLimit`), counted while it is read: 413 beyond it. On Vercel the platform's own limit of 4.5 MB for a request body applies first, to the web's actions and to this call alike.
  - An action may run for 300 seconds, the root layout's limit, which the web's actions have. The shell waits 310 seconds for an action call and 60 for anything else. `src/server/desktop/action-timeout.test.ts` keeps the two in step.
- **The answer** (JSON):

  | Status | Body | When |
  |---|---|---|
  | 200 | `{ ok: true, result, refresh, cursor? }` | the action returned |
  | 200 | `{ ok: true, redirect: { url, type: "push" }, refresh, cursor? }` | it called `redirect()` |
  | 200 | `{ ok: true, notFound: true, refresh, cursor? }` | it called `notFound()` |
  | 500 | `{ ok: false, error: "failed", digest }` | it threw. The server logs the error with the digest, never the arguments, which may hold passwords |
  | 400, 401, 404, 413, 503 | `{ ok: false, error: <code> }` | before the action runs: a malformed call, no session, no such action, too large, no production setup |

  - The digest is Next's: a hash of the error's message and stack.
  - Every redirect is pushed. On the web, `redirect()` without a type pushes inside an action, and the catalogue's test refuses an action that names a type.
  - `cursor` comes after any action but a read: the sync cursor at `pg_snapshot_xmax` once the action's transaction has committed. Every change-log entry of the write lies below it, so a pull that reaches it holds the write (`SYNC.md` §5).

**On the device, the web's components call the server through the shell, unchanged.**

- **No action code ships.** The build replaces every `"use server"` module with a stub (`apps/desktop/build/server-actions.ts`).
  - A catalogued export becomes a call to `callServerAction` (`apps/desktop/src/platform/server-actions.ts`). An export in `NOT_ON_DESKTOP` refuses. Any other export fails the build.
  - At the end of the build, each stub is checked to import the client call alone.
- **The client call does what Next's does around the call:**
  - the result is decoded;
  - an action that revalidated renders the page again;
  - a redirect renders again first, then pushes, then rejects with a redirect marked as handled. The router's boundary then remounts the component that called the action and does not navigate again: Next's `createRedirectErrorForAction` and `RedirectBoundary`.
  - `notFound()` rejects with the not-found signal;
  - a thrown action rejects with React's production error (#441) and the server's digest.
- **What the web has no counterpart for fails as a `DesktopActionError`.** Its kind says what the caller can rely on:

  | Kind | Meaning | Did the action run? |
  |---|---|---|
  | `offline` | No connection could be made, or there is no shell | No |
  | `no-answer` | Sent, but no answer that could be read came back: a timeout, a lost connection, a gateway's error | Unknown |
  | `signed-out` | No session on the device or on the server | No |
  | `unavailable` | The server is missing its production setup | No |
  | `outdated` | The server does not know the action | No |
  | `refused` | Malformed, too large, or not an action the desktop calls | No |

  - The shell tells "nothing was sent" (`unreachable`) apart from "sent, without an answer" (`noAnswer`) (`apps/desktop/src-tauri/src/error.rs`). Only `no-answer` leaves open whether the action ran, and its message says so: "the change may or may not have been saved. Check before trying again."
- **The native wrapper** (`apps/desktop/src/platform/native.ts`) is the only module that calls the shell's commands. It turns their `{ kind, message }` errors into typed errors and signals a session's end, whichever request found it.

**The read path.**

- Reads that the web makes through actions (the 15 of class R) run through the same call.
- Server components that read on-demand data read the rows the device keeps (ADR 0011). The fetch that fills those rows, with the page's own permission check, is built with the cache in phase 9, not as a server call during each render. This replaces `PLAN.md`'s phase 6 line "otherwise they use a read endpoint that repeats the page's own permission check".

**The contract with installed desktops.**

- The server updates when `main` deploys, and a desktop when its member installs an update. An action's exported name and its argument and result shapes are therefore a contract with every installed desktop.
- A change that renames or removes a catalogued action, or changes its signature, keeps the old name and shape working (a second catalogue entry) until the desktops in use have updated. Without that, older desktops fail with `outdated`. The update check's minimum version (phases 7 and 18) is the lever for retiring the old shape. The web's own components are unaffected either way.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Run the actions on the device, against its copy (P1) | No server check; the copy lacks what other members' writes need; the actions' server code would ship in the app |
| Next.js's own action endpoint | Ids derived and encrypted per build; needs the cookie session and React's Flight protocol; refuses another site's origin |
| One endpoint per action | 79 hand-written contracts that drift from the actions they copy, each to review; the single endpoint runs the same function the web runs |
| Every export callable | Would expose the 12 exports no component calls and the three that start a browser session. A catalogue is reviewed entry by entry |
| React's Flight protocol, or a general serialiser (superjson, devalue) | Flight needs React's server runtime in the endpoint. A general serialiser carries types the actions do not use. A small codec that refuses what is not needed is easier to review |
| Accept the cookie as well as the bearer | A cookie would let any site the member visits use the endpoint in their name, and the web view cannot hold the cookie safely (ADR 0006) |
| A request id for at-most-once calls | The web's actions have none. A member retries only after the message tells them to check first. The outbox (phase 12) will replay items that carry their row's version (`SYNC.md` §9), so a repeated item is refused rather than applied twice |

## Consequences

- **Cost.** Each call is one function invocation, as each web action is (ADR 0009's Active CPU budget). Phase 9 adds the pull that follows a write and measures both.
- **Each new action needs a catalogue entry**, and installed desktops can reach it once it is listed, so its guard is reviewed as any action's is.
- **The installed-desktop contract** (above) applies to every change to a catalogued action.
- **Answers are not streamed.** Vercel limits an unstreamed answer to 4.5 MB; the web's action answers stream. No action is expected near that size, but none has been measured: tracked for phase 9's measurements. An answer that hits the limit fails as `no-answer`.
- **Brand images go to a route handler in pieces** (`/api/branding/upload`), not through an action. The desktop needs its own endpoint for them: tracked, phase 10.
- **The bearer path accepts any session's token** until phase 8 marks desktop sessions (ADR 0006: an additive column and the token's own prefix). A web session's token copied out of a browser would work as a bearer until then: tracked, phase 8.
- **Until the sync client (phase 9)**, a write's refresh renders the page again from the device's copy before any pull has brought the write in. Phase 9 waits for a pull to reach the answer's cursor first.
- **Offline, nothing queues yet.** A call made without a connection fails as `offline`, and the outbox (phase 12) decides what may queue, by the catalogue's offline classes.

## Evidence

- **Next.js 16.4.6's behaviour, mirrored** (read in `node_modules/next/dist` on 9 Dec 2026):
  - `client/components/router-reducer/reducers/server-action-reducer.js`: a redirect navigates, pushed unless the server says otherwise, and the action's promise is rejected with a redirect error marked `handled`;
  - `client/components/redirect-boundary.js`: a handled redirect remounts the subtree without navigating;
  - `server/app-render/action-handler.js`: a fetch action's redirect answers 200 with `x-action-redirect`;
  - `client/components/redirect.js`: `redirect()` inside an action pushes by default;
  - `compiled/react-server-dom-webpack/cjs/react-server-dom-webpack-client.browser.production.js`: an error row becomes error #441 with the digest.
- **Vercel's limits:** a request body may hold 4.5 MB, and so may an answer that is not streamed (vercel.com/docs/functions/limitations, read on 9 Dec 2026).
- **Tests** (9 Dec 2026):
  - the catalogue and the wire: `src/lib/desktop-actions.test.ts`, `src/lib/action-wire.test.ts`;
  - the endpoint with real actions on PGlite and PostgreSQL 16: `tests/db/desktop-actions.test.ts`, 13 tests;
  - the device's client and wrapper into the real endpoint: `tests/db/desktop-action-client.test.ts`, 7 tests;
  - the time limits: `src/server/desktop/action-timeout.test.ts`;
  - the build's stubs, the wrapper and the client call: `apps/desktop` `test:unit`, 57 tests;
  - the web's components through a stand-in shell: `apps/desktop/e2e/server-actions.spec.ts`, 3 tests;
  - the shell's error kinds and timeouts: `cargo test`;
  - deliberate faults made each check fail and were reverted: an argument dropped by a stub, a push before the refresh, a boundary navigating a handled redirect again, a stub importing more than the client call, and `signIn` without its desktop check.
- **Verification level:** tested in a Linux development container, on PGlite and PostgreSQL 16, and in Chromium against the desktop build. Not yet run in the shell on Windows, nor against a deployed server.
