<#
.SYNOPSIS
  D4 probe: can a standard user's process tell whether a drive is protected by BitLocker?

.DESCRIPTION
  For the Desktop workflow, run by hand only: the Windows job's last step (workflow_dispatch with
  the bitlocker_probe input, on Windows Server), and the Windows 11 Arm job (with windows_11_arm, on
  a client edition of Windows 11). On the runner it compares every way of reading a drive's BitLocker
  state, as the administrator (elevated), as a new administrator account through its own logon
  (unelevated, as most members run) and as a new standard user:
    - the shell property System.Volume.BitLockerProtection, the app's planned route, through
      IShellItem2::GetProperty on a new shell item for the drive's root ("C:\"), and through
      Shell.Application's ExtendedProperty;
    - fveapi.dll's FveGetStatusW (undocumented; windows_exporter reads it the same way);
    - manage-bde -status, Get-BitLockerVolume and WMI's Win32_EncryptableVolume (documented).
  Steps, each recorded whether it works or not, the next one running either way:
    0. facts: Windows, this account, BitLocker's tools, the property's key and value labels, the
       shell verbs' AppliesTo rules, the drives, the paging files;
    1. every fixed drive, read every way, by each reader;
    2. on Windows Server without BitLocker: Install-WindowsFeature BitLocker, no restart; then C:
       again. A client OS (Windows 11) has no Install-WindowsFeature, and nothing is installed there:
       BitLocker is built in where the edition has it (manage-bde or its PowerShell module), and an
       edition with neither is reported as such, its step 3 not run;
    3. a VHDX of up to 16 GB (Get-VhdSize: as large as the drive allows) with a password protector
       and data written to it first (Write-VhdData: up to 25 s of it, through to the disk), taken
       through BitLocker's states: off, encryption paused, encrypting, on, locked, on (unlocked),
       decryption paused, decrypting, off (decrypted), on (used space only), suspended, clear key
       without protectors, on (password protector added, resumed); read every way at each. A new
       volume's free space converts within seconds (in run 50453379580 14 GB still ended within
       both converting rows), so the data gives the conversion its work, and the two states of an
       active conversion, encrypting and decrypting, are held (Invoke-Held): paused between
       readings, the conversion is resumed just before each reading and paused just after it;
    4. cleanup: the VHDX, the scheduled task, both accounts and their profiles, the work folder.

  Both accounts are new local accounts with random names and passwords. The administrator
  account is a member of Administrators and reads through CreateProcessWithLogonW: with UAC on,
  that interactive logon should get the filtered half of a split token, as an administrator's
  programs start. Its readers record their elevation type, integrity level and Administrators
  group; a reading from a token that was not the filtered one is marked [not unelevated] and is
  never presented as an unelevated administrator's. The standard user is a member of Users only.
  It reads two ways: through CreateProcessWithLogonW (an interactive logon with its profile
  loaded, as the app's user would be), and through a scheduled task with its stored password (a
  batch logon in session 0). A reader that gets no answer in time, such as a task that has not
  started when its wait ends (0x00041303), is not tried again. A reading of 1 beside a state its
  own reader's fveapi saw as not fully on is marked UNSAFE.

  The shipping reader (PLAN-phase8 8aa): gate_probe.exe runs the app's own protection reader
  (src-tauri/src/protection.rs, through src-tauri/examples/gate_probe.rs) as each reader, beside
  that reader's other readings of each drive and each state. Its verdict is compared with the class
  that the same reader's own fveapi state gives (Get-GateClass), and a difference is marked
  MISMATCH. The report says whether every VHDX state was reached as all three readers (the
  administrator, the administrator account unelevated, the standard user), each reader's own fveapi
  state, and the state of the flags its gate_probe read, the row's own state (Get-VhdStates), with
  the same verdict; a reader that met another state, as when a conversion ends within its row or a
  step's action fails (a paused conversion where the active one should be, or the reverse), did not
  reach it, and the pass fails. It also says what the structure checks wait on (encryption-gate.md
  section 1.5): the header after the call, the converted percentage beside 0x8, and whether the
  volume GUID form reads as the letter form.
  -GateProbe names it; by default it is the shell's debug build beside this script
  (src-tauri\target\debug\examples\gate_probe.exe, which the Windows job's cargo test builds). It is
  copied into the work folder, which every reader's account can read. Without it the probe runs as
  before, and says so.

  It prints states and values only: never a user name, SID, computer name, volume or key
  protector GUID, password or recovery password. The new accounts' names and the passwords are
  masked in the log (::add-mask::) and never printed; error texts pass through Hide.

  Its time is its own budget (-Minutes, 20 by default, inside the workflow step's 25): no new
  reading, wait or VHDX state starts once it is spent, so the cleanup and the report always come
  before the step's limit. Each drive's and each state's reading is also printed as one line as
  it is taken, so a probe that is stopped all the same leaves what it read in the log.

  Reader mode (internal): one account's reading of some drives, written to a JSON file.
  Windows PowerShell 5.1 (the C# is C# 5, for its Add-Type), on x64 or Arm64: the C# assumes no
  pointer size, does no arithmetic on a pointer, and lays out no structure for x64 alone.
#>
[CmdletBinding()]
param(
  [ValidateSet('Main', 'Reader')] [string] $Mode = 'Main',
  [string] $Drives = '',
  [string] $Out = '',
  [switch] $Full,
  [switch] $SkipInstall,
  [switch] $SkipVhd,
  [ValidateRange(2, 60)] [int] $Minutes = 20,
  [string] $GateProbe = ''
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
$script:Admin = $null
$script:VhdFile = $null
$script:Clock = [Diagnostics.Stopwatch]::StartNew()
# The ways of reading in a new process ('admin', 'filtered', 'logon', 'task') that got no answer in
# time once: not tried again, so one that hangs costs its wait once, not at every state.
$script:Hung = @()
# The shipping reader's gate_probe.exe (Read-Gate): in Reader mode as -GateProbe names it; in Main
# mode its copy in the work folder (Copy-GateProbe). $null: the readings say why there is none.
$script:GateExe = $null
if ($Mode -eq 'Reader' -and $GateProbe) { $script:GateExe = $GateProbe }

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

    // PROPVARIANT: its value at offset 8 on every Windows. 24 bytes where pointers are 8 bytes, as in
    // a 64-bit process on x64 and on Arm64 alike; 16 on 32-bit Windows, which these 24 bytes cover.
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

        [DllImport("kernel32.dll")]
        public static extern IntPtr GetCurrentProcess();

        [DllImport("advapi32.dll", SetLastError = true)]
        public static extern bool OpenProcessToken(IntPtr processHandle, uint desiredAccess, out IntPtr tokenHandle);

        [DllImport("advapi32.dll", SetLastError = true)]
        public static extern bool GetTokenInformation(IntPtr tokenHandle, int tokenInformationClass, out int tokenInformation, int tokenInformationLength, out int returnLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool CloseHandle(IntPtr handle);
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

        // This process's token, TokenElevationType (18): Default (no split token: UAC off, a standard
        // user or the built-in Administrator), Full (an administrator's elevated token) or Limited (the
        // filtered token UAC gives an administrator's programs).
        public static string ElevationType()
        {
            IntPtr token;
            if (!NativeMethods.OpenProcessToken(NativeMethods.GetCurrentProcess(), 0x0008, out token)) return "error " + Marshal.GetLastWin32Error();
            try
            {
                int type;
                int length;
                if (!NativeMethods.GetTokenInformation(token, 18, out type, 4, out length)) return "error " + Marshal.GetLastWin32Error();
                if (type == 1) return "Default";
                if (type == 2) return "Full";
                if (type == 3) return "Limited";
                return "unknown " + type;
            }
            finally { NativeMethods.CloseHandle(token); }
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

# The gate's class (src-tauri/src/protection.rs: on, off, locked, decrypting, converting, suspended,
# clearKey or unknown) that a state of Get-FveState's stands for: what the shipping reader's verdict
# must be beside it (PLAN-phase8 8aa).
function Get-GateClass([string] $State) {
  switch -CaseSensitive ($State) {
    'on' { return 'on' }
    'off' { return 'off' }
    'locked' { return 'locked' }
    'encryption paused' { return 'converting' }
    'encrypting' { return 'converting' }
    'decryption paused' { return 'decrypting' }
    'decrypting' { return 'decrypting' }
    'suspended' { return 'suspended' }
    'clear key, no protector' { return 'clearKey' }
  }
  return 'unknown'
}

# gate_probe.exe on one drive, as this account: its exit code and its output's lines, or why it gave
# none. A function of its own, so that the probe's tests can stand in for it. Its own reading has a
# time limit (5 s for each reader); this one, 30 s, is for a process that does not end at all.
function Start-GateProbe([string] $Letter) {
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $script:GateExe
  $start.Arguments = $Letter
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $process = [System.Diagnostics.Process]::Start($start)
  $out = $process.StandardOutput.ReadToEndAsync()
  $err = $process.StandardError.ReadToEndAsync()
  if (-not $process.WaitForExit(30000)) {
    try { $process.Kill() } catch { }
    return @{ Error = 'no answer within 30 s' }
  }
  $process.WaitForExit()
  return @{ Code = $process.ExitCode; Lines = @(($out.Result + "`n" + $err.Result) -split "`r?`n" | Where-Object { $_ }) }
}

# The shipping reader (gate_probe, PLAN-phase8 8aa) on one drive, as this account: its JSON line
# (the class, the shell's note, fveapi's answer with the header after the call, the shell's VARTYPE
# and value, the gate's decision, both forms of the volume's name), or why there is none.
function Read-Gate([string] $Letter) {
  if (-not $script:GateExe) { return [ordered]@{ error = 'not built' } }
  try {
    $run = Start-GateProbe $Letter
    if ($run.Error) { return [ordered]@{ error = $run.Error } }
    $line = @($run.Lines | Where-Object { $_ -match '^\s*\{' }) | Select-Object -Last 1
    if ($run.Code -ne 0 -or -not $line) {
      # Its first line says why (a cast of no line at all is $null, not '').
      $first = ''
      if (@($run.Lines).Count -gt 0) { $first = ([string]@($run.Lines)[0]).Trim() }
      return [ordered]@{ error = ('exit {0} {1}' -f (Hex $run.Code), (Hide $first)).Trim() }
    }
    return ($line | ConvertFrom-Json)
  } catch { return [ordered]@{ error = Fail $_ } }
}

# One drive, read every way this account can try, the shipping reader last. -Full adds the
# documented tools.
function Read-Drive([string] $Letter, [switch] $Full) {
  $r = [ordered]@{}
  $r.shell = Read-Shell "${Letter}:\" $Property
  $r.requiresAdmin = Read-Shell "${Letter}:\" $RequiresAdminProperty
  $r.shellApp = Read-ShellApp $Letter
  $r.fve = Read-Fve $Letter
  $r.gate = Read-Gate $Letter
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

# whoami /groups /fo csv, read: the token's integrity level (its mandatory label) and the
# Administrators group in it (enabled, for deny only as in a filtered token, or absent).
function Read-Groups([string[]] $Lines) {
  $whoami = $Lines -join "`n"
  $integrity = 'unknown'
  foreach ($level in @(@('S-1-16-16384', 'System'), @('S-1-16-12288', 'High'), @('S-1-16-8192', 'Medium'), @('S-1-16-4096', 'Low'))) {
    if ($whoami -match [regex]::Escape($level[0])) { $integrity = $level[1]; break }
  }
  $administrators = 'absent'
  $line = @($Lines | Where-Object { $_ -match '"S-1-5-32-544"' }) | Select-Object -First 1
  if ($line -and $line -match 'deny only') { $administrators = 'deny only' } elseif ($line) { $administrators = 'enabled' }
  return [ordered]@{ integrity = $integrity; administrators = $administrators }
}

# This process's account and token: an administrator in effect or not, its logon type, its integrity
# level, its elevation type (Limited: UAC's filtered token) and the Administrators group in it.
function Get-Account {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  $groups = @($id.Groups | ForEach-Object { $_.Value })
  $lines = @((Invoke-Native 'whoami.exe' @('/groups', '/fo', 'csv')).Lines)
  $elevation = 'not read: ' + $script:NativeError
  if ($script:Native) { $elevation = $(try { [BlProbe.Probe]::ElevationType() } catch { Fail $_ }) }
  $whoami = Read-Groups $lines
  return [ordered]@{
    administrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    interactive = $groups -contains 'S-1-5-4'
    batch = $groups -contains 'S-1-5-3'
    service = $groups -contains 'S-1-5-6'
    integrity = $whoami.integrity
    elevation = $elevation
    administrators = $whoami.administrators
    session = [Diagnostics.Process]::GetCurrentProcess().SessionId
  }
}

# Whether a reader's token was an administrator's filtered one, as UAC starts an administrator's
# programs: elevation type Limited, Medium integrity, not an administrator in effect. Any other
# token's readings are not an unelevated administrator's.
function Test-Filtered($Account) {
  if ($null -eq $Account) { return $false }
  return ([string]$Account.elevation -eq 'Limited') -and ([string]$Account.integrity -eq 'Medium') -and (-not $Account.administrator)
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

# The shipping reader's gate_probe.exe, copied into the work folder, which every reader's account can
# read: -GateProbe, or by default the shell's debug build beside this script (the Windows job's
# cargo test builds it). Without it the probe runs as before; its readings say why there is none.
function Copy-GateProbe {
  $script:GateExe = $null
  try {
    $source = $GateProbe
    if (-not $source) { $source = Join-Path $PSScriptRoot '..\src-tauri\target\debug\examples\gate_probe.exe' }
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { return [ordered]@{ copied = $false; error = 'not built' } }
    $copy = Join-Path $Work 'gate_probe.exe'
    Copy-Item -LiteralPath $source -Destination $copy -Force
    $script:GateExe = $copy
    return [ordered]@{ copied = $true }
  } catch {
    $script:GateExe = $null
    return [ordered]@{ copied = $false; error = Fail $_ }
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

# A new account's name and password: random, hidden and masked before anything uses them. The
# caller keeps it before the account is made, so the cleanup removes whatever was made.
function New-ProbeName([string] $Prefix) {
  $name = $Prefix + [guid]::NewGuid().ToString('N').Substring(0, 12)
  $script:Secrets.Add($name)
  Write-Host "::add-mask::$name"
  $plain = New-Password
  $secure = ConvertTo-SecureString -String $plain -AsPlainText -Force
  return @{ Name = $name; Plain = $plain; Secure = $secure; Sid = $null }
}

# The account itself, a member of one local group, with Modify on the work folder (the workspace on
# D: may not be readable by it).
function Add-ProbeAccount($Account, [string] $GroupSid) {
  New-LocalUser -Name $Account.Name -Password $Account.Secure -PasswordNeverExpires -AccountNeverExpires -Description 'D4 BitLocker probe' | Out-Null
  $Account.Sid = (Get-LocalUser -Name $Account.Name).SID
  try { Add-LocalGroupMember -SID $GroupSid -Member $Account.Name -ErrorAction Stop }
  catch { if ([string]$_.FullyQualifiedErrorId -notlike '*MemberExists*') { throw } }
  $grant = Invoke-Native 'icacls.exe' @($Work, '/grant', ('*{0}:(OI)(CI)M' -f $Account.Sid.Value))
  if ($grant.Code -ne 0) { throw ('icacls exit ' + (Hex $grant.Code)) }
}

# The standard user: a new local account in Users only.
function New-ProbeUser {
  $script:User = New-ProbeName 'blp'
  Add-ProbeAccount $script:User 'S-1-5-32-545'
  return [ordered]@{ created = $true; seclogon = $(try { Start-SecondaryLogon } catch { Fail $_ }) }
}

# The administrator account: a new local account in Administrators. With UAC on, its interactive
# logon gets the filtered half of a split token, as an administrator's programs start: how most
# members run the app. Its readers record whether it did (Test-Filtered).
function New-ProbeAdmin {
  $script:Admin = New-ProbeName 'bla'
  Add-ProbeAccount $script:Admin 'S-1-5-32-544'
  return [ordered]@{ created = $true }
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

# The account a way of reading logs on as: none for 'admin' (this account's own new process); the
# administrator account for 'filtered'; the standard user for 'logon' and 'task'.
function Get-ReaderAccount([string] $How) {
  if ($How -eq 'filtered') { return $script:Admin }
  if ($How -eq 'logon' -or $How -eq 'task') { return $script:User }
  return $null
}

# A reader's process, the 'admin', 'filtered' and 'logon' ways (the last two through
# CreateProcessWithLogonW, an interactive logon with the account's profile): a function of its own,
# so that the probe's tests can stand in for it.
function Start-ReaderProcess([string] $How, [string[]] $Argv) {
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = $WindowsPowerShell
  $start.Arguments = $Argv -join ' '
  $start.UseShellExecute = $false
  $start.WorkingDirectory = $Work
  $account = Get-ReaderAccount $How
  if ($null -ne $account) {
    $start.UserName = $account.Name
    $start.Domain = '.'
    $start.Password = $account.Secure
    $start.LoadUserProfile = $true
  } else {
    $start.CreateNoWindow = $true
  }
  return [System.Diagnostics.Process]::Start($start)
}

# A reading in a new process: 'admin' (this account), 'filtered' (the administrator account through
# CreateProcessWithLogonW, which UAC should give its filtered token), 'logon' (the standard user the
# same way: interactive logon, its profile and its own environment) or 'task' (the standard user's
# scheduled task).
function Invoke-Reader([string] $How, [string[]] $Letters, [switch] $Full) {
  $account = Get-ReaderAccount $How
  if ($How -eq 'filtered' -and -not ($account -and $account.Sid)) { return [ordered]@{ error = 'no administrator account' } }
  if ($How -ne 'admin' -and $How -ne 'filtered' -and -not ($account -and $account.Sid)) { return [ordered]@{ error = 'no standard user' } }
  if ($script:Hung -contains $How) { return [ordered]@{ error = 'not read: an earlier reading this way got no answer in time' } }
  # Up to 120 s, and never past the probe's budget.
  $wait = [math]::Min(120, (Get-SecondsLeft))
  if ($wait -lt 20) { return [ordered]@{ error = 'not read: the probe''s time budget is spent' } }
  $outFile = Join-Path $Work ('reader-' + [guid]::NewGuid().ToString('N') + '.json')
  $argv = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Work 'bitlocker-probe.ps1'), '-Mode', 'Reader', '-Drives', ($Letters -join ','), '-Out', $outFile)
  if ($Full) { $argv += '-Full' }
  # The shipping reader, run as this reader's account too (its copy in the work folder).
  if ($script:GateExe) { $argv += @('-GateProbe', $script:GateExe) }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  try {
    if ($How -eq 'task') {
      $code = Invoke-TaskReader $argv $outFile $wait
      # 0x41301: the task was still running when the wait ended; 0x41303: it had not started (run
      # 48715209807: never, at every state). Either is no answer, and the task is not tried again.
      if ($code -eq 0x41301 -and -not (Test-Path -LiteralPath $outFile)) {
        $script:Hung += $How
        return [ordered]@{ error = 'no answer within {0} s' -f $wait }
      }
      if ($code -eq 0x41303 -and -not (Test-Path -LiteralPath $outFile)) {
        $script:Hung += $How
        return [ordered]@{ error = 'no answer within {0} s: the task had not started (0x00041303)' -f $wait }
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
  $r.adminFiltered = Invoke-Reader 'filtered' $Letters -Full
  $r.userLogon = Invoke-Reader 'logon' $Letters -Full
  $r.userTask = Invoke-Reader 'task' $Letters -Full
  foreach ($letter in $Letters) { Write-Reading ('Fixed drive {0}:{1}' -f $letter, $When) $letter $r.admin.$letter $r }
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

# What BitLocker needs before the VHDX's states, from the facts (Get-Facts):
# - 'install': Windows Server with the feature Available or Removed, installed as it always was;
# - 'server': Windows Server otherwise (the feature Installed, or its state not read): nothing to do;
# - 'built in': a client OS (Windows 11 has no ServerManager module, so no Install-WindowsFeature)
#   whose edition has BitLocker, as manage-bde or its PowerShell module shows: nothing is installed;
# - 'absent': a client OS whose edition has neither: nothing can be installed, so no VHDX state can be
#   reached, and the report says so.
function Get-BitLockerSetup($Facts) {
  $tools = $Facts.tools
  if ([string]$Facts.productType -ne 'workstation') {
    if ([string]$tools.feature -match '^(Available|Removed)$') { return 'install' }
    return 'server'
  }
  if ($tools.manageBde -or $tools.module -or [string]$tools.feature -eq 'Installed') { return 'built in' }
  return 'absent'
}

# Steps 2 and 3: on Windows Server without BitLocker, the feature's install and C: read again; then
# the VHDX's states. Neither runs on an install that did not finish within its limit, nor on a client
# edition without BitLocker.
function Invoke-FeatureAndVhd($Report) {
  $notReached = $null
  $setup = Get-BitLockerSetup $Report.facts
  if (-not $SkipInstall -and $setup -eq 'install') {
    Write-Host 'BitLocker probe: Install-WindowsFeature BitLocker'
    $Report.install = Install-BitLockerFeature
    if ($Report.install.finished) { $Report.fixedAfterInstall = Read-Fixed @('C') ' (after the install)' }
    else {
      $notReached = 'not reached: the feature''s install did not finish within {0} s' -f $Report.install.limit
      Write-Host ('BitLocker probe: ' + $notReached)
    }
  }
  if ($setup -eq 'absent') {
    $notReached = 'not read: this edition of Windows has no BitLocker (no manage-bde, no BitLocker module)'
    Write-Host ('BitLocker probe: ' + $notReached)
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

# One reading of a VHDX state. In a held row (Add-Snapshot -Hold, where the row's state is an active
# conversion) the conversion, paused between readings, is resumed just before the reading and paused
# again just after it, even when the reading fails: so each reader meets the active conversion, and
# the conversion moves on only while a reading is taken. Resumed for a whole row instead, a new
# volume's conversion ended within it in run 50453379580 ("encrypting" read at 0.4%, 14.7% and
# 71.9%, then on, within about 4 s; "decrypting" off from its second reader on). What the resume and
# the pause gave, the reading's seconds and fveapi's state just after the pause go into the row's
# holds; a reader that did not meet the row's state is not counted as reaching it (Add-GateReport).
function Invoke-Held($Step, [string] $Reading, [string] $Letter, [scriptblock] $Read) {
  if ($null -eq $Step.holds) { return (& $Read) }
  $h = [ordered]@{ reading = $Reading }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $h.resume = $(try { Invoke-Bde @('-resume', "${Letter}:") } catch { Fail $_ })
  try { $result = & $Read }
  finally {
    $h.pause = $(try { Invoke-Bde @('-pause', "${Letter}:") } catch { Fail $_ })
    $h.seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
    $h.after = Read-Fve $Letter
    [void]$Step.holds.Add($h)
  }
  return $result
}

function Add-Snapshot($Steps, [string] $Name, [string] $Letter, [object[]] $Actions, [switch] $Hold) {
  $s = [ordered]@{ step = $Name; actions = (@($Actions | Where-Object { $_ }) -join '; ') }
  if ($Hold) { $s.holds = New-Object System.Collections.ArrayList }
  $s.fveBefore = Read-Fve $Letter
  $s.admin = Invoke-Held $s 'administrator' $Letter { Read-Drive $Letter -Full }
  $s.adminProcess = Invoke-Held $s 'administrator, new process' $Letter { Invoke-Reader 'admin' @($Letter) }
  $s.adminFiltered = Invoke-Held $s 'administrator account, unelevated' $Letter { Invoke-Reader 'filtered' @($Letter) }
  $s.userLogon = Invoke-Held $s 'standard user, logon' $Letter { Invoke-Reader 'logon' @($Letter) }
  $s.userTask = Invoke-Held $s 'standard user, task' $Letter { Invoke-Reader 'task' @($Letter) }
  $s.fveAfter = Read-Fve $Letter
  [void]$Steps.Add($s)
  Write-Reading ('VHDX step "{0}"' -f $Name) $Letter $s.admin $s $s.fveBefore $s.fveAfter
}

# Whether there is time for the VHDX's next state; if not, the table stops before it, saying why.
function Test-Budget($R, [string] $Next) {
  if ((Get-SecondsLeft) -ge 90) { return $true }
  $R.error = 'stopped before "{0}": the probe''s time budget ({1} minutes) is spent' -f $Next, $Minutes
  Write-Host ('BitLocker probe: ' + $R.error)
  return $false
}

# The VHDX's 13 states in Invoke-Vhd's order, each with its fveapi state (Get-FveState's): the state
# each reader's own fveapi reading, and gate_probe's reading of the flags, must be for the row to
# count as reached by that reader (Add-GateReport). The state itself, not the gate's class: the
# paused and the active conversion share a class (converting, decrypting), so a resume or a pause
# that failed would leave every reader in the row's class without the row's state (RV-G1-R1).
function Get-VhdStates {
  ,@('off (a new NTFS volume)', 'off')
  ,@('encryption paused', 'encryption paused')
  ,@('encrypting', 'encrypting')
  ,@('on', 'on')
  ,@('locked', 'locked')
  ,@('on (unlocked)', 'on')
  ,@('decryption paused', 'decryption paused')
  ,@('decrypting', 'decrypting')
  ,@('off (decrypted)', 'off')
  ,@('on (used space only)', 'on')
  ,@('suspended', 'suspended')
  ,@('clear key, no key protector', 'clear key, no protector')
  ,@('on (password protector added, resumed)', 'on')
}

# The work folder's drive's free space in whole GB, or $null where it cannot be read.
function Get-FreeGb {
  try { return [math]::Floor((New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($Work))).AvailableFreeSpace / 1GB) }
  catch { return $null }
}

# The VHDX's size in MB, from the free space Get-FreeGb gives: as large as the drive allows, the
# room for the data its conversion works through (Write-VhdData). Size alone did not hold the
# "encrypting" and "decrypting" rows: in run 48912658378 the 2 GB VHDX converted in about 2 s once
# resumed, and in run 50453379580 the 14 GB one still finished within both rows ("encrypting"
# reached as two of the three readers, "decrypting" as the administrator alone), so the gate pass
# said NOT passed; those rows are now held (Invoke-Held) and have data to work through. At most
# 16 GB, leaving the drive 10 GB, and never under the 2 GB of the earlier runs (nor without a
# reading of the free space).
function Get-VhdSize($FreeGb) {
  if ($null -eq $FreeGb) { return 2048 }
  return [int][math]::Max(2048, [math]::Min(16384, [math]::Floor(([double]$FreeGb - 10) * 1024)))
}

# Data on the VHDX's new volume before BitLocker, for its conversion to work through. A new volume
# converted within seconds whatever its size (2 GB in run 48912658378; 14 GB in run 50453379580,
# where one reader's fveapi read 71.9% and its gate_probe, run just after it, 83.7%), its free space
# taking no real work, so a conversion's time comes from the data on the volume. Non-zero
# bytes, written through to the disk for up to $Seconds (never past the budget, less two minutes for
# the states after it), leaving the volume 1 GB free, into a new file (never over one). Its size
# and time, and the error if any. In run 50483176697, 3664 MB in 25 s on an 11 GB VHDX: the five
# held readings moved "encrypting" from 0.6% to 6% and "decrypting" from 67.2% to 71.1%, and each
# conversion ended 36 s into its wait of 300 s.
function Write-VhdData([string] $File, [int] $SizeMb, [int] $Seconds = 25) {
  $r = [ordered]@{ mb = 0; seconds = 0 }
  $Seconds = [math]::Min($Seconds, (Get-SecondsLeft) - 120)
  if ($Seconds -le 0) {
    $r.error = 'not written: the probe''s time budget is spent'
    return $r
  }
  $limit = [int64][math]::Max(0, $SizeMb - 1024) * 1MB
  $buffer = New-Object byte[] (4MB)
  (New-Object System.Random 1).NextBytes($buffer)
  $written = [int64]0
  $stream = $null
  $watch = [Diagnostics.Stopwatch]::StartNew()
  try {
    $stream = New-Object IO.FileStream -ArgumentList $File, ([IO.FileMode]::CreateNew), ([IO.FileAccess]::Write), ([IO.FileShare]::None), 4096, ([IO.FileOptions]::WriteThrough)
    while ($written + $buffer.Length -le $limit -and $watch.Elapsed.TotalSeconds -lt $Seconds) {
      $stream.Write($buffer, 0, $buffer.Length)
      $written += $buffer.Length
    }
    $stream.Flush($true)
  } catch { $r.error = Fail $_ }
  finally { if ($null -ne $stream) { $stream.Dispose() } }
  $r.mb = [int64][math]::Floor($written / 1MB)
  $r.seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
  return $r
}

function Invoke-Vhd {
  $steps = New-Object System.Collections.ArrayList
  $r = [ordered]@{ steps = $steps }
  $letter = Get-FreeLetter
  $r.letter = $letter
  $r.freeGb = Get-FreeGb
  $r.sizeMb = Get-VhdSize $r.freeGb
  $file = Join-Path $Work 'probe.vhdx'
  $create = Join-Path $Work 'create.txt'
  Set-Content -LiteralPath $create -Encoding ASCII -Value @(
    ('create vdisk file="{0}" maximum={1} type=expandable' -f $file, $r.sizeMb),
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
  $dataFile = '{0}:\blprobe-data.bin' -f $letter
  # The two rows of an active conversion: each reading resumed just before it, paused just after it.
  $held = 'held: manage-bde -resume just before each reading, -pause just after it'

  Add-Snapshot $steps 'off (a new NTFS volume)' $letter @()
  if (-not (Test-Budget $r 'encryption paused')) { return $r }
  $r.data = Write-VhdData $dataFile $r.sizeMb
  $enable = Act { Enable-BitLocker -MountPoint $mount -EncryptionMethod XtsAes128 -PasswordProtector -Password $secure -ErrorAction Stop }
  if ($enable) {
    $r.error = 'Enable-BitLocker: ' + $enable
    return $r
  }
  Add-Snapshot $steps 'encryption paused' $letter @('Enable-BitLocker -PasswordProtector (full volume)', (Invoke-Bde @('-pause', $mount)))
  if (-not (Test-Budget $r 'encrypting')) { return $r }
  Add-Snapshot $steps 'encrypting' $letter @($held) -Hold
  if (-not (Test-Budget $r 'on')) { return $r }
  Add-Snapshot $steps 'on' $letter @((Invoke-Bde @('-resume', $mount)), (Wait-Conversion $letter 'FullyEncrypted' 300))

  # The states run 48715209807 did not reach come first: locked and unlocked, then decryption.
  if (-not (Test-Budget $r 'locked')) { return $r }
  Add-Snapshot $steps 'locked' $letter @((Act { Lock-BitLocker -MountPoint $mount -ForceDismount -ErrorAction Stop }))
  if (-not (Test-Budget $r 'on (unlocked)')) { return $r }
  Add-Snapshot $steps 'on (unlocked)' $letter @((Act { Unlock-BitLocker -MountPoint $mount -Password $secure -ErrorAction Stop }))

  if (-not (Test-Budget $r 'decryption paused')) { return $r }
  $disable = Act { Disable-BitLocker -MountPoint $mount -ErrorAction Stop }
  Add-Snapshot $steps 'decryption paused' $letter @('Disable-BitLocker', $disable, (Invoke-Bde @('-pause', $mount)))
  if (-not (Test-Budget $r 'decrypting')) { return $r }
  Add-Snapshot $steps 'decrypting' $letter @($held) -Hold
  if (-not (Test-Budget $r 'off (decrypted)')) { return $r }
  Add-Snapshot $steps 'off (decrypted)' $letter @((Invoke-Bde @('-resume', $mount)), (Wait-Conversion $letter 'FullyDecrypted' 300))

  # Used-space-only encryption: on a nearly empty volume it ends within seconds, so the data goes
  # first (it would be used space).
  if (-not (Test-Budget $r 'on (used space only)')) { return $r }
  $removed = Act { Remove-Item -LiteralPath $dataFile -Force -ErrorAction Stop }
  $data = 'the data removed'
  if ($removed) { $data = 'the data not removed: ' + $removed }
  $usedOnly = Act { Enable-BitLocker -MountPoint $mount -EncryptionMethod XtsAes128 -UsedSpaceOnly -PasswordProtector -Password $secure -ErrorAction Stop }
  $wait = $null
  if (-not $usedOnly) { $wait = Wait-Conversion $letter 'FullyEncrypted' 120 }
  Add-Snapshot $steps 'on (used space only)' $letter @($data, 'Enable-BitLocker -UsedSpaceOnly -PasswordProtector', $usedOnly, $wait)

  # Last, as run 48715209807 read them already (there on the full volume, here on used space only).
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
    $u = Remove-ProbeAccount $script:User
    $r.user = $u.user
    $r.profile = $u.profile
  }
  if ($script:Admin) {
    $a = Remove-ProbeAccount $script:Admin
    $r.adminUser = $a.user
    $r.adminProfile = $a.profile
  }
  $r.folder = $(try { Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction Stop; 'removed' } catch { Fail $_ })
  return $r
}

# One of the probe's accounts and its profile, removed.
function Remove-ProbeAccount($Account) {
  $r = [ordered]@{}
  $r.user = $(try { Remove-LocalUser -Name $Account.Name -ErrorAction Stop; 'removed' } catch { Fail $_ })
  if ($Account.Sid) {
    $sid = $Account.Sid.Value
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
  $t = 'administrator {0}, interactive {1}, batch {2}, integrity {3}, elevation {4}, Administrators {5}, session {6}' -f $a.administrator, $a.interactive, $a.batch, $a.integrity, $a.elevation, $a.administrators, $a.session
  if ($null -ne $R.seconds) { $t += ', {0} s' -f $R.seconds }
  return $t
}

# Whether a reading of 1 (On) sits beside an fveapi state that is not fully on, or beside none: the
# reading the gate must never trust (section 7.4). Marked UNSAFE wherever it is shown.
function Test-Unsafe($Value, $Fve) {
  if ([string]$Value -ne '1') { return $false }
  return ($null -eq $Fve) -or [bool]$Fve.error -or ([string]$Fve.state -ne 'on')
}

# A drive's IShellItem2 value alone (the fixed drives' table, which has fveapi in a column of its
# own), marked UNSAFE as above.
function Show-Judged($D) {
  $t = Show-Shell $D.shell
  if ($null -ne $D.shell -and $D.shell.step -eq 'done' -and (Test-Unsafe $D.shell.value $D.fve)) { $t += ' UNSAFE' }
  return $t
}

# A drive's Shell.Application value, marked UNSAFE as above (its fveapi state is the same reader's).
function Show-AppJudged($D) {
  $t = Show-ShellApp $D.shellApp
  if ($null -ne $D.shellApp -and -not $D.shellApp.error -and $D.shellApp.type -ne 'empty' -and (Test-Unsafe $D.shellApp.value $D.fve)) { $t += ' UNSAFE' }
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
  if ($null -ne $f -and $f.error) { $t = '{0} (fveapi: {1})' -f $t, $f.error }
  elseif ($null -ne $f) { $t = '{0} (fveapi {1})' -f $t, $f.state }
  if ($null -ne $D.shell -and $D.shell.step -eq 'done' -and (Test-Unsafe $D.shell.value $f)) { $t += ' UNSAFE' }
  return $t
}

# Whether the shipping reader's verdict for a reader's drive equals the probe's own row for that
# reader: the class its own fveapi state, read just before gate_probe ran, stands for
# (Get-GateClass). $null when either is missing: no verdict, which is not a pass.
function Test-GateMatch($D) {
  if ($null -eq $D -or $D.error) { return $null }
  $g = $D.gate
  if ($null -eq $g -or $g.error -or -not $g.class) { return $null }
  if ($null -eq $D.fve -or $D.fve.error -or -not $D.fve.state) { return $null }
  return [string]$g.class -ceq (Get-GateClass ([string]$D.fve.state))
}

# A reader's drive as the shipping reader judged it, as one cell: its class and the shell's note,
# fveapi's flags or why its reading was refused, the shell's value, then MISMATCH and the class the
# reader's own fveapi state stands for where they differ.
function Show-Gate($D) {
  if ($null -eq $D) { return '-' }
  if ($D.error) { return 'error: ' + $D.error }
  $g = $D.gate
  if ($null -eq $g) { return '-' }
  if ($g.error) { return 'gate_probe: ' + $g.error }
  $t = [string]$g.class
  if (-not $t) { $t = 'no volume' }
  if ($g.note) { $t += ' (' + $g.note + ')' }
  $f = $g.fve
  if ($null -ne $f) {
    if ($f.check -ne 'accepted') { $t += ', fveapi ' + $f.check }
    if ($f.flags) { $t += ', ' + $f.flags }
  }
  $s = $g.shell
  if ($null -ne $s) {
    if ($null -ne $s.value) { $t += ', shell ' + $s.value }
    elseif ($s.state -eq 'value' -and [string]$s.vt -eq '0') { $t += ', shell empty' }
    elseif ($s.state -eq 'value') { $t += ', shell vt ' + $s.vt }
    else { $t += ', shell ' + $s.state }
  }
  if ((Test-GateMatch $D) -eq $false) { $t += ' MISMATCH (its fveapi: ' + (Get-GateClass ([string]$D.fve.state)) + ')' }
  return $t
}

# The administrator account's reading: as Show-Own, marked when its token was not the filtered one
# (Test-Filtered), so that it never passes for an unelevated administrator's.
function Show-Unelevated($R, [string] $Letter) {
  $t = Show-Own (Get-ReaderDrive $R $Letter)
  if ($null -ne $R -and -not $R.error -and -not (Test-Filtered $R.account)) { $t += ' [not unelevated]' }
  return $t
}

# The administrator account's first answered reading, for its token's facts.
function Get-FilteredReading($Report) {
  if ($null -ne $Report.fixed) {
    $c = $Report.fixed.adminFiltered
    if ($null -ne $c -and -not $c.error -and $null -ne $c.account) { return $c }
  }
  if ($null -ne $Report.vhd) {
    foreach ($s in @($Report.vhd.steps | Where-Object { $_ })) {
      $c = $s.adminFiltered
      if ($null -ne $c -and -not $c.error -and $null -ne $c.account) { return $c }
    }
  }
  return $null
}

# Whether the administrator account's token was the filtered one, as one line of the report.
function Show-TokenVerdict($Account) {
  $facts = 'elevation {0}, integrity {1}, Administrators {2}' -f $Account.elevation, $Account.integrity, $Account.administrators
  if (Test-Filtered $Account) { return "- The administrator account's token: filtered by UAC ($facts), so its readings are an unelevated administrator's" }
  return "- The administrator account's token: NOT filtered by UAC ($facts), so its readings are not an unelevated administrator's"
}

# Whether fveapi's state differs before and after a row's readings: the readers in between may then
# each have met a different state.
function Test-Changed($Before, $After) {
  if ($null -eq $Before -or $null -eq $After -or $Before.error -or $After.error) { return $false }
  return [string]$Before.state -ne [string]$After.state
}

# A held row's holds (Invoke-Held) as one line: how many readings were held and their seconds in all,
# fveapi's state after each pause (paused again, short of its end, where the hold held), and every
# resume or pause that failed.
function Show-Holds($Holds) {
  $holds = @(@($Holds) | Where-Object { $_ })
  $seconds = 0
  $after = @()
  $failed = @()
  foreach ($h in $holds) {
    if ($null -ne $h.seconds) { $seconds += [double]$h.seconds }
    $after += Show-Fve $h.after
    if ($h.resume) { $failed += ('resume before {0}: {1}' -f $h.reading, $h.resume) }
    if ($h.pause) { $failed += ('pause after {0}: {1}' -f $h.reading, $h.pause) }
  }
  $list = 'none'
  if ($failed.Count -gt 0) { $list = $failed -join '; ' }
  return ('each of the {0} readings resumed just before it and paused just after it, {1} s in all; fveapi after each pause: {2}; failed: {3}' -f $holds.Count, [math]::Round($seconds, 1), ($after -join ', '), $list)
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
function Write-Reading([string] $What, [string] $Letter, $Admin, $Readers, $Before, $After) {
  $process = Cell (Show-Own (Get-ReaderDrive $Readers.adminProcess $Letter))
  $filtered = Cell (Show-Unelevated $Readers.adminFiltered $Letter)
  $logon = Cell (Show-Own (Get-ReaderDrive $Readers.userLogon $Letter))
  $task = Cell (Show-Own (Get-ReaderDrive $Readers.userTask $Letter))
  $parts = @(
    ('IShellItem2 (each reader''s own fveapi state): administrator {0}, new process {1}, administrator account unelevated {2}, standard user (logon) {3}, (task) {4}' -f (Cell (Show-Own $Admin)), $process, $filtered, $logon, $task),
    ('manage-bde {0}; WMI P/C/L {1}' -f (Cell (Show-Bde $Admin.manageBde)), (Cell (Show-Wmi $Admin.wmi))),
    ('gate_probe: administrator {0}, new process {1}, administrator account unelevated {2}, standard user (logon) {3}, (task) {4}' -f (Cell (Show-Gate $Admin)), (Cell (Show-Gate (Get-ReaderDrive $Readers.adminProcess $Letter))), (Cell (Show-Gate (Get-ReaderDrive $Readers.adminFiltered $Letter))), (Cell (Show-Gate (Get-ReaderDrive $Readers.userLogon $Letter))), (Cell (Show-Gate (Get-ReaderDrive $Readers.userTask $Letter))))
  )
  if (Test-Changed $Before $After) { $parts += ('changed during the readings (fveapi {0} before, {1} after)' -f $Before.state, $After.state) }
  if ($null -ne $Readers.holds) { $parts += ('held: ' + (Show-Holds $Readers.holds)) }
  Write-Host (Hide ('{0}: {1}' -f $What, ($parts -join '; ')))
}

function Add-FixedTable($Lines, $Fixed) {
  [void]$Lines.Add('| Drive | Reader | BitLockerProtection (IShellItem2) | Shell.Application | fveapi | manage-bde (conversion; protection; lock; protectors) | WMI P/C/L | Get-BitLockerVolume | gate_probe |')
  [void]$Lines.Add('|---|---|---|---|---|---|---|---|---|')
  $filteredLabel = 'administrator account, unelevated (UAC-filtered logon)'
  if ($null -ne $Fixed.adminFiltered -and -not $Fixed.adminFiltered.error -and -not (Test-Filtered $Fixed.adminFiltered.account)) { $filteredLabel += ' [not unelevated]' }
  $unsafe = @()
  foreach ($letter in @($Fixed.admin.Keys)) {
    $rows = @(
      @('administrator, this process', $Fixed.admin.$letter),
      @('administrator, new process', (Get-ReaderDrive $Fixed.adminProcess $letter)),
      @($filteredLabel, (Get-ReaderDrive $Fixed.adminFiltered $letter)),
      @('standard user, interactive logon', (Get-ReaderDrive $Fixed.userLogon $letter)),
      @('standard user, batch task', (Get-ReaderDrive $Fixed.userTask $letter))
    )
    foreach ($row in $rows) {
      $d = $row[1]
      if ($null -ne $d -and $d.error) {
        [void]$Lines.Add(('| {0}: | {1} | {2} | | | | | | |' -f $letter, $row[0], (Cell ('error: ' + $d.error))))
        continue
      }
      $cells = @(($letter + ':'), $row[0], (Show-Judged $d), (Show-AppJudged $d), (Show-Fve $d.fve), (Show-Bde $d.manageBde), (Show-Wmi $d.wmi), (Show-Module $d.module), (Show-Gate $d))
      if ([string]$cells[2] -match ' UNSAFE') { $unsafe += ('{0}: {1}, IShellItem2' -f $letter, $row[0]) }
      if ([string]$cells[3] -match ' UNSAFE') { $unsafe += ('{0}: {1}, Shell.Application' -f $letter, $row[0]) }
      [void]$Lines.Add('| ' + ((@($cells | ForEach-Object { Cell $_ })) -join ' | ') + ' |')
    }
  }
  $list = 'none'
  if ($unsafe.Count -gt 0) { $list = $unsafe -join '; ' }
  [void]$Lines.Add('')
  [void]$Lines.Add('- UNSAFE, a 1 beside a state that is not fully on: ' + $list)
  [void]$Lines.Add('- Readers: new process: ' + (Show-Account $Fixed.adminProcess) + '; administrator account: ' + (Show-Account $Fixed.adminFiltered) + '; logon: ' + (Show-Account $Fixed.userLogon) + '; task: ' + (Show-Account $Fixed.userTask))
  foreach ($pair in @(@('Administrator account (unelevated)', $Fixed.adminFiltered), @('Standard user (logon)', $Fixed.userLogon), @('Standard user (task)', $Fixed.userTask))) {
    $m = $pair[1].machine
    if ($null -ne $m) {
      [void]$Lines.Add(('- {0}: BitLockerStatus\BootStatus {1}; paging files (WMI) {2}; (registry) {3}; HibernateEnabled {4}; DumpFile {5}; DedicatedDumpFile {6}' -f $pair[0], (Cell $m.bootStatus), (Cell $m.pagefilesWmi), (Cell $m.pagefilesRegistry), (Cell $m.hibernate), (Cell $m.dumpFile), (Cell $m.dedicatedDumpFile)))
    }
  }
}

# Every drive the shipping reader read, as each reader: where (a fixed drive, or a VHDX state), which
# reader, its drive's readings, and whether its token was what its label says.
function Get-GateReadings($Report) {
  $out = New-Object System.Collections.ArrayList
  $readers = @(@('administrator', 'admin'), @('administrator, new process', 'adminProcess'), @('administrator account, unelevated', 'adminFiltered'), @('standard user, logon', 'userLogon'), @('standard user, task', 'userTask'))
  foreach ($pair in @(@($Report.fixed, ' (fixed)'), @($Report.fixedAfterInstall, ' (after the install)'))) {
    $fixed = $pair[0]
    if ($null -eq $fixed -or $null -eq $fixed.admin) { continue }
    foreach ($letter in @($fixed.admin.Keys)) {
      foreach ($reader in $readers) {
        $d = $null
        if ($reader[1] -eq 'admin') { $d = $fixed.admin.$letter } else { $d = Get-ReaderDrive $fixed.($reader[1]) $letter }
        $token = ($reader[1] -ne 'adminFiltered') -or (Test-Filtered $fixed.adminFiltered.account)
        [void]$out.Add([pscustomobject]@{ Place = ($letter + ':' + $pair[1]); Vhd = $false; Step = -1; Reader = $reader[0]; Drive = $d; Token = $token })
      }
    }
  }
  if ($null -ne $Report.vhd) {
    $steps = @($Report.vhd.steps | Where-Object { $_ })
    for ($i = 0; $i -lt $steps.Count; $i++) {
      $s = $steps[$i]
      foreach ($reader in $readers) {
        $d = $null
        if ($reader[1] -eq 'admin') { $d = $s.admin } else { $d = Get-ReaderDrive $s.($reader[1]) $Report.vhd.letter }
        $token = ($reader[1] -ne 'adminFiltered') -or (Test-Filtered $s.adminFiltered.account)
        [void]$out.Add([pscustomobject]@{ Place = $s.step; Vhd = $true; Step = $i; Reader = $reader[0]; Drive = $d; Token = $token })
      }
    }
  }
  # Each reading on the pipeline, so that @(Get-GateReadings ...) holds them, not the list.
  return $out
}

# How many readings had each value, as one cell ("size 32, version 1: 52").
function Show-Counts($Counts) {
  if ($Counts.Count -eq 0) { return 'none' }
  return (@($Counts.Keys | ForEach-Object { '{0}: {1}' -f $_, $Counts[$_] }) -join '; ')
}

function Add-Count($Counts, [string] $Key) {
  if ($Counts.Contains($Key)) { $Counts[$Key] = $Counts[$Key] + 1 } else { $Counts[$Key] = 1 }
}

# The shipping reader's verdicts (gate_probe, PLAN-phase8 8aa): a table of the VHDX's states as each
# reader, then whether every state was reached as all three readers (the administrator, the
# administrator account unelevated, the standard user's logon) and gave the probe's own verdict as
# each, and what the structure checks wait on (encryption-gate.md section 1.5): the header after the
# call (check 2), the converted percentage beside 0x8 (check 6), the volume GUID form beside the
# letter form (fve_guid_path), and the DLL search and the module's path in each run.
function Add-GateReport($Lines, $Report) {
  $source = $Report.gateProbe
  if ($null -eq $source) { return }
  [void]$Lines.Add('')
  [void]$Lines.Add('#### gate_probe, the shipping reader (src-tauri/src/protection.rs)')
  [void]$Lines.Add('')
  if (-not $source.copied) {
    [void]$Lines.Add('- gate_probe: not run: ' + (Cell $source.error))
    return
  }
  $readings = @(Get-GateReadings $Report)
  $three = @('administrator', 'administrator account, unelevated', 'standard user, logon')
  $steps = @()
  if ($null -ne $Report.vhd) { $steps = @($Report.vhd.steps | Where-Object { $_ }) }
  if ($steps.Count -gt 0) {
    $columns = @('State', 'administrator', 'administrator, new process', 'administrator account, unelevated', 'standard user, logon', 'standard user, task')
    [void]$Lines.Add('Each cell: the gate''s class (and the shell''s note), fveapi''s flags as gate_probe read them, the shell''s value; MISMATCH where the class differs from the one that reader''s own fveapi state, read just before, stands for.')
    [void]$Lines.Add('')
    [void]$Lines.Add('| ' + ($columns -join ' | ') + ' |')
    [void]$Lines.Add('|' + ((@($columns | ForEach-Object { '---' })) -join '|') + '|')
    for ($i = 0; $i -lt $steps.Count; $i++) {
      $cells = @($steps[$i].step)
      foreach ($r in @($readings | Where-Object { $_.Vhd -and $_.Step -eq $i })) {
        $cell = Show-Gate $r.Drive
        if (-not $r.Token) { $cell += ' [not unelevated]' }
        $cells += $cell
      }
      [void]$Lines.Add('| ' + ((@($cells | ForEach-Object { Cell $_ })) -join ' | ') + ' |')
    }
    [void]$Lines.Add('')
  }
  # The pass (encryption-gate.md section 7.5): every one of the 13 states reached as all three
  # readers, each of their verdicts equal to the probe's own row. A reading counts as equal only when
  # the gate's class equals the class of its reader's own fveapi state, read just before gate_probe
  # ran (Test-GateMatch), and that state is the row's own (Get-VhdStates, by the row's place and
  # name), as is the state of the flags gate_probe itself read. A reader whose own state was another
  # never met the row's state, as when a conversion ended within its row (run 48912658378:
  # "encrypting" and "decrypting" as the administrator alone) or the step's action failed (a lock, a
  # pause or a resume: the paused and the active conversion are in one class, RV-G1-R1), so its
  # verdict backs nothing about it: "state not reached". So does one whose gate_probe read another.
  $states = @(Get-VhdStates)
  $equal = 0; $total = 0; $reachedByAll = 0; $mismatch = @(); $notReached = @(); $none = @()
  for ($i = 0; $i -lt $steps.Count; $i++) {
    $state = $null
    if ($i -lt $states.Count -and [string]$steps[$i].step -ceq $states[$i][0]) { $state = $states[$i][1] }
    $wanted = $state
    if ($null -eq $state) { $wanted = 'no state of Get-VhdStates' }
    $reached = 0
    foreach ($r in @($readings | Where-Object { $_.Vhd -and $_.Step -eq $i -and ($three -contains $_.Reader) })) {
      $total++
      if (-not $r.Token) { $none += ('{0}, {1} [not unelevated]' -f $r.Place, $r.Reader); continue }
      $own = $null
      $d = $r.Drive
      if ($null -ne $d -and -not $d.error -and $null -ne $d.fve -and -not $d.fve.error -and $d.fve.state) { $own = [string]$d.fve.state }
      $match = Test-GateMatch $d
      if ($match -eq $false) { $mismatch += ('{0}, {1}: {2} for {3}' -f $r.Place, $r.Reader, $d.gate.class, (Get-GateClass $own)) }
      if ($null -eq $own) { $none += ('{0}, {1}: {2}' -f $r.Place, $r.Reader, (Show-Gate $d)); continue }
      if ($own -cne $state) {
        $notReached += ('{0}, {1}: its fveapi {2} for {3}' -f $r.Place, $r.Reader, $own, $wanted)
        continue
      }
      # The flags gate_probe read itself, just after: in the row's state too, so that the shipping
      # reader read the row's own pattern (the active conversion, not its paused one). Without flags
      # its verdict is judged as it stands (MISMATCH, or no verdict).
      $gateFlags = $null
      if ($null -ne $d.gate -and -not $d.gate.error -and $null -ne $d.gate.fve -and [string]$d.gate.fve.flags -match '^0x[0-9A-Fa-f]{1,8}$') { $gateFlags = [string]$d.gate.fve.flags }
      if ($null -ne $gateFlags) {
        $gateState = Get-FveState ([Convert]::ToUInt32($gateFlags.Substring(2), 16))
        if ($gateState -cne $state) {
          $notReached += ('{0}, {1}: its gate_probe read {2} for {3}' -f $r.Place, $r.Reader, $gateState, $wanted)
          continue
        }
      }
      $reached++
      if ($match -eq $true) { $equal++ }
      elseif ($null -eq $match) { $none += ('{0}, {1}: {2}' -f $r.Place, $r.Reader, (Show-Gate $d)) }
    }
    if ($reached -eq 3) { $reachedByAll++ }
  }
  $verdict = 'NOT passed'
  if ($steps.Count -eq 13 -and $reachedByAll -eq 13 -and $total -eq 39 -and $equal -eq 39) { $verdict = 'passed' }
  $lists = ''
  if ($mismatch.Count -gt 0) { $lists += '; MISMATCH: ' + ($mismatch -join '; ') }
  if ($notReached.Count -gt 0) { $lists += '; state not reached: ' + ($notReached -join '; ') }
  if ($none.Count -gt 0) { $lists += '; no verdict: ' + ($none -join '; ') }
  [void]$Lines.Add(('- The VHDX''s states as the three readers (the administrator, the administrator account unelevated, the standard user''s logon), each reader''s own fveapi and its gate_probe in the state itself and its verdict against its own fveapi state: {0}, {1} of the 13 states reached as all three readers, {2} of {3} equal{4}' -f $verdict, $reachedByAll, $equal, $total, $lists))
  # Every reading, the fixed drives and the other two readers included.
  $all = 0; $allEqual = 0; $allMismatch = @()
  foreach ($r in $readings) {
    $match = Test-GateMatch $r.Drive
    if ($null -eq $match) { continue }
    $all++
    if ($match) { $allEqual++ } else { $allMismatch += ('{0}, {1}: {2} for {3}' -f $r.Place, $r.Reader, $r.Drive.gate.class, (Get-GateClass ([string]$r.Drive.fve.state))) }
  }
  $list = 'none'
  if ($allMismatch.Count -gt 0) { $list = $allMismatch -join '; ' }
  [void]$Lines.Add(('- Every reading with a verdict, the fixed drives and the other readers included: {0} of {1} equal; MISMATCH: {2}' -f $allEqual, $all, $list))
  # What the structure checks wait on, over every reading gate_probe gave.
  $headers = [ordered]@{}; $full = [ordered]@{}; $onFull = [ordered]@{}; $forms = [ordered]@{}; $guidChecks = [ordered]@{}; $runs = 0; $hardened = 0; $module = 0
  foreach ($r in $readings) {
    $g = $null
    if ($null -ne $r.Drive -and -not $r.Drive.error) { $g = $r.Drive.gate }
    if ($null -eq $g -or $g.error) { continue }
    $runs++
    if ($g.dllSearchHardened -eq $true) { $hardened++ }
    if ($g.modulePath -eq $true) { $module++ }
    $f = $g.fve
    if ($null -ne $f -and $null -ne $f.header) { Add-Count $headers ('size {0}, version {1}' -f $f.header.size, $f.header.version) }
    if ($null -ne $f -and $f.flags) {
      $flags = [Convert]::ToUInt32(([string]$f.flags).Substring(2), 16)
      if ($flags -band 0x8) {
        $percent = 'none'
        if ($null -ne $f.percent) { $percent = '{0:0.###}' -f [double]$f.percent }
        Add-Count $full $percent
        if ((Get-FveState $flags) -eq 'on') { Add-Count $onFull $percent }
      }
    }
    if ($null -ne $g.forms) {
      Add-Count $forms ([string]$g.forms.equal)
      if ($null -ne $g.forms.guid) { Add-Count $guidChecks ([string]$g.forms.guid.check) }
    }
  }
  [void]$Lines.Add(('- Header after the call (check 2), over {0} runs: {1}' -f $runs, (Show-Counts $headers)))
  [void]$Lines.Add(('- Converted percentage beside 0x8 (check 6): {0}; of those, the on states: {1}' -f (Show-Counts $full), (Show-Counts $onFull)))
  [void]$Lines.Add(('- The volume GUID form read as the letter form (fve_guid_path): {0}; the GUID form''s check: {1}' -f (Show-Counts $forms), (Show-Counts $guidChecks)))
  [void]$Lines.Add(('- SetDefaultDllDirectories in place in {0} of {1} runs; fveapi.dll''s path checked in {2} of {1}' -f $hardened, $runs, $module))
}

function Write-Report($Report) {
  $lines = New-Object System.Collections.ArrayList
  [void]$lines.Add('### BitLocker probe (D4)')
  [void]$lines.Add('')
  [void]$lines.Add('Values of System.Volume.BitLockerProtection as read; "empty" is VT_EMPTY. fveapi: state (flags, converted %). WMI P/C/L: GetProtectionStatus/GetConversionStatus/GetLockStatus. UNSAFE: a 1 beside an fveapi state that is not fully on. [not unelevated]: the administrator account''s token was not the filtered one. gate_probe: the shipping reader''s verdict, MISMATCH where it differs from the one its reader''s own fveapi state stands for.')
  [void]$lines.Add('')
  $f = $Report.facts
  if ($null -ne $f) {
    $t = $f.tools
    [void]$lines.Add(('- Windows: {0} ({1}, {2}); image {3}' -f $f.windows, $f.productType, $f.architecture, $f.image))
    [void]$lines.Add(('- This process: administrator {0}, integrity {1}, elevation {2}, session {3}; UAC: EnableLUA {4}, ConsentPromptBehaviorAdmin {5}' -f $f.account.administrator, $f.account.integrity, $f.account.elevation, $f.account.session, $f.enableLua, $f.consentPromptBehaviorAdmin))
    [void]$lines.Add(('- BitLocker before the probe: feature {0}; manage-bde {1}; PowerShell module {2}; fveapi.dll {3}; WMI class {4}; BDESVC {5}; fvevol {6}' -f $t.feature, $t.manageBde, $t.module, $t.fveapi, (Cell $t.wmiClass), $t.bdesvc, (Cell $t.fvevol)))
    # A client OS only (Windows Server's report is as it was).
    $setup = Get-BitLockerSetup $f
    if ($setup -eq 'built in') { [void]$lines.Add(('- BitLocker on this client edition: built in (manage-bde {0}, PowerShell module {1}), so nothing is installed' -f $t.manageBde, $t.module)) }
    if ($setup -eq 'absent') { [void]$lines.Add('- BitLocker on this client edition: absent (no manage-bde, no BitLocker module), so nothing is installed and no VHDX state is read') }
    [void]$lines.Add(('- {0}: key {1}; display labels {2}' -f $Property, $f.propertyKey, $f.labels))
    [void]$lines.Add(('- {0}: key {1}' -f $RequiresAdminProperty, $f.requiresAdminKey))
    foreach ($verb in @($f.verbs)) { [void]$lines.Add('- Drive verb ' + $verb) }
    $m = $f.machine
    [void]$lines.Add(('- Fixed drives: {0}; paging files (WMI) {1}, (registry) {2}; HibernateEnabled {3}; DumpFile {4}; DedicatedDumpFile {5}; BitLockerStatus\BootStatus {6}' -f $f.drives, (Cell $m.pagefilesWmi), (Cell $m.pagefilesRegistry), (Cell $m.hibernate), (Cell $m.dumpFile), (Cell $m.dedicatedDumpFile), (Cell $m.bootStatus)))
  }
  if ($null -ne $Report.user -and $Report.user.error) { [void]$lines.Add('- Standard user: not created: ' + (Cell $Report.user.error)) }
  if ($null -ne $Report.user -and $Report.user.created) { [void]$lines.Add('- Standard user: created (Users only); Secondary Logon service ' + (Cell $Report.user.seclogon)) }
  if ($null -ne $Report.adminAccount -and $Report.adminAccount.error) { [void]$lines.Add('- Administrator account: not created: ' + (Cell $Report.adminAccount.error)) }
  if ($null -ne $Report.adminAccount -and $Report.adminAccount.created) { [void]$lines.Add('- Administrator account: created (Administrators), read through its own interactive logon') }
  $token = Get-FilteredReading $Report
  if ($null -ne $token) { [void]$lines.Add((Show-TokenVerdict $token.account)) }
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
    $size = ''
    if ($v.sizeMb) { $size = ' {0:0.#} GB' -f ($v.sizeMb / 1024) }
    [void]$lines.Add(('#### A{0} VHDX{1}, NTFS, password protector, through BitLocker''s states' -f $size, $where))
    [void]$lines.Add('')
    if ($v.sizeMb) {
      $free = 'unread'
      if ($null -ne $v.freeGb) { $free = '{0} GB' -f $v.freeGb }
      [void]$lines.Add(('- Its size (Get-VhdSize): {0} MB, with {1} free on the work folder''s drive' -f $v.sizeMb, $free))
    }
    if ($null -ne $v.data) {
      $t = '{0} MB, written in {1} s' -f $v.data.mb, $v.data.seconds
      if ($v.data.error) { $t += ': ' + $v.data.error }
      [void]$lines.Add(('- Data on it before BitLocker (Write-VhdData), for its conversion to work through: {0}' -f (Hide $t)))
    }
    if ($v.error) { [void]$lines.Add('- Stopped: ' + (Cell $v.error)) }
  }
  if ($null -ne $Report.vhd -and @($Report.vhd.steps | Where-Object { $_ }).Count -gt 0) {
    $v = $Report.vhd
    [void]$lines.Add('Each IShellItem2 value has its own reader''s fveapi state beside it; manage-bde and WMI are read once, at the row''s start. A row whose fveapi state differs before and after its readings is marked "changed during the readings": judge each value against its own reader''s state.')
    [void]$lines.Add('')
    $columns = @('Step', 'fveapi before', 'IShellItem2, administrator, same process', 'Shell.Application, administrator', 'IShellItem2, administrator, new process', 'IShellItem2, administrator account, unelevated', 'IShellItem2, standard user, logon', 'IShellItem2, standard user, task', 'manage-bde, at the start', 'WMI P/C/L, at the start', 'fveapi after', 'Actions')
    [void]$lines.Add('| ' + ($columns -join ' | ') + ' |')
    [void]$lines.Add('|' + ((@($columns | ForEach-Object { '---' })) -join '|') + '|')
    $unsafe = @()
    foreach ($s in @($v.steps | Where-Object { $_ })) {
      $step = $s.step
      if (Test-Changed $s.fveBefore $s.fveAfter) { $step = '{0} (changed during the readings)' -f $step }
      $cells = @(
        $step, (Show-Fve $s.fveBefore), (Show-Own $s.admin), (Show-AppJudged $s.admin),
        (Show-Own (Get-ReaderDrive $s.adminProcess $v.letter)), (Show-Unelevated $s.adminFiltered $v.letter),
        (Show-Own (Get-ReaderDrive $s.userLogon $v.letter)), (Show-Own (Get-ReaderDrive $s.userTask $v.letter)),
        (Show-Bde $s.admin.manageBde), (Show-Wmi $s.admin.wmi), (Show-Fve $s.fveAfter), $s.actions
      )
      for ($i = 2; $i -le 7; $i++) { if ([string]$cells[$i] -match ' UNSAFE') { $unsafe += ('{0} ({1})' -f $s.step, $columns[$i]) } }
      [void]$lines.Add('| ' + ((@($cells | ForEach-Object { Cell $_ })) -join ' | ') + ' |')
    }
    $list = 'none'
    if ($unsafe.Count -gt 0) { $list = $unsafe -join '; ' }
    [void]$lines.Add('')
    [void]$lines.Add('- UNSAFE, a 1 beside a state that is not fully on: ' + $list)
    foreach ($s in @($v.steps | Where-Object { $_ -and $null -ne $_.holds })) {
      [void]$lines.Add(('- Held, "{0}": {1}' -f $s.step, (Show-Holds $s.holds)))
    }
  }
  Add-GateReport $lines $Report
  if ($Report.error) { [void]$lines.Add(''); [void]$lines.Add('- Probe error: ' + (Cell $Report.error)) }
  if ($null -ne $Report.cleanup) {
    $c = $Report.cleanup
    [void]$lines.Add('')
    [void]$lines.Add(('- Cleanup: VHDX {0}; standard user {1}, its profile {2}; administrator account {3}, its profile {4}; folder {5}' -f (Cell $c.detach), (Cell $c.user), (Cell $c.profile), (Cell $c.adminUser), (Cell $c.adminProfile), (Cell $c.folder)))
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
  $report.gateProbe = Copy-GateProbe
  $report.facts = Get-Facts
  Write-Host 'BitLocker probe: facts read'
  $letters = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { $_.DeviceID.Substring(0, 1).ToUpper() })
  $report.user = $(try { New-ProbeUser } catch { [ordered]@{ error = Fail $_ } })
  $report.adminAccount = $(try { New-ProbeAdmin } catch { [ordered]@{ error = Fail $_ } })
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
