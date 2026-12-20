import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CheckResult, EXIT, POOL, actionAnswer, anonymize, commandMessage, restartPool, settle, storeVerdict, summaryCell, verdict } from "./package-check-verdict.mjs";
import { spawnPowerShell } from "./powershell-test-env.ts";

/*
  The package checks (D2's MSIX check and A7's standard-user install; .github/workflows/desktop.yml
  runs them on the Windows runner only when started by hand with package_checks ticked):
  - their verdict (package-check-verdict.mjs): a step passes only when every check passed; a runner
    that would not let a check decide makes it inconclusive (exit 2), never a pass;
  - what they print: profile paths, SIDs, the machine's and the accounts' names as labels;
  - their files, read as text: the PowerShell in ASCII only (Windows PowerShell 5.1 reads a file
    without a byte order mark in the system's ANSI code page), the manifest's placeholders as Prepare
    fills them, and the names they share with the shell and the web code;
  - where PowerShell runs (Windows PowerShell itself on Windows, pwsh elsewhere): the scripts parse,
    with no PowerShell 7-only syntax, their C# compiles as C# 5 (the .NET Framework's compiler, which
    Windows PowerShell's Add-Type uses), and A7's Get-Verdict and the scripts' hiding of names give
    the same answers as the JavaScript.
  The checks themselves are not run here: they install packages, make an account and turn Defender on.
  D4's BitLocker probe (bitlocker-probe.ps1, by hand only with bitlocker_probe ticked) is held to the
  same rules where they apply: ASCII, parsed with no newer syntax, its C# compiled as C# 5, its user's
  name and passwords masked before use, and its hiding of names, GUIDs, SIDs and recovery passwords.
*/

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, "..");
const text = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const SCRIPTS = ["package-check.ps1", "standard-user-check.ps1", "standard-user-session.ps1", "bitlocker-probe.ps1"].map((name) => join(here, name));

const pass = (name: string): CheckResult => ({ name, outcome: "pass" });
const fail = (name: string): CheckResult => ({ name, outcome: "fail" });
const unsure = (name: string): CheckResult => ({ name, outcome: "inconclusive" });
const skip = (name: string, after: string): CheckResult => ({ name, outcome: "skip", after });
const ids = (prefix: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}.${from + i}`);

/** The cases both verdicts are held to: results, expected checks, stopped, and the verdict's code, word and tally. */
const CASES: { why: string; results: CheckResult[]; expected: number; stopped?: boolean; code: 0 | 1 | 2; tally: [number, number, number, number] }[] = [
  { why: "every check passed", results: ids("A7", 1, 12).map(pass), expected: 12, code: 0, tally: [12, 0, 0, 0] },
  {
    why: "every check passed, one skipped by design (D2.7)",
    results: [...ids("D2", 1, 6).map(pass), skip("D2.7", "design"), ...ids("D2", 8, 13).map(pass)],
    expected: 12,
    code: 0,
    tally: [12, 0, 0, 1],
  },
  { why: "one check failed", results: [...ids("A7", 1, 11).map(pass), fail("A7.12")], expected: 12, code: 1, tally: [11, 1, 0, 0] },
  {
    why: "the runner did not start the package: inconclusive, the checks after it skipped",
    results: [pass("D2.1"), unsure("D2.2"), ...ids("D2", 3, 6).map((n) => skip(n, "inconclusive")), skip("D2.7", "design"), ...ids("D2", 8, 12).map((n) => skip(n, "inconclusive")), unsure("D2.13")],
    expected: 12,
    code: 2,
    tally: [1, 0, 2, 10],
  },
  {
    why: "Defender could not be proven on: A7.1 inconclusive and A7.8 skipped after it",
    results: [unsure("A7.1"), ...ids("A7", 2, 7).map(pass), skip("A7.8", "inconclusive"), ...ids("A7", 9, 12).map(pass)],
    expected: 12,
    code: 2,
    tally: [10, 0, 1, 1],
  },
  { why: "a failure outweighs an inconclusive check", results: [unsure("A7.1"), fail("A7.2"), ...ids("A7", 3, 12).map(pass)], expected: 12, code: 1, tally: [10, 1, 1, 0] },
  {
    why: "a check skipped after a failure fails the step, even with no failure recorded",
    results: [...ids("A7", 1, 9).map(pass), skip("A7.10", "failure"), skip("A7.11", "failure"), skip("A7.12", "failure")],
    expected: 12,
    code: 1,
    tally: [9, 0, 0, 3],
  },
  {
    why: "a skip after an inconclusive check, with none inconclusive, fails it",
    results: [...ids("A7", 1, 11).map(pass), skip("A7.12", "inconclusive")],
    expected: 12,
    code: 1,
    tally: [11, 0, 0, 1],
  },
  { why: "a check missing", results: ids("A7", 1, 11).map(pass), expected: 12, code: 1, tally: [11, 0, 0, 0] },
  { why: "a check recorded twice", results: [...ids("A7", 1, 11).map(pass), pass("A7.11")], expected: 12, code: 1, tally: [12, 0, 0, 0] },
  { why: "the check stopped early", results: ids("A7", 1, 12).map(pass), expected: 12, stopped: true, code: 1, tally: [12, 0, 0, 0] },
  { why: "an outcome it does not know", results: [...ids("A7", 1, 11).map(pass), { name: "A7.12", outcome: "PASS" }], expected: 12, code: 1, tally: [11, 0, 0, 1] },
  { why: "a skip with nothing it follows", results: [...ids("A7", 1, 11).map(pass), { name: "A7.12", outcome: "skip" }], expected: 12, code: 1, tally: [11, 0, 0, 1] },
  { why: "no results", results: [], expected: 12, code: 1, tally: [0, 0, 0, 0] },
];
const WORDS = { 0: "passed", 1: "failed", 2: "inconclusive" } as const;

describe("the package checks' verdict (package-check-verdict.mjs)", () => {
  it("passes only when every expected check passed, is inconclusive (exit 2) when the runner kept checks from deciding and none failed, and fails otherwise", () => {
    expect(EXIT).toEqual({ passed: 0, failed: 1, inconclusive: 2 });
    for (const c of CASES) {
      const [passed, failed, inconclusive, skipped] = c.tally;
      expect(verdict(c.results, c.expected, c.stopped), c.why).toEqual({ code: c.code, word: WORDS[c.code], passed, failed, inconclusive, skipped });
    }
  });
});

describe("PGlite's store inside the package: D2.5 and D2.11 (package-check-verdict.mjs)", () => {
  // Run 48721915167: D2.5 read 1991 files (3000 were expected) and D2.11 1825 after the restart, all
  // of them from the first start. PGlite keeps 600 free files once a store has synced, not 3000.
  const names = (count: number) => Array.from({ length: count }, (_, i) => `f${i}`);
  const store = (count: number, settled: boolean, counts = [count, count]) => ({ copy: true, state: true, names: names(count), counts, settled, seconds: settled ? 2 : 60 });
  const wrote = { ok: true, value: true };

  it("passes run 48721915167's store: 1991 files once settled, then 1825 after the restart, all from the first start", () => {
    expect(storeVerdict(store(1991, true), wrote)).toEqual({
      outcome: "pass",
      detail: "uniiverse-copy: present; state.txt true; 1991 files in its data folder, settled (at least 600 expected: PGlite's maintained pool); own file written and read",
    });
    expect(restartPool(store(1991, true), store(1825, true))).toEqual({ outcome: "pass", detail: "pool files 1825, settled, 1825 of them from the first start" });
  });

  it("fails a store under PGlite's maintained pool of 600 files, settled or still changing, and one missing or unwritten", () => {
    expect(storeVerdict(store(599, true), wrote)).toEqual({
      outcome: "fail",
      detail: "uniiverse-copy: present; state.txt true; 599 files in its data folder, settled (at least 600 expected: PGlite's maintained pool); own file written and read",
    });
    expect(storeVerdict(store(450, false, [500, 450]), wrote).outcome).toBe("fail");
    expect(restartPool(store(1991, true), store(599, true)).outcome).toBe("fail");
    // A store made again from nothing after the restart: none of its files are the first start's.
    expect(restartPool(store(1991, true), { ...store(1825, true), names: names(1825).map((name) => `${name}-new`) })).toEqual({
      outcome: "fail",
      detail: "pool files 1825, settled, 0 of them from the first start",
    });
    expect(storeVerdict({ ...store(0, true), copy: false }, wrote).outcome).toBe("fail");
    expect(storeVerdict({ ...store(1991, true), state: false }, wrote).outcome).toBe("fail");
    expect(storeVerdict(store(1991, true), { ok: true, value: false }).outcome).toBe("fail");
    expect(storeVerdict(store(1991, true), { ok: false, error: "no page" }).outcome).toBe("fail");
  });

  it("never passes a count still changing at the deadline: inconclusive, with the last two counts", () => {
    expect(storeVerdict(store(1825, false, [3000, 1991, 1825]), wrote)).toEqual({
      outcome: "inconclusive",
      detail: "uniiverse-copy: present; state.txt true; 1991 then 1825 files in its data folder, still changing after 60 s (at least 600 expected: PGlite's maintained pool); own file written and read",
    });
    expect(restartPool(store(1991, true), store(1825, false, [1900, 1825]))).toEqual({
      outcome: "inconclusive",
      detail: "pool files 1900 then 1825, still changing after 60 s, 1825 of them from the first start",
    });
  });

  it("settles on two equal counts in a row, whatever they are, and stops at its deadline when the count keeps changing (settle)", async () => {
    // A stand-in clock, moved on by each wait; a reader that gives the counts in turn, then the last one again.
    const run = async (counts: number[]) => {
      let at = 0;
      let next = 0;
      const read = async () => ({ copy: true, state: true, names: names(counts[Math.min(next++, counts.length - 1)] ?? 0) });
      const result = await settle(read, { every: 2000, limit: 60_000, sleep: async (ms: number) => void (at += ms), now: () => at });
      return { settled: result.settled, counts: result.counts, seconds: result.seconds, files: result.names.length };
    };
    expect(await run([3000, 2400, 1991, 1991])).toEqual({ settled: true, counts: [3000, 2400, 1991, 1991], seconds: 6, files: 1991 });
    expect(await run([1825, 1825])).toEqual({ settled: true, counts: [1825, 1825], seconds: 2, files: 1825 });
    const falling = Array.from({ length: 40 }, (_, i) => 3000 - 10 * i);
    const moving = await run(falling);
    expect(moving).toEqual({ settled: false, counts: falling.slice(0, 31), seconds: 60, files: 2700 });
  });

  it("holds the app's own pool sizes (src/platform/db-worker-body.ts: AHP_POOL)", () => {
    const body = text(join(desktop, "src", "platform", "db-worker-body.ts"));
    expect(body).toContain(`const AHP_POOL = { initialPoolSize: ${POOL.initial}, maintainedPoolSize: ${POOL.maintained} };`);
    expect(POOL).toEqual({ initial: 3000, maintained: 600 });
  });
});

describe("what the package checks print", () => {
  const names = { machines: ["fv-az123-456", undefined, "abc"], accounts: ["runneradmin", "a.b+c"] };

  it("shows profile paths, SIDs, this machine and the runner's account as labels only", () => {
    expect(anonymize("C:\\Users\\runneradmin\\AppData\\Local\\Packages\\x and D:/Users/Someone/y", names)).toBe("%USERPROFILE%\\AppData\\Local\\Packages\\x and %USERPROFILE%/y");
    expect(anonymize("owner S-1-5-21-1004336348-1177238915-682003330-1001, system S-1-5-18", names)).toBe("owner <SID>, system S-1-5-18");
    expect(anonymize("on FV-AZ123-456 as runneradmin", names)).toBe("on <this machine> as <the runner's account>");
    // Names under 4 characters are left alone, and a name is matched as it is, not as a pattern.
    expect(anonymize("abc a.b+c axb+c", names)).toBe("abc <the runner's account> axb+c");
    expect(anonymize(undefined, names)).toBe("");
  });

  it("prints, anonymised, every line an action writes before its answer, and reads its answer from the last JSON line", () => {
    // Add-AppxPackage's refusal as the Install action reports it: the error and the deployment log's lines, then its JSON.
    const stdout = [
      "Add-AppxPackage failed: Deployment failed with HRESULT: 0x80073CF3, for C:\\Users\\runneradmin\\AppData\\Local\\x on FV-AZ123-456",
      "  603 The package could not be registered for S-1-5-21-1004336348-1177238915-682003330-1001",
      "",
      '{"installed":false,"error":"Deployment failed"}',
      "",
    ].join("\r\n");
    const printed: string[] = [];
    const answer = actionAnswer(stdout, (line) => printed.push(line), names);
    expect(answer).toBe('{"installed":false,"error":"Deployment failed"}');
    expect(printed).toEqual([
      "Add-AppxPackage failed: Deployment failed with HRESULT: 0x80073CF3, for %USERPROFILE%\\AppData\\Local\\x on <this machine>",
      "  603 The package could not be registered for <SID>",
    ]);
    // An action that writes only its answer prints nothing; one without an answer has none.
    const quiet: string[] = [];
    expect(actionAnswer('{"started":true}\n', (line) => quiet.push(line), names)).toBe('{"started":true}');
    expect(quiet).toEqual([]);
    expect(actionAnswer("no answer here", () => {}, names)).toBeUndefined();
    // D2's helper prints them through the check's own names, beside the action's name.
    expect(readFileSync(join(here, "package-check.mjs"), "utf8")).toContain("const answer = actionAnswer(run.stdout, (line) => console.log(`  [${action}] ${line}`), NAMES);");
  });

  it("escapes a workflow command's message and keeps a summary cell to one line of 400 characters", () => {
    expect(commandMessage("50% done\r\nnext")).toBe("50%25 done%0D%0Anext");
    expect(summaryCell("a|b\nc")).toBe("a\\|b c");
    expect(summaryCell("x".repeat(500))).toHaveLength(400);
  });
});

describe("the package checks' files, as text", () => {
  it("are ASCII only, so Windows PowerShell 5.1 reads them the same in any code page", () => {
    const files = [...readdirSync(here).filter((name) => name.endsWith(".ps1")).map((name) => join(here, name)), join(here, "msix", "AppxManifest.xml")];
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const bytes = readFileSync(file);
      expect(bytes.findIndex((byte) => byte > 0x7e || (byte < 0x20 && byte !== 0x0a && byte !== 0x09 && byte !== 0x0d)), file).toBe(-1);
    }
  });

  it("fill every placeholder of the manifest, with the certificate's subject as its publisher and the shell's binary as its program", () => {
    const manifest = text(join(here, "msix", "AppxManifest.xml"));
    const check = text(join(here, "package-check.ps1"));
    const placeholders = [...new Set(manifest.match(/\{\{[A-Z]+\}\}/g))].sort();
    const filled = [...check.matchAll(/\.Replace\('(\{\{[A-Z]+\}\})'/g)].map((m) => m[1]).sort();
    expect(placeholders).toEqual(["{{ALIAS}}", "{{DISPLAY}}", "{{NAME}}", "{{PUBLISHER}}", "{{VERSION}}"]);
    expect(filled).toEqual(placeholders);
    expect(check).toContain(".Replace('{{PUBLISHER}}', $Subject)");
    expect(check).toContain("New-SelfSignedCertificate -Type Custom -Subject $Subject");
    expect(check).toMatch(/-KeyExportPolicy NonExportable/);
    // The public certificate alone is trusted, on the machine, and its file deleted at once.
    expect(check).toContain("Import-Certificate -FilePath $public -CertStoreLocation 'Cert:\\LocalMachine\\TrustedPeople'");
    expect(check).toContain("Remove-Item -LiteralPath $public -Force");
    expect(manifest).toContain('Executable="uniiverse.exe"');
    expect(text(join(desktop, "src-tauri", "Cargo.toml"))).toMatch(/\[\[bin\]\]\nname = "uniiverse"\n/);
    expect(check).toContain("(Join-Path $layout 'uniiverse.exe')");
  });

  it("use the names the shell and the web code use: its data files, the session's credential, the pool, the release start", () => {
    const mjs = text(join(here, "package-check.mjs"));
    const ps1 = text(join(here, "package-check.ps1"));
    const session = text(join(here, "standard-user-session.ps1"));
    const rust = (file: string) => text(join(desktop, "src-tauri", "src", file));
    expect(rust("instance.rs")).toContain('pub const LOCK_FILE: &str = "instance.lock";');
    expect(rust("window_state.rs")).toContain('pub const STATE_FILE: &str = "window-state.json";');
    expect(mjs).toContain('const MARKERS = { shell: "instance.lock", windowState: "window-state.json", webview: join("EBWebView", "Local State") };');
    expect(ps1).toContain("$Markers = [ordered]@{ shell = 'instance.lock'; windowState = 'window-state.json'; webview = 'EBWebView\\Local State' }");
    // windows-native-keyring-store names a credential <user>.<service>. The service is UNIIVERSE, and
    // the user names the running build's identifier (lib.rs, from its config) and the server's
    // authority, its host and any port its origin names (secure.rs). So the packaged release build's,
    // against the check's server at lib.rs's default origin, http://127.0.0.1:3000, is this one.
    const identifier = (JSON.parse(text(join(desktop, "src-tauri", "tauri.conf.json"))) as { identifier: string }).identifier;
    expect(identifier).toBe("app.uniiverse.desktop");
    expect(rust("lib.rs")).toContain("let identifier = context.config().identifier.clone();");
    expect(rust("lib.rs")).toContain('None => "http://127.0.0.1:3000",');
    expect(rust("lib.rs")).toContain("let authority = secure::authority(&origin);");
    expect(rust("secure.rs")).toContain('pub const SERVICE: &str = "UNIIVERSE";');
    expect(rust("secure.rs")).toContain('format!("desktop-session:{identifier}@{authority}")');
    expect(rust("secure.rs")).toContain('format!("desktop-session-end:{identifier}@{authority}")');
    const target = `desktop-session:${identifier}@127.0.0.1:3000.UNIIVERSE`;
    expect(mjs).toContain(`const SESSION_TARGET = "${target}";`);
    expect(ps1).toContain(`[string] $Target = '${target}'`);
    // The entries counted as like the session's: the record's and the pending end's
    // (desktop-session-end:), never phase 7's old name.
    expect(ps1.match(/CountCredentials\('desktop-session\*'\)/g)).toHaveLength(2);
    for (const script of [mjs, ps1, session]) expect(script).not.toContain("desktop-session@");
    expect(rust("updates.rs")).toContain("this build has no safe update configuration");
    expect(mjs).toContain("/no safe update configuration/");
    // PGlite's pool: its sizes in the verdict module (POOL, pinned to the app's own below), and A7's hint.
    expect(mjs).toContain('import { POOL, actionAnswer, anonymize, commandMessage, restartPool, settle, storeVerdict, summaryCell, verdict } from "./package-check-verdict.mjs";');
    expect(mjs).not.toMatch(/const POOL =/);
    expect(session).toContain(`if ($files -ge ${POOL.maintained})`);
    // The release start's outcome and the test flavor's hooks, as the native check reads them.
    const native = text(join(here, "native-check.mjs"));
    for (const name of ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"]) expect(native).toContain(`"${name}"`);
    expect(mjs).toContain('const HOOK_NAMES = ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"];');
    // Signed out, the release start shows the sign-in form (8s, phase 8's N1): both judge the first
    // start by native-check-modes.mjs's showsSignIn, on the heading both read, and the native check
    // no longer expects phase 7's router alert at /public. D2.11's restart still does, until phase
    // 16 re-points it at a signed-in start on a confirmed drive inside the package (PLAN.md §8).
    for (const check of [native, mjs]) {
      expect(check).toMatch(/^import \{[^}]*\bshowsSignIn\b[^}]*\} from "\.\/native-check-modes\.mjs";$/m);
      expect(check).toContain('heading: document.querySelector("h1")?.textContent.trim() || null');
    }
    expect(mjs).toContain("record(D2.opened, showsSignIn(first), describeOutcome(first));");
    expect(native).not.toContain("Something went wrong while opening this page.");
    expect(mjs).toContain('const RELEASE_ALERT = "Something went wrong while opening this page.";');
    expect(native).toContain('text.startsWith("UNIIVERSE could not start")');
    expect(mjs).toContain('text.startsWith("UNIIVERSE could not start")');
    // A start that stops shows the start screen's stop screen in place of the page, with its reason
    // (src/platform/start-screen.tsx): both checks end their wait on it and name it.
    expect(text(join(desktop, "src", "platform", "start-screen.tsx"))).toContain('data-testid="start-stop" data-reason={view.reason}');
    for (const check of [native, mjs]) {
      expect(check).toContain(`const stop = document.querySelector('[data-testid="start-stop"]');`);
      expect(check).toContain('stop: stop?.getAttribute("data-reason") ?? null');
      expect(check).toContain("the start screen's ${");
    }
    expect(native).toContain('"https://tauri.localhost"');
    expect(mjs).toContain('const APP_ORIGIN = "https://tauri.localhost";');
  });

  it("name each check they count: D2's twelve (and D2.7 skipped by design), A7's twelve", () => {
    const mjs = text(join(here, "package-check.mjs"));
    const d2 = [...new Set([...mjs.matchAll(/"(D2\.\d+) /g)].map((m) => m[1]))];
    expect(d2).toEqual(ids("D2", 1, 13));
    expect(mjs).toContain("const EXPECTED = 12; // D2.1 to D2.13, less D2.7");
    const a7 = text(join(here, "standard-user-check.ps1")) + text(join(here, "standard-user-session.ps1"));
    expect(text(join(here, "standard-user-check.ps1"))).toContain(`$Expected = @(${ids("A7", 1, 12).map((id) => `'${id}'`).join(", ")})`);
    for (const id of ids("A7", 1, 12)) expect(a7.match(new RegExp(`'${id.replace(".", "\\.")} [a-zA-Z]`, "g")), id).toHaveLength(1);
  });

  it("print no password, and mask the test user's before anything could echo it", () => {
    const check = text(join(here, "standard-user-check.ps1"));
    const lines = check.split("\n");
    const masked = lines.findIndex((line) => line.includes('Write-Host "::add-mask::$plain"'));
    const made = lines.findIndex((line) => line.includes("$plain = 'Aa1!' + [Convert]::ToBase64String($bytes)"));
    expect(made).toBeGreaterThan(-1);
    expect(masked).toBe(made + 2);
    // $plain is used only to make the secure string, then cleared; nothing else names it.
    expect(lines.filter((line) => line.includes("$plain")).map((line) => line.trim())).toEqual([
      "$plain = 'Aa1!' + [Convert]::ToBase64String($bytes)",
      'Write-Host "::add-mask::$plain"',
      "$password = ConvertTo-SecureString -String $plain -AsPlainText -Force",
      "$plain = $null",
    ]);
  });

  it("mask the BitLocker probe's user name and each password before anything uses them, and hide this machine and account from the start", () => {
    const probe = text(join(here, "bitlocker-probe.ps1"));
    const lines = probe.split("\n").map((line) => line.trim());
    const at = (line: string) => {
      const index = lines.indexOf(line);
      expect(index, line).toBeGreaterThan(-1);
      return index;
    };
    // The machine's and the runner's account's names are hidden from every printed text, from its first line on.
    expect(probe).toContain("foreach ($known in @($env:COMPUTERNAME, $env:USERDOMAIN, $env:USERNAME)) { if ($known) { $script:Secrets.Add($known) } }");
    // A password: hidden and masked as it is made, before it is returned to anything that uses it.
    const password = at("$plain = 'Aa1!' + [Convert]::ToBase64String($bytes)");
    expect(lines.slice(password + 1, password + 4)).toEqual(["$script:Secrets.Add($plain)", 'Write-Host "::add-mask::$plain"', "return $plain"]);
    // Each account's name: hidden and masked as it is made, with its password, before the account is made.
    const name = at("$name = $Prefix + [guid]::NewGuid().ToString('N').Substring(0, 12)");
    expect(lines.slice(name + 1, name + 6)).toEqual([
      "$script:Secrets.Add($name)",
      'Write-Host "::add-mask::$name"',
      "$plain = New-Password",
      "$secure = ConvertTo-SecureString -String $plain -AsPlainText -Force",
      "return @{ Name = $name; Plain = $plain; Secure = $secure; Sid = $null }",
    ]);
    // Both accounts get their names that way, and are made only after it: the standard user in Users,
    // the administrator account (the filtered token's reader) in Administrators.
    for (const [variable, prefix, group] of [["User", "blp", "S-1-5-32-545"], ["Admin", "bla", "S-1-5-32-544"]]) {
      const named = at(`$script:${variable} = New-ProbeName '${prefix}'`);
      expect(lines[named + 1]).toBe(`Add-ProbeAccount $script:${variable} '${group}'`);
    }
    // Both are made before the first readings, the administrator account just after the standard user.
    const user = at("$report.user = $(try { New-ProbeUser } catch { [ordered]@{ error = Fail $_ } })");
    expect(lines[user + 1]).toBe("$report.adminAccount = $(try { New-ProbeAdmin } catch { [ordered]@{ error = Fail $_ } })");
    expect(lines[user + 2]).toBe("$report.fixed = Read-Fixed $letters");
    expect(lines.filter((line) => line.startsWith("New-LocalUser "))).toEqual([
      "New-LocalUser -Name $Account.Name -Password $Account.Secure -PasswordNeverExpires -AccountNeverExpires -Description 'D4 BitLocker probe' | Out-Null",
    ]);
    // Every password the probe uses comes from New-Password.
    expect(lines.filter((line) => /ConvertTo-SecureString/.test(line))).toEqual([
      "$secure = ConvertTo-SecureString -String $plain -AsPlainText -Force",
      "$secure = ConvertTo-SecureString -String (New-Password) -AsPlainText -Force",
    ]);
    expect(lines.filter((line) => line.includes("$plain = ")).length).toBe(2);
    expect(lines).toContain("$plain = New-Password");
  });
});

