//! The protection reader (K17, ADR 0021's gate; encryption-gate.md §1–§2). Before the app keeps
//! member data on the disk, every volume that would hold it must be confirmed as protected by
//! BitLocker, fully on. Two readers look at each volume, each on a thread of its own:
//! - fveapi's `FveGetStatusW` (undocumented; windows_exporter reads it the same way), loaded from
//!   System32 alone with its module's path checked, and called with a buffer whose sentinels show
//!   what the call wrote. Its flags decide: `predicate` confirms, or `classify` says why not;
//! - the shell property `System.Volume.BitLockerProtection`, which can only veto: 1 agrees, no
//!   value is no opinion, and any other value refuses.
//!
//! The gate's paths (`gate_paths`) are each checked as written and as resolved, so a junction's own
//! volume counts as well as its target's (`written_volume`), and the volumes are deduplicated by
//! their GUID. A share, a remote drive or a path that does not resolve is never confirmed, and the
//! system volume, when a gate volume lies elsewhere, must be on or off (`decide`).
//!
//! Nothing here is callable from the page. The platform-free core (the classes, the structure
//! checks, the fusing of the two readers, the decision, the gate list and the time limits) is
//! tested on every platform with injected readers. The Windows readers are in `system`, tested on
//! the Windows runner (tests/protection_windows.rs) and, through examples/gate_probe.rs, in
//! BitLocker's states by the by-hand probe. Logs carry classes, counts, drive letters and flags in
//! hex only: never a path beyond a drive letter, and never a volume GUID, which identifies the
//! machine (§1.10).

use std::fmt;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[cfg(windows)]
mod system;
#[cfg(windows)]
pub use system::{
    compare_forms, places, profile_paths, residual_places, Forms, ShellReader, Windows,
};

// --- The predicate and the classes (§1.4, §1.6) ------------------------------------------------

/// The flags every confirming reading holds: 0x1, a BitLocker volume; 0x8, fully encrypted;
/// 0x1000, protection on; and 0x100, inferred as "has a key protector" (set in every on, suspended
/// and converting reading, and absent only with a clear key and no protector).
pub const REQUIRED: u32 = 0x1109;
/// The flags no confirming reading holds: 0x4, off; 0x10, decrypting; 0x20, encrypting; 0x40 and
/// 0x80, paused; 0x400, a clear key; 0x800, locked; and 0x2000, inferred as "conversion in
/// progress" (set in encrypting and decrypting).
pub const REFUSED: u32 = 0x2CF4;
/// The two bits below 0x10000 that are neither required, refused nor ever seen. A new state would
/// most likely show there, so they refuse until `gate_probe` shows which state they mark. 0x200 and
/// 0x4000 (an OS volume with a TPM) are seen and harmless; bits from 0x10000 up vary between
/// Windows builds and are ignored for the decision (logged in hex).
pub const UNSEEN_LOW: u32 = 0x8002;

/// Whether fveapi's flags confirm the volume: every required bit, and no refused or unseen bit.
pub const fn predicate(flags: u32) -> bool {
    flags & REQUIRED == REQUIRED && flags & (REFUSED | UNSEEN_LOW) == 0
}

/// Why a volume is not confirmed (§1.6), as the log and the account menu name it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Reason {
    Off,
    Locked,
    /// Decrypting, the paused form included.
    Decrypting,
    /// Encrypting, or paused.
    Converting,
    /// Protection suspended: a clear key beside a protector.
    Suspended,
    /// A clear key and no protector: device encryption waiting for activation.
    ClearKey,
    /// A bit never seen, no reading, a shell veto, a share, a path that does not resolve, an empty
    /// list.
    Unknown,
}

impl Reason {
    pub const fn name(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Locked => "locked",
            Self::Decrypting => "decrypting",
            Self::Converting => "converting",
            Self::Suspended => "suspended",
            Self::ClearKey => "clearKey",
            Self::Unknown => "unknown",
        }
    }
}

/// A volume's class from fveapi's flags alone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    /// Every required bit and nothing refused: the predicate confirms.
    On,
    Refused(Reason),
}

impl Class {
    pub const fn name(self) -> &'static str {
        match self {
            Self::On => "on",
            Self::Refused(reason) => reason.name(),
        }
    }
}

/// §1.6's table, first matching line first. Lines 1–7 cover every refused bit and both unseen low
/// bits, so line 8 is exactly the predicate (`reasons_cover_predicate`).
pub const fn classify(flags: u32) -> Class {
    if flags & 0x1 == 0 || flags & 0x4 != 0 {
        Class::Refused(Reason::Off)
    } else if flags & 0x800 != 0 {
        Class::Refused(Reason::Locked)
    } else if flags & 0x10 != 0 {
        Class::Refused(Reason::Decrypting)
    } else if flags & (0x20 | 0x40 | 0x80 | 0x2000) != 0 {
        Class::Refused(Reason::Converting)
    } else if flags & 0x400 != 0 && flags & 0x100 != 0 {
        Class::Refused(Reason::Suspended)
    } else if flags & 0x400 != 0 {
        Class::Refused(Reason::ClearKey)
    } else if flags & UNSEEN_LOW != 0 {
        Class::Refused(Reason::Unknown)
    } else if flags & REQUIRED == REQUIRED {
        Class::On
    } else {
        Class::Refused(Reason::Unknown)
    }
}

// --- fveapi's answer: the buffer and the structure checks (§1.5) ------------------------------

/// The buffer's size: a newer Windows that writes a longer structure cannot overrun it.
pub const BUFFER_SIZE: usize = 4096;
/// FVE_STATUS version 1's size, as the call is told it in bytes 0–3.
pub const HEADER_SIZE: u32 = 32;
/// The structure's version, in bytes 4–7.
pub const HEADER_VERSION: u32 = 1;
/// The flags (bytes 8–11) before the call: a reading that leaves them was never written.
pub const SENTINEL: u32 = 0xFFFF_FFFF;
/// Bytes 32–4095 before the call: any other value there means the call wrote past the structure.
pub const TAIL: u8 = 0xA5;
const FLAGS_AT: usize = 8;
const PERCENT_AT: usize = 16;
const TAIL_AT: usize = 32;

/// Check 6: with 0x8 (fully encrypted) set, the converted percentage is within 0.5 of 100. It stays
/// while `gate_probe` reads 100 for every on-state (§7.5); if one reads otherwise it is dropped,
/// with a record. A wrong check costs only speed, never protection. Settled in the by-hand probe of
/// Desktop run 48912658378: `gate_probe` read 100 in all 31 of its readings with 0x8, the four
/// on-states (on, used space only, suspended, clear key) and locked among them, so it stays.
pub const CHECK_FULL_PERCENT: bool = true;
/// Check 2: the call leaves the header as given (32, version 1). If `gate_probe` shows that the
/// call rewrites it, the check becomes "a size of at least 32 and version 1", with a record.
/// Settled in the by-hand probe of Desktop run 48912658378: all 60 of `gate_probe`'s readings left
/// it as given, so it stays.
pub const HEADER_AS_GIVEN: bool = true;
/// Whether every fveapi reading names its volume by GUID (`\\?\Volume{…}`, no trailing backslash)
/// rather than `\\.\X:`: true once `fve_guid_path` (tests/protection_windows.rs) has shown on
/// Windows that the GUID form reads as the letter form does (§1.5). It did, for C: (Desktop runs
/// 48903867832 and 48912658378), and so did all 60 of `gate_probe`'s readings in the by-hand probe
/// of run 48912658378: the 13 states of a VHDX, and the fixed drives, as each reader that answered.
/// A volume without a drive letter is read by GUID either way, and the letter serves the shell
/// alone (its reading checks the letter's volume, before and after). The GUID name is bound to its
/// volume as the letter was (RV-G2-A1): just before and just after the call, it must open that
/// volume in this process (`FveCall::volume_named`), since a logon session can define its own
/// GUID names as it can redefine its drive letters.
pub const GUID_FORM: bool = true;

/// The 4,096 bytes fveapi writes its answer into: 8-byte aligned, the header filled in, the flags
/// and the percentage set to sentinels, the rest to `TAIL`.
#[repr(C, align(8))]
pub struct StatusBuffer([u8; BUFFER_SIZE]);

impl StatusBuffer {
    pub fn new() -> Self {
        let mut bytes = [0u8; BUFFER_SIZE];
        bytes[0..4].copy_from_slice(&HEADER_SIZE.to_le_bytes());
        bytes[4..8].copy_from_slice(&HEADER_VERSION.to_le_bytes());
        bytes[FLAGS_AT..FLAGS_AT + 4].copy_from_slice(&SENTINEL.to_le_bytes());
        bytes[PERCENT_AT..PERCENT_AT + 8].copy_from_slice(&f64::NAN.to_le_bytes());
        bytes[TAIL_AT..].fill(TAIL);
        Self(bytes)
    }

