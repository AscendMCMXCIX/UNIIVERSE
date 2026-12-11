import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CheckResult, EXIT, actionAnswer, anonymize, commandMessage, summaryCell, verdict } from "./package-check-verdict.mjs";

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
    // The user's name: hidden and masked before the account is made.
    const name = at("$name = 'blp' + [guid]::NewGuid().ToString('N').Substring(0, 12)");
    expect(lines.slice(name + 1, name + 3)).toEqual(["$script:Secrets.Add($name)", 'Write-Host "::add-mask::$name"']);
    expect(lines.findIndex((line) => line.startsWith("New-LocalUser "))).toBeGreaterThan(name + 2);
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

/** Defines every top-level function of a script, its main code left unrun. */
const DEFINE_ALL = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
foreach ($statement in $ast.EndBlock.Statements) {
  if ($statement -is [System.Management.Automation.Language.FunctionDefinitionAst]) { . ([ScriptBlock]::Create($statement.Extent.Text)) }
}`;
/** The BitLocker probe's script-wide values, as its first lines set them, for a run of its functions. */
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
$script:Hung = @()`;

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
Invoke-FeatureAndVhd $report 6>$null
$text = (Write-Report $report 6>&1 | Out-String)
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
$line = (Add-Snapshot $steps 'encrypting' 'Q' @('Enable-BitLocker') 6>&1 | Out-String)
$text = (Write-Report ([ordered]@{ vhd = [ordered]@{ letter = 'Q'; steps = $steps } }) 6>&1 | Out-String)
ConvertTo-Json -Compress -InputObject ([ordered]@{ line = $line.Trim(); text = $text })`;
      const run = runPowerShell(script, { SCRIPT_FILE: join(here, "bitlocker-probe.ps1") });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as { line: string; text: string };
      const lines = answer.text.split("\n");
      const cells = (line: string | undefined) => (line ?? "").split(" | ").map((cell) => cell.replace(/^\| /, "").replace(/ \|$/, ""));
      const header = cells(lines.find((line) => line.startsWith("| Step |")));
      const row = cells(lines.find((line) => line.startsWith("| encrypting")));
      const column = (name: string) => header.findIndex((cell) => cell.includes(name));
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
$script:launches = @(); $script:waits = @(); $script:exits = $true; $script:taskResult = 0
function Start-ReaderProcess([string] $How, [string[]] $Argv) {
  $script:launches += $How
  $p = New-Object psobject -Property @{ ExitCode = 0; Exits = $script:exits }
  $p | Add-Member -MemberType ScriptMethod -Name WaitForExit -Value { param($ms) $script:waits += @($ms / 1000); return $this.Exits }
  $p | Add-Member -MemberType ScriptMethod -Name Kill -Value { }
  return $p
}
function Invoke-TaskReader([string[]] $Argv, [string] $OutFile, [int] $Seconds) { $script:launches += 'task'; $script:waits += @($Seconds); return $script:taskResult }
$ways = @('admin', 'logon', 'task')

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
$script:exits = $true
$tries.logonAgain = [string](Invoke-Reader 'logon' @('Q')).error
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
function Set-Content { [CmdletBinding()] param($LiteralPath, $Encoding, $Value) }
function Invoke-Native([string] $File, [string[]] $Arguments) { [pscustomobject]@{ Code = 0; Lines = @() } }
function Test-Path { [CmdletBinding()] param($LiteralPath) $true }
function New-Password { 'x' }
function ConvertTo-SecureString { [CmdletBinding()] param($String, [switch] $AsPlainText, [switch] $Force) New-Object System.Security.SecureString }
function Act([scriptblock] $Block) { $null }
function Invoke-Bde([string[]] $Arguments) { $null }
function Wait-Conversion([string] $Letter, [string] $Until, [int] $Seconds) { 'waited' }
function Add-Snapshot($Steps, [string] $Name, [string] $Letter, [object[]] $Actions) {
  [void]$Steps.Add([ordered]@{ step = $Name })
  $script:left = 1000
  if ($Steps.Count -ge $script:stopAfter) { $script:left = 89 }
}
$result.vhd = @(1..13 | ForEach-Object {
  $script:stopAfter = $_
  $v = Invoke-Vhd 6>$null
  [ordered]@{ steps = @($v.steps | ForEach-Object { $_.step }); error = [string]$v.error }
})
ConvertTo-Json -Compress -Depth 5 -InputObject $result`;
      const run = runPowerShell(script, {
        SCRIPT_FILE: join(here, "bitlocker-probe.ps1"),
        FUNCTIONS: "Get-SecondsLeft,Invoke-Reader,Wait-Conversion,Install-BitLockerFeature,Test-Budget,Invoke-Vhd,Hex,Fail",
      });
      expect(run.status, run.output).toBe(0);
      const answer = JSON.parse(run.stdout.split("\n").at(-1)!) as {
        left: number;
        at19: { errors: string[]; launches: string[] };
        started: { launches: string[]; waits: number[] };
        hung: { logon: string; logonAgain: string; task: string; taskAgain: string; launches: string[]; hung: string[] };
        conversion: { at60: string; polls60: number; at62: string };
        installTimeouts: number[];
        vhd: { steps: string[]; error: string }[];
      };
      // The budget: two minutes, just started.
      expect(answer.left).toBeGreaterThan(100);
      expect(answer.left).toBeLessThanOrEqual(120);
      const spent = "not read: the probe's time budget is spent";
      expect(answer.at19).toEqual({ errors: [spent, spent, spent], launches: [] });
      expect(answer.started).toEqual({ launches: ["admin", "logon", "task", "admin", "logon", "task"], waits: [20, 20, 20, 120, 120, 120] });
      const again = "not read: an earlier reading this way got no answer in time";
      expect(answer.hung).toEqual({
        logon: "no answer within 120 s",
        logonAgain: again,
        task: "no answer within 120 s",
        taskAgain: again,
        launches: ["logon", "task", "admin"],
        hung: ["logon", "task"],
      });
      expect(answer.conversion.at60).toBe("not waited for FullyEncrypted: the probe's time budget is spent");
      expect(answer.conversion.polls60).toBe(0);
      expect(answer.conversion.at62).toBe("not FullyEncrypted within 2 s");
      expect(answer.installTimeouts).toEqual([480, 160, 30]);
      const states = [
        "off (a new NTFS volume)",
        "encryption paused",
        "encrypting",
        "on",
        "suspended",
        "clear key, no key protector",
        "on (password protector added, resumed)",
        "locked",
        "on (unlocked)",
        "decryption paused",
        "decrypting",
        "off (decrypted)",
        "on (used space only)",
      ];
      expect(answer.vhd).toEqual(
        states.map((_, k) => ({
          steps: states.slice(0, k + 1),
          error: k + 1 < states.length ? `stopped before "${states[k + 1]}": the probe's time budget (20 minutes) is spent` : "",
        })),
      );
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
});
