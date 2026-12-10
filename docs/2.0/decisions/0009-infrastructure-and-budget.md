# ADR 0009: no new paid service; the free plans' limits shape the design

- **Status:** Accepted, 9 Dec 2026. Any move to a paid plan is the owner's decision. This record gives the point at which one would be worth considering, and recommends none.
- **Corrected in part by [ADR 0011](0011-on-demand-cache-follows-the-log.md)**, 9 Dec 2026: under "Egress is designed for the 5 GB month", "a stored game never changes" is wrong. An erasure and the backfills change stored games. Cached on-demand data is kept until the change log names it, which keeps the egress saving this record counts on.
- **Amended by [ADR 0019](0019-decisions-under-delegation.md)**, 10 Dec 2026 (D7): there is no deployment that is not production. The endpoints are measured on a local production build, whose figures only estimate Vercel's. Before release, "Measured, not assumed" below is met by those figures, if the owner accepts them, or by a short run against production after D8, as the owner chooses.

## Context

The directive asks for minimal infrastructure cost on the existing free plans (Vercel, Supabase, GitHub), no new subscriptions, no paid API, and nothing that needs the owner's computer to stay on. It also asks for current service limits to be checked rather than taken from old documentation. 1.0 has already met these limits:

- Vercel's Active CPU ran out on 8 Nov 2026;
- Supabase egress went over its monthly 5 GB in October 2026 (`docs/HOSTING_USAGE.md`).

**The limits, as checked on 9 Dec 2026:**

| Service | Plan | Limits that matter here | Source |
|---|---|---|---|
| Vercel | Hobby | 4 hours of Active CPU per 30 days (about 480 CPU-seconds a day); 1,000,000 function invocations; functions up to 300 s. A Hobby team that exceeds a limit loses that feature until 30 days have passed, and does not resume on its own. Hobby is for non-commercial, personal use (fair-use guidelines). | vercel.com/docs/plans/hobby; Vercel fair-use guidelines |
| Supabase | Free | 500 MB database per project; 5 GB of egress a month (plus 5 GB cached); a project with too little activity for 7 days is paused; no automatic backups (1.0 has its own: `docs/BACKUPS.md`) | Supabase pricing, as reported consistently by several 2026 sources (`docs/HOSTING_USAGE.md` keeps the readings) |
| GitHub | Owner on Pro; repository public since 6 Nov 2026 | Standard GitHub-hosted runners, Windows included, cost no Actions minutes on a public repository. Private repositories (the backups) use Pro's 3,000 minutes a month. | `CLAUDE.md`; `docs/CI_USAGE.md` |

## Decision

- **2.0 adds no service and no plan.** The desktop uses only what 1.0 already runs: the same Vercel project and database, and GitHub for code, CI and (ADR 0008, option A) private release files.
- **No server of the owner's.** The owner's computer is never a server or a relay; there is no peer-to-peer.
- **Every desktop endpoint is designed for the Active CPU budget**:
  - sync endpoints with a small bundle of their own, and an idle fast path that answers with the cursor alone;
  - adaptive pull cadence, never while the window is minimised or hidden (`docs/2.0/SYNC.md` §12);
  - update checks once per launch and at most once every few hours.

  The figures behind it, from SYNC.md §12: an idle pull is about 2 ms of the sync code's CPU, about 10 ms with the framework; a cold start is about 0.6 s. Ten clients pulling every 60 seconds for 8 hours a day cost about 10% of the daily budget. An always-on 30-second poll from ten clients would cost 60%, so it is not done.
- **Egress is designed for the 5 GB month.**
  - A member's first sync is an estimated 2.5–4 MB of database egress, once per device; pulls are kilobytes.
  - Installers and updates are never served from Supabase or through Vercel (ADR 0008).
  - Tier C reads are cached on the device, and a stored game never changes (`docs/2.0/SYNC.md` §10).
- **Database size.** The change log adds about 280 B an entry. It is pruned by the daily maintenance job (`docs/2.0/SYNC.md` §14), so the 500 MB stays the web's concern, not the desktop's.
- **Production deployments stay within the budget.** Desktop-only merges do not deploy the web (ADR 0001), and batches merge as `CLAUDE.md` §4 describes.
- **Measured, not assumed.** Before release, the sync and update endpoints' cold and warm costs are measured on a non-production deployment (the owner's approval: `docs/2.0/PLAN.md`). After release, the owner's Usage readings and the weekly `perf-probe` include them.

## When a paid plan would be worth considering (not recommended now)

- **Vercel Pro** (from $20 a month): if active desktop clients pushed Active CPU past about 70% of the Hobby budget on ordinary days, or if the app's use stopped being non-commercial.
- **Supabase Pro** (from $25 a month): if egress stayed above about 4 GB a month with the desktop's caching in place, or the database neared 500 MB.

Either is the owner's decision, made with the Usage readings in hand.

## Alternatives considered

| Alternative | Why not |
|---|---|
| A sync service or VPS of 2.0's own | A new always-on cost, and a new system to secure and back up. |
| Serverless functions on another free host for the desktop endpoints | It splits the authority over sessions and data across two hosts, and adds a second set of secrets for the same database. |
| Clients that call Supabase directly | The web's authorisation lives in its code, not in database row security. It would also expose a database endpoint to every client. |

## Consequences

- **Some timing choices** (the pull cadence, the update-check interval) are set by the budget, and documented as such so they are not "optimised" back into a cost.
- **New server work states its budget**: every new endpoint's pull request gives its expected CPU and egress against these limits, as 1.0's changes already do (`docs/HOSTING_USAGE.md`).