    /// The pointer the call writes through.
    pub fn as_mut_ptr(&mut self) -> *mut u8 {
        self.0.as_mut_ptr()
    }

    /// The bytes, as a test writes an answer into them.
    pub fn bytes_mut(&mut self) -> &mut [u8; BUFFER_SIZE] {
        &mut self.0
    }

    fn u32_at(&self, at: usize) -> u32 {
        u32::from_le_bytes([self.0[at], self.0[at + 1], self.0[at + 2], self.0[at + 3]])
    }

    /// What the call left, with its HRESULT.
    pub fn raw(&self, hr: i32) -> Raw {
        let mut percent = [0u8; 8];
        percent.copy_from_slice(&self.0[PERCENT_AT..PERCENT_AT + 8]);
        Raw {
            hr,
            size: self.u32_at(0),
            version: self.u32_at(4),
            flags: self.u32_at(FLAGS_AT),
            percent: f64::from_le_bytes(percent),
            tail_intact: self.0[TAIL_AT..].iter().all(|&byte| byte == TAIL),
        }
    }
}

impl Default for StatusBuffer {
    fn default() -> Self {
        Self::new()
    }
}

/// One call's answer as the buffer holds it after the call, before the structure checks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Raw {
    pub hr: i32,
    /// The header after the call (check 2).
    pub size: u32,
    pub version: u32,
    pub flags: u32,
    /// `ConvertedPercent`, an f64 at byte 16.
    pub percent: f64,
    /// Bytes 32–4095 all still `TAIL` (check 3).
    pub tail_intact: bool,
}

/// Why fveapi gave no reading (§1.7). Every one leaves the volume "not confirmed", as `unknown`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoReading {
    /// fveapi.dll did not load from System32.
    NotLoaded,
    /// The loaded module's path is not System32's `fveapi.dll`.
    ModulePath,
    /// The module has no `FveGetStatusW`.
    NoExport,
    /// Any HRESULT but `S_OK` (check 1).
    Hresult(i32),
    /// The header changed (check 2).
    Header,
    /// A byte past the structure changed (check 3).
    Tail,
    /// The flags were never written (check 4).
    Sentinel,
    /// The percentage is not a number from 0 to 100 (check 5).
    Percent,
    /// Fully encrypted, with a percentage more than 0.5 short of 100 (check 6).
    NotFull,
    /// The drive letter named another volume just before or just after the call.
    Letter,
    /// The GUID name opened another volume, or none, just before or just after the call
    /// (`FveCall::volume_named`, RV-G2-A1).
    Name,
    /// No answer within the time limit (§1.9).
    TimedOut,
    /// The reader panicked; caught on its thread.
    Panicked,
    /// No reader thread: too many earlier ones still running past their limits, or the system
    /// refused a new thread.
    NoThread,
}

impl NoReading {
    pub const fn name(self) -> &'static str {
        match self {
            Self::NotLoaded => "notLoaded",
            Self::ModulePath => "modulePath",
            Self::NoExport => "noExport",
            Self::Hresult(_) => "hresult",
            Self::Header => "header",
            Self::Tail => "tail",
            Self::Sentinel => "sentinel",
            Self::Percent => "percent",
            Self::NotFull => "notFull",
            Self::Letter => "letter",
            Self::Name => "name",
            Self::TimedOut => "timedOut",
            Self::Panicked => "panicked",
            Self::NoThread => "noThread",
        }
    }
}

/// fveapi's reading of one volume, after the structure checks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Fve {
    Read { flags: u32, percent: f64 },
    Unread(NoReading),
}

/// The structure checks (§1.5): a reading is accepted only if the HRESULT is exactly `S_OK`, the
/// header and the tail are as given, the flags were written, the percentage is a number from 0 to
/// 100, and a fully encrypted volume reads within 0.5 of 100.
pub fn accept(raw: &Raw) -> Fve {
    let unread = Fve::Unread;
    if raw.hr != 0 {
        return unread(NoReading::Hresult(raw.hr));
    }
    let header = if HEADER_AS_GIVEN {
        raw.size == HEADER_SIZE
    } else {
        raw.size >= HEADER_SIZE
    };
    if !header || raw.version != HEADER_VERSION {
        return unread(NoReading::Header);
    }
    if !raw.tail_intact {
        return unread(NoReading::Tail);
    }
    if raw.flags == SENTINEL {
        return unread(NoReading::Sentinel);
    }
    if !(raw.percent.is_finite() && (0.0..=100.0).contains(&raw.percent)) {
        return unread(NoReading::Percent);
    }
    if CHECK_FULL_PERCENT && raw.flags & 0x8 != 0 && 100.0 - raw.percent > 0.5 {
        return unread(NoReading::NotFull);
    }
    Fve::Read {
        flags: raw.flags,
        percent: raw.percent,
    }
}

/// The DLL's file name, always loaded from System32 (§1.5).
pub const FVEAPI: &str = "fveapi.dll";

/// Whether the loaded module's path is System32's `fveapi.dll`: `GetSystemDirectoryW`, then
/// `\fveapi.dll`, ignoring case. Anything else, the app's folder or the working folder included,
/// gives no reading.
pub fn module_path_ok(module: &str, system_dir: &str) -> bool {
    let folder = system_dir.trim_end_matches('\\');
    !folder.is_empty() && module.eq_ignore_ascii_case(&format!("{folder}\\{FVEAPI}"))
}

/// The module check as the reader makes it: no path, no system folder or another path is no
/// reading.
pub fn check_module(module: Option<&str>, system_dir: Option<&str>) -> Result<(), NoReading> {
    match (module, system_dir) {
        (Some(module), Some(system_dir)) if module_path_ok(module, system_dir) => Ok(()),
        _ => Err(NoReading::ModulePath),
    }
}

/// fveapi's loading in its order, with the Windows calls passed in (`system::load`) so that the
/// order is tested on every platform (`load_checks_the_module`): the module by name from System32
/// (`load`), then its path (`path`, `GetModuleFileNameW`) checked against the system folder
/// (`system_dir`), and only then its export looked up (`export`). Windows hands a load by name a
/// module of the same name already loaded from any folder, so the check alone keeps the reader
/// from calling such a copy (`fve_dll_loaded_elsewhere_refused` on Windows).
pub fn load_module<M, F>(
    load: impl FnOnce() -> Option<M>,
    path: impl FnOnce(&M) -> Option<String>,
    system_dir: impl FnOnce() -> Option<String>,
    export: impl FnOnce(&M) -> Option<F>,
) -> Result<F, NoReading> {
    let module = load().ok_or(NoReading::NotLoaded)?;
    check_module(path(&module).as_deref(), system_dir().as_deref())?;
    export(&module).ok_or(NoReading::NoExport)
}

// --- Volumes and drive letters (§1.5, §2.1) ----------------------------------------------------

/// A volume's GUID name as the mount manager gives it: `\\?\Volume{…}\`. The key the volumes are
/// deduplicated by, compared ignoring case. It identifies the machine, so it is never logged or
/// printed: its `Debug` shows no GUID.
#[derive(Clone)]
pub struct VolumeName(String);

impl VolumeName {
    /// The name if it has exactly that form; otherwise none (a name that cannot be built leaves its
    /// path unresolved, and so not confirmed).
    pub fn new(name: &str) -> Option<Self> {
        let guid = name.strip_prefix(r"\\?\Volume{")?.strip_suffix(r"}\")?;
        let well_formed = guid.len() == 36
            && guid.char_indices().all(|(at, c)| {
                if matches!(at, 8 | 13 | 18 | 23) {
                    c == '-'
                } else {
                    c.is_ascii_hexdigit()
                }
            });
        well_formed.then(|| Self(name.to_owned()))
    }

    /// The name with its trailing backslash, as the volume APIs take it.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The name fveapi takes: without the trailing backslash.
    pub fn device(&self) -> &str {
        &self.0[..self.0.len() - 1]
    }
}

impl PartialEq for VolumeName {
    fn eq(&self, other: &Self) -> bool {
        self.0.eq_ignore_ascii_case(&other.0)
    }
}

impl Eq for VolumeName {}

impl fmt::Debug for VolumeName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("VolumeName(<hidden>)")
    }
}

/// The drive letter among a volume's mount names (`GetVolumePathNamesForVolumeNameW`): only an
/// entry of exactly the form `X:\` is one. A folder a volume is mounted on (`C:\Users\…\app\`)
/// lies on another volume, so taking a letter from it would read the wrong one.
pub fn letter_from_names<S: AsRef<str>>(names: &[S]) -> Option<char> {
    names
        .iter()
        .find_map(|name| match name.as_ref().as_bytes() {
            [letter, b':', b'\\'] if letter.is_ascii_alphabetic() => {
                Some(char::from(letter.to_ascii_uppercase()))
            }
            _ => None,
        })
}

