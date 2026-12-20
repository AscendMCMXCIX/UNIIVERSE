import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { diskPassState } from "./native-check-local.mjs";
import { spawnPowerShell } from "./powershell-test-env.ts";

/*
  The native check's disk pass (scripts/disk-pass.ps1; PLAN-phase8 8c, K18), which the Desktop
  workflow's dispatch-only steps run on the Windows runner as its administrator. The script itself
  is run there only: it installs the BitLocker feature, makes two VHDX files and mounts one over the
  app's data folder. Here:
  - its text: ASCII only (Windows PowerShell 5.1 reads a file without a byte order mark in the
    system's ANSI code page); its one password from New-Password, masked before use and never
    printed or written; BitLocker's warnings, which may name a key protector, silenced;
  - where PowerShell runs (Windows PowerShell on Windows, pwsh elsewhere): it parses, with no syntax
    newer than Windows PowerShell 5.1; it refuses to run outside GitHub Actions; its hiding of GUIDs,
    recovery passwords, the account's name and the password; the state file it writes, JSON with no
    byte order mark, which native-check-local.mjs's diskPassState reads; and its reading of a state
    file, which refuses a drive letter outside D to Z or a folder other than the app's.
*/

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, "disk-pass.ps1");
const source = readFileSync(SCRIPT, "utf8").replace(/\r\n/g, "\n");
const lines = source.split("\n").map((line) => line.trim());

