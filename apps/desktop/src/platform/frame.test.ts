import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { outlineOf, patternOf } from "../router/route-pattern";
import { ROUTES } from "../router/routes";
import { CONNECTING_LINE } from "./session-screens";
import { PATTERN_KEY } from "./web-folder";

/*
  The first frame's script (index.html; 8s, ADR 0022 decision 1), run here on a stand-in page: it
  shows the outline of the layout the stored route pattern names, by the router's own rule
  (route-pattern.ts), for every route; the neutral one for anything else, for the routes whose layout
  depends on rights and when the storage cannot be read; and after 2 s "Connecting to the server…",
  while the frame is still there. It reads one key, web-folder.ts's, and writes nothing.
*/

const desktop = join(dirname(fileURLToPath(import.meta.url)), "../..");
const html = readFileSync(join(desktop, "index.html"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
/** The page's classic scripts: those with no attributes at all. */
const classic = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!);
/** The outlines index.html draws, by name, and whether each starts hidden. */
const outlines = [...html.matchAll(/<div data-frame-outline="(\w+)"([^>]*)>/g)].map((match) => ({ name: match[1]!, hidden: /\shidden(\s|$|>)/.test(`${match[2]!} `) }));

interface Run {
  /** The outlines shown once the script ran. */
  shown: string[];
  /** The keys it read. */
  reads: string[];
  /** What it wrote to the storage. */
  writes: number;
  /** Its timers: when each runs, and what it does. */
  timers: Array<{ ms: number; run: () => void }>;
  line: { textContent: string };
  frame: { isConnected: boolean };
}

/** Runs the frame's script with `stored` as the stored value, or with a storage that refuses (an Error). */
function runFrame(stored: string | null | Error): Run {
  const reads: string[] = [];
  let writes = 0;
  const elements = outlines.map((outline) => ({ ...outline, getAttribute: (name: string) => (name === "data-frame-outline" ? outline.name : null) }));
  const line = { textContent: "" };
  const frame = {
    isConnected: true,
    querySelectorAll: (selector: string) => (selector === "[data-frame-outline]" ? elements : []),
    querySelector: (selector: string) => (selector === "[data-frame-line]" ? line : null),
  };
  const timers: Run["timers"] = [];
  const storage = {
    getItem: (key: string) => {
      if (stored instanceof Error) throw stored;
      reads.push(key);
      return stored;
    },
    setItem: () => void (writes += 1),
    removeItem: () => void (writes += 1),
  };
  const page = { querySelector: (selector: string) => (selector === "[data-frame]" ? frame : null) };
  new Function("document", "window", "setTimeout", "localStorage", classic[0]!)(page, { localStorage: storage }, (run: () => void, ms: number) => void timers.push({ run, ms }), storage);
  return { shown: elements.filter((element) => !element.hidden).map((element) => element.name), reads, writes, timers, line, frame };
}

describe("the first frame (index.html)", () => {
  it("has one classic script, the frame's, and an outline per layout of which only the neutral one shows at first", () => {
    expect(classic).toHaveLength(1);
    expect(outlines.map((outline) => outline.name).sort()).toEqual(["app", "neutral", "plain"]);
    expect(outlines.filter((outline) => !outline.hidden).map((outline) => outline.name)).toEqual(["neutral"]);
    expect(new Set(ROUTES.map((route) => outlineOf(route)))).toEqual(new Set(outlines.map((outline) => outline.name)));
  });

  it.each(ROUTES.map((route) => [patternOf(route), outlineOf(route)]))("shows %s's layout: %s", (pattern, outline) => {
    expect(runFrame(pattern).shown).toEqual([outline]);
  });

  it("gives the start page, the routes whose layout depends on rights and the public pages the neutral outline", () => {
    for (const pattern of ["/", "/admin", "/admin/users", "/admin/people/access", "/public", "/public/leaderboards"]) expect(runFrame(pattern).shown, pattern).toEqual(["neutral"]);
  });

  it("gives anything that is not a pattern, a missing one and a storage that refuses the neutral outline", () => {
    const values: Array<string | null | Error> = [null, "", "players", "/players/42", "/players/[id]?tab=roles", "/players/[id]#top", "/players/[id]/../admin", "/Players", "//team", "/team/", "javascript:alert(1)", "https://example.invalid/team", " /team", new DOMException("refused", "SecurityError") as Error];
    for (const value of values) expect(runFrame(value).shown, String(value)).toEqual(["neutral"]);
  });

  it("reads only web-folder.ts's key, and writes nothing", () => {
    const run = runFrame("/team");
    expect(run.reads).toEqual([PATTERN_KEY]);
    expect(run.writes).toBe(0);
  });

  it("adds start.ts's line after 2 s while the frame is still there, and nothing once the start has replaced it", () => {
    const run = runFrame(null);
    expect(run.timers.map((timer) => timer.ms)).toEqual([2000]);
    expect(run.line.textContent).toBe("");
    run.timers[0]!.run();
    expect(run.line.textContent).toBe(CONNECTING_LINE);
    const replaced = runFrame("/team");
    replaced.frame.isConnected = false;
    replaced.timers[0]!.run();
    expect(replaced.line.textContent).toBe("");
  });
});
