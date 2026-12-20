//! The Windows readers (encryption-gate.md §1.5, §1.8, §2.1, §2.3): fveapi loaded from System32
//! alone, its module's path checked; the volumes of the gate's paths as written and as resolved;
//! the shell property on a single-threaded apartment; the residual places' registry values; the
//! known folders and the package. Every call that can fail gives "no reading", "no opinion" or
//! "unresolved", never a panic, and nothing here names a path beyond a drive letter, or a volume
//! GUID, in anything it reports.

use std::ffi::{c_void, OsStr, OsString};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use windows::core::Interface;
use windows::core::{s, w, GUID, HRESULT, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, APPMODEL_ERROR_NO_PACKAGE, ERROR_FILE_NOT_FOUND, ERROR_INSUFFICIENT_BUFFER,
    ERROR_MORE_DATA, ERROR_SUCCESS, HMODULE, PROPERTYKEY, WIN32_ERROR,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, GetDriveTypeW, GetFinalPathNameByHandleW, GetLongPathNameW,
    GetVolumeNameForVolumeMountPointW, GetVolumePathNamesForVolumeNameW,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING, VOLUME_NAME_GUID,
};
use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;
use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
};
use windows::Win32::System::LibraryLoader::{
    GetModuleFileNameW, GetProcAddress, LoadLibraryExW, SetDefaultDllDirectories,
    LOAD_LIBRARY_SEARCH_APPLICATION_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32,
};
use windows::Win32::System::Registry::{
    RegCloseKey, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
    REG_ROUTINE_FLAGS, RRF_NOEXPAND, RRF_RT_REG_DWORD, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_MULTI_SZ,
    RRF_RT_REG_SZ,
};
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows::Win32::System::Variant::{VT_BOOL, VT_I4, VT_UI4};
use windows::Win32::UI::Shell::PropertiesSystem::PSGetPropertyKeyFromName;
use windows::Win32::UI::Shell::{
    FOLDERID_LocalAppData, FOLDERID_RoamingAppData, IShellItem2, SHCreateItemFromParsingName,
    SHGetKnownFolderPath, KF_FLAG_DEFAULT,
};

use super::{
    crash_control_places, fve_name, hibernation_places, letter_from_names, load_module,
    local_dumps_places, page_files, read_fve, Fve, FveCall, FveOutcome, Located, NoReading, Places,
    Platform, Raw, ResidualPlace, Shell, ShellRead, StatusBuffer, Value, VolumeName, BITLOCKER_KEY,
    GUID_FORM,
};

/// `GetDriveTypeW`'s answer for a network drive. The constant lives in the
/// `Win32_System_WindowsProgramming` feature, which nothing else here needs.
const DRIVE_REMOTE: u32 = 4;
/// The longest path the wide APIs give (`\\?\` paths), in UTF-16 units.
const LONG_PATH: usize = 32_768;
/// `\\?\Volume{GUID}\` and its NUL, with room to spare.
const VOLUME_NAME: usize = 64;

fn wide(text: &OsStr) -> Vec<u16> {
    text.encode_wide().chain(Some(0)).collect()
}

/// The UTF-16 text up to its first NUL, as a string; none if it is not valid UTF-16.
fn text(buffer: &[u16]) -> Option<String> {
    let end = buffer
        .iter()
        .position(|&unit| unit == 0)
        .unwrap_or(buffer.len());
    String::from_utf16(&buffer[..end]).ok()
}

/// `SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR)`.
pub(super) fn harden_dll_search() -> bool {
    // SAFETY: a plain call with constant flags.
    unsafe {
        SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR)
    }
    .is_ok()
}

// --- fveapi (§1.5) ----------------------------------------------------------------------------

/// `HRESULT FveGetStatusW(PCWSTR volume, FVE_STATUS *status)`, as windows_exporter and
/// d4-encryption-verification.md §6.5 declare it.
type FveGetStatusW = unsafe extern "system" fn(*const u16, *mut u8) -> i32;

struct Loaded {
    status: FveGetStatusW,
}

