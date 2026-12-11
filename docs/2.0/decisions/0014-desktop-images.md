# ADR 0014: images on the desktop: one URI scheme in front of a disk cache

- **Status:** Accepted, 11 Dec 2026 (phase 7). It amends [ADR 0002](0002-desktop-shell.md) and [ADR 0013](0013-platform-differences.md), which say so at the top. CommunityDragon's art stays switched off, as the owner decided for now (D9, [ADR 0021](0021-owner-decisions-11-december.md)).
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): members' pictures are personal data, and the scheme is a native surface. The scheme and its handler are one of the two native surfaces the owner approved as AW6 (ADR 0021).

## Context

The website's pages load images from three places: Riot's Data Dragon (champions, items, spells, runes), CommunityDragon (rank crests and role icons) and the server's own image routes (members' pictures and banners, the team's branding, the public lineup's pictures). On the desktop the page cannot reach any of them itself: its policy allows requests to the app and the shell's commands only (ADR 0002), and the session token never enters the web view (ADR 0006), so the members' routes, which need the session, cannot be fetched from the page at all. ADR 0002 left Data Dragon in `img-src` until an image cache landed. The desktop requires the internet (ADR 0022), so the cache is there for speed and to keep the token native, not for use without a connection.

## Decision

**One scheme, `imagecache`.** The web view loads every image from another host, and every image from the server's image routes, through one custom URI scheme registered with Tauri's asynchronous scheme handler (`apps/desktop/src-tauri/src/images/`). The page asks for `https://imagecache.localhost/<path>` on Windows and `imagecache://localhost/<path>` on Linux.

- **Shared code keeps the web's addresses.** One seam, `imageSrc` (`src/lib/image-src.ts`), is the identity on the website. The desktop swaps it (`apps/desktop/src/platform/image-src.ts`) for a prefix rewrite of Data Dragon's, CommunityDragon's and the server's image routes' addresses onto the scheme. Every element that shows an image maps its address once; `src/app/image-sinks.test.ts` holds each file that shows one to the seam.
- **What the shell answers.** Only the window labelled `main`, only GET, and only paths its fixed allowlist parses (`route.rs`), each segment decoded once and the upstream address rebuilt from the parsed parts on a fixed origin.
- **Two sources, no more.**
  - Data Dragon, with no credential ever, https only, no redirects.
  - The build's own server (`server.rs`, the only module that holds the token): members' pictures and banners through two bearer routes, `GET /api/desktop/images/avatars/[userId]` and `GET /api/desktop/images/card-banners/[playerId]`; the branding and the public lineup's pictures through their existing public routes, with no credential. The bearer routes run on the session prelude the action call shares (`src/server/desktop/session-call.ts`) and serve the web route's own body and visibility rule (`src/server/member-image-response.ts`), so the device sees what a browser signed in as the same member sees.
- **Answers are images, never documents.** An upstream answer is kept only if it is a 200 declared as an image, within its source's size cap, whose bytes sniff as PNG, JPEG, GIF or WebP (SVG only for the team's logo, and for CommunityDragon's crests once they are switched on). Every answer carries a sandbox policy, `nosniff` and `no-store`, and no CORS header (CommunityDragon's, once switched on, would name the app's own origin, for the role icons' masks). Refusals have empty bodies, so the pages' designed fallbacks show. A 426 from the server's version gate ([ADR 0018](0018-build-settings-and-version-gate.md)) is answered 502, never kept and never taken for a refusal of the session.
- **Storage**, in `image-cache/` under the app's cache folder and nowhere else:
  - Data Dragon's images and the server's versioned images are kept, with a refetch after 7 days for an image whose address names no version;
  - members' pictures go in a folder named after a hash of the session's token, emptied at sign-out and at another sign-in;
  - the public lineup's pictures are never kept, so the web's 5-minute rule for them holds.
  - Every change to the store is measured, made and counted under one lock; an eviction keeps its recount only when nothing else changed the disk meanwhile.
