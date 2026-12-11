"use client";

import { championArtUrl } from "@/domain/player-card";
import { RemoteImage } from "@/components/ui/remote-image";
import { cn } from "@/lib/cn";
import { imageSrc } from "@/lib/image-src";

/*
  The champion-row art recipe, shared (2 Dec 2026, the owner's request to bring the champion splash back to Champion Stats'
  entries): the champion's own splash along a row's left part, faint (a quarter opacity) and fading into the panel through a
  mask, a little brighter while the row is pointed at. First drawn by the Overview's "Roles & champion pools" rows
  (sortable-pool.tsx), now also behind each Champion Stats row (all-champions.tsx).
  - The row is `relative isolate` (the layer sits at -z-10 inside it, above the row's own background, below its content).
  - Static and lazy (no blur, no filter): below md the champion's tile (about 40–50 KB) rather than the full splash
    (150–200 KB) for a strip this small at this opacity.
  - Decorative: aria-hidden, an empty alt, no pointer events; a broken image shows nothing (RemoteImage).
*/

/** Which group the row names: the pool rows are a plain `group`, Champion Stats' rows `group/row`. Written out whole, for Tailwind. */
const HOVER = {
  group: "group-hover:opacity-40",
  row: "group-hover/row:opacity-40",
} as const;

export function ChampionRowArt({ championId, group = "group", className, testId = "row-art" }: { championId: string; /** The row's group name, for the brighter art while it is pointed at. */ group?: keyof typeof HOVER; /** The layer's width and corners where they differ from the recipe's (three fifths of the row). */ className?: string; testId?: string }) {
  return (
    <span aria-hidden className={cn("pointer-events-none absolute inset-y-0 left-0 -z-10 w-3/5 overflow-hidden [mask-image:linear-gradient(to_right,black_20%,transparent)]", className)} data-testid={testId}>
      <picture className="contents">
        <source media="(max-width: 767px)" srcSet={imageSrc(championArtUrl({ championId, skinNum: 0 }, "tiles"))} />
        <RemoteImage src={championArtUrl({ championId, skinNum: 0 }, "splash")} alt="" loading="lazy" decoding="async" className={cn("h-full w-full object-cover object-[60%_22%] opacity-25 transition-opacity duration-300", HOVER[group])} />
      </picture>
    </span>
  );
}
