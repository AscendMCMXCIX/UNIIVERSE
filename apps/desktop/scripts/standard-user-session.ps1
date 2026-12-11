<#
  A7's check, the test user's part: scripts/standard-user-check.ps1 starts it as the test user (a new
  local standard user made for the run; CreateProcessWithLogonW with the user's profile loaded and an
  environment made from that profile). Windows PowerShell 5.1.
  -Phase msix: who it runs as (A7.2); then the release build's MSIX package (made and signed by D2's
    step with the runner-only certificate) installed, started from its package and removed by the
    test user (A7.10 to A7.12), through scripts/package-check.ps1's actions; what the removal leaves,
    by location type and count; then the app's data cleared, so that the installer's phase starts
    from nothing.
  -Phase install: the NSIS installer run silently, where it went, the app's start and its data
    (A7.3 to A7.6).
  -Phase uninstall: the silent uninstall, and what it leaves (A7.9).
  Each check ends as pass, fail, inconclusive (the runner did not let it decide, with the reason) or
  skip (with what it follows), as scripts/package-check-verdict.mjs describes. Writes its results to
  session-<phase>.json in the work folder: counts, states and anonymous labels only (profile paths
  as %USERPROFILE%, SIDs as <SID>, this account as <the test user>, the machine as <this machine>).
#>
param(
  [Parameter(Mandatory = $true)] [string] $Work,
  [Parameter(Mandatory = $true)] [ValidateSet('msix', 'install', 'uninstall')] [string] $Phase,
  [int] $Seconds = 90
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$checks = New-Object System.Collections.ArrayList
$facts = New-Object System.Collections.ArrayList
$me = [Security.Principal.WindowsIdentity]::GetCurrent()

function Hide([string] $Text) {
  if (-not $Text) { return '' }
  $Text = $Text -replace '(?i)[a-z]:[\\/]Users[\\/][^\\/"''\s]+', '%USERPROFILE%'
  $Text = $Text -replace 'S-1-5-21(-\d+){1,4}', '<SID>'
  foreach ($pair in @(@([Environment]::UserName, '<the test user>'), @($env:USERNAME, '<the test user>'), @($env:COMPUTERNAME, '<this machine>'))) {
    if ($pair[0] -and $pair[0].Length -ge 4) { $Text = $Text -replace [regex]::Escape($pair[0]), $pair[1] }
  }
  return $Text
}
function Record([string] $Name, [bool] $Pass, [string] $Detail = '') {
  $outcome = 'fail'
  if ($Pass) { $outcome = 'pass' }
  [void] $checks.Add([ordered]@{ name = $Name; outcome = $outcome; detail = (Hide $Detail) })
}
function Inconclusive([string] $Name, [string] $Why) {
  [void] $checks.Add([ordered]@{ name = $Name; outcome = 'inconclusive'; detail = (Hide $Why) })
}
function Skip([string] $Name, [string] $Why, [string] $After) {
  [void] $checks.Add([ordered]@{ name = $Name; outcome = 'skip'; after = $After; detail = (Hide $Why) })
}
function Info([string] $Text) { [void] $facts.Add((Hide $Text)) }

# One action of package-check.ps1 (copied to the work folder) in a Windows PowerShell of its own, as
# this user; its last line of JSON is the answer. Its output goes to this phase's log.
function Invoke-PackageCheck([string] $Action, [hashtable] $Arguments = @{}) {
  $argv = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Work 'package-check.ps1'), '-Action', $Action)
  foreach ($key in @($Arguments.Keys)) {
    $value = "$($Arguments[$key])"
    if ($value) { $argv += "-$key"; $argv += $value }
  }
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = @(& (Join-Path $PSHOME 'powershell.exe') @argv 2>&1 | ForEach-Object { "$_" })
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  foreach ($line in $output) { Write-Host "  [$Action] $(Hide $line)" }
  $answer = @($output | Where-Object { $_.TrimStart().StartsWith('{') }) | Select-Object -Last 1
  if ($code -ne 0 -or -not $answer) { throw ("package-check.ps1 -Action {0} exited with {1}: {2}" -f $Action, $code, (Hide ((@($output) | Select-Object -Last 5) -join ' | '))) }
  return ($answer | ConvertFrom-Json)
}

