/*
  The verdict of D2's MSIX check (scripts/package-check.mjs), and how its output is kept anonymous.
  scripts/standard-user-check.ps1 holds the same rules for A7 in PowerShell (Get-Verdict, Hide-Names);
  scripts/package-check.test.ts runs both against the same cases.

  Each check ends as one of:
  - pass or fail;
  - inconclusive: the runner did not let the check decide (it could not start a package, or Defender
    could not be turned on and proven), with the reason;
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
