import { describe, expect, it } from "vitest";
import { recordGameNav } from "./record-steps";

describe("a record game's steps in the workspace's game window (recordGameNav)", () => {
  const go = () => undefined;
  it("steps from record to record, in the board's order, with none past either end", () => {
    expect(recordGameNav(["a", "b", "c"], "a", go)).toMatchObject({ prev: null, next: "b", index: 0, total: 3 });
    expect(recordGameNav(["a", "b", "c"], "b", go)).toMatchObject({ prev: "a", next: "c", index: 1, total: 3 });
    expect(recordGameNav(["a", "b", "c"], "c", go)).toMatchObject({ prev: "b", next: null, index: 2, total: 3 });
    expect(recordGameNav(["a", "b"], "b", go)?.go).toBe(go);
  });
  it("has no steps at all where there is nothing to step to: one record game, or a game not listed", () => {
    expect(recordGameNav(["a"], "a", go)).toBeNull();
    expect(recordGameNav(["a", "b"], "z", go)).toBeNull();
    expect(recordGameNav(["a", "b"], null, go)).toBeNull();
    expect(recordGameNav([], null, go)).toBeNull();
  });
});