// Windows PowerShell itself on Windows (the scripts' target); pwsh elsewhere, where it is installed.
// PSModulePath is left out: one inherited from pwsh keeps Windows PowerShell from loading its own modules.
const windows = process.platform === "win32";
const shell = windows ? "powershell.exe" : "pwsh";
const shellEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PSMODULEPATH"));
const powershell = spawnPowerShell(shell, ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8", env: shellEnv }).status === 0;
// Room for what a script prints: Windows PowerShell 5.1 indents ConvertTo-Json's output deeply, and
// the BitLocker probe's report test prints its JSON seven times, over 1 MiB in run 48903867832.
// Node's default (1 MiB) stopped that script there (ENOBUFS), with no exit status.
const POWERSHELL_OUTPUT = 64 * 1024 * 1024;
function runPowerShell(script: string, env: Record<string, string>) {
  const result = spawnPowerShell(shell, ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...shellEnv, ...env }, timeout: 110_000, maxBuffer: POWERSHELL_OUTPUT });
  const error = result.error ? `${result.error.message}\n` : "";
  return { status: result.status, output: `${error}${result.stdout ?? ""}${result.stderr ?? ""}`.trim(), stdout: (result.stdout ?? "").trim() };
}
/** Defines the named top-level functions of a script, read through PowerShell's own parser. */
const DEFINE = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
foreach ($name in $env:FUNCTIONS.Split(',')) {
  $definition = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $false)
  if (-not $definition) { throw "no function $name" }
  . ([ScriptBlock]::Create($definition.Extent.Text))
}`;

/** Defines every top-level function of a script, its main code left unrun. */
const DEFINE_ALL = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
foreach ($statement in $ast.EndBlock.Statements) {
  if ($statement -is [System.Management.Automation.Language.FunctionDefinitionAst]) { . ([ScriptBlock]::Create($statement.Extent.Text)) }
}`;
/**
 * The BitLocker probe's script-wide values, as its first lines set them, for a run of its functions.
 * What it prints is kept as plain strings (Get-Printed), not formatted through Out-String, and never
 * reaches a CI job's summary.
 */
const PROBE_STATE = `$Property = 'System.Volume.BitLockerProtection'
$RequiresAdminProperty = 'System.Volume.BitLockerRequiresAdmin'
$Work = [IO.Path]::GetTempPath()
$TaskName = 'blprobe-test'
$Minutes = 20; $SkipInstall = $false; $SkipVhd = $false
$script:Secrets = New-Object 'System.Collections.Generic.List[string]'
$script:PublicGuids = @()
$script:Native = $false; $script:NativeError = 'not loaded'
$script:User = $null; $script:VhdFile = $null
$script:Clock = [Diagnostics.Stopwatch]::StartNew()
$script:Hung = @()
Remove-Item -LiteralPath Env:GITHUB_STEP_SUMMARY -ErrorAction SilentlyContinue
$script:printed = New-Object 'System.Collections.Generic.List[string]'
function Write-Host { param([Parameter(Position = 0)] $Object) [void]$script:printed.Add([string]$Object) }
function Get-Printed { $text = $script:printed -join [char]10; $script:printed.Clear(); return $text }`;