/// fveapi, loaded once per process, and kept loaded for its life.
static LOADED: OnceLock<Result<Loaded, NoReading>> = OnceLock::new();

fn module_path(module: HMODULE) -> Option<String> {
    let mut buffer = vec![0u16; LONG_PATH];
    // SAFETY: the buffer is writable for its length.
    let length = unsafe { GetModuleFileNameW(Some(module), &mut buffer) } as usize;
    (length > 0 && length < buffer.len())
        .then(|| text(&buffer[..length]))
        .flatten()
}

fn system_directory() -> Option<String> {
    let mut buffer = vec![0u16; LONG_PATH];
    // SAFETY: the buffer is writable for its length.
    let length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
    (length > 0 && length < buffer.len())
        .then(|| text(&buffer[..length]))
        .flatten()
}

/// `LoadLibraryExW("fveapi.dll", None, LOAD_LIBRARY_SEARCH_SYSTEM32)`: never by plain name, so a
/// planted `fveapi.dll` beside the app or in the working folder never loads. Windows hands back a
/// module of the same name already loaded from anywhere, so its path is checked before its export
/// is looked up (`load_module` holds that order; `fve_dll_loaded_elsewhere_refused`).
fn load() -> Result<Loaded, NoReading> {
    let status = load_module(
        // SAFETY: a constant name; the module is never freed.
        || unsafe { LoadLibraryExW(w!("fveapi.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32) }.ok(),
        |&module| module_path(module),
        system_directory,
        |&module| {
            // SAFETY: a constant, NUL-terminated name.
            let export = unsafe { GetProcAddress(module, s!("FveGetStatusW")) }?;
            // SAFETY: FveGetStatusW takes the volume's name and a pointer to the status structure,
            // and returns an HRESULT (windows_exporter's fveapi package;
            // d4-encryption-verification.md §6.5).
            Some(unsafe {
                std::mem::transmute::<unsafe extern "system" fn() -> isize, FveGetStatusW>(export)
            })
        },
    )?;
    Ok(Loaded { status })
}

fn loaded() -> Result<&'static Loaded, NoReading> {
    LOADED.get_or_init(load).as_ref().map_err(|reason| *reason)
}

/// The volume the mount manager gives a mount point such as `X:\` now. A junction may lead it to
/// the target's volume, which is why `written` takes a volume only where it lists the place among
/// its mount names (`written_volume`).
fn volume_of(root: &OsStr) -> Option<VolumeName> {
    let root = wide(root);
    let mut buffer = [0u16; VOLUME_NAME];
    // SAFETY: a NUL-terminated name and a writable buffer.
    unsafe { GetVolumeNameForVolumeMountPointW(PCWSTR(root.as_ptr()), &mut buffer) }.ok()?;
    VolumeName::new(&text(&buffer)?)
}

/// The volume of what `path` opens now, as this process resolves the path: the mount manager's GUID
/// name for the volume of the handle (`GetFinalPathNameByHandleW` with `VOLUME_NAME_GUID`), on a
/// handle opened with `FILE_FLAG_BACKUP_SEMANTICS`, so that a folder opens too. None where it does
/// not open (a locked volume's root, say) or the name cannot be read.
fn opened_volume(path: &OsStr) -> Option<VolumeName> {
    let name = wide(path);
    // SAFETY: a NUL-terminated path; the handle is closed below.
    let handle = unsafe {
        CreateFileW(
            PCWSTR(name.as_ptr()),
            FILE_READ_ATTRIBUTES.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            // Opens a folder too.
            FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
    }
    .ok()?;
    let mut buffer = vec![0u16; LONG_PATH];
    // SAFETY: an open handle and a writable buffer.
    let length =
        unsafe { GetFinalPathNameByHandleW(handle, &mut buffer, VOLUME_NAME_GUID) } as usize;
    // SAFETY: the handle CreateFileW opened.
    let _ = unsafe { CloseHandle(handle) };
    if length == 0 || length >= buffer.len() {
        return None;
    }
    // `\\?\Volume{GUID}\the\rest`: the volume is everything up to and including `}\`.
    let path = &buffer[..length];
    let end = path
        .windows(2)
        .position(|pair| pair == [u16::from(b'}'), u16::from(b'\\')])?;
    VolumeName::new(&String::from_utf16(&path[..end + 2]).ok()?)
}

/// The volume a volume's GUID name opens now, in this process (`FveCall::volume_named`, RV-G2-A1):
/// `GetVolumeNameForVolumeMountPointW` on the name, which opens it as this process resolves it and
/// asks the mount manager which volume it reached, and the mount manager's volume of the name's
/// root (`opened_volume`), where the root opens. Each check stands where the other cannot answer: a
/// locked volume's root does not open, and fveapi still reads its state (`locked`). Where both
/// answer, they must agree.
fn named_volume(volume: &VolumeName) -> Option<VolumeName> {
    let name = OsStr::new(volume.as_str());
    match (volume_of(name), opened_volume(name)) {
        (Some(named), Some(opened)) => (named == opened).then_some(named),
        (Some(named), None) => Some(named),
        (None, Some(opened)) => Some(opened),
        (None, None) => None,
    }
}

/// A volume's mount names (`GetVolumePathNamesForVolumeNameW`): its drive letters' roots and the
/// folders it is mounted on, each ending in `\`, never a junction. None if they cannot be read; a
/// name that is not valid UTF-16 is left out.
fn mount_names(volume: &VolumeName) -> Option<Vec<String>> {
    let name = wide(OsStr::new(volume.as_str()));
    let mut buffer = vec![0u16; 1024];
    loop {
        let mut needed = 0u32;
        // SAFETY: a NUL-terminated name, a writable buffer and a writable length.
        match unsafe {
            GetVolumePathNamesForVolumeNameW(PCWSTR(name.as_ptr()), Some(&mut buffer), &mut needed)
        } {
            Ok(()) => break,
            Err(error)
                if error.code() == HRESULT::from_win32(ERROR_MORE_DATA.0)
                    && (needed as usize) > buffer.len()
                    && (needed as usize) <= LONG_PATH =>
            {
                buffer = vec![0u16; needed as usize];
            }
            Err(_) => return None,
        }
    }
    // A list of NUL-terminated names, ended by an empty one.
    Some(
        buffer
            .split(|&unit| unit == 0)
            .take_while(|name| !name.is_empty())
            .filter_map(|name| String::from_utf16(name).ok())
            .collect(),
    )
}

/// The path with its short (8.3) names made long (`GetLongPathNameW`), as the mount manager names
/// mounted folders: `%TEMP%` is often written with them (`C:\Users\RUNNER~1\…`). None where the
/// path does not exist or cannot be read; it is then taken as written.
fn long_path(path: &Path) -> Option<String> {
    let name = wide(path.as_os_str());
    let mut buffer = vec![0u16; 1024];
    for _ in 0..2 {
        // SAFETY: a NUL-terminated path and a writable buffer.
        let length = unsafe { GetLongPathNameW(PCWSTR(name.as_ptr()), Some(&mut buffer)) } as usize;
        if length == 0 || length > LONG_PATH {
            return None;
        }
        if length < buffer.len() {
            return text(&buffer[..length]);
        }
        // Too short: `length` is the size needed, its NUL included.
        buffer = vec![0u16; length];
    }
    None
}

// --- The platform ---------------------------------------------------------------------------------

/// The Windows readers, as the reading uses them.
#[derive(Debug, Clone, Copy)]
pub struct Windows {
    guid_form: bool,
}

impl Windows {
    /// The shipping readers: the GUID form as `GUID_FORM` says.
    pub const fn new() -> Self {
        Self {
            guid_form: GUID_FORM,
        }
    }

    /// The readers with the GUID form chosen, for `fve_guid_path` and `gate_probe`.
    pub const fn with_guid_form(guid_form: bool) -> Self {
        Self { guid_form }
    }
}

impl Default for Windows {
    fn default() -> Self {
        Self::new()
    }
}

impl FveCall for Windows {
    fn mount_volume(&self, letter: char) -> Option<VolumeName> {
        volume_of(OsStr::new(&format!("{letter}:\\")))
    }

    fn volume_named(&self, volume: &VolumeName) -> Option<VolumeName> {
        named_volume(volume)
    }

    fn call(&self, name: &str) -> Result<Raw, NoReading> {
        let loaded = loaded()?;
        let name: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let mut buffer = StatusBuffer::new();
        // SAFETY: a NUL-terminated name, and a 4,096-byte, 8-aligned buffer whose header says it
        // holds the 32-byte version 1 structure: a longer answer cannot overrun it.
        let hr = unsafe { (loaded.status)(name.as_ptr(), buffer.as_mut_ptr()) };
        Ok(buffer.raw(hr))
    }
}

impl Platform for Windows {
    type Shell = ShellReader;

    fn load(&self) -> Result<(), NoReading> {
        loaded().map(|_| ())
    }

    fn system_dir(&self) -> Option<PathBuf> {
        system_directory().map(PathBuf::from)
    }

    fn written(&self, path: &Path) -> Located {
        if !path.is_absolute() {
            return Located::Unresolved;
        }
        if super::is_share(&path.to_string_lossy()) {
            return Located::Remote;
        }
        // Not `GetVolumePathNameW` and then the volume of the mount point it gives: through a
        // junction from C: to D: that gave D:'s volume (Desktop runs 48903867832 and 48912658378),
        // so the junction would lie on its target as written too.
        let written = long_path(path).or_else(|| path.to_str().map(str::to_owned));
        let Some(prefixes) = written.as_deref().and_then(super::mount_prefixes) else {
            return Located::Unresolved;
        };
        // The drive letter's root, the last prefix: a network drive is remote.
        let Some(root) = prefixes.last() else {
            return Located::Unresolved;
        };
        let root = wide(OsStr::new(root));
        // SAFETY: a NUL-terminated root.
        if unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) } == DRIVE_REMOTE {
            return Located::Remote;
        }
        super::written_volume(
            &prefixes,
            |prefix| volume_of(OsStr::new(prefix)),
            mount_names,
        )
        .map_or(Located::Unresolved, Located::Volume)
    }

    fn resolved(&self, path: &Path, create: bool) -> Located {
        if !path.is_absolute() {
            return Located::Unresolved;
        }
        if super::is_share(&path.to_string_lossy()) {
            return Located::Remote;
        }
        if create {
            // Resolution needs an existing folder; a failure shows below as unresolved.
            let _ = std::fs::create_dir_all(path);
        }
        opened_volume(path.as_os_str()).map_or(Located::Unresolved, Located::Volume)
    }

    fn letter(&self, volume: &VolumeName) -> Option<char> {
        letter_from_names(&mount_names(volume)?)
    }

    fn guid_form(&self) -> bool {
        self.guid_form
    }

    fn shell(&self) -> ShellReader {
        ShellReader::new()
    }
}

// --- The shell reader (§1.8) -----------------------------------------------------------------

/// `System.Volume.BitLockerProtection` on this thread's single-threaded apartment.
pub struct ShellReader {
    key: Result<PROPERTYKEY, Shell>,
    /// COM was started here, and is stopped when the reader is dropped, on the same thread.
    started: bool,
}

impl ShellReader {
    /// Starts COM on this thread as a single-threaded apartment, and looks up the property's key:
    /// any other key under the name is no opinion.
    pub fn new() -> Self {
        // SAFETY: COM is started on this thread and stopped in `drop`, on the same thread.
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        if hr.is_err() {
            return Self {
                key: Err(Shell::Failed { hr: hr.0 }),
                started: false,
            };
        }
        let mut key = PROPERTYKEY::default();
        // SAFETY: a constant name and a writable key.
        let found =
            unsafe { PSGetPropertyKeyFromName(w!("System.Volume.BitLockerProtection"), &mut key) };
        let expected = PROPERTYKEY {
            fmtid: GUID::from_u128(BITLOCKER_KEY.0),
            pid: BITLOCKER_KEY.1,
        };
        let key = match found {
            Ok(()) if key == expected => Ok(key),
            Ok(()) => Err(Shell::WrongKey),
            Err(error) => Err(Shell::Failed { hr: error.code().0 }),
        };
        Self { key, started: true }
    }
}

impl Default for ShellReader {
    fn default() -> Self {
        Self::new()
    }
}

impl ShellRead for ShellReader {
    /// A new shell item for `X:\` (the trailing backslash: `C:` parses as the current folder),
    /// then its property. No item is cached.
    fn read(&mut self, letter: char) -> Shell {
        let key = match &self.key {
            Ok(key) => *key,
            Err(shell) => return *shell,
        };
        let root = HSTRING::from(format!("{letter}:\\"));
        // SAFETY: a NUL-terminated name, on a thread where COM is started.
        let item: IShellItem2 = match unsafe { SHCreateItemFromParsingName(&root, None) } {
            Ok(item) => item,
            Err(error) => return Shell::Failed { hr: error.code().0 },
        };
        let mut value = PROPVARIANT::default();
        // The interface's own GetProperty, for its exact HRESULT: the wrapper keeps only failures,
        // and a success such as 0x000401A0 goes into the log (§1.4).
        // SAFETY: a live item, its own vtable entry, and writable outputs.
        let hr = unsafe {
            (Interface::vtable(&item).GetProperty)(Interface::as_raw(&item), &key, &mut value)
        };
        if hr.is_err() {
            // SAFETY: a PROPVARIANT this function owns.
            let _ = unsafe { PropVariantClear(&mut value) };
            return Shell::Failed { hr: hr.0 };
        }
        // SAFETY: the VARTYPE says which member of the union GetProperty wrote.
        let (vt, number) = unsafe {
            let inner = &value.Anonymous.Anonymous;
            let number = match inner.vt {
                VT_I4 => Some(i64::from(inner.Anonymous.lVal)),
                VT_UI4 => Some(i64::from(inner.Anonymous.ulVal)),
                VT_BOOL => Some(i64::from(inner.Anonymous.boolVal.0)),
                _ => None,
            };
            (inner.vt.0, number)
        };
        // SAFETY: a PROPVARIANT this function owns.
        let _ = unsafe { PropVariantClear(&mut value) };
        Shell::Value {
            hr: hr.0,
            vt,
            value: number,
        }
    }
}

impl Drop for ShellReader {
    fn drop(&mut self) {
        if self.started {
            // SAFETY: COM was started on this thread by `new`; every item has been released.
            unsafe { CoUninitialize() };
        }
    }
}

// --- Places (§2.1, §2.2) ----------------------------------------------------------------------------

fn known_folder(id: &GUID) -> Option<PathBuf> {
    // SAFETY: a known folder's id; the string is freed with CoTaskMemFree.
    let path: PWSTR = unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.ok()?;
    // SAFETY: SHGetKnownFolderPath returned a NUL-terminated string.
    let folder = unsafe { path.as_wide() }.to_vec();
    // SAFETY: the string SHGetKnownFolderPath allocated.
    unsafe { CoTaskMemFree(Some(path.0 as *const c_void)) };
    Some(PathBuf::from(OsString::from_wide(&folder)))
}

/// The package's family name, when the app runs packaged.
fn package_family() -> Option<String> {
    let mut length = 0u32;
    // SAFETY: a writable length and no buffer: asks for the length.
    let error = unsafe { GetCurrentPackageFamilyName(&mut length, None) };
    if error == APPMODEL_ERROR_NO_PACKAGE || error != ERROR_INSUFFICIENT_BUFFER || length == 0 {
        return None;
    }
    let mut buffer = vec![0u16; length as usize];
    // SAFETY: a buffer of the length asked for.
    let error =
        unsafe { GetCurrentPackageFamilyName(&mut length, Some(PWSTR(buffer.as_mut_ptr()))) };
    (error == ERROR_SUCCESS).then(|| text(&buffer)).flatten()
}

/// The gate list's places on this PC: the shell's folders, `%TEMP%`, the `LocalAppData` known
/// folder and the package's family name.
pub fn places(
    app: PathBuf,
    cache: PathBuf,
    web_folder: Option<PathBuf>,
    crash_reports: Option<PathBuf>,
) -> Places {
    Places {
        app,
        cache,
        temp: std::env::temp_dir(),
        local_app_data: known_folder(&FOLDERID_LocalAppData),
        package_family: package_family(),
        web_folder,
        crash_reports,
    }
}

/// The profile's folders: `LocalAppData` and `RoamingAppData`, where Credential Manager's files
/// lie (§2.2).
pub fn profile_paths() -> Vec<PathBuf> {
    [&FOLDERID_LocalAppData, &FOLDERID_RoamingAppData]
        .into_iter()
        .filter_map(known_folder)
        .collect()
}

// --- Residual places (§2.3) -------------------------------------------------------------------------

const MEMORY_MANAGEMENT: &str =
    r"SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management";
const POWER: &str = r"SYSTEM\CurrentControlSet\Control\Power";
const CRASH_CONTROL: &str = r"SYSTEM\CurrentControlSet\Control\CrashControl";
const LOCAL_DUMPS: &str = r"SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps";

/// One value under `HKEY_LOCAL_MACHINE`, of the types `flags` allows: its bytes.
fn registry_bytes(key: &str, name: &str, flags: REG_ROUTINE_FLAGS) -> Value<Vec<u8>> {
    let key = HSTRING::from(key);
    let name = HSTRING::from(name);
    let mut size = 0u32;
    // SAFETY: NUL-terminated names and a writable size: asks for the size.
    let error = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            &key,
            &name,
            flags,
            None,
            None,
            Some(&mut size),
        )
    };
    let absent = |error: WIN32_ERROR| error == ERROR_FILE_NOT_FOUND;
    if absent(error) {
        return Value::Absent;
    }
    if error != ERROR_SUCCESS || size == 0 || size > 1 << 20 {
        return Value::Unreadable;
    }
    let mut data = vec![0u8; size as usize];
    // SAFETY: a buffer of the size asked for.
    let error = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            &key,
            &name,
            flags,
            None,
            Some(data.as_mut_ptr().cast::<c_void>()),
            Some(&mut size),
        )
    };
    if absent(error) {
        return Value::Absent;
    }
    if error != ERROR_SUCCESS {
        return Value::Unreadable;
    }
    data.truncate(size as usize);
    Value::Read(data)
}

