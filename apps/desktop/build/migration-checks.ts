import { isDeepStrictEqual } from "node:util";
import { expect } from "vitest";
import type { EmbeddedMigration } from "../../../src/server/db/migrations.generated";

/*
  Checks of migration lists for the desktop's unit tests, whose failures print no tag and no
  statement. CI's logs are public, and migrations 9 and 55 name accounts in their tags and
  statements (ADR 0026). The unit tests read the module as it is written: the build's rewrite,
  which leaves their statements out, is not in vitest.config.ts. migration-checks.test.ts makes each
  check fail on a marked list and reads what it prints.
*/

type List = readonly EmbeddedMigration[];

/** What a failure prints: its message, and the two values a reporter compares. Null if the check passes. */
export function printed(check: () => unknown): string | null {
  try {
    check();
  } catch (error) {
    const { message, actual, expected } = error as { message?: unknown; actual?: unknown; expected?: unknown };
    return [message, actual, expected].map((part) => (typeof part === "string" ? part : JSON.stringify(part))).join("\n");
  }
  return null;
}

/** Each migration as a failure may print it: its idx and its file's hash. */
const idsOf = (list: List | undefined) => list?.map(({ idx, hash }) => [idx, hash]);

/**
 * The list holds the same migrations as `expected`, entry for entry, in order. A failure prints each
 * migration's idx and hash, and names by idx those whose tag or statements differ; toEqual would
 * print the entries.
 */
export function expectSameList(actual: List | undefined, expected: List, what: string): void {
  expect(idsOf(actual), `${what}: each migration's idx and hash`).toEqual(idsOf(expected));
  const differing = expected.filter((entry, i) => !isDeepStrictEqual(actual?.[i], entry)).map((entry) => entry.idx);
  expect(differing, `${what}: the migrations whose tag or statements differ`).toEqual([]);
}

/** The list is `expected` itself. A failure prints neither list, as toBe and toHaveBeenCalledWith would. */
export function expectTheList(actual: List | undefined, expected: List, what: string): void {
  expect(actual === expected, `${what}: the list itself (given ${actual === undefined ? "none" : `a list of ${actual.length}`})`).toBe(true);
}