/// A path's own prefixes, longest first, each named as a mount point is (`C:\a\b` gives `C:\a\b\`,
/// `C:\a\` and `C:\`; `\\?\C:\a\b` the same): where `written_volume` looks for the volume the path
/// lies on as written. None for a path with no drive letter and root, or with a `.` or `..` in it:
/// such a path is unresolved, and so not confirmed.
pub fn mount_prefixes(path: &str) -> Option<Vec<String>> {
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let letter = match path.as_bytes() {
        [letter, b':', b'\\' | b'/', ..] if letter.is_ascii_alphabetic() => {
            char::from(letter.to_ascii_uppercase())
        }
        _ => return None,
    };
    let mut prefix = format!("{letter}:\\");
    let mut prefixes = vec![prefix.clone()];
    for part in path[3..].split(['\\', '/']).filter(|part| !part.is_empty()) {
        if part == "." || part == ".." {
            return None;
        }
        prefix.push_str(part);
        prefix.push('\\');
        prefixes.push(prefix.clone());
    }
    prefixes.reverse();
    Some(prefixes)
}

/// The volume a path lies on as written (§2.1): that of the first of its prefixes
/// (`mount_prefixes`) which the volume `volume_at` gives for it lists among its mount names
/// (`mount_names`, `GetVolumePathNamesForVolumeNameW`): a drive letter's root, or a folder a volume
/// is mounted on, so a path under a mounted folder lies on that folder's volume. A junction is
/// never one: the mount manager lists no junction. The design's way, `GetVolumePathNameW` and then
/// `GetVolumeNameForVolumeMountPointW`, gave a path through a junction from C: to D: D:'s volume
/// (Desktop runs 48903867832 and 48912658378), and `volume_at` may give a junction its target's
/// volume, which its mount names then leave out. So a junction from C: to X: lies on C: as written,
/// and the gate holds C: as well as X:. A volume whose mount names cannot be read lists none. Names
/// compare ignoring ASCII case and trailing backslashes; any other difference leads to a shorter
/// prefix, the safe side.
pub fn written_volume(
    prefixes: &[String],
    volume_at: impl Fn(&str) -> Option<VolumeName>,
    mount_names: impl Fn(&VolumeName) -> Option<Vec<String>>,
) -> Option<VolumeName> {
    let same = |name: &str, prefix: &str| {
        name.trim_end_matches('\\')
            .eq_ignore_ascii_case(prefix.trim_end_matches('\\'))
    };
    prefixes.iter().find_map(|prefix| {
        let volume = volume_at(prefix)?;
        let names = mount_names(&volume)?;
        names
            .iter()
            .any(|name| same(name, prefix))
            .then_some(volume)
    })
}

/// Whether a path is a share: `\\server\share\…` or `\\?\UNC\…`. Never confirmed (§2.1).
pub fn is_share(path: &str) -> bool {
    let unc = path.len() >= 8 && path[..8].eq_ignore_ascii_case(r"\\?\UNC\");
    unc || (path.starts_with(r"\\") && !path.starts_with(r"\\?\") && !path.starts_with(r"\\.\"))
}

/// The name fveapi is given (§1.5): `\\.\X:` for a volume with a drive letter, unless every reading
/// uses the GUID form; the GUID form for a volume without one.
pub fn fve_name(volume: &VolumeName, letter: Option<char>, guid_form: bool) -> String {
    match letter {
        Some(letter) if !guid_form => format!(r"\\.\{letter}:"),
        _ => volume.device().to_owned(),
    }
}

/// fveapi as one volume's reading uses it: what binds the name it is given to the volume, asked
/// just before and just after the call (the letter's volume, or the volume the GUID name opens),
/// and the call itself.
pub trait FveCall {
    /// The volume the mount manager gives `X:\` now (`GetVolumeNameForVolumeMountPointW`).
    fn mount_volume(&self, letter: char) -> Option<VolumeName>;
    /// The volume `volume`'s GUID name opens now, as this process resolves the name (RV-G2-A1). A
    /// logon session can define its own DOS device under a volume's GUID name
    /// (`DefineDosDeviceW`, no administrator needed), and this process's names reach the session's
    /// own devices before the global ones, while the gate's volumes are the mount manager's. On
    /// Windows: `GetVolumeNameForVolumeMountPointW` on the name, which opens it and asks the mount
    /// manager for the volume it reached, and the mount manager's volume of the name's root
    /// (`GetFinalPathNameByHandleW` with `VOLUME_NAME_GUID`), where it opens; none if the two
    /// differ, or neither answers.
    fn volume_named(&self, volume: &VolumeName) -> Option<VolumeName>;
    /// One `FveGetStatusW` call on a fresh `StatusBuffer`: what the buffer holds after it, or no
    /// reading if fveapi is not loaded.
    fn call(&self, name: &str) -> Result<Raw, NoReading>;
}

/// One volume's fveapi reading, with the call as made, for the log and `gate_probe`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FveOutcome {
    /// What the call left, if it was made.
    pub raw: Option<Raw>,
    pub fve: Fve,
    /// Whether the volume was named by GUID.
    pub guid_form: bool,
}

impl FveOutcome {
    fn unread(reason: NoReading) -> Self {
        Self {
            raw: None,
            fve: Fve::Unread(reason),
            guid_form: false,
        }
    }
}

/// Reads one volume through fveapi (§1.5). The name fveapi is given must name the volume just
/// before and just after the call, or there is no reading: by its letter, the mount manager's
/// volume for `X:\` (`Letter`); by its GUID, the volume the GUID name opens in this process
/// (`Name`, RV-G2-A1). A logon session can redefine its own drive letters and define its own GUID
/// names, which this process's names reach first, while the volume list gives the mount manager's.
pub fn read_fve(
    call: &impl FveCall,
    volume: &VolumeName,
    letter: Option<char>,
    guid_form: bool,
) -> FveOutcome {
    let name = fve_name(volume, letter, guid_form);
    // fveapi is given the letter only outside the GUID form; in the GUID form the letter serves
    // the shell alone, and the shell's reading checks it.
    let checked = letter.filter(|_| !guid_form);
    let by_guid = checked.is_none();
    // What binds the name to the volume, asked just before and just after the call.
    let bound = || match checked {
        Some(letter) => call.mount_volume(letter).as_ref() == Some(volume),
        None => call.volume_named(volume).as_ref() == Some(volume),
    };
    let unbound = if by_guid {
        NoReading::Name
    } else {
        NoReading::Letter
    };
    let unread = |reason, raw| FveOutcome {
        raw,
        fve: Fve::Unread(reason),
        guid_form: by_guid,
    };
    if !bound() {
        return unread(unbound, None);
    }
    let raw = match call.call(&name) {
        Ok(raw) => raw,
        Err(reason) => return unread(reason, None),
    };
    if !bound() {
        return unread(unbound, Some(raw));
    }
    FveOutcome {
        raw: Some(raw),
        fve: accept(&raw),
        guid_form: by_guid,
    }
}

// --- The shell property (§1.8) ------------------------------------------------------------------

/// VARTYPEs the shell reader names in the log.
pub const VT_EMPTY: u16 = 0;
pub const VT_I4: u16 = 3;
pub const VT_BSTR: u16 = 8;
pub const VT_BOOL: u16 = 11;
pub const VT_UI4: u16 = 19;
/// The one value that agrees: "On".
pub const SHELL_ON: i64 = 1;
/// `System.Volume.BitLockerProtection`'s key, as the probe read it on the runner. Another key under
/// that name is no opinion.
pub const BITLOCKER_KEY: (u128, u32) = (0x2d15a9a1_a556_4189_91ad_027458f11a07, 1717);
/// The property's name, looked up in the schema (it is not in propkey.h).
pub const BITLOCKER_PROPERTY: &str = "System.Volume.BitLockerProtection";

/// The shell reader's answer for one volume.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shell {
    /// `IShellItem2::GetProperty` succeeded: its HRESULT (S_OK, or another success such as
    /// 0x000401A0), the value's VARTYPE and, for an integer type, the value.
    Value {
        hr: i32,
        vt: u16,
        value: Option<i64>,
    },
    /// A step failed: COM's start, the key's lookup, the item or the property.
    Failed { hr: i32 },
    /// The name gave another property key.
    WrongKey,
    /// The volume has no drive letter: the shell reads letters only.
    NoLetter,
    /// The drive letter named another volume just before or just after the reading.
    Letter,
    /// Not answered yet: the start set its mode without it (§1.9).
    Pending,
    /// No answer within its limit.
    TimedOut,
    /// Not asked: fveapi did not load, so there was nothing to veto, or too many earlier shell
    /// threads are still running.
    NotAsked,
    /// The reader panicked; caught on its thread.
    Panicked,
}

/// What a shell answer says about the volume.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Opinion {
    /// `VT_I4` 1.
    Agrees,
    /// `VT_I4` with any other value, or any other non-empty VARTYPE.
    Vetoes,
    /// `VT_EMPTY`, an error, a wrong key, no answer or no letter.
    Silent,
}