describe.skipIf(!powershell)(`the package checks' PowerShell (${windows ? "Windows PowerShell" : "pwsh"})`, () => {
  it(
    "keeps all of a script's output past Node's default of 1 MiB, with its exit status (runPowerShell)",
    () => {
      const run = runPowerShell("[Console]::Out.Write('x' * 3MB); exit 0", {});
      expect(run.status, run.output.slice(0, 400)).toBe(0);
      expect(run.stdout.length).toBe(3 * 1024 * 1024);
    },
    120_000,
  );

  it(
    "parses, with no syntax Windows PowerShell 5.1 lacks",
    () => {
      const script = `$problems = @()
foreach ($file in $env:SCRIPT_FILES.Split('|')) {
  $tokens = $null; $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($file, [ref] $tokens, [ref] $errors)
  foreach ($e in $errors) { $problems += ('{0}:{1}: {2}' -f (Split-Path -Leaf $file), $e.Extent.StartLineNumber, $e.Message) }
  $types = @('TernaryExpressionAst', 'PipelineChainAst')
  $newer = $ast.FindAll({ param($n)
    ($types -contains $n.GetType().Name) -or
    ($n -is [System.Management.Automation.Language.BinaryExpressionAst] -and "$($n.Operator)" -eq 'QuestionQuestion') -or
    ($n -is [System.Management.Automation.Language.AssignmentStatementAst] -and "$($n.Operator)" -eq 'QuestionQuestionEquals') -or
    ($n.PSObject.Properties['NullConditional'] -and $n.NullConditional) -or
    ($n -is [System.Management.Automation.Language.CommandParameterAst] -and @('AsHashtable', 'Parallel', 'AdditionalChildPath') -contains $n.ParameterName)
  }, $true)
  foreach ($n in $newer) { $problems += ('{0}:{1}: newer than Windows PowerShell 5.1: {2}' -f (Split-Path -Leaf $file), $n.Extent.StartLineNumber, $n.Extent.Text) }
}
if ($problems.Count) { $problems } else { 'parsed' }`;
      const run = runPowerShell(script, { SCRIPT_FILES: SCRIPTS.join("|") });
      expect(run.output).toBe("parsed");
    },
    120_000,
  );

  it.each(["package-check.ps1", "standard-user-check.ps1", "bitlocker-probe.ps1"])(
    "compiles %s's C# as C# 5, the language of the .NET Framework's compiler",
    (name) => {
      const options = windows ? "" : " -CompilerOptions '-langversion:5'";
      // The source is the here-string after -TypeDefinition, or the one the script assigns to the variable there.
      const script = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
$sources = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type' }, $true) | ForEach-Object {
  $elements = $_.CommandElements
  for ($i = 0; $i -lt $elements.Count - 1; $i++) {
    if ($elements[$i] -is [System.Management.Automation.Language.CommandParameterAst] -and $elements[$i].ParameterName -eq 'TypeDefinition') {
      $value = $elements[$i + 1]
      if ($value -is [System.Management.Automation.Language.VariableExpressionAst]) {
        $variable = $value.VariablePath.UserPath
        $assigned = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.AssignmentStatementAst] -and $n.Left -is [System.Management.Automation.Language.VariableExpressionAst] -and $n.Left.VariablePath.UserPath -eq $variable }, $true))
        if ($assigned.Count -ne 1) { throw "$($assigned.Count) assignments of $variable" }
        $assigned[0].Right.Expression.Value
      } else { $value.Value }
    }
  }
})
if ($sources.Count -ne 1) { throw "$($sources.Count) C# sources" }
Add-Type -TypeDefinition $sources[0] -Language CSharp${options} -IgnoreWarnings -ErrorAction Stop
'compiled'`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, name) });
      expect(run.output).toBe("compiled");
    },
    120_000,
  );

  it(
    "gives A7's verdict (Get-Verdict) as the JavaScript gives D2's, on every case",
    () => {
      const script = `${DEFINE}
$answers = @()
foreach ($case in ($env:CASES | ConvertFrom-Json)) {
  $v = Get-Verdict @($case.results) ([int] $case.expected) ([bool] $case.stopped)
  $answers += ,([ordered]@{ code = $v.code; word = $v.word; passed = $v.passed; failed = $v.failed; inconclusive = $v.inconclusive; skipped = $v.skipped })
}
ConvertTo-Json -InputObject @($answers) -Depth 4 -Compress`;
      const run = runPowerShell(script, {
        SCRIPT_FILE: join(here, "standard-user-check.ps1"),
        FUNCTIONS: "Get-Verdict",
        CASES: JSON.stringify(CASES.map((c) => ({ results: c.results, expected: c.expected, stopped: c.stopped ?? false }))),
      });
      expect(run.status, run.output).toBe(0);
      const answers = JSON.parse(run.stdout.split("\n").at(-1)!);
      expect(answers).toEqual(CASES.map((c) => verdict(c.results, c.expected, c.stopped)));
    },
    120_000,
  );

  it(
    "passes A7.8 only when every place was scanned, the installer and the package among them, with nothing found (Test-Scans)",
    () => {
      // Stand-ins for Defender's cmdlets: a scan that completes or throws, its detections, its state.
      const script = `${DEFINE}
function Start-MpScan { [CmdletBinding()] param([string] $ScanType, [string] $ScanPath) if ($env:SCAN_THROWS -eq '1') { throw 'Start-MpScan: the scan could not start (0x800106ba)' } }
function Get-MpThreatDetection { [CmdletBinding()] param() if ($env:DETECTION -eq '1') { [pscustomobject]@{ ThreatID = 7; InitialDetectionTime = Get-Date; Resources = 'file:_C:\\x\\setup.exe' } } }
function Get-MpThreat { [CmdletBinding()] param() [pscustomobject]@{ ThreatID = 7; ThreatName = 'Test:Win32/Sample' } }
function Get-DefenderState { [ordered]@{ realTime = $true } }
function Info([string] $Text) { }
$installer = [IO.Path]::GetTempFileName(); $package = [IO.Path]::GetTempFileName()
$answers = [ordered]@{}
foreach ($case in @('clean', 'throws', 'empty', 'detected', 'no package', 'gone')) {
  $env:SCAN_THROWS = ''; $env:DETECTION = ''
  $required = @($installer, $package)
  if ($case -eq 'throws') { $env:SCAN_THROWS = '1' }
  if ($case -eq 'detected') { $env:DETECTION = '1' }
  if ($case -eq 'empty') { $required = @() }
  if ($case -eq 'no package') { $required = @($installer, $null) }
  if ($case -eq 'gone') { $required = @($installer, ($package + '.gone')) }
  $answers[$case] = Test-Scans $required @() (Get-Date).AddMinutes(-5)
}
Remove-Item -LiteralPath $installer, $package
ConvertTo-Json -InputObject $answers -Depth 4 -Compress`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "standard-user-check.ps1"), FUNCTIONS: "Test-Scans" });
      expect(run.status, run.output).toBe(0);
      const answers = JSON.parse(run.stdout.split("\n").at(-1)!) as Record<string, { outcome: string; detail: string }>;
      expect(answers.clean!.outcome).toBe("pass");
      expect(answers.clean!.detail).toContain("2 of 2 place(s) scanned");
      // Every scan threw: Defender did not scan, so A7.8 cannot pass; the runner kept it from deciding.
      expect(answers.throws!.outcome).toBe("inconclusive");
      expect(answers.throws!.detail).toContain("0 of 2 place(s) scanned");
      expect(answers.throws!.detail).toContain("the scan could not start");
      // Nothing to scan, not even the installer and the package: no pass.
      expect(answers.empty!.outcome).toBe("fail");
      expect(answers.empty!.detail).toContain("0 of 0 place(s) scanned");
      expect(answers.empty!.detail).toContain("nothing required to scan");
      expect(answers.detected!.outcome).toBe("fail");
      expect(answers.detected!.detail).toContain("1 detection(s): Test:Win32/Sample");
      // No package made in this run (D2's packing step made none): the evidence is short, not bad.
      expect(answers["no package"]!.outcome).toBe("inconclusive");
      expect(answers["no package"]!.detail).toContain("1 of 1 place(s) scanned");
      expect(answers["no package"]!.detail).toContain("the installer and the package must both be scanned: 1 of 2 there");
      // A package given but gone before its scan (Defender may have quarantined it): no pass, and no benefit of the doubt.
      expect(answers.gone!.outcome).toBe("fail");
      expect(answers.gone!.detail).toContain("the installer and the package must both be scanned: 1 of 2 there");
    },
    120_000,
  );

  it(
    "hides profile paths, SIDs, the test user, this machine and the accounts in A7's and the package actions' output",
    () => {
      const sample = "Add-AppxPackage C:\\Users\\uvcheck1a2b3c\\AppData\\Local\\x failed for uvcheck1a2b3c on FV-AZ123-456 (runneradmin, S-1-5-21-1004336348-1177238915-682003330-1001); D:/Users/runneradmin/x";
      const env = { COMPUTERNAME: "fv-az123-456", USERNAME: "runneradmin", SAMPLE: sample };
      const a7 = runPowerShell(`${DEFINE}\n$userName = 'uvcheck1a2b3c'\nHide-Names $env:SAMPLE`, { ...env, SCRIPT_FILE: join(here, "standard-user-check.ps1"), FUNCTIONS: "Hide-Names" });
      expect(a7.output).toBe("Add-AppxPackage %USERPROFILE%\\AppData\\Local\\x failed for <the test user> on <this machine> (<the runner's account>, <SID>); %USERPROFILE%/x");
      const actions = runPowerShell(`${DEFINE}\nHide-Text $env:SAMPLE`, { ...env, USERNAME: "uvcheck1a2b3c", SCRIPT_FILE: join(here, "package-check.ps1"), FUNCTIONS: "Hide-Text" });
      expect(actions.output).toBe("Add-AppxPackage %USERPROFILE%\\AppData\\Local\\x failed for <this account> on <this machine> (runneradmin, <SID>); %USERPROFILE%/x");
    },
    120_000,
  );

  it(
    "hides, in the BitLocker probe's output, this machine, the accounts, its user and passwords, GUIDs but the property keys, SIDs and recovery passwords",
    () => {
      const sample =
        "Access denied on FV-AZ123-456 for C:\\Users\\blp0123456789ab\\x as runneradmin; protector {01234567-89AB-CDEF-0123-456789ABCDEF}, key {2D15A9A1-A556-4189-91AD-027458F11A07}; S-1-5-21-1004336348-1177238915-682003330-1001 and S-1-5-32-545; pw 123456-123456-123456-123456-123456-123456-123456-123456; x Aa1!secretpassword+/= y";
      const script = `${DEFINE}
