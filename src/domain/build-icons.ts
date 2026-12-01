/*
  The shapes a build's parts are drawn with (moved here from domain/champion-builds on 30 Nov 2026,
  so Champion Intel's global builds and the team's builds share them; the builds module re-exports
  them). Types only.
*/

/** A Riot image with its name, as the page draws it (the same shape as Match History's icons). */
export interface BuildIcon {
  url: string;
  name: string;
}

/**
 * Turns the counted ids into icons with names (the server's static data: names and Data Dragon's
 * URLs). One the static data cannot name still gets an icon, with an empty URL and a plain name
 * ("Item 3078"): the page draws a stand-in, and a choice is never dropped or replaced for it.
 */
export interface IconResolver {
  item(id: number): BuildIcon;
  rune(id: number): BuildIcon;
  spell(key: number): BuildIcon;
  /** A stat shard in its row (0 offense, 1 flex, 2 defense). */
  shard(id: number, row: number): BuildIcon;
  /**
   * Whether the static data names an item or a rune; true where there is no static data to ask.
   * Optional: Champion Intel's global builds read it (a value counted on an older patch may hold an
   * item removed since), a resolver without it names everything.
   */
  known?(kind: "item" | "rune", id: number): boolean;
}

/** An ability's key: Q, W, E or R. */
export type SkillKey = "Q" | "W" | "E" | "R";
