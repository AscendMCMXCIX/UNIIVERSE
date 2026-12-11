// @ts-check
/*
  The server's variable names, as the desktop build and its release scan read them. Plain ES module
  JavaScript, so the scan's command (scripts/release-scan.mjs) runs on node alone, and the build's
  steps import the same reading (build/env.ts, build/build-report.ts):

    - envExampleNames: every name .env.example lists, commented out or not. The build's define makes
      each one undefined (build/env.ts);
    - scannedNames: the names the release scan looks for in the release build (docs/2.0/TESTING.md
      §6, item 3): .env.example's, the backup's passphrase, which .env.example does not list, and the
      two variables that switch on the web's test hooks;
    - countNames: how often each of them occurs in a text, as a whole name. The build report counts
      them in each module's code and the scan in each file, the same way, so a file never holds a
      name its modules' counts miss.
*/

/** A variable's name, as .env.example and the code write it. */
export const NAME = "[A-Za-z_][A-Za-z0-9_]*";

/** A line of .env.example that names a variable, commented out or not: `NAME=` or `# NAME=`. */
const ENV_LINE = new RegExp(`^[ \\t]*(?:#[ \\t]*)?(?:export[ \\t]+)?(${NAME})[ \\t]*=`, "gm");

/**
 * The variable names .env.example lists, in its order, commented out or not.
 * @param {string} text
 * @returns {string[]}
 */
export function envExampleNames(text) {
  return [...new Set([...text.matchAll(ENV_LINE)].map((match) => /** @type {string} */ (match[1])))];
}

/** A secret the server's side reads that .env.example does not list: the backup's passphrase (docs/2.0/TESTING.md §6, item 3). */
export const UNLISTED_SECRETS = Object.freeze(["BACKUP_PASSPHRASE"]);

/**
 * The variables that switch on the web's test hooks: the in-memory demo, whose browser-test cookies
 * src/server/demo/test-hooks.ts reads, and the browser tests' Riot stand-in
 * (src/server/riot/browser-test.ts). In the desktop build a direct read of either folds away
 * (build/env.ts), and the hooks with it.
 */
export const GATE_NAMES = Object.freeze(["UNIIVERSE_DB_MODE", "UNIIVERSE_FAKE_RIOT_IDS"]);

/**
 * The names the release scan looks for, sorted: .env.example's, the unlisted secret, the hooks' gates.
 * @param {string} envExampleText .env.example's text
 * @returns {string[]}
 */
export function scannedNames(envExampleText) {
  return [...new Set([...envExampleNames(envExampleText), ...UNLISTED_SECRETS, ...GATE_NAMES])].sort();
}

/** @param {string} text */
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * What may stand before a whole name: no letter, digit or underscore, or else the end of an escape,
 * which minified code keeps as it is written: a backslash and a letter (`\n` in a template, `\b` in
 * a regular expression), `\xHH`, `\uHHHH`, `\cX`, or digits (`\0`, a back-reference). A `$` is no
 * part of a name: "Bearer $NAME" holds the name.
 */
const BEFORE_NAME = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\(?:[A-Za-z]|x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|c[A-Za-z]|[0-9]+)))`;
/** What may follow a whole name: no letter, digit or underscore (a `$`, as in /^NAME$/, may). */
const AFTER_NAME = "(?![A-Za-z0-9_])";

/**
 * How often each name occurs in a text as a whole name, never inside a longer one (TEST_DATABASE_URL
 * is not DATABASE_URL), but after an escape or beside a `$` (BEFORE_NAME): only the names that occur.
 * @param {string} text
 * @param {readonly string[]} names
 * @returns {Record<string, number>}
 */
export function countNames(text, names) {
  /** @type {Record<string, number>} */
  const counts = {};
  if (!names.length) return counts;
  const pattern = new RegExp(`${BEFORE_NAME}(?:${names.map(escape).join("|")})${AFTER_NAME}`, "g");
  for (const [name] of text.matchAll(pattern)) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}