$script:Secrets = New-Object 'System.Collections.Generic.List[string]'
foreach ($known in @('fv-az123-456', 'runneradmin', 'blp0123456789ab', 'Aa1!secretpassword+/=')) { $script:Secrets.Add($known) }
$script:PublicGuids = @('2d15a9a1-a556-4189-91ad-027458f11a07')
Hide $env:SAMPLE`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), FUNCTIONS: "Hide", SAMPLE: sample });
      expect(run.output).toBe(
        "Access denied on <hidden> for C:\\Users\\<hidden>\\x as <hidden>; protector <guid>, key {2D15A9A1-A556-4189-91AD-027458F11A07}; <sid> and S-1-5-32-545; pw <recovery password>; x <hidden> y",
      );
    },
    120_000,
  );

  it(
    "stops and removes a BitLocker feature install that outlasts its limit, and reads nothing that needs it (Invoke-FeatureAndVhd)",
    () => {
      // A job that is still running when its wait ends: the install did not finish.
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$script:calls = @()
function Start-Job { [CmdletBinding()] param([scriptblock] $ScriptBlock) $script:calls += 'Start-Job'; [pscustomobject]@{ State = 'Running' } }
function Wait-Job { [CmdletBinding()] param($Job, [int] $Timeout) $script:calls += "Wait-Job $Timeout" }
function Stop-Job { [CmdletBinding()] param($Job) $script:calls += 'Stop-Job'; $Job.State = 'Stopped' }
function Remove-Job { [CmdletBinding()] param($Job, [switch] $Force) $script:calls += "Remove-Job $Force" }
function Receive-Job { [CmdletBinding()] param($Job) throw 'Receive-Job on a job that did not finish' }
function Get-Tools { [ordered]@{ feature = 'InstallPending' } }
function Read-Fixed { $script:calls += 'Read-Fixed' }
function Invoke-Vhd { $script:calls += 'Invoke-Vhd'; [ordered]@{ steps = @([ordered]@{ step = 'made'; actions = '' }); letter = 'Q' } }
$report = [ordered]@{ facts = [ordered]@{ tools = [ordered]@{ feature = 'Available' } } }
Invoke-FeatureAndVhd $report
$null = Get-Printed
Write-Report $report
$text = Get-Printed
ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{ calls = @($script:calls); vhd = [string]$report.vhd.error; steps = @($report.vhd.steps | Where-Object { $_ }).Count; text = $text })`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as { calls: string[]; vhd: string; steps: number; text: string };
      expect(answer.calls).toEqual(["Start-Job", "Wait-Job 480", "Stop-Job", "Remove-Job True"]);
      expect(answer.vhd).toBe("not reached: the feature's install did not finish within 480 s");
      expect(answer.steps).toBe(0);
      expect(answer.text).toContain("not reached: the feature's install did not finish within 480 s");
      expect(answer.text).not.toContain("| Step | fveapi before |");
    },
    120_000,
  );

  it(
    "installs nothing on a client OS: reads the VHDX's states where BitLocker is built in (manage-bde or its module), says so and reads none where the edition has neither, and installs on Windows Server as before (Invoke-FeatureAndVhd, Write-Report)",
    () => {
      // Windows 11 (the windows-11-arm runner) has no ServerManager module and no Install-WindowsFeature.
      // The cases are read as ( $env:CASES | ConvertFrom-Json ), not @( ... ): Windows PowerShell 5.1's
      // ConvertFrom-Json writes a JSON array as one object, which ( ) enumerates and @( ) keeps whole,
      // as one case whose name is every name (ConvertTo-Json then refuses it as a key).
      const script = `${DEFINE_ALL}
${PROBE_STATE}
function Start-Job { [CmdletBinding()] param([scriptblock] $ScriptBlock) $script:calls += 'Start-Job'; [pscustomobject]@{ State = 'Completed' } }
function Wait-Job { [CmdletBinding()] param($Job, [int] $Timeout) }
function Receive-Job { [CmdletBinding()] param($Job) [pscustomobject]@{ Success = $true; RestartNeeded = 'No'; ExitCode = 'Success'; FeatureResult = @() } }
function Stop-Job { [CmdletBinding()] param($Job) }
function Remove-Job { [CmdletBinding()] param($Job, [switch] $Force) }
function Get-Tools { [ordered]@{ feature = 'Installed'; manageBde = $true; module = $true } }
function Read-Fixed { $script:calls += 'Read-Fixed'; [ordered]@{ admin = [ordered]@{} } }
function Invoke-Vhd { $script:calls += 'Invoke-Vhd'; [ordered]@{ steps = @(); letter = 'Q' } }
$out = [ordered]@{}
foreach ($case in ($env:CASES | ConvertFrom-Json)) {
  $script:calls = @()
  $report = [ordered]@{ facts = [ordered]@{ windows = $case.windows; productType = $case.productType; tools = [ordered]@{ feature = $case.feature; manageBde = $case.manageBde; module = $case.module }; verbs = @() } }
  Invoke-FeatureAndVhd $report
  $logged = Get-Printed
  Write-Report $report
  $out[$case.name] = [ordered]@{ calls = @($script:calls); vhd = [string]$report.vhd.error; logged = $logged; text = (Get-Printed) }
}
ConvertTo-Json -Compress -Depth 4 -InputObject $out`;
      const client = { windows: "Microsoft Windows 11 Enterprise 10.0.26200, build 26200", productType: "workstation", feature: "not Windows Server" };
      const server = { windows: "Microsoft Windows Server 2025 Datacenter 10.0.26100, build 26100", productType: "server" };
      const cases = [
        { name: "both", ...client, manageBde: true, module: true },
        { name: "manageBde", ...client, manageBde: true, module: false },
        { name: "module", ...client, manageBde: false, module: true },
        { name: "neither", ...client, windows: "Microsoft Windows 11 Home 10.0.26200, build 26200", manageBde: false, module: false },
        { name: "serverAvailable", ...server, feature: "Available", manageBde: false, module: false },
        { name: "serverRemoved", ...server, feature: "Removed", manageBde: true, module: true },
        { name: "serverInstalled", ...server, feature: "Installed", manageBde: true, module: true },
      ];
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), CASES: JSON.stringify(cases) });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as Record<string, { calls: string[]; vhd: string; logged: string; text: string }>;
      const builtIn = "- BitLocker on this client edition: built in";
      const absent = "- BitLocker on this client edition: absent (no manage-bde, no BitLocker module), so nothing is installed and no VHDX state is read";
      const notRead = "not read: this edition of Windows has no BitLocker (no manage-bde, no BitLocker module)";
      // Built in, shown by either tool: nothing installed, and the VHDX's states read.
      for (const name of ["both", "manageBde", "module"]) {
        expect(answer[name]!.calls, name).toEqual(["Invoke-Vhd"]);
        expect(answer[name]!.vhd, name).toBe("");
        expect(answer[name]!.text, name).toContain(builtIn);
        expect(answer[name]!.text, name).not.toContain(absent);
      }
      expect(answer.both!.text).toContain(`${builtIn} (manage-bde True, PowerShell module True), so nothing is installed`);
      // An edition without either: nothing installed, no VHDX made, and the log and the report say why.
      expect(answer.neither!.calls).toEqual([]);
      expect(answer.neither!.vhd).toBe(notRead);
      expect(answer.neither!.logged).toContain(`BitLocker probe: ${notRead}`);
      expect(answer.neither!.text).toContain("- Windows: Microsoft Windows 11 Home 10.0.26200, build 26200 (workstation");
      expect(answer.neither!.text).toContain(absent);
      expect(answer.neither!.text).toContain(`- Stopped: ${notRead}`);
      expect(answer.neither!.text).not.toContain("| Step | fveapi before |");
      // Windows Server as before: the feature installed when Available or Removed, whatever else is there, and no client line.
      for (const name of ["serverAvailable", "serverRemoved"]) expect(answer[name]!.calls, name).toEqual(["Start-Job", "Read-Fixed", "Invoke-Vhd"]);
      expect(answer.serverInstalled!.calls).toEqual(["Invoke-Vhd"]);
      for (const name of ["serverAvailable", "serverRemoved", "serverInstalled"]) {
        expect(answer[name]!.vhd, name).toBe("");
        expect(answer[name]!.text, name).not.toContain("client edition");
      }
    },
    120_000,
  );

  it(
    "shows each reader's own fveapi state beside its value, and marks a VHDX state that changed during its readings (Add-Snapshot, Write-Report)",
    () => {
      // Encryption ends between the readings: fveapi says encrypting before them and on after them,
      // and the task reader, the last, reads 1 beside its own fveapi state of on.
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$encrypting = [ordered]@{ flags = '0x00042121'; percent = 40; state = 'encrypting' }
$on = [ordered]@{ flags = '0x00041109'; percent = 100; state = 'on' }
$script:fveReads = 0
function Read-Fve([string] $Letter) { $script:fveReads++; if ($script:fveReads -eq 1) { $encrypting } else { $on } }
function Read-Drive([string] $Letter, [switch] $Full) {
  [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = 3 }; shellApp = [ordered]@{ how = 'This PC'; type = 'UInt32'; value = 3 }; fve = $encrypting
    manageBde = [ordered]@{ conversion = 'Encryption in Progress'; protection = 'Protection Off'; lock = 'Unlocked'; protectors = 'Password' }; wmi = [ordered]@{ protection = 0; conversion = 2; lock = 0 } }
}
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) {
  $value = 3; $fve = $encrypting
  if ($How -eq 'task') { $value = 1; $fve = $on }
  [ordered]@{ drives = [ordered]@{ Q = [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = $value }; fve = $fve } } }
}
$steps = New-Object System.Collections.ArrayList
Add-Snapshot $steps 'encrypting' 'Q' @('Enable-BitLocker')
$line = Get-Printed
Write-Report ([ordered]@{ vhd = [ordered]@{ letter = 'Q'; steps = $steps } })
$text = Get-Printed
ConvertTo-Json -Compress -InputObject ([ordered]@{ line = $line.Trim(); text = $text })`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as { line: string; text: string };
      const lines = answer.text.split("\n");
      const cells = (line: string | undefined) => (line ?? "").split(" | ").map((cell) => cell.replace(/^\| /, "").replace(/ \|$/, ""));
      const header = cells(lines.find((line) => line.startsWith("| Step |")));
      const row = cells(lines.find((line) => line.startsWith("| encrypting")));
      const column = (name: string) => header.findIndex((cell) => cell.includes(name));
      // The table's lines whole, as printed (on Windows they once came back split, through Out-String).
      expect(header, answer.text).toContain("IShellItem2, standard user, task");
      expect(row.length, answer.text).toBe(header.length);
      // Each reader's value beside the fveapi state it read itself.
      expect(row[column("standard user, task")]).toBe("1 (fveapi on)");
      expect(row[column("standard user, logon")]).toBe("3 (fveapi encrypting)");
      expect(row[column("administrator, new process")]).toBe("3 (fveapi encrypting)");
      expect(row[column("administrator, same process")]).toBe("3 (fveapi encrypting)");
      // The row's own state moved while it was read.
      expect(row[0]).toBe("encrypting (changed during the readings)");
      // The log line, printed as the state is read, says the same.
      expect(answer.line).toContain("standard user (logon) 3 (fveapi encrypting), (task) 1 (fveapi on)");
      expect(answer.line).toContain("changed during the readings (fveapi encrypting before, on after)");
    },
    120_000,
  );

  it(
    "counts a task reader that never started (0x00041303) as no answer: no second attempt and no extra wait (Invoke-Reader)",
    () => {
      // Run 48715209807: the task never ran, and each of its 8 readings waited the full 120 s.
      const script = `${DEFINE}
${PROBE_STATE}
function Get-SecondsLeft { 1000 }
$script:User = [pscustomobject]@{ Name = 'blptest'; Secure = (New-Object System.Security.SecureString); Plain = 'x'; Sid = [pscustomobject]@{ Value = 'S-1-5-21-1-2-3-1001' } }
$script:attempts = 0; $script:waited = 0
function Invoke-TaskReader([string[]] $Argv, [string] $OutFile, [int] $Seconds) { $script:attempts++; $script:waited += $Seconds; return 0x41303 }
$errors = @(1..3 | ForEach-Object { [string](Invoke-Reader 'task' @('Q')).error })
ConvertTo-Json -Compress -InputObject ([ordered]@{ attempts = $script:attempts; waited = $script:waited; errors = $errors; hung = @($script:Hung) })`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), FUNCTIONS: "Invoke-Reader,Get-ReaderAccount,Hex,Fail" });
      expect(run.status, run.output).toBe(0);
      expect(JSON.parse(run.stdout.split("\n").at(-1)!)).toEqual({
        attempts: 1,
        waited: 120,
        errors: [
          "no answer within 120 s: the task had not started (0x00041303)",
          "not read: an earlier reading this way got no answer in time",
          "not read: an earlier reading this way got no answer in time",
        ],
        hung: ["task"],
      });
    },
    120_000,
  );

  it(
    "keeps the BitLocker probe within its budget: no reader with under 20 s left, no second try of a way that hung, no VHDX state with under 90 s left, capped waits",
    () => {
      // The budget is whatever $script:left says; the readers' launches and BitLocker are stand-ins.
      const script = `${DEFINE}
${PROBE_STATE}
$result = [ordered]@{}
$Minutes = 2
$result.left = Get-SecondsLeft
$Minutes = 20
function Get-SecondsLeft { $script:left }
$WindowsPowerShell = 'powershell.exe'
$script:User = [pscustomobject]@{ Name = 'blptest'; Secure = (New-Object System.Security.SecureString); Plain = 'x'; Sid = [pscustomobject]@{ Value = 'S-1-5-21-1-2-3-1001' } }
$script:Admin = [pscustomobject]@{ Name = 'blatest'; Secure = (New-Object System.Security.SecureString); Plain = 'x'; Sid = [pscustomobject]@{ Value = 'S-1-5-21-1-2-3-1002' } }
$script:launches = @(); $script:waits = @(); $script:exits = $true; $script:taskResult = 0
function Start-ReaderProcess([string] $How, [string[]] $Argv) {
  $script:launches += $How
  $p = New-Object psobject -Property @{ ExitCode = 0; Exits = $script:exits }
  $p | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($ms) $script:waits += @($ms / 1000); return $this.Exits }
  $p | Add-Member -MemberType ScriptMethod -Name Kill -Value { }
  return $p
}
function Invoke-TaskReader([string[]] $Argv, [string] $OutFile, [int] $Seconds) { $script:launches += 'task'; $script:waits += @($Seconds); return $script:taskResult }
$ways = @('admin', 'filtered', 'logon', 'task')

# Under 20 s left: no reader starts. 20 s: each starts, waiting 20 s; with more, never over 120 s.
$script:left = 19
$result.at19 = [ordered]@{ errors = @($ways | ForEach-Object { [string](Invoke-Reader $_ @('Q')).error }); launches = @($script:launches) }
$script:left = 20
foreach ($way in $ways) { $null = Invoke-Reader $way @('Q') }
$script:left = 1000
foreach ($way in $ways) { $null = Invoke-Reader $way @('Q') }
$result.started = [ordered]@{ launches = @($script:launches); waits = @($script:waits) }

# A way that got no answer in time is not tried again; the others still are.
$script:launches = @()
$script:exits = $false
$tries = [ordered]@{ logon = [string](Invoke-Reader 'logon' @('Q')).error }
$tries.filtered = [string](Invoke-Reader 'filtered' @('Q')).error
$script:exits = $true
$tries.logonAgain = [string](Invoke-Reader 'logon' @('Q')).error
$tries.filteredAgain = [string](Invoke-Reader 'filtered' @('Q')).error
$script:taskResult = 0x41301
$tries.task = [string](Invoke-Reader 'task' @('Q')).error
$script:taskResult = 0
$tries.taskAgain = [string](Invoke-Reader 'task' @('Q')).error
$null = Invoke-Reader 'admin' @('Q')
$tries.launches = @($script:launches)
$tries.hung = @($script:Hung)
$result.hung = $tries

# Wait-Conversion: never past the budget, less a minute for the state's reading.
$script:polls = 0
function Get-BitLockerVolume { [CmdletBinding()] param($MountPoint) $script:polls++; [pscustomobject]@{ VolumeStatus = 'EncryptionInProgress' } }
function Start-Sleep { [CmdletBinding()] param([int] $Seconds, [int] $Milliseconds) [System.Threading.Thread]::Sleep(200) }
$script:left = 60
$conversion = [ordered]@{ at60 = (Wait-Conversion 'Q' 'FullyEncrypted' 300); polls60 = $script:polls }
$script:left = 62
$conversion.at62 = Wait-Conversion 'Q' 'FullyEncrypted' 300
$result.conversion = $conversion

# Install-BitLockerFeature: up to 8 minutes, leaving 4 for the VHDX, and at least 30 s.
$script:timeouts = @()
function Start-Job { [CmdletBinding()] param([scriptblock] $ScriptBlock) [pscustomobject]@{ State = 'Completed' } }
function Wait-Job { [CmdletBinding()] param($Job, [int] $Timeout) $script:timeouts += @($Timeout) }
function Receive-Job { [CmdletBinding()] param($Job) [pscustomobject]@{ Success = $true; RestartNeeded = 'Yes'; ExitCode = 'SuccessRestartRequired'; FeatureResult = @() } }
function Stop-Job { [CmdletBinding()] param($Job) }
function Remove-Job { [CmdletBinding()] param($Job, [switch] $Force) }
function Get-Tools { [ordered]@{} }
foreach ($budget in @(100000, 400, 200)) { $script:left = $budget; $null = Install-BitLockerFeature }
$result.installTimeouts = @($script:timeouts)

