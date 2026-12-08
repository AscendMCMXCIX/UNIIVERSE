import { describe, expect, it } from "vitest";
import { fitPagesNext, pageRoomOf } from "./post-game";

/*
  The post-game view's pages by measure (the workspace's game window, a fixed height with nothing scrolling
  inside: PostGame's fitPages): whole while it fits the window's room, its three pages where it does not, and
  whole again only once the room grows past the height it had then or changes width (never flipping back and
  forth on the same room).
*/
describe("the game window's pages by measure", () => {
  it("draws the view whole while it fits its room, and pages it where it does not", () => {
    expect(fitPagesNext(false, { view: 527, room: 653, roomWidth: 1176, at: null })).toBe(false);
    expect(fitPagesNext(false, { view: 542, room: 542, roomWidth: 1176, at: null })).toBe(false);
    expect(fitPagesNext(false, { view: 555, room: 542, roomWidth: 1176, at: null })).toBe(true);
  });

  it("stays paged on the same room, however short the paged view is", () => {
    const at = { room: 542, width: 1176 };
    expect(fitPagesNext(true, { view: 470, room: 542, roomWidth: 1176, at })).toBe(true);
    expect(fitPagesNext(true, { view: 470, room: 530, roomWidth: 1176, at })).toBe(true);
  });

  it("measures the whole view again once the room grows or changes width", () => {
    const at = { room: 542, width: 1176 };
    expect(fitPagesNext(true, { view: 470, room: 653, roomWidth: 1176, at })).toBe(false);
    expect(fitPagesNext(true, { view: 470, room: 542, roomWidth: 1100, at })).toBe(false);
  });
});

/*
  The phone game window's tiers (usePageRoom): the room the window gives the view, in rem of the root, picks one of xs (the
  baseline), sm (32rem), md (37rem) and lg (43rem). 200% text (a 32px root) needs twice the room, so a phone keeps the baseline.
*/
describe("the phone game window's room tiers", () => {
  it("picks the tallest tier the room reaches, at each boundary", () => {
    expect(pageRoomOf(511, 16)).toBe("xs");
    expect(pageRoomOf(512, 16)).toBe("sm");
    expect(pageRoomOf(591, 16)).toBe("sm");
    expect(pageRoomOf(592, 16)).toBe("md");
    expect(pageRoomOf(687, 16)).toBe("md");
    expect(pageRoomOf(688, 16)).toBe("lg");
  });

  it("gives the phones' expected rooms their tiers (375 × 667, 390 × 844 installed, 430 × 932 installed and in Chromium)", () => {
    expect([537, 641, 717, 802].map((px) => pageRoomOf(px, 16))).toEqual(["sm", "md", "lg", "lg"]);
  });

  it("keeps the baseline at 200% text and for no measure", () => {
    expect(pageRoomOf(802, 32)).toBe("xs");
    expect(pageRoomOf(0, 16)).toBe("xs");
    expect(pageRoomOf(Number.NaN, 16)).toBe("xs");
    expect(pageRoomOf(700, 0)).toBe("xs");
  });
});
