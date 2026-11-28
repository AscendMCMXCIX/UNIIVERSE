"use client";

import * as React from "react";
import { LEVEL_LABELS, SOURCE_KINDS, parseRef, type NotePoint, type NoteSource } from "@/domain/matchup/notes";
import { WIKI_CREDIT, WIKI_LICENCE, WIKI_LICENCE_URL } from "@/domain/matchup/words";
import { Fold } from "@/components/ui/fold";
import { PagedFooter, usePagedRows } from "@/components/ui/paged-list";
import { useWorkspaceSection } from "@/components/ui/workspace";
import { cn } from "@/lib/cn";

/*
  MATCHUP INTEL's reviewed notes, their points and sources (docs/MATCHUP_INTEL.md; matchup-band.tsx
  draws the block around them). Outside the one-screen workspace as they always were: the first
  points within their lines, "N more · sources" opening the rest and the sources in place. In the
  workspace (Champion Intel's Matchup section on a desktop window) every point is a row of pages of
  what fits the block's height (usePagedRows, the cumulative measure: points of several lengths), the
  sources always shown under them and the pager in the block's footer: nothing clamped, nothing opened
  that grows the page.
*/

/** One point as the band draws it: its note's scope, its words, the levels it is about, the abilities it rests on. */
export interface BandPoint {
  key: string;
  scope: string;
  text: string;
  levels: NotePoint["levels"];
  refs: readonly string[];
}

/** An ability a point rests on: its key tile and, in words, whose it is. */
function Ref({ refText, names }: { refText: string; names: Readonly<Record<string, string>> }) {
  const r = parseRef(refText);
  if (!r) return null;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-fg-muted" data-testid="matchup-ref" data-ref={refText}>
      <span aria-hidden className="grid h-4 w-4 shrink-0 place-items-center rounded-sm border border-border-strong bg-surface-2 text-2xs font-bold leading-none text-fg" data-slot={r.slot}>
        {r.slot}
      </span>
      <span>
        {names[r.champion] ?? r.champion} {r.slot === "P" ? "passive" : r.slot}
      </span>
    </span>
  );
}

function PointItem({ point, names, rowProps }: { point: BandPoint; names: Readonly<Record<string, string>>; rowProps?: Record<string, string | number | undefined> }) {
  return (
    <li className="text-sm text-fg" data-testid="matchup-point" data-scope={point.scope} {...rowProps}>
      {point.levels ? <span className="label-text mr-1.5 text-fg-subtle">{LEVEL_LABELS[point.levels]}</span> : null}
      {point.text}{" "}
      <span className="inline-flex flex-wrap gap-x-2 align-middle">
        {point.refs.map((r) => (
          <Ref key={r} refText={r} names={names} />
        ))}
      </span>
    </li>
  );
}

/** A link in the sources' running text: the accent and an underline at rest, never colour alone (docs/STANDARDS.md, WCAG 1.4.1). */
const LINK = "text-accent underline underline-offset-2 hover:text-accent-strong";

export function Sources({ sources }: { sources: readonly NoteSource[] }) {
  return (
    <ul className="space-y-1 text-xs text-fg-muted" data-testid="matchup-sources">
      {sources.map((s, i) => (
        <li key={i}>
          <span className="text-fg-subtle">{SOURCE_KINDS[s.kind]}: </span>
          {s.url ? (
            <a href={s.url} target="_blank" rel="noopener noreferrer" className={LINK} data-testid="matchup-source-link">
              {s.title}
            </a>
          ) : (
            s.title
          )}
          <span className="text-fg-subtle"> · patch {s.patch}</span>
          {s.kind === "wiki" ? (
            <span className="text-fg-subtle">
              {" "}
              · written in our own words from {WIKI_CREDIT},{" "}
              <a href={WIKI_LICENCE_URL} target="_blank" rel="noopener noreferrer" className={LINK} data-testid="matchup-licence-link">
                {WIKI_LICENCE}
              </a>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const pointKey = (p: BandPoint) => p.key;
const POINT_WORDS = { one: "point", many: "points" } as const;

/**
 * The points and the sources: the flow's (the first within `clamp`'s lines, the fold with the rest and
 * the sources; `after`, a hidden note's line, under it) or the workspace's pages of every point, the
 * sources and `after` held above the pager.
 */
export function NotesPoints({ first, rest, sources, names, clamp, lines, summary, after }: { first: readonly BandPoint[]; rest: readonly BandPoint[]; sources: readonly NoteSource[]; names: Readonly<Record<string, string>>; clamp: string; lines: number; summary: React.ReactNode; after?: React.ReactNode }) {
  const paged = useWorkspaceSection()?.paged ?? false;
  const all = React.useMemo(() => [...first, ...rest], [first, rest]);
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const listRef = React.useRef<HTMLUListElement | null>(null);
  const footRef = React.useRef<HTMLDivElement | null>(null);
  const pagerFootRef = React.useRef<HTMLDivElement | null>(null);
  const list = usePagedRows({ rows: all, keyOf: pointKey, words: POINT_WORDS, testId: "matchup-points", label: "Note pages", region: "notes", probeRem: 1.5, mode: "cumulative", active: paged, cardRef, listRef, footRef });
  if (!paged)
    return (
      <>
        <ul className={cn("mt-1 space-y-1", clamp)} data-testid="matchup-points" data-lines={lines}>
          {first.map((p) => (
            <PointItem key={p.key} point={p} names={names} />
          ))}
        </ul>
        <Fold variant="inline" tone="accent" summary={summary} testId="matchup-notes-more" bodyClassName="space-y-2" data-notes-fold="">
          {rest.length ? (
            <ul className="space-y-1">
              {rest.map((p) => (
                <PointItem key={p.key} point={p} names={names} />
              ))}
            </ul>
          ) : null}
          <Sources sources={sources} />
        </Fold>
        {after}
      </>
    );
  return (
    <div ref={cardRef} className="flex min-h-0 flex-1 flex-col" {...list.regionProps}>
      <ul ref={listRef} className="mt-1 space-y-1" data-testid="matchup-points" {...list.listProps}>
        {list.shown.map((p) => (
          <PointItem key={p.key} point={p} names={names} rowProps={{ ...list.rowProps(p) }} />
        ))}
      </ul>
      {/* Under the points, held above the block's foot: a hidden note's line, the sources, the pager (the pages end above all three). */}
      <div ref={footRef} className="mt-auto space-y-2 pt-3">
        {after}
        <Sources sources={sources} />
        <PagedFooter footRef={pagerFootRef} pager={list.pagerProps} testId={list.footTestId} className="-mx-3 -mb-2.5 sm:-mx-4" />
      </div>
    </div>
  );
}
