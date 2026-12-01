"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { DetailModal } from "@/components/ui/detail-modal";
import { ScrollRow } from "@/components/ui/scroll-row";
import { tabIndicatorClass } from "@/components/ui/tab-bar";
import { isPlainClick, stayOnCurrentPage } from "@/lib/back-to-top";
import { cn } from "@/lib/cn";

export interface ChromeTab {
  key: string;
  href: string;
  label: string;
  /**
   * The whole name read out where `label` is a phone's shorter one (a profile's "History" is
   * "Match History"). A row's tab never shares its name with a destination's on the same screen
   * (a profile's Champion Stats beside "Champions", the bars' link to /lookup: nav.test.ts). What
   * shows is always part of it.
   */
  name?: string;
  testId: string;
  /** False: never fetched ahead of a tap (a profile's sections: nav.ts, prefetchOf). */
  prefetch?: false;
}

/**
 * A phone's sections row: the second row of the top bar (MobileNav), 44px tall either way round,
 * so a page's sections stay in reach however far it scrolls. One component for every set of
 * sections a phone shows there: a profile's (ProfileTabs: Overview, Champion Stats, History, Accounts)
 * and a destination's tabs (Team's Overview, Players, Leaderboards and Matches; Admin Mode's
 * Users & Permissions, Platform Settings and System). The names share the width; with a larger text
 * size they scroll sideways, the current one kept in view, instead of overflowing. Every tab is a
 * link with its own address. The current one, pressed again, keeps the page as it is and goes back
 * to the top, as the current tab does everywhere (src/lib/back-to-top.ts).
 *
 *   replace     moving between them replaces the history entry (a profile's sections: Back leaves
 *               the profile); otherwise each is an entry of its own, as a destination's pages are.
 *   keepScroll  the page decides where a section starts (ScrollOnNavigate leaves it alone): a
 *               profile's land at their own top (ProfileTabs).
 *   onChoose    told which other tab a plain click chose (null for any other press), before the
 *               page changes.
 *   fold        where the names no longer fit the row whole (a larger text size; a profile's on a
 *               320px phone), the row gives way to one 44px button naming the current section
 *               ("Section: History ▾"), which opens a sheet of them all: nothing is cut off or
 *               scrolled out of sight (docs/MOBILE.md, "The sections row"). Static class lists by
 *               the row's own width in rem (FOLD).
 */
