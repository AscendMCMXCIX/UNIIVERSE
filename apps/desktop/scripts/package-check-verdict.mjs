/*
  The verdict of D2's MSIX check (scripts/package-check.mjs), and how its output is kept anonymous.
  scripts/standard-user-check.ps1 holds the same rules for A7 in PowerShell (Get-Verdict, Hide-Names);
  scripts/package-check.test.ts runs both against the same cases.

  Each check ends as one of:
  - pass or fail;
  - inconclusive: the runner did not let the check decide (it could not start a package, or Defender
    could not be turned on and proven, or PGlite's store was still changing when its wait ended),
    with the reason;
  - skip, with what it follows: "design" (a check no build here can run: the member's pages need the
    test flavor), "inconclusive" (it needs a check that was inconclusive) or "failure" (it needs a step
    or a check that failed).
  A step passes (exit 0) only when every expected check ran and passed. It is inconclusive (exit 2)
  when nothing failed and every check that did not pass was inconclusive or waited on one that was.
  Anything else fails it (exit 1): a failure, a skip after a failure, a check missing or recorded
  twice, or a check that stopped early. An inconclusive step is never reported as passed.
*/

export const EXIT = Object.freeze({ passed: 0, failed: 1, inconclusive: 2 });

/** The step's verdict over its checks' results ({ name, outcome, after? }), `expected` checks that must decide. */
export function verdict(results, expected, stopped = false) {
  const count = (outcome, after) => results.filter((r) => r.outcome === outcome && (after === undefined || r.after === after)).length;
  const passed = count("pass");
  const failed = count("fail");
  const inconclusive = count("inconclusive");
  const byDesign = count("skip", "design");
  const afterInconclusive = count("skip", "inconclusive");
  // Any other result: a skip after a failure, or an outcome this does not know.
  const other = results.length - passed - failed - inconclusive - byDesign - afterInconclusive;
  const once = new Set(results.map((r) => r.name)).size === results.length;
  const complete = once && results.length - byDesign === expected;
  const tally = { passed, failed, inconclusive, skipped: byDesign + afterInconclusive + Math.max(0, other) };
  if (stopped || failed > 0 || other > 0 || !complete) return { code: EXIT.failed, word: "failed", ...tally };
  if (inconclusive > 0) return { code: EXIT.inconclusive, word: "inconclusive", ...tally };
  // Every check passed, or was skipped by design. A skip after an inconclusive check, with none
  // inconclusive, cannot happen in a sound run: it fails.
  return afterInconclusive > 0 ? { code: EXIT.failed, word: "failed", ...tally } : { code: EXIT.passed, word: "passed", ...tally };
}

/**
 * Text fit for a public log: profile paths as %USERPROFILE%, account SIDs (which name the machine)
 * as <SID>, and the names given (the machine's, the runner's account) as labels. Names shorter
 * than 4 characters are left alone, so that no common word is rewritten.
 */
export function anonymize(text, { machines = [], accounts = [] } = {}) {
  let out = String(text ?? "")
    .replace(/[a-z]:[\\/]Users[\\/][^\\/"'\s]+/gi, "%USERPROFILE%")
    .replace(/S-1-5-21(?:-\d+){1,4}/g, "<SID>");
  for (const [names, label] of [
    [machines, "<this machine>"],
    [accounts, "<the runner's account>"],
  ]) {
    for (const name of names) {
      if (typeof name === "string" && name.length >= 4) out = out.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), label);
    }
  }
  return out;
}

/**
 * An action's answer in its standard output (scripts/package-check.ps1 writes its JSON last): the last
 * line that starts with "{", or undefined when there is none. Every other line the action wrote (such
 * as Add-AppxPackage's refusal and its deployment log's lines, which Install reports and does not
 * throw) goes to `print`, anonymised with `names`, so that the caller's log keeps it.
 */
export function actionAnswer(stdout, print, names = {}) {
  const lines = String(stdout ?? "").trim().split(/\r?\n/);
  const answer = lines.filter((line) => line.trimStart().startsWith("{")).at(-1);
  for (const line of lines) if (line.trim() !== "" && line !== answer) print(anonymize(line, names));
  return answer;
}

