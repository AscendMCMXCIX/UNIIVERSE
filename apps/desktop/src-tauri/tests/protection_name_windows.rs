//! The GUID name fveapi is given, defined by this logon session as another volume's device
//! (RV-G2-A1; encryption-gate.md §1.5). Windows only, on a Windows machine or the Desktop workflow's
//! runner.
//!
//! `DefineDosDeviceW` defines `Volume{…}`, C:'s GUID name, in this logon session's own DOS devices
//! as another fixed drive's device (`QueryDosDeviceW`), as any process running as the member could,
//! unelevated; it is removed again, by exact match, however the test ends. Names given to fveapi
//! reach the session's own devices before the global ones, so fveapi, given C:'s own GUID name,
//! reads the other drive, while the gate's volumes are the mount manager's. The reader binds the
//! name to its volume just before and just after the call (`FveCall::volume_named`): its reading of
//! C: must then be no reading, never the other drive's flags as C:'s.
//!
//! In a test binary of its own: the definition holds for the whole logon session while it lasts,
//! and cargo runs one test binary at a time, so no other reading (tests/protection_windows.rs reads
//! C: by its GUID) can meet it. It is not made by LocalSystem, whose DOS devices are the global
//! ones. What the test records (drive letters, flags in hex, booleans) goes to the log and to the
//! job's summary; never a path beyond a drive letter, a device's name or a volume GUID.

#![cfg(windows)]

use std::io::Write;

use windows::core::PCWSTR;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Storage::FileSystem::{
    CreateFileW, DefineDosDeviceW, GetDriveTypeW, GetFinalPathNameByHandleW, QueryDosDeviceW,
    DDD_EXACT_MATCH_ON_REMOVE, DDD_NO_BROADCAST_SYSTEM, DDD_RAW_TARGET_PATH, DDD_REMOVE_DEFINITION,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING, VOLUME_NAME_GUID,
};

use uniiverse_desktop::protection::{
    read_fve, Fve, FveCall, FveOutcome, NoReading, Platform, VolumeName, Windows,
};

/// On the Desktop workflow's runner.
fn on_runner() -> bool {
    std::env::var_os("CI").is_some()
}

/// Shows a finding past the test harness's capture, and adds it to the job's summary: letters, hex
/// and booleans only.
fn show(line: &str) {
    let _ = writeln!(std::io::stdout(), "{line}");
    if let Some(summary) = std::env::var_os("GITHUB_STEP_SUMMARY") {
        if let Ok(mut file) = std::fs::OpenOptions::new().append(true).open(summary) {
            let _ = writeln!(file, "- {line}");
        }
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

/// Whether this process runs as LocalSystem, whose DOS devices are the global ones: a definition
/// there would hold for every process of the PC, not this logon session's alone.
fn system_account() -> bool {
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenStatistics, TOKEN_QUERY, TOKEN_STATISTICS,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    /// LocalSystem's logon session (SYSTEM_LUID).
    const SYSTEM_LUID: u32 = 0x3E7;
    let mut token: HANDLE = std::ptr::null_mut();
    // SAFETY: this process's own pseudo-handle, and a writable handle.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        // Unknown: taken as LocalSystem, so that nothing is defined.
        return true;
    }
    // SAFETY: a zeroed plain-data structure.
    let mut statistics: TOKEN_STATISTICS = unsafe { std::mem::zeroed() };
    let mut length = 0u32;
    // SAFETY: an open token, a buffer of the structure's size, and a writable length.
    let read = unsafe {
        GetTokenInformation(
            token,
            TokenStatistics,
            std::ptr::from_mut(&mut statistics).cast(),
            u32::try_from(std::mem::size_of::<TOKEN_STATISTICS>()).unwrap(),
            &mut length,
        )
    } != 0;
    // SAFETY: the token OpenProcessToken opened.
    let _ = unsafe { windows_sys::Win32::Foundation::CloseHandle(token) };
    !read
        || (statistics.AuthenticationId.LowPart == SYSTEM_LUID
            && statistics.AuthenticationId.HighPart == 0)
}

/// A fixed drive other than C:, whose volume is another than C:'s.
fn other_fixed_drive(platform: &Windows, c: &VolumeName) -> Option<char> {
    const DRIVE_FIXED: u32 = 3;
    ('D'..='Z').find(|&letter| {
        let root = wide(&format!("{letter}:\\"));
        // SAFETY: a NUL-terminated root.
        let fixed = unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) } == DRIVE_FIXED;
        fixed
            && platform
                .mount_volume(letter)
                .is_some_and(|volume| volume != *c)
    })
}

/// The first device a DOS name leads to in this session (`QueryDosDeviceW`), such as `D:`'s.
fn device_of(name: &str) -> Option<String> {
    let name = wide(name);
    let mut buffer = vec![0u16; 4096];
    // SAFETY: a NUL-terminated name and a writable buffer.
    let length = unsafe { QueryDosDeviceW(PCWSTR(name.as_ptr()), Some(&mut buffer)) } as usize;
    if length == 0 {
        return None;
    }
    let end = buffer.iter().position(|&unit| unit == 0)?;
    String::from_utf16(&buffer[..end])
        .ok()
        .filter(|device| !device.is_empty())
}

