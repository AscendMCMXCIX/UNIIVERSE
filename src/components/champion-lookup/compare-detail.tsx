"use client";

import * as React from "react";
import { ChevronLeft } from "lucide-react";
import type { LookupChampion } from "@/domain/champion-lookup/view";
import { SLOTS, type Slot } from "@/domain/champion-lookup/types";
import { SLOT_NAMES } from "@/domain/champion-lookup/words";
import { segmentClass, segmentedGroupClass } from "@/components/ui/segmented";
import { cn } from "@/lib/cn";
import { AbilityDetails, AbilitySummary, SlotKey } from "./ability-list";
import { BaseStatsPanel, type StatLine } from "./base-stats";

/*
  COMPARE's band in the one-screen workspace (docs/CHAMPION_INTEL.md, "One screen on a desktop"): on
  a desktop window an ability row of Compare opens in the rows' place, never growing the page, as one
  band under both champions' headers: the slot chosen for both champions side by side, each column
  under its champion (the row's figures, then Riot's whole description and the rest an opened row
  says), level with each other, as the aligned board's opened row was. Its controls, in the board's
  section switch, go back to the five rows (or Escape), and move between the slots and the base
  statistics (both tables side by side, their rows level) without going back. Outside the workspace the rows fold open in place as
  they always did, and this band is never drawn.
*/

export type CompareShown = Slot | "stats";

export interface CompareColumn {
  look: LookupChampion | null;
  name: string;
  haste: number;
  ranks: number;
  statLines: readonly StatLine[];
  changedSince: string | null;
  changedTwin: string | null;
}

function ColumnDetail({ column, shown }: { column: CompareColumn; shown: CompareShown }) {
  if (shown === "stats") {
    if (!column.statLines.length) return <p className="text-sm text-fg-muted">{column.name}&apos;s base statistics aren&apos;t stored yet.</p>;
    return <BaseStatsPanel lines={column.statLines} name={column.name} changedSince={column.changedSince} changedTwin={column.changedTwin} label={`${column.name}'s base stats`} />;
  }
  const ability = column.look?.abilities?.find((a) => a.slot === shown) ?? null;
  if (!ability) return <p className="py-2 text-sm text-fg-muted">{column.name}&apos;s abilities aren&apos;t stored yet.</p>;
  return (
    <div className="@container/cell min-w-0" style={{ "--lookup-ranks": column.ranks } as React.CSSProperties} data-testid="lookup-detail-ability" data-slot={ability.slot}>
      <AbilitySummary ability={ability} haste={column.haste} mode="compare" ranks={column.ranks} />
      {/* The column's whole width (not indented under the name as an opened row is): the longest description, Aurelion Sol's R, keeps to the frame at 1366 × 657. */}
      <div className="pb-1">
        <AbilityDetails ability={ability} />
      </div>
    </div>
  );
}

/**
 * The band's controls, in the board's section switch while the band is open (one bar, no second
 * heading): back to the five rows, then the slots and the base statistics.
 */
export function CompareDetailControls({ shown, onShow, onClose }: { shown: CompareShown; onShow: (next: CompareShown) => void; onClose: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="lookup-detail-controls">
      <button type="button" onClick={onClose} className="inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-sm font-medium text-fg-muted transition-colors hover:text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" data-testid="lookup-detail-back">
        <ChevronLeft className="h-4 w-4" aria-hidden />
        All abilities
      </button>
      <div role="group" aria-label="Shown for both champions" className={segmentedGroupClass()} data-testid="lookup-detail-choices">
        {SLOTS.map((slot) => (
          <button key={slot} type="button" aria-pressed={shown === slot} onClick={() => onShow(slot)} className={segmentClass(shown === slot, { size: "md", className: "min-w-9 px-2.5" })} data-testid="lookup-detail-choice" data-value={slot}>
            <span aria-hidden>{slot}</span>
            <span className="sr-only">{SLOT_NAMES[slot]}</span>
          </button>
        ))}
        <button type="button" aria-pressed={shown === "stats"} onClick={() => onShow("stats")} className={segmentClass(shown === "stats", { size: "md" })} data-testid="lookup-detail-choice" data-value="stats">
          Base stats
        </button>
      </div>
    </div>
  );
}

/** The band: the shown part for both champions, each in its column (its controls are in the board's section switch: CompareDetailControls). */
export function CompareDetail({ id, shown, columns, ref }: { id: string; shown: CompareShown; columns: readonly [CompareColumn, CompareColumn]; ref?: React.Ref<HTMLElement> }) {
  const [a, b] = columns;
  const label = shown === "stats" ? `Base stats: ${a.name} and ${b.name}` : `${SLOT_NAMES[shown]}: ${a.name} and ${b.name}`;
  return (
    <section ref={ref} id={id} aria-label={label} className="grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)]" data-testid="lookup-detail" data-detail={shown}>
      <span aria-hidden className="flex justify-center pt-2 @min-[59.25rem]/board:pt-3">
        {shown === "stats" ? null : <SlotKey slot={shown} />}
      </span>
      <div className={cn("min-w-0 px-3", shown === "stats" ? "py-3" : "pb-2")} data-panel-detail="1">
        <ColumnDetail column={a} shown={shown} />
      </div>
      <div className={cn("min-w-0 border-l border-border px-3", shown === "stats" ? "py-3" : "pb-2")} data-panel-detail="2">
        <ColumnDetail column={b} shown={shown} />
      </div>
    </section>
  );
}