impl Shell {
    /// The answer's kind, as the log and `gate_probe` name it.
    pub const fn name(&self) -> &'static str {
        match self {
            Self::Value { .. } => "value",
            Self::Failed { .. } => "failed",
            Self::WrongKey => "wrongKey",
            Self::NoLetter => "noLetter",
            Self::Letter => "letter",
            Self::Pending => "pending",
            Self::TimedOut => "timedOut",
            Self::NotAsked => "notAsked",
            Self::Panicked => "panicked",
        }
    }

    pub fn opinion(&self) -> Opinion {
        match *self {
            // A failing HRESULT is no opinion, whatever the PROPVARIANT holds.
            Self::Value { hr, .. } if hr < 0 => Opinion::Silent,
            Self::Value {
                vt: VT_I4,
                value: Some(SHELL_ON),
                ..
            } => Opinion::Agrees,
            Self::Value { vt: VT_EMPTY, .. } => Opinion::Silent,
            Self::Value { .. } => Opinion::Vetoes,
            Self::Failed { .. }
            | Self::WrongKey
            | Self::NoLetter
            | Self::Letter
            | Self::Pending
            | Self::TimedOut
            | Self::NotAsked
            | Self::Panicked => Opinion::Silent,
        }
    }
}

// --- The rule (§1.4) ------------------------------------------------------------------------------

/// A note the log carries beside a volume's judgement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Note {
    /// fveapi confirmed and the shell gave another value.
    ShellVeto,
    /// fveapi refused and the shell said 1.
    ShellDisagrees,
}

impl Note {
    pub const fn name(self) -> &'static str {
        match self {
            Self::ShellVeto => "shellVeto",
            Self::ShellDisagrees => "shellDisagrees",
        }
    }
}

/// One volume, both readers fused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Judgement {
    Confirmed,
    /// A reading that refuses: a state that is not fully on, or a shell veto. In a Disk process it
    /// sets `changed` (§2.5).
    Refused {
        reason: Reason,
        note: Option<Note>,
    },
    /// No fveapi reading: it fails, and holds only the write it guards (§2.5).
    Unread,
}

impl Judgement {
    /// The reason it is not confirmed, if it is not.
    pub const fn reason(self) -> Option<Reason> {
        match self {
            Self::Confirmed => None,
            Self::Refused { reason, .. } => Some(reason),
            Self::Unread => Some(Reason::Unknown),
        }
    }

    /// Its class as the log and `gate_probe` name it: "on", or the reason.
    pub const fn class_name(self) -> &'static str {
        match self.reason() {
            None => "on",
            Some(reason) => reason.name(),
        }
    }

    /// Whether it classifies as on or `off`: the system volume's condition (§2.1).
    const fn on_or_off(self) -> bool {
        matches!(
            self,
            Self::Confirmed
                | Self::Refused {
                    reason: Reason::Off,
                    ..
                }
        )
    }
}

/// §1.4's table: fveapi decides, and the shell can only veto.
pub fn fuse(fve: &Fve, shell: &Shell) -> Judgement {
    match *fve {
        Fve::Unread(_) => Judgement::Unread,
        Fve::Read { flags, .. } => match (classify(flags), shell.opinion()) {
            (Class::On, Opinion::Vetoes) => Judgement::Refused {
                reason: Reason::Unknown,
                note: Some(Note::ShellVeto),
            },
            (Class::On, _) => Judgement::Confirmed,
            (Class::Refused(reason), Opinion::Agrees) => Judgement::Refused {
                reason,
                note: Some(Note::ShellDisagrees),
            },
            (Class::Refused(reason), _) => Judgement::Refused { reason, note: None },
        },
    }
}

// --- The gate list (§2.1) -------------------------------------------------------------------------

/// The gate list's items, in order: the first volume not confirmed gives the reason.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Item {
    /// 1. The app's folder, `%LOCALAPPDATA%\<identifier>` (`app_local_data_dir`).
    App,
    /// 2. `<app>\webview`, the web folders' parent (8o).
    Webview,
    /// 3. `<app>\image-cache` (`images::store::FOLDER` under `app_cache_dir`, the same folder as
    ///    the app's on Windows).
    ImageCache,
    /// 4. `%TEMP%` (`std::env::temp_dir()`): the app, WebView2 and crash reporters write there.
    Temp,
    /// 5. When packaged: `%LOCALAPPDATA%\Packages\<family name>\LocalCache`.
    LocalCache,
    /// 6. The web folder the start chooses, `<app>\webview\<id>`, resolved again just before the
    ///    window is built.
    WebFolder,
    /// 7. WebView2's crash-report folder, when it lies outside the web folder (8ab judges it).
    CrashReports,
}

/// The web folders' parent under the app's folder (item 2).
pub const WEBVIEW_FOLDER: &str = "webview";

/// What the gate list is built from: the shell's folders, and on Windows `system::places`'s.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Places {
    /// The app's local data folder (`app_local_data_dir`).
    pub app: PathBuf,
    /// The app's cache folder (`app_cache_dir`), the image cache's parent.
    pub cache: PathBuf,
    /// `std::env::temp_dir()`.
    pub temp: PathBuf,
    /// The `LocalAppData` known folder, for a packaged app's `LocalCache`.
    pub local_app_data: Option<PathBuf>,
    /// The package's family name, when `GetCurrentPackageFamilyName` succeeds.
    pub package_family: Option<String>,
    /// The web folder the start chose (item 6), once chosen.
    pub web_folder: Option<PathBuf>,
    /// WebView2's crash-report folder (item 7), when the start judges it.
    pub crash_reports: Option<PathBuf>,
}

/// The gate list, items 1–7 in order (§2.1). Each path is then checked as written and as
/// resolved.
pub fn gate_paths(places: &Places) -> Vec<(Item, PathBuf)> {
    let mut list = vec![
        (Item::App, places.app.clone()),
        (Item::Webview, places.app.join(WEBVIEW_FOLDER)),
        (
            Item::ImageCache,
            places.cache.join(crate::images::store::FOLDER),
        ),
        (Item::Temp, places.temp.clone()),
    ];
    if let (Some(local), Some(family)) = (&places.local_app_data, &places.package_family) {
        list.push((
            Item::LocalCache,
            local.join("Packages").join(family).join("LocalCache"),
        ));
    }
    if let Some(folder) = &places.web_folder {
        list.push((Item::WebFolder, folder.clone()));
    }
    if let Some(folder) = &places.crash_reports {
        list.push((Item::CrashReports, folder.clone()));
    }
    list
}

/// Where a path lies, as the platform finds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Located {
    /// On a local volume.
    Volume(VolumeName),
    /// A share, or a drive of type `DRIVE_REMOTE`.
    Remote,
    /// It does not resolve (a `subst` drive fails here: the safe side).
    Unresolved,
}

/// A path's place in one reading: its volume's index in `Volumes`, or why it has none.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Place {
    Volume(usize),
    Remote,
    Unresolved,
}

/// One path of the list, as written and as resolved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Entry {
    pub written: Place,
    pub resolved: Place,
}

/// The volumes of one reading, each once: deduplicated by GUID.
#[derive(Debug, Clone, Default)]
pub struct Volumes(Vec<VolumeName>);

impl Volumes {
    /// The place of a located path: an existing volume's index, or a new one's.
    pub fn place(&mut self, located: Located) -> Place {
        match located {
            Located::Volume(name) => {
                Place::Volume(match self.0.iter().position(|known| *known == name) {
                    Some(at) => at,
                    None => {
                        self.0.push(name);
                        self.0.len() - 1
                    }
                })
            }
            Located::Remote => Place::Remote,
            Located::Unresolved => Place::Unresolved,
        }
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn names(&self) -> &[VolumeName] {
        &self.0
    }
}

/// A volume as the decision sees it: its letter, and both readers fused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Judged {
    pub letter: Option<char>,
    pub judgement: Judgement,
}

/// The gate's answer for one reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Decision {
    pub confirmed: bool,
    /// Why not, when not: from the first volume not confirmed in list order, as written before as
    /// resolved, and then from the system volume.
    pub reason: Option<Reason>,
    /// That volume's drive letter, if it has one.
    pub drive: Option<char>,
    /// Some gate volume, or the system volume, refused: a definite state rather than a failure.
    /// A share counts as one. In a Disk process a refusing reading sets `changed`; a failing one
    /// holds only its write (§2.5, 8ab).
    pub refused: bool,
    /// The gate's volumes, each once.
    pub volumes: usize,
    /// How many of them are confirmed.
    pub confirmed_volumes: usize,
}

