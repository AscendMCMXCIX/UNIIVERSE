<#
  The package checks' machine side (D2's MSIX check and A7's standard-user check), in Windows
  PowerShell 5.1 (powershell.exe), whose Appx module installs packages. The Desktop workflow runs the
  package checks only when it is started by hand with package_checks ticked, never on a pull request
  (.github/workflows/desktop.yml). Each call prints one line of JSON last.
  - The workflow calls -Action Prepare and -Action Cleanup (pwsh starts powershell.exe directly, so
    pwsh's own module paths are dropped for it).
  - scripts/package-check.mjs (D2, as the runner's administrator) calls the other actions, with
    PSModulePath removed from their environment (about_PSModulePath: a Windows PowerShell started
    through an intermediate process keeps PowerShell 7's module paths and cannot autoload its own).
  - scripts/standard-user-session.ps1 (A7, as the new standard user) calls Install, Launch, Inspect,
    Close, Remove, Leftovers and ClearData for that user's own package.

  Prepare packs both builds as MSIX with the Windows SDK's makeappx and signs them with its signtool
  and a certificate made for this run: the key is created non-exportable in this runner's user store,
  only the public certificate is trusted (LocalMachine\TrustedPeople, on this disposable machine
  only), and Cleanup deletes both. No signing material is kept or uploaded, and no secret is used:
  the public certificate's file exists only between Export-Certificate and Import-Certificate.

  Install and Launch report what happened rather than stop: a package that does not install, or that
  none of the activation manager, its execution alias and Invoke-CommandInDesktopPackage starts, is
  for the caller to judge (a failure, or the runner's limit, which the caller reports as
  inconclusive with the reason).

  It prints counts, states and anonymous labels only: profile paths as %USERPROFILE%, account SIDs as
  <SID>, this machine's and this account's names as labels; the session credential's contents are
  never printed or kept (only whether it exists, how it persists, and its length).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Prepare', 'Install', 'Launch', 'Inspect', 'Credential', 'Close', 'Remove', 'Leftovers', 'ClearData', 'Cleanup')]
  [string] $Action,
  [string] $Check,
  [string] $Release,
  [string] $Out,
  [string] $Msix,
  [string] $Name,
  [string] $Family,
  [string] $AliasName,
  [int] $ProcessId,
  [string] $Target = 'desktop-session:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Subject = 'CN=UNIIVERSE Package Check'
$DataFolder = 'app.uniiverse.desktop'
$Packages = @(
  @{ key = 'check'; name = 'UNIIVERSE.PackageCheck'; alias = 'uniiverse-package-check.exe'; display = 'UNIIVERSE (package check)' },
  @{ key = 'release'; name = 'UNIIVERSE.PackageCheckRelease'; alias = 'uniiverse-package-release.exe'; display = 'UNIIVERSE (package check, release build)' }
)
# The app's own files in its data folder, each found apart (MSIX may redirect one and not another):
# the shell's instance lock (src-tauri/src/instance.rs), its window state, written when the window
# closes (window_state.rs), and WebView2's profile. Kept in step with scripts/package-check.mjs.
$Markers = [ordered]@{ shell = 'instance.lock'; windowState = 'window-state.json'; webview = 'EBWebView\Local State' }

# C# 5 (Windows PowerShell's compiler): package identity, the session credential's presence,
# elevation, and the shell's activation of a packaged app.
Add-Type -IgnoreWarnings -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

namespace UniiversePackageCheck {
  [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IApplicationActivationManager {
    [PreserveSig]
    int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appUserModelId, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint processId);
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct Credential {
    public uint Flags;
    public uint Type;
    public IntPtr TargetName;
    public IntPtr Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public IntPtr TargetAlias;
    public IntPtr UserName;
  }

  public static class Native {
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern int GetPackageFullName(IntPtr process, ref uint length, StringBuilder name);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool GetTokenInformation(IntPtr token, int infoClass, out int info, int length, out int returned);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredDeleteW(string target, uint type, uint flags);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredEnumerateW(string filter, uint flags, out uint count, out IntPtr credentials);
    [DllImport("advapi32.dll")]
    static extern void CredFree(IntPtr buffer);

    // The package a process runs in: its full name, "" for none, or "?<error>".
    public static string PackageOf(uint processId) {
      IntPtr process = OpenProcess(0x1000, false, processId); // PROCESS_QUERY_LIMITED_INFORMATION
      if (process == IntPtr.Zero) return "?open " + Marshal.GetLastWin32Error();
      try {
        uint length = 0;
        int code = GetPackageFullName(process, ref length, null);
        if (code == 15700) return "";       // APPMODEL_ERROR_NO_PACKAGE
        if (code != 122) return "?" + code; // ERROR_INSUFFICIENT_BUFFER, with the length, is expected
        StringBuilder name = new StringBuilder((int)length);
        code = GetPackageFullName(process, ref length, name);
        return code == 0 ? name.ToString() : "?" + code;
      } finally {
        CloseHandle(process);
      }
    }

    // Whether a process runs with an elevated token: "elevated", "not elevated" or "unknown".
    public static string Elevation(uint processId) {
      IntPtr process = OpenProcess(0x1000, false, processId);
      if (process == IntPtr.Zero) return "unknown";
      try {
        IntPtr token;
        if (!OpenProcessToken(process, 0x0008, out token)) return "unknown"; // TOKEN_QUERY
        try {
          int elevated;
          int returned;
          if (!GetTokenInformation(token, 20, out elevated, 4, out returned)) return "unknown"; // TokenElevation
          return elevated != 0 ? "elevated" : "not elevated";
        } finally {
          CloseHandle(token);
        }
      } finally {
        CloseHandle(process);
      }
    }

    // Whether a generic credential exists, how it persists and its length; never its contents.
    public static string ReadCredential(string target) {
      IntPtr pointer;
      if (!CredReadW(target, 1, 0, out pointer)) return "missing:" + Marshal.GetLastWin32Error();
      try {
        Credential credential = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
        return "found:" + credential.Persist + ":" + credential.CredentialBlobSize;
      } finally {
        CredFree(pointer);
      }
    }

    public static int CountCredentials(string filter) {
      uint count;
      IntPtr list;
      if (!CredEnumerateW(filter, 0, out count, out list)) return 0;
      CredFree(list);
      return (int)count;
    }

    public static bool DeleteCredential(string target) {
      return CredDeleteW(target, 1, 0);
    }

    // Starts a packaged app by its AppUserModelID, as the Start menu does; the process id or "?0x<HRESULT>".
    // Options 2 is AO_NOERRORUI. (1 would be AO_DESIGNMODE, which needs debug mode on the package.)
    public static string Activate(string appUserModelId) {
      Type type = Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"));
      IApplicationActivationManager manager = (IApplicationActivationManager)Activator.CreateInstance(type);
      uint processId;
      int result = manager.ActivateApplication(appUserModelId, null, 2, out processId);
      return result == 0 ? processId.ToString() : "?0x" + result.ToString("X8");
    }
  }
}
'@

function Write-Result($Value) {
  # The last line of output, which the callers read.
  Write-Output ($Value | ConvertTo-Json -Compress -Depth 6)
}

function Hide-Text([string] $Text) {
  if (-not $Text) { return '' }
  $Text = $Text -replace '(?i)[a-z]:[\\/]Users[\\/][^\\/"''\s]+', '%USERPROFILE%'
  $Text = $Text -replace 'S-1-5-21(-\d+){1,4}', '<SID>'
  foreach ($pair in @(@($env:COMPUTERNAME, '<this machine>'), @($env:USERNAME, '<this account>'))) {
    if ($pair[0] -and $pair[0].Length -ge 4) { $Text = $Text -replace [regex]::Escape($pair[0]), $pair[1] }
  }
  return $Text
}

function Invoke-Tool([string] $File, [string[]] $Arguments) {
  # Native tools may write to stderr, which Windows PowerShell turns into errors under 'Stop'.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = @(& $File @Arguments 2>&1 | ForEach-Object { "$_" })
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  $output | ForEach-Object { Write-Host "  $(Hide-Text $_)" }
  if ($code -ne 0) { throw "$(Split-Path -Leaf $File) exited with $code" }
}

function Stop-AppProcesses {
  # This account's processes of the app and of its WebView2 (another account's are refused, and left).
  Get-Process -Name 'uniiverse' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" |
    Where-Object { $_.CommandLine -like "*$DataFolder*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Clear-AppData {
  # The unpackaged data folder (the native check's, or one a package wrote outside its own folder)
  # and the session credential, so that the next run starts from nothing.
  Stop-AppProcesses
  $real = Join-Path $env:LOCALAPPDATA $DataFolder
  for ($i = 0; $i -lt 10 -and (Test-Path -LiteralPath $real); $i++) {
    Remove-Item -LiteralPath $real -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $real) { Start-Sleep -Seconds 1 }
  }
  $deleted = [UniiversePackageCheck.Native]::DeleteCredential($Target)
  return [ordered]@{ realDataRemoved = -not (Test-Path -LiteralPath $real); credentialDeleted = $deleted }
}

function Wait-NewAppProcess([int[]] $Before, [int] $Seconds) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  do {
    $new = @(Get-Process -Name 'uniiverse' -ErrorAction SilentlyContinue | Where-Object { $Before -notcontains $_.Id })
    if ($new.Count -gt 0) { return $new[0] }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  return $null
}

function Get-DataFolders([string] $PackageFamily) {
  # Every folder named app.uniiverse.desktop under the package's own folder (where MSIX puts new
  # folders an app makes under AppData; LocalCache\Local is the usual place, but this does not assume
  # it), and the real one under %LOCALAPPDATA%.
  $inPackage = @()
  if ($PackageFamily) {
    $root = Join-Path $env:LOCALAPPDATA "Packages\$PackageFamily"
    if (Test-Path -LiteralPath $root) {
      $inPackage = @(Get-ChildItem -LiteralPath $root -Directory -Recurse -Depth 4 -Force -ErrorAction SilentlyContinue |
          Where-Object { $_.Name -eq $DataFolder } | ForEach-Object { $_.FullName })
    }
  }
  $real = @()
  $realFolder = Join-Path $env:LOCALAPPDATA $DataFolder
  if (Test-Path -LiteralPath $realFolder) { $real = @($realFolder) }
  return @{ inPackage = $inPackage; real = $real }
}

function Get-Places([string] $PackageFamily) {
  # Where each of the app's own files is: "package", "real", "both" or "none".
  $folders = Get-DataFolders $PackageFamily
  $places = [ordered]@{}
  foreach ($marker in $Markers.GetEnumerator()) {
    $inPackage = @($folders.inPackage | Where-Object { Test-Path -LiteralPath (Join-Path $_ $marker.Value) }).Count -gt 0
    $inReal = @($folders.real | Where-Object { Test-Path -LiteralPath (Join-Path $_ $marker.Value) }).Count -gt 0
    $place = 'none'
    if ($inPackage -and $inReal) { $place = 'both' } elseif ($inPackage) { $place = 'package' } elseif ($inReal) { $place = 'real' }
    $places[$marker.Key] = $place
  }
  return $places
}

function Get-FolderFacts([string] $Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return [ordered]@{ present = $false; files = 0 } }
  return [ordered]@{ present = $true; files = @(Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue).Count }
}

function Get-Leftovers([string] $PackageFamily, [string] $Alias) {
  # What this account still has of the app, by location type and count only: the package's own
  # folder, the app's data folder and the installer's program folder under %LOCALAPPDATA%, the
  # package's execution alias, and Credential Manager entries named like the session's.
  $local = $env:LOCALAPPDATA
  $result = [ordered]@{}
  if ($PackageFamily) { $result.packageFolder = Get-FolderFacts (Join-Path $local "Packages\$PackageFamily") }
  $result.dataFolder = Get-FolderFacts (Join-Path $local $DataFolder)
  $result.programFolder = Get-FolderFacts (Join-Path $local 'UNIIVERSE')
  if ($Alias) { $result.alias = Test-Path -LiteralPath (Join-Path $local "Microsoft\WindowsApps\$Alias") }
  $result.credentials = [UniiversePackageCheck.Native]::CountCredentials('desktop-session*')
  $result.sessionCredential = [UniiversePackageCheck.Native]::ReadCredential($Target).StartsWith('found:')
  return $result
}

function Save-Logo([string] $Source, [string] $Path, [int] $Size) {
  $image = [System.Drawing.Image]::FromFile($Source)
  try {
    $bitmap = New-Object System.Drawing.Bitmap $Size, $Size
    try {
      $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
      $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.DrawImage($image, 0, 0, $Size, $Size)
      $graphics.Dispose()
      $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $bitmap.Dispose()
    }
  } finally {
    $image.Dispose()
  }
}

function Find-SdkTools {
  # Microsoft Learn names two places for makeappx: Windows Kits\10\bin\<build>\<architecture> and
  # Windows Kits\10\App Certification Kit; signtool is under bin\<build>\<architecture>. The image's
  # readme lists an SDK from its Extension SDKs folder, which does not by itself show that bin holds
  # either tool, so look rather than assume.
  $root = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
  $versions = @(Get-ChildItem -LiteralPath (Join-Path $root 'bin') -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^\d+(\.\d+){3}$' } |
      Sort-Object -Property @{ Expression = { [version] $_.Name } } -Descending)
  $signtool = $null
  $makeappx = $null
  $version = $null
  foreach ($folder in $versions) {
    $s = Join-Path $folder.FullName 'x64\signtool.exe'
    $m = Join-Path $folder.FullName 'x64\makeappx.exe'
    if ((Test-Path -LiteralPath $s) -and (Test-Path -LiteralPath $m)) { $signtool = $s; $makeappx = $m; $version = $folder.Name; break }
  }
  if (-not $signtool) {
    $s = @($versions | ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1)
    $m = Join-Path $root 'App Certification Kit\makeappx.exe'
    if ($s.Count -eq 1 -and (Test-Path -LiteralPath $m)) { $signtool = $s[0]; $makeappx = $m; $version = 'App Certification Kit makeappx, bin signtool' }
  }
  if (-not $signtool) { throw "No Windows SDK with makeappx.exe and signtool.exe under $root (bin\<version>\x64 or App Certification Kit)." }
  return [ordered]@{ version = $version; makeappx = $makeappx; signtool = $signtool }
}

switch ($Action) {
  'Prepare' {
    foreach ($file in @($Check, $Release)) {
      if (-not $file -or -not (Test-Path -LiteralPath $file)) { throw "No build at '$file'." }
    }
    New-Item -ItemType Directory -Force -Path $Out | Out-Null
    $os = Get-CimInstance Win32_OperatingSystem
    $policy = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction SilentlyContinue
    $unlock = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock' -ErrorAction SilentlyContinue
    $facts = [ordered]@{
      windows = "$($os.Caption) $($os.Version)"
      enableLUA = $policy.EnableLUA
      consentPromptBehaviorAdmin = $policy.ConsentPromptBehaviorAdmin
      developerMode = $unlock.AllowDevelopmentWithoutDevLicense
      # Whether the runner's account is the built-in Administrator (RID 500), and whether Admin
      # Approval Mode applies to it (FilterAdministratorToken): recorded so that an activation
      # failure can be read against them. The account's SID itself is never printed.
      builtInAdministrator = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -match '^S-1-5-21-.+-500$')
      filterAdministratorToken = $policy.FilterAdministratorToken
      allowAllTrustedApps = $unlock.AllowAllTrustedApps
      session = (Get-Process -Id $PID).SessionId
      explorer = @(Get-Process -Name explorer -ErrorAction SilentlyContinue).Count
    }
    $leftovers = Clear-AppData

    $tools = Find-SdkTools
    $makeappx = $tools.makeappx
    $signtool = $tools.signtool

    # The package version from the release build's file version (2.0.0-alpha.0 gives 2.0.0.0).
    $info = (Get-Item -LiteralPath $Release).VersionInfo
    $version = '1.0.0.0'
    if ($info.FileMajorPart -or $info.FileMinorPart -or $info.FileBuildPart) {
      $version = '{0}.{1}.{2}.0' -f $info.FileMajorPart, $info.FileMinorPart, $info.FileBuildPart
    }

    # A code-signing certificate for this run only, its subject the manifest's Publisher
    # (Microsoft Learn: create-certificate-package-signing): not a CA, its key non-exportable, valid
    # for one day.
    Get-ChildItem -Path 'Cert:\CurrentUser\My' | Where-Object { $_.Subject -eq $Subject } | ForEach-Object { Remove-Item -LiteralPath $_.PSPath -DeleteKey -Force }
    Get-ChildItem -Path 'Cert:\LocalMachine\TrustedPeople' | Where-Object { $_.Subject -eq $Subject } | ForEach-Object { Remove-Item -LiteralPath $_.PSPath -Force }
    $certificate = New-SelfSignedCertificate -Type Custom -Subject $Subject -FriendlyName 'UNIIVERSE package check (this runner only)' `
      -KeyUsage DigitalSignature -KeyExportPolicy NonExportable -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddDays(1) `
      -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    $public = Join-Path $Out 'package-check.cer'
    try {
      Export-Certificate -Cert $certificate -FilePath $public -Type CERT | Out-Null
      Import-Certificate -FilePath $public -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
    } finally {
      Remove-Item -LiteralPath $public -Force -ErrorAction SilentlyContinue
    }

    Add-Type -AssemblyName System.Drawing
    $icon = Join-Path (Split-Path -Parent $PSScriptRoot) 'src-tauri\icons\128x128@2x.png'
    $template = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'msix\AppxManifest.xml'))
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $built = @()
    foreach ($package in $Packages) {
      $layout = Join-Path $Out "layout-$($package.key)"
      if (Test-Path -LiteralPath $layout) { Remove-Item -LiteralPath $layout -Recurse -Force }
      New-Item -ItemType Directory -Force -Path (Join-Path $layout 'Assets') | Out-Null
      $binary = $Release
      if ($package.key -eq 'check') { $binary = $Check }
      Copy-Item -LiteralPath $binary -Destination (Join-Path $layout 'uniiverse.exe')
      Save-Logo $icon (Join-Path $layout 'Assets\StoreLogo.png') 50
      Save-Logo $icon (Join-Path $layout 'Assets\Square150x150Logo.png') 150
      Save-Logo $icon (Join-Path $layout 'Assets\Square44x44Logo.png') 44
      $manifest = $template.Replace('{{NAME}}', $package.name).Replace('{{PUBLISHER}}', $Subject).Replace('{{VERSION}}', $version).Replace('{{DISPLAY}}', $package.display).Replace('{{ALIAS}}', $package.alias)
      [IO.File]::WriteAllText((Join-Path $layout 'AppxManifest.xml'), $manifest, $utf8)
      $packageFile = Join-Path $Out "$($package.name).msix"
      Write-Host "makeappx and signtool: $($package.name)"
      # The same hash algorithm for both (Microsoft Learn: sign-app-package-using-signtool).
      Invoke-Tool $makeappx @('pack', '/o', '/h', 'SHA256', '/d', $layout, '/p', $packageFile)
      Invoke-Tool $signtool @('sign', '/fd', 'SHA256', '/sha1', $certificate.Thumbprint, '/s', 'My', $packageFile)
      $built += [ordered]@{ key = $package.key; name = $package.name; alias = $package.alias; msix = $packageFile; megabytes = [math]::Round((Get-Item -LiteralPath $packageFile).Length / 1MB, 1) }
    }
    $prepared = [ordered]@{ sdk = $tools.version; publisher = $Subject; version = $version; facts = $facts; leftovers = $leftovers; packages = $built }
    [IO.File]::WriteAllText((Join-Path $Out 'packages.json'), ($prepared | ConvertTo-Json -Depth 6), $utf8)
    Write-Host ("Packed and signed {0} packages with SDK {1}, version {2}; UAC (EnableLUA) {3}; built-in Administrator {4}; session {5}, explorer {6}" -f `
        $built.Count, $tools.version, $version, $facts.enableLUA, $facts.builtInAdministrator, $facts.session, $facts.explorer)
    Write-Result $prepared
  }

  'Install' {
    # A refusal is reported (with the deployment log's lines), not thrown: the caller judges it.
    $installError = ''
    try {
      Add-AppxPackage -Path $Msix -ForceApplicationShutdown
    } catch {
      $message = $_.Exception.Message
      $installError = Hide-Text $message
      Write-Host "Add-AppxPackage failed: $installError"
      if ($message -match '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}') {
        Get-AppxLog -ActivityId $Matches[0] -ErrorAction SilentlyContinue | Select-Object -First 40 |
          ForEach-Object { Write-Host "  $($_.Id) $(Hide-Text $_.Message)" }
      }
    }
    $installed = @(Get-AppxPackage -Name $Name) | Select-Object -First 1
    $alias = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\$AliasName"
    Write-Result ([ordered]@{
      installed = [bool] $installed
      error = $installError
      family = "$($installed.PackageFamilyName)"
      signatureKind = "$($installed.SignatureKind)"
      status = "$($installed.Status)"
      aliasExists = (Test-Path -LiteralPath $alias)
    })
  }

  'Launch' {
    # As the Start menu starts it (the shell's activation manager), or else by its execution alias,
    # or else with the Appx module's Invoke-CommandInDesktopPackage, which starts a process inside a
    # desktop package's context, with its identity (the method is reported). If none starts it, that
    # is reported (started false, with the three answers), not thrown.
    $before = @(Get-Process -Name 'uniiverse' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
    $process = $null
    $method = ''
    $activated = '?not tried'
    $aliasAnswer = 'not tried'
    $desktopAnswer = 'not tried'
    try { $activated = [UniiversePackageCheck.Native]::Activate("$Family!App") } catch { $activated = "?$($_.Exception.Message)" }
    if (-not $activated.StartsWith('?')) {
      $method = 'the activation manager (as the Start menu)'
      $process = Get-Process -Id ([int] $activated) -ErrorAction SilentlyContinue
      if (-not $process) { $process = Wait-NewAppProcess $before 30 }
    } else {
      # An activation that answers with an error may still have started the app.
      $process = Wait-NewAppProcess $before 5
      if ($process) { $method = "the activation manager (it answered $activated, and the app started)" }
    }
    if (-not $process) {
      $alias = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\$AliasName"
      if (-not (Test-Path -LiteralPath $alias)) {
        $aliasAnswer = 'not registered'
      } else {
        try {
          Start-Process -FilePath $alias | Out-Null
          $process = Wait-NewAppProcess $before 30
          if ($process) { $method = "its execution alias (the activation manager answered $activated)" } else { $aliasAnswer = 'started, but no uniiverse.exe within 30 s' }
        } catch {
          $aliasAnswer = "refused: $(Hide-Text $_.Exception.Message)"
        }
      }
    }
    if (-not $process) {
      $installed = @(Get-AppxPackage -Name $Name) | Select-Object -First 1
      if (-not $installed) {
        $desktopAnswer = 'not installed'
      } else {
        try {
          Invoke-CommandInDesktopPackage -PackageFamilyName $Family -AppId 'App' -Command (Join-Path $installed.InstallLocation 'uniiverse.exe') -PreventBreakaway
          $process = Wait-NewAppProcess $before 30
          if ($process) { $method = "Invoke-CommandInDesktopPackage (the activation manager answered $activated; its execution alias $aliasAnswer)" } else { $desktopAnswer = 'answered, but no uniiverse.exe within 30 s' }
        } catch {
          $desktopAnswer = "refused: $(Hide-Text $_.Exception.Message)"
        }
      }
    }
    if (-not $process) {
      Write-Result ([ordered]@{ started = $false; activation = (Hide-Text $activated); alias = $aliasAnswer; desktopPackage = $desktopAnswer })
    } else {
      $identity = [UniiversePackageCheck.Native]::PackageOf([uint32] $process.Id)
      $path = (Get-CimInstance Win32_Process -Filter "ProcessId = $($process.Id)").ExecutablePath
      Write-Result ([ordered]@{
        started = $true
        pid = $process.Id
        method = $method
        identity = $identity
        packaged = ($identity -like "${Name}_*")
        fromPackage = ($path -like '*\WindowsApps\*')
        elevation = [UniiversePackageCheck.Native]::Elevation([uint32] $process.Id)
      })
    }
  }

  'Inspect' {
    # The app from outside: running, its window, its WebView2 browser process (its package identity,
    # whether this account runs it, the data folder on its command line), and with -Family where each
    # of the app's own files is.
    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    $running = [bool] $process
    $window = $false
    $title = ''
    if ($process) {
      $process.Refresh()
      $window = $process.MainWindowHandle -ne [IntPtr]::Zero
      $title = $process.MainWindowTitle
    }
    $views = @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe' AND ParentProcessId = $ProcessId")
    $viewIdentity = ''
    $dataDir = ''
    $viewMine = $false
    if ($views.Count -gt 0) {
      $viewIdentity = [UniiversePackageCheck.Native]::PackageOf([uint32] $views[0].ProcessId)
      if ($views[0].CommandLine -match '--user-data-dir=("([^"]+)"|(\S+))') { $dataDir = Hide-Text ("$($Matches[2])$($Matches[3])") }
      try {
        $owner = Invoke-CimMethod -InputObject $views[0] -MethodName GetOwnerSid
        $viewMine = $owner.Sid -eq [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
      } catch { }
    }
    $result = [ordered]@{ running = $running; window = $window; title = (Hide-Text $title); webviews = $views.Count; webviewIdentity = $viewIdentity; webviewMine = $viewMine; userDataDir = $dataDir }
    if ($Family) { $result.places = Get-Places $Family }
    Write-Result $result
  }

  'Credential' {
    $read = [UniiversePackageCheck.Native]::ReadCredential($Target)
    $parts = $read.Split(':')
    $found = $parts[0] -eq 'found'
    $persist = 0
    $blobBytes = 0
    $code = 0
    if ($found) { $persist = [int] $parts[1]; $blobBytes = [int] $parts[2] } else { $code = [int] $parts[1] }
    Write-Result ([ordered]@{ found = $found; persist = $persist; blobBytes = $blobBytes; error = $code; similar = [UniiversePackageCheck.Native]::CountCredentials('desktop-session*') })
  }

  'Close' {
    # The window's close first (the shell saves window-state.json on it), then a stop if need be.
    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    $graceful = $true
    if ($process) {
      $null = $process.CloseMainWindow()
      if (-not $process.WaitForExit(20000)) {
        $graceful = $false
        Stop-Process -Id $ProcessId -Force -ErrorAction SilentlyContinue
        $null = $process.WaitForExit(10000)
      }
    }
    # WebView2 ends its processes after the app; a restart before then would share its profile.
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline -and @(Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object { $_.CommandLine -like "*$DataFolder*" }).Count -gt 0) {
      Start-Sleep -Milliseconds 500
    }
    Write-Result ([ordered]@{ graceful = $graceful })
  }

  'Remove' {
    # Uninstalls the package for this account, then reports what is left (Get-Leftovers).
    Stop-AppProcesses
    $removeError = ''
    foreach ($installed in @(Get-AppxPackage -Name $Name)) {
      try { Remove-AppxPackage -Package $installed.PackageFullName } catch { $removeError = Hide-Text $_.Exception.Message }
    }
    if ($Family) {
      $packageData = Join-Path $env:LOCALAPPDATA "Packages\$Family"
      $deadline = (Get-Date).AddSeconds(20)
      while ((Test-Path -LiteralPath $packageData) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
    }
    Write-Result ([ordered]@{ removed = (@(Get-AppxPackage -Name $Name).Count -eq 0); error = $removeError; leftovers = (Get-Leftovers $Family $AliasName) })
  }

  'Leftovers' {
    Write-Result (Get-Leftovers $Family $AliasName)
  }

  'ClearData' {
    Write-Result (Clear-AppData)
  }

  'Cleanup' {
    # Every package of the checks, for every account (A7's test user may have left one), then this
    # runner's certificate, the app's data and the packages' files. It fails if a certificate or a
    # package of this account is left.
    Stop-AppProcesses
    foreach ($package in @(Get-AppxPackage -AllUsers -Name 'UNIIVERSE.PackageCheck*' -ErrorAction SilentlyContinue)) {
      try { Remove-AppxPackage -Package $package.PackageFullName -AllUsers } catch { Write-Host "Remove-AppxPackage -AllUsers: $(Hide-Text $_.Exception.Message)" }
    }
    foreach ($package in @(Get-AppxPackage -Name 'UNIIVERSE.PackageCheck*')) {
      try { Remove-AppxPackage -Package $package.PackageFullName } catch { Write-Host "Remove-AppxPackage: $(Hide-Text $_.Exception.Message)" }
    }
    Get-ChildItem -Path 'Cert:\CurrentUser\My' | Where-Object { $_.Subject -eq $Subject } | ForEach-Object { Remove-Item -LiteralPath $_.PSPath -DeleteKey -Force -ErrorAction SilentlyContinue }
    Get-ChildItem -Path 'Cert:\LocalMachine\TrustedPeople' | Where-Object { $_.Subject -eq $Subject } | ForEach-Object { Remove-Item -LiteralPath $_.PSPath -Force -ErrorAction SilentlyContinue }
    $cleared = Clear-AppData
    if ($Out -and (Test-Path -LiteralPath $Out)) {
      Get-ChildItem -LiteralPath $Out -File | Where-Object { $_.Extension -in '.msix', '.cer' } | Remove-Item -Force -ErrorAction SilentlyContinue
      Get-ChildItem -LiteralPath $Out -Filter 'layout-*' -Directory | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    }
    $certificatesLeft = @(Get-ChildItem -Path 'Cert:\CurrentUser\My', 'Cert:\LocalMachine\TrustedPeople' | Where-Object { $_.Subject -eq $Subject }).Count
    $packagesLeft = @(Get-AppxPackage -Name 'UNIIVERSE.PackageCheck*').Count
    $packagesLeftAnyAccount = @(Get-AppxPackage -AllUsers -Name 'UNIIVERSE.PackageCheck*' -ErrorAction SilentlyContinue).Count
    $line = "- Package checks' cleanup: {0} certificate(s) and {1} package(s) left for the runner's account, {2} for any account; the app's data folder removed {3}" -f `
      $certificatesLeft, $packagesLeft, $packagesLeftAnyAccount, $cleared.realDataRemoved
    Write-Host $line
    if ($env:GITHUB_STEP_SUMMARY) { [IO.File]::AppendAllText($env:GITHUB_STEP_SUMMARY, "$line`n", (New-Object System.Text.UTF8Encoding $false)) }
    Write-Result ([ordered]@{ certificatesLeft = $certificatesLeft; packagesLeft = $packagesLeft; packagesLeftAnyAccount = $packagesLeftAnyAccount; cleared = $cleared })
    if ($certificatesLeft -gt 0 -or $packagesLeft -gt 0) { exit 1 }
  }
}
