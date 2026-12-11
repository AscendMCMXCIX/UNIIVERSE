/*
  How e2e/copy-lifecycle.spec.ts compares the migrations a start applied (__desktopBoot's applied),
  kept apart from Playwright so that its rule is unit tested (src/testing/test-migrations.test.ts).

  A failed comparison prints the start's list (toMatchObject prints every key it compares), and CI's
  logs are public. Migrations 9 and 55 have tags that name accounts, which the desktop's builds keep
  (ADR 0026), and a copy made empty applies every migration, theirs too. So a test fixture is
  compared by its tag (e2e_..., which the specs ask for by name), and any other migration by its
  number alone: its tag's first four characters.
*/

/** The tags a start applied, as the spec compares them: a fixture's whole, any other cut to its number. */
export function appliedAsCompared(applied: readonly string[]): string[] {
  return applied.map((tag) => (tag.startsWith("e2e_") ? tag : tag.slice(0, 4)));
}
