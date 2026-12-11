<#
  A7's check: the app installed and run by a new local standard user (the test user), with Microsoft
  Defender's real-time protection on where the runner allows it: the release build's MSIX package
  (made and signed by D2's step, scripts/package-check.ps1 -Action Prepare) and the NSIS installer.
  Windows PowerShell 5.1, run by the Desktop workflow as the runner's administrator, only when the
  workflow is started by hand with package_checks ticked (never on a pull request). The test user's
  own part is scripts/standard-user-session.ps1, which this script starts as that user, in three
  phases: msix, install and uninstall.

  - Defender: the image turns real-time protection off and excludes C:\ and D:\. This turns it back
    on (retrying, as Set-MpPreference can return before it applies), removes the exclusions, updates
    its signatures if it can, and proves it scans with the EICAR test file (assembled at run time,
    so no file in the repository holds it). Cloud protection stays off and no sample is ever sent.
    Where the runner does not allow it (Defender not in active mode, real-time protection still off
    or an exclusion left after the requests), or real-time protection reports on but the test file is
    not caught, A7.1 is inconclusive with the reason, A7.8 is skipped after it, and the installs are
    checked without it.
  - The test user is made for this run (a random name; a random password, masked in the log and
    never printed or written down), in Users only, and deleted at the end with its profile. The log
    names it "<the test user>" only.
  - The user's part starts through CreateProcessWithLogonW with the user's profile loaded and no
    environment block, so it gets an environment made from that user's own profile. (Start-Process
    -Credential would hand it this administrator's environment: TEMP, USERPROFILE, LOCALAPPDATA.)
  - The installer and the package were made on this runner and are never uploaded. The installer is
    unsigned (no certificate in CI); the package is signed with the certificate made and trusted on
    this runner only, which the workflow's last package step deletes.
  - A package that does not install or start for the test user, which a session started through a
    secondary logon may not allow, is inconclusive with the reason (D2.1 and D2.2 show the same
    package for the runner's account), never a pass.
  - While it runs, a standard user's elevation requests are denied without a prompt (no one could
    answer one): an installer that needed administrator rights fails here instead of hanging. The
    setting is restored at the end.

  Exits 0 when every check passed, 2 when nothing failed and what did not pass was inconclusive (or
  waited on a check that was), 1 otherwise: the rules of scripts/package-check-verdict.mjs, which
  Get-Verdict below holds in PowerShell (scripts/package-check.test.ts runs both on the same cases).
  Prints counts, states and anonymous labels only: the test user as <the test user>, profiles as
  %USERPROFILE%, SIDs as <SID>, the machine and the runner's account as labels.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $Installer,
  [Parameter(Mandatory = $true)] [string] $Work,
  [Parameter(Mandatory = $true)] [string] $Out,
  [int] $Seconds = 90
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ((Split-Path -Leaf $Work) -notlike 'uniiverse-*' -or $Work.Length -lt 12 -or $Work.Contains("'")) { throw "The work folder must be a uniiverse-* folder of its own, without quotes (it is deleted at the end): '$Work'." }

$started = Get-Date
$checks = New-Object System.Collections.ArrayList
$facts = New-Object System.Collections.ArrayList
$system = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
$restore = @{}
$userName = $null
$sid = $null
$password = $null
$stopped = $null
# Failed until the end decides otherwise: nothing that stops this script early can make it pass.
$verdict = [ordered]@{ code = 1; word = 'failed' }
$utf8 = New-Object System.Text.UTF8Encoding $false
# A7's checks: A7.1, A7.7 and A7.8 here, the others in the test user's phases.
$Expected = @('A7.1', 'A7.2', 'A7.3', 'A7.4', 'A7.5', 'A7.6', 'A7.7', 'A7.8', 'A7.9', 'A7.10', 'A7.11', 'A7.12')

function Hide-Names([string] $Text) {
  # Profile paths, account SIDs (which name the machine), the test user, this machine and the
  # runner's account; names shorter than 4 characters are left alone, so no common word is rewritten.
  if (-not $Text) { return '' }
  $Text = $Text -replace '(?i)[a-z]:[\\/]Users[\\/][^\\/"''\s]+', '%USERPROFILE%'
  $Text = $Text -replace 'S-1-5-21(-\d+){1,4}', '<SID>'
  if ($userName) { $Text = $Text -replace [regex]::Escape($userName), '<the test user>' }
  foreach ($pair in @(@($env:COMPUTERNAME, '<this machine>'), @($env:USERNAME, "<the runner's account>"))) {
    if ($pair[0] -and $pair[0].Length -ge 4) { $Text = $Text -replace [regex]::Escape($pair[0]), $pair[1] }
  }
  return $Text
}

function Get-Verdict($Results, [int] $ExpectedCount, [bool] $Stopped) {
  # The step's verdict over its checks' results (name, outcome, after), as verdict() in
  # scripts/package-check-verdict.mjs: 0 passed, 1 failed, 2 inconclusive.
  $all = @($Results | Where-Object { $null -ne $_ })
  $passed = @($all | Where-Object { $_.outcome -ceq 'pass' }).Count
  $failed = @($all | Where-Object { $_.outcome -ceq 'fail' }).Count
  $inconclusive = @($all | Where-Object { $_.outcome -ceq 'inconclusive' }).Count
  $byDesign = @($all | Where-Object { $_.outcome -ceq 'skip' -and $_.after -ceq 'design' }).Count
  $afterInconclusive = @($all | Where-Object { $_.outcome -ceq 'skip' -and $_.after -ceq 'inconclusive' }).Count
  # Any other result: a skip after a failure, or an outcome this does not know.
  $other = $all.Count - $passed - $failed - $inconclusive - $byDesign - $afterInconclusive
  $names = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::Ordinal)
  foreach ($result in $all) { [void] $names.Add([string] $result.name) }
  $complete = ($names.Count -eq $all.Count) -and (($all.Count - $byDesign) -eq $ExpectedCount)
  $code = 0
  $word = 'passed'
  if ($Stopped -or $failed -gt 0 -or $other -gt 0 -or -not $complete) { $code = 1; $word = 'failed' }
  elseif ($inconclusive -gt 0) { $code = 2; $word = 'inconclusive' }
  elseif ($afterInconclusive -gt 0) { $code = 1; $word = 'failed' }
  return [ordered]@{ code = $code; word = $word; passed = $passed; failed = $failed; inconclusive = $inconclusive; skipped = ($byDesign + $afterInconclusive + [math]::Max(0, $other)) }
}