describe("the disk pass's script, as text", () => {
  it("is ASCII only", () => {
    expect([...source].filter((char) => char.charCodeAt(0) > 0x7f)).toEqual([]);
  });

  it("takes its one password from New-Password, masked before anything uses it, and never prints or writes it", () => {
    expect(lines.filter((line) => line.includes("ConvertTo-SecureString"))).toEqual(["$secure = ConvertTo-SecureString -String (New-Password) -AsPlainText -Force"]);
    const body = source.slice(source.indexOf("function New-Password"), source.indexOf("\n}\n", source.indexOf("function New-Password")));
    expect(body.indexOf('Write-Host "::add-mask::$plain"')).toBeGreaterThan(-1);
    expect(body.indexOf('Write-Host "::add-mask::$plain"')).toBeLessThan(body.indexOf("return $plain"));
    expect(body).toContain("$script:Secrets.Add($plain)");
    // $plain is New-Password's alone: nothing else names it.
    expect(lines.filter((line) => line.includes("$plain"))).toEqual([
      "$plain = 'Aa1!' + [Convert]::ToBase64String($bytes)",
      "$script:Secrets.Add($plain)",
      'Write-Host "::add-mask::$plain"',
      "return $plain",
    ]);
    expect(lines.filter((line) => /\$secure\b/.test(line))).toEqual([
      "$secure = ConvertTo-SecureString -String (New-Password) -AsPlainText -Force",
      '$null = Enable-BitLocker -MountPoint "${letter}:" -EncryptionMethod XtsAes128 -UsedSpaceOnly -PasswordProtector -Password $secure -ErrorAction Stop -WarningAction SilentlyContinue',
    ]);
  });

  it("refuses to run outside GitHub Actions before any action", () => {
    const refusal = source.indexOf("if ($env:GITHUB_ACTIONS -ne 'true') {");
    expect(refusal).toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(source.indexOf("switch ($Action) {"));
  });

  it("offers the actions the protection rows ask for (8ab: LM25 and LM26's Suspend and Resume, LM28's second VHDX), each one run by the switch", () => {
    const set = /\[ValidateSet\(([^)]*)\)\] \[string\] \$Action/.exec(source)?.[1];
    expect(set?.split(",").map((name) => name.trim().replace(/'/g, ""))).toEqual(ACTIONS);
    for (const action of ACTIONS) expect(lines, action).toContain(`'${action}' { Invoke-${action} }`);
  });

  it("suspends and resumes BitLocker on the run's own volume only, through the state file's letter, and waits for the gate to read each", () => {
    const body = (name: string) => source.slice(source.indexOf(`function ${name} {`), source.indexOf("\n}\n", source.indexOf(`function ${name} {`)));
    const suspend = body("Invoke-Suspend");
    expect(suspend).toContain("$value = Read-State");
    expect(suspend).toContain('Suspend-BitLocker -MountPoint "$($value.letter):"');
    expect(suspend).toContain("Wait-GateClass $value.letter 'suspended'");
    const resume = body("Invoke-Resume");
    expect(resume).toContain("$value = Read-State");
    expect(resume).toContain('Resume-BitLocker -MountPoint "$($value.letter):"');
    expect(resume).toContain("Wait-GateOn $value.letter");
    // Neither adds, removes or prints a key protector, or takes a password.
    for (const text of [suspend, resume]) expect(text).not.toMatch(/KeyProtector|-protectors -delete|-Password|\$secure/);
  });
});

/** The script's actions, in its ValidateSet's order. */
const ACTIONS = ["Mount", "RemovePath", "AddPath", "Suspend", "Resume", "MountSecond", "UnmountSecond", "Cleanup"];

// Windows PowerShell itself on Windows (the script's target); pwsh elsewhere, where it is installed.
// PSModulePath is left out: one inherited from pwsh keeps Windows PowerShell from loading its own modules.
const windows = process.platform === "win32";
const shell = windows ? "powershell.exe" : "pwsh";
const shellEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PSMODULEPATH" && key !== "GITHUB_ACTIONS"));
const powershell = spawnPowerShell(shell, ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"], { encoding: "utf8", env: shellEnv }).status === 0;
function runPowerShell(script: string, env: Record<string, string> = {}) {
  const result = spawnPowerShell(shell, ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...shellEnv, SCRIPT_FILE: SCRIPT, ...env }, timeout: 110_000 });
  return { status: result.status, output: `${result.error ? `${result.error.message}\n` : ""}${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
}
/** The script's top-level functions defined, its main code left unrun, with its script-wide values as its first lines set them. */
const DEFINE = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
foreach ($statement in $ast.EndBlock.Statements) {
  if ($statement -is [System.Management.Automation.Language.FunctionDefinitionAst]) { . ([ScriptBlock]::Create($statement.Extent.Text)) }
}
$Identifier = 'app.uniiverse.desktop'
$script:Secrets = New-Object 'System.Collections.Generic.List[string]'
`;

describe.skipIf(!powershell)(`the disk pass's script in PowerShell (${windows ? "Windows PowerShell" : "pwsh"})`, () => {
  const folders: string[] = [];
  const scratch = () => {
    const folder = mkdtempSync(join(tmpdir(), "disk-pass-"));
    folders.push(folder);
    return folder;
  };
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  it(
    "parses, with no syntax Windows PowerShell 5.1 lacks",
    () => {
      const script = `$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($env:SCRIPT_FILE, [ref] $tokens, [ref] $errors)
$problems = @($errors | ForEach-Object { '{0}: {1}' -f $_.Extent.StartLineNumber, $_.Message })
$types = @('TernaryExpressionAst', 'PipelineChainAst')
$newer = $ast.FindAll({ param($n)
  ($types -contains $n.GetType().Name) -or
  ($n -is [System.Management.Automation.Language.BinaryExpressionAst] -and "$($n.Operator)" -eq 'QuestionQuestion') -or
  ($n -is [System.Management.Automation.Language.AssignmentStatementAst] -and "$($n.Operator)" -eq 'QuestionQuestionEquals') -or
  ($n.PSObject.Properties['NullConditional'] -and $n.NullConditional) -or
  ($n -is [System.Management.Automation.Language.CommandParameterAst] -and @('AsHashtable', 'Parallel', 'AdditionalChildPath') -contains $n.ParameterName)
}, $true)
foreach ($n in $newer) { $problems += ('{0}: newer than Windows PowerShell 5.1: {1}' -f $n.Extent.StartLineNumber, $n.Extent.Text) }
if ($problems.Count) { $problems } else { 'parsed' }`;
      expect(runPowerShell(script, { SCRIPT_FILE: SCRIPT }).output).toBe("parsed");
    },
    120_000,
  );

  it(
    "refuses every action outside GitHub Actions, before it touches anything",
    () => {
      const state = join(scratch(), "state.json");
      for (const action of ACTIONS) {
        const run = spawnPowerShell(shell, ["-NoProfile", "-NonInteractive", "-File", SCRIPT, "-Action", action, "-State", state], { encoding: "utf8", env: shellEnv, timeout: 110_000 });
        expect(run.status, action).toBe(2);
        expect(run.stdout, action).toContain("refused: it runs in GitHub Actions only");
      }
    },
    120_000,
  );

  it(
    "hides the password, GUIDs, recovery passwords and the account's name in what it prints",
    () => {
      const script = `${DEFINE}
function Write-Host { param([Parameter(Position = 0)] $Object) }
$plain = New-Password
$text = 'pw ' + $plain + ' guid {01234567-89ab-cdef-0123-456789abcdef} rp 111111-222222-333333-444444-555555-666666-777777-888888 by ' + $env:USERNAME
Hide $text`;
      const run = runPowerShell(script, { USERNAME: "member-account" });
      expect(run.status, run.output).toBe(0);
      expect(run.output).toBe("pw <hidden> guid <guid> rp <recovery password> by <account>");
    },
    120_000,
  );

  it(
    "writes a state file the native check reads, with no byte order mark",
    () => {
      const folder = scratch();
      const state = join(folder, "state.json");
      const local = String.raw`C:\Users\runner\AppData\Local`;
      const script = `${DEFINE}
$State = $env:STATE_FILE
Write-State ([ordered]@{ letter = 'Q'; mount = '${local}\\app.uniiverse.desktop'; temp = 'Q:\\tmp'; vhdx = 'D:\\a\\_temp\\disk-pass\\app-folder.vhdx'; second = [ordered]@{ vhdx = 'D:\\a\\_temp\\disk-pass\\second.vhdx'; letter = $null } })`;
      const run = runPowerShell(script, { STATE_FILE: state });
      expect(run.status, run.output).toBe(0);
      const bytes = readFileSync(state);
      expect([...bytes.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
      expect(diskPassState(bytes.toString("utf8"), { localAppData: local, identifier: "app.uniiverse.desktop" })).toEqual({
        letter: "Q",
        mount: String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop`,
        temp: String.raw`Q:\tmp`,
      });
    },
    120_000,
  );

  it(
    "reads a state file only with a drive letter of D to Z and the app's own folder",
    () => {
      const folder = scratch();
      const state = join(folder, "state.json");
      const local = join(folder, "Local");
      const mount = windows ? `${local}\\app.uniiverse.desktop` : `${local}/app.uniiverse.desktop`;
      const read = (value: object) => {
        const script = `${DEFINE}
$State = $env:STATE_FILE
[IO.File]::WriteAllText($State, $env:STATE_TEXT)
try { $value = Read-State; 'read ' + $value.letter } catch { 'refused: ' + $_.Exception.Message }`;
        return runPowerShell(script, { STATE_FILE: state, STATE_TEXT: JSON.stringify(value), LOCALAPPDATA: local }).output;
      };
      expect(read({ letter: "Q", mount, temp: "Q:\\tmp" })).toBe("read Q");
      expect(read({ letter: "C", mount, temp: "C:\\tmp" })).toMatch(/^refused: the state file's drive letter/);
      expect(read({ letter: "QQ", mount, temp: "Q:\\tmp" })).toMatch(/^refused: the state file's drive letter/);
      expect(read({ letter: "Q", mount: `${mount}.test`, temp: "Q:\\tmp" })).toMatch(/^refused: the state file's mounted folder/);
      expect(read({ letter: "Q", mount: local, temp: "Q:\\tmp" })).toMatch(/^refused: the state file's mounted folder/);
    },
    120_000,
  );
});