# Invoke-Vhd: the budget runs out after state k; the next state is not read.
function Get-FreeLetter { 'Q' }
function Get-FreeGb { 74 }
function Set-Content { [CmdletBinding()] param($LiteralPath, $Encoding, $Value) $script:diskpart = @($Value) }
function Invoke-Native([string] $File, [string[]] $Arguments) { [pscustomobject]@{ Code = 0; Lines = @() } }
function Test-Path { [CmdletBinding()] param($LiteralPath) $true }
function New-Password { 'x' }
function ConvertTo-SecureString { [CmdletBinding()] param($String, [switch] $AsPlainText, [switch] $Force) New-Object System.Security.SecureString }
function Act([scriptblock] $Block) { $null }
function Invoke-Bde([string[]] $Arguments) { $null }
function Wait-Conversion([string] $Letter, [string] $Until, [int] $Seconds) { 'waited' }
function Write-VhdData([string] $File, [int] $SizeMb) { [ordered]@{ mb = 0; seconds = 0 } }
function Add-Snapshot($Steps, [string] $Name, [string] $Letter, [object[]] $Actions, [switch] $Hold) {
  [void]$Steps.Add([ordered]@{ step = $Name })
  $script:left = 1000
  if ($Steps.Count -ge $script:stopAfter) { $script:left = 89 }
}
$result.vhd = @(1..13 | ForEach-Object {
  $script:stopAfter = $_
  $v = Invoke-Vhd
  [ordered]@{ steps = @($v.steps | ForEach-Object { $_.step }); error = [string]$v.error }
})
# The VHDX's size, from the work folder's drive's free space; and each state with its class.
$result.diskpart = [string]$script:diskpart[0]
$result.sized = [ordered]@{ freeGb = $v.freeGb; sizeMb = $v.sizeMb }
$result.sizes = @(@($null, 0, 11, 12.5, 20, 26, 500) | ForEach-Object { Get-VhdSize $_ })
$result.vhdStates = @(Get-VhdStates)
ConvertTo-Json -Compress -Depth 5 -InputObject $result`;
      const run = runPowerShell(script, {
        SCRIPT_FILE: join(here, "bitlocker-probe.ps1"),
        FUNCTIONS: "Get-SecondsLeft,Invoke-Reader,Get-ReaderAccount,Wait-Conversion,Install-BitLockerFeature,Test-Budget,Get-VhdStates,Get-VhdSize,Invoke-Vhd,Hex,Fail",
      });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as {
        left: number;
        at19: { errors: string[]; launches: string[] };
        started: { launches: string[]; waits: number[] };
        hung: { logon: string; filtered: string; logonAgain: string; filteredAgain: string; task: string; taskAgain: string; launches: string[]; hung: string[] };
        conversion: { at60: string; polls60: number; at62: string };
        installTimeouts: number[];
        vhd: { steps: string[]; error: string }[];
        diskpart: string;
        sized: { freeGb: number; sizeMb: number };
        sizes: number[];
        vhdStates: [string, string][];
      };
      // The budget: two minutes, just started.
      expect(answer.left).toBeGreaterThan(100);
      expect(answer.left).toBeLessThanOrEqual(120);
      const spent = "not read: the probe's time budget is spent";
      expect(answer.at19).toEqual({ errors: [spent, spent, spent, spent], launches: [] });
      expect(answer.started).toEqual({
        launches: ["admin", "filtered", "logon", "task", "admin", "filtered", "logon", "task"],
        waits: [20, 20, 20, 20, 120, 120, 120, 120],
      });
      const again = "not read: an earlier reading this way got no answer in time";
      expect(answer.hung).toEqual({
        logon: "no answer within 120 s",
        filtered: "no answer within 120 s",
        logonAgain: again,
        filteredAgain: again,
        task: "no answer within 120 s",
        taskAgain: again,
        launches: ["logon", "filtered", "task", "admin"],
        hung: ["logon", "filtered", "task"],
      });
      expect(answer.conversion.at60).toBe("not waited for FullyEncrypted: the probe's time budget is spent");
      expect(answer.conversion.polls60).toBe(0);
      expect(answer.conversion.at62).toBe("not FullyEncrypted within 2 s");
      expect(answer.installTimeouts).toEqual([480, 160, 30]);
      // The VHDX's states in order: the ones run 48715209807 did not reach come straight after "on";
      // the three it did read come last.
      const states = [
        "off (a new NTFS volume)",
        "encryption paused",
        "encrypting",
        "on",
        "locked",
        "on (unlocked)",
        "decryption paused",
        "decrypting",
        "off (decrypted)",
        "on (used space only)",
        "suspended",
        "clear key, no key protector",
        "on (password protector added, resumed)",
      ];
      expect(answer.vhd).toEqual(
        states.map((_, k) => ({
          steps: states.slice(0, k + 1),
          error: k + 1 < states.length ? `stopped before "${states[k + 1]}": the probe's time budget (20 minutes) is spent` : "",
        })),
      );
      // Each state, in that order, with the state (Get-FveState's) that every reader's own fveapi, and
      // gate_probe's, must read for the row to count as reached (Get-VhdStates; RV-G1-1, RV-G1-R1):
      // the state itself, not its class, which the paused and the active conversion share.
      const fveStates = [
        "off",
        "encryption paused",
        "encrypting",
        "on",
        "locked",
        "on",
        "decryption paused",
        "decrypting",
        "off",
        "on",
        "suspended",
        "clear key, no protector",
        "on",
      ];
      expect(answer.vhdStates).toEqual(states.map((state, k) => [state, fveStates[k]]));
      // The VHDX's size (Get-VhdSize): as large as the drive allows for the encrypting and
      // decrypting rows (which 14 GB still did not outlast in run 50453379580), at most 16 GB,
      // leaving the work folder's drive 10 GB, and at least 2 GB.
      expect(answer.diskpart).toMatch(/^create vdisk file=".*probe\.vhdx" maximum=16384 type=expandable$/);
      expect(answer.sized).toEqual({ freeGb: 74, sizeMb: 16384 });
      expect(answer.sizes).toEqual([2048, 2048, 2048, 2560, 10240, 16384, 16384]);
    },
    120_000,
  );

  it(
    "holds each converting row while its readers read: data on the new volume before BitLocker, each reading of \"encrypting\" and \"decrypting\" resumed just before it and paused just after it, the conversion resumed before each wait, the data removed before used space only (Invoke-Vhd, Add-Snapshot, Invoke-Held, Write-Report)",
    () => {
      // Run 50453379580 (RV-G1-R1): resumed for the whole row, a new volume's conversion ended within
      // the row (encrypting: 0.4%, 14.7%, 71.9%, then on, within about 4 s), so the conversion is held
      // paused between readings and has data to work through. BitLocker, the readers and the waits
      // are stand-ins that record their calls; the second resume fails, and so does the third pause
      // (RV-G1-R4), both around "encrypting"'s second reading, "administrator, new process": each
      // failure goes into that reading's hold, the log's line and the report's Held line.
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$script:calls = New-Object 'System.Collections.Generic.List[string]'
function Get-SecondsLeft { 1000 }
function Get-FreeLetter { 'Q' }
function Get-FreeGb { 74 }
function Set-Content { [CmdletBinding()] param($LiteralPath, $Encoding, $Value) }
function Invoke-Native([string] $File, [string[]] $Arguments) { [pscustomobject]@{ Code = 0; Lines = @() } }
function Test-Path { [CmdletBinding()] param($LiteralPath) $true }
function New-Password { 'x' }
function ConvertTo-SecureString { [CmdletBinding()] param($String, [switch] $AsPlainText, [switch] $Force) New-Object System.Security.SecureString }
function Act([scriptblock] $Block) { $script:calls.Add('act ' + ($Block.ToString().Trim() -split '\\s+')[0]); $null }
$script:resumes = 0
$script:pauses = 0
function Invoke-Bde([string[]] $Arguments) {
  $script:calls.Add('bde ' + ($Arguments -join ' '))
  if ($Arguments[0] -eq '-resume') { $script:resumes++; if ($script:resumes -eq 2) { return 'manage-bde -resume: exit 0x80310030 ERROR: stand-in' } }
  if ($Arguments[0] -eq '-pause') { $script:pauses++; if ($script:pauses -eq 3) { return 'manage-bde -pause: exit 0x80310030 ERROR: stand-in pause' } }
  return $null
}
function Wait-Conversion([string] $Letter, [string] $Until, [int] $Seconds) { $script:calls.Add(('wait {0} {1}' -f $Until, $Seconds)); return ('{0} after 1 s' -f $Until) }
function Write-VhdData([string] $File, [int] $SizeMb) { $script:calls.Add(('data {0} {1}' -f $File, $SizeMb)); return [ordered]@{ mb = 4096; seconds = 25 } }
$script:percent = 0
function Read-Fve([string] $Letter) { $script:calls.Add('fve ' + $Letter); $script:percent++; return [ordered]@{ flags = '0x002001A1'; percent = $script:percent; state = 'encryption paused' } }
function Read-Drive([string] $Letter, [switch] $Full) { $script:calls.Add('read ' + $Letter); return [ordered]@{ fve = [ordered]@{ flags = '0x00202121'; percent = 1; state = 'encrypting' } } }
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) { $script:calls.Add('reader ' + $How); return [ordered]@{ error = 'stand-in' } }
$v = Invoke-Vhd
$out = [ordered]@{ calls = @($script:calls); error = [string]$v.error; data = $v.data }
$out.steps = @($v.steps | ForEach-Object {
    [ordered]@{ step = $_.step; actions = $_.actions; holds = @(@($_.holds) | Where-Object { $_ } | ForEach-Object { '{0}: resume {1}; pause {2}; after {3}' -f $_.reading, [string]$_.resume, [string]$_.pause, $_.after.state }) }
  })
$out.log = Get-Printed
Write-Report ([ordered]@{ vhd = $v })
$out.report = Get-Printed
# A reading that fails is still paused after, and the error goes on; an unheld row's reading is
# only read.
$script:calls.Clear()
$step = [ordered]@{ holds = (New-Object System.Collections.ArrayList) }
$out.threw = $(try { Invoke-Held $step 'standard user, logon' 'Q' { throw 'a reading that fails' }; 'no' } catch { [string]$_ })
$out.threwCalls = @($script:calls)
$out.threwHolds = $step.holds.Count
$script:calls.Clear()
$out.unheld = Invoke-Held ([ordered]@{}) 'administrator' 'Q' { 'read' }
$out.unheldCalls = @($script:calls)
ConvertTo-Json -Compress -Depth 6 -InputObject $out`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as {
        calls: string[];
        error: string;
        data: { mb: number; seconds: number };
        steps: { step: string; actions: string; holds: string[] }[];
        log: string;
        report: string;
        threw: string;
        threwCalls: string[];
        threwHolds: number;
        unheld: string;
        unheldCalls: string[];
      };
      const five = ["read Q", "reader admin", "reader filtered", "reader logon", "reader task"];
      // A row's readings: fveapi before, the five readers (each held where the row is), fveapi after.
      const row = (held: boolean) => ["fve Q", ...five.flatMap((reading) => (held ? ["bde -resume Q:", reading, "bde -pause Q:", "fve Q"] : [reading])), "fve Q"];
      expect(answer.calls).toEqual([
        ...row(false), // off (a new NTFS volume)
        "data Q:\\blprobe-data.bin 16384",
        "act Enable-BitLocker",
        "bde -pause Q:",
        ...row(false), // encryption paused
        ...row(true), // encrypting: no resume before the row; each reading held
        "bde -resume Q:",
        "wait FullyEncrypted 300",
        ...row(false), // on
        "act Lock-BitLocker",
        ...row(false), // locked
        "act Unlock-BitLocker",
        ...row(false), // on (unlocked)
        "act Disable-BitLocker",
        "bde -pause Q:",
        ...row(false), // decryption paused
        ...row(true), // decrypting: held
        "bde -resume Q:",
        "wait FullyDecrypted 300",
        ...row(false), // off (decrypted)
        "act Remove-Item",
        "act Enable-BitLocker",
        "wait FullyEncrypted 120",
        ...row(false), // on (used space only)
        "act Suspend-BitLocker",
        ...row(false), // suspended
        "bde -protectors -delete Q:",
        ...row(false), // clear key, no key protector
        "act Add-BitLockerKeyProtector",
        "act Resume-BitLocker",
        ...row(false), // on (password protector added, resumed)
      ]);
      expect(answer.error).toBe("");
      expect(answer.data).toEqual({ mb: 4096, seconds: 25 });
      const readings = ["administrator", "administrator, new process", "administrator account, unelevated", "standard user, logon", "standard user, task"];
      const held = "held: manage-bde -resume just before each reading, -pause just after it";
      const byStep = Object.fromEntries(answer.steps.map((step) => [step.step, step]));
      expect(answer.steps.map((step) => step.step)).toHaveLength(13);
      expect(byStep.encrypting).toEqual({
        step: "encrypting",
        actions: held,
        holds: readings.map((reading, k) =>
          k === 1
            ? `${reading}: resume manage-bde -resume: exit 0x80310030 ERROR: stand-in; pause manage-bde -pause: exit 0x80310030 ERROR: stand-in pause; after encryption paused`
            : `${reading}: resume ; pause ; after encryption paused`,
        ),
      });
      expect(byStep.decrypting).toEqual({ step: "decrypting", actions: held, holds: readings.map((reading) => `${reading}: resume ; pause ; after encryption paused`) });
      // Only those two rows are held.
      expect(answer.steps.filter((step) => step.holds.length > 0).map((step) => step.step)).toEqual(["encrypting", "decrypting"]);
      expect(byStep.on!.actions).toBe("FullyEncrypted after 1 s");
      expect(byStep["off (decrypted)"]!.actions).toBe("FullyDecrypted after 1 s");
      expect(byStep["on (used space only)"]!.actions).toBe("the data removed; Enable-BitLocker -UsedSpaceOnly -PasswordProtector; FullyEncrypted after 1 s");
      // The log's line for each held row, and the report: what was held, fveapi after each pause, what failed.
      const heldLine = (text: string, step: string) => text.split("\n").find((line) => line.startsWith(`- Held, "${step}": `)) ?? "";
      expect(answer.log).toMatch(/VHDX step "encrypting": .*; held: each of the 5 readings resumed just before it and paused just after it, [\d.]+ s in all; fveapi after each pause: (encryption paused \(0x002001A1, \d+%\), ){4}encryption paused \(0x002001A1, \d+%\); failed: resume before administrator, new process: manage-bde -resume: exit 0x80310030 ERROR: stand-in; pause after administrator, new process: manage-bde -pause: exit 0x80310030 ERROR: stand-in pause$/m);
      expect(answer.log).toMatch(/VHDX step "decrypting": .*; held: each of the 5 readings .*; failed: none$/m);
      expect(answer.log).not.toMatch(/VHDX step "on": .*held/);
      expect(heldLine(answer.report, "encrypting")).toMatch(
        /^- Held, "encrypting": each of the 5 readings resumed just before it and paused just after it, [\d.]+ s in all; fveapi after each pause: .*; failed: resume before administrator, new process: manage-bde -resume: exit 0x80310030 ERROR: stand-in; pause after administrator, new process: manage-bde -pause: exit 0x80310030 ERROR: stand-in pause$/,
      );
      expect(heldLine(answer.report, "decrypting")).toMatch(/^- Held, "decrypting": each of the 5 readings .*; failed: none$/);
      expect(answer.report).toContain("- Data on it before BitLocker (Write-VhdData), for its conversion to work through: 4096 MB, written in 25 s");
      // Invoke-Held: a reading that fails is paused after all, its error going on; an unheld one is only read.
      expect(answer.threw).toBe("a reading that fails");
      expect(answer.threwCalls).toEqual(["bde -resume Q:", "bde -pause Q:", "fve Q"]);
      expect(answer.threwHolds).toBe(1);
      expect(answer.unheld).toBe("read");
      expect(answer.unheldCalls).toEqual([]);
    },
    120_000,
  );

  it(
    "writes the VHDX's data through to the disk as non-zero bytes, leaving the volume 1 GB, never past the budget and never over a file (Write-VhdData)",
    () => {
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$dir = Join-Path ([IO.Path]::GetTempPath()) ('blprobe-data-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir -Force | Out-Null
try {
  $out = [ordered]@{}
  function Get-SecondsLeft { 1000 }
  # A volume of 1,034 MB leaves room for 10 MB: two writes of 4 MB; a third would pass it.
  $file = Join-Path $dir 'data.bin'
  $r = Write-VhdData $file 1034 5
  $out.small = [ordered]@{ mb = $r.mb; error = [string]$r.error; size = (Get-Item -LiteralPath $file).Length; timed = ($r.seconds -ge 0 -and $r.seconds -lt 5) }
  $bytes = [IO.File]::ReadAllBytes($file)
  $out.nonZero = @($bytes[0..4095] | Where-Object { $_ -ne 0 }).Count -gt 4000
  # A file already there is never written over (CreateNew): the error, and the file as it was.
  $r = Write-VhdData $file 1034 5
  $out.again = [ordered]@{ mb = $r.mb; error = [string]$r.error; size = (Get-Item -LiteralPath $file).Length }
  # Under two minutes of the budget left: nothing written, no file made.
  function Get-SecondsLeft { 100 }
  $late = Join-Path $dir 'late.bin'
  $r = Write-VhdData $late 102400 25
  $out.late = [ordered]@{ mb = $r.mb; error = [string]$r.error; made = (Test-Path -LiteralPath $late) }
  ConvertTo-Json -Compress -Depth 4 -InputObject $out
} finally { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as Record<string, Record<string, unknown> | boolean>;
      expect(answer.small).toEqual({ mb: 8, error: "", size: 8 * 1024 * 1024, timed: true });
      expect(answer.nonZero).toBe(true);
      expect(answer.again).toMatchObject({ mb: 0, size: 8 * 1024 * 1024 });
      expect((answer.again as { error: string }).error).toMatch(/^IOException 0x[0-9A-F]{8}: The file .*data\.bin' already exists\.?$/);
      expect(answer.late).toEqual({ mb: 0, error: "not written: the probe's time budget is spent", made: false });
    },
    120_000,
  );

  it(
    "reads as an administrator account's unelevated token too: its own column, the token's integrity and elevation, and its readings marked when UAC did not filter it (Write-Report)",
    () => {
      // The same readings twice: once with the administrator account's token filtered by UAC (Limited,
      // Medium), once not (Full, High), as with UAC off or the built-in Administrator.
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$on = [ordered]@{ flags = '0x00201109'; percent = 100; state = 'on' }
$off = [ordered]@{ flags = '0x00000004'; percent = 0; state = 'off' }
function New-Drive($Value, $Fve) { [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = $Value }; shellApp = [ordered]@{ how = 'This PC'; type = 'Int32'; value = $Value }; fve = $Fve } }
function New-Reader($Letter, $Drive, $Account) { [ordered]@{ account = $Account; drives = [ordered]@{ $Letter = $Drive }; seconds = 0.9 } }
$elevated = [ordered]@{ administrator = $true; interactive = $true; batch = $false; service = $false; integrity = 'High'; elevation = 'Full'; administrators = 'enabled'; session = 2 }
$filtered = [ordered]@{ administrator = $false; interactive = $true; batch = $false; service = $false; integrity = 'Medium'; elevation = 'Limited'; administrators = 'deny only'; session = 2 }
$standard = [ordered]@{ administrator = $false; interactive = $true; batch = $false; service = $false; integrity = 'Medium'; elevation = 'Default'; administrators = 'absent'; session = 2 }
$texts = [ordered]@{}
foreach ($case in @('filtered', 'elevated')) {
  $account = $filtered
  if ($case -eq 'elevated') { $account = $elevated }
  $fixed = [ordered]@{ admin = [ordered]@{ C = (New-Drive 2 $off) }; adminProcess = (New-Reader 'C' (New-Drive 2 $off) $elevated); adminFiltered = (New-Reader 'C' (New-Drive 2 $off) $account); userLogon = (New-Reader 'C' (New-Drive 2 $off) $standard); userTask = [ordered]@{ error = 'no answer within 120 s: the task had not started (0x00041303)' } }
  $step = [ordered]@{ step = 'on'; actions = ''; fveBefore = $on; admin = (New-Drive 1 $on); adminProcess = (New-Reader 'Q' (New-Drive 1 $on) $elevated); adminFiltered = (New-Reader 'Q' (New-Drive 1 $on) $account); userLogon = (New-Reader 'Q' (New-Drive 1 $on) $standard); userTask = [ordered]@{ error = 'not read: an earlier reading this way got no answer in time' }; fveAfter = $on }
  Write-Report ([ordered]@{ fixed = $fixed; vhd = [ordered]@{ letter = 'Q'; steps = @($step) } })
  $texts[$case] = Get-Printed
}
ConvertTo-Json -Compress -InputObject $texts`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const texts = JSON.parse(run.stdout.split("\n").at(-1)!) as { filtered: string; elevated: string };
      const cell = (text: string, rowStart: string, columnName: string) => {
        const lines = text.split("\n");
        const cells = (line: string | undefined) => (line ?? "").split(" | ").map((part) => part.replace(/^\| /, "").replace(/ \|$/, ""));
        const header = cells(lines.find((line) => line.startsWith("| Step |")));
        return cells(lines.find((line) => line.startsWith(rowStart)))[header.findIndex((name) => name === columnName)];
      };
      const column = "IShellItem2, administrator account, unelevated";
      expect(texts.filtered.split("\n").some((line) => line.startsWith("| Step |") && line.includes(column)), texts.filtered).toBe(true);
      expect(cell(texts.filtered, "| on |", column)).toBe("1 (fveapi on)");
      expect(texts.filtered).toContain("- The administrator account's token: filtered by UAC (elevation Limited, integrity Medium, Administrators deny only), so its readings are an unelevated administrator's");
      expect(texts.filtered).toContain("| C: | administrator account, unelevated (UAC-filtered logon) | 2 |");
      expect(texts.filtered).toContain("administrator account: administrator False, interactive True, batch False, integrity Medium, elevation Limited, Administrators deny only, session 2, 0.9 s");
      // Not filtered: said so, and none of its readings passes for an unelevated one.
      expect(cell(texts.elevated, "| on |", column)).toBe("1 (fveapi on) [not unelevated]");
      expect(texts.elevated).toContain("- The administrator account's token: NOT filtered by UAC (elevation Full, integrity High, Administrators enabled), so its readings are not an unelevated administrator's");
      expect(texts.elevated).toContain("| C: | administrator account, unelevated (UAC-filtered logon) [not unelevated] | 2 |");
    },
    120_000,
  );

  it(
    "marks every 1 read beside an fveapi state that is not fully on as UNSAFE: in the VHDX table, the fixed drives' table, the state's log line and a line of each table's own (Add-Snapshot, Write-Report)",
    () => {
      // A reader that reads 1 while its own fveapi says encrypting: the reading the gate must never trust.
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$encrypting = [ordered]@{ flags = '0x00202121'; percent = 40; state = 'encrypting' }
function Read-Fve([string] $Letter) { $encrypting }
function Read-Drive([string] $Letter, [switch] $Full) { [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = 3 }; shellApp = [ordered]@{ how = 'This PC'; type = 'Int32'; value = 1 }; fve = $encrypting } }
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) {
  $value = 3
  if ($How -eq 'filtered') { $value = 1 }
  [ordered]@{ account = [ordered]@{ administrator = $false; integrity = 'Medium'; elevation = 'Limited' }; drives = [ordered]@{ Q = [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = $value }; fve = $encrypting } } }
}
$steps = New-Object System.Collections.ArrayList
Add-Snapshot $steps 'encrypting' 'Q' @()
$line = Get-Printed
Write-Report ([ordered]@{ vhd = [ordered]@{ letter = 'Q'; steps = $steps } })
$unsafe = Get-Printed
$steps[0].adminFiltered.drives.Q.shell.value = 3
$steps[0].admin.shellApp.value = 3
Write-Report ([ordered]@{ vhd = [ordered]@{ letter = 'Q'; steps = $steps } })
$safe = Get-Printed
# A fixed drive that is off, read as 1 by the standard user both ways.
$off = [ordered]@{ flags = '0x00000004'; percent = 0; state = 'off' }
function New-Drive($Value) { [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = $Value }; shellApp = [ordered]@{ how = 'This PC'; type = 'Int32'; value = $Value }; fve = $off } }
$fixed = [ordered]@{ admin = [ordered]@{ C = (New-Drive 2) }; adminProcess = [ordered]@{ drives = [ordered]@{ C = (New-Drive 2) } }; userLogon = [ordered]@{ drives = [ordered]@{ C = (New-Drive 1) } } }
Write-Report ([ordered]@{ fixed = $fixed })
$fixedUnsafe = Get-Printed
$fixed.userLogon.drives.C = New-Drive 2
Write-Report ([ordered]@{ fixed = $fixed })
ConvertTo-Json -Compress -InputObject ([ordered]@{ line = $line; unsafe = $unsafe; safe = $safe; fixedUnsafe = $fixedUnsafe; fixedSafe = (Get-Printed) })`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as { line: string; unsafe: string; safe: string; fixedUnsafe: string; fixedSafe: string };
      expect(answer.line).toContain("administrator account unelevated 1 (fveapi encrypting) UNSAFE");
      expect(answer.unsafe).toContain("| 1 (fveapi encrypting) UNSAFE |");
      expect(answer.unsafe).toContain("- UNSAFE, a 1 beside a state that is not fully on: encrypting (Shell.Application, administrator); encrypting (IShellItem2, administrator account, unelevated)");
      expect(answer.safe).not.toContain(") UNSAFE");
      expect(answer.safe).toContain("- UNSAFE, a 1 beside a state that is not fully on: none");
      expect(answer.fixedUnsafe).toContain("| C: | standard user, interactive logon | 1 UNSAFE | 1 UNSAFE | off (0x00000004, 0%) |");
      expect(answer.fixedUnsafe).toContain("- UNSAFE, a 1 beside a state that is not fully on: C: standard user, interactive logon, IShellItem2; C: standard user, interactive logon, Shell.Application");
      expect(answer.fixedSafe).not.toContain(" UNSAFE |");
      expect(answer.fixedSafe).toContain("- UNSAFE, a 1 beside a state that is not fully on: none");
    },
    120_000,
  );

  it(
    "reads each reader's token: its integrity level and Administrators group from whoami (Read-Groups), its elevation type from TokenElevationType (Get-Account)",
    () => {
      // whoami /groups /fo csv, as an administrator's filtered token, its elevated one and a standard user's show them.
      const head = '"Group Name","Type","SID","Attributes"';
      const users = '"BUILTIN\\Users","Alias","S-1-5-32-545","Mandatory group, Enabled by default, Enabled group"';
      const samples = {
        filtered: [head, '"BUILTIN\\Administrators","Alias","S-1-5-32-544","Group used for deny only"', users, '"Mandatory Label\\Medium Mandatory Level","Label","S-1-16-8192",""'],
        elevated: [head, '"BUILTIN\\Administrators","Alias","S-1-5-32-544","Mandatory group, Enabled by default, Enabled group, Group owner"', users, '"Mandatory Label\\High Mandatory Level","Label","S-1-16-12288",""'],
        standard: [head, users, '"Mandatory Label\\Medium Mandatory Level","Label","S-1-16-8192",""'],
      };
      const script = `${DEFINE}