/** A message for a workflow command (::warning::): GitHub's escapes for %, CR and LF. */
export const commandMessage = (text) => String(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

/** A cell of the job summary's table: one line, pipes escaped, 400 characters at most. */
export const summaryCell = (text) => String(text).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").slice(0, 400);


/*
  PGlite's store inside the package (D2.5 and D2.11; D2.13's hint, and A7's in
  standard-user-session.ps1). The app's OpfsAhpFS keeps its store's files in one data folder: the
  files in use and a pool of free ones, sized by the app (src/platform/db-worker-body.ts, AHP_POOL:
  initialPoolSize 3000, maintainedPoolSize 600). In @electric-sql/pglite 0.6.1, src/fs/opfs-ahp.ts:
  - lines 238-240: a new store's pool is filled to initialPoolSize
    (`maintainPool(isNewState ? this.initialPoolSize : this.maintainedPoolSize)`);
  - lines 118-124: syncToFs, after each sync, calls `maintainPool()` with no size, and line 244 makes
    that maintainedPoolSize (`size = size || this.maintainedPoolSize`);
  - lines 243-287: maintainPool makes or deletes free files until `size` of them are free.
  So once a store has synced, its folder holds the files in use and 600 free ones: "at least 3000"
  holds only for a moment after a new store's start (run 48721915167: 1991 files, then 1825 after a
  restart). A made store shows at least 600 files, and a count that has stopped changing.
*/
export const POOL = Object.freeze({ initial: 3000, maintained: 600 });

/**
 * Reads the store (`read`: { copy, state, names }) every `every` ms until two readings in a row
 * count the same files, or `limit` ms have passed: the last reading, with every count read
 * (`counts`), whether the count settled (`settled`) and the seconds it took. `sleep` and `now` are
 * the clock (a stand-in in the tests).
 */
export async function settle(read, { every = 2000, limit = 60_000, sleep, now = Date.now } = {}) {
  const start = now();
  const seconds = () => Math.round((now() - start) / 1000);
  let last = await read();
  const counts = [last.names.length];
  while (now() < start + limit) {
    await sleep(every);
    const next = await read();
    counts.push(next.names.length);
    if (next.names.length === last.names.length) return { ...next, counts, settled: true, seconds: seconds() };
    last = next;
  }
  return { ...last, counts, settled: false, seconds: seconds() };
}

/** The store's files as words: "1991 files, settled", or the last two counts and how long they kept changing. */
function filesRead(store) {
  if (store.settled) return { count: `${store.names.length}`, how: "settled" };
  const [before, last] = store.counts.slice(-2);
  return { count: before === undefined || last === undefined ? `${store.names.length}` : `${before} then ${last}`, how: `still changing after ${store.seconds} s` };
}

/**
 * The pool's own verdict: under PGlite's maintained pool it fails, changing or not; at least that
 * many but still changing at the deadline, it is inconclusive (never a pass); else it passes.
 */
function poolOutcome(store) {
  if (store.names.length < POOL.maintained) return "fail";
  return store.settled ? "pass" : "inconclusive";
}

/**
 * D2.5: the store made inside the package (`store`, from settle) and the page's own file written and
 * read back there (`wrote`: { ok, value } or { ok: false, error }). { outcome, detail }.
 */
export function storeVerdict(store, wrote) {
  const files = filesRead(store);
  const own = wrote.ok ? (wrote.value ? "written and read" : "read back wrong") : wrote.error;
  const detail = `uniiverse-copy: ${store.copy ? "present" : "missing"}; state.txt ${store.state}; ${files.count} files in its data folder, ${files.how} (at least ${POOL.maintained} expected: PGlite's maintained pool); own file ${own}`;
  if (!store.copy || !store.state || !(wrote.ok && wrote.value === true)) return { outcome: "fail", detail };
  return { outcome: poolOutcome(store), detail };
}

/**
 * D2.11's part on the store: after the restart (`after`, from settle) it is as D2.5 asks, and most
 * of its files are the first start's (`before`): at least 1000 of them, or all if there were fewer.
 */
export function restartPool(before, after) {
  const prior = new Set(before.names);
  const common = after.names.filter((name) => prior.has(name)).length;
  const files = filesRead(after);
  const detail = `pool files ${files.count}, ${files.how}, ${common} of them from the first start`;
  if (common < Math.min(1000, before.names.length)) return { outcome: "fail", detail };
  return { outcome: poolOutcome(after), detail };
}