function ConvertTo-CommandMessage([string] $Text) {
  # A message for a workflow command (::warning::): GitHub's escapes for %, CR and LF.
  return ($Text -replace '%', '%25' -replace "`r", '%0D' -replace "`n", '%0A')
}

function Format-Cell([string] $Text) {
  # A cell of the job summary's table: one line, pipes escaped, 400 characters at most.
  $cell = (Hide-Names $Text) -replace '\r?\n', ' ' -replace '\|', '\|'
  if ($cell.Length -gt 400) { $cell = $cell.Substring(0, 400) }
  return $cell
}

function Add-Result([string] $Name, [string] $Outcome, [string] $After, [string] $Detail) {
  $Detail = Hide-Names $Detail
  $entry = [ordered]@{ name = $Name; outcome = $Outcome; detail = $Detail }
  if ($Outcome -ceq 'skip') { $entry.after = $After }
  [void] $checks.Add($entry)
  $label = @{ pass = 'PASS'; fail = 'FAIL'; inconclusive = 'INCONCLUSIVE'; skip = 'SKIP' }[$Outcome]
  if (-not $label) { $label = $Outcome }
  $suffix = ''
  if ($Detail) { $suffix = ": $Detail" }
  Write-Host "$label  $Name$suffix"
}
function Record([string] $Name, [bool] $Pass, [string] $Detail = '') {
  $outcome = 'fail'
  if ($Pass) { $outcome = 'pass' }
  Add-Result $Name $outcome '' $Detail
}
function Inconclusive([string] $Name, [string] $Why) { Add-Result $Name 'inconclusive' '' $Why }
function Skip([string] $Name, [string] $Why, [string] $After) { Add-Result $Name 'skip' $After $Why }
function Info([string] $Text) {
  $Text = Hide-Names $Text
  [void] $facts.Add($Text)
  Write-Host "info  $Text"
}
# A7.8's scans: a custom scan of each place, the required ones (the installer, the package) first,
# then Defender's detections since the check started (the EICAR file of A7.1 aside). It passes only
# when every place was scanned, every required one among them, with nothing found and real-time
# protection still on. It fails on a detection, on real-time protection off, on nothing required,
# or on a required place given but gone before its scan (Defender may have quarantined it). It is
# inconclusive when a required place was not made in this run (no package from D2's packing step)
# or a scan did not complete, with Defender's answer. The detail counts the scans that completed of
# the places there were.
function Test-Scans([string[]] $Required, [string[]] $Optional, [datetime] $Since) {
  $given = @(@($Required) | Where-Object { $_ })
  $requiredThere = @($given | Where-Object { Test-Path -LiteralPath $_ })
  $targets = @($requiredThere + @(@($Optional) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }))
  $completed = 0
  $problems = @()
  foreach ($path in $targets) {
    try {
      Start-MpScan -ScanType CustomScan -ScanPath $path -ErrorAction Stop
      $completed++
    } catch { $problems += $_.Exception.Message }
  }
  $found = @(Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { $_.InitialDetectionTime -ge $Since.AddMinutes(-1) -and -not ($_.Resources -match 'defender-probe') })
  $names = ''
  if ($found.Count -gt 0) {
    $ids = @($found | ForEach-Object { $_.ThreatID })
    $names = ': ' + ((@(Get-MpThreat -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.ThreatID } | ForEach-Object { $_.ThreatName }) | Sort-Object -Unique) -join ', ')
  }
  $still = Get-DefenderState
  $detail = "{0} of {1} place(s) scanned; {2} detection(s){3}; real-time protection still on: {4}" -f $completed, $targets.Count, $found.Count, $names, $still.realTime
  if ($problems.Count -gt 0) { $detail += "; {0} scan(s) not completed, the first: {1}" -f $problems.Count, $problems[0] }
  if ($requiredThere.Count -lt @($Required).Count) { $detail += "; the installer and the package must both be scanned: {0} of {1} there" -f $requiredThere.Count, @($Required).Count }
  if (@($Required).Count -eq 0) { $detail += '; nothing required to scan (the installer and the package)' }
  if ($found.Count -gt 0 -or -not $still.realTime -or @($Required).Count -eq 0 -or $requiredThere.Count -lt $given.Count) { return [ordered]@{ outcome = 'fail'; detail = $detail } }
  if ($given.Count -lt @($Required).Count -or $completed -lt $targets.Count) { return [ordered]@{ outcome = 'inconclusive'; detail = $detail } }
  return [ordered]@{ outcome = 'pass'; detail = $detail }
}
function Set-Policy([string] $Name, [int] $Value) {
  if (-not $restore.ContainsKey($Name)) { $restore[$Name] = (Get-ItemProperty -Path $system -ErrorAction SilentlyContinue).$Name }
  Set-ItemProperty -Path $system -Name $Name -Value $Value -Type DWord
}
function Get-DefenderState {
  $status = Get-MpComputerStatus
  $preference = Get-MpPreference
  return [ordered]@{
    mode = "$($status.AMRunningMode)"
    service = [bool] $status.AMServiceEnabled
    antivirus = [bool] $status.AntivirusEnabled
    realTime = [bool] $status.RealTimeProtectionEnabled
    tamper = [bool] $status.IsTamperProtected
    signatureAge = $status.AntivirusSignatureAge
    signatureVersion = "$($status.AntivirusSignatureVersion)"
    # Paths, processes and extensions: any of them leaves files unscanned.
    exclusions = @(@($preference.ExclusionPath) + @($preference.ExclusionProcess) + @($preference.ExclusionExtension) | Where-Object { $_ }).Count
    maps = $preference.MAPSReporting
  }
}
function Stop-UserProcesses {
  if (-not $userName) { return }
  try { [System.Diagnostics.Process]::EnterDebugMode() } catch { }
  Get-Process -IncludeUserName -ErrorAction SilentlyContinue |
    Where-Object { $_.UserName -and $_.UserName.EndsWith("\$userName", [StringComparison]::OrdinalIgnoreCase) } |
    ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
}
function Invoke-AsUser([string] $Phase, [int] $TimeoutSeconds) {
  # CreateProcessWithLogonW with the user's profile loaded (LOGON_WITH_PROFILE) and no environment
  # block: the user's own token, registry hive, known folders and environment, in this window
  # station and desktop. The session's output goes to a log in the work folder, which it may write.
  $sessionScript = Join-Path $Work 'standard-user-session.ps1'
  $log = Join-Path $Work "session-$Phase.log"
  $powershell = Join-Path $PSHOME 'powershell.exe'
  $inner = "& '{0}' -Work '{1}' -Phase {2} -Seconds {3} *> '{4}'" -f $sessionScript, $Work, $Phase, $Seconds, $log
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($inner))
  $commandLine = '"{0}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand {1}' -f $powershell, $encoded
  # CreateProcessWithLogonW takes a command line of 1024 characters at most.
  if ($commandLine.Length -gt 1024) { throw "The $Phase phase's command line is $($commandLine.Length) characters, over CreateProcessWithLogonW's 1024." }
  $process = $null
  $timedOut = $false
  try {
    $process = [UniiverseStandardUser.UserProcess]::Start($userName, $env:COMPUTERNAME, $password, $powershell, $commandLine, $Work)
    if (-not $process.Wait($TimeoutSeconds * 1000)) {
      $timedOut = $true
      $process.Kill()
      Stop-UserProcesses
    }
  } catch {
    $code = 0
    if ($_.Exception.InnerException -is [System.ComponentModel.Win32Exception]) { $code = $_.Exception.InnerException.NativeErrorCode }
    $hint = ''
    if ($code -eq 1385) { $hint = ' (1385: the account may not log on locally on this machine)' }
    if ($code -eq 5) { $hint = ' (5: access denied; the Secondary Logon service or this desktop)' }
    Record "A7 the $Phase phase starts as the test user" $false "CreateProcessWithLogonW failed: $($_.Exception.Message)$hint"
    return
  } finally {
    if ($process) { $process.Dispose() }
  }
  $file = Join-Path $Work "session-$Phase.json"
  if (Test-Path -LiteralPath $file) {
    $session = [IO.File]::ReadAllText($file) | ConvertFrom-Json
    foreach ($fact in @($session.facts)) { if ($fact) { Info $fact } }
    foreach ($result in @($session.results)) {
      if ($result) { Add-Result ([string] $result.name) ([string] $result.outcome) ([string] $result.after) ([string] $result.detail) }
    }
  }
  if ($timedOut -or -not (Test-Path -LiteralPath $file)) {
    $tail = ''
    if (Test-Path -LiteralPath $log) { $tail = (Get-Content -LiteralPath $log -Tail 5) -join ' | ' }
    $why = 'it wrote no results (a start that fails at once, 0xC0000142, means the account could not use this desktop)'
    if ($timedOut) { $why = "it did not finish within $TimeoutSeconds s" }
    Record "A7 the $Phase phase runs to its end as the test user" $false "$why; $tail"
  }
}

