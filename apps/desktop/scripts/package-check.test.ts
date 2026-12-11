import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CheckResult, EXIT, anonymize, commandMessage, summaryCell, verdict } from "./package-check-verdict.mjs";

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
*/

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, "..");
const text = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const SCRIPTS = ["package-check.ps1", "standard-user-check.ps1", "standard-user-session.ps1"].map((name) => join(here, name));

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
    // windows-native-keyring-store names a credential <user>.<service>.
    expect(rust("secure.rs")).toContain('const SERVICE: &str = "UNIIVERSE";');
    expect(rust("secure.rs")).toContain('format!("desktop-session@{host}")');
    expect(mjs).toContain('const SESSION_TARGET = "desktop-session@127.0.0.1.UNIIVERSE";');
    expect(ps1).toContain("[string] $Target = 'desktop-session@127.0.0.1.UNIIVERSE'");
    expect(rust("updates.rs")).toContain("this build has no safe update configuration");
    expect(mjs).toContain("/no safe update configuration/");
    const pool = Number(text(join(desktop, "src", "platform", "db-worker-body.ts")).match(/initialPoolSize: (\d+)/)?.[1]);
    expect(pool).toBeGreaterThan(0);
    expect(mjs).toContain(`const POOL = ${pool}; // src/platform/db-worker-body.ts: AHP_POOL.initialPoolSize`);
    expect(session).toContain(`if ($files -ge ${pool})`);
    // The release start's outcome and the test flavor's hooks, as the native check reads them.
    const native = text(join(here, "native-check.mjs"));
    for (const name of ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"]) expect(native).toContain(`"${name}"`);
    expect(mjs).toContain('const HOOK_NAMES = ["__desktopDb", "__desktopRouter", "__desktopNavTimings", "__desktopBoot"];');
    expect(native).toContain('outcome.alert === "Something went wrong while opening this page."');
    expect(mjs).toContain('const RELEASE_ALERT = "Something went wrong while opening this page.";');
    expect(native).toContain('text.startsWith("UNIIVERSE could not start")');
    expect(mjs).toContain('text.startsWith("UNIIVERSE could not start")');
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
});

// Windows PowerShell itself on Windows (the scripts' target); pwsh elsewhere, where it is installed.
// PSModulePath is left out: one inherited from pwsh keeps Windows PowerShell from loading its own modules.
const windows = process.platform === "win32";
const shell = windows ? "powershell.exe" : "pwsh";
const shellEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PSMODULEPATH"));
const powershell = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8", env: shellEnv }).status === 0;
function runPowerShell(script: string, env: Record<string, string>) {
  const result = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...shellEnv, ...env }, timeout: 110_000 });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(), stdout: (result.stdout ?? "").trim() };
}
/** Defines the named top-level functions of a script, read through PowerShell's own parser. */
const DEFINE = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
foreach ($name in $env:FUNCTIONS.Split(',')) {
  $definition = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $false)
  if (-not $definition) { throw "no function $name" }
  . ([ScriptBlock]::Create($definition.Extent.Text))
}`;

describe.skipIf(!powershell)(`the package checks' PowerShell (${windows ? "Windows PowerShell" : "pwsh"})`, () => {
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

  it.each(["package-check.ps1", "standard-user-check.ps1"])(
    "compiles %s's C# as C# 5, the language of the .NET Framework's compiler",
    (name) => {
      const options = windows ? "" : " -CompilerOptions '-langversion:5'";
      const script = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
$sources = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type' }, $true) | ForEach-Object {
  $elements = $_.CommandElements
  for ($i = 0; $i -lt $elements.Count - 1; $i++) {
    if ($elements[$i] -is [System.Management.Automation.Language.CommandParameterAst] -and $elements[$i].ParameterName -eq 'TypeDefinition') { $elements[$i + 1].Value }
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
});
