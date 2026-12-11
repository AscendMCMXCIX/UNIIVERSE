<#
.SYNOPSIS
  D4 probe: can a standard user's process tell whether a drive is protected by BitLocker?

.DESCRIPTION
  For the Desktop workflow's Windows job, run by hand only (workflow_dispatch with the
  bitlocker_probe input). On the runner it compares every way of reading a drive's BitLocker
  state, as the administrator and as a new standard user:
    - the shell property System.Volume.BitLockerProtection, the app's planned route, through
      IShellItem2::GetProperty on a new shell item for the drive's root ("C:\"), and through
      Shell.Application's ExtendedProperty;
    - fveapi.dll's FveGetStatusW (undocumented; windows_exporter reads it the same way);
    - manage-bde -status, Get-BitLockerVolume and WMI's Win32_EncryptableVolume (documented).
  Steps, each recorded whether it works or not, the next one running either way:
    0. facts: Windows, this account, BitLocker's tools, the property's key and value labels, the
       shell verbs' AppliesTo rules, the drives, the paging files;
    1. every fixed drive, read every way, as the administrator and as the standard user;
    2. on Windows Server without BitLocker: Install-WindowsFeature BitLocker, no restart; then C:
       again;
    3. a 2 GB VHDX with a password protector, taken through BitLocker's states: off, encryption
       paused, encrypting, on, suspended, clear key without protectors, on, locked, on,
       decryption paused, decrypting, off, on (used space only); read every way at each;
    4. cleanup: the VHDX, the scheduled task, the user and its profile, the work folder.

  The standard user is a new local account, a member of Users only, with a random name and
  password. It reads two ways: through CreateProcessWithLogonW (an interactive logon with its
  profile loaded, as the app's user would be), and through a scheduled task with its stored
  password (a batch logon in session 0).

  It prints states and values only: never a user name, SID, computer name, volume or key
  protector GUID, password or recovery password. The new account's name and both passwords
  are masked in the log (::add-mask::) and never printed; error texts pass through Hide.

  Its time is its own budget (-Minutes, 20 by default, inside the workflow step's 25): no new
  reading, wait or VHDX state starts once it is spent, so the cleanup and the report always come
  before the step's limit. Each drive's and each state's reading is also printed as one line as
  it is taken, so a probe that is stopped all the same leaves what it read in the log.

  Reader mode (internal): one account's reading of some drives, written to a JSON file.
  Windows PowerShell 5.1 (the C# is C# 5, for its Add-Type).
#>
[CmdletBinding()]
param(
  [ValidateSet('Main', 'Reader')] [string] $Mode = 'Main',
  [string] $Drives = '',
  [string] $Out = '',
  [switch] $Full,
  [switch] $SkipInstall,
  [switch] $SkipVhd,
  [ValidateRange(2, 60)] [int] $Minutes = 20
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Property = 'System.Volume.BitLockerProtection'
$RequiresAdminProperty = 'System.Volume.BitLockerRequiresAdmin'
$WindowsPowerShell = Join-Path $env:windir 'System32\WindowsPowerShell\v1.0\powershell.exe'
$ManageBde = Join-Path $env:windir 'System32\manage-bde.exe'
$WmiNamespace = 'root/CIMV2/Security/MicrosoftVolumeEncryption'
$Work = Join-Path $env:SystemDrive 'blprobe'
$TaskName = 'blprobe-reader'

$script:Secrets = New-Object 'System.Collections.Generic.List[string]'
foreach ($known in @($env:COMPUTERNAME, $env:USERDOMAIN, $env:USERNAME)) { if ($known) { $script:Secrets.Add($known) } }
$script:PublicGuids = @()
$script:Native = $false
$script:NativeError = 'not loaded'
$script:User = $null
$script:VhdFile = $null
$script:Clock = [Diagnostics.Stopwatch]::StartNew()
# The ways of reading in a new process ('admin', 'logon', 'task') that got no answer in time once:
# not tried again, so one that hangs costs its wait once, not at every state.
$script:Hung = @()

$CSharp = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace BlProbe
{
    [StructLayout(LayoutKind.Sequential)]
    public struct PropertyKey
    {
        public Guid FormatId;
        public uint PropertyId;
    }

    // PROPVARIANT on 64-bit Windows: 24 bytes, its value at offset 8.
    [StructLayout(LayoutKind.Explicit, Size = 24)]
    public struct PropVariant
    {
        [FieldOffset(0)] public ushort Vt;
        [FieldOffset(8)] public int Int32Value;
        [FieldOffset(8)] public IntPtr Pointer;
        [FieldOffset(16)] public IntPtr Pointer2;
    }

    // FVE_STATUS version 1 (32 bytes), as windows_exporter's fveapi package declares it.
    [StructLayout(LayoutKind.Sequential)]
    public struct FveStatusV1
    {
        public uint StructureSize;
        public uint StructureVersion;
        public uint Flags;
        public uint Padding;
        public double ConvertedPercent;
        public int LastConvertStatus;
        public uint Padding2;
    }

    [ComImport]
    [Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IShellItem2
    {
        // IShellItem
        [PreserveSig] int BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetParent(out IntPtr ppsi);
        [PreserveSig] int GetDisplayName(uint sigdnName, out IntPtr ppszName);
        [PreserveSig] int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        [PreserveSig] int Compare(IntPtr psi, uint hint, out int piOrder);
        // IShellItem2, in vtable order as far as GetProperty
        [PreserveSig] int GetPropertyStore(int flags, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyStoreWithCreateObject(int flags, IntPtr punkCreateObject, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyStoreForKeys(IntPtr rgKeys, uint cKeys, int flags, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int GetPropertyDescriptionList(ref PropertyKey keyType, ref Guid riid, out IntPtr ppv);
        [PreserveSig] int Update(IntPtr pbc);
        [PreserveSig] int GetProperty(ref PropertyKey key, out PropVariant ppropvar);
    }

    public static class NativeMethods
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int SHCreateItemFromParsingName(string pszPath, IntPtr pbc, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItem2 ppv);

        [DllImport("propsys.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int PSGetPropertyKeyFromName(string pszName, out PropertyKey ppropkey);

        [DllImport("propsys.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int PSFormatForDisplayAlloc(ref PropertyKey key, ref PropVariant propvar, int pdff, out IntPtr ppszDisplay);

        [DllImport("ole32.dll", ExactSpelling = true)]
        public static extern int PropVariantClear(ref PropVariant pvar);

        [DllImport("fveapi.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        public static extern int FveGetStatusW(string volumeName, ref FveStatusV1 status);
    }

    public class ShellReading
    {
        public string Step;
        public int Hr;
        public int Vt;
        public bool HasValue;
        public long Value;
    }

    public class FveReading
    {
        public string Step;
        public int Hr;
        public uint Flags;
        public double Percent;
    }

    public static class Probe
    {
        static readonly Guid IidShellItem2 = new Guid("7e9fb0d3-919f-4307-ab2e-9b1860310c93");

        // Shell and property-system calls run on a new thread in a single-threaded apartment.
        static T OnSta<T>(Func<T> work)
        {
            T result = default(T);
            Exception error = null;
            Thread thread = new Thread(() =>
            {
                try { result = work(); }
                catch (Exception e) { error = e; }
            });
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            thread.Join();
            if (error != null) throw new InvalidOperationException(error.GetType().Name + ": " + error.Message);
            return result;
        }

        public static string Key(string name)
        {
            return OnSta<string>(() =>
            {
                PropertyKey key;
                int hr = NativeMethods.PSGetPropertyKeyFromName(name, out key);
                if (hr < 0) return "not in the schema (hr 0x" + hr.ToString("X8") + ")";
                return key.FormatId.ToString("B") + " " + key.PropertyId;
            });
        }

        public static string Label(string name, int value)
        {
            return OnSta<string>(() =>
            {
                PropertyKey key;
                if (NativeMethods.PSGetPropertyKeyFromName(name, out key) < 0) return null;
                PropVariant pv = new PropVariant();
                pv.Vt = 3; // VT_I4
                pv.Int32Value = value;
                IntPtr text;
                int hr = NativeMethods.PSFormatForDisplayAlloc(ref key, ref pv, 0, out text);
                if (hr < 0) return "hr 0x" + hr.ToString("X8");
                try { return Marshal.PtrToStringUni(text); }
                finally { Marshal.FreeCoTaskMem(text); }
            });
        }

        // The app's route: a new shell item for the path, then IShellItem2::GetProperty.
        public static ShellReading Read(string path, string name)
        {
            return OnSta<ShellReading>(() =>
            {
                ShellReading r = new ShellReading();
                PropertyKey key;
                r.Step = "key";
                r.Hr = NativeMethods.PSGetPropertyKeyFromName(name, out key);
                if (r.Hr < 0) return r;
                r.Step = "item";
                Guid iid = IidShellItem2;
                IShellItem2 item;
                r.Hr = NativeMethods.SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out item);
                if (r.Hr < 0 || item == null) return r;
                try
                {
                    r.Step = "property";
                    PropVariant pv;
                    r.Hr = item.GetProperty(ref key, out pv);
                    r.Vt = pv.Vt;
                    if (pv.Vt == 3) { r.HasValue = true; r.Value = pv.Int32Value; }                           // VT_I4
                    else if (pv.Vt == 19) { r.HasValue = true; r.Value = (uint)pv.Int32Value; }               // VT_UI4
                    else if (pv.Vt == 11) { r.HasValue = true; r.Value = (short)pv.Int32Value != 0 ? 1 : 0; } // VT_BOOL
                    NativeMethods.PropVariantClear(ref pv);
                    if (r.Hr >= 0) r.Step = "done";
                }
                finally { Marshal.ReleaseComObject(item); }
                return r;
            });
        }

        // fveapi.dll, undocumented: FveGetStatusW with the version 1 structure; names like \\.\C:.
        public static FveReading Fve(string volume)
        {
            FveReading r = new FveReading();
            FveStatusV1 s = new FveStatusV1();
            s.StructureSize = (uint)Marshal.SizeOf(typeof(FveStatusV1));
            s.StructureVersion = 1;
            try { r.Hr = NativeMethods.FveGetStatusW(volume, ref s); }
            catch (DllNotFoundException) { r.Step = "no fveapi.dll"; return r; }
            catch (EntryPointNotFoundException) { r.Step = "no FveGetStatusW"; return r; }
            r.Step = "done";
            r.Flags = s.Flags;
            r.Percent = s.ConvertedPercent;
            return r;
        }
    }
}
'@

# --- Text: nothing that names the machine or an account, nothing secret -----------------------

function Hide([string] $Text) {
  if (-not $Text) { return $Text }
  foreach ($secret in $script:Secrets) {
    if ($secret -and $secret.Length -ge 3) { $Text = $Text -replace [regex]::Escape($secret), '<hidden>' }
  }
  $Text = [regex]::Replace($Text, '\{?[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\}?', [Text.RegularExpressions.MatchEvaluator] {
      param($match)
      if ($script:PublicGuids -contains $match.Value.Trim('{', '}').ToLowerInvariant()) { return $match.Value }
      return '<guid>'
    })
  $Text = $Text -replace 'S-1-5-21(-\d+)+', '<sid>'
  $Text = $Text -replace '\d{6}(-\d{6}){7}', '<recovery password>'
  return $Text
}

function Hex($Number) {
  if ($null -eq $Number) { return $null }
  return '0x{0:X8}' -f $Number
}

# Whole seconds left of the probe's budget (-Minutes); zero or less once it is spent.
function Get-SecondsLeft {
  return [int][math]::Floor($Minutes * 60 - $script:Clock.Elapsed.TotalSeconds)
}

function Fail($Problem) {
  $e = $Problem
  if ($e -is [System.Management.Automation.ErrorRecord]) { $e = $e.Exception }
  while ($e -is [System.Management.Automation.MethodInvocationException] -and $e.InnerException) { $e = $e.InnerException }
  $text = ([string]$e.Message -replace '\s+', ' ').Trim()
  if ($text.Length -gt 240) { $text = $text.Substring(0, 240) + '...' }
  return Hide ('{0} {1}: {2}' -f $e.GetType().Name, (Hex $e.HResult), $text)
}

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

function Initialize-Native {
  try {
    # -IgnoreWarnings: without it Add-Type treats a compiler warning as an error (its help), and one
    # from the environment (a LIB folder that does not exist, CS1668) would cost every native reading.
    if (-not ('BlProbe.Probe' -as [type])) { Add-Type -IgnoreWarnings -TypeDefinition $CSharp -Language CSharp }
    $script:Native = $true
  } catch {
    $script:Native = $false
    $script:NativeError = 'Add-Type: ' + (Fail $_)
  }
}

# --- Readings -----------------------------------------------------------------------------------

# windows_exporter's reading of the FVE_STATUS flags (LOCKED first: a locked volume also reports
# FULLY_ENCRYPTED and PROTECTION_ACTIVE).
function Get-FveState([uint32] $Flags) {
  if ($Flags -band 0x800) { return 'locked' }
  if ($Flags -band 0x4) { return 'off' }
  if (-not ($Flags -band 0x1)) { return 'unknown' }
  $paused = ($Flags -band 0xC0) -ne 0
  if ($Flags -band 0x20) { if ($paused) { return 'encryption paused' } return 'encrypting' }
  if ($Flags -band 0x10) { if ($paused) { return 'decryption paused' } return 'decrypting' }
  if (-not ($Flags -band 0x8)) { return 'unknown' }
  if ($Flags -band 0x1000) { return 'on' }
  if (($Flags -band 0x400) -and -not ($Flags -band 0x300)) { return 'clear key, no protector' }
  return 'suspended'
}

function Read-Shell([string] $Path, [string] $Name) {
  if (-not $script:Native) { return [ordered]@{ error = $script:NativeError } }
  try {
    $x = [BlProbe.Probe]::Read($Path, $Name)
    $value = $null
    if ($x.HasValue) { $value = $x.Value }
    return [ordered]@{ step = $x.Step; hr = (Hex $x.Hr); vt = $x.Vt; value = $value }
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-ShellApp([string] $Letter) {
  $shell = $null; $folder = $null; $item = $null
  try {
    $shell = New-Object -ComObject Shell.Application
    $how = 'This PC'
    $item = $shell.NameSpace(17).ParseName("${Letter}:\")
    if ($null -eq $item) {
      $how = 'NameSpace'
      $folder = $shell.NameSpace("${Letter}:\")
      if ($null -ne $folder) { $item = $folder.Self }
    }
    if ($null -eq $item) { return [ordered]@{ error = 'no shell item' } }
    $value = $item.ExtendedProperty($Property)
    $type = 'empty'
    if ($null -ne $value) { $type = $value.GetType().Name }
    foreach ($com in @($item, $folder, $shell)) { if ($null -ne $com) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($com) } }
    return [ordered]@{ how = $how; type = $type; value = $value }
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-Fve([string] $Letter) {
  if (-not $script:Native) { return [ordered]@{ error = $script:NativeError } }
  try {
    $x = [BlProbe.Probe]::Fve("\\.\${Letter}:")
    if ($x.Step -ne 'done') { return [ordered]@{ error = $x.Step } }
    if ($x.Hr -lt 0) { return [ordered]@{ error = 'hr ' + (Hex $x.Hr) } }
    return [ordered]@{ flags = (Hex $x.Flags); percent = [math]::Round($x.Percent, 1); state = (Get-FveState $x.Flags) }
  } catch { return [ordered]@{ error = Fail $_ } }
}

# manage-bde -status, English output: the state fields and the key protectors' types (the status
# shows no protector IDs).
function ConvertFrom-ManageBde([string[]] $Lines) {
  $r = [ordered]@{}
  $fields = [ordered]@{ conversion = 'Conversion Status'; percent = 'Percentage Encrypted'; method = 'Encryption Method'; protection = 'Protection Status'; lock = 'Lock Status' }
  foreach ($key in $fields.Keys) {
    foreach ($line in $Lines) {
      if ($line -match ('^\s*' + [regex]::Escape($fields[$key]) + ':\s*(.*?)\s*$')) { $r[$key] = $Matches[1]; break }
    }
  }
  $types = @()
  for ($i = 0; $i -lt $Lines.Count; $i++) {
    if ($Lines[$i] -match '^\s*Key Protectors:\s*(.*?)\s*$') {
      if ($Matches[1]) { $types += $Matches[1] }
      for ($j = $i + 1; $j -lt $Lines.Count; $j++) {
        $type = $Lines[$j].Trim()
        if (-not $type -or $type -match ':') { break }
        $types += $type
      }
      break
    }
  }
  $r.protectors = $types -join ', '
  return $r
}

function Read-ManageBde([string] $Letter) {
  if (-not (Test-Path -LiteralPath $ManageBde)) { return [ordered]@{ error = 'manage-bde.exe absent' } }
  try {
    $run = Invoke-Native $ManageBde @('-status', "${Letter}:")
    $r = ConvertFrom-ManageBde $run.Lines
    $r.exit = Hex $run.Code
    if ($run.Code -ne 0) {
      $line = [string]($run.Lines | Where-Object { $_ -match 'ERROR' } | Select-Object -First 1)
      $r.error = 'exit ' + (Hex $run.Code) + ' ' + (Hide $line.Trim())
    }
    return $r
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-Wmi([string] $Letter) {
  try {
    $volume = Get-CimInstance -Namespace $WmiNamespace -ClassName 'Win32_EncryptableVolume' -Filter "DriveLetter='${Letter}:'" -ErrorAction Stop
    if ($null -eq $volume) { return [ordered]@{ error = 'no Win32_EncryptableVolume for the drive' } }
    $p = Invoke-CimMethod -InputObject $volume -MethodName 'GetProtectionStatus' -ErrorAction Stop
    $c = Invoke-CimMethod -InputObject $volume -MethodName 'GetConversionStatus' -Arguments @{ PrecisionFactor = [uint32]0 } -ErrorAction Stop
    $l = Invoke-CimMethod -InputObject $volume -MethodName 'GetLockStatus' -ErrorAction Stop
    $r = [ordered]@{ protection = $p.ProtectionStatus; conversion = $c.ConversionStatus; percent = $c.EncryptionPercentage; flags = $c.EncryptionFlags; lock = $l.LockStatus }
    $codes = @(@($p.ReturnValue, $c.ReturnValue, $l.ReturnValue) | ForEach-Object { Hex $_ })
    if (@($codes | Where-Object { $_ -ne '0x00000000' }).Count -gt 0) { $r.returns = $codes -join '/' }
    return $r
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-BitLockerModule([string] $Letter) {
  try {
    $v = Get-BitLockerVolume -MountPoint "${Letter}:" -ErrorAction Stop
    return [ordered]@{ volume = [string]$v.VolumeStatus; protection = [string]$v.ProtectionStatus; lock = [string]$v.LockStatus; percent = $v.EncryptionPercentage }
  } catch { return [ordered]@{ error = Fail $_ } }
}

# One drive, read every way this account can try. -Full adds the documented tools.
function Read-Drive([string] $Letter, [switch] $Full) {
  $r = [ordered]@{}
  $r.shell = Read-Shell "${Letter}:\" $Property
  $r.requiresAdmin = Read-Shell "${Letter}:\" $RequiresAdminProperty
  $r.shellApp = Read-ShellApp $Letter
  $r.fve = Read-Fve $Letter
  if ($Full) {
    $r.manageBde = Read-ManageBde $Letter
    $r.wmi = Read-Wmi $Letter
    $r.module = Read-BitLockerModule $Letter
  }
  return $r
}

# Machine-wide values a standard user may or may not read: the registry's BitLockerStatus, the
# paging files' drives, hibernation and the crash dump's files.
function Read-Machine {
  $r = [ordered]@{}
  $r.bootStatus = $(try {
      $k = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\BitLockerStatus' -ErrorAction Stop
      if ($null -eq $k.BootStatus) { 'no BootStatus value' } else { [string]$k.BootStatus }
    } catch { Fail $_ })
  $r.pagefilesWmi = $(try { (@(Get-CimInstance -ClassName Win32_PageFileUsage -ErrorAction Stop) | ForEach-Object { $_.Name.Substring(0, 1).ToUpper() }) -join ',' } catch { Fail $_ })
  $r.pagefilesRegistry = $(try {
      $v = (Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management' -ErrorAction Stop).ExistingPageFiles
      (@($v) | ForEach-Object { if ($_ -match '([A-Za-z]):\\') { $Matches[1].ToUpper() } }) -join ','
    } catch { Fail $_ })
  $r.hibernate = $(try { [string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' -ErrorAction Stop).HibernateEnabled } catch { Fail $_ })
  $r.dumpFile = $(try { [string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\CrashControl' -ErrorAction Stop).DumpFile } catch { Fail $_ })
  $r.dedicatedDumpFile = $(try { [string](Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\CrashControl' -ErrorAction Stop).DedicatedDumpFile } catch { Fail $_ })
  return $r
}

function Get-Account {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  $groups = @($id.Groups | ForEach-Object { $_.Value })
  $whoami = (Invoke-Native 'whoami.exe' @('/groups', '/fo', 'csv')).Lines -join "`n"
  $integrity = 'unknown'
  foreach ($level in @(@('S-1-16-16384', 'System'), @('S-1-16-12288', 'High'), @('S-1-16-8192', 'Medium'), @('S-1-16-4096', 'Low'))) {
    if ($whoami -match [regex]::Escape($level[0])) { $integrity = $level[1]; break }
  }
  return [ordered]@{
    administrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    interactive = $groups -contains 'S-1-5-4'
    batch = $groups -contains 'S-1-5-3'
    service = $groups -contains 'S-1-5-6'
    integrity = $integrity
    session = [Diagnostics.Process]::GetCurrentProcess().SessionId
  }
}

# --- Reader mode: one account's reading, as JSON -----------------------------------------------

if ($Mode -eq 'Reader') {
  $result = [ordered]@{}
  try {
    Initialize-Native
    $result.native = $script:Native
    $result.account = Get-Account
    $result.drives = [ordered]@{}
    foreach ($letter in @($Drives -split ',' | Where-Object { $_ })) { $result.drives[$letter] = Read-Drive $letter -Full:$Full }
    if ($Full) { $result.machine = Read-Machine }
  } catch { $result.error = Fail $_ }
  [IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject $result -Depth 8))
  exit 0
}

# --- Main mode ----------------------------------------------------------------------------------

function Get-Tools {
  return [ordered]@{
    feature = $(try { if (Get-Command -Name 'Get-WindowsFeature' -ErrorAction SilentlyContinue) { [string](Get-WindowsFeature -Name 'BitLocker').InstallState } else { 'not Windows Server' } } catch { Fail $_ })
    manageBde = Test-Path -LiteralPath $ManageBde
    module = [bool](Get-Module -ListAvailable -Name 'BitLocker')
    fveapi = Test-Path -LiteralPath (Join-Path $env:windir 'System32\fveapi.dll')
    wmiClass = $(try { [void](Get-CimClass -Namespace $WmiNamespace -ClassName 'Win32_EncryptableVolume' -ErrorAction Stop); 'present' } catch { Fail $_ })
    bdesvc = $(try { $s = Get-Service -Name 'BDESVC' -ErrorAction Stop; '{0}, {1}' -f $s.Status, $s.StartType } catch { 'absent' })
    fvevol = $(try { $d = Get-CimInstance -ClassName Win32_SystemDriver -Filter "Name='fvevol'" -ErrorAction Stop; if ($d) { '{0}, {1}' -f $d.State, $d.StartMode } else { 'absent' } } catch { Fail $_ })
  }
}

function Get-Facts {
  $os = Get-CimInstance -ClassName Win32_OperatingSystem
  $policy = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction SilentlyContinue
  $r = [ordered]@{
    windows = '{0} {1}, build {2}' -f $os.Caption, $os.Version, $os.BuildNumber
    productType = $(switch ($os.ProductType) { 1 { 'workstation' } 2 { 'domain controller' } 3 { 'server' } default { [string]$os.ProductType } })
    architecture = $env:PROCESSOR_ARCHITECTURE
    image = ('{0} {1}' -f $env:ImageOS, $env:ImageVersion).Trim()
    enableLua = $policy.EnableLUA
    consentPromptBehaviorAdmin = $policy.ConsentPromptBehaviorAdmin
    account = Get-Account
    tools = Get-Tools
    drives = (@(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3') | ForEach-Object { '{0} {1}' -f $_.DeviceID, $_.FileSystem }) -join ', '
    machine = Read-Machine
    propertyKey = $script:NativeError
    requiresAdminKey = $script:NativeError
    labels = $null
    verbs = @()
  }
  if ($script:Native) {
    try {
      $r.propertyKey = [BlProbe.Probe]::Key($Property)
      $r.requiresAdminKey = [BlProbe.Probe]::Key($RequiresAdminProperty)
      foreach ($key in @($r.propertyKey, $r.requiresAdminKey)) {
        if ($key -match '^\{([0-9a-fA-F-]{36})\}') { $script:PublicGuids += $Matches[1].ToLowerInvariant() }
      }
      $r.labels = (@(0..10) | ForEach-Object { '{0} {1}' -f $_, [BlProbe.Probe]::Label($Property, $_) }) -join '; '
    } catch { $r.labels = Fail $_ }
  }
  # Microsoft's own use of the values: the drive verbs' AppliesTo rules (HKCR\Drive\shell).
  $r.verbs = @(Get-ChildItem -LiteralPath 'Registry::HKEY_CLASSES_ROOT\Drive\shell' -ErrorAction SilentlyContinue | ForEach-Object {
      $applies = (Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue).AppliesTo
      if ($applies -and $applies -match 'BitLocker') { '{0}: {1}' -f $_.PSChildName, $applies }
    })
  return $r
}

# The standard user: a new local account in Users only, with rights on the work folder.
function New-ProbeUser {
  $name = 'blp' + [guid]::NewGuid().ToString('N').Substring(0, 12)
  $script:Secrets.Add($name)
  Write-Host "::add-mask::$name"
  $plain = New-Password
  $secure = ConvertTo-SecureString -String $plain -AsPlainText -Force
  $script:User = @{ Name = $name; Plain = $plain; Secure = $secure; Sid = $null }
  New-LocalUser -Name $name -Password $secure -PasswordNeverExpires -AccountNeverExpires -Description 'D4 BitLocker probe' | Out-Null
  $script:User.Sid = (Get-LocalUser -Name $name).SID
  try { Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $name -ErrorAction Stop }
  catch { if ([string]$_.FullyQualifiedErrorId -notlike '*MemberExists*') { throw } }
  $grant = Invoke-Native 'icacls.exe' @($Work, '/grant', ('*{0}:(OI)(CI)M' -f $script:User.Sid.Value))
  if ($grant.Code -ne 0) { throw ('icacls exit ' + (Hex $grant.Code)) }
  return [ordered]@{ created = $true; seclogon = $(try { Start-SecondaryLogon } catch { Fail $_ }) }
}

# CreateProcessWithLogonW, the interactive reader's logon, goes through the Secondary Logon service:
# started if it is not running (set to Manual first if the image disables it). Its state before and after.
function Start-SecondaryLogon {
  $s = Get-Service -Name 'seclogon' -ErrorAction Stop
  $before = '{0}, {1}' -f $s.Status, $s.StartType
  if ([string]$s.StartType -eq 'Disabled') { Set-Service -Name 'seclogon' -StartupType Manual -ErrorAction Stop }
  if ([string](Get-Service -Name 'seclogon').Status -ne 'Running') { Start-Service -Name 'seclogon' -ErrorAction Stop }
  $s = Get-Service -Name 'seclogon' -ErrorAction Stop
  return 'was {0}; now {1}, {2}' -f $before, $s.Status, $s.StartType
}

# A scheduled task with the user's stored password and the limited run level: a batch logon
# (Task Scheduler grants "Log on as a batch job" itself). Returns the task's last result.
function Invoke-TaskReader([string[]] $Argv, [string] $OutFile, [int] $Seconds) {
  $action = New-ScheduledTaskAction -Execute $WindowsPowerShell -Argument ($Argv -join ' ') -WorkingDirectory $Work
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $TaskName -Action $action -Settings $settings -User ('{0}\{1}' -f $env:COMPUTERNAME, $script:User.Name) -Password $script:User.Plain -RunLevel Limited -Force | Out-Null
  try {
    Start-ScheduledTask -TaskName $TaskName
    $watch = [Diagnostics.Stopwatch]::StartNew()
    while ($watch.Elapsed.TotalSeconds -lt $Seconds) {
      Start-Sleep -Milliseconds 500
      $state = [string](Get-ScheduledTask -TaskName $TaskName).State
      if ($state -eq 'Running' -or $state -eq 'Queued') { continue }
      if (Test-Path -LiteralPath $OutFile) { break }
      $last = (Get-ScheduledTaskInfo -TaskName $TaskName).LastTaskResult
      # 0x41301: running; 0x41303: not run yet.
      if ($watch.Elapsed.TotalSeconds -gt 5 -and $last -ne 0x41301 -and $last -ne 0x41303) { break }
    }
    return (Get-ScheduledTaskInfo -TaskName $TaskName).LastTaskResult
  } finally {
    # Stopped first, so that a run that has not ended does not outlive its task.
    try { Stop-ScheduledTask -TaskName $TaskName -ErrorAction Stop } catch { }
    try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop } catch { }
  }
}

# A reader's process, the 'admin' and 'logon' ways (the logon through CreateProcessWithLogonW, with
# the standard user's profile): a function of its own, so that the probe's tests can stand in for it.
function Start-ReaderProcess([string] $How, [string[]] $Argv) {
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $WindowsPowerShell
  $start.Arguments = $Argv -join ' '
  $start.UseShellExecute = $false
  $start.WorkingDirectory = $Work
  if ($How -eq 'logon') {
    $start.UserName = $script:User.Name
    $start.Domain = '.'
    $start.Password = $script:User.Secure
    $start.LoadUserProfile = $true
  } else {
    $start.CreateNoWindow = $true
  }
  return [System.Diagnostics.Process]::Start($start)
}

# A reading in a new process: 'admin' (this account), 'logon' (the standard user through
# CreateProcessWithLogonW: interactive logon, its profile and its own environment) or 'task'.
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) {
  if ($How -ne 'admin' -and -not ($script:User -and $script:User.Sid)) { return [ordered]@{ error = 'no standard user' } }
  if ($script:Hung -contains $How) { return [ordered]@{ error = 'not read: an earlier reading this way got no answer in time' } }
  # Up to 120 s, and never past the probe's budget.
  $wait = [math]::Min(120, (Get-SecondsLeft))
  if ($wait -lt 20) { return [ordered]@{ error = 'not read: the probe''s time budget is spent' } }
  $outFile = Join-Path $Work ('reader-' + [guid]::NewGuid().ToString('N') + '.json')
  $argv = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Work 'bitlocker-probe.ps1'), '-Mode', 'Reader', '-Drives', ($Letters -join ','), '-Out', $outFile)
  if ($Full) { $argv += '-Full' }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  try {
    if ($How -eq 'task') {
      $code = Invoke-TaskReader $argv $outFile $wait
      # 0x41301: the task was still running when the wait ended.
      if ($code -eq 0x41301 -and -not (Test-Path -LiteralPath $outFile)) {
        $script:Hung += $How
        return [ordered]@{ error = 'no answer within {0} s' -f $wait }
      }
    } else {
      $process = Start-ReaderProcess $How $argv
      if (-not $process.WaitForExit($wait * 1000)) {
        try { $process.Kill() } catch { }
        $script:Hung += $How
        return [ordered]@{ error = 'no answer within {0} s' -f $wait }
      }
      $code = $process.ExitCode
    }
    if (-not (Test-Path -LiteralPath $outFile)) { return [ordered]@{ error = 'no output; exit or task result ' + (Hex $code) } }
    $result = [IO.File]::ReadAllText($outFile) | ConvertFrom-Json
    Remove-Item -LiteralPath $outFile -Force -ErrorAction SilentlyContinue
    $result | Add-Member -NotePropertyName seconds -NotePropertyValue ([math]::Round($watch.Elapsed.TotalSeconds, 1)) -Force
    return $result
  } catch { return [ordered]@{ error = Fail $_ } }
}

function Read-Fixed([string[]] $Letters, [string] $When = '') {
  $r = [ordered]@{ admin = [ordered]@{} }
  foreach ($letter in $Letters) { $r.admin[$letter] = Read-Drive $letter -Full }
  $r.adminProcess = Invoke-Reader 'admin' $Letters
  $r.userLogon = Invoke-Reader 'logon' $Letters -Full
  $r.userTask = Invoke-Reader 'task' $Letters -Full
  foreach ($letter in $Letters) {
    Write-Reading ('Fixed drive {0}:{1}' -f $letter, $When) $r.admin.$letter (Get-ReaderDrive $r.adminProcess $letter) (Get-ReaderDrive $r.userLogon $letter) (Get-ReaderDrive $r.userTask $letter)
  }
  return $r
}

# The feature's install in a job of its own, within its limit. One that has not finished by then is
# stopped, and finished says so: what needs the feature (C: read again, the VHDX's states) is then
# not read, since a half-made install would pass for one that needs its restart. The job is removed
# either way.
function Install-BitLockerFeature {
  $r = [ordered]@{ finished = $false }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  # Up to 8 minutes, and at least 4 of the budget left for the VHDX's states after it.
  $limit = [math]::Max(30, [math]::Min(480, (Get-SecondsLeft) - 240))
  $r.limit = $limit
  $job = Start-Job -ScriptBlock { Install-WindowsFeature -Name 'BitLocker' -IncludeManagementTools -ErrorAction Stop }
  try {
    $null = Wait-Job -Job $job -Timeout $limit
    if ($job.State -eq 'Completed' -or $job.State -eq 'Failed') {
      $r.finished = $true
      try {
        $x = Receive-Job -Job $job -ErrorAction Stop
        $r.success = [string]$x.Success
        $r.restartNeeded = [string]$x.RestartNeeded
        $r.exitCode = [string]$x.ExitCode
        $r.features = (@($x.FeatureResult) | ForEach-Object { [string]$_.Name }) -join ', '
      } catch { $r.error = Fail $_ }
    } else {
      $r.error = 'not finished within ' + $limit + ' s (state ' + $job.State + '); stopped'
      try { Stop-Job -Job $job -ErrorAction Stop } catch { $r.error += ' (Stop-Job: ' + (Fail $_) + ')' }
    }
  } finally {
    try { Remove-Job -Job $job -Force -ErrorAction Stop } catch { }
  }
  $r.seconds = [math]::Round($watch.Elapsed.TotalSeconds)
  $r.tools = Get-Tools
  return $r
}

# Steps 2 and 3: on Windows Server without BitLocker, the feature's install and C: read again; then
# the VHDX's states. Neither runs on an install that did not finish within its limit.
function Invoke-FeatureAndVhd($Report) {
  $notReached = $null
  if (-not $SkipInstall -and $Report.facts.tools.feature -match '^(Available|Removed)$') {
    Write-Host 'BitLocker probe: Install-WindowsFeature BitLocker'
    $Report.install = Install-BitLockerFeature
    if ($Report.install.finished) { $Report.fixedAfterInstall = Read-Fixed @('C') ' (after the install)' }
    else {
      $notReached = 'not reached: the feature''s install did not finish within {0} s' -f $Report.install.limit
      Write-Host ('BitLocker probe: ' + $notReached)
    }
  }
  if (-not $SkipVhd) {
    if ($notReached) { $Report.vhd = [ordered]@{ error = $notReached } }
    else { $Report.vhd = $(try { Invoke-Vhd } catch { [ordered]@{ error = Fail $_ } }) }
  }
}

function Get-FreeLetter {
  $used = @([IO.DriveInfo]::GetDrives() | ForEach-Object { $_.Name.Substring(0, 1).ToUpper() })
  foreach ($candidate in @('Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y')) { if ($used -notcontains $candidate) { return $candidate } }
  throw 'no free drive letter'
}

# A script block's error as text, or $null when it worked.
function Act([scriptblock] $Block) {
  try { & $Block | Out-Null; return $null } catch { return Fail $_ }
}

# manage-bde with arguments; its output is not kept (protector commands print protector IDs).
function Invoke-Bde([string[]] $Arguments) {
  $run = Invoke-Native $ManageBde $Arguments
  if ($run.Code -eq 0) { return $null }
  $line = [string]($run.Lines | Where-Object { $_ -match 'ERROR' } | Select-Object -First 1)
  return 'manage-bde {0}: exit {1} {2}' -f $Arguments[0], (Hex $run.Code), (Hide $line.Trim())
}

function Wait-Conversion([string] $Letter, [string] $Until, [int] $Seconds) {
  # Never past the budget, less a minute for the state's reading.
  $Seconds = [math]::Min($Seconds, (Get-SecondsLeft) - 60)
  if ($Seconds -le 0) { return 'not waited for {0}: the probe''s time budget is spent' -f $Until }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  while ($watch.Elapsed.TotalSeconds -lt $Seconds) {
    $status = $(try { [string](Get-BitLockerVolume -MountPoint "${Letter}:" -ErrorAction Stop).VolumeStatus } catch { '' })
    if ($status -eq $Until) { return '{0} after {1} s' -f $Until, [math]::Round($watch.Elapsed.TotalSeconds) }
    Start-Sleep -Seconds 2
  }
  return 'not {0} within {1} s' -f $Until, $Seconds
}

function Add-Snapshot($Steps, [string] $Name, [string] $Letter, [object[]] $Actions) {
  $s = [ordered]@{ step = $Name; actions = (@($Actions | Where-Object { $_ }) -join '; ') }
  $s.fveBefore = Read-Fve $Letter
  $s.admin = Read-Drive $Letter -Full
  $s.adminProcess = Invoke-Reader 'admin' @($Letter)
  $s.userLogon = Invoke-Reader 'logon' @($Letter)
  $s.userTask = Invoke-Reader 'task' @($Letter)
  $s.fveAfter = Read-Fve $Letter
  [void]$Steps.Add($s)
  Write-Reading ('VHDX step "{0}"' -f $Name) $s.admin (Get-ReaderDrive $s.adminProcess $Letter) (Get-ReaderDrive $s.userLogon $Letter) (Get-ReaderDrive $s.userTask $Letter) $s.fveBefore $s.fveAfter
}

# Whether there is time for the VHDX's next state; if not, the table stops before it, saying why.
function Test-Budget($R, [string] $Next) {
  if ((Get-SecondsLeft) -ge 90) { return $true }
  $R.error = 'stopped before "{0}": the probe''s time budget ({1} minutes) is spent' -f $Next, $Minutes
  Write-Host ('BitLocker probe: ' + $R.error)
  return $false
}

function Invoke-Vhd {
  $steps = New-Object System.Collections.ArrayList
  $r = [ordered]@{ steps = $steps }
  $letter = Get-FreeLetter
  $r.letter = $letter
  $file = Join-Path $Work 'probe.vhdx'
  $create = Join-Path $Work 'create.txt'
  Set-Content -LiteralPath $create -Encoding ASCII -Value @(
    ('create vdisk file="{0}" maximum=2048 type=expandable' -f $file),
    'attach vdisk',
    'create partition primary',
    'format fs=ntfs quick label=blprobe',
    ('assign letter={0}' -f $letter)
  )
  $script:VhdFile = $file
  $run = Invoke-Native 'diskpart.exe' @('/s', $create)
  if ($run.Code -ne 0 -or -not (Test-Path -LiteralPath "${letter}:\")) {
    $r.error = 'diskpart exit {0}: {1}' -f (Hex $run.Code), (Hide (@($run.Lines | Where-Object { $_ -match 'error' }) -join ' '))
    return $r
  }
  $secure = ConvertTo-SecureString -String (New-Password) -AsPlainText -Force
  $mount = "${letter}:"

  Add-Snapshot $steps 'off (a new NTFS volume)' $letter @()
  if (-not (Test-Budget $r 'encryption paused')) { return $r }
  $enable = Act { Enable-BitLocker -MountPoint $mount -EncryptionMethod XtsAes128 -PasswordProtector -Password $secure -ErrorAction Stop }
  if ($enable) {
    $r.error = 'Enable-BitLocker: ' + $enable
    return $r
  }
  Add-Snapshot $steps 'encryption paused' $letter @('Enable-BitLocker -PasswordProtector (full volume)', (Invoke-Bde @('-pause', $mount)))
  if (-not (Test-Budget $r 'encrypting')) { return $r }
  Add-Snapshot $steps 'encrypting' $letter @((Invoke-Bde @('-resume', $mount)))
  if (-not (Test-Budget $r 'on')) { return $r }
  Add-Snapshot $steps 'on' $letter @((Wait-Conversion $letter 'FullyEncrypted' 300))

  if (-not (Test-Budget $r 'suspended')) { return $r }
  $suspend = Act { Suspend-BitLocker -MountPoint $mount -ErrorAction Stop }
  $how = 'Suspend-BitLocker'
  if ($suspend) { $how = 'Suspend-BitLocker failed (' + $suspend + '); manage-bde -protectors -disable'; $suspend = Invoke-Bde @('-protectors', '-disable', $mount) }
  Add-Snapshot $steps 'suspended' $letter @($how, $suspend)
  if (-not (Test-Budget $r 'clear key, no key protector')) { return $r }
  Add-Snapshot $steps 'clear key, no key protector' $letter @('manage-bde -protectors -delete (all)', (Invoke-Bde @('-protectors', '-delete', $mount)))
  if (-not (Test-Budget $r 'on (password protector added, resumed)')) { return $r }
  $added = Act { Add-BitLockerKeyProtector -MountPoint $mount -PasswordProtector -Password $secure -ErrorAction Stop }
  $resumed = Act { Resume-BitLocker -MountPoint $mount -ErrorAction Stop }
  Add-Snapshot $steps 'on (password protector added, resumed)' $letter @($added, $resumed)
  if (-not (Test-Budget $r 'locked')) { return $r }
  Add-Snapshot $steps 'locked' $letter @((Act { Lock-BitLocker -MountPoint $mount -ForceDismount -ErrorAction Stop }))
  if (-not (Test-Budget $r 'on (unlocked)')) { return $r }
  Add-Snapshot $steps 'on (unlocked)' $letter @((Act { Unlock-BitLocker -MountPoint $mount -Password $secure -ErrorAction Stop }))

  if (-not (Test-Budget $r 'decryption paused')) { return $r }
  $disable = Act { Disable-BitLocker -MountPoint $mount -ErrorAction Stop }
  Add-Snapshot $steps 'decryption paused' $letter @('Disable-BitLocker', $disable, (Invoke-Bde @('-pause', $mount)))
  if (-not (Test-Budget $r 'decrypting')) { return $r }
  Add-Snapshot $steps 'decrypting' $letter @((Invoke-Bde @('-resume', $mount)))
  if (-not (Test-Budget $r 'off (decrypted)')) { return $r }
  Add-Snapshot $steps 'off (decrypted)' $letter @((Wait-Conversion $letter 'FullyDecrypted' 300))

  # Used-space-only encryption: on a nearly empty volume it ends within seconds.
  if (-not (Test-Budget $r 'on (used space only)')) { return $r }
  $usedOnly = Act { Enable-BitLocker -MountPoint $mount -EncryptionMethod XtsAes128 -UsedSpaceOnly -PasswordProtector -Password $secure -ErrorAction Stop }
  $wait = $null
  if (-not $usedOnly) { $wait = Wait-Conversion $letter 'FullyEncrypted' 120 }
  Add-Snapshot $steps 'on (used space only)' $letter @('Enable-BitLocker -UsedSpaceOnly -PasswordProtector', $usedOnly, $wait)
  return $r
}

function Remove-ProbeState {
  $r = [ordered]@{}
  if ($script:VhdFile -and (Test-Path -LiteralPath $script:VhdFile)) {
    $detach = Join-Path $Work 'detach.txt'
    Set-Content -LiteralPath $detach -Encoding ASCII -Value @(('select vdisk file="{0}"' -f $script:VhdFile), 'detach vdisk')
    $r.detach = 'diskpart exit ' + (Hex (Invoke-Native 'diskpart.exe' @('/s', $detach)).Code)
  }
  try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop } catch { }
  if ($script:User) {
    $r.user = $(try { Remove-LocalUser -Name $script:User.Name -ErrorAction Stop; 'removed' } catch { Fail $_ })
    if ($script:User.Sid) {
      $sid = $script:User.Sid.Value
      $r.profile = 'not found'
      for ($attempt = 0; $attempt -lt 5; $attempt++) {
        $r.profile = $(try {
            $p = @(Get-CimInstance -ClassName Win32_UserProfile -ErrorAction Stop | Where-Object { $_.SID -eq $sid })
            if ($p.Count -gt 0) { $p | Remove-CimInstance -ErrorAction Stop; 'removed' } else { 'none' }
          } catch { Fail $_ })
        if ($r.profile -eq 'removed' -or $r.profile -eq 'none') { break }
        Start-Sleep -Seconds 2
      }
    }
  }
  $r.folder = $(try { Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction Stop; 'removed' } catch { Fail $_ })
  return $r
}

# --- The report: Markdown in the log and the job's summary --------------------------------------

function Cell($Text) {
  if ($null -eq $Text) { return '-' }
  $t = (Hide ([string]$Text)) -replace '[\r\n]+', ' ' -replace '\|', '/'
  $t = $t.Trim()
  if ($t.Length -gt 110) { $t = $t.Substring(0, 110) + '...' }
  if (-not $t) { return '-' }
  return $t
}

function Show-Shell($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return 'error: ' + $X.error }
  if ($X.step -ne 'done') { return 'fails at ' + $X.step + ', ' + $X.hr }
  if ($null -ne $X.value) { return [string]$X.value }
  $t = 'empty (vt ' + $X.vt + ')'
  if ($X.hr -and $X.hr -ne '0x00000000') { $t += ', ' + $X.hr }
  return $t
}

function Show-ShellApp($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return 'error: ' + $X.error }
  if ($X.type -eq 'empty') { return 'empty' }
  return [string]$X.value
}

function Show-Fve($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return $X.error }
  return '{0} ({1}, {2}%)' -f $X.state, $X.flags, $X.percent
}

function Show-Bde($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error -and -not $X.conversion) { return $X.error }
  return '{0}; {1}; {2}; {3}' -f $X.conversion, $X.protection, $X.lock, $X.protectors
}

function Show-Wmi($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return $X.error }
  $t = '{0}/{1}/{2}' -f $X.protection, $X.conversion, $X.lock
  if ($X.returns) { $t += ' (' + $X.returns + ')' }
  return $t
}

function Show-Module($X) {
  if ($null -eq $X) { return '-' }
  if ($X.error) { return $X.error }
  return '{0}; {1}; {2}' -f $X.volume, $X.protection, $X.lock
}

function Show-Account($R) {
  if ($null -eq $R) { return '-' }
  if ($R.error) { return 'error: ' + $R.error }
  $a = $R.account
  if ($null -eq $a) { return '-' }
  $t = 'administrator {0}, interactive {1}, batch {2}, integrity {3}, session {4}' -f $a.administrator, $a.interactive, $a.batch, $a.integrity, $a.session
  if ($null -ne $R.seconds) { $t += ', {0} s' -f $R.seconds }
  return $t
}

# A reader's drive (or why there is none) as one cell: its IShellItem2 value beside the fveapi state
# that reader read itself, just after it. A state can change between one reader and the next, so
# each value is judged against its own reader's state, not against the row's name (section 7.4).
function Show-Own($D) {
  if ($null -eq $D) { return '-' }
  if ($D.error) { return 'error: ' + $D.error }
  $t = Show-Shell $D.shell
  $f = $D.fve
  if ($null -eq $f) { return $t }
  if ($f.error) { return '{0} (fveapi: {1})' -f $t, $f.error }
  return '{0} (fveapi {1})' -f $t, $f.state
}

# Whether fveapi's state differs before and after a row's readings: the readers in between may then
# each have met a different state.
function Test-Changed($Before, $After) {
  if ($null -eq $Before -or $null -eq $After -or $Before.error -or $After.error) { return $false }
  return [string]$Before.state -ne [string]$After.state
}

# A reader's drive, or why there is none.
function Get-ReaderDrive($R, [string] $Letter) {
  if ($null -eq $R) { return $null }
  if ($R.error) { return [ordered]@{ error = $R.error } }
  if ($null -eq $R.drives) { return $null }
  return $R.drives.$Letter
}

# One drive's reading as one line of the log, printed as it is taken: the report at the end has it
# all, but a probe stopped by the step's limit never gets there.
function Write-Reading([string] $What, $Admin, $Process, $Logon, $Task, $Before, $After) {
  $parts = @(
    ('IShellItem2 (each reader''s own fveapi state): administrator {0}, new process {1}, standard user (logon) {2}, (task) {3}' -f (Cell (Show-Own $Admin)), (Cell (Show-Own $Process)), (Cell (Show-Own $Logon)), (Cell (Show-Own $Task))),
    ('manage-bde {0}; WMI P/C/L {1}' -f (Cell (Show-Bde $Admin.manageBde)), (Cell (Show-Wmi $Admin.wmi)))
  )
  if (Test-Changed $Before $After) { $parts += ('changed during the readings (fveapi {0} before, {1} after)' -f $Before.state, $After.state) }
  Write-Host (Hide ('{0}: {1}' -f $What, ($parts -join '; ')))
}

function Add-FixedTable($Lines, $Fixed) {
  [void]$Lines.Add('| Drive | Reader | BitLockerProtection (IShellItem2) | Shell.Application | fveapi | manage-bde (conversion; protection; lock; protectors) | WMI P/C/L | Get-BitLockerVolume |')
  [void]$Lines.Add('|---|---|---|---|---|---|---|---|')
  foreach ($letter in @($Fixed.admin.Keys)) {
    $rows = @(
      @('administrator, this process', $Fixed.admin.$letter),
      @('administrator, new process', (Get-ReaderDrive $Fixed.adminProcess $letter)),
      @('standard user, interactive logon', (Get-ReaderDrive $Fixed.userLogon $letter)),
      @('standard user, batch task', (Get-ReaderDrive $Fixed.userTask $letter))
    )
    foreach ($row in $rows) {
      $d = $row[1]
      if ($null -ne $d -and $d.error) {
        [void]$Lines.Add(('| {0}: | {1} | {2} | | | | | |' -f $letter, $row[0], (Cell ('error: ' + $d.error))))
        continue
      }
      $cells = @(($letter + ':'), $row[0], (Show-Shell $d.shell), (Show-ShellApp $d.shellApp), (Show-Fve $d.fve), (Show-Bde $d.manageBde), (Show-Wmi $d.wmi), (Show-Module $d.module))
      [void]$Lines.Add('| ' + ((@($cells | ForEach-Object { Cell $_ })) -join ' | ') + ' |')
    }
  }
  [void]$Lines.Add('')
  [void]$Lines.Add('- Readers: new process: ' + (Show-Account $Fixed.adminProcess) + '; logon: ' + (Show-Account $Fixed.userLogon) + '; task: ' + (Show-Account $Fixed.userTask))
  foreach ($pair in @(@('logon', $Fixed.userLogon), @('task', $Fixed.userTask))) {
    $m = $pair[1].machine
    if ($null -ne $m) {
      [void]$Lines.Add(('- Standard user ({0}): BitLockerStatus\BootStatus {1}; paging files (WMI) {2}; (registry) {3}; HibernateEnabled {4}; DumpFile {5}; DedicatedDumpFile {6}' -f $pair[0], (Cell $m.bootStatus), (Cell $m.pagefilesWmi), (Cell $m.pagefilesRegistry), (Cell $m.hibernate), (Cell $m.dumpFile), (Cell $m.dedicatedDumpFile)))
    }
  }
}

function Write-Report($Report) {
  $lines = New-Object System.Collections.ArrayList
  [void]$lines.Add('### BitLocker probe (D4)')
  [void]$lines.Add('')
  [void]$lines.Add('Values of System.Volume.BitLockerProtection as read; "empty" is VT_EMPTY. fveapi: state (flags, converted %). WMI P/C/L: GetProtectionStatus/GetConversionStatus/GetLockStatus.')
  [void]$lines.Add('')
  $f = $Report.facts
  if ($null -ne $f) {
    $t = $f.tools
    [void]$lines.Add(('- Windows: {0} ({1}, {2}); image {3}' -f $f.windows, $f.productType, $f.architecture, $f.image))
    [void]$lines.Add(('- This process: administrator {0}, integrity {1}, session {2}; UAC: EnableLUA {3}, ConsentPromptBehaviorAdmin {4}' -f $f.account.administrator, $f.account.integrity, $f.account.session, $f.enableLua, $f.consentPromptBehaviorAdmin))
    [void]$lines.Add(('- BitLocker before the probe: feature {0}; manage-bde {1}; PowerShell module {2}; fveapi.dll {3}; WMI class {4}; BDESVC {5}; fvevol {6}' -f $t.feature, $t.manageBde, $t.module, $t.fveapi, (Cell $t.wmiClass), $t.bdesvc, (Cell $t.fvevol)))
    [void]$lines.Add(('- {0}: key {1}; display labels {2}' -f $Property, $f.propertyKey, $f.labels))
    [void]$lines.Add(('- {0}: key {1}' -f $RequiresAdminProperty, $f.requiresAdminKey))
    foreach ($verb in @($f.verbs)) { [void]$lines.Add('- Drive verb ' + $verb) }
    $m = $f.machine
    [void]$lines.Add(('- Fixed drives: {0}; paging files (WMI) {1}, (registry) {2}; HibernateEnabled {3}; DumpFile {4}; DedicatedDumpFile {5}; BitLockerStatus\BootStatus {6}' -f $f.drives, (Cell $m.pagefilesWmi), (Cell $m.pagefilesRegistry), (Cell $m.hibernate), (Cell $m.dumpFile), (Cell $m.dedicatedDumpFile), (Cell $m.bootStatus)))
  }
  if ($null -ne $Report.user -and $Report.user.error) { [void]$lines.Add('- Standard user: not created: ' + (Cell $Report.user.error)) }
  if ($null -ne $Report.user -and $Report.user.created) { [void]$lines.Add('- Standard user: created (Users only); Secondary Logon service ' + (Cell $Report.user.seclogon)) }
  if ($null -ne $Report.fixed) {
    [void]$lines.Add('')
    [void]$lines.Add('#### Fixed drives')
    [void]$lines.Add('')
    Add-FixedTable $lines $Report.fixed
  }
  if ($null -ne $Report.install) {
    $i = $Report.install
    [void]$lines.Add('')
    [void]$lines.Add('#### Install-WindowsFeature BitLocker -IncludeManagementTools (no restart)')
    [void]$lines.Add('')
    [void]$lines.Add(('- Success {0}; RestartNeeded {1}; ExitCode {2}; {3} s; features: {4}' -f $i.success, $i.restartNeeded, $i.exitCode, $i.seconds, (Cell $i.features)))
    if ($i.error) { [void]$lines.Add('- Error: ' + (Cell $i.error)) }
    $t = $i.tools
    [void]$lines.Add(('- After: feature {0}; manage-bde {1}; PowerShell module {2}; fveapi.dll {3}; WMI class {4}; BDESVC {5}; fvevol {6}' -f $t.feature, $t.manageBde, $t.module, $t.fveapi, (Cell $t.wmiClass), $t.bdesvc, (Cell $t.fvevol)))
    if ($null -ne $Report.fixedAfterInstall) {
      [void]$lines.Add('')
      Add-FixedTable $lines $Report.fixedAfterInstall
    } elseif (-not $i.finished) {
      [void]$lines.Add(('- C: read again: not reached: the install did not finish within {0} s' -f $i.limit))
    }
  }
  if ($null -ne $Report.vhd) {
    $v = $Report.vhd
    [void]$lines.Add('')
    $where = ''
    if ($v.letter) { $where = ' ({0}:)' -f $v.letter }
    [void]$lines.Add(('#### A 2 GB VHDX{0}, NTFS, password protector, through BitLocker''s states' -f $where))
    [void]$lines.Add('')
    if ($v.error) { [void]$lines.Add('- Stopped: ' + (Cell $v.error)) }
  }
  if ($null -ne $Report.vhd -and @($Report.vhd.steps | Where-Object { $_ }).Count -gt 0) {
    $v = $Report.vhd
    [void]$lines.Add('Each IShellItem2 value has its own reader''s fveapi state beside it; manage-bde and WMI are read once, at the row''s start. A row whose fveapi state differs before and after its readings is marked "changed during the readings": judge each value against its own reader''s state.')
    [void]$lines.Add('')
    [void]$lines.Add('| Step | fveapi before | IShellItem2, administrator, same process | Shell.Application, administrator | IShellItem2, administrator, new process | IShellItem2, standard user, logon | IShellItem2, standard user, task | manage-bde, at the start | WMI P/C/L, at the start | fveapi after | Actions |')
    [void]$lines.Add('|---|---|---|---|---|---|---|---|---|---|---|')
    foreach ($s in @($v.steps | Where-Object { $_ })) {
      $logon = Get-ReaderDrive $s.userLogon $v.letter
      $task = Get-ReaderDrive $s.userTask $v.letter
      $process = Get-ReaderDrive $s.adminProcess $v.letter
      $step = $s.step
      if (Test-Changed $s.fveBefore $s.fveAfter) { $step = '{0} (changed during the readings)' -f $step }
      $cells = @(
        $step, (Show-Fve $s.fveBefore), (Show-Own $s.admin), (Show-ShellApp $s.admin.shellApp),
        (Show-Own $process), (Show-Own $logon), (Show-Own $task),
        (Show-Bde $s.admin.manageBde), (Show-Wmi $s.admin.wmi), (Show-Fve $s.fveAfter), $s.actions
      )
      [void]$lines.Add('| ' + ((@($cells | ForEach-Object { Cell $_ })) -join ' | ') + ' |')
    }
  }
  if ($Report.error) { [void]$lines.Add(''); [void]$lines.Add('- Probe error: ' + (Cell $Report.error)) }
  if ($null -ne $Report.cleanup) {
    $c = $Report.cleanup
    [void]$lines.Add('')
    [void]$lines.Add(('- Cleanup: VHDX {0}; user {1}; profile {2}; folder {3}' -f (Cell $c.detach), (Cell $c.user), (Cell $c.profile), (Cell $c.folder)))
  }
  [void]$lines.Add(('- Time: {0} s, against a budget of {1} minutes' -f [math]::Round($script:Clock.Elapsed.TotalSeconds), $Minutes))
  $text = Hide ($lines -join "`n")
  Write-Host $text
  if ($env:GITHUB_STEP_SUMMARY) { [IO.File]::AppendAllText($env:GITHUB_STEP_SUMMARY, $text + "`n") }
  Write-Host '::group::The probe''s readings (JSON)'
  Write-Host (Hide (ConvertTo-Json -InputObject $Report -Depth 12))
  Write-Host '::endgroup::'
}

$report = [ordered]@{}
try {
  Initialize-Native
  New-Item -ItemType Directory -Path $Work -Force | Out-Null
  Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $Work 'bitlocker-probe.ps1') -Force
  $report.facts = Get-Facts
  Write-Host 'BitLocker probe: facts read'
  $letters = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID.Substring(0, 1).ToUpper() })
  $report.user = $(try { New-ProbeUser } catch { [ordered]@{ error = Fail $_ } })
  $report.fixed = Read-Fixed $letters
  Write-Host ('BitLocker probe: fixed drives read ({0})' -f ($letters -join ', '))
  Invoke-FeatureAndVhd $report
} catch {
  $report.error = Fail $_
} finally {
  $report.cleanup = $(try { Remove-ProbeState } catch { [ordered]@{ folder = Fail $_ } })
}
try { Write-Report $report }
catch {
  # The readings as JSON at least, if the report's own formatting fails on something unforeseen.
  Write-Host ('BitLocker probe: the report could not be written: ' + (Fail $_))
  Write-Host (Hide (ConvertTo-Json -InputObject $report -Depth 12))
}
exit 0
