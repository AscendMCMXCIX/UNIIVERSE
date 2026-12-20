// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { DRAG_OUT_PROBE, dragOutProblems } from "../../scripts/native-check-modes.mjs";
import { stopDragsOut } from "./drag-out";

/*
  drag-out.ts in a real DOM (jsdom, which has no DragEvent: a plain Event of the same type and init
  stands in for it). start.ts's half, that the start installs it first, is start.test.ts's; Chromium's
  and each shell's web view's, release.spec.ts's and the native check's (dragOut).
*/

/** A dragstart dispatched on `target`, bubbling and cancelable as the web view's are: whether it came back cancelled. */
const dragStart = (target: EventTarget) => {
  const event = new Event("dragstart", { bubbles: true, cancelable: true });
  return { returned: target.dispatchEvent(event), cancelled: event.defaultPrevented };
};

const removers: Array<() => void> = [];
afterEach(() => {
  for (const remove of removers.splice(0)) remove();
  document.body.replaceChildren();
});

describe("stopDragsOut (RV-G2-C2)", () => {
  it("cancels a dragstart on an image, a link and a selection's text, before the page's own handlers, which still see it", () => {
    const image = document.body.appendChild(document.createElement("img"));
    const link = document.body.appendChild(document.createElement("a"));
    link.href = "/team";
    const text = document.body.appendChild(document.createElement("p")).appendChild(document.createTextNode("a selection"));
    // The page's own handlers: one that stops the drag where it lands, one on the document after it.
    const seen: Array<{ on: string; cancelled: boolean }> = [];
    image.addEventListener("dragstart", (event) => {
      seen.push({ on: "image", cancelled: event.defaultPrevented });
      event.stopPropagation();
    });
    document.addEventListener("dragstart", (event) => void seen.push({ on: "document", cancelled: event.defaultPrevented }));
    removers.push(stopDragsOut(document));

    expect(dragStart(image)).toEqual({ returned: false, cancelled: true });
    expect(dragStart(link)).toEqual({ returned: false, cancelled: true });
    expect(dragStart(text)).toEqual({ returned: false, cancelled: true });
    expect(seen).toEqual([
      { on: "image", cancelled: true },
      { on: "document", cancelled: true },
      { on: "document", cancelled: true },
    ]);
  });

  it("leaves other events alone: a drop into the window, a dragover, a click", () => {
    removers.push(stopDragsOut(document));
    for (const type of ["drop", "dragover", "dragenter", "click"]) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      expect(document.body.dispatchEvent(event)).toBe(true);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it("returns its uninstall, after which a dragstart is the page's again", () => {
    const image = document.body.appendChild(document.createElement("img"));
    const remove = stopDragsOut(document);
    expect(dragStart(image).cancelled).toBe(true);
    remove();
    expect(dragStart(image)).toEqual({ returned: true, cancelled: false });
  });
});

describe("the native check's probe in this DOM (dragOut, native-check-modes.mjs)", () => {
  /** The probe's answer, run as the page runs it, and what it left in the page. */
  const probe = async () => {
    const seen: unknown = await (new Function(`return (async () => { ${DRAG_OUT_PROBE} })();`) as () => Promise<unknown>)();
    return { seen, left: document.body.childNodes.length };
  };
  /** jsdom has no -webkit-user-drag: those two problems stay here; Chromium's and the web views' answers are release.spec.ts's and the native check's. */
  const UNSTYLED = ['an image\'s -webkit-user-drag was not given, not "none"', 'a link\'s -webkit-user-drag was not given, not "none"'];

  it("finds every dragstart cancelled under stopDragsOut, the image's despite its own handler, and removes what it made", async () => {
    removers.push(stopDragsOut(document));
    const { seen, left } = await probe();
    expect(seen).toEqual({ image: null, link: null, cancelled: { image: true, link: true, text: true } });
    expect(dragOutProblems(seen)).toEqual(UNSTYLED);
    expect(left).toBe(0);
  });

  it("tells a listener in the bubble phase, which the image's own handler keeps its drag from, and none at all", async () => {
    const cancel = (event: Event) => event.preventDefault();
    document.addEventListener("dragstart", cancel);
    removers.push(() => document.removeEventListener("dragstart", cancel));
    expect(dragOutProblems((await probe()).seen)).toEqual([...UNSTYLED, "a dragstart on an image (its own handler stopping it) was not cancelled"]);
    for (const remove of removers.splice(0)) remove();
    expect(dragOutProblems((await probe()).seen)).toEqual([
      ...UNSTYLED,
      "a dragstart on an image (its own handler stopping it) was not cancelled",
      "a dragstart on a link was not cancelled",
      "a dragstart on a selection's paragraph was not cancelled",
    ]);
  });
});