- **The scheme's permission-equivalent.** Tauri's capabilities do not govern URI schemes: every registered scheme is attached to every web view. Its equivalent is the window-label check, the `img-src` entry `imagecache: https://imagecache.localhost`, a `connect-src` without the scheme (so `fetch()` cannot read it), and ADR 0016's navigation policy, which refuses the scheme in both its forms. `tests/images.rs`, `tests/config.rs` and the native check hold them.
- **CommunityDragon** (D9). The 15 files the app uses are parsed and refused with nothing fetched or kept: `check::COMMUNITY_DRAGON_CAP` is 0. The web's fallbacks show (a tier-coloured dot, the built-in role shapes). Option A is built behind that cap; lifting it needs the owner's word, its own security review, a Windows check of the role icons' masks, and AW6's reach widened to those files (`DECISION_REGISTER.md`, D9).
- **The resource icons** the website ships (`public/resource-icons/`) are emitted into the desktop build by a build step (`apps/desktop/build/resource-icons.ts`) and served as the app's own files.
- **At rest.** Where ADR 0021's D4 cannot confirm the PC's encryption, members' pictures are to stay in memory for the session (phase 8). The store has no memory mode yet.

## What it amends

- **ADR 0002.** "Images also from Riot's Data Dragon, until the image cache lands" ends: the page loads no image from another host, and `img-src` is `'self' data: blob: imagecache: https://imagecache.localhost`. The shell itself now reaches Data Dragon, without credentials, beside the build's own server. The scheme is a native handler with a permission-equivalent and tests, not a named command (AW6).
- **ADR 0013.** A tenth seam swapped by file, `src/lib/image-src.ts`, held to the web module's exports like the others. `IMAGE_PRECONNECT` is null on the desktop, so its layouts render no preconnect.

## Alternatives considered

| Alternative | Why not |
|---|---|
| The web view loading Data Dragon directly, as before | The page contacts Riot's CDN itself, nothing is kept between starts, and the members' routes still cannot be fetched without the token |
| Tauri's asset protocol over a cache folder | A core permission and broad file access, which ADR 0002 rules out |
| A named command returning the bytes | Megabytes through IPC, and every image element made asynchronous |
| The branding through a bearer route | The signed-out sign-in page would lose it, and the web's CDN caching would be bypassed |
| Keeping the public lineup's pictures | Breaks the web's 5-minute rule for them |
| The scheme name `images` | WebView2's filter for `https://images.localhost` would also catch real `https://images.<host>` addresses |
| Per-session folders for good | Phase 8 reuses the same member's folder after a new sign-in |
| CommunityDragon through the UNIIVERSE server | Active CPU and egress (ADR 0009), and the server becomes a mirror |

## Consequences

