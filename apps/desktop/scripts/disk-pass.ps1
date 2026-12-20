<#
.SYNOPSIS
  The native check's disk pass (PLAN-phase8 8c, K18): a BitLocker volume of the run's own, mounted
  at the app's data folder, for local modes A and B.
.DESCRIPTION
  For the Desktop workflow's Windows job only, on a run by hand with local_server ticked (its steps
  are gated on LOCAL_SERVER), as the runner's administrator (elevated). It refuses to run outside
  GitHub Actions: it mounts a volume over %LOCALAPPDATA%\app.uniiverse.desktop, the release app's
  data folder, and removes what is there first. The runner is the memory-only PC of PLAN-phase8
  (C: and D: unencrypted), so without this every launch keeps member data in memory; local modes A
  and B test the copy on disk on this volume. It reuses the BitLocker probe's way of making a volume
  (scripts/bitlocker-probe.ps1, d4-encryption-verification.md section 7.6): the feature's install in
  a job of its own, diskpart, Enable-BitLocker with a password protector, without the probe's
  readers and states.
  Actions (-State names the state file, in RUNNER_TEMP):
    Mount: on Windows Server without BitLocker, Install-WindowsFeature BitLocker (no restart); a
      2 GB VHDX in RUNNER_TEMP (the runner's D:), NTFS, with a free drive letter; BitLocker on, used
      space only, with a password protector random per run (masked in the log, held in memory,
      never printed or written); a wait until gate_probe (src-tauri/examples, the app's own reader,
      8aa) reads the drive as on; a second VHDX of 1 GB, NTFS, without BitLocker or a drive letter
      (for LM28); the first mounted at %LOCALAPPDATA%\app.uniiverse.desktop (Add-PartitionAccessPath)
      beside its letter, <letter>:\tmp made for the launches' TEMP and TMP; then the state file: the
      letter, the mounted folder and that TEMP (native-check-local.mjs, diskPassState), and the
      VHDX files for the cleanup.
    RemovePath: the mounted folder's access path removed: the app's folder is then a plain, empty
      folder on C:, as on a PC whose app folder is not encrypted (local mode B).
    AddPath: that plain folder removed, an empty folder of the same name made, and the access path
      added back to it (LM27's way back).
    Suspend: BitLocker suspended on the volume (Suspend-BitLocker; manage-bde -protectors -disable if
      it fails), and a wait until gate_probe reads the drive as suspended (LM25, LM26).
    Resume: BitLocker resumed on it (Resume-BitLocker; manage-bde -protectors -enable if it fails),
      and a wait until gate_probe reads it as on, the gate confirming it.
    MountSecond: the second VHDX mounted at <letter>:\tmp, the launches' TEMP, emptied first: TEMP is
      then on a volume without BitLocker or a drive letter (LM28's third case).
    UnmountSecond: its access path removed, and <letter>:\tmp left a plain, empty folder.
    Cleanup: the second VHDX's access path and the first's removed, both VHDX files detached and
      deleted, the work folder and the state file removed; whatever it could not do is said, and it
      never fails the job.
  It prints states, counts and booleans: never the password, a volume GUID, a key protector's ID or
  a path that names the account. Windows PowerShell 5.1.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [ValidateSet('Mount', 'RemovePath', 'AddPath', 'Suspend', 'Resume', 'MountSecond', 'UnmountSecond', 'Cleanup')] [string] $Action,
  [Parameter(Mandatory = $true)] [string] $State,
  [string] $GateProbe = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# The release shell's identifier (tauri.conf.json): the folder the disk pass mounts at.
$Identifier = 'app.uniiverse.desktop'
$script:Secrets = New-Object 'System.Collections.Generic.List[string]'
if (-not $GateProbe) { $GateProbe = Join-Path $PSScriptRoot '..\src-tauri\target\debug\examples\gate_probe.exe' }

# --- Text: nothing secret, no volume GUID ---------------------------------------------------------

function Hide([string] $Text) {
  if (-not $Text) { return $Text }
  foreach ($secret in $script:Secrets) {
    if ($secret -and $secret.Length -ge 3) { $Text = $Text -replace [regex]::Escape($secret), '<hidden>' }
  }
  $Text = $Text -replace '\{?[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}?', '<guid>'
  $Text = $Text -replace '\d{6}(-\d{6}){7}', '<recovery password>'
  if ($env:USERNAME -and $env:USERNAME.Length -ge 3) { $Text = $Text -replace [regex]::Escape($env:USERNAME), '<account>' }
  return $Text
}

function Fail($Problem) {
  $e = $Problem
  if ($e -is [System.Management.Automation.ErrorRecord]) { $e = $e.Exception }
  while ($e -is [System.Management.Automation.MethodInvocationException] -and $e.InnerException) { $e = $e.InnerException }
  $text = ([string]$e.Message -replace '\s+', ' ').Trim()
  if ($text.Length -gt 240) { $text = $text.Substring(0, 240) + '...' }
  return Hide ('{0}: {1}' -f $e.GetType().Name, $text)
}

# A password random per run, masked in the log before anything could print it; never written.
function New-Password {
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $plain = 'Aa1!' + [Convert]::ToBase64String($bytes)
  $script:Secrets.Add($plain)
  Write-Host "::add-mask::$plain"
  return $plain
}

# A native command's output and exit code; its standard error never stops the script.
function Invoke-Native([string] $File, [string[]] $Arguments) {
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = @(& $File @Arguments 2>&1 | ForEach-Object { [string]$_ })
    return @{ Code = $LASTEXITCODE; Lines = $lines }
  } finally { $ErrorActionPreference = $saved }
}

function Say([string] $Text) {
  Write-Host ('disk pass: ' + (Hide $Text))
}

# --- The state file ----------------------------------------------------------------------------------

# The mounted folder: %LOCALAPPDATA%\<identifier>, exactly.
function Get-MountFolder {
  if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA is not set' }
  return (Join-Path $env:LOCALAPPDATA $Identifier)
}

# UTF-8 without a byte order mark, which JSON.parse would refuse.
function Write-State($Value) {
  [IO.File]::WriteAllText($State, (ConvertTo-Json -InputObject $Value -Depth 4), (New-Object Text.UTF8Encoding $false))
}

function Read-State {
  if (-not (Test-Path -LiteralPath $State)) { throw 'no state file: the Mount action did not finish' }
  $value = Get-Content -LiteralPath $State -Raw | ConvertFrom-Json
  if ([string]$value.letter -notmatch '^[D-Z]$') { throw 'the state file''s drive letter is not one of D to Z' }
  if ([string]$value.mount -ne (Get-MountFolder)) { throw 'the state file''s mounted folder is not %LOCALAPPDATA%\' + $Identifier }
  return $value
}

# --- The volume --------------------------------------------------------------------------------------

function Get-FreeLetter {
  $used = @([IO.DriveInfo]::GetDrives() | ForEach-Object { $_.Name.Substring(0, 1).ToUpper() })
  foreach ($candidate in @('Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y')) { if ($used -notcontains $candidate) { return $candidate } }
  throw 'no free drive letter'
}

# diskpart with a script of its own; the exit code and its error lines, hidden.
function Invoke-Diskpart([string] $Work, [string] $Name, [string[]] $Lines) {
  $file = Join-Path $Work ($Name + '.txt')
  Set-Content -LiteralPath $file -Encoding ASCII -Value $Lines
  $run = Invoke-Native 'diskpart.exe' @('/s', $file)
  if ($run.Code -ne 0) { throw ('diskpart {0}: exit {1}: {2}' -f $Name, $run.Code, (Hide (@($run.Lines | Where-Object { $_ -match 'error' }) -join ' '))) }
}

# The feature, where Windows Server lacks it: in a job of its own, within 8 minutes, no restart (the
# probe's Install-BitLockerFeature). Where Get-WindowsFeature does not exist (a client Windows), the
# BitLocker cmdlets are expected to be there already.
function Install-Feature {
  $feature = $null
  try { $feature = Get-WindowsFeature -Name BitLocker -ErrorAction Stop } catch { return 'no Get-WindowsFeature here (' + (Fail $_) + ')' }
  if ($feature.InstallState -eq 'Installed') { return 'the BitLocker feature was installed already' }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $job = Start-Job -ScriptBlock { Install-WindowsFeature -Name 'BitLocker' -IncludeManagementTools -ErrorAction Stop }
  try {
    $null = Wait-Job -Job $job -Timeout 480
    if ($job.State -ne 'Completed') { throw ('the BitLocker feature''s install did not finish within 480 s (state {0})' -f $job.State) }
    $x = Receive-Job -Job $job -ErrorAction Stop
    return ('the BitLocker feature installed in {0} s: success {1}, restart needed {2}' -f [math]::Round($watch.Elapsed.TotalSeconds), $x.Success, $x.RestartNeeded)
  } finally {
    try { Remove-Job -Job $job -Force -ErrorAction Stop } catch { }
  }
}

# gate_probe on one drive: its class and the gate's decision for it, or $null when it gave none.
function Read-Gate([string] $Letter) {
  $run = Invoke-Native $GateProbe @($Letter)
  if ($run.Code -ne 0) { return $null }
  $line = [string]($run.Lines | Where-Object { $_ -match '^\{' } | Select-Object -Last 1)
  if (-not $line) { return $null }
  try { return ($line | ConvertFrom-Json) } catch { return $null }
}

# Until gate_probe reads the drive as on and the gate confirms it, $Seconds at most: the seconds it took.
function Wait-GateOn([string] $Letter, [int] $Seconds) {
  if (-not (Test-Path -LiteralPath $GateProbe)) { throw 'gate_probe.exe is not built (the shell tests'' cargo test builds it, src-tauri\examples)' }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $last = 'no reading'
  while ($watch.Elapsed.TotalSeconds -lt $Seconds) {
    $reading = Read-Gate $Letter
    if ($reading) {
      $last = 'class {0}, confirmed {1}' -f $reading.class, $reading.gate.confirmed
      if ($reading.class -eq 'on' -and $reading.gate.confirmed -eq $true) { return [math]::Round($watch.Elapsed.TotalSeconds) }
    }
    Start-Sleep -Seconds 2
  }
  throw ('gate_probe did not read the drive as on within {0} s (last: {1})' -f $Seconds, $last)
}

# Until gate_probe reads the drive's class as $Class, $Seconds at most: the seconds it took.
function Wait-GateClass([string] $Letter, [string] $Class, [int] $Seconds) {
  if (-not (Test-Path -LiteralPath $GateProbe)) { throw 'gate_probe.exe is not built (the shell tests'' cargo test builds it, src-tauri\examples)' }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $last = 'no reading'
  while ($watch.Elapsed.TotalSeconds -lt $Seconds) {
    $reading = Read-Gate $Letter
    if ($reading) {
      $last = 'class {0}, confirmed {1}' -f $reading.class, $reading.gate.confirmed
      if ($reading.class -eq $Class) { return [math]::Round($watch.Elapsed.TotalSeconds) }
    }
    Start-Sleep -Seconds 2
  }
  throw ('gate_probe did not read the drive as {0} within {1} s (last: {2})' -f $Class, $Seconds, $last)
}

# Whether the folder is a mount point (a reparse point, as a mounted folder is).
function Test-Mounted([string] $Folder) {
  if (-not (Test-Path -LiteralPath $Folder)) { return $false }
  return [bool]((Get-Item -LiteralPath $Folder -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)
}

function Add-AccessPath([string] $Letter, [string] $Folder) {
  Get-Partition -DriveLetter $Letter | Add-PartitionAccessPath -AccessPath ($Folder.TrimEnd('\') + '\')
  if (-not (Test-Mounted $Folder)) { throw 'the access path was added, but the folder is not a mount point' }
}

function Remove-AccessPath([string] $Letter, [string] $Folder) {
  Get-Partition -DriveLetter $Letter | Remove-PartitionAccessPath -AccessPath ($Folder.TrimEnd('\') + '\')
  if (Test-Mounted $Folder) { throw 'the access path was removed, but the folder is still a mount point' }
}

# The second VHDX's partition: the one volume labelled diskpass2 (it has no drive letter).
function Get-SecondPartition {
  $volumes = @(Get-Volume | Where-Object { $_.FileSystemLabel -eq 'diskpass2' })
  if ($volumes.Count -ne 1) { throw ('{0} volume(s) labelled diskpass2, not one' -f $volumes.Count) }
  return ($volumes[0] | Get-Partition)
}

# --- The actions -------------------------------------------------------------------------------------

function Invoke-Mount {
  $mount = Get-MountFolder
  $work = Join-Path $(if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }) 'disk-pass'
  New-Item -ItemType Directory -Path $work -Force | Out-Null
  $letter = Get-FreeLetter
  $first = Join-Path $work 'app-folder.vhdx'
  $second = Join-Path $work 'second.vhdx'
  # The cleanup reads the files from the state, so it is written before either exists.
  $value = [ordered]@{ letter = $letter; mount = $mount; temp = "${letter}:\tmp"; vhdx = $first; second = [ordered]@{ vhdx = $second; letter = $null } }
  Write-State $value
  Say (Install-Feature)

  Invoke-Diskpart $work 'create' @(
    ('create vdisk file="{0}" maximum=2048 type=expandable' -f $first),
    'attach vdisk',
    'create partition primary',
    'format fs=ntfs quick label=diskpass',
    'remove all noerr',
    ('assign letter={0}' -f $letter)
  )
  if (-not (Test-Path -LiteralPath "${letter}:\")) { throw 'the volume has no drive letter after diskpart' }
  Say 'a 2 GB VHDX, NTFS, with a drive letter of its own'

  $secure = ConvertTo-SecureString -String (New-Password) -AsPlainText -Force
  # Its warnings may name the new key protector: not printed.
  $null = Enable-BitLocker -MountPoint "${letter}:" -EncryptionMethod XtsAes128 -UsedSpaceOnly -PasswordProtector -Password $secure -ErrorAction Stop -WarningAction SilentlyContinue
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ([string](Get-BitLockerVolume -MountPoint "${letter}:").VolumeStatus -ne 'FullyEncrypted') {
    if ($watch.Elapsed.TotalSeconds -gt 120) { throw ('BitLocker was not fully on within 120 s (status {0})' -f (Get-BitLockerVolume -MountPoint "${letter}:").VolumeStatus) }
    Start-Sleep -Seconds 2
  }
  Say ('BitLocker on, used space only, with a password protector: fully encrypted after {0} s' -f [math]::Round($watch.Elapsed.TotalSeconds))
  Say ('gate_probe read the drive as on, the gate confirming it, after {0} s' -f (Wait-GateOn $letter 120))

  Invoke-Diskpart $work 'second' @(
    ('create vdisk file="{0}" maximum=1024 type=expandable' -f $second),
    'attach vdisk',
    'create partition primary',
    'format fs=ntfs quick label=diskpass2',
    'remove all noerr'
  )
  Say 'a second VHDX of 1 GB, NTFS, without BitLocker or a drive letter (LM28)'

  # The app's folder: what the earlier native checks left there goes first (CI only), then the volume is mounted over it.
  if (Test-Path -LiteralPath $mount) {
    if (Test-Mounted $mount) { throw 'the app''s folder is a mount point already' }
    Remove-Item -LiteralPath $mount -Recurse -Force
  }
  New-Item -ItemType Directory -Path $mount -Force | Out-Null
  Add-AccessPath $letter $mount
  New-Item -ItemType Directory -Path "${letter}:\tmp" -Force | Out-Null
  Say 'the volume mounted at the app''s folder, beside its letter; its \tmp made for the launches'' TEMP and TMP'
  if ($env:GITHUB_STEP_SUMMARY) {
    '- Disk pass: a BitLocker volume (2 GB VHDX, used space only, a password protector random per run) mounted at the app''s folder; gate_probe read it as on' >> $env:GITHUB_STEP_SUMMARY
  }
}

function Invoke-RemovePath {
  $value = Read-State
  Remove-AccessPath $value.letter $value.mount
  Say ('the access path removed: the app''s folder is a plain folder on {0}' -f $env:SystemDrive)
}

function Invoke-AddPath {
  $value = Read-State
  if (Test-Mounted $value.mount) { throw 'the app''s folder is still a mount point' }
  if (Test-Path -LiteralPath $value.mount) { Remove-Item -LiteralPath $value.mount -Recurse -Force }
  New-Item -ItemType Directory -Path $value.mount -Force | Out-Null
  Add-AccessPath $value.letter $value.mount
  Say 'the plain folder removed, and the access path added back to an empty folder of the same name'
}

function Invoke-Suspend {
  $value = Read-State
  $how = 'Suspend-BitLocker'
  try {
    $null = Suspend-BitLocker -MountPoint "$($value.letter):" -ErrorAction Stop -WarningAction SilentlyContinue
  } catch {
    $how = 'manage-bde -protectors -disable, Suspend-BitLocker having failed (' + (Fail $_) + ')'
    $run = Invoke-Native 'manage-bde.exe' @('-protectors', '-disable', "$($value.letter):")
    if ($run.Code -ne 0) { throw ('manage-bde -protectors -disable: exit {0}' -f $run.Code) }
  }
  Say ('BitLocker suspended on the volume ({0}): gate_probe read the drive as suspended after {1} s' -f $how, (Wait-GateClass $value.letter 'suspended' 60))
}

function Invoke-Resume {
  $value = Read-State
  $how = 'Resume-BitLocker'
  try {
    $null = Resume-BitLocker -MountPoint "$($value.letter):" -ErrorAction Stop -WarningAction SilentlyContinue
  } catch {
    $how = 'manage-bde -protectors -enable, Resume-BitLocker having failed (' + (Fail $_) + ')'
    $run = Invoke-Native 'manage-bde.exe' @('-protectors', '-enable', "$($value.letter):")
    if ($run.Code -ne 0) { throw ('manage-bde -protectors -enable: exit {0}' -f $run.Code) }
  }
  Say ('BitLocker resumed on the volume ({0}): gate_probe read the drive as on, the gate confirming it, after {1} s' -f $how, (Wait-GateOn $value.letter 120))
}

function Invoke-MountSecond {
  $value = Read-State
  $folder = "$($value.letter):\tmp"
  if (Test-Mounted $folder) { throw 'the launches'' TEMP is a mount point already' }
  if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force }
  New-Item -ItemType Directory -Path $folder -Force | Out-Null
  Get-SecondPartition | Add-PartitionAccessPath -AccessPath ($folder + '\')
  if (-not (Test-Mounted $folder)) { throw 'the access path was added, but the launches'' TEMP is not a mount point' }
  Say 'the second VHDX mounted at the launches'' TEMP: a volume without BitLocker or a drive letter'
}

function Invoke-UnmountSecond {
  $value = Read-State
  $folder = "$($value.letter):\tmp"
  if (Test-Mounted $folder) { Get-SecondPartition | Remove-PartitionAccessPath -AccessPath ($folder + '\') }
  if (Test-Mounted $folder) { throw 'the access path was removed, but the launches'' TEMP is still a mount point' }
  if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force }
  New-Item -ItemType Directory -Path $folder -Force | Out-Null
  Say 'the second VHDX''s access path removed: the launches'' TEMP is a plain, empty folder on the volume again'
}

# Best effort: each part's outcome is said, and the job goes on whatever it was.
function Invoke-Cleanup {
  if (-not (Test-Path -LiteralPath $State)) {
    Say 'nothing to clean up: no state file'
    return
  }
  $value = $null
  try { $value = Get-Content -LiteralPath $State -Raw | ConvertFrom-Json } catch { Say ('the state file could not be read: ' + (Fail $_)); return }
  $mount = Get-MountFolder
  if ([string]$value.letter -match '^[D-Z]$' -and (Test-Mounted "$($value.letter):\tmp")) {
    try {
      Get-SecondPartition | Remove-PartitionAccessPath -AccessPath "$($value.letter):\tmp\"
      Say 'the second VHDX''s access path removed'
    } catch { Say ('the second VHDX''s access path was not removed: ' + (Fail $_)) }
  }
  if ([string]$value.letter -match '^[D-Z]$' -and (Test-Mounted $mount)) {
    try { Remove-AccessPath $value.letter $mount; Say 'the access path removed' } catch { Say ('the access path was not removed: ' + (Fail $_)) }
  }
  $detached = 0
  $deleted = 0
  $files = @([string]$value.vhdx, [string]$value.second.vhdx) | Where-Object { $_ }
  foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath $file)) { continue }
    $work = Split-Path -Parent $file
    try {
      Invoke-Diskpart $work 'detach' @(('select vdisk file="{0}"' -f $file), 'detach vdisk')
      $detached += 1
    } catch { Say ('a VHDX was not detached: ' + (Fail $_)) }
    try { Remove-Item -LiteralPath $file -Force; $deleted += 1 } catch { Say ('a VHDX was not deleted: ' + (Fail $_)) }
  }
  Say ('{0} VHDX file(s) detached, {1} deleted, of {2}' -f $detached, $deleted, $files.Count)
  foreach ($path in @((Split-Path -Parent ([string]$value.vhdx)), $State)) {
    if ($path -and (Test-Path -LiteralPath $path)) {
      try { Remove-Item -LiteralPath $path -Recurse -Force } catch { Say ('a work file was not removed: ' + (Fail $_)) }
    }
  }
}

if ($env:GITHUB_ACTIONS -ne 'true') {
  Write-Host 'disk pass: refused: it runs in GitHub Actions only (it mounts a volume over the app''s data folder, and removes what is there first)'
  exit 2
}
try {
  switch ($Action) {
    'Mount' { Invoke-Mount }
    'RemovePath' { Invoke-RemovePath }
    'AddPath' { Invoke-AddPath }
    'Suspend' { Invoke-Suspend }
    'Resume' { Invoke-Resume }
    'MountSecond' { Invoke-MountSecond }
    'UnmountSecond' { Invoke-UnmountSecond }
    'Cleanup' { Invoke-Cleanup }
  }
} catch {
  Write-Host ('disk pass: {0} failed: {1}' -f $Action, (Fail $_))
  if ($Action -ne 'Cleanup') { exit 1 }
}
exit 0