# C# 5: let the test user use this process's window station and desktop (a process started for
# another account with CreateProcessWithLogonW inherits them, and the caller must grant the account
# access: CreateProcessWithLogonW's documentation), and start its process.
Add-Type -IgnoreWarnings -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace UniiverseStandardUser {
  public sealed class BorrowedHandle : SafeHandleZeroOrMinusOneIsInvalid {
    public BorrowedHandle(IntPtr handle) : base(false) { SetHandle(handle); }
    protected override bool ReleaseHandle() { return true; }
  }

  public sealed class WindowRule : AccessRule {
    public WindowRule(IdentityReference identity, int mask, AccessControlType type)
      : base(identity, mask, false, InheritanceFlags.None, PropagationFlags.None, type) { }
  }

  public sealed class WindowSecurity : NativeObjectSecurity {
    public WindowSecurity(SafeHandle handle) : base(false, ResourceType.WindowObject, handle, AccessControlSections.Access) { }
    public void Allow(SecurityIdentifier sid, int mask) { AddAccessRule(new WindowRule(sid, mask, AccessControlType.Allow)); }
    public void Save(SafeHandle handle) { Persist(handle, AccessControlSections.Access); }
    public override Type AccessRightType { get { return typeof(int); } }
    public override Type AccessRuleType { get { return typeof(WindowRule); } }
    public override Type AuditRuleType { get { return typeof(AuditRule); } }
    public override AccessRule AccessRuleFactory(IdentityReference identity, int mask, bool inherited, InheritanceFlags inheritance, PropagationFlags propagation, AccessControlType type) {
      return new WindowRule(identity, mask, type);
    }
    public override AuditRule AuditRuleFactory(IdentityReference identity, int mask, bool inherited, InheritanceFlags inheritance, PropagationFlags propagation, AuditFlags flags) {
      throw new NotSupportedException();
    }
  }

  public static class Session {
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr GetProcessWindowStation();
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr GetThreadDesktop(uint threadId);
    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder info, int length, out int needed);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr OpenWindowStationW(string name, bool inherit, uint access);
    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint access);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool CloseWindowStation(IntPtr handle);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool CloseDesktop(IntPtr handle);

    const uint ReadControlAndWriteDac = 0x00060000; // READ_CONTROL | WRITE_DAC

    static string NameOf(IntPtr handle) {
      StringBuilder name = new StringBuilder(256);
      int needed;
      if (!GetUserObjectInformationW(handle, 2, name, name.Capacity * 2, out needed)) throw new Win32Exception(); // UOI_NAME
      return name.ToString();
    }

    static void Allow(IntPtr handle, SecurityIdentifier sid, int mask) {
      BorrowedHandle borrowed = new BorrowedHandle(handle);
      WindowSecurity security = new WindowSecurity(borrowed);
      security.Allow(sid, mask);
      security.Save(borrowed);
    }

    // Returns the window station and desktop granted, as "WinSta0\Default".
    public static string Grant(SecurityIdentifier sid) {
      string station = NameOf(GetProcessWindowStation());
      string desktop = NameOf(GetThreadDesktop(GetCurrentThreadId()));
      IntPtr stationHandle = OpenWindowStationW(station, false, ReadControlAndWriteDac);
      if (stationHandle == IntPtr.Zero) throw new Win32Exception();
      try { Allow(stationHandle, sid, 0x000F037F); } finally { CloseWindowStation(stationHandle); } // WINSTA_ALL_ACCESS
      IntPtr desktopHandle = OpenDesktopW(desktop, 0, false, ReadControlAndWriteDac);
      if (desktopHandle == IntPtr.Zero) throw new Win32Exception();
      try { Allow(desktopHandle, sid, 0x000F01FF); } finally { CloseDesktop(desktopHandle); } // DESKTOP_ALL
      return station + "\\" + desktop;
    }
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct StartupInfo {
    public int cb;
    public string lpReserved;
    public string lpDesktop;
    public string lpTitle;
    public int dwX;
    public int dwY;
    public int dwXSize;
    public int dwYSize;
    public int dwXCountChars;
    public int dwYCountChars;
    public int dwFillAttribute;
    public int dwFlags;
    public short wShowWindow;
    public short cbReserved2;
    public IntPtr lpReserved2;
    public IntPtr hStdInput;
    public IntPtr hStdOutput;
    public IntPtr hStdError;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct ProcessInformation {
    public IntPtr hProcess;
    public IntPtr hThread;
    public int dwProcessId;
    public int dwThreadId;
  }

  public sealed class UserProcess : IDisposable {
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessWithLogonW(string userName, string domain, IntPtr password, uint logonFlags,
      string applicationName, StringBuilder commandLine, uint creationFlags, IntPtr environment,
      string currentDirectory, ref StartupInfo startupInfo, out ProcessInformation processInformation);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr process, uint exitCode);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    IntPtr process;
    public int Id { get; private set; }

    // LOGON_WITH_PROFILE (1) and a null environment: "the new process uses an environment block
    // created from the profile of the user" (CreateProcessWithLogonW's documentation). Its console
    // (CREATE_NEW_CONSOLE is the default) is hidden. The password is copied out of the SecureString
    // for the call only and zeroed after.
    public static UserProcess Start(string user, string domain, SecureString password, string application, string commandLine, string directory) {
      IntPtr secret = Marshal.SecureStringToGlobalAllocUnicode(password);
      try {
        StartupInfo startup = new StartupInfo();
        startup.cb = Marshal.SizeOf(typeof(StartupInfo));
        startup.dwFlags = 0x00000001; // STARTF_USESHOWWINDOW
        startup.wShowWindow = 0;      // SW_HIDE
        ProcessInformation info;
        if (!CreateProcessWithLogonW(user, domain, secret, 0x00000001, application, new StringBuilder(commandLine), 0, IntPtr.Zero, directory, ref startup, out info)) {
          throw new Win32Exception(Marshal.GetLastWin32Error());
        }
        CloseHandle(info.hThread);
        UserProcess started = new UserProcess();
        started.process = info.hProcess;
        started.Id = info.dwProcessId;
        return started;
      } finally {
        Marshal.ZeroFreeGlobalAllocUnicode(secret);
      }
    }

    // True if it ended within the time.
    public bool Wait(int milliseconds) { return WaitForSingleObject(process, (uint)milliseconds) == 0; }
    public long ExitCode() { uint code; return GetExitCodeProcess(process, out code) ? (long)code : -1L; }
    public void Kill() { TerminateProcess(process, 1); }
    public void Dispose() { if (process != IntPtr.Zero) { CloseHandle(process); process = IntPtr.Zero; } }
  }
}
'@