fn units(bytes: &[u8]) -> Vec<u16> {
    // An odd last byte is no UTF-16 unit, and is left out.
    let (pairs, _) = bytes.as_chunks::<2>();
    pairs.iter().map(|&pair| u16::from_le_bytes(pair)).collect()
}

fn registry_dword(key: &str, name: &str) -> Value<u32> {
    match registry_bytes(key, name, RRF_RT_REG_DWORD) {
        Value::Read(bytes) if bytes.len() == 4 => {
            Value::Read(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
        }
        Value::Read(_) | Value::Unreadable => Value::Unreadable,
        Value::Absent => Value::Absent,
    }
}

/// A string value, `REG_EXPAND_SZ` left unexpanded (`expand` does that, with the process's
/// environment).
fn registry_string(key: &str, name: &str) -> Value<String> {
    match registry_bytes(
        key,
        name,
        RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND,
    ) {
        Value::Read(bytes) => text(&units(&bytes)).map_or(Value::Unreadable, Value::Read),
        Value::Unreadable => Value::Unreadable,
        Value::Absent => Value::Absent,
    }
}

fn registry_strings(key: &str, name: &str) -> Value<Vec<String>> {
    match registry_bytes(key, name, RRF_RT_REG_MULTI_SZ) {
        Value::Read(bytes) => {
            let units = units(&bytes);
            let strings: Option<Vec<String>> = units
                .split(|&unit| unit == 0)
                .take_while(|entry| !entry.is_empty())
                .map(|entry| String::from_utf16(entry).ok())
                .collect();
            strings.map_or(Value::Unreadable, Value::Read)
        }
        Value::Unreadable => Value::Unreadable,
        Value::Absent => Value::Absent,
    }
}

fn registry_key(key: &str) -> Value<()> {
    let key = HSTRING::from(key);
    let mut opened = HKEY::default();
    // SAFETY: a NUL-terminated name and a writable handle, closed below.
    let error = unsafe { RegOpenKeyExW(HKEY_LOCAL_MACHINE, &key, None, KEY_READ, &mut opened) };
    if error == ERROR_SUCCESS {
        // SAFETY: the key RegOpenKeyExW opened.
        let _ = unsafe { RegCloseKey(opened) };
        Value::Read(())
    } else if error == ERROR_FILE_NOT_FOUND {
        Value::Absent
    } else {
        Value::Unreadable
    }
}

fn environment(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

/// The residual places (§2.3): the paging files, the hibernation file, the kernel's crash dumps,
/// and Windows Error Reporting's local dumps for the app's executable (`executable`, its file name)
/// and for `msedgewebview2.exe`.
pub fn residual_places(executable: &str) -> Vec<ResidualPlace> {
    let mut list = page_files(
        registry_strings(MEMORY_MANAGEMENT, "ExistingPageFiles"),
        registry_strings(MEMORY_MANAGEMENT, "PagingFiles"),
    );
    let system_drive: Option<PathBuf> = system_directory()
        .filter(|folder| folder.len() >= 3 && folder.as_bytes()[1] == b':')
        .map(|folder| PathBuf::from(&folder[..3]));
    let hibernation_file = system_drive
        .as_ref()
        .map(|drive| drive.join("hiberfil.sys"));
    let present = match &hibernation_file {
        Some(file) => file.try_exists().map_or(Value::Unreadable, Value::Read),
        None => Value::Unreadable,
    };
    list.extend(hibernation_places(
        registry_dword(POWER, "HibernateEnabled"),
        present,
        hibernation_file,
    ));
    list.extend(crash_control_places(
        registry_dword(CRASH_CONTROL, "CrashDumpEnabled"),
        [
            registry_string(CRASH_CONTROL, "DumpFile"),
            registry_string(CRASH_CONTROL, "MinidumpDir"),
            registry_string(CRASH_CONTROL, "DedicatedDumpFile"),
        ],
        environment,
    ));
    let default =
        environment("LOCALAPPDATA").map(|folder| PathBuf::from(folder).join("CrashDumps"));
    list.extend(local_dumps_places(
        registry_key(LOCAL_DUMPS),
        registry_string(LOCAL_DUMPS, "DumpFolder"),
        [
            registry_string(&format!(r"{LOCAL_DUMPS}\{executable}"), "DumpFolder"),
            registry_string(&format!(r"{LOCAL_DUMPS}\msedgewebview2.exe"), "DumpFolder"),
        ],
        default,
        environment,
    ));
    list
}

// --- Both forms of a volume's name, side by side (fve_guid_path, gate_probe) -------------------

/// One volume read by fveapi through `\\.\X:` and through `\\?\Volume{GUID}`, back to back.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Forms {
    pub letter: FveOutcome,
    pub guid: FveOutcome,
    /// Both accepted, with the same flags.
    pub equal: bool,
}

/// Reads the volume of `X:\` both ways, as `fve_guid_path` and `gate_probe` compare them (§1.5,
/// §7.3). None if fveapi does not load or the letter names no volume.
pub fn compare_forms(letter: char) -> Option<Forms> {
    let platform = Windows::new();
    platform.load().ok()?;
    let volume = platform.mount_volume(letter)?;
    let by_letter = read_fve(&platform, &volume, Some(letter), false);
    let by_guid = read_fve(&platform, &volume, Some(letter), true);
    debug_assert_eq!(fve_name(&volume, Some(letter), true), volume.device());
    let equal = matches!(
        (by_letter.fve, by_guid.fve),
        (Fve::Read { flags: a, .. }, Fve::Read { flags: b, .. }) if a == b
    );
    Some(Forms {
        letter: by_letter,
        guid: by_guid,
        equal,
    })
}
