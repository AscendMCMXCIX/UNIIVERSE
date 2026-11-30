"use client";

import * as React from "react";
import { DEFAULT_GLOBAL_CATEGORY, type GlobalCategory } from "@/domain/global-builds";
import type { RiftGroup } from "@/domain/global-builds-words";
import type { Role } from "@/domain/roles";

/*
  What a champion's builds section shows (docs/CHAMPION_INTEL.md, "Builds and runes"), held by the
  page's view (LookupView), which writes it to the address:
  - the role, each column's own (role, role2), swapped with its champion and dropped when the
    champion changes;
  - the category (Summoner's Rift, Arena, ARAM: Mayhem), the page's (build=): both columns of
    Compare read the same category, so changing either column's choice changes both, and Swap, ✕
    and a new champion keep it. Not Matchup Intel's queue (queue=), which only its band reads;
  - in Compare, which group of Summoner's Rift's parts both columns show (Runes and spells, Early
    items, Full build: so the board fits a desktop window), the page's, not in the address;
  - whether it sits in a column of Compare (its rows then take the board's own, so the two
    champions' parts line up), and Matchup Intel's lane (the role shown where none is chosen).
  Outside the page (a test) the section keeps its own, as one champion's.
*/

export interface BuildsChoice {
  /** The role chosen; null for the section's default (the champion's most common role). */
  role: Role | null;
  setRole: (role: Role | null) => void;
  /** The category shown (Summoner's Rift by default). */
  category: GlobalCategory;
  setCategory: (category: GlobalCategory) => void;
  /** Compare: the group of Summoner's Rift's parts both columns show. */
  group?: RiftGroup;
  setGroup?: (group: RiftGroup) => void;
  /** The section sits in a column of Compare's board (its subgrid rows), not across one champion's. */
  compare?: boolean;
  /** Matchup Intel's lane (Compare with a lane chosen): the role shown when none is chosen, where the champion has builds in it. */
  lane?: Role | null;
}

const BuildsChoiceContext = React.createContext<BuildsChoice | null>(null);

export function BuildsChoiceProvider({ value, children }: { value: BuildsChoice; children: React.ReactNode }) {
  return <BuildsChoiceContext.Provider value={value}>{children}</BuildsChoiceContext.Provider>;
}

/** The column's choices and their setters, or a state of the section's own where no page holds one. */
export function useBuildsChoice(): BuildsChoice {
  const held = React.useContext(BuildsChoiceContext);
  const [role, setRole] = React.useState<Role | null>(null);
  const [category, setCategory] = React.useState<GlobalCategory>(DEFAULT_GLOBAL_CATEGORY);
  const [group, setGroup] = React.useState<RiftGroup>("runes");
  return held ?? { role, setRole, category, setCategory, group, setGroup };
}