try {
  # ---- The machine as the image left it ----
  $uac = Get-ItemProperty -Path $system
  Info ("UAC: EnableLUA {0}, ConsentPromptBehaviorAdmin {1}, ConsentPromptBehaviorUser {2}, EnableInstallerDetection {3}; session {4}; explorer {5} process(es)" -f `
      $uac.EnableLUA, $uac.ConsentPromptBehaviorAdmin, $uac.ConsentPromptBehaviorUser, $uac.EnableInstallerDetection, (Get-Process -Id $PID).SessionId, @(Get-Process -Name explorer -ErrorAction SilentlyContinue).Count)

  # ---- Defender on: real-time protection, no exclusions, current signatures, a test file caught ----
  $a71 = 'A7.1 Defender scans in real time: active mode, real-time protection on, no exclusions, and it catches the EICAR test file'
  $a78 = 'A7.8 Defender raised nothing on the installer, the package, the installs or the app''s runs, and scans of the installer, the package, the program and its data find nothing'
  $defenderProven = $false
  $defender = $null
  $defenderError = ''
  try { $defender = Get-DefenderState } catch { $defenderError = $_.Exception.Message }
  $passiveForced = (Get-ItemProperty -Path 'HKLM:\SOFTWARE\Policies\Microsoft\Windows Advanced Threat Protection' -ErrorAction SilentlyContinue).ForceDefenderPassiveMode
  $policyKey = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows Defender'
  $policyOff = @(@((Get-ItemProperty -Path $policyKey -ErrorAction SilentlyContinue).DisableAntiSpyware, (Get-ItemProperty -Path "$policyKey\Real-Time Protection" -ErrorAction SilentlyContinue).DisableRealtimeMonitoring) | Where-Object { $_ -eq 1 }).Count
  if ($defender) {
    Info ("Defender as the image left it: {0} mode; real-time protection {1}; tamper protection {2}; {3} exclusion(s); cloud protection (MAPS) {4}; signatures {5}, {6} day(s) old; passive mode forced by policy {7}; turned off by policy {8}" -f `
        $defender.mode, $defender.realTime, $defender.tamper, $defender.exclusions, $defender.maps, $defender.signatureVersion, $defender.signatureAge, ($passiveForced -eq 1), ($policyOff -gt 0))
  }
  if (-not $defender) {
    Inconclusive $a71 "the runner does not allow it: Defender does not answer here ($defenderError); the installs are checked without it"
  } elseif (-not ($defender.service -and $defender.antivirus -and $defender.mode -eq 'Normal')) {
    Inconclusive $a71 ("the runner does not allow it: Defender is in {0} mode here (service {1}, antivirus {2}; passive mode forced by policy {3}); the installs are checked without it" -f `
        $defender.mode, $defender.service, $defender.antivirus, ($passiveForced -eq 1))
  } else {
    # A refusal (a policy, tamper protection) is recorded and the check goes on: it then finds
    # real-time protection off or an exclusion left, and A7.1 is inconclusive with the reason.
    $refused = ''
    try {
      $preference = Get-MpPreference
      if ($preference.ExclusionPath) { Remove-MpPreference -ExclusionPath $preference.ExclusionPath }
      if ($preference.ExclusionProcess) { Remove-MpPreference -ExclusionProcess $preference.ExclusionProcess }
      if ($preference.ExclusionExtension) { Remove-MpPreference -ExclusionExtension $preference.ExclusionExtension }
    } catch { $refused = $_.Exception.Message }
    $update = Start-Job -ScriptBlock { Update-MpSignature -UpdateSource MMPC }
    if (Wait-Job -Job $update -Timeout 90) {
      try { Receive-Job -Job $update -ErrorAction Stop | Out-Null } catch { Info "the signature update failed: $($_.Exception.Message)" }
    } else {
      Stop-Job -Job $update
      Info 'the signature update did not finish within 90 s'
    }
    Remove-Job -Job $update -Force
    # Set-MpPreference can return before the change applies: set, wait, look, and set again.
    # MAPSReporting stays 0 (send nothing) and SubmitSamplesConsent 2 (never send); the image's
    # ScanAvgCPULoadFactor of 5 would slow the custom scans below, so the default 50 is put back.
    $attempt = 0
    $now = $defender
    do {
      $attempt++
      try {
        Set-MpPreference -DisableRealtimeMonitoring $false -DisableBehaviorMonitoring $false -DisableIOAVProtection $false -DisableScriptScanning $false -DisableArchiveScanning $false -SubmitSamplesConsent 2 -MAPSReporting 0 -ScanAvgCPULoadFactor 50
      } catch { $refused = $_.Exception.Message }
      Start-Sleep -Seconds 10
      $now = Get-DefenderState
    } while (-not ($now.realTime -and $now.exclusions -eq 0) -and $attempt -lt 6)
    Info ("real-time protection asked for {0} time(s): {1}; {2} exclusion(s) left" -f $attempt, $now.realTime, $now.exclusions)
    if ($refused) { Info "Defender refused a preference change: $refused" }
    if (-not ($now.realTime -and $now.exclusions -eq 0)) {
      Inconclusive $a71 ("the runner did not allow it: after {0} request(s) real-time protection is {1} and {2} exclusion(s) are left (tamper protection {3}; turned off by policy {4}); the installs are checked without it" -f `
          $attempt, $now.realTime, $now.exclusions, $now.tamper, ($policyOff -gt 0))
    } else {
      # The EICAR test file (Microsoft Learn: validate-antimalware), in two halves so that no file in
      # the repository is one. Caught, it proves that real-time protection scans here.
      $probeFolder = Join-Path $Work 'defender-probe'
      New-Item -ItemType Directory -Force -Path $probeFolder | Out-Null
      $probeStart = Get-Date
      $eicar = 'X5O!P%@AP[4\PZX54(P^)7CC)7}$' + 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'
      try { [IO.File]::WriteAllText((Join-Path $probeFolder 'probe.txt'), $eicar) } catch { }
      $eicar = $null
      $caught = $false
      $deadline = (Get-Date).AddSeconds(30)
      do {
        Start-Sleep -Seconds 2
        $caught = @(Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { $_.InitialDetectionTime -ge $probeStart.AddMinutes(-1) -and ($_.Resources -match 'defender-probe') }).Count -gt 0
      } while (-not $caught -and (Get-Date) -lt $deadline)
      $state = "{0} mode; real-time protection {1}; {2} exclusion(s); signatures {3}, {4} day(s) old" -f $now.mode, $now.realTime, $now.exclusions, $now.signatureVersion, $now.signatureAge
      if ($caught) {
        $defenderProven = $true
        Record $a71 $true "$state; EICAR caught"
      } else {
        Inconclusive $a71 "real-time protection reports on with no exclusions, but the EICAR test file was not caught within 30 s, so scanning is not proven here ($state); the installs are checked without that proof"
      }
    }
  }

  # ---- The installer, as a member would have it: its own name, on the system drive ----
  New-Item -ItemType Directory -Force -Path $Work | Out-Null
  $setup = @(Get-ChildItem -LiteralPath $Installer -Filter '*-setup.exe' -File)
  if ($setup.Count -ne 1) { throw "Expected one NSIS installer in $Installer, found $($setup.Count)." }
  $setupCopy = Join-Path $Work $setup[0].Name
  Copy-Item -LiteralPath $setup[0].FullName -Destination $setupCopy
  foreach ($file in @('standard-user-session.ps1', 'package-check.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination (Join-Path $Work $file)
  }
  $defenderText = 'not proven on'
  if ($defenderProven) { $defenderText = 'on' }
  Info ("installer: {0} MB; signature {1} (no code-signing certificate in CI); no Mark of the Web (made on this machine), so SmartScreen is not exercised; copied with Defender {2}" -f `
      [math]::Round($setup[0].Length / 1MB, 1), (Get-AuthenticodeSignature -LiteralPath $setupCopy).Status, $defenderText)

  # ---- The release build's MSIX package, if D2's packing step made one ----
  $msixCopy = $null
  $prepared = Join-Path $Out 'packages.json'
  $release = $null
  if (Test-Path -LiteralPath $prepared) {
    $release = @(([IO.File]::ReadAllText($prepared) | ConvertFrom-Json).packages | Where-Object { $_.key -eq 'release' }) | Select-Object -First 1
  }
  if ($release -and $release.msix -and (Test-Path -LiteralPath $release.msix)) {
    $msixCopy = Join-Path $Work (Split-Path -Leaf $release.msix)
    Copy-Item -LiteralPath $release.msix -Destination $msixCopy
    $package = [ordered]@{ name = $release.name; alias = $release.alias; file = (Split-Path -Leaf $release.msix) }
    [IO.File]::WriteAllText((Join-Path $Work 'msix-package.json'), ($package | ConvertTo-Json), $utf8)
    Info ("the release build's MSIX package: {0} MB, signed with the certificate made in this job and trusted for packages on this runner only" -f `
        [math]::Round((Get-Item -LiteralPath $msixCopy).Length / 1MB, 1))
  } else {
    Info "no MSIX package from D2's packing step in this run: A7.10 to A7.12 are skipped"
  }

  # ---- A new local standard user: the test user ----
  $userName = 'uvcheck' + (-join (1..6 | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) }))
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $plain = 'Aa1!' + [Convert]::ToBase64String($bytes)
  # Masked in case anything ever echoed it; nothing here prints or writes it.
  Write-Host "::add-mask::$plain"
  $password = ConvertTo-SecureString -String $plain -AsPlainText -Force
  $plain = $null
  [Array]::Clear($bytes, 0, $bytes.Length)
  $account = New-LocalUser -Name $userName -Password $password -PasswordNeverExpires -AccountNeverExpires -Description 'A7 check, deleted at the end of the job'
  $sid = $account.SID.Value
  try { Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $account } catch { if ($_.FullyQualifiedErrorId -notlike 'MemberExists*') { throw } }
  $inAdministrators = $false
  try { $inAdministrators = @(Get-LocalGroupMember -SID 'S-1-5-32-544' | Where-Object { "$($_.SID)" -eq $sid }).Count -gt 0 } catch { Info "Administrators could not be listed ($($_.Exception.Message)); the session checks its own token" }
  if ($inAdministrators) { throw 'The test user is in Administrators.' }
  Info 'the test user: a new local account in Users only, made for this run'
  $acl = Get-Acl -LiteralPath $Work
  $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule ($account.SID, 'Modify', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
  Set-Acl -LiteralPath $Work -AclObject $acl
  try {
    $granted = [UniiverseStandardUser.Session]::Grant($account.SID)
    Info "the test user may use this session's window station and desktop ($granted)"
  } catch {
    Info "the window station and desktop could not be opened to the test user: $($_.Exception.Message)"
  }
  Set-Policy 'ConsentPromptBehaviorUser' 0
  $seclogon = Get-Service -Name seclogon
  if ($seclogon.StartType -eq 'Disabled') { Set-Service -Name seclogon -StartupType Manual }
  if ((Get-Service -Name seclogon).Status -ne 'Running') { Start-Service -Name seclogon }

  # ---- As the test user: who it is, then the package installed, started and removed ----
  Invoke-AsUser 'msix' 420

  # ---- As the test user: the installer, the app's start and its data ----
  Invoke-AsUser 'install' (180 + $Seconds + 90)

  # ---- What the administrator sees afterwards ----
  $traces = @(@(
      (Join-Path $env:ProgramFiles 'UNIIVERSE'),
      (Join-Path ${env:ProgramFiles(x86)} 'UNIIVERSE'),
      'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\UNIIVERSE',
      'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\UNIIVERSE'
    ) | Where-Object { Test-Path -LiteralPath $_ })
  Record 'A7.7 nothing was installed for the whole machine (Program Files, the machine''s uninstall entries)' ($traces.Count -eq 0) "$($traces.Count) machine-wide trace(s)"
  if ($defenderProven) {
    $scanned = @()
    $userProfile = Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $sid } | Select-Object -First 1
    if ($userProfile) {
      $scanned += Join-Path $userProfile.LocalPath 'AppData\Local\UNIIVERSE'
      $scanned += Join-Path $userProfile.LocalPath 'AppData\Local\app.uniiverse.desktop'
    }
    $scan = Test-Scans @($setupCopy, $msixCopy) $scanned $started
    Add-Result $a78 $scan.outcome '' $scan.detail
  } else {
    Skip $a78 'Defender''s scanning was not proven in this run (A7.1)' 'inconclusive'
  }

  # ---- As the test user: the uninstall, and what it leaves ----
  Invoke-AsUser 'uninstall' 240
} catch {
  $stopped = Hide-Names $_.Exception.Message
  Write-Host "check stopped: $stopped"
} finally {
  Stop-UserProcesses
  foreach ($name in @($restore.Keys)) {
    if ($null -eq $restore[$name]) { Remove-ItemProperty -Path $system -Name $name -ErrorAction SilentlyContinue }
    else { Set-ItemProperty -Path $system -Name $name -Value $restore[$name] -Type DWord }
  }
  if (Test-Path -LiteralPath $Work) {
    New-Item -ItemType Directory -Force -Path $Out | Out-Null
    foreach ($log in @(Get-ChildItem -LiteralPath $Work -File -Filter 'session-*.log' -ErrorAction SilentlyContinue)) {
      $text = Hide-Names ([IO.File]::ReadAllText($log.FullName))
      [IO.File]::WriteAllText((Join-Path $Out ('standard-user-{0}.log' -f $log.BaseName.Substring(8))), $text, $utf8)
    }
  }
  if ($sid) {
    for ($i = 0; $i -lt 5; $i++) {
      $userProfile = Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $sid }
      if (-not $userProfile) { break }
      try { $userProfile | Remove-CimInstance; break } catch { Stop-UserProcesses; Start-Sleep -Seconds 3 }
    }
    Remove-LocalUser -SID $sid -ErrorAction SilentlyContinue
    $accountLeft = [bool] (Get-LocalUser -SID $sid -ErrorAction SilentlyContinue)
    $profileLeft = [bool] (Get-CimInstance Win32_UserProfile | Where-Object { $_.SID -eq $sid })
    Info ("the test user deleted: {0}; its profile deleted: {1}" -f (-not $accountLeft), (-not $profileLeft))
  }
  $password = $null
  if (Test-Path -LiteralPath $Work) { Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue }

  # Every expected check has a row: one its phase did not reach is skipped after that failure.
  foreach ($id in $Expected) {
    if (@($checks | Where-Object { $_.name.Split(' ')[0] -ceq $id }).Count -eq 0) { Skip "$id (not reached)" 'its phase did not run to its end (see above)' 'failure' }
  }
  $verdict = Get-Verdict $checks $Expected.Count ([bool] $stopped)
  $tally = '{0} passed, {1} failed, {2} inconclusive, {3} skipped, of {4} checks' -f $verdict.passed, $verdict.failed, $verdict.inconclusive, $verdict.skipped, $Expected.Count
  if ($stopped) { $tally += '; the check stopped early' }
  Write-Host "A7 $($verdict.word): $tally"
  $reasons = @($checks | Where-Object { $_.outcome -ceq 'inconclusive' } | ForEach-Object { '{0}: {1}' -f $_.name.Split(' ')[0], $_.detail })
  # The reason on the run's page as well: an inconclusive step exits 2, never 0.
  if ($verdict.code -eq 2) { Write-Host "::warning title=A7 inconclusive::$(ConvertTo-CommandMessage ($reasons -join ' / '))" }
  if ($env:GITHUB_STEP_SUMMARY) {
    $verdictLine = @{ passed = '**Verdict: passed.**'; failed = '**Verdict: FAILED.**'; inconclusive = '**Verdict: inconclusive** (the runner did not let these checks decide; not a pass).' }[$verdict.word]
    $lines = @('### A7: installed and run by a new standard user, Defender on where the runner allows it (Tested on Windows (runner))', '', "$verdictLine $tally", '')
    $lines += @($facts | ForEach-Object { '- ' + (Format-Cell $_) })
    if ($stopped) { $lines += '- **Stopped:** ' + (Format-Cell $stopped) }
    $lines += @('', '| Check | Result | Detail |', '|---|---|---|')
    foreach ($check in $checks) {
      $result = @{ pass = 'pass'; fail = '**FAIL**'; inconclusive = '**inconclusive**'; skip = 'skipped' }[$check.outcome]
      if (-not $result) { $result = Format-Cell $check.outcome }
      $lines += '| {0} | {1} | {2} |' -f (Format-Cell $check.name), $result, (Format-Cell $check.detail)
    }
    [IO.File]::AppendAllText($env:GITHUB_STEP_SUMMARY, (($lines -join "`n") + "`n`n"), $utf8)
  }
}
exit $verdict.code
