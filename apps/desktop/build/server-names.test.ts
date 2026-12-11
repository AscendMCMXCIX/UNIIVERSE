import { describe, expect, it } from "vitest";
import { countNames } from "./server-names.mjs";

/*
  How the build report and the release scan count server variable names (build/server-names.mjs,
  countNames): one rule for a module's code and a file of the build, so a file never holds a name
  that its modules' counts miss. A name counts as a whole name, never inside a longer one; a `$`
  next to it, or an escape before it (\t, \b, \x01, \u2028, \0), does not hide it, as minified
  code keeps them: a template or string that holds "$NAME", a regular expression's /\bNAME$/, a
  string's escape the minifier writes as one.
*/

const NAMES = ["CRON_SECRET", "DATABASE_URL"];

describe("countNames", () => {
  it("counts a whole name, never inside a longer one", () => {
    expect(countNames(`"Set DATABASE_URL"; env.CRON_SECRET; {DATABASE_URL:1}`, NAMES)).toEqual({ DATABASE_URL: 2, CRON_SECRET: 1 });
    expect(countNames("TEST_DATABASE_URL DATABASE_URL_2 aDATABASE_URL DATABASE_URLx _CRON_SECRET CRON_SECRET9", NAMES)).toEqual({});
  });

  it("counts a name after a `$` or before one: a template's or string's $NAME, a regular expression's end anchor", () => {
    expect(countNames('"Authorization: Bearer $CRON_SECRET"', NAMES)).toEqual({ CRON_SECRET: 1 });
    expect(countNames("`$DATABASE_URL is unset`", NAMES)).toEqual({ DATABASE_URL: 1 });
    expect(countNames("/^DATABASE_URL$/.test(k)", NAMES)).toEqual({ DATABASE_URL: 1 });
  });

  it("counts a name after an escape that minified code keeps as written: a letter's, a hex or Unicode one, a digit's", () => {
    for (const text of [String.raw`"Set these:\tDATABASE_URL="`, String.raw`"x\nDATABASE_URL"`, String.raw`/\bDATABASE_URL\b/`, String.raw`"\x01DATABASE_URL"`, String.raw`"\u2028DATABASE_URL"`, String.raw`"\0DATABASE_URL"`, String.raw`/(a)\1DATABASE_URL/`, String.raw`/\cJDATABASE_URL/`]) {
      expect(countNames(text, NAMES), text).toEqual({ DATABASE_URL: 1 });
    }
    expect(countNames(String.raw`Bearer $CRON_SECRET /\bCRON_SECRET/`, ["CRON_SECRET"])).toEqual({ CRON_SECRET: 2 });
  });

  it("still never counts a name that a longer one holds after an escape", () => {
    expect(countNames(String.raw`"\nTEST_DATABASE_URL" /\bMY_DATABASE_URL/ "\x01A_CRON_SECRET" $X_CRON_SECRET`, NAMES)).toEqual({});
  });
});
