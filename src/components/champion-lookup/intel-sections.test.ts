import { describe, expect, it } from "vitest";
import { INTEL_SECTION_TITLES, intelSectionOf, intelSections, sectionParam } from "./intel-sections";

/*
  Champion Intel's sections (intel-sections.tsx): Abilities, and Builds and runes where a champion
  shown has builds. Matchup Intel's Matchup section was removed on 1 Dec 2026 (the owner's request:
  Champion Intel is a quick lookup of abilities and builds and runes); an old link's section=matchup
  reads as the first section and the address drops it.
*/

describe("Champion Intel's sections", () => {
  it("are Abilities, then Builds and runes where any champion shown has builds, and nothing else", () => {
    expect(intelSections({ builds: true })).toEqual(["abilities", "builds"]);
    expect(intelSections({ builds: false })).toEqual(["abilities"]);
    expect(Object.values(INTEL_SECTION_TITLES)).toEqual(["Abilities", "Builds and runes"]);
  });

  it("read an old section=matchup, or any section the page lacks, as the first, which the address leaves out", () => {
    const ids = intelSections({ builds: true });
    expect(intelSectionOf("matchup", ids)).toBe("abilities");
    expect(sectionParam(intelSectionOf("matchup", ids), ids)).toBeNull();
    expect(intelSectionOf("builds", intelSections({ builds: false }))).toBe("abilities");
    expect(intelSectionOf("builds", ids)).toBe("builds");
    expect(sectionParam("builds", ids)).toBe("builds");
    expect(intelSectionOf(null, ids)).toBe("abilities");
  });
});