$samples = $env:SAMPLES | ConvertFrom-Json
$out = [ordered]@{}
foreach ($case in @('filtered', 'elevated', 'standard')) { $out[$case] = Read-Groups @($samples.$case) }
ConvertTo-Json -Compress -InputObject $out`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), FUNCTIONS: "Read-Groups", SAMPLES: JSON.stringify(samples) });
      expect(run.status, run.output).toBe(0);
      expect(JSON.parse(run.stdout.split("\n").at(-1)!)).toEqual({
        filtered: { integrity: "Medium", administrators: "deny only" },
        elevated: { integrity: "High", administrators: "enabled" },
        standard: { integrity: "Medium", administrators: "absent" },
      });
      // The elevation type is the token's own (Windows only, so read here as text): TokenElevationType
      // (18), 1 Default, 2 Full, 3 Limited, read by every reader once the native code is loaded.
      const probe = text(join(here, "bitlocker-probe.ps1"));
      expect(probe).toContain("if (!NativeMethods.GetTokenInformation(token, 18, out type, 4, out length))");
      expect(probe).toContain('if (type == 1) return "Default";');
      expect(probe).toContain('if (type == 2) return "Full";');
      expect(probe).toContain('if (type == 3) return "Limited";');
      expect(probe).toContain("if ($script:Native) { $elevation = $(try { [BlProbe.Probe]::ElevationType() } catch { Fail $_ }) }");
      expect(probe).toMatch(/\$whoami = Read-Groups \$lines[\s\S]*integrity = \$whoami\.integrity\s+elevation = \$elevation\s+administrators = \$whoami\.administrators/);
    },
    120_000,
  );

  it(
    "reads the fixed drives as each reader, the administrator account's unelevated token among them, and prints each drive's line (Read-Fixed)",
    () => {
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$off = [ordered]@{ flags = '0x00000004'; percent = 0; state = 'off' }
function Read-Drive([string] $Letter, [switch] $Full) { [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = 2 }; fve = $off } }
$script:calls = @()
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) {
  $script:calls += ('{0} {1} {2}' -f $How, ($Letters -join ','), [bool]$Full)
  [ordered]@{ account = [ordered]@{ administrator = $false; integrity = 'Medium'; elevation = 'Limited' }; drives = [ordered]@{ C = [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 19; value = 2 }; fve = $off } } }
}
$r = Read-Fixed @('C')
ConvertTo-Json -Compress -InputObject ([ordered]@{ calls = $script:calls; keys = @($r.Keys); line = (Get-Printed) })`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as { calls: string[]; keys: string[]; line: string };
      expect(answer.calls).toEqual(["admin C False", "filtered C True", "logon C True", "task C True"]);
      expect(answer.keys).toEqual(["admin", "adminProcess", "adminFiltered", "userLogon", "userTask"]);
      expect(answer.line).toContain("administrator 2 (fveapi off), new process 2 (fveapi off), administrator account unelevated 2 (fveapi off), standard user (logon) 2 (fveapi off), (task) 2 (fveapi off)");
    },
    120_000,
  );

  it("reads each way as its own account: this account's new process, the administrator account (filtered by UAC), the standard user (Get-ReaderAccount)", () => {
    const script = `${DEFINE}
$script:User = @{ Name = 'blptest' }
$script:Admin = @{ Name = 'blatest' }
@('admin', 'filtered', 'logon', 'task') | ForEach-Object { $a = Get-ReaderAccount $_; if ($a) { $a.Name } else { '-' } }`;
    const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), FUNCTIONS: "Get-ReaderAccount" });
    expect(run.output.split(/\r?\n/)).toEqual(["-", "blatest", "blptest", "blptest"]);
  });

  it(
    "removes both accounts it made, the standard user and the administrator account, each with its profile (Remove-ProbeState)",
    () => {
      const script = `${DEFINE}
${PROBE_STATE}
$Work = Join-Path ([IO.Path]::GetTempPath()) ('blprobe-test-' + [guid]::NewGuid().ToString('N'))
$script:removed = @()
function Remove-LocalUser { [CmdletBinding()] param($Name) $script:removed += $Name }
function Get-CimInstance { [CmdletBinding()] param($ClassName) @([pscustomobject]@{ SID = 'S-1-5-21-1-2-3-1001' }, [pscustomobject]@{ SID = 'S-1-5-21-1-2-3-1002' }) }
function Remove-CimInstance { [CmdletBinding()] param([Parameter(ValueFromPipeline = $true)] $InputObject) process { $script:removed += ('profile ' + $InputObject.SID) } }
$script:User = @{ Name = 'blptest'; Sid = [pscustomobject]@{ Value = 'S-1-5-21-1-2-3-1001' } }
$script:Admin = @{ Name = 'blatest'; Sid = [pscustomobject]@{ Value = 'S-1-5-21-1-2-3-1002' } }
$r = Remove-ProbeState
ConvertTo-Json -Compress -InputObject ([ordered]@{ removed = @($script:removed); result = $r })`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), FUNCTIONS: "Remove-ProbeState,Remove-ProbeAccount,Hex,Fail" });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as { removed: string[]; result: Record<string, string> };
      expect(answer.removed).toEqual(["blptest", "profile S-1-5-21-1-2-3-1001", "blatest", "profile S-1-5-21-1-2-3-1002"]);
      expect(answer.result).toMatchObject({ user: "removed", profile: "removed", adminUser: "removed", adminProfile: "removed" });
    },
    120_000,
  );

  it(
    "reads fveapi's status flags in the BitLocker probe as windows_exporter does, a locked volume first",
    () => {
      const table: [number, string][] = [
        [0x00000004, "off"],
        [0x000401a1, "encryption paused"],
        [0x00042121, "encrypting"],
        [0x00041109, "on"],
        [0x00045309, "on"],
        [0x00040509, "suspended"],
        [0x00041909, "locked"],
        [0x00040191, "decryption paused"],
        [0x00042111, "decrypting"],
        [0x00040409, "clear key, no protector"],
        [0x00000000, "unknown"],
        [0x00000001, "unknown"],
      ];
      const script = `${DEFINE}
@($env:FLAGS.Split(',') | ForEach-Object { Get-FveState ([uint32] $_) }) -join '|'`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), FUNCTIONS: "Get-FveState", FLAGS: table.map(([flags]) => String(flags)).join(",") });
      expect(run.output.split("|")).toEqual(table.map(([, state]) => state));
    },
    120_000,
  );

  it(
    "takes the gate's class from each of Get-FveState's states, and reads gate_probe's last JSON line or says why there is none (Get-GateClass, Read-Gate)",
    () => {
      const states = ["on", "off", "locked", "encryption paused", "encrypting", "decryption paused", "decrypting", "suspended", "clear key, no protector", "unknown", "On", ""];
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$classes = @($env:STATES.Split('|') | ForEach-Object { Get-GateClass $_ })
$out = [ordered]@{ classes = $classes }
$out.notBuilt = (Read-Gate 'Q').error
$script:GateExe = 'gate_probe.exe'
$script:run = $null
function Start-GateProbe([string] $Letter) { $script:asked = $Letter; return $script:run }
$script:run = @{ Code = 0; Lines = @('a line that is not JSON', '{"drive":"Q","class":"suspended","note":null,"fve":{"check":"accepted","flags":"0x00040509","percent":100.0,"hr":"0x00000000","header":{"size":32,"version":1},"tail":true,"form":"letter"}}') }
$g = Read-Gate 'Q'
$out.asked = $script:asked
$out.read = [ordered]@{ class = $g.class; flags = $g.fve.flags; size = $g.fve.header.size }
$script:run = @{ Code = 2; Lines = @('gate_probe: give one drive letter for each argument, such as Q or Q:') }
$out.wrong = (Read-Gate 'Q').error
$script:run = @{ Code = 0; Lines = @() }
$out.silent = (Read-Gate 'Q').error
$script:run = @{ Error = 'no answer within 30 s' }
$out.hung = (Read-Gate 'Q').error
function Start-GateProbe([string] $Letter) { throw 'The system cannot find the file specified' }
$out.failed = [string](Read-Gate 'Q').error
ConvertTo-Json -Compress -Depth 4 -InputObject $out`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1"), STATES: states.join("|") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as Record<string, unknown>;
      expect(answer.classes).toEqual(["on", "off", "locked", "converting", "converting", "decrypting", "decrypting", "suspended", "clearKey", "unknown", "unknown", "unknown"]);
      expect(answer.notBuilt).toBe("not built");
      expect(answer.asked).toBe("Q");
      expect(answer.read).toEqual({ class: "suspended", flags: "0x00040509", size: 32 });
      expect(answer.wrong).toBe("exit 0x00000002 gate_probe: give one drive letter for each argument, such as Q or Q:");
      expect(answer.silent).toBe("exit 0x00000000");
      expect(answer.hung).toBe("no answer within 30 s");
      expect(answer.failed).toMatch(/^RuntimeException 0x[0-9A-F]{8}: The system cannot find the file specified$/);
    },
    120_000,
  );

  it(
    "runs gate_probe as each reader: copies it into the work folder, names the copy to each reader's process, and runs without it when it was not built (Copy-GateProbe, Invoke-Reader)",
    () => {
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$Work = Join-Path ([IO.Path]::GetTempPath()) ('blprobe-test-' + [guid]::NewGuid().ToString('N'))
$built = Join-Path ([IO.Path]::GetTempPath()) ('blprobe-build-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Work, $built -Force | Out-Null
try {
  Set-Content -LiteralPath (Join-Path $built 'gate_probe.exe') -Value 'a stand-in' -Encoding ASCII
  function Get-SecondsLeft { 1000 }
  $script:argvs = @()
  function Start-ReaderProcess([string] $How, [string[]] $Argv) {
    $script:argvs += ,@($Argv)
    $p = New-Object psobject -Property @{ ExitCode = 0 }
    $p | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($ms) return $true }
    return $p
  }
  $out = [ordered]@{}
  $GateProbe = Join-Path $built 'gate_probe.exe'
  $out.copied = Copy-GateProbe
  $out.exe = $script:GateExe -eq (Join-Path $Work 'gate_probe.exe')
  $out.copy = [IO.File]::ReadAllText((Join-Path $Work 'gate_probe.exe')).Trim()
  $null = Invoke-Reader 'admin' @('Q')
  $GateProbe = Join-Path $built 'missing.exe'
  $out.missing = Copy-GateProbe
  $out.missingExe = $null -eq $script:GateExe
  $null = Invoke-Reader 'admin' @('Q')
  $out.with = @($script:argvs[0] | Select-Object -Last 2 | ForEach-Object { $_.Replace($Work, '<work>') })
  $out.without = @($script:argvs[1] | Where-Object { $_ -eq '-GateProbe' }).Count
  $out.drive = @((Read-Drive 'Q').Keys)
  ConvertTo-Json -Compress -Depth 4 -InputObject $out
} finally {
  Remove-Item -LiteralPath $Work, $built -Recurse -Force -ErrorAction SilentlyContinue
}`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as Record<string, unknown>;
      expect(answer.copied).toEqual({ copied: true });
      expect(answer.exe).toBe(true);
      expect(answer.copy).toBe("a stand-in");
      expect(answer.with).toEqual(["-GateProbe", `<work>${windows ? "\\" : "/"}gate_probe.exe`]);
      expect(answer.missing).toEqual({ copied: false, error: "not built" });
      expect(answer.missingExe).toBe(true);
      expect(answer.without).toBe(0);
      // The shipping reader runs just after the reader's own fveapi reading, which its verdict is held to.
      expect(answer.drive).toEqual(["shell", "requiresAdmin", "shellApp", "fve", "gate"]);
      // By default the shell's debug build beside the script, which the Windows job's cargo test makes.
      const probe = text(join(here, "bitlocker-probe.ps1"));
      expect(probe).toContain("if (-not $source) { $source = Join-Path $PSScriptRoot '..\\src-tauri\\target\\debug\\examples\\gate_probe.exe' }");
      expect(probe).toContain("$report.gateProbe = Copy-GateProbe");
    },
    120_000,
  );

  it(
    "holds the shipping reader's verdict to each reader's own fveapi state: the gate's table, MISMATCH, the 13 states' pass, and what the structure checks wait on (Write-Report)",
    () => {
      // The 13 states of the VHDX: name, Get-FveState's state, flags, converted percentage, the gate's
      // class, and the elevated shell's value (the unelevated readers' is VT_EMPTY).
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$filtered = [ordered]@{ administrator = $false; integrity = 'Medium'; elevation = 'Limited'; administrators = 'deny only' }
$elevated = [ordered]@{ administrator = $true; integrity = 'High'; elevation = 'Full'; administrators = 'enabled' }
$standard = [ordered]@{ administrator = $false; integrity = 'Medium'; elevation = 'Default'; administrators = 'absent' }
$states = @(
  @('off (a new NTFS volume)', 'off', '0x00000004', 0, 'off', 2),
  @('encryption paused', 'encryption paused', '0x000401A1', 1.6, 'converting', 3),
  @('encrypting', 'encrypting', '0x00042121', 40.5, 'converting', 3),
  @('on', 'on', '0x00041109', 100, 'on', 1),
  @('locked', 'locked', '0x00041909', 100, 'locked', 6),
  @('on (unlocked)', 'on', '0x00041109', 100, 'on', 1),
  @('decryption paused', 'decryption paused', '0x00040191', 90.2, 'decrypting', 4),
  @('decrypting', 'decrypting', '0x00042111', 50, 'decrypting', 4),
  @('off (decrypted)', 'off', '0x00000004', 0, 'off', 2),
  @('on (used space only)', 'on', '0x00041109', 100, 'on', 1),
  @('suspended', 'suspended', '0x00040509', 100, 'suspended', 5),
  @('clear key, no key protector', 'clear key, no protector', '0x00040409', 100, 'clearKey', 5),
  @('on (password protector added, resumed)', 'on', '0x00041109', 100, 'on', 1)
)
function New-Gate($Flags, $Percent, $Class, $Value) {
  $shell = [ordered]@{ state = 'value'; vt = 3; value = $Value; hr = '0x00000000' }
  if ($null -eq $Value) { $shell = [ordered]@{ state = 'value'; vt = 0; value = $null; hr = '0x000401A0' } }
  $fve = [ordered]@{ check = 'accepted'; flags = $Flags; percent = $Percent; hr = '0x00000000'; header = [ordered]@{ size = 32; version = 1 }; tail = $true; form = 'letter' }
  [ordered]@{ drive = 'Q'; class = $Class; note = $null; fve = $fve; shell = $shell; forms = [ordered]@{ letter = $fve; guid = $fve; equal = $true }; modulePath = $true; dllSearchHardened = $true; full = $true }
}
function New-Drive($State, $Flags, $Percent, $Class, $Value, $Own) {
  [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 3; value = $Own }; fve = [ordered]@{ flags = $Flags; percent = $Percent; state = $State }; gate = (New-Gate $Flags $Percent $Class $Value) }
}
function New-Reader([string] $Letter, $Drive, $Account) { [ordered]@{ account = $Account; drives = [ordered]@{ $Letter = $Drive } } }
$task = [ordered]@{ error = 'no answer within 120 s: the task had not started (0x00041303)' }
$steps = New-Object System.Collections.ArrayList
foreach ($s in $states) {
  [void]$steps.Add([ordered]@{
      step = $s[0]; actions = ''; fveBefore = [ordered]@{ flags = $s[2]; percent = $s[3]; state = $s[1] }
      admin = (New-Drive $s[1] $s[2] $s[3] $s[4] $s[5] $s[5])
      adminProcess = (New-Reader 'Q' (New-Drive $s[1] $s[2] $s[3] $s[4] $s[5] $s[5]) $elevated)
      adminFiltered = (New-Reader 'Q' (New-Drive $s[1] $s[2] $s[3] $s[4] $null $null) $filtered)
      userLogon = (New-Reader 'Q' (New-Drive $s[1] $s[2] $s[3] $s[4] $null $null) $standard)
      userTask = $task
      fveAfter = [ordered]@{ flags = $s[2]; percent = $s[3]; state = $s[1] }
    })
}
$report = [ordered]@{ gateProbe = [ordered]@{ copied = $true }; vhd = [ordered]@{ letter = 'Q'; freeGb = 74; sizeMb = 16384; steps = $steps } }
$out = [ordered]@{}
Write-Report $report
$out.passed = Get-Printed
# Run 48912658378 (RV-G1-1): the VHDX finished encrypting, and decrypting, within those rows. The
# administrator in a new process read encrypting just before gate_probe read on; the administrator
# account unelevated and the standard user's logon read on in "encrypting" and off in "decrypting",
# their own fveapi states and the gate alike. Each verdict equals its reader's own state, but those
# readers never met the row's state: the two rows were reached as the administrator alone.
$kept = @{}
foreach ($at in @(2, 7)) { foreach ($who in @('adminProcess', 'adminFiltered', 'userLogon')) { $kept['{0} {1}' -f $at, $who] = $steps[$at].$who.drives.Q } }
$finished = New-Drive 'encrypting' '0x00202121' 3.5 'converting' 3 3
$finished.gate = New-Gate '0x00201109' 100 'on' 1
$steps[2].adminProcess.drives.Q = $finished
$steps[2].adminFiltered.drives.Q = New-Drive 'on' '0x00201109' 100 'on' $null $null
$steps[2].userLogon.drives.Q = New-Drive 'on' '0x00201109' 100 'on' $null $null
$steps[7].adminProcess.drives.Q = New-Drive 'off' '0x00000004' 0 'off' 2 2
$steps[7].adminFiltered.drives.Q = New-Drive 'off' '0x00000004' 0 'off' $null $null
$steps[7].userLogon.drives.Q = New-Drive 'off' '0x00000004' 0 'off' $null $null
Write-Report $report
$out.run48912658378 = Get-Printed
foreach ($key in @($kept.Keys)) { $at, $who = $key.Split(' '); $steps[[int]$at].$who.drives.Q = $kept[$key] }
# Lock-BitLocker failed (RV-G1-1): every reader read on in the "locked" row, and the gate said on.
$kept = @{ admin = $steps[4].admin; adminProcess = $steps[4].adminProcess.drives.Q; adminFiltered = $steps[4].adminFiltered.drives.Q; userLogon = $steps[4].userLogon.drives.Q }
$steps[4].admin = New-Drive 'on' '0x00201109' 100 'on' 1 1
$steps[4].adminProcess.drives.Q = New-Drive 'on' '0x00201109' 100 'on' 1 1
$steps[4].adminFiltered.drives.Q = New-Drive 'on' '0x00201109' 100 'on' $null $null
$steps[4].userLogon.drives.Q = New-Drive 'on' '0x00201109' 100 'on' $null $null
Write-Report $report
$out.lockFailed = Get-Printed
$steps[4].admin = $kept.admin
foreach ($who in @('adminProcess', 'adminFiltered', 'userLogon')) { $steps[4].$who.drives.Q = $kept[$who] }
# A failed resume (RV-G1-R1): every reader in the "encrypting" row read the paused pattern, which is
# in the same class (converting), and so did gate_probe. No reader read the active conversion.
function Set-Row([int] $At, $State, $Flags, $Percent, $Class) {
  $was = @{ admin = $steps[$At].admin; adminProcess = $steps[$At].adminProcess.drives.Q; adminFiltered = $steps[$At].adminFiltered.drives.Q; userLogon = $steps[$At].userLogon.drives.Q }
  $steps[$At].admin = New-Drive $State $Flags $Percent $Class 3 3
  $steps[$At].adminProcess.drives.Q = New-Drive $State $Flags $Percent $Class 3 3
  $steps[$At].adminFiltered.drives.Q = New-Drive $State $Flags $Percent $Class $null $null
  $steps[$At].userLogon.drives.Q = New-Drive $State $Flags $Percent $Class $null $null
  return $was
}
function Reset-Row([int] $At, $Was) {
  $steps[$At].admin = $Was.admin
  foreach ($who in @('adminProcess', 'adminFiltered', 'userLogon')) { $steps[$At].$who.drives.Q = $Was[$who] }
}
$was = Set-Row 2 'encryption paused' '0x002001A1' 0.4 'converting'
Write-Report $report
$out.resumeFailed = Get-Printed
Reset-Row 2 $was
# A failed pause: the "encryption paused" row read as the active conversion, by every reader.
$was = Set-Row 1 'encrypting' '0x00202121' 0.4 'converting'
Write-Report $report
$out.pauseFailed = Get-Printed
Reset-Row 1 $was
# The decryption pair: a failed resume leaves "decrypting" read as "decryption paused".
$was = Set-Row 7 'decryption paused' '0x00200191' 99.5 'decrypting'
Write-Report $report
$out.decryptionResumeFailed = Get-Printed
Reset-Row 7 $was
# Each reader's own fveapi read the active conversion, but gate_probe, just after it, read the paused
# pattern (the same class): the shipping reader itself never read the row's state.
$gateFve = @($steps[2].admin.gate.fve, $steps[2].adminFiltered.drives.Q.gate.fve, $steps[2].userLogon.drives.Q.gate.fve)
foreach ($f in $gateFve) { $f.flags = '0x002001A1' }
Write-Report $report
$out.gatePaused = Get-Printed
foreach ($f in $gateFve) { $f.flags = '0x00042121' }
# The elevated shell still reads 6 (locked) once the volume is unlocked: a veto, the gate refuses.
$gate = $steps[5].admin.gate
$gate.class = 'unknown'; $gate.note = 'shellVeto'; $gate.shell.value = 6
Write-Report $report
$out.mismatch = Get-Printed
$gate.class = 'on'; $gate.note = $null; $gate.shell.value = 1
# The administrator account's token was not the filtered one: none of its readings is an unelevated administrator's.
foreach ($s in $steps) { $s.adminFiltered.account = $elevated }
Write-Report $report
$out.notFiltered = Get-Printed
foreach ($s in $steps) { $s.adminFiltered.account = $filtered }
# A state the budget never reached: not passed.
$steps.RemoveAt(12)
Write-Report $report
$out.short = Get-Printed
# fveapi's header rewritten by the call (check 2 refuses) and an on state below 100% (check 6).
$steps[3].userLogon.drives.Q.gate.fve.header.size = 40
$steps[3].userLogon.drives.Q.gate.fve.check = 'header'
$steps[3].userLogon.drives.Q.gate.class = 'unknown'
$steps[9].adminFiltered.drives.Q.gate.fve.percent = 99.2
Write-Report $report
$out.checks = Get-Printed
# The fixed drives' table: a column of its own.
$off = @('off', '0x00004004', 0, 'off')
$fixed = [ordered]@{ admin = [ordered]@{ C = (New-Drive $off[0] $off[1] $off[2] $off[3] 2 2) }; adminProcess = (New-Reader 'C' (New-Drive $off[0] $off[1] $off[2] $off[3] 2 2) $elevated); adminFiltered = (New-Reader 'C' (New-Drive $off[0] $off[1] $off[2] $off[3] $null $null) $filtered); userLogon = [ordered]@{ error = 'no output; exit or task result 0x00000001' }; userTask = $task }
Write-Report ([ordered]@{ gateProbe = [ordered]@{ copied = $true }; fixed = $fixed })
$out.fixed = Get-Printed
Write-Report ([ordered]@{ gateProbe = [ordered]@{ copied = $false; error = 'not built' }; fixed = $fixed })
$out.notBuilt = Get-Printed
ConvertTo-Json -Compress -InputObject $out`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as Record<string, string>;
      const task = "error: no answer within 120 s: the task had not started (0x00041303)";
      const pass =
        "- The VHDX's states as the three readers (the administrator, the administrator account unelevated, the standard user's logon), each reader's own fveapi and its gate_probe in the state itself and its verdict against its own fveapi state: ";
      // The VHDX's size, as Get-VhdSize chose it from the work folder's drive's free space.
      const lines = answer.passed!.split("\n");
      expect(lines).toContain("#### A 16 GB VHDX (Q:), NTFS, password protector, through BitLocker's states");
      expect(lines).toContain("- Its size (Get-VhdSize): 16384 MB, with 74 GB free on the work folder's drive");
      // The gate's table: one row for each state, one column for each reader.
      expect(lines).toContain("| State | administrator | administrator, new process | administrator account, unelevated | standard user, logon | standard user, task |");
      expect(lines).toContain(`| on | on, 0x00041109, shell 1 | on, 0x00041109, shell 1 | on, 0x00041109, shell empty | on, 0x00041109, shell empty | ${task} |`);
      expect(lines).toContain(`| locked | locked, 0x00041909, shell 6 | locked, 0x00041909, shell 6 | locked, 0x00041909, shell empty | locked, 0x00041909, shell empty | ${task} |`);
      expect(lines).toContain(`| clear key, no key protector | clearKey, 0x00040409, shell 5 | clearKey, 0x00040409, shell 5 | clearKey, 0x00040409, shell empty | clearKey, 0x00040409, shell empty | ${task} |`);
      expect(lines.filter((line) => /^\| [a-z].* \| .*, 0x[0-9A-F]{8}, shell /.test(line)).length).toBe(13);
      expect(answer.passed).toContain(`${pass}passed, 13 of the 13 states reached as all three readers, 39 of 39 equal\n`);
      expect(answer.passed).toContain("- Every reading with a verdict, the fixed drives and the other readers included: 52 of 52 equal; MISMATCH: none");
      expect(answer.passed).toContain("- Header after the call (check 2), over 52 runs: size 32, version 1: 52");
      expect(answer.passed).toContain("- Converted percentage beside 0x8 (check 6): 100: 28; of those, the on states: 100: 16");
      expect(answer.passed).toContain("- The volume GUID form read as the letter form (fve_guid_path): True: 52; the GUID form's check: accepted: 52");
      expect(answer.passed).toContain("- SetDefaultDllDirectories in place in 52 of 52 runs; fveapi.dll's path checked in 52 of 52");
      expect(answer.passed).not.toContain("MISMATCH (");
      // The pass line alone: the verdict, the states reached as all three readers, and the lists.
      const passLine = (text: string | undefined) => (text ?? "").split("\n").find((line) => line.startsWith("- The VHDX's states as the three readers")) ?? "";
      // Run 48912658378's readings (RV-G1-1): every verdict equals its reader's own fveapi state, but
      // the "encrypting" and "decrypting" rows were reached as the administrator alone: not passed.
      expect(passLine(answer.run48912658378)).toMatch(/: NOT passed, 11 of the 13 states reached as all three readers, 35 of 39 equal; /);
      expect(passLine(answer.run48912658378)).toContain(
        "; state not reached: encrypting, administrator account, unelevated: its fveapi on for encrypting; encrypting, standard user, logon: its fveapi on for encrypting; decrypting, administrator account, unelevated: its fveapi off for decrypting; decrypting, standard user, logon: its fveapi off for decrypting",
      );
      // The run's one MISMATCH, the administrator in a new process, as the run printed it.
      expect(answer.run48912658378).toContain("| encrypting | converting, 0x00042121, shell 3 | on, 0x00201109, shell 1 MISMATCH (its fveapi: converting) | on, 0x00201109, shell empty | on, 0x00201109, shell empty |");
      expect(answer.run48912658378).toContain("included: 51 of 52 equal; MISMATCH: encrypting, administrator, new process: on for converting");
      // A step whose action failed (RV-G1-1): Lock-BitLocker did nothing, every reader read on in the
      // "locked" row and the gate said on. Equal to each reader's own state, and not the row's: not passed.
      expect(passLine(answer.lockFailed)).toMatch(/: NOT passed, 12 of the 13 states reached as all three readers, 36 of 39 equal; /);
      expect(passLine(answer.lockFailed)).toContain(
        "; state not reached: locked, administrator: its fveapi on for locked; locked, administrator account, unelevated: its fveapi on for locked; locked, standard user, logon: its fveapi on for locked",
      );
      // A failed resume or pause (RV-G1-R1): each reading's verdict equals its reader's own state, and
      // the paused and the active conversion are in the same class, but no reader read the row's own
      // state, so the row is not reached: not passed.
      expect(passLine(answer.resumeFailed)).toMatch(/: NOT passed, 12 of the 13 states reached as all three readers, 36 of 39 equal; /);
      expect(passLine(answer.resumeFailed)).toContain(
        "; state not reached: encrypting, administrator: its fveapi encryption paused for encrypting; encrypting, administrator account, unelevated: its fveapi encryption paused for encrypting; encrypting, standard user, logon: its fveapi encryption paused for encrypting",
      );
      expect(passLine(answer.pauseFailed)).toMatch(/: NOT passed, 12 of the 13 states reached as all three readers, 36 of 39 equal; /);
      expect(passLine(answer.pauseFailed)).toContain(
        "; state not reached: encryption paused, administrator: its fveapi encrypting for encryption paused; encryption paused, administrator account, unelevated: its fveapi encrypting for encryption paused; encryption paused, standard user, logon: its fveapi encrypting for encryption paused",
      );
      expect(passLine(answer.decryptionResumeFailed)).toMatch(/: NOT passed, 12 of the 13 states reached as all three readers, 36 of 39 equal; /);
      expect(passLine(answer.decryptionResumeFailed)).toContain(
        "; state not reached: decrypting, administrator: its fveapi decryption paused for decrypting; decrypting, administrator account, unelevated: its fveapi decryption paused for decrypting; decrypting, standard user, logon: its fveapi decryption paused for decrypting",
      );
      // gate_probe read the paused pattern though its reader's own fveapi read the active one.
      expect(passLine(answer.gatePaused)).toMatch(/: NOT passed, 12 of the 13 states reached as all three readers, 36 of 39 equal; /);
      expect(passLine(answer.gatePaused)).toContain(
        "; state not reached: encrypting, administrator: its gate_probe read encryption paused for encrypting; encrypting, administrator account, unelevated: its gate_probe read encryption paused for encrypting; encrypting, standard user, logon: its gate_probe read encryption paused for encrypting",
      );
      // A verdict that differs from its reader's own fveapi state: marked, and the pass fails.
      expect(answer.mismatch).toContain("| on (unlocked) | unknown (shellVeto), 0x00041109, shell 6 MISMATCH (its fveapi: on) | on, 0x00041109, shell 1 |");
      expect(answer.mismatch).toContain(`${pass}NOT passed, 13 of the 13 states reached as all three readers, 38 of 39 equal; MISMATCH: on (unlocked), administrator: unknown for on\n`);
      expect(answer.mismatch).toContain("included: 51 of 52 equal; MISMATCH: on (unlocked), administrator: unknown for on");
      // A token that was not the filtered one gives no unelevated verdict.
      expect(answer.notFiltered).toContain("| on | on, 0x00041109, shell 1 | on, 0x00041109, shell 1 | on, 0x00041109, shell empty [not unelevated] |");
      expect(answer.notFiltered).toContain(`${pass}NOT passed, 0 of the 13 states reached as all three readers, 26 of 39 equal; no verdict: off (a new NTFS volume), administrator account, unelevated [not unelevated];`);
      // Twelve states: not passed, though each one read is equal.
      expect(answer.short).toContain(`${pass}NOT passed, 12 of the 13 states reached as all three readers, 36 of 36 equal\n`);
      // What the checks wait on, shown as read: a header the call rewrote, an on state below 100%.
      expect(answer.checks).toContain("| on | on, 0x00041109, shell 1 | on, 0x00041109, shell 1 | on, 0x00041109, shell empty | unknown, fveapi header, 0x00041109, shell empty MISMATCH (its fveapi: on) |");
      expect(answer.checks).toContain("- Header after the call (check 2), over 48 runs: size 32, version 1: 47; size 40, version 1: 1");
      expect(answer.checks).toContain("- Converted percentage beside 0x8 (check 6): 100: 23; 99.2: 1; of those, the on states: 100: 11; 99.2: 1");
      // The fixed drives' table: the shipping reader's column last.
      expect(answer.fixed).toContain("| Drive | Reader | BitLockerProtection (IShellItem2) | Shell.Application | fveapi | manage-bde (conversion; protection; lock; protectors) | WMI P/C/L | Get-BitLockerVolume | gate_probe |");
      expect(answer.fixed).toContain("| C: | administrator, this process | 2 | - | off (0x00004004, 0%) | - | - | - | off, 0x00004004, shell 2 |");
      expect(answer.fixed).toContain("| C: | standard user, interactive logon | error: no output; exit or task result 0x00000001 | | | | | | |");
      expect(answer.fixed).toContain(`${pass}NOT passed, 0 of the 13 states reached as all three readers, 0 of 0 equal\n`);
      expect(answer.fixed).toContain("included: 3 of 3 equal; MISMATCH: none");
      expect(answer.notBuilt).toContain("- gate_probe: not run: not built");
      expect(answer.notBuilt).not.toContain("- The VHDX's states as the three readers");
    },
    120_000,
  );

  it(
    "prints the shipping reader's verdicts in each state's log line, marking one that differs from its reader's own fveapi state (Add-Snapshot)",
    () => {
      const script = `${DEFINE_ALL}
${PROBE_STATE}
$on = [ordered]@{ flags = '0x00041109'; percent = 100; state = 'on' }
function New-Gate($Class, $Check, $Value) {
  $shell = [ordered]@{ state = 'value'; vt = 3; value = $Value; hr = '0x00000000' }
  if ($null -eq $Value) { $shell = [ordered]@{ state = 'value'; vt = 0; value = $null; hr = '0x000401A0' } }
  [ordered]@{ class = $Class; note = $null; fve = [ordered]@{ check = $Check; flags = '0x00041109'; percent = 100; header = [ordered]@{ size = 32; version = 1 } }; shell = $shell }
}
function Read-Fve([string] $Letter) { $on }
function Read-Drive([string] $Letter, [switch] $Full) { [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x00000000'; vt = 3; value = 1 }; fve = $on; gate = (New-Gate 'on' 'accepted' 1) } }
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) {
  if ($How -eq 'task') { return [ordered]@{ error = 'not read: an earlier reading this way got no answer in time' } }
  $gate = New-Gate 'on' 'accepted' $null
  if ($How -eq 'admin') { $gate = New-Gate 'on' 'accepted' 1 }
  if ($How -eq 'logon') { $gate = New-Gate 'unknown' 'notFull' $null }
  [ordered]@{ account = [ordered]@{ administrator = $false; integrity = 'Medium'; elevation = 'Limited' }; drives = [ordered]@{ Q = [ordered]@{ shell = [ordered]@{ step = 'done'; hr = '0x000401A0'; vt = 0; value = $null }; fve = $on; gate = $gate } } }
}
$steps = New-Object System.Collections.ArrayList
Add-Snapshot $steps 'on' 'Q' @()
Get-Printed`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      expect(run.stdout).toContain(
        "gate_probe: administrator on, 0x00041109, shell 1, new process on, 0x00041109, shell 1, administrator account unelevated on, 0x00041109, shell empty, standard user (logon) unknown, fveapi notFull, 0x00041109, shell empty MISMATCH (its fveapi: on), (task) error: not read: an earlier reading this way got no answer in time",
      );
    },
    120_000,
  );
});
