# Matchup Intel (retired)

**Retired on 1 Dec 2026** (the owner's request of 1 Dec 2026, verbatim: "I don't care for seeing
matchup intel when expanding the all champions individual matchups, nor do I care about the features
'matchup' tab. I only want matchup intel to be a quick lookup for champs abilities and runes.").
"Matchup intel" in the owner's words is Champion Intel (`/lookup`, [CHAMPION_INTEL.md](CHAMPION_INTEL.md)),
named **Champions** later that day (the owner's request: "Rename "Champion Intel" to "Champions""):
it is now a quick lookup of champions' abilities and their builds and runes, one champion or two in
Compare, and nothing else.

Matchup Intel (27 Nov to 1 Dec 2026, Release 19, the owner's request of 26 Nov 2026, item 4) was
Champion Intel's Compare with a lane: a **Lane** control beside Swap put an early-lane band above the
board (on a desktop window, the board's **Matchup** section), with three blocks: Riot's level-1
differences, the team's lane figures at 10:00 from its stored games, and short notes the team's
administrators wrote and reviewed in Admin → Platform Settings → Matchup notes. All Champions' opened
opponent linked to it. Its full text is in the repository's history:
`git show d85539ab:docs/MATCHUP_INTEL.md`. The first Matchup Intel, a page of its own at
`/resources/matchups` (16–23 Nov 2026), was retired on 23 Nov 2026 (`git show d086a174:docs/MATCHUP_INTEL.md`).

## What was removed

- **Champion Intel:** the band and its three blocks, the Lane control, the "Playing" and "Against"
  labels over the columns, the rank-1 tint of the ability rows, the board's Matchup section and its
  paged notes, and the `lane=` and `queue=` parameters. Sections are now Abilities, plus Builds and
  runes where a champion shown has builds. The builds no longer open on a lane's role.
- **All Champions:** the opened opponent's link to Matchup Intel (the flow's line and the workspace's
  footer). The detail keeps its games, their KDA and the lane at 10:00; the workspace's footer keeps
  the games' pager.
- **Admin:** Platform Settings → Matchup notes (the queue, the editor, the re-review window), its
  server actions, and the Dashboard's "notes need re-review" item.
- **Server and data:** the lane statement over the stored games (`src/server/matchup/`), the notes'
  store and freshness rules (`src/domain/matchup/`), their caches in Next's data cache
  (`lane-matchups`, `matchup-queue`) and their drop after an erasure, the in-memory demo's matchup
  fixture and its test hooks, the perf probe's `matchup.lane-evidence` step, the data audit's
  `matchupCoverage`, and `/api/health`'s `matchupNotes` counts.
- **Production check:** the Matchup Intel visit and its facts (`scripts/matchup-facts.mjs`), the
  `/api/health` notes fact and the page budgets of the `matchup` and `a-matchup-notes` pages. The
  preview's fact now asserts an opened opponent shows its games and no link to Champions.

Entries already in Vercel's shared data cache (the lane games for 6 hours, the curation queue for an
hour) expire on their own and are never read again; they held anonymous per-game numbers, champion
names and counts, no identifier.

## What stays, as stored (no destructive migration)

- **`matchup_notes`** (migration 0071), its rows, its grants and RLS, and its Drizzle schema (kept so
  `pnpm db:generate` never drops it). Nothing reads or writes it. An erasure, and the deletion of an
  account, still remove the links to the administrator's account (`reviewed_by`, `created_by`,
  `updated_by`), and Admin's erasure window still counts them; the notes, which name no player, stay
  (`src/server/privacy/erasure.ts`, `tests/db/matchup-notes.test.ts`). The privacy notice says so.
- **`match_details_champions_idx`** (migration 0069): its only reader was the lane statement. It costs
  a little on every `match_details` write; dropping it needs a migration (the owner's decision).
- **`account_match_prep`**, kept since the first retirement (23 Nov 2026), then dropped with its rows by migration 0076 on 8 Dec 2026 (the owner's approval of 1 Dec 2026; docs/DATA_PIPELINES.md, "Dropped tables (Matchup Intel's evidence)").
- **Audit Logs:** the `matchup-note.*` labels and sentences, so earlier entries still read.

## Old links

| Address | Lands on |
|---|---|
| `/resources/matchups?role=top&champion=Riven&vs=Mordekaiser` | `/lookup?champion=Riven&champion2=Mordekaiser` (an HTTP 308 from `src/proxy.ts`; both champions in Compare, the lane dropped) |
| `/resources/matchups` with one champion (`vs`, else `champion`, else `vs2`, else `ally`) | `/lookup?champion=<it>` |
| `/lookup?…&lane=MID&queue=flex` | the same page without them: the server ignores both and the page writes its address again without them |
| `/lookup?…&section=matchup` | the first section (Abilities); the address drops it |
| `/admin/matchup-notes` (any `?view=`) | `/admin` (a redirect-only page) |