/// The gate (§1.4, §2.1): it confirms only if the list is not empty, every path resolved as
/// written and as resolved, every volume is confirmed, and the system volume, when a gate volume
/// lies elsewhere, classifies as on or `off`. Otherwise the reason comes from the first volume not
/// confirmed, in list order, and then from the system volume, with its letter as the drive.
pub fn decide(entries: &[Entry], judged: &[Judged], system: Option<Place>) -> Decision {
    let mut first: Option<(Reason, Option<char>)> = None;
    let mut refused = false;
    let mut gate: Vec<usize> = Vec::new();
    let mut not_confirmed = |reason: Reason, drive: Option<char>| {
        first.get_or_insert((reason, drive));
    };
    if entries.is_empty() {
        not_confirmed(Reason::Unknown, None);
    }
    for entry in entries {
        for place in [entry.written, entry.resolved] {
            match place {
                Place::Remote => {
                    refused = true;
                    not_confirmed(Reason::Unknown, None);
                }
                Place::Unresolved => not_confirmed(Reason::Unknown, None),
                Place::Volume(at) => {
                    if !gate.contains(&at) {
                        gate.push(at);
                    }
                    match judged.get(at) {
                        Some(Judged {
                            judgement: Judgement::Confirmed,
                            ..
                        }) => {}
                        Some(Judged {
                            letter,
                            judgement: Judgement::Refused { reason, .. },
                        }) => {
                            refused = true;
                            not_confirmed(*reason, *letter);
                        }
                        Some(Judged {
                            letter,
                            judgement: Judgement::Unread,
                        }) => not_confirmed(Reason::Unknown, *letter),
                        None => not_confirmed(Reason::Unknown, None),
                    }
                }
            }
        }
    }
    // The system volume, when a gate volume lies elsewhere: a fixed data volume that unlocks
    // automatically keeps its key there.
    if gate.iter().any(|&at| system != Some(Place::Volume(at))) {
        let system = match system {
            Some(Place::Volume(at)) => judged.get(at),
            _ => None,
        };
        match system {
            Some(volume) if volume.judgement.on_or_off() => {}
            Some(Judged {
                letter,
                judgement: Judgement::Refused { reason, .. },
            }) => {
                refused = true;
                not_confirmed(*reason, *letter);
            }
            Some(Judged { letter, .. }) => not_confirmed(Reason::Unknown, *letter),
            None => not_confirmed(Reason::Unknown, None),
        }
    }
    let confirmed_volumes = gate
        .iter()
        .filter(|&&at| matches!(judged.get(at), Some(volume) if volume.judgement == Judgement::Confirmed))
        .count();
    Decision {
        confirmed: first.is_none(),
        reason: first.map(|(reason, _)| reason),
        drive: first.and_then(|(_, drive)| drive),
        refused,
        volumes: gate.len(),
        confirmed_volumes,
    }
}

// --- Residual places (§2.3): read and reported, never gating ---------------------------------

/// A place the app does not control that may hold member data's pages or dumps.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ResidualKind {
    PagingFile,
    Hibernation,
    CrashDump,
}

impl ResidualKind {
    pub const fn name(self) -> &'static str {
        match self {
            Self::PagingFile => "pagingFile",
            Self::Hibernation => "hibernation",
            Self::CrashDump => "crashDump",
        }
    }
}

/// A residual place to read: its path, or none if the value naming it could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResidualPlace {
    pub kind: ResidualKind,
    pub path: Option<PathBuf>,
}

/// A residual place that is not confirmed: on a volume that is not, `{kind, drive}`; unreadable or
/// unresolved, `{kind, drive: None}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Residual {
    pub kind: ResidualKind,
    pub drive: Option<char>,
}

/// A registry value as the residual places read it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value<T> {
    Absent,
    Unreadable,
    Read(T),
}

/// A paging-file entry as the registry holds it (`\??\D:\pagefile.sys` in `ExistingPageFiles`;
/// `C:\pagefile.sys 1024 4096` or `?:\pagefile.sys` in `PagingFiles`): its path, or none when it
/// names no drive.
pub fn page_file_path(entry: &str) -> Option<PathBuf> {
    let entry = entry.trim();
    let entry = entry.strip_prefix(r"\??\").unwrap_or(entry);
    let path = entry.split_whitespace().next()?;
    let bytes = path.as_bytes();
    let drive =
        bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'\\';
    drive.then(|| PathBuf::from(path))
}

/// The paging files: `ExistingPageFiles` (those in use), then `PagingFiles` when the first holds
/// none. Neither readable: one place of unknown drive.
pub fn page_files(
    existing: Value<Vec<String>>,
    configured: Value<Vec<String>>,
) -> Vec<ResidualPlace> {
    let listed = |entries: &[String]| -> Vec<ResidualPlace> {
        entries
            .iter()
            .filter(|entry| !entry.trim().is_empty())
            .map(|entry| ResidualPlace {
                kind: ResidualKind::PagingFile,
                path: page_file_path(entry),
            })
            .collect()
    };
    if let Value::Read(entries) = &existing {
        let places = listed(entries);
        if !places.is_empty() {
            return places;
        }
    }
    match (&existing, &configured) {
        (_, Value::Read(entries)) => listed(entries),
        (Value::Unreadable, _) | (_, Value::Unreadable) => vec![ResidualPlace {
            kind: ResidualKind::PagingFile,
            path: None,
        }],
        _ => Vec::new(),
    }
}

/// Expands `%NAME%` in a registry string through `lookup`. An unknown name or an unpaired `%`
/// gives none: the place is then reported with no drive.
pub fn expand(value: &str, lookup: impl Fn(&str) -> Option<String>) -> Option<String> {
    let mut expanded = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('%') {
        expanded.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        let end = after.find('%')?;
        expanded.push_str(&lookup(&after[..end])?);
        rest = &after[end + 1..];
    }
    expanded.push_str(rest);
    Some(expanded)
}

/// The hibernation file: on the system drive, where `HibernateEnabled` is set or the file is there.
pub fn hibernation_places(
    enabled: Value<u32>,
    present: Value<bool>,
    file: Option<PathBuf>,
) -> Vec<ResidualPlace> {
    let on = matches!(enabled, Value::Read(value) if value != 0) || present == Value::Read(true);
    let unknown = !on && enabled == Value::Unreadable && present == Value::Unreadable;
    if on || unknown {
        vec![ResidualPlace {
            kind: ResidualKind::Hibernation,
            path: if on { file } else { None },
        }]
    } else {
        Vec::new()
    }
}

/// The kernel's crash dumps (`CrashControl`): with `CrashDumpEnabled` set, each of `DumpFile`,
/// `MinidumpDir` and `DedicatedDumpFile` that is there.
pub fn crash_control_places(
    enabled: Value<u32>,
    values: [Value<String>; 3],
    lookup: impl Fn(&str) -> Option<String>,
) -> Vec<ResidualPlace> {
    let unknown = ResidualPlace {
        kind: ResidualKind::CrashDump,
        path: None,
    };
    match enabled {
        Value::Read(0) | Value::Absent => Vec::new(),
        Value::Unreadable => vec![unknown],
        Value::Read(_) => values
            .into_iter()
            .filter_map(|value| match value {
                Value::Absent => None,
                Value::Unreadable => Some(unknown.clone()),
                Value::Read(text) => Some(ResidualPlace {
                    kind: ResidualKind::CrashDump,
                    path: expand(&text, &lookup).map(PathBuf::from),
                }),
            })
            .collect(),
    }
}

/// Windows Error Reporting's local dumps, where its `LocalDumps` key exists: its `DumpFolder`, or
/// `default` (`%LOCALAPPDATA%\CrashDumps`) without one, overridden by the same value under the
/// subkeys for the app's executable and for `msedgewebview2.exe`.
pub fn local_dumps_places(
    key: Value<()>,
    folder: Value<String>,
    overrides: [Value<String>; 2],
    default: Option<PathBuf>,
    lookup: impl Fn(&str) -> Option<String>,
) -> Vec<ResidualPlace> {
    let place = |path: Option<PathBuf>| ResidualPlace {
        kind: ResidualKind::CrashDump,
        path,
    };
    match key {
        Value::Absent => return Vec::new(),
        Value::Unreadable => return vec![place(None)],
        Value::Read(()) => {}
    }
    let parent = match &folder {
        Value::Read(text) => expand(text, &lookup).map(PathBuf::from),
        Value::Absent => default,
        Value::Unreadable => None,
    };
    let mut places: Vec<ResidualPlace> = Vec::new();
    for value in overrides {
        let path = match value {
            Value::Read(text) => expand(&text, &lookup).map(PathBuf::from),
            Value::Absent => parent.clone(),
            Value::Unreadable => None,
        };
        let next = place(path);
        if !places.contains(&next) {
            places.push(next);
        }
    }
    places
}

// --- The reading: threads and time limits (§1.9) -------------------------------------------------

/// How long a reading waits for each reader, from the reading's start.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// fveapi's answer (with the volumes' resolution, made on its thread).
    pub fve: Duration,
    /// For the start's mode: how long after fveapi's answer the shell may still have its say.
    pub shell_after_fve: Option<Duration>,
    /// The shell's answer, to complete the reading.
    pub shell: Duration,
}