/// The mount manager's volume of what a name's root opens now, as this process resolves the name:
/// what the definition reaches, seen without the reader's own binding.
fn root_opens(volume: &VolumeName) -> Option<VolumeName> {
    let name = wide(volume.as_str());
    // SAFETY: a NUL-terminated name; the handle is closed below.
    let handle = unsafe {
        CreateFileW(
            PCWSTR(name.as_ptr()),
            FILE_READ_ATTRIBUTES.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
    }
    .ok()?;
    let mut buffer = vec![0u16; 32_768];
    // SAFETY: an open handle and a writable buffer.
    let length =
        unsafe { GetFinalPathNameByHandleW(handle, &mut buffer, VOLUME_NAME_GUID) } as usize;
    // SAFETY: the handle CreateFileW opened.
    let _ = unsafe { CloseHandle(handle) };
    if length == 0 || length >= buffer.len() {
        return None;
    }
    let path = String::from_utf16(&buffer[..length]).ok()?;
    let end = path.find("}\\")?;
    VolumeName::new(&path[..end + 2])
}

/// A DOS device this logon session defines, removed again, by exact match, when dropped.
struct Definition {
    name: Vec<u16>,
    target: Vec<u16>,
}

impl Definition {
    fn new(name: &str, target: &str) -> windows::core::Result<Self> {
        let (name, target) = (wide(name), wide(target));
        // SAFETY: NUL-terminated names that outlive the call.
        unsafe {
            DefineDosDeviceW(
                DDD_RAW_TARGET_PATH | DDD_NO_BROADCAST_SYSTEM,
                PCWSTR(name.as_ptr()),
                PCWSTR(target.as_ptr()),
            )
        }?;
        Ok(Self { name, target })
    }
}

impl Drop for Definition {
    fn drop(&mut self) {
        // SAFETY: the names the definition was made with.
        let removed = unsafe {
            DefineDosDeviceW(
                DDD_REMOVE_DEFINITION
                    | DDD_EXACT_MATCH_ON_REMOVE
                    | DDD_RAW_TARGET_PATH
                    | DDD_NO_BROADCAST_SYSTEM,
                PCWSTR(self.name.as_ptr()),
                PCWSTR(self.target.as_ptr()),
            )
        };
        if removed.is_err() {
            show("fve_guid_name_defined_in_session: the definition could not be removed");
        }
    }
}

fn flags(outcome: &FveOutcome) -> Option<u32> {
    match outcome.fve {
        Fve::Read { flags, .. } => Some(flags),
        Fve::Unread(_) => None,
    }
}

fn outcome_text(outcome: &FveOutcome) -> String {
    match outcome.fve {
        Fve::Read { flags, .. } => format!("0x{flags:08X}"),
        Fve::Unread(reason) => reason.name().to_owned(),
    }
}

#[test]
fn fve_guid_name_defined_in_session() {
    if system_account() {
        assert!(!on_runner(), "the Windows job does not run as LocalSystem");
        show("fve_guid_name_defined_in_session: not run as LocalSystem, whose DOS devices are the global ones");
        return;
    }
    let platform = Windows::new();
    platform.load().expect("fveapi loads from System32");
    let c = platform.mount_volume('C').expect("C:\\ names a volume");
    let Some(other) = other_fixed_drive(&platform, &c) else {
        assert!(!on_runner(), "the runner has a second fixed drive");
        eprintln!("skipped: no second fixed drive here");
        return;
    };
    let d = platform
        .mount_volume(other)
        .expect("the second fixed drive names a volume");
    // Nothing defined: each GUID name opens its own volume, and each reads by it.
    assert_eq!(platform.volume_named(&c), Some(c.clone()));
    assert_eq!(platform.volume_named(&d), Some(d.clone()));
    let c_flags =
        flags(&read_fve(&platform, &c, Some('C'), true)).expect("C: reads by its GUID name");
    let d_flags = flags(&read_fve(&platform, &d, Some(other), true))
        .expect("the second fixed drive reads by its GUID name");
    let target = device_of(&format!("{other}:")).expect("the second fixed drive's device");
    let name = c
        .device()
        .strip_prefix(r"\\?\")
        .expect("a GUID name")
        .to_owned();

    // C:'s GUID name defined in this session as the other drive's device.
    let (reached, raw, outcome) = {
        let _definition =
            Definition::new(&name, &target).expect("this session may define its own DOS device");
        let reached = root_opens(&c);
        // fveapi itself, given C:'s own GUID name: what it reads now.
        let raw = platform.call(c.device()).expect("fveapi is loaded");
        let outcome = read_fve(&platform, &c, Some('C'), true);
        (reached, raw, outcome)
    };
    let shadowed = reached.as_ref() == Some(&d);
    let followed = raw.hr == 0 && raw.flags == d_flags && d_flags != c_flags;
    show(&format!(
        "fve_guid_name_defined_in_session: C: 0x{c_flags:08X}, {other}: 0x{d_flags:08X}; \
         with C:'s GUID name defined as {other}:'s device, its root opens {other}: {shadowed}, \
         fveapi given it reads {other}:'s flags: {followed}; the reading of C: by its GUID: {}",
        outcome_text(&outcome)
    ));
    // Never another volume's flags as C:'s: no reading wherever the name reaches another volume.
    if shadowed || followed {
        assert_eq!(
            outcome.fve,
            Fve::Unread(NoReading::Name),
            "C: read by a GUID name this session defined as {other}:'s device"
        );
        assert!(outcome.raw.is_none(), "refused before the call");
    } else {
        assert_eq!(flags(&outcome), Some(c_flags));
    }
    if d_flags != c_flags {
        assert_ne!(
            flags(&outcome),
            Some(d_flags),
            "{other}:'s flags were read as C:'s"
        );
    }

    // Removed: C:'s GUID name opens C: again, and reads C:.
    assert_eq!(platform.volume_named(&c), Some(c.clone()));
    assert_eq!(
        flags(&read_fve(&platform, &c, Some('C'), true)),
        Some(c_flags)
    );
}
