# ADR 0007: Riot's key and Riot's API stay on the server

- **Corrected by [ADR 0019](0019-decisions-under-delegation.md)**, 11 Dec 2026: the key is server-side only: production's Vercel environment, and, only if the global builds are switched on, a protected GitHub Actions environment (`docs/GLOBAL_BUILDS.md`, "For the owner", step 4); never in a client, an installer, a bundle, the repository or a log. Its first Decision bullet is read with that.
- **Amended by [ADR 0022](0022-connectivity-required.md)**, 11 Dec 2026: the desktop requires the internet. Its local cache serves speed, not offline use (Decision). The registration text's "a local cache for offline use" is replaced by #389's text of 11 Dec 2026, which says there is no offline mode.
- **Status:** Accepted, 9 Dec 2026. Updating the product's registration with Riot is the owner's step, and comes before the desktop app is distributed (below).

## Context

UNIIVERSE uses Riot's API for ranked matches, rank history, mastery and the current rank of other players in a completed match a member opens. It uses Data Dragon for static assets (`docs/RIOT_COMPLIANCE.md`).

The directive forbids the key in any desktop binary, front-end bundle, user-accessible configuration, repository, installer, client request or public log. It also asks that clients not each request the same Riot information.

Riot's developer policies (General Policies, last updated 29 May 2025, read on 9 Dec 2026):

- "Do not include your API key in your code, especially if you plan on distributing a binary."
- One production key per product.
- "Any new features or changes to a product must be audited through the product's page in the Developer Portal."
- For League of Legends: a product's "description and metadata are kept up to date with the current version of your product."

The API terms pass Riot's deletion requests, identified by account, on to every developer.

## Decision

- **The key exists only in the server's environment**, as today (`RIOT_API_KEY` on Vercel). Nothing in `apps/desktop`, its build, its installer or its configuration holds or requests it. The shell's server client reaches only the UNIIVERSE server (ADR 0002). The desktop's content security policy lets the web view reach no Riot API host.
- **Riot data reaches the desktop only through the UNIIVERSE server**: by sync (ADR 0005), or by reading on demand (Tier C). Data Dragon's static assets are fetched as images, and later from an offline cache. Riot's policies permit using them in a product.
- **Refreshes stay server-side and shared.** The scheduled jobs refresh accounts once for everyone, as today. A refresh a member asks for on the desktop is the web's own server action, run on the server under the web's existing per-account lease and cooldown (`src/server/accounts/refresh.ts`), so a thousand desktops never mean a thousand Riot calls. The desktop gets the result through its next pull.
- **The policy rules the web already follows apply unchanged**, because the desktop renders the same pages (ADR 0003):
  - no live-game or in-game assistance;
  - no overlay;
  - nothing the game client hides;
  - custom-game history only as the policies allow;
  - Riot's legal boilerplate visible. The shell's sidebar shows "Not endorsed by Riot Games", as in P4's screenshot.
- **Erasure reaches devices.** When the server deletes data for a Riot deletion request or a member's erasure, every device's copy deletes it on its next pull, or through a fresh snapshot after a long absence (ADR 0005).

## For the owner: Riot's registration

Before the desktop app is distributed to anyone beyond development, the owner updates the product's page in Riot's Developer Portal and submits it for audit. The update describes the desktop client:

- a Windows app for the same members;
- no Riot API calls of its own;
- data only from the UNIIVERSE server, with a local cache for offline use;
- no game-client interaction.

The pages read do not say whether a new client needs a fresh review or only an updated description. The owner can ask through the portal or Riot's developer Discord, as the terms suggest. Only the owner has access to the portal. **Distribution waits for this step**, in `docs/2.0/PLAN.md`'s release checklist.

## Alternatives considered

| Alternative | Why not |
|---|---|
| The desktop calls Riot directly with the product's key | Ruled out by the directive and by Riot's policies. |
| Each user brings their own key | Development keys expire daily and are not for products. It would also spread Riot traffic across clients. |
| A thin proxy that forwards the desktop's Riot calls | It is the same as the server doing them, without the server's caching and limits. The web's existing server actions already are that path, with both. |

## Consequences

- **The Riot limits are unchanged**: one server, the same jobs.
- **The desktop's freshness for Riot data** is whatever the server last stored, shown with its time (ADR 0005, freshness).
- **Riot compliance doc.** `docs/RIOT_COMPLIANCE.md` gains a desktop section when the client ships (the release phase).

## Evidence

- P4's configuration test and native check: the content security policy, ten refused commands, and server calls limited to `/api/desktop/` on the build's origin.
- `apps/desktop` holds no Riot key, and `.env*` files are not part of the desktop build.
- A search of the desktop build for the key's variable name is part of the release checklist (`docs/2.0/TESTING.md`).