impl Limits {
    /// At start: the mode waits for fveapi at most 2 s, then for the shell at most 250 ms more; the
    /// shell's answer within 5 s still completes the reading.
    pub const START: Self = Self {
        fve: Duration::from_secs(2),
        shell_after_fve: Some(Duration::from_millis(250)),
        shell: Duration::from_secs(5),
    };
    /// Later readings (before writes; when the account menu's panel opens): 5 s for each reader.
    pub const LATER: Self = Self {
        fve: Duration::from_secs(5),
        shell_after_fve: None,
        shell: Duration::from_secs(5),
    };
}

/// What one reading reads.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Request {
    /// The gate's paths in list order (`gate_paths`). A folder that does not exist is created
    /// first: resolution needs an existing folder.
    pub gate: Vec<PathBuf>,
    /// The profile's folders (`%LOCALAPPDATA%`, `%APPDATA%`): read in the same reading, never
    /// gating; they feed `keep_snapshot` (§2.2, 8ab).
    pub profile: Vec<PathBuf>,
    /// The residual places (§2.3): read with the same readers, as written, never created.
    pub residual: Vec<ResidualPlace>,
}

impl Request {
    /// A request for the gate list alone.
    pub fn gate(list: Vec<(Item, PathBuf)>) -> Self {
        Self {
            gate: list.into_iter().map(|(_, path)| path).collect(),
            ..Self::default()
        }
    }
}

/// The platform's side of a reading. `system::Windows` on Windows; fakes in the tests.
pub trait Platform: FveCall + Send + Sync + 'static {
    type Shell: ShellRead;
    /// Loads fveapi.dll from System32 and checks its module's path and export, once per process.
    /// Called on the reading's fveapi thread, before the shell's thread starts (§1.5).
    fn load(&self) -> Result<(), NoReading>;
    /// The system folder (`GetSystemDirectoryW`): its volume is the system volume.
    fn system_dir(&self) -> Option<PathBuf>;
    /// The path's volume as written (`written_volume`): the first of its own prefixes that a
    /// volume lists among its mount names, a drive letter's root or a mounted folder, never a
    /// junction; its short names made long first where the path exists.
    fn written(&self, path: &Path) -> Located;
    /// The path's volume as resolved: `GetFinalPathNameByHandleW` with `VOLUME_NAME_GUID`, on a
    /// handle opened with `FILE_FLAG_BACKUP_SEMANTICS`; the folder is made first if `create` and it
    /// is missing.
    fn resolved(&self, path: &Path, create: bool) -> Located;
    /// The volume's drive letter (`letter_from_names` over its mount names).
    fn letter(&self, volume: &VolumeName) -> Option<char>;
    /// Whether fveapi gets the GUID form for every reading (`GUID_FORM`).
    fn guid_form(&self) -> bool;
    /// The shell reader, made on the reading's shell thread: COM started there as a
    /// single-threaded apartment, and the property's key looked up.
    fn shell(&self) -> Self::Shell;
}

/// The shell reader, on its own thread: a new shell item for each reading.
pub trait ShellRead {
    fn read(&mut self, letter: char) -> Shell;
}

/// The volumes a reading found, made on its fveapi thread. Holds the volumes' GUIDs, so it stays
/// private: what leaves the reader is letters, flags and classes.
#[derive(Debug, Clone, Default)]
struct Resolution {
    volumes: Volumes,
    letters: Vec<Option<char>>,
    gate: Vec<Entry>,
    profile: Vec<Entry>,
    system: Option<Place>,
    residual: Vec<(ResidualKind, Option<Place>)>,
}

fn entry<P: Platform>(platform: &P, volumes: &mut Volumes, path: &Path, create: bool) -> Entry {
    // Resolved first: it makes a missing folder, which the volume as written does not need.
    let resolved = platform.resolved(path, create);
    let written = platform.written(path);
    Entry {
        written: volumes.place(written),
        resolved: volumes.place(resolved),
    }
}

fn resolve<P: Platform>(platform: &P, request: &Request) -> Resolution {
    let mut volumes = Volumes::default();
    let gate = request
        .gate
        .iter()
        .map(|path| entry(platform, &mut volumes, path, true))
        .collect();
    let profile = request
        .profile
        .iter()
        .map(|path| entry(platform, &mut volumes, path, false))
        .collect();
    let system = platform
        .system_dir()
        .map(|folder| volumes.place(platform.written(&folder)));
    let residual = request
        .residual
        .iter()
        .map(|place| {
            let located = place.path.as_ref().map(|path| platform.written(path));
            (place.kind, located.map(|located| volumes.place(located)))
        })
        .collect();
    let letters = volumes
        .names()
        .iter()
        .map(|volume| platform.letter(volume))
        .collect();
    Resolution {
        volumes,
        letters,
        gate,
        profile,
        system,
        residual,
    }
}

/// One volume of a reading, as it may be logged: no GUID, no path.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VolumeReport {
    pub letter: Option<char>,
    /// A gate volume (rather than only the system volume, a profile volume or a residual place's).
    pub gate: bool,
    /// The system volume.
    pub system: bool,
    pub fve: FveOutcome,
    pub shell: Shell,
    pub judgement: Judgement,
}

/// One reading.
#[derive(Debug, Clone, PartialEq)]
pub struct Reading {
    /// Both readers answered or reached their limits (or fveapi did not answer, which leaves
    /// nothing to wait for). A write of member data needs a full reading (§2.4).
    pub full: bool,
    pub decision: Decision,
    /// Whether every volume of the profile's folders is confirmed; none when none were asked.
    pub profile_confirmed: Option<bool>,
    /// The residual places that are not confirmed.
    pub residual: Vec<Residual>,
    pub volumes: Vec<VolumeReport>,
    /// fveapi loaded from System32, its module's path and export checked.
    pub module_checked: bool,
    /// When each reader answered, from the reading's start.
    pub fve_ms: Option<u64>,
    pub shell_ms: Option<u64>,
    /// How long the reading had run when this was made.
    pub waited_ms: u64,
}

/// Whether the start's full reading sets `changed`: the mode was Disk (confirmed), and the shell's
/// later answer (or anything else the full reading holds) refuses (§1.9, §2.5). Every write of
/// member data needs a full reading, so this comes before the first write.
pub fn changed(mode: &Reading, full: &Reading) -> bool {
    mode.decision.confirmed && !full.decision.confirmed && full.decision.refused
}

enum FveMsg {
    Resolved(Resolution),
    /// Each volume's outcome in `Resolution::volumes` order, or none if the thread panicked; and
    /// whether the module was checked.
    Done(Option<Vec<FveOutcome>>, bool),
}

enum ShellMsg {
    /// Each volume's answer in `Resolution::volumes` order, or none if the thread panicked.
    Done(Option<Vec<Shell>>),
}

/// What a wait on one reader's messages gave, with the time from the reading's start.
enum Next<T> {
    Got(T, Duration),
    Timeout(Duration),
    Closed(Duration),
}

/// A reader's messages, waited on until a deadline from the reading's start. A channel in the
/// shell; a script on a simulated clock in the tests.
trait Inbox<T> {
    fn next_by(&mut self, deadline: Duration) -> Next<T>;
}

struct Channel<T> {
    receiver: Receiver<T>,
    start: Instant,
}

impl<T> Inbox<T> for Channel<T> {
    fn next_by(&mut self, deadline: Duration) -> Next<T> {
        let now = self.start.elapsed();
        let got = if now >= deadline {
            self.receiver
                .try_recv()
                .map_err(|error| matches!(error, TryRecvError::Disconnected))
        } else {
            self.receiver
                .recv_timeout(deadline - now)
                .map_err(|error| matches!(error, RecvTimeoutError::Disconnected))
        };
        let at = self.start.elapsed();
        match got {
            Ok(message) => Next::Got(message, at),
            Err(true) => Next::Closed(at),
            Err(false) => Next::Timeout(at.max(deadline)),
        }
    }
}

/// How a reader's wait ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum End {
    Open,
    Answered,
    /// Past its limit: whatever it sends later is dropped.
    TimedOut,
    /// Its thread ended without an answer, or never started.
    Closed,
}

