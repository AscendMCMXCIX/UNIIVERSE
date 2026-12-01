import { Suspense } from "react";
import { getAppDb } from "@/server/bootstrap";
import { requirePageAccess } from "@/server/auth/page-access";
import type { Db } from "@/server/db/types";
import { loadLookupPage } from "@/server/champion-lookup/view";
import { loadGlobalBuilds } from "@/server/global-builds/load";
import { listChampions } from "@/server/repositories/champions";
import { behindPatch, type LookupChampion } from "@/domain/champion-lookup/view";
import { buildFromAddress, hasteFromAddress, paramOf, rankFromAddress, roleFromAddress } from "@/components/champion-lookup/address";
import { ChampionBuilds, ChampionBuildsLoading } from "@/components/champion-lookup/champion-builds";
import { LookupView } from "@/components/champion-lookup/lookup-view";
import { WS_COLUMN } from "@/components/ui/workspace-classes";
import { cn } from "@/lib/cn";

export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;

/**
 * CHAMPION INTEL (docs/CHAMPION_INTEL.md; Champion Lookup until 24 Nov 2026, at the same address), a
 * sidebar entry of its own (CHAMPION_INTEL, src/lib/nav.ts): choose any champion, or compare two on
 * one aligned board, and read its five abilities, their base cooldowns per rank from Riot's Data
 * Dragon and those cooldowns at an ability haste, its costs, the mechanics Riot's descriptions name,
 * its facts and base statistics, and each champion's builds and runes from the global sample of
 * public matches (docs/GLOBAL_BUILDS.md; LookupView's `builds`, server/global-builds: anonymous
 * counts, cached, streamed in after the abilities so they never wait for it; every category's view
 * at once, one shown at a time), for every signed-in account. The champions, hastes, builds roles
 * and the builds' category come from the address
 * (?champion=<id or name>&haste=<n>&role=<role>&champion2=<id or name>&haste2=<n>&role2=<role>&build=<arena|aram|mayhem>&rank=<rank group>);
 * each champion is checked against the roster. Champions (Champion Intel until 1 Dec 2026) is a quick
 * lookup of abilities and builds and runes only (the owner's request of 1 Dec 2026): Matchup Intel's
 * early-lane band, its lane and queue were removed that day (docs/MATCHUP_INTEL.md), and an old
 * address's `lane=` and `queue=` are ignored and dropped. The page reads the session, the cached
 * roster and current patch, the stored abilities of the champions chosen and their global build
 * counts: no Riot request, no one player's data.
 */
/** One champion's builds, read while the rest of the page is already shown. */
async function Builds({ db, champion }: { db: Db; champion: LookupChampion }) {
  // The stored rows' key is Riot's numeric champion key (the roster's, cached per process).
  const key = (await listChampions(db)).find((c) => c.id === champion.champion.id)?.key;
  const views = key ? await loadGlobalBuilds(db, { key, name: champion.champion.name }) : null;
  return views ? <ChampionBuilds views={views} /> : null;
}

export default async function ChampionIntelPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requirePageAccess();
  const [sp, db] = await Promise.all([searchParams, getAppDb()]);
  const page = await loadLookupPage(db, { champion: paramOf(sp.champion), champion2: paramOf(sp.champion2) });
  const { lookup, second, currentPatch } = page;
  // A second champion with no first (or a first the roster lacks) is the first: its haste goes with it.
  const haste = hasteFromAddress(page.firstFrom === "champion2" ? sp.haste2 : sp.haste);
  const haste2 = hasteFromAddress(sp.haste2);
  // Builds need the game's current patch (the counts are kept by patch). They are anonymous counts
  // of a public sample, nothing about any member or player, so every signed-in account sees them
  // (docs/GLOBAL_BUILDS.md, "The loader"; docs/DATABASE_PERMISSIONS.md).
  const withBuilds = !!currentPatch;
  const buildsOf = (c: LookupChampion | null) =>
    withBuilds && c ? (
      <Suspense fallback={<ChampionBuildsLoading />}>
        <Builds db={db} champion={c} />
      </Suspense>
    ) : undefined;
  const roles: [ReturnType<typeof roleFromAddress>, ReturnType<typeof roleFromAddress>] = [roleFromAddress(page.firstFrom === "champion2" ? sp.role2 : sp.role), second ? roleFromAddress(sp.role2) : null];
  const shown = lookup;
  const source = shown?.version ? `Riot Data Dragon ${shown.version}${shown.patch ? ` · patch ${shown.patch}` : ""}${shown.offline ? " · offline copy" : ""}` : null;
  const behind = shown ? behindPatch(shown.patch, currentPatch) : false;
  return (
    // A word too long for its whole line breaks rather than reach past its box (a phone at a large text
    // size); a word that fits is never broken (break-words, not "anywhere": names stay whole).
    // Two champions take the wide page (100rem), so each column keeps its ranks in columns on a large screen.
    // On a desktop window the page is one screen (docs/CHAMPION_INTEL.md, "One screen on a desktop"): this column is a flex column the board fills.
    <div className={cn("mx-auto break-words", second ? "max-w-[var(--content-wide)]" : "max-w-[var(--content-max)]", WS_COLUMN)} data-testid="champion-lookup">
      <LookupView
        champions={page.champions}
        lookup={lookup}
        second={second}
        initialHaste={haste}
        initialHaste2={second ? haste2 : 0}
        initialRoles={roles}
        initialBuild={buildFromAddress(sp.build)}
        initialRank={rankFromAddress(sp.rank)}
        initialSection={paramOf(sp.section) ?? null}
        builds={{ first: buildsOf(lookup), second: buildsOf(second) }}
        dropped={page.dropped}
        source={
          source ? (
            <>
              <span>{source}</span>
              {behind ? <span className="text-warn"> · the game is on patch {currentPatch}</span> : null}
            </>
          ) : (
            <>Abilities and cooldowns from Riot&apos;s Data Dragon{currentPatch ? <> · patch {currentPatch}</> : null}</>
          )
        }
      />
    </div>
  );
}
