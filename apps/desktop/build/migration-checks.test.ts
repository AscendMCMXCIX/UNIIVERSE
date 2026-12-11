import { describe, expect, it } from "vitest";
import { expectSameList, expectTheList, printed } from "./migration-checks.ts";

/*
  The migration list checks (migration-checks.ts) made to fail on a list whose tags and statements
  carry a mark: what each would print must not hold the mark, as for the comment rewrite's checks
  (migration-comments.test.ts, "a failure of the rewrite's checks").
*/

describe("a failure of the migration list checks", () => {
  const MARK = "MARKED_NAME";
  const nine = { idx: 9, tag: `0009_${MARK}`, hash: "a".repeat(64), statements: [`SELECT '${MARK}';`] };
  const list = [nine];

  it.each([
    ["the same migrations, but for a statement", () => expectSameList([{ ...nine, statements: [`SELECT '${MARK}' ;`] }], list, "the list")],
    ["the same migrations, but for a tag", () => expectSameList([{ ...nine, tag: `0009_${MARK}_x` }], list, "the list")],
    ["the same migrations, and one more", () => expectSameList([nine, { ...nine, idx: 55, tag: `0055_${MARK}` }], list, "the list")],
    ["the same migrations, of no list", () => expectSameList(undefined, list, "the list")],
    ["the list itself, given a copy", () => expectTheList([{ ...nine }], list, "the list")],
    ["the list itself, given no list", () => expectTheList(undefined, list, "the list")],
  ])("prints no tag and no statement: %s", (_, check) => {
    const text = printed(check);
    expect(text, "the check fails on this list").not.toBeNull();
    expect(text!.includes(MARK), "the failure prints a tag or a statement").toBe(false);
    expect(text).toContain("the list");
  });

  it("passes the lists it is to pass: a copy is the same migrations, and the list is itself", () => {
    expect(printed(() => expectSameList([{ ...nine, statements: [...nine.statements] }], list, "a copy"))).toBeNull();
    expect(printed(() => expectTheList(list, list, "the list"))).toBeNull();
  });
});