/// One reading's waits (§1.9), over any inboxes: the mode's, then the full reading's.
struct Waiter<F, S> {
    limits: Limits,
    fve: F,
    shell: S,
    resolution: Option<Resolution>,
    fve_end: End,
    fve_answer: Option<(Option<Vec<FveOutcome>>, bool)>,
    fve_at: Option<Duration>,
    shell_end: End,
    shell_answer: Option<Option<Vec<Shell>>>,
    shell_at: Option<Duration>,
    /// No fveapi thread was started for this reading.
    no_fve_thread: bool,
    now: Duration,
}

impl<F: Inbox<FveMsg>, S: Inbox<ShellMsg>> Waiter<F, S> {
    fn new(limits: Limits, fve: F, shell: S) -> Self {
        Self {
            limits,
            fve,
            shell,
            resolution: None,
            fve_end: End::Open,
            fve_answer: None,
            fve_at: None,
            shell_end: End::Open,
            shell_answer: None,
            shell_at: None,
            no_fve_thread: false,
            now: Duration::ZERO,
        }
    }

    /// The mode's wait: fveapi up to its limit, then the shell up to `shell_after_fve` after
    /// fveapi's answer. A shell that has not answered by then is no opinion, for the mode.
    fn mode(&mut self) -> Reading {
        self.wait_fve();
        let answered = matches!(self.fve_answer, Some((Some(_), _)));
        if let (true, Some(at), Some(after)) = (answered, self.fve_at, self.limits.shell_after_fve)
        {
            self.wait_shell((at + after).min(self.limits.shell));
        }
        self.assemble()
    }

    /// The full reading's wait: fveapi up to its limit, and if it answered, the shell up to its own.
    fn complete(&mut self) -> Reading {
        self.wait_fve();
        if self.fve_at.is_some() {
            self.wait_shell(self.limits.shell);
        }
        self.assemble()
    }

    fn wait_fve(&mut self) {
        while self.fve_end == End::Open {
            match self.fve.next_by(self.limits.fve) {
                Next::Got(FveMsg::Resolved(resolution), at) => {
                    self.resolution = Some(resolution);
                    self.now = self.now.max(at);
                }
                Next::Got(FveMsg::Done(outcomes, module_checked), at) => {
                    self.fve_answer = Some((outcomes, module_checked));
                    self.fve_at = Some(at);
                    self.fve_end = End::Answered;
                    self.now = self.now.max(at);
                }
                Next::Timeout(at) => {
                    self.fve_end = End::TimedOut;
                    self.now = self.now.max(at);
                }
                Next::Closed(at) => {
                    self.fve_end = End::Closed;
                    self.now = self.now.max(at);
                }
            }
        }
    }

    fn wait_shell(&mut self, deadline: Duration) {
        if self.shell_end != End::Open {
            return;
        }
        match self.shell.next_by(deadline) {
            Next::Got(ShellMsg::Done(shells), at) => {
                self.shell_answer = Some(shells);
                self.shell_at = Some(at);
                self.shell_end = End::Answered;
                self.now = self.now.max(at);
            }
            Next::Timeout(at) => {
                // Short of its own limit (the mode's wait) the shell may still answer.
                if deadline >= self.limits.shell {
                    self.shell_end = End::TimedOut;
                }
                self.now = self.now.max(at);
            }
            Next::Closed(at) => {
                self.shell_end = End::Closed;
                self.now = self.now.max(at);
            }
        }
    }