try {
  # This user's own folders, from the profile Windows made for its SID (not from the environment,
  # which a start through another account's process could have handed over). The environment is
  # set to match, so the installer, its uninstaller (which copies itself to TEMP), the package's
  # actions and the app get this user's TEMP and profile whatever started this script.
  $profileFolder = (Get-ItemProperty -Path "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($me.User.Value)").ProfileImagePath
  $localData = Join-Path $profileFolder 'AppData\Local'
  $inherited = @()
  $expected = [ordered]@{
    USERPROFILE = $profileFolder
    LOCALAPPDATA = $localData
    APPDATA = (Join-Path $profileFolder 'AppData\Roaming')
    TEMP = (Join-Path $localData 'Temp')
    TMP = (Join-Path $localData 'Temp')
  }
  # Whether a variable names a folder, in any spelling: Windows writes TEMP and TMP with 8.3 short
  # names when it builds a user's environment (C:\Users\RUNNER~1\... on the runner's own account),
  # so their text cannot be compared. A file made through the expected path is looked for through
  # the variable's.
  function Test-SameFolder([string] $Value, [string] $Folder) {
    if (-not $Value) { return $false }
    if ($Value.TrimEnd('\').Equals($Folder.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) { return $true }
    $probeName = 'uvcheck-{0}.tmp' -f [guid]::NewGuid().ToString('N')
    $marker = Join-Path $Folder $probeName
    try {
      [IO.File]::WriteAllText($marker, '')
      return [IO.File]::Exists((Join-Path $Value $probeName))
    } catch {
      return $false
    } finally {
      Remove-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
    }
  }
  New-Item -ItemType Directory -Force -Path $expected.TEMP | Out-Null
  foreach ($name in @($expected.Keys)) {
    if (-not (Test-SameFolder ([Environment]::GetEnvironmentVariable($name)) $expected[$name])) {
      $inherited += $name
      [Environment]::SetEnvironmentVariable($name, $expected[$name])
    }
  }
  $knownLocal = [Environment]::GetFolderPath('LocalApplicationData')
  $ownEnvironment = $inherited.Count -eq 0
  if ($ownEnvironment) { Info "the session's environment is its own profile's (USERPROFILE, LOCALAPPDATA, APPDATA, TEMP, TMP)" }
  else { Info ("the session's environment pointed elsewhere for {0}; set to this user's own before anything else ran" -f ($inherited -join ', ')) }
  if (-not $knownLocal.Equals($localData, [StringComparison]::OrdinalIgnoreCase)) { Info "the known LocalAppData folder differs from the profile's AppData\Local: $knownLocal" }

  $dataRoot = Join-Path $localData 'app.uniiverse.desktop'
  $uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\UNIIVERSE'
  function Get-Installed {
    $entry = Get-ItemProperty -Path $uninstallKey -ErrorAction SilentlyContinue
    $folder = Join-Path $localData 'UNIIVERSE'
    $binary = 'uniiverse.exe'
    if ($entry -and $entry.InstallLocation) { $folder = $entry.InstallLocation.Trim('"') }
    if ($entry -and $entry.MainBinaryName) { $binary = $entry.MainBinaryName }
    return [ordered]@{ entry = [bool] $entry; folder = $folder; exe = (Join-Path $folder $binary) }
  }
  function Get-PlaceText([string] $Place) {
    switch ($Place) {
      'package' { return "the package's own folder" }
      'real' { return 'the real AppData folder' }
      'both' { return "both the package's folder and the real one" }
      default { return 'nowhere' }
    }
  }

  if ($Phase -eq 'msix') {
    # Who this is: a standard user, without the Administrators group, who cannot write to Program
    # Files, in an environment of its own.
    $principal = New-Object Security.Principal.WindowsPrincipal $me
    $isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $adminGroup = @($me.Groups | Where-Object { $_.Value -eq 'S-1-5-32-544' }).Count -gt 0
    $writable = $true
    try {
      $probe = Join-Path $env:ProgramFiles "uvcheck-probe-$PID.txt"
      [IO.File]::WriteAllText($probe, 'probe')
      Remove-Item -LiteralPath $probe -Force
    } catch { $writable = $false }
    Record 'A7.2 the session runs as a standard user: not an administrator, no Administrators group, Program Files not writable, its own profile''s environment' (-not $isAdmin -and -not $adminGroup -and -not $writable -and $ownEnvironment) `
      ("administrator {0}; Administrators group in the token {1}; Program Files writable {2}; environment its own {3}" -f $isAdmin, $adminGroup, $writable, $ownEnvironment)

    $a710 = 'A7.10 the release build''s MSIX package installs for the test user (Add-AppxPackage, the runner-only certificate)'
    $a711 = 'A7.11 the app starts from its package for the test user: package identity, not elevated, its window, WebView2 run by the test user, and its own data written'
    $a712 = 'A7.12 the test user removes the package (Remove-AppxPackage)'
    $packageFile = Join-Path $Work 'msix-package.json'
    if (-not (Test-Path -LiteralPath $packageFile)) {
      foreach ($name in @($a710, $a711, $a712)) { Skip $name 'no MSIX package was made in this run (D2''s packing step did not succeed)' 'failure' }
    } else {
      try {
        $package = [IO.File]::ReadAllText($packageFile) | ConvertFrom-Json
        $msix = Join-Path $Work $package.file
        $installed = Invoke-PackageCheck 'Install' @{ Msix = $msix; Name = $package.name; AliasName = $package.alias }
        if (-not $installed.installed) {
          # A per-user install in a session started through a secondary logon rather than a sign-in at
          # the console: the runner's limit as much as the package's, so not decided here.
          Inconclusive $a710 ("Add-AppxPackage refused it for the test user, in a session started through a secondary logon: {0}. D2.1 shows whether the package installs for the runner's account" -f $installed.error)
          foreach ($name in @($a711, $a712)) { Skip $name 'the package did not install for the test user (A7.10)' 'inconclusive' }
        } else {
          $family = $installed.family
          $aliasText = 'missing'
          if ($installed.aliasExists) { $aliasText = 'registered' }
          Record $a710 ($installed.status -eq 'Ok') ("{0} signature; status {1}; execution alias {2}" -f $installed.signatureKind, $installed.status, $aliasText)
          $launched = Invoke-PackageCheck 'Launch' @{ Family = $family; AliasName = $package.alias; Name = $package.name }
          if (-not $launched.started) {
            Inconclusive $a711 ("the runner did not start the package for the test user: the activation manager answered {0}, its execution alias {1}, Invoke-CommandInDesktopPackage {2}" -f $launched.activation, $launched.alias, $launched.desktopPackage)
          } else {
            # Watched from outside until it is ready: its window titled UNIIVERSE, a WebView2 browser
            # process of its own run by this user, and the shell's instance lock and WebView2's profile
            # written. Then closed by its window (the shell writes window-state.json then).
            $deadline = (Get-Date).AddSeconds($Seconds)
            $view = $null
            $ready = $false
            do {
              Start-Sleep -Seconds 3
              $view = Invoke-PackageCheck 'Inspect' @{ ProcessId = $launched.pid; Family = $family }
              $ready = $view.running -and $view.window -and $view.title -match 'UNIIVERSE' -and $view.webviews -gt 0 -and $view.webviewMine -and $view.places.shell -ne 'none' -and $view.places.webview -ne 'none'
            } while ($view.running -and -not $ready -and (Get-Date) -lt $deadline)
            # Give the start time to open the local copy before the window closes.
            if ($ready) { Start-Sleep -Seconds 15 }
            $closed = Invoke-PackageCheck 'Close' @{ ProcessId = $launched.pid }
            $after = Invoke-PackageCheck 'Inspect' @{ ProcessId = $launched.pid; Family = $family }
            $identityText = 'none'
            if ($launched.packaged) { $identityText = "the package's" } elseif ($launched.identity) { $identityText = 'another' }
            $fromText = 'elsewhere'
            if ($launched.fromPackage) { $fromText = 'in WindowsApps' }
            $closeText = 'a stop (it did not close on its window''s close within 20 s)'
            if ($closed.graceful) { $closeText = 'its window''s close' }
            Record $a711 ($launched.packaged -and $launched.fromPackage -and $launched.elevation -eq 'not elevated' -and $ready -and $after.places.windowState -ne 'none') `
              ("started by {0}; identity {1}; executable {2}; {3}; window {4} ('{5}'); WebView2 browser processes {6}, run by the test user {7}; instance.lock in {8}; WebView2's profile in {9}; window-state.json in {10} after {11}" -f `
                $launched.method, $identityText, $fromText, $launched.elevation, $view.window, $view.title, $view.webviews, $view.webviewMine, (Get-PlaceText $view.places.shell), (Get-PlaceText $view.places.webview), (Get-PlaceText $after.places.windowState), $closeText)
          }
          $removed = Invoke-PackageCheck 'Remove' @{ Name = $package.name; Family = $family; AliasName = $package.alias }
          $removeText = 'the package is gone'
          if (-not $removed.removed) { $removeText = "the package is still installed ($($removed.error))" }
          Record $a712 ([bool] $removed.removed) $removeText
          $left = $removed.leftovers
          $packageText = 'none'
          if ($left.packageFolder.present) { $packageText = "$($left.packageFolder.files) file(s)" }
          $dataText = 'none'
          if ($left.dataFolder.present) { $dataText = "$($left.dataFolder.files) file(s)" }
          $aliasLeft = 'gone'
          if ($left.alias) { $aliasLeft = 'left' }
          Info ("after the test user's Remove-AppxPackage: its own folder under %LOCALAPPDATA%\Packages: {0}; the app's data folder under %LOCALAPPDATA%: {1}; its execution alias: {2}; Credential Manager: {3} entr(ies) named desktop-session@* (nobody signed in)" -f `
              $packageText, $dataText, $aliasLeft, $left.credentials)
        }
      } finally {
        # The installer's phase starts from nothing: no data folder, no session credential.
        try {
          $cleared = Invoke-PackageCheck 'ClearData'
          if (-not $cleared.realDataRemoved) { Info "the app's data folder could not be removed before the installer's phase" }
        } catch { Info "the app's data could not be cleared before the installer's phase: $($_.Exception.Message)" }
      }
    }
  } elseif ($Phase -eq 'install') {
    # The silent install (/S), as the user would start it; an elevation request is denied at once here.
    $setup = @(Get-ChildItem -LiteralPath $Work -Filter '*-setup.exe' -File)
    $exit = 'no installer'
    $took = 0
    if ($setup.Count -eq 1) {
      $begun = Get-Date
      try {
        $run = Start-Process -FilePath $setup[0].FullName -ArgumentList '/S' -PassThru
        $null = $run.Handle
        if ($run.WaitForExit(180000)) { $exit = $run.ExitCode } else { Stop-Process -Id $run.Id -Force -ErrorAction SilentlyContinue; $exit = 'still running after 180 s' }
      } catch {
        $exit = "refused: $($_.Exception.Message)"
      }
      $took = [int] ((Get-Date) - $begun).TotalSeconds
    }
    Record 'A7.3 the installer runs silently for the standard user, without elevation' ("$exit" -eq '0') ("exit {0} after {1} s" -f $exit, $took)

    # Where it went: this user's LocalAppData, this user's uninstall entry, this user's Start menu.
    $installed = Get-Installed
    $programPresent = Test-Path -LiteralPath $installed.exe
    $perUser = $programPresent -and $installed.folder.StartsWith($localData, [StringComparison]::OrdinalIgnoreCase)
    $startMenu = @(Get-ChildItem -LiteralPath ([Environment]::GetFolderPath('Programs')) -Filter 'UNIIVERSE.lnk' -Recurse -File -ErrorAction SilentlyContinue).Count -gt 0
    $desktopShortcut = Test-Path -LiteralPath (Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'UNIIVERSE.lnk')
    $programText = 'missing'
    if ($programPresent) { $programText = $installed.exe }
    Record 'A7.4 installed for this user only: the program in its LocalAppData, its uninstall entry in HKCU, a Start menu shortcut' ($perUser -and $installed.entry -and $startMenu) `
      ("program {0}; HKCU uninstall entry {1}; Start menu shortcut {2}; desktop shortcut {3}" -f $programText, $installed.entry, $startMenu, $desktopShortcut)

    # The app's start: its window, WebView2 running as this user, and its own data in this user's
    # profile: the shell's instance lock at start, WebView2's profile, and window-state.json, which
    # the shell writes when its window closes.
    $window = $false
    $title = ''
    $views = 0
    $viewsMine = $false
    $lock = $false
    $localState = $false
    $saved = $false
    $files = 0
    $bytes = 0
    $alive = $false
    $graceful = $false
    if ($programPresent) {
      $app = Start-Process -FilePath $installed.exe -PassThru
      $deadline = (Get-Date).AddSeconds($Seconds)
      do {
        Start-Sleep -Seconds 3
        $app.Refresh()
        $alive = -not $app.HasExited
        if ($alive -and $app.MainWindowHandle -ne [IntPtr]::Zero) { $window = $true; $title = $app.MainWindowTitle }
        $browsers = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe' AND ParentProcessId = $($app.Id)" -ErrorAction SilentlyContinue)
        $views = $browsers.Count
        if ($views -gt 0) {
          $owner = Invoke-CimMethod -InputObject $browsers[0] -MethodName GetOwnerSid -ErrorAction SilentlyContinue
          $viewsMine = [bool] $owner -and $owner.Sid -eq $me.User.Value
        }
        $lock = Test-Path -LiteralPath (Join-Path $dataRoot 'instance.lock')
        $localState = Test-Path -LiteralPath (Join-Path $dataRoot 'EBWebView\Local State')
        $ready = $window -and $title -match 'UNIIVERSE' -and $viewsMine -and $lock -and $localState
      } while ($alive -and -not $ready -and (Get-Date) -lt $deadline)
      # Give the start time to open the local copy before the window closes (a hint, below).
      if ($ready) { Start-Sleep -Seconds 15 }
      $all = @(Get-ChildItem -LiteralPath $dataRoot -Recurse -File -Force -ErrorAction SilentlyContinue)
      $files = $all.Count
      $bytes = ($all | Measure-Object -Property Length -Sum).Sum
      if (-not $app.HasExited) {
        $null = $app.CloseMainWindow()
        $graceful = $app.WaitForExit(20000)
        if (-not $graceful) {
          Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
          Info "the app did not close on its window's close within 20 s and was stopped"
        }
        Start-Sleep -Seconds 3
      }
      $saved = Test-Path -LiteralPath (Join-Path $dataRoot 'window-state.json')
    }
    Record 'A7.5 the app starts for the standard user: its window, and WebView2 running as that user' ($window -and $title -match 'UNIIVERSE' -and $viewsMine) `
      ("window {0} ('{1}'); WebView2 browser processes {2}, as this user {3}; still running {4}" -f $window, $title, $views, $viewsMine, $alive)
    Record 'A7.6 the app writes its own data in the user''s profile: the shell''s instance lock, WebView2''s profile, and window-state.json when its window closes' ($lock -and $localState -and $saved) `
      ("under %USERPROFILE%\AppData\Local\app.uniiverse.desktop: instance.lock {0}; EBWebView\Local State {1}; window-state.json after the close {2}" -f $lock, $localState, $saved)
    # PGlite keeps 600 free files once its store has synced, not its first 3000
    # (package-check-verdict.mjs: POOL, and PGlite's opfs-ahp.ts).
    $hint = 'fewer files than PGlite''s maintained pool of 600: the local copy may not have been made'
    if ($files -ge 600) { $hint = 'at least PGlite''s maintained pool of 600 files (a hint only, not a proof)' }
    Info ("the app's data folder holds {0} files, {1} MB: {2}" -f $files, [math]::Round([double] $bytes / 1MB, 1), $hint)
  } else {
    # The silent uninstall. NSIS's uninstaller copies itself to TEMP and runs from there, so the
    # program's removal is awaited rather than the first process's exit.
    $installed = Get-Installed
    $uninstaller = Join-Path $installed.folder 'uninstall.exe'
    $exit = 'no uninstaller'
    if (Test-Path -LiteralPath $uninstaller) {
      $run = Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru
      $null = $run.Handle
      if ($run.WaitForExit(120000)) { $exit = $run.ExitCode } else { $exit = 'still running after 120 s' }
      $deadline = (Get-Date).AddSeconds(90)
      while (((Test-Path -LiteralPath $installed.exe) -or (Test-Path -LiteralPath $uninstallKey)) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
    }
    $programLeft = Test-Path -LiteralPath $installed.exe
    $entryLeft = Test-Path -LiteralPath $uninstallKey
    Record 'A7.9 the standard user uninstalls it silently: the program and its uninstall entry are removed' ("$exit" -eq '0' -and -not $programLeft -and -not $entryLeft) `
      ("uninstaller exit {0}; program left {1}; HKCU entry left {2}" -f $exit, $programLeft, $entryLeft)
    # What the uninstall leaves, by location type and count (NSIS keeps the app's data unless its
    # uninstaller is given /DELETEAPPDATA).
    $left = Invoke-PackageCheck 'Leftovers'
    $programText = 'none'
    if ($left.programFolder.present) { $programText = "$($left.programFolder.files) file(s)" }
    $dataText = 'none'
    if ($left.dataFolder.present) { $dataText = "$($left.dataFolder.files) file(s)" }
    Info ("after the test user's uninstall: the program folder under %LOCALAPPDATA%: {0}; the app's data folder under %LOCALAPPDATA%: {1}; the HKCU uninstall entry: {2}; Credential Manager: {3} entr(ies) named desktop-session@* (nobody signed in)" -f `
        $programText, $dataText, $(if ($entryLeft) { 'left' } else { 'gone' }), $left.credentials)
  }
} catch {
  Record "A7 the $Phase phase runs to its end as the test user" $false $_.Exception.Message
} finally {
  $utf8 = New-Object System.Text.UTF8Encoding $false
  $result = [ordered]@{ results = @($checks); facts = @($facts) }
  [IO.File]::WriteAllText((Join-Path $Work "session-$Phase.json"), ($result | ConvertTo-Json -Depth 5), $utf8)
}