export function ChromeTabs({ label, items, current, replace = false, keepScroll = false, onChoose, testId, fold }: { label: string; items: readonly ChromeTab[]; current: string; replace?: boolean; keepScroll?: boolean; onChoose?: (key: string | null) => void; testId: string; fold?: keyof typeof FOLD }) {
  const [sheet, setSheet] = React.useState(false);
  const folded = fold ? FOLD[fold] : null;
  const shown = items.find((t) => t.key === current) ?? items[0];
  return (
    <nav aria-label={label} data-testid={testId} className={folded ? "@container/sections" : undefined}>
      {folded && shown ? (
        <button type="button" onClick={() => setSheet(true)} aria-haspopup="dialog" className={cn("hidden min-h-11 w-full items-center gap-1.5 px-2 text-left text-sm font-medium text-fg", folded.button)} data-testid={`${testId}-fold`}>
          {/* "Section:" read out always, shown while it fits beside the current name (FOLD's `prefix`,
              by the section shown); the name wraps rather than being cut short. */}
          <span className={cn("shrink-0 text-fg-muted", prefixClass(folded, shown.key))}>Section:</span>
          <span className="min-w-0 flex-1 break-words">{shown.label}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-fg-muted" aria-hidden />
        </button>
      ) : null}
      {sheet && folded ? (
        <DetailModal open onClose={() => setSheet(false)} size="sheet" title={label} testId={`${testId}-sheet`}>
          <ul className="flex flex-col gap-1">
            {items.map((t) => {
              const on = t.key === current;
              return (
                <li key={t.key}>
                  <Link
                    href={t.href}
                    replace={replace}
                    scroll={!keepScroll}
                    prefetch={t.prefetch}
                    data-keep-scroll={keepScroll ? "" : undefined}
                    aria-current={on ? "page" : undefined}
                    aria-label={t.name && t.name !== t.label ? t.name : undefined}
                    onClick={(e) => {
                      setSheet(false);
                      if (stayOnCurrentPage(e, on)) return;
                      onChoose?.(!on && isPlainClick(e) ? t.key : null);
                    }}
                    className={cn("flex min-h-12 items-center gap-3 rounded-lg px-3 text-base font-medium", on ? "bg-accent/10 text-fg" : "text-fg-muted hover:bg-surface-2 hover:text-fg")}
                    data-testid={`${t.testId}-sheet`}
                  >
                    <span className="min-w-0 flex-1">{t.label}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </DetailModal>
      ) : null}
      <ScrollRow as="ul" className={cn("flex", folded?.row)} keepCurrentInView current={current}>
        {items.map((t) => {
          const on = t.key === current;
          return (
            <li key={t.key} className="min-w-max flex-1 basis-0">
              <Link
                href={t.href}
                replace={replace}
                scroll={!keepScroll}
                prefetch={t.prefetch}
                data-keep-scroll={keepScroll ? "" : undefined}
                aria-current={on ? "page" : undefined}
                aria-label={t.name && t.name !== t.label ? t.name : undefined}
                onClick={(e) => {
                  if (stayOnCurrentPage(e, on)) return;
                  onChoose?.(!on && isPlainClick(e) ? t.key : null);
                }}
                // 4px a side: the longest set, Team's four names, fits a 320px screen with the bar's
                // gutters at the usual text size. 44px tall either way round: a touch screen's target
                // (STANDARDS.md), under the compact bar's 44px held sideways.
                className={cn("flex min-h-11 items-center justify-center whitespace-nowrap px-1 text-sm font-medium transition-colors duration-150", tabIndicatorClass(on))}
                data-testid={t.testId}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ScrollRow>
    </nav>
  );
}

/**
 * Where each set's names stop fitting the row whole, in the row's own width in rem (so the reader's
 * text size counts), with the 4px a side each tab keeps, and a little to spare for another browser's
 * text widths. Measured with the bundled Inter at 100% text: a profile's four names (Overview,
 * Champion Stats, History, Accounts: 19.6rem, 1 Dec 2026; "Champions" in place of Champion Stats
 * needed 17.7rem) fold below 20rem; Team's four (Overview, Players, Leaderboards, Matches: 18.5rem)
 * below 19rem. A 393px phone's row is 23.6rem at 100% text, 18.9rem at 125% and 15.7rem at 150%; a
 * 360px one's 21.5, 17.2 and 14.3rem; a 320px one's 19.0, 15.2 and 12.7rem. So a profile's four
 * names share the row from a 336px phone at 100% text (a 320px phone shows the fold), and fold at
 * 125% on any phone; Team's share a 320px phone's at 100%.
 *
 * `prefix`: the fold button's "Section:" is shown while it fits beside the name of the section shown
 * (with the button's padding, gaps and chevron: Champion Stats 12.8rem, Leaderboards 12rem, the others
 * 9.2–10.2rem: Overview and Accounts 10.14, Matches 9.77, Players 9.25, History 9.19) and read out only
 * below that, so the name itself is never cut short (whole at 200% text on a 320px phone), and a short
 * name keeps its "Section:" wherever it fits (the review of 1 Dec 2026: one width per set, sized for
 * its longest name, hid it beside Team's Overview at 200% text where it fitted whole). Static class
 * names, one per width, so Tailwind sees each.
 */
const PREFIX_DEFAULT = "@max-[10.5rem]/sections:sr-only";
const FOLD = {
  profile: { row: "@max-[20rem]/sections:hidden", button: "@max-[20rem]/sections:flex", prefix: { champions: "@max-[13rem]/sections:sr-only" } },
  team: { row: "@max-[19rem]/sections:hidden", button: "@max-[19rem]/sections:flex", prefix: { "/leaderboards": "@max-[12.25rem]/sections:sr-only" } },
} as const satisfies Record<string, { row: string; button: string; prefix: Readonly<Record<string, string>> }>;

/** The class that hides the fold button's "Section:" below the width the shown section's name needs beside it. */
function prefixClass(folded: (typeof FOLD)[keyof typeof FOLD], key: string): string {
  return (folded.prefix as Readonly<Record<string, string>>)[key] ?? PREFIX_DEFAULT;
}