    fn assemble(&self) -> Reading {
        let waited_ms = millis(self.now);
        let fve_ms = self.fve_at.map(millis);
        let shell_ms = self.shell_at.map(millis);
        let module_checked = matches!(self.fve_answer, Some((_, true)));
        let full =
            self.fve_end != End::Open && (self.fve_at.is_none() || self.shell_end != End::Open);
        let Some(resolution) = &self.resolution else {
            return Reading {
                full,
                decision: Decision {
                    confirmed: false,
                    reason: Some(Reason::Unknown),
                    drive: None,
                    refused: false,
                    volumes: 0,
                    confirmed_volumes: 0,
                },
                profile_confirmed: None,
                residual: Vec::new(),
                volumes: Vec::new(),
                module_checked,
                fve_ms,
                shell_ms,
                waited_ms,
            };
        };
        let count = resolution.volumes.len();
        let outcomes: Vec<FveOutcome> = match &self.fve_answer {
            Some((Some(outcomes), _)) if outcomes.len() == count => outcomes.clone(),
            Some(_) => vec![FveOutcome::unread(NoReading::Panicked); count],
            None if self.no_fve_thread => vec![FveOutcome::unread(NoReading::NoThread); count],
            None => vec![FveOutcome::unread(NoReading::TimedOut); count],
        };
        let shells: Vec<Shell> = match (&self.shell_answer, self.shell_end) {
            (Some(Some(shells)), _) if shells.len() == count => shells.clone(),
            (Some(_), _) => vec![Shell::Panicked; count],
            (None, End::Open) => vec![Shell::Pending; count],
            (None, End::TimedOut) => vec![Shell::TimedOut; count],
            (None, _) => vec![Shell::NotAsked; count],
        };
        let judged: Vec<Judged> = (0..count)
            .map(|at| Judged {
                letter: resolution.letters.get(at).copied().flatten(),
                judgement: fuse(&outcomes[at].fve, &shells[at]),
            })
            .collect();
        let decision = decide(&resolution.gate, &judged, resolution.system);
        let confirmed = |place: Place| matches!(place, Place::Volume(at) if judged[at].judgement == Judgement::Confirmed);
        let profile_confirmed = (!resolution.profile.is_empty()).then(|| {
            resolution
                .profile
                .iter()
                .all(|entry| confirmed(entry.written) && confirmed(entry.resolved))
        });
        let mut residual: Vec<Residual> = Vec::new();
        for (kind, place) in &resolution.residual {
            let report = match place {
                Some(Place::Volume(at)) if judged[*at].judgement == Judgement::Confirmed => None,
                Some(Place::Volume(at)) => Some(Residual {
                    kind: *kind,
                    drive: judged[*at].letter,
                }),
                _ => Some(Residual {
                    kind: *kind,
                    drive: None,
                }),
            };
            if let Some(report) = report {
                if !residual.contains(&report) {
                    residual.push(report);
                }
            }
        }
        let in_gate = |at: usize| {
            resolution.gate.iter().any(|entry| {
                entry.written == Place::Volume(at) || entry.resolved == Place::Volume(at)
            })
        };
        let volumes = (0..count)
            .map(|at| VolumeReport {
                letter: judged[at].letter,
                gate: in_gate(at),
                system: resolution.system == Some(Place::Volume(at)),
                fve: outcomes[at],
                shell: shells[at],
                judgement: judged[at].judgement,
            })
            .collect();
        Reading {
            full,
            decision,
            profile_confirmed,
            residual,
            volumes,
            module_checked,
            fve_ms,
            shell_ms,
            waited_ms,
        }
    }
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

/// How many reader threads of each kind may still be running, past their limits, before a new
/// reading starts no more of that kind: a reader that hangs is abandoned, and this bounds what the
/// abandoned ones hold. fveapi past the bound is no reading; the shell past it is no opinion.
const MAX_THREADS: usize = 4;

/// A running reader thread, counted until it ends, however it ends.
struct Running(Arc<AtomicUsize>);

impl Running {
    fn enter(count: &Arc<AtomicUsize>) -> Option<Self> {
        let previous = count.fetch_add(1, Ordering::SeqCst);
        let running = Self(Arc::clone(count));
        (previous < MAX_THREADS).then_some(running)
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// The reader: a platform, and the count of its threads.
pub struct Protection<P: Platform> {
    platform: Arc<P>,
    fve_threads: Arc<AtomicUsize>,
    shell_threads: Arc<AtomicUsize>,
}

/// A reading under way: its mode, then its full reading.
pub struct Pending {
    waiter: Waiter<Channel<FveMsg>, Channel<ShellMsg>>,
}

impl Pending {
    /// The start's mode (§1.9): Disk only if this confirms. Waits at most `Limits::fve`, then
    /// `shell_after_fve`.
    pub fn mode(&mut self) -> Reading {
        self.waiter.mode()
    }

    /// The full reading: the shell's answer within its limit completes it.
    pub fn complete(mut self) -> Reading {
        self.waiter.complete()
    }
}

impl<P: Platform> Protection<P> {
    pub fn new(platform: P) -> Self {
        Self {
            platform: Arc::new(platform),
            fve_threads: Arc::new(AtomicUsize::new(0)),
            shell_threads: Arc::new(AtomicUsize::new(0)),
        }
    }

    /// Starts a reading with `limits`. Never panics, and nothing it starts blocks the caller past
    /// the limits: each reader runs on a thread of its own, abandoned if it hangs.
    pub fn begin(&self, request: Request, limits: Limits) -> Pending {
        let start = Instant::now();
        let (fve_sender, fve_receiver) = mpsc::channel();
        let (shell_sender, shell_receiver) = mpsc::channel();
        let mut waiter = Waiter::new(
            limits,
            Channel {
                receiver: fve_receiver,
                start,
            },
            Channel {
                receiver: shell_receiver,
                start,
            },
        );
        match Running::enter(&self.fve_threads) {
            Some(running) => {
                let platform = Arc::clone(&self.platform);
                let shell_threads = Arc::clone(&self.shell_threads);
                let spawned = std::thread::Builder::new()
                    .name("protection-fve".into())
                    .spawn(move || {
                        fve_thread(
                            running,
                            platform,
                            shell_threads,
                            request,
                            fve_sender,
                            shell_sender,
                        )
                    });
                waiter.no_fve_thread = spawned.is_err();
            }
            None => waiter.no_fve_thread = true,
        }
        Pending { waiter }
    }

    /// The start's reading: `Limits::START`.
    pub fn start(&self, request: Request) -> Pending {
        self.begin(request, Limits::START)
    }

    /// A later reading, waited on in full: `Limits::LATER`, 5 s for each reader.
    pub fn read(&self, request: Request) -> Reading {
        self.begin(request, Limits::LATER).complete()
    }
}

/// The reading's fveapi thread: loads fveapi (before the shell's thread starts, §1.5), starts the
/// shell's thread, resolves the volumes, hands the letters to the shell, and reads each volume.
fn fve_thread<P: Platform>(
    running: Running,
    platform: Arc<P>,
    shell_threads: Arc<AtomicUsize>,
    request: Request,
    fve_sender: Sender<FveMsg>,
    shell_sender: Sender<ShellMsg>,
) {
    let _running = running;
    let on_panic = fve_sender.clone();
    let read = catch_unwind(AssertUnwindSafe(move || {
        let loaded = platform.load();
        let (letters_sender, letters_receiver) = mpsc::channel::<Vec<(Option<char>, VolumeName)>>();
        if loaded.is_ok() {
            if let Some(running) = Running::enter(&shell_threads) {
                let shell_platform = Arc::clone(&platform);
                // A thread the system refuses leaves the shell's channel closed: no opinion.
                let _ = std::thread::Builder::new()
                    .name("protection-shell".into())
                    .spawn(move || {
                        shell_thread(running, shell_platform, letters_receiver, shell_sender)
                    });
            }
        }
        let resolution = resolve(&*platform, &request);
        let letters = resolution
            .letters
            .iter()
            .copied()
            .zip(resolution.volumes.names().iter().cloned())
            .collect();
        let _ = letters_sender.send(letters);
        // The volumes first, so that a call that hangs still leaves each volume in the reading.
        let _ = fve_sender.send(FveMsg::Resolved(resolution.clone()));
        let outcomes = resolution
            .volumes
            .names()
            .iter()
            .zip(&resolution.letters)
            .map(|(volume, letter)| match loaded {
                Ok(()) => read_fve(&*platform, volume, *letter, platform.guid_form()),
                Err(reason) => FveOutcome::unread(reason),
            })
            .collect();
        let _ = fve_sender.send(FveMsg::Done(Some(outcomes), loaded.is_ok()));
    }));
    if read.is_err() {
        let _ = on_panic.send(FveMsg::Done(None, false));
    }
}

/// The reading's shell thread: one single-threaded apartment, a new item for each volume's
/// reading, letters only, each checked before and after as fveapi's is (§1.8).
fn shell_thread<P: Platform>(
    running: Running,
    platform: Arc<P>,
    letters: Receiver<Vec<(Option<char>, VolumeName)>>,
    sender: Sender<ShellMsg>,
) {
    let _running = running;
    let on_panic = sender.clone();
    let read = catch_unwind(AssertUnwindSafe(move || {
        let mut reader = platform.shell();
        // The fveapi thread ended without its volumes: nothing to read.
        let Ok(volumes) = letters.recv() else {
            return;
        };
        let shells = volumes
            .iter()
            .map(|(letter, volume)| match letter {
                None => Shell::NoLetter,
                Some(letter) => {
                    if platform.mount_volume(*letter).as_ref() != Some(volume) {
                        return Shell::Letter;
                    }
                    let shell = reader.read(*letter);
                    if platform.mount_volume(*letter).as_ref() != Some(volume) {
                        return Shell::Letter;
                    }
                    shell
                }
            })
            .collect();
        let _ = sender.send(ShellMsg::Done(Some(shells)));
    }));
    if read.is_err() {
        let _ = on_panic.send(ShellMsg::Done(None));
    }
}

// --- Logs (§1.10) -----------------------------------------------------------------------------

fn fve_text(outcome: &FveOutcome) -> String {
    match outcome.fve {
        Fve::Read { flags, .. } => format!("0x{flags:08X}"),
        Fve::Unread(NoReading::Hresult(hr)) => format!("hresult 0x{hr:08X}"),
        Fve::Unread(reason) => match outcome.raw {
            Some(raw) => format!("{} (flags 0x{:08X})", reason.name(), raw.flags),
            None => reason.name().to_owned(),
        },
    }
}

fn shell_text(shell: &Shell) -> String {
    match *shell {
        Shell::Value {
            hr,
            vt,
            value: Some(value),
        } => format!("vt {vt} value {value} hr 0x{hr:08X}"),
        Shell::Value {
            hr,
            vt,
            value: None,
        } => format!("vt {vt} hr 0x{hr:08X}"),
        Shell::Failed { hr } => format!("failed 0x{hr:08X}"),
        other => other.name().to_owned(),
    }
}

fn drive_text(letter: Option<char>) -> String {
    letter.map_or_else(|| "none".to_owned(), |letter| format!("{letter}:"))
}

/// The reading's log line (§1.10): the decision and its reason, the counts, and for each volume its
/// letter or "none", its class, fveapi's flags in hex and the shell's VARTYPE and value; the
/// readers' milliseconds; whether the module's path was checked. No path beyond a drive letter, and
/// no volume GUID.
pub fn describe(reading: &Reading) -> String {
    let decision = &reading.decision;
    let mut line = format!(
        "protection: {} reading, {}{}; {} of {} volumes confirmed; module checked {}; fveapi {}, shell {}",
        if reading.full { "full" } else { "partial" },
        if decision.confirmed { "confirmed" } else { "not confirmed" },
        match decision.reason {
            Some(reason) => format!(" ({}, drive {})", reason.name(), drive_text(decision.drive)),
            None => String::new(),
        },
        decision.confirmed_volumes,
        decision.volumes,
        reading.module_checked,
        reading.fve_ms.map_or_else(|| "no answer".to_owned(), |ms| format!("{ms} ms")),
        reading.shell_ms.map_or_else(|| "no answer".to_owned(), |ms| format!("{ms} ms")),
    );
    for volume in &reading.volumes {
        let role = match (volume.gate, volume.system) {
            (true, true) => "gate, system",
            (true, false) => "gate",
            (false, true) => "system",
            (false, false) => "other",
        };
        let note = match volume.judgement {
            Judgement::Refused {
                note: Some(note), ..
            } => format!(" {}", note.name()),
            _ => String::new(),
        };
        line.push_str(&format!(
            "; {} ({role}) {}{note}: fveapi {}, shell {}",
            drive_text(volume.letter),
            volume.judgement.class_name(),
            fve_text(&volume.fve),
            shell_text(&volume.shell),
        ));
    }
    for residual in &reading.residual {
        line.push_str(&format!(
            "; residual {} on {}",
            residual.kind.name(),
            drive_text(residual.drive)
        ));
    }
    line
}

/// Writes the reading's line to the development console: debug builds only, fixed text, letters,
/// flags and counts.
pub fn note(reading: &Reading) {
    if cfg!(debug_assertions) {
        eprintln!("{}", describe(reading));
    }
}

// --- The process's DLL search (§1.5) --------------------------------------------------------------

static DLL_SEARCH_HARDENED: AtomicBool = AtomicBool::new(false);

/// First thing in `main`, before any thread starts: DLLs are then looked for in System32 and the
/// app's own folder only, never in the working folder or on `PATH`
/// (`SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR)`).
/// Whether it took effect is kept for the log. Elsewhere it does nothing.
pub fn harden_dll_search() -> bool {
    #[cfg(windows)]
    let hardened = system::harden_dll_search();
    #[cfg(not(windows))]
    let hardened = false;
    DLL_SEARCH_HARDENED.store(hardened, Ordering::SeqCst);
    hardened
}

/// Whether `harden_dll_search` took effect in this process.
pub fn dll_search_hardened() -> bool {
    DLL_SEARCH_HARDENED.load(Ordering::SeqCst)
}

#[cfg(test)]
mod tests;
