# ADR 0003: the desktop renders the web app's own pages

- **Status:** Accepted, 9 Dec 2026, on the evidence of prototype P1 (`docs/2.0/FEASIBILITY.md`).
- **Amended by [ADR 0013](0013-platform-differences.md)**, 9 Dec 2026: nine seams are swapped by file, not five, and shared code may branch on one platform flag where the device must differ, each branch listed with its reason and tested on both values.
- **Amended by [ADR 0015](0015-release-build.md)**, 11 Dec 2026: the test hooks are in the test flavor only, swapped in by the build, not behind a build flag; the release build has none of them and none of the address parameters.
- **Amended by [ADR 0022](0022-connectivity-required.md)**, 11 Dec 2026: the desktop requires the internet, so "it gives no offline use" no longer counts against the production website in a web view (Alternatives). That alternative stays ruled out by the directive, which asks for a desktop that renders the web's pages from a local copy.

## Context

The desktop must offer one-to-one functional parity with the website and keep its visual identity, without loading the production website in a web view. A second interface, written for the desktop, would be a second product to keep in step forever.

## Decision

The desktop client (`apps/desktop`) is a Vite application that **compiles the web app's own `src/`**, with three kinds of adaptation and nothing else:

1. **Five platform seams, swapped by file** (`vite.config.ts`, `SWAPS`): the bootstrap, the database client, the database's creation, the session and the background jobs.
2. **Stand-ins for the Next.js runtime modules** (`apps/desktop/src/shims/`): `next/navigation`, `next/headers`, `next/link`, `next/cache`, `next/dynamic` and a few smaller ones.
3. **An in-app renderer for the server components** (`apps/desktop/src/router/`). It follows the App Router's model (layouts, pages, redirects, not-found, search parameters, refresh in place) and the `"use client"` boundaries Next.js draws. Client components stay client components; server components run in the app.

In the product, a server component reads in one of two ways:

- from the local database, for data replicated to the device (Tiers A and B, ADR 0005);
- through the server, for data read on demand (Tier C).

Every server action becomes a call to the server, which validates it and stays the authority (ADR 0005, writes).

## Alternatives considered

| Alternative | Why not |
|---|---|
| A separate desktop interface | Parity would depend on discipline, page by page, forever. |
| Next.js static export | Server components that read data need a server at runtime; a static export removes them. |
| The Next.js server bundled with the app, running locally (a Node.js sidecar) | It ships a Node.js runtime and a local HTTP server. That server would need its own authentication against other local processes. It adds a process, its start-up time and its updates. |
| The production website in a web view | Ruled out by the directive, and it gives no offline use. |

## Consequences

- **The renderer must keep up with the App Router's behaviour.** Its tests (`apps/desktop/e2e/router.spec.ts`) cover navigation, refresh in place, history and redirects. A Next.js upgrade on the web is followed by the desktop suite. A feature the renderer lacks shows up as a failing desktop page in the parity tests (`docs/2.0/TESTING.md`), not in production.
- **Some web features need a desktop counterpart:**
  - pages that read server internals (Admin System Health, Data & Integrations) get a status snapshot from the server;
  - the web's API routes (images, view mode, sign-out, freshness, brand upload) get a handler in the shell or on the server;
  - the install-app prompt does not apply.

  `docs/2.0/FEATURE_PARITY.md` lists each with its plan.
- **The web app's source is not changed for the desktop's sake** beyond shared seams that both use: the guards module of the foundation phase, and server endpoints under `/api/desktop/`. The web's own suites must stay green after every 2.0 change (ADR 0010).
- **Test hooks** (`__desktopDb`, `__desktopRouter`, `__desktopNavTimings`) are behind a build flag before any release build.

## Evidence

P1 (commit `ca1c1b3`):

- the member, profile, team, champions, resources, settings, privacy, public and admin pages render from local PGlite;
- redirects and not-found behave as on the web;
- `pnpm verify` is unchanged.

P2's router regression test, and P4's native check, which renders the member's Team Hub inside the real shell.
