"use client";

import * as React from "react";
import { isPlainClick } from "@/lib/back-to-top";
import { cn } from "@/lib/cn";
import { segmentClass, segmentedGroupClass } from "@/components/ui/segmented";
import { sectionHref } from "@/components/ui/sectioned-workspace";

/*
  CHAMPION INTEL's sections in the one-screen workspace (docs/CHAMPION_INTEL.md, "One screen on a
  desktop"; docs/RESPONSIVE.md, "One-screen desktop pages", pattern b): on a desktop window the board
  shows one part at a time under its champions' headers, chosen in one switch in the board's heading
  (a segmented control, no other navigation): Matchup (Compare with a lane: Matchup Intel's band, which
  led the page before, so it is first and the default there), Abilities, and Builds and runes (where a
  champion shown has builds). Outside the workspace (phones, tablets, touch, short or narrow windows, a
  larger text size) every part is stacked as it always was and the switch is not drawn.

  The section is in the address (`?section=builds`; the first, the default, has none), so a link opens
  it, a reload keeps it, and each switch is an entry of its own, as a section tab's is: Back returns to
  the section before. Its links are plain links (they work before the page's code has run); a plain
  click switches in place. A lane chosen goes to the Matchup section (it is what was asked for); the
  section the address names that the page no longer has (Matchup with the lane gone, Builds with no
  builds) reads as the first.
*/

export type IntelSection = "matchup" | "abilities" | "builds";

export const INTEL_SECTION_TITLES: Record<IntelSection, string> = { matchup: "Matchup", abilities: "Abilities", builds: "Builds and runes" };

/** The sections the page has, in their order: Matchup with a lane, Abilities, Builds and runes where any champion shown has builds. */
export function intelSections(o: { lane: boolean; builds: boolean }): IntelSection[] {
  return [...(o.lane ? (["matchup"] as const) : []), "abilities", ...(o.builds ? (["builds"] as const) : [])];
}

/** The section shown: the one asked for where the page has it, else the first. */
export function intelSectionOf(asked: string | null | undefined, ids: readonly IntelSection[]): IntelSection {
  return (asked && (ids as readonly string[]).includes(asked) ? asked : ids[0]) as IntelSection;
}

/** The address's value for a section: none for the first (the page's own address). */
export function sectionParam(section: IntelSection, ids: readonly IntelSection[]): IntelSection | null {
  return section === ids[0] ? null : section;
}

const here = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

/**
 * The section the page shows, from the address: `initial` (the server's ?section=), then each switch
 * the reader makes (pushed, an entry of its own), Back and Forward (popstate). `reset()` goes back to
 * the default without an entry (a lane chosen: its Matchup is the default).
 */
export function useIntelSection(ids: readonly IntelSection[], initial: string | null) {
  const [asked, setAsked] = React.useState<string | null>(initial);
  const current = intelSectionOf(asked, ids);
  React.useEffect(() => {
    const onPop = () => setAsked(new URLSearchParams(window.location.search).get("section"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const latest = React.useRef(ids);
  React.useLayoutEffect(() => {
    latest.current = ids;
  });
  const choose = React.useCallback((e: React.MouseEvent<HTMLAnchorElement>, id: IntelSection) => {
    // A click that asks for another tab or window is the browser's.
    if (!isPlainClick(e)) return;
    e.preventDefault();
    setAsked((was) => {
      if (intelSectionOf(was, latest.current) !== id) window.history.pushState(window.history.state, "", sectionHref(here(), id, latest.current));
      return id;
    });
  }, []);
  const reset = React.useCallback(() => setAsked(null), []);
  return { current, choose, reset };
}

/**
 * The switch in the board's heading, drawn in the workspace only: the sections as one segmented
 * control of links (the current one aria-current), and at the bar's end what the section adds (the
 * abilities' pager, where its rows take more than one page). Nothing where there is neither.
 */
export function IntelSectionBar({ ids, current, hrefOf, onChoose, trailing, className, barRef }: { ids: readonly IntelSection[]; current: IntelSection; hrefOf: (id: IntelSection) => string; onChoose: (e: React.MouseEvent<HTMLAnchorElement>, id: IntelSection) => void; trailing?: React.ReactNode; className?: string; barRef?: React.Ref<HTMLDivElement> }) {
  if (ids.length < 2 && !trailing) return null;
  return (
    <div ref={barRef} className={cn("hidden min-w-0 items-center justify-between gap-x-4 gap-y-1 border-b border-border px-3 py-1 ws:flex ws:flex-wrap sm:px-4", className)} data-testid="lookup-sections-bar">
      {ids.length > 1 ? (
        <nav aria-label="Champion Intel sections" className={segmentedGroupClass("-ml-2.5")} data-testid="lookup-sections" data-current={current}>
          {ids.map((id) => (
            <a key={id} href={hrefOf(id)} onClick={(e) => onChoose(e, id)} aria-current={id === current ? "page" : undefined} className={segmentClass(id === current, { size: "md" })} data-testid="lookup-section" data-target={id}>
              {INTEL_SECTION_TITLES[id]}
            </a>
          ))}
        </nav>
      ) : (
        <span />
      )}
      {trailing}
    </div>
  );
}
