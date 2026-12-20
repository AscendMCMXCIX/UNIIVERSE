import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
  The desktop's own style sheet (styles.css), beside the web's design system it imports: its rules,
  read without its comments and at-rules. What the built page computes from it is release.spec.ts's
  (Chromium) and the native check's (each shell's web view: dragOut).
*/

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/@[\w-]+[^;{}]*;/g, "");
/** Each rule: its selectors and its declarations. */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = "", body = ""]) => ({
  selectors: selector.split(",").map((part) => part.trim()),
  declarations: body
    .split(";")
    .map((part) => part.trim().replace(/\s*:\s*/, ": "))
    .filter(Boolean),
}));

describe("the desktop's style sheet", () => {
  it("makes no image and no link draggable, so nothing of the page can be dragged out of the window and dropped as a file (RV-G2-C2)", () => {
    const dragging = rules.filter(({ declarations }) => declarations.some((declaration) => declaration.startsWith("-webkit-user-drag")));
    expect(dragging.map(({ selectors, declarations }) => ({ selectors: [...selectors].sort(), declarations }))).toEqual([{ selectors: ["a", "img"], declarations: ["-webkit-user-drag: none"] }]);
  });

  it("reads the sheet's rules (not vacuous)", () => {
    expect(rules.map(({ selectors }) => selectors.join(", "))).toEqual(expect.arrayContaining([":root", "#app"]));
  });
});
