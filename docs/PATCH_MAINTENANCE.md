# Patch day

What happens when Riot ships a game version, what runs by itself, and the few steps a person (or an engineering session) takes. Riot ships a patch about every two weeks; nothing here needs a deploy unless a step finds a problem.

## What runs by itself

- **`version-check`** (hourly) stores Data Dragon's new version: champions, items, runes, summoner spells, every champion's abilities, and the per-patch digests (`src/server/riot/static/`); and the stat shards' names from CommunityDragon's `perks.json` for the new patch (`latest` while the patch's own file is missing or cannot be read; the stored names stay if it fails: docs/DATA_PIPELINES.md, "Stat shards' names"). Champions' "Changed this patch" marks follow from the digests (`src/domain/champion-lookup/changes.ts`).
- **`/api/health`** alarms on a failed or stale refresh (`staticData`, `digests`; docs/MONITORING.md), and a scheduled Data jobs run fails while it is listed.
- **The patch check on the daily Production check** (since 30 Nov 2026): the scheduled run (05:37 UTC) runs `scripts/patch-check.ts` (step 2 below) against Data Dragon's latest version, public files only, no secret, nothing written. Run only by hand, a format change Riot made would degrade Champions quietly until someone thought to run it. Exit 1 fails the run and its lines go into the `production-check` issue: named a format change when the check listed its problems, otherwise "the patch check could not run" with the check's last line (a file Data Dragon no longer serves, an answer that is not JSON); the step is skipped when the run's install failed; an exception pinned to Riot's old text or array is a warning (an annotation per exception and a line in the run's summary), never a failure; Data Dragon not answering (exit 2: the network, a timeout, a 5xx or 429) is a warning, as an outage is not a format change and `staticData` names a day without Data Dragon. So the run within a day of a patch reads it; the steps below are still the patch day's procedure.
- **The builds' patch window** moves on with the current patch (`patchesAfter`, `src/domain/patch.ts`, handles the yearly rollover 16.24 → 17.1).
- **The season** follows the current patch's major version (17.x is Season 2027): every season view moves by itself (docs/RANKED_PROGRESS.md, "The 2027 ranked year").
- Where a rule meets something it does not know, it degrades honestly in production: no chip, no cost, "not in Riot's data", never a guess.

## The steps (about 15 minutes)

1. **Wait for the new patch** on `/api/health` (`patch`), within an hour of Data Dragon's.
2. **Run the patch check** from a checkout of `main`:

   ```sh
   pnpm exec tsx scripts/patch-check.ts            # Data Dragon's latest version
   pnpm exec tsx scripts/patch-check.ts --version 16.24.1
   ```

   Read only: it downloads Data Dragon's public files into memory and writes nothing. It runs the app's own rules (`compactChampionAbilities`, the cost, cooldown and mechanics rules, the item haste parser and the build path's item kinds) over every champion and item, and prints counts beside the committed offline fixture's: champions, spells, costs per kind, cooldowns per kind, mechanics chips, champions new or gone, abilities whose Riot text, cooldown or cost changed, **exceptions that no longer match** (a mechanics exception pinned to a text hash, a cooldown exception pinned to an array), and items whose ability haste the parser cannot read. It exits 1 when a champion cannot be read, when the share of spells with a resolved cost, the share with a resolved cooldown, or the share with either drops by more than 5 points (`--max-drop`; costs and cooldowns are held apart because nearly every spell's cost resolves, so a break of the cooldown rules alone would move the combined share by only about 4 points), when the mechanics chips per champion fall by more than 5%, or when an item's haste cannot be read: a format change. It also exits 1 for a file Data Dragon no longer serves (a 4xx) or an answer that is not JSON, and 2 when Data Dragon did not answer (the network, a timeout, a 5xx or 429: an outage, not a format change; since 30 Nov 2026). Exceptions that no longer match never change the exit code: they are for review (step 4).

   On 27 Nov 2026 against 16.23.1: 173 champions, 0 unreadable, 680 of 692 spells with a cost or cooldown (650 with a cost, 623 with a cooldown; as at 16.22.1), 1,015 mechanics chips, 1 ability text, 1 cooldown and 2 costs changed, no stale exception, 72 of 72 haste items read.
3. **Read Admin → Data & Integrations:** the new version's digest counts and "Changed this patch".
4. **A stale exception** (step 2 names it): open its entry (`NOT_THE_MECHANIC` in `src/domain/champion-lookup/mechanics.ts`, `NOT_THE_COOLDOWN` in `cooldown.ts`), read Riot's new text or array, and either pin the exception to the new hash or array (the evidence still holds) or remove it (Riot fixed the data). A dedicated pull request, with its test.
5. **A format change** (step 2 exits 1): follow docs/CHAMPION_INTEL.md, "Data": update the rules in both `src/server/riot/static/abilities.ts` and `scripts/static/build-ability-fixture.mjs`, bump `ABILITY_RULES_FORMAT` in both, and rebuild the fixture.
6. **Ability ranges**, where they are in use: the ranges' review (`--check`, docs/CHAMPION_INTEL.md). (Matchup Intel's reviewed notes and their re-review per patch were retired on 1 Dec 2026: docs/MATCHUP_INTEL.md.) Across the yearly rollover the patch count uses `patchesAfter`, so 16.24 → 17.1 counts as one patch.
7. **The browser tests' pin** (`E2E_DDRAGON_VERSION` in `e2e/ddragon-version.ts`, 16.22.1, the offline fixture's version) stays where it is on patch day: the specs then see the same champions whatever Riot ships. Bump it only in a dedicated pull request: rebuild the fixture (`node scripts/static/build-ability-fixture.mjs --version X`), check it (`CHAMPION_FULL_JSON=… pnpm vitest run src/server/riot/static/abilities.test.ts`), rebuild the item digest (`node scripts/static/build-item-digest.mjs --version X`), and update what the specs read from the pin (the `lookup-source` text in `e2e/champion-lookup.spec.ts`, the demo's patches).

## Once a year

- **The ranked year** (early January): Riot resets ranks; each account's ladder ends at its own reset reading. When Riot publishes the date, set `RANKED_2027_FROM` and `confirmed: true` in `src/domain/ranked-year.ts` (docs/RANKED_PROGRESS.md, "The 2027 ranked year"). A year after 2027 needs its entry in `RANKED_YEARS` before its first day: from the first patch of a game version with none (18.1, Riot's 28.1), `/api/health` lists `ranked-year` as failing and the scheduled Data jobs run fails, naming the entry to add (docs/RANKED_PROGRESS.md, "After 2027: the guard").
- **The Production check's first weeks of a season:** Champion Stats' empty list for the lineup's first player is a warning, not a failure, whenever the player has stored games in other seasons but none in the current one ("No games stored for Season …"), on any date since 1 Dec 2026 (`emptyChampionList`, `scripts/all-champions-workspace-facts.mjs`); any other empty list fails.
- **The 60-day schedule rule:** GitHub stops a repository's schedules 60 days after its last commit (docs/DEPLOYMENT.md §4 b).