- No page changes its addresses; the desktop's only difference is the seam. An element that skips it is refused by the page's policy and shows its fallback for good, so the read-paths sweep and the seam's file check are the guards.
- The two picture routes and the session prelude are server additions. They reach production only with D8 (phase 18); nothing of them is deployed.
- `docs/RIOT_COMPLIANCE.md` says the app does not mirror or rehost Riot's images. A per-device cache that serves only its own window is neither, but Riot's registration (A6) describes it, and the desktop section of that file (phase 20) will.
- The shell's own requests follow Windows' proxy settings: reqwest's system-proxy feature is on through the updater plugin (`PLAN.md` §8).
- Tracked (`PLAN.md` §8): reuse of the same member's folder, no private picture served after a session expires, a document reload at sign-in and sign-out, and deleting the token only after a compare (phase 8); whether the uninstaller removes `image-cache` (phase 16); the picture routes' loose id check (a 36-character id that is not a UUID gives Next's 500 with the id logged; pre-existing, web and desktop alike).

## Evidence

In `docs/2.0/PLAN.md` §1's levels. Nothing of it has run on real hardware or against production.

- **Tested locally (Linux).**
  - The shell: the images module's 56 unit tests (route 11, check 10, store 25 of which 5 run on Unix only, mod 10), with 44 mutants killed; `tests/images.rs`, 31 cases: the sources, refusals with nothing fetched, the 426, D9 at cap zero and at a test cap, the deadlines, the misses, single flight, the session's lifecycle, and requests that waited checked again before they go out; `tests/config.rs`: the scheme's registration, `img-src` exactly, and the sign-in and sign-out order.
  - The server: `tests/db/desktop-images.test.ts` compares the desktop's routes with the web's for five viewers and nine targets (status, headers and bytes), on PGlite and PostgreSQL 16, with the bearer's refusals, no cookie read, and a failing database's 503 logged without the token or the id; the production build's server check, 13 of 13.
  - The seam and the sinks: the desktop's unit tests and browser specs (`apps/desktop/e2e/images.spec.ts`, `read-paths.spec.ts`), `src/app/image-sinks.test.ts`, and `apps/desktop/build/resource-icons.test.ts`.
  - The scheme in the release shell on WebKitGTK: the native check's nine image checks (step 7s, at `36d7eee`; `docs/2.0/TESTING.md` §4), each of which failed against a shell changed to break it. The branding loads with no Authorization; a member's picture loads with the bearer and is held by its session's entry alone (a scan of every file for its bytes); both load again from the disk in a new document while the server answers 500; nine refused addresses fire 'error' and send nothing, each named with the layer that refused it; the page's `fetch()` of the scheme is refused, and a navigation to it leaves the page where it was, with nothing fetched or handed to the system browser; a seeded Data Dragon image loads from the cache, and an uncached one fails with nothing kept. At sign-out the private folder is emptied and within 10 s no file holds the picture; in a new document after sign-out (the check's own reload), the picture fails, asked of no one. The document the sign-out left drew it from memory on Linux: phase 7's sign-out reloads nothing, and phase 8 adds the reload (`PLAN.md` §8).
- **Tested on Windows**, on GitHub's windows-2025 runner, in Desktop runs started by hand:
  - the images module's unit tests and `tests/images.rs` passed under `cargo test` with MSVC (runs 48730525376 and 48732944342);
  - in WebView2, when the native check asked the release shell's window to go to `imagecache://localhost` and `https://imagecache.localhost`, two of the 13 addresses its `refused` check tries, the page stayed and nothing was sent (runs 48730525376 and 48732944342). A hand-off to the system browser is not observed on Windows, so the check shows no more than that; the navigation policy's refusal of both forms is held by `src-tauri/src/links.rs`'s tests, which passed under `cargo test` on Windows in the same runs;
  - the desktop's browser specs, `images.spec.ts` among them, passed in Playwright's Chromium on the runner (run 48730525376), not in WebView2.
- **Not yet run in WebView2:** the scheme itself (WebView2's routing of `https://imagecache.localhost` to the handler, the main window's label, error answers firing the fallbacks, `no-store` after sign-out, the cache's paths under `%LOCALAPPDATA%`, Defender and the indexer during renames, about 200 requests at a page's load). The native check's image checks (step 7s) have run on Linux only, `imageSignOut` among them; the exit check's Windows run is their first in WebView2.

## Review

Two adversarial reviews, of the shell's store (R5a) and of the server's routes (R5b), and one independent review each of the fetch path (7q) and of the seam and icons (7r). Every confirmed finding had one fix round with a regression test that failed first: a first-use scan that followed a link it could not remove, the store's count losing concurrent changes, a log check blind to what is printed (`e673b0a`, `3c7a248`); a request that waited for a permit going out after its session was refused (`f0cc092`); the icons missing from the Desktop workflow's path filter, and two guards that said more than they checked (`38fef58`). The loose id check is tracked, not fixed: it is older than this record. The native check's image checks (step 7s) had an adversarial review of their own, whose five findings (R5A-1 to R5A-5) were in the check, not the shell: what the sign-out check claimed of a reload, the download's clean-up, a scan of every file for the member's picture, what Windows shows of a hand-off, and the layer named for each refusal. Each fix came with unit tests that failed first, and the fixed check ran on Linux against mutants of its own (`c48a34c`, `36d7eee`).
