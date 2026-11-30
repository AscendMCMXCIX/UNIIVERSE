import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { itemClasses, skillMaxOrder, startingSet, type BuildItemInfo } from "./champion-builds";

/*
  The build-counting rules the global builds' collector reads (docs/GLOBAL_BUILDS.md, "What is
  counted"): the item rules on Data Dragon's own item.json (16.22.1, every Summoner's Rift item),
  the starting set, and the skill order with each ability's own ranks.
*/

const fixture = JSON.parse(readFileSync(join(__dirname, "..", "..", "tests", "fixtures", "ddragon-16.22.1-item-builds.json"), "utf8")) as { version: string; items: Record<string, BuildItemInfo & { name: string }> };

describe("the item rules on Data Dragon 16.22.1's items", () => {
  const classes = itemClasses(fixture.items);
  const completed = new Set(classes.completed);
  const boots = new Set(classes.boots);
  const name = (id: string) => fixture.items[id]!.name;

  it("count an item that only turns into another as completed when bought", () => {
    for (const id of ["3004", "3003", "3119", "2526"]) expect(completed.has(id), name(id)).toBe(true); // Manamune, Archangel's Staff, Winter's Approach, Whispering Circlet
    for (const id of ["3042", "3040", "3121", "2530"]) expect(completed.has(id), name(id)).toBe(false); // what they turn into: never bought
  });

  it("count legendary items, never their components, starters, consumables, trinkets or the support item", () => {
    for (const id of ["3078", "3031", "3089", "6672", "3157", "3071", "3190", "3041"]) expect(completed.has(id), name(id)).toBe(true);
    for (const id of ["3070", "1036", "1038", "1058", "3133", "3044", "2421", "1054", "1055", "1056", "1082", "1101", "1102", "1103", "3865", "3869", "3877", "2003", "2031", "2055", "3340", "3363", "3364"]) expect(completed.has(id), name(id)).toBe(false);
  });

  it("sort boots of the second tier and later apart, Gunmetal Greaves (no Boots tag) among them; Boots itself is a component", () => {
    for (const id of ["3006", "3047", "3111", "3020", "3158", "3009", "3008", "3172", "3174"]) expect(boots.has(id), name(id)).toBe(true);
    expect(boots.has("1001")).toBe(false);
    for (const id of boots) expect(completed.has(id), name(id)).toBe(false);
  });

  it("know every Rift item, and nothing else", () => {
    expect(classes.known).toHaveLength(Object.keys(fixture.items).length);
    expect(classes.known).toContain("1001");
    expect(classes.known).not.toContain("3042999");
  });
});

describe("the starting set", () => {
  it("is what was bought in the first minute less what was sold in it, repeats kept, ascending", () => {
    expect(startingSet([[1000, 1055], [1400, 2003], [1800, 2003], [61_000, 1036]])).toEqual([1055, 2003, 2003]);
    expect(startingSet([[1000, 1055], [2000, 2003], [9000, 1056]], [[8000, 1055]])).toEqual([1056, 2003]);
    // A sale after the first minute is not the start's.
    expect(startingSet([[1000, 1055]], [[70_000, 1055]])).toEqual([1055]);
  });
});

describe("the skill order", () => {
  const usual = { 1: 5, 2: 5, 3: 5, 4: 3 } as const;
  // Q, W, E, then Q at every chance, R at 6, 11 and 16 (a game to level 13).
  const qew = [1, 2, 3, 1, 1, 4, 1, 3, 1, 3, 4, 3, 3];

  it("names the skills in the order they reached their last rank, then the rest by points, with the first three points", () => {
    expect(skillMaxOrder(qew, usual)).toEqual({ order: ["Q", "E", "W"], first: ["Q", "W", "E"] });
  });

  it("reads each ability's own last rank: six ranks are not maxed at five", () => {
    const six = { 1: 6, 2: 6, 3: 6, 4: 3 } as const; // Aphelios-like
    // Q at 5 points is not maxed with 6 ranks; W reaches 6 first.
    const skills = [1, 2, 2, 1, 2, 4, 2, 1, 2, 1, 4, 2, 1, 3];
    expect(skillMaxOrder(skills, six)?.order).toEqual(["W", "Q", "E"]);
    expect(skillMaxOrder(skills, usual)?.order).toEqual(["W", "Q", "E"]);
    expect(skillMaxOrder([1, 2, 1, 3, 1, 4, 1, 2, 1, 2, 4], six)).toBeNull(); // Q at 5 of 6: nothing maxed yet
  });

  it("counts R with the others only where it is levelled like them (Udyr), never an ultimate", () => {
    const udyr = { 1: 6, 2: 6, 3: 6, 4: 6 } as const;
    const skills = [4, 1, 4, 2, 4, 3, 4, 4, 4, 1, 1, 1, 1, 1, 2];
    expect(skillMaxOrder(skills, udyr)?.order).toEqual(["R", "Q", "W", "E"]);
    expect(skillMaxOrder(qew, usual)?.order).not.toContain("R");
  });

  it("says nothing when no skill was maxed, when two unmaxed skills are level, or with fewer than three points", () => {
    expect(skillMaxOrder([1, 2, 3, 1, 1, 4, 1], usual)).toBeNull();
    expect(skillMaxOrder([1, 2, 3, 1, 1, 4, 1, 1, 2, 3], usual)).toBeNull(); // Q maxed, W and E at 2 each
    expect(skillMaxOrder([1, 2], usual)).toBeNull();
  });
});
