//! The protection reader on Windows, for real (encryption-gate.md §7.3; Windows only, on a Windows
//! machine or the Desktop workflow's runner): fveapi loaded from System32 with its module's path
//! checked, the volumes as written and as resolved (through a junction, and on a mounted folder),
//! the letter check, the shell property, the time limits, and the gate list and residual places of
//! this PC. On the unencrypted runner these can fail only on the safe side: the rules only a
//! protected volume can test are tested with injected readers (src/protection/tests.rs) and through
//! gate_probe in the by-hand probe (§7.5).
//!
//! On the runner (GitHub sets `CI`) the runner's facts are required, not skipped. What a test
//! records (drive letters, flags in hex, booleans) goes to the log and to the job's summary; never a
//! path beyond a drive letter, or a volume GUID (`VolumeName`'s `Debug` hides it).

#![cfg(windows)]

use std::ffi::OsString;
use std::io::Write;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use windows::core::PCWSTR;
use windows::Win32::Storage::FileSystem::{
    DeleteVolumeMountPointW, GetShortPathNameW, GetVolumeNameForVolumeMountPointW,
    GetVolumePathNameW, SetVolumeMountPointW,
};

use uniiverse_desktop::protection::{
    self, compare_forms, read_fve, Fve, FveCall, FveOutcome, Judgement, Limits, Located, NoReading,
    Platform, Protection, Raw, Reason, Request, ResidualKind, Shell, ShellRead, ShellReader,
    VolumeName, Windows, VT_I4,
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

fn root(letter: char) -> PathBuf {
    PathBuf::from(format!("{letter}:\\"))
}

fn wide(text: &std::ffi::OsStr) -> Vec<u16> {
    text.encode_wide().chain(Some(0)).collect()
}

/// The text of a wide buffer up to its first NUL, as a path.
fn path_of(buffer: &[u16]) -> Option<PathBuf> {
    let end = buffer.iter().position(|&unit| unit == 0)?;
    Some(PathBuf::from(OsString::from_wide(&buffer[..end])))
}

/// What Windows' own `GetVolumePathNameW` gives for a path: the mount point it stops at. The reader
/// no longer takes the path's volume as written from it (`written_volume`).
fn volume_path_name(path: &Path) -> Option<PathBuf> {
    let name = wide(path.as_os_str());
    let mut buffer = vec![0u16; 32_768];
    // SAFETY: a NUL-terminated path and a writable buffer.
    unsafe { GetVolumePathNameW(PCWSTR(name.as_ptr()), &mut buffer) }.ok()?;
    path_of(&buffer)
}

/// The volume `GetVolumeNameForVolumeMountPointW` gives for a mount point (with its backslash).
fn volume_at(mount_point: &Path) -> Option<VolumeName> {
    let mut name = mount_point.as_os_str().to_owned();
    if !mount_point.to_string_lossy().ends_with('\\') {
        name.push("\\");
    }
    let name = wide(&name);
    let mut buffer = [0u16; 64];
    // SAFETY: a NUL-terminated name and a writable buffer.
    unsafe { GetVolumeNameForVolumeMountPointW(PCWSTR(name.as_ptr()), &mut buffer) }.ok()?;
    VolumeName::new(&path_of(&buffer)?.to_string_lossy())
}

/// The path with its short (8.3) names, where the volumes have them (`GetShortPathNameW`).
fn short_path(path: &Path) -> Option<PathBuf> {
    let name = wide(path.as_os_str());
    let mut buffer = vec![0u16; 32_768];
    // SAFETY: a NUL-terminated path and a writable buffer.
    let length = unsafe { GetShortPathNameW(PCWSTR(name.as_ptr()), Some(&mut buffer)) } as usize;
    (length > 0 && length < buffer.len())
        .then(|| path_of(&buffer))
        .flatten()
}

/// Two names for the same place: ASCII case and trailing backslashes ignored.
fn same_place(a: &Path, b: &Path) -> bool {
    let a = a.to_string_lossy();
    let b = b.to_string_lossy();
    a.trim_end_matches('\\')
        .eq_ignore_ascii_case(b.trim_end_matches('\\'))
}

/// A place's drive letter, for the log: the letter of its volume, or "none".
fn letter_text(platform: &Windows, located: &Located) -> String {
    match located {
        Located::Volume(volume) => platform.letter(volume).map_or_else(
            || "a volume with no letter".to_owned(),
            |letter| format!("{letter}:"),
        ),
        Located::Remote => "remote".to_owned(),
        Located::Unresolved => "unresolved".to_owned(),
    }
}

fn request(paths: Vec<PathBuf>) -> Request {
    Request {
        gate: paths,
        ..Request::default()
    }
}

fn outcome_text(outcome: &FveOutcome) -> String {
    match outcome.fve {
        Fve::Read { flags, .. } => format!("0x{flags:08X}"),
        Fve::Unread(NoReading::Hresult(hr)) => format!("hresult 0x{:08X}", hr.cast_unsigned()),
        Fve::Unread(reason) => reason.name().to_owned(),
    }
}

/// The fixed drives other than the one `except` names, by letter.
fn other_fixed_drive(platform: &Windows, except: &VolumeName) -> Option<char> {
    const DRIVE_FIXED: u32 = 3;
    ('C'..='Z').find(|&letter| {
        let name: Vec<u16> = format!("{letter}:\\")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        // SAFETY: a NUL-terminated root.
        let fixed = unsafe {
            windows::Win32::Storage::FileSystem::GetDriveTypeW(windows::core::PCWSTR(name.as_ptr()))
        } == DRIVE_FIXED;
        fixed
            && platform
                .mount_volume(letter)
                .is_some_and(|volume| volume != *except)
    })
}

#[test]
fn fve_reads_runner_volumes() {
    let platform = Windows::new();
    let c = platform.mount_volume('C').expect("C:\\ names a volume");
    let mut drives = vec!['C'];
    let second = other_fixed_drive(&platform, &c);
    if on_runner() {
        assert_eq!(second, Some('D'), "the runner's second fixed drive is D:");
    }
    drives.extend(second);
    let reading = Protection::new(platform)
        .read(request(drives.iter().map(|&letter| root(letter)).collect()));
    assert!(reading.full);
    assert!(
        reading.module_checked,
        "fveapi loaded from System32, its module's path checked"
    );
    for &letter in &drives {
        let volume = reading
            .volumes
            .iter()
            .find(|volume| volume.gate && volume.letter == Some(letter))
            .expect("each drive's volume is in the reading");
        assert!(
            matches!(volume.fve.fve, Fve::Read { .. }),
            "{letter}: fveapi read the volume ({})",
            outcome_text(&volume.fve)
        );
        // The shipping reader names a volume with a letter as GUID_FORM says (by GUID since
        // run 48912658378's probe).
        assert_eq!(
            volume.fve.guid_form,
            protection::GUID_FORM,
            "{letter}: named by GUID as GUID_FORM says"
        );
        let raw = volume.fve.raw.expect("the call was made");
        show(&format!(
            "fve_reads_runner_volumes: {letter}: {} {}, header after the call {} version {}, tail kept {}",
            volume.judgement.class_name(),
            outcome_text(&volume.fve),
            raw.size,
            raw.version,
            raw.tail_intact,
        ));
        if on_runner() {
            // Not encrypted: C: 0x00004004 and D: 0x00000004 in probe run 2; D: 0x00400004 on
            // image 20261207.335.1 (runs 48903867832 and 48912658378), a bit the predicate does
            // not read.
            assert_eq!(
                volume.judgement,
                Judgement::Refused {
                    reason: Reason::Off,
                    note: None
                },
                "{letter}: {}",
                outcome_text(&volume.fve)
            );
        }
    }
    if on_runner() {
        assert!(!reading.decision.confirmed);
        assert_eq!(
            (reading.decision.reason, reading.decision.drive),
            (Some(Reason::Off), Some('C'))
        );
    }
    show(&format!(
        "fve_reads_runner_volumes: {}",
        protection::describe(&reading)
    ));
}

/// Set in the copy of this test binary that `fve_dll_from_system32_only` runs.
const PLANTED: &str = "UNIIVERSE_PROTECTION_PLANTED_DLL";

#[test]
fn fve_dll_from_system32_only() {
    if std::env::var_os(PLANTED).is_some() {
        return reads_past_the_planted_dll();
    }
    // A copy of this test binary in a folder of its own, an invalid fveapi.dll beside it, run from
    // a working folder that holds another: the two places a plain load looks before System32 and
    // after it.
    let base = std::env::temp_dir().join(format!("uniiverse-fveapi-{}", std::process::id()));
    let app = base.join("app");
    let work = base.join("work");
    std::fs::create_dir_all(&app).unwrap();
    std::fs::create_dir_all(&work).unwrap();
    let copy = app.join("protection_windows.exe");
    std::fs::copy(std::env::current_exe().unwrap(), &copy).unwrap();
    let invalid = b"MZ: not a DLL";
    std::fs::write(app.join("fveapi.dll"), invalid).unwrap();
    std::fs::write(work.join("fveapi.dll"), invalid).unwrap();
    let output = Command::new(&copy)
        .args([
            "fve_dll_from_system32_only",
            "--exact",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(PLANTED, "1")
        .current_dir(&work)
        .output()
        .unwrap();
    let _ = std::fs::remove_dir_all(&base);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        output.status.success(),
        "the copy's check failed:\n{stdout}\n{stderr}"
    );
    assert!(
        stdout.contains("1 passed"),
        "the copy ran the check:\n{stdout}"
    );
}

/// In the copy: a plain load would have taken the planted file, and the reader still reads, from
/// System32, its module's path checked.
fn reads_past_the_planted_dll() {
    // SAFETY: a constant name; a module it loads is never used.
    let plain = unsafe {
        windows::Win32::System::LibraryLoader::LoadLibraryW(windows::core::w!("fveapi.dll"))
    };
    let code = plain
        .as_ref()
        .err()
        .map(|error| error.code().0.cast_unsigned());
    show(&format!(
        "fve_dll_from_system32_only: a plain load of fveapi.dll took the planted copy: {} (0x{:08X})",
        plain.is_err(),
        code.unwrap_or(0)
    ));
    assert!(
        plain.is_err(),
        "a plain load finds the planted, invalid fveapi.dll first"
    );
    let reading = Protection::new(Windows::new()).read(request(vec![root('C')]));
    assert!(reading.module_checked, "the module's path is System32's");
    let c = reading
        .volumes
        .iter()
        .find(|volume| volume.letter == Some('C'))
        .expect("C: is in the reading");
    assert!(
        matches!(c.fve.fve, Fve::Read { .. }),
        "C: read: {}",
        outcome_text(&c.fve)
    );
}

/// Set, to the folder that holds a copy of System32's fveapi.dll, in the process that
/// `fve_dll_loaded_elsewhere_refused` starts.
const ELSEWHERE: &str = "UNIIVERSE_PROTECTION_FVEAPI_ELSEWHERE";

/// RV-G1-3: an fveapi.dll already loaded from another folder, which Windows hands to the reader's
/// load by name, gives no reading: the module's path check in `system::load` is what stops it. In
/// a process of its own, since fveapi is loaded once per process and the copy must not reach the
/// other tests' readings.
#[test]
fn fve_dll_loaded_elsewhere_refused() {
    if let Some(folder) = std::env::var_os(ELSEWHERE) {
        return refuses_the_copy_loaded_elsewhere(Path::new(&folder));
    }
    let system = Windows::new().system_dir().expect("the system folder");
    let folder =
        std::env::temp_dir().join(format!("uniiverse-fveapi-elsewhere-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::copy(system.join("fveapi.dll"), folder.join("fveapi.dll")).unwrap();
    let output = Command::new(std::env::current_exe().unwrap())
        .args([
            "fve_dll_loaded_elsewhere_refused",
            "--exact",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(ELSEWHERE, &folder)
        .output()
        .unwrap();
    let _ = std::fs::remove_dir_all(&folder);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    // The process's findings, for the log too (its `show` put them in the summary), each from its
    // prefix on: with --nocapture, libtest's "test ... " line runs into the first of them.
    for line in stdout.lines().filter_map(|line| {
        line.find("fve_dll_loaded_elsewhere_refused:")
            .map(|at| &line[at..])
    }) {
        let _ = writeln!(std::io::stdout(), "{line}");
    }
    assert!(
        output.status.success(),
        "the process's check failed:\n{stdout}\n{stderr}"
    );
    assert!(
        stdout.contains("1 passed"),
        "the process ran the check:\n{stdout}"
    );
}

/// In that process: the copy, loaded by its path, is what the reader's own load by name from
/// System32 gets, and it exports `FveGetStatusW`, so without the module's check the reader would
/// call it. The reader refuses it: no volume read, the module not checked, nothing confirmed.
fn refuses_the_copy_loaded_elsewhere(folder: &Path) {
    use windows::core::{s, w};
    use windows::Win32::System::LibraryLoader::{
        GetModuleHandleW, GetProcAddress, LoadLibraryExW, LoadLibraryW,
        LOAD_LIBRARY_SEARCH_SYSTEM32,
    };

    // SAFETY: a constant name.
    let before = unsafe { GetModuleHandleW(w!("fveapi.dll")) };
    assert!(
        before.is_err(),
        "nothing in this process loaded fveapi.dll before the copy"
    );
    let copy = wide(folder.join("fveapi.dll").as_os_str());
    // SAFETY: a NUL-terminated path; the module stays loaded for the life of the process.
    let elsewhere =
        unsafe { LoadLibraryW(PCWSTR(copy.as_ptr())) }.expect("the copy loads by its path");
    // SAFETY: a constant name: the reader's own call (`system::load`).
    let by_name = unsafe { LoadLibraryExW(w!("fveapi.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32) };
    let handed_back = by_name.as_ref().is_ok_and(|&module| module == elsewhere);
    // SAFETY: a constant, NUL-terminated name.
    let exported = unsafe { GetProcAddress(elsewhere, s!("FveGetStatusW")) }.is_some();
    show(&format!(
        "fve_dll_loaded_elsewhere_refused: the load by name from System32 handed back the copy \
         loaded from another folder: {handed_back}; the copy exports FveGetStatusW: {exported}"
    ));
    assert!(
        handed_back,
        "Windows hands the reader's load by name the fveapi.dll already loaded elsewhere"
    );
    assert!(exported, "the copy's FveGetStatusW is there to be called");

    let reading = Protection::new(Windows::new()).read(request(vec![root('C')]));
    show(&format!(
        "fve_dll_loaded_elsewhere_refused: {}",
        protection::describe(&reading)
    ));
    assert!(!reading.module_checked, "the copy's path is not System32's");
    assert!(!reading.decision.confirmed);
    assert_eq!(
        (reading.decision.reason, reading.decision.drive),
        (Some(Reason::Unknown), Some('C'))
    );
    assert!(reading
        .volumes
        .iter()
        .any(|volume| volume.letter == Some('C')));
    for volume in &reading.volumes {
        assert_eq!(
            volume.fve.fve,
            Fve::Unread(NoReading::ModulePath),
            "{:?}: {}",
            volume.letter,
            outcome_text(&volume.fve)
        );
        // No shell thread without fveapi: nothing to veto, nothing read through the copy.
        assert_eq!(volume.shell, Shell::NotAsked);
    }
}

#[test]
fn resolved_volume_follows_junction() {
    let platform = Windows::new();
    let temp = std::env::temp_dir();
    let Located::Volume(temp_volume) = platform.written(&temp) else {
        panic!("the temporary folder lies on a local volume");
    };
    let Some(other) = other_fixed_drive(&platform, &temp_volume) else {
        assert!(!on_runner(), "the runner has a second fixed drive");
        eprintln!("skipped: no second fixed drive here");
        return;
    };
    let id = std::process::id();
    let base = temp.join(format!("uniiverse-junction-{id}"));
    let link = base.join("link");
    let target = root(other).join(format!("uniiverse-junction-{id}"));
    std::fs::create_dir_all(&base).unwrap();
    std::fs::create_dir_all(&target).unwrap();
    let made = Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&link)
        .arg(&target)
        .output()
        .unwrap();
    let written = platform.written(&link);
    let resolved = platform.resolved(&link, false);
    let inside_written = platform.written(&link.join("inside"));
    // What the design's call gives (encryption-gate.md section 2.1 named GetVolumePathNameW): in
    // runs 48903867832 and 48912658378 its volume through the junction was the target's, not the
    // folder's (in the second, what it gave was not the junction's own name).
    let stops_at = volume_path_name(&link);
    let stops_at_junction = stops_at.as_deref().is_some_and(|at| same_place(at, &link));
    let stops_at_volume = stops_at
        .as_deref()
        .and_then(volume_at)
        .map_or(Located::Unresolved, Located::Volume);
    let reading = Protection::new(platform).read(request(vec![link.clone()]));
    // The junction goes first: removing it leaves its target alone.
    let _ = std::fs::remove_dir(&link);
    let _ = std::fs::remove_dir_all(&base);
    let _ = std::fs::remove_dir_all(&target);
    show(&format!(
        "resolved_volume_follows_junction: GetVolumePathNameW stops at the junction {stops_at_junction}, its volume {}; the reader's volume as written {}, as resolved {}",
        letter_text(&platform, &stops_at_volume),
        letter_text(&platform, &written),
        letter_text(&platform, &resolved),
    ));
    assert!(made.status.success(), "mklink /J made the junction");
    assert_eq!(
        written,
        Located::Volume(temp_volume.clone()),
        "as written: the temporary folder's volume, not the target's ({} for {})",
        letter_text(&platform, &written),
        letter_text(&platform, &Located::Volume(temp_volume.clone())),
    );
    assert_eq!(
        inside_written, written,
        "as written, a path through the junction lies where the junction does"
    );
    assert_eq!(
        resolved,
        Located::Volume(platform.mount_volume(other).unwrap()),
        "as resolved: the target's volume ({})",
        letter_text(&platform, &resolved),
    );
    assert_ne!(written, resolved);
    let mut letters: Vec<char> = reading
        .volumes
        .iter()
        .filter(|volume| volume.gate)
        .filter_map(|volume| volume.letter)
        .collect();
    letters.sort_unstable();
    assert_eq!(reading.decision.volumes, 2, "both volumes are in the list");
    assert!(
        letters.contains(&other),
        "the target's drive is in the list"
    );
    show(&format!(
        "resolved_volume_follows_junction: as written and as resolved differ {}, gate volumes {}",
        written != resolved,
        reading.decision.volumes
    ));
}

/// A volume mounted on a folder (as the disk pass mounts its VHDX on the app's folder, section
/// 7.4): the folder, and what lies under it, are on the mounted volume both as written and as
/// resolved, by its long names or its short ones. Mounting needs an administrator, which the
/// Windows job is; the mount point is removed after.
#[test]
fn written_volume_follows_mounted_folder() {
    // SAFETY: a plain query of this process's token.
    let elevated = unsafe { windows::Win32::UI::Shell::IsUserAnAdmin() }.as_bool();
    if !elevated {
        assert!(!on_runner(), "the Windows job runs elevated");
        eprintln!("skipped: mounting a volume on a folder needs an administrator");
        return;
    }
    let platform = Windows::new();
    let local = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .expect("LOCALAPPDATA");
    let Located::Volume(local_volume) = platform.written(&local) else {
        panic!("%LOCALAPPDATA% lies on a local volume");
    };
    let Some(other) = other_fixed_drive(&platform, &local_volume) else {
        assert!(!on_runner(), "the runner has a second fixed drive");
        eprintln!("skipped: no second fixed drive here");
        return;
    };
    let volume = platform
        .mount_volume(other)
        .expect("the second drive names a volume");
    let id = std::process::id();
    let folder = local.join(format!("uniiverse-mount-{id}"));
    std::fs::create_dir_all(&folder).unwrap();
    let mut point = folder.as_os_str().to_owned();
    point.push("\\");
    let point = wide(&point);
    let volume_name = wide(std::ffi::OsStr::new(volume.as_str()));
    // SAFETY: NUL-terminated names: an empty folder and a volume's GUID name.
    let mounted =
        unsafe { SetVolumeMountPointW(PCWSTR(point.as_ptr()), PCWSTR(volume_name.as_ptr())) };
    let inner = folder.join(format!("uniiverse-mount-inner-{id}"));
    let mut seen = None;
    if mounted.is_ok() {
        let _ = std::fs::create_dir_all(&inner);
        let short = short_path(&inner);
        seen = Some((
            platform.written(&folder),
            platform.resolved(&folder, false),
            platform.written(&inner),
            platform.resolved(&inner, false),
            short.as_deref().map(|short| platform.written(short)),
            short
                .as_deref()
                .is_some_and(|short| !same_place(short, &inner)),
            Protection::new(platform).read(request(vec![inner.clone()])),
        ));
        // The folder made on the mounted volume, then the mount point.
        let _ = std::fs::remove_dir(&inner);
        // SAFETY: the mount point made above.
        let _ = unsafe { DeleteVolumeMountPointW(PCWSTR(point.as_ptr())) };
    }
    let _ = std::fs::remove_dir(&folder);
    let error = mounted
        .as_ref()
        .err()
        .map(|error| error.code().0.cast_unsigned());
    assert!(
        mounted.is_ok(),
        "SetVolumeMountPointW mounted {other}: on the folder (0x{:08X})",
        error.unwrap_or(0)
    );
    let (
        written_folder,
        resolved_folder,
        written_inner,
        resolved_inner,
        written_short,
        short_names,
        reading,
    ) = seen.expect("read while mounted");
    let on_volume = Located::Volume(volume.clone());
    show(&format!(
        "written_volume_follows_mounted_folder: {other}: mounted on a folder; the folder as written {}, as resolved {}; under it as written {}, as resolved {}; by its short names ({short_names}) as written {}; gate volumes {}",
        letter_text(&platform, &written_folder),
        letter_text(&platform, &resolved_folder),
        letter_text(&platform, &written_inner),
        letter_text(&platform, &resolved_inner),
        written_short.as_ref().map_or_else(|| "none".to_owned(), |located| letter_text(&platform, located)),
        reading.decision.volumes,
    ));
    assert_eq!(written_folder, on_volume, "the mounted folder, as written");
    assert_eq!(
        resolved_folder, on_volume,
        "the mounted folder, as resolved"
    );
    assert_eq!(
        written_inner, on_volume,
        "under the mounted folder, as written"
    );
    assert_eq!(
        resolved_inner, on_volume,
        "under the mounted folder, as resolved"
    );
    assert_eq!(
        written_short,
        Some(on_volume),
        "under the mounted folder by its short names, as written"
    );
    assert_eq!(
        reading.decision.volumes, 1,
        "one gate volume: the mounted one, as written and as resolved"
    );
}

#[test]
fn fve_guid_path() {
    let forms = compare_forms('C').expect("C:\\ names a volume, and fveapi loads");
    assert!(
        matches!(forms.letter.fve, Fve::Read { .. }),
        "C: through \\\\.\\C: reads ({})",
        outcome_text(&forms.letter)
    );
    assert!(!forms.letter.guid_form && forms.guid.guid_form);
    show(&format!(
        "fve_guid_path: C: through its GUID reads as through its letter: {} (letter {}, GUID {})",
        forms.equal,
        outcome_text(&forms.letter),
        outcome_text(&forms.guid)
    ));
    // A failure in the GUID form leaves the volume not confirmed, as unknown.
    if !matches!(forms.guid.fve, Fve::Read { .. }) {
        let judgement = protection::fuse(&forms.guid.fve, &Shell::NotAsked);
        assert_eq!(judgement, Judgement::Unread);
        assert_eq!(judgement.reason(), Some(Reason::Unknown));
    }
    // Once every reading uses the GUID form, it must read as the letter form does.
    if protection::GUID_FORM {
        assert!(
            forms.equal,
            "GUID_FORM is on: the GUID form reads as the letter form"
        );
    }
}

#[test]
fn letter_names_volume() {
    let platform = Windows::new();
    let c = platform.mount_volume('C').expect("C:\\ names a volume");
    assert_eq!(
        platform.written(Path::new("C:\\")),
        Located::Volume(c.clone())
    );
    assert_eq!(platform.letter(&c), Some('C'));
    // C: by its letter: named the same just before and just after the call, so accepted.
    let outcome = read_fve(&platform, &c, Some('C'), false);
    assert!(!outcome.guid_form);
    assert!(
        matches!(outcome.fve, Fve::Read { .. }),
        "C: read through \\\\.\\C: ({})",
        outcome_text(&outcome)
    );
    // C:'s letter for another volume: no reading, and no call.
    if let Some(other) = other_fixed_drive(&platform, &c) {
        let volume = platform.mount_volume(other).unwrap();
        let refused = read_fve(&platform, &volume, Some('C'), false);
        assert_eq!(refused.fve, Fve::Unread(NoReading::Letter));
        assert!(refused.raw.is_none());
    } else {
        assert!(!on_runner(), "the runner has a second fixed drive");
    }
    show("letter_names_volume: C:'s letter names the volume read, before and after: true");
}

#[test]
fn shell_reader_values_elevated() {
    // SAFETY: a plain query of this process's token.
    let elevated = unsafe { windows::Win32::UI::Shell::IsUserAnAdmin() }.as_bool();
    if !elevated {
        assert!(!on_runner(), "the Windows job runs elevated");
        eprintln!("skipped: not elevated here");
        return;
    }
    // Through the reading: a single-threaded apartment of its own, a new item for C:.
    let reading = Protection::new(Windows::new()).read(request(vec![root('C')]));
    let c = reading
        .volumes
        .iter()
        .find(|volume| volume.letter == Some('C'))
        .expect("C: is in the reading");
    let Shell::Value { vt, value, hr } = c.shell else {
        panic!("the shell gave C: a value ({})", c.shell.name());
    };
    show(&format!(
        "shell_reader_values_elevated: C: vt {vt} value {} hr 0x{:08X}",
        value.map_or_else(|| "none".to_owned(), |value| value.to_string()),
        hr.cast_unsigned()
    ));
    assert_eq!(vt, VT_I4);
    if on_runner() {
        // 2, "Off", on the unencrypted runner; fveapi says off too: no note.
        assert_eq!(value, Some(2));
        assert_eq!(
            c.judgement,
            Judgement::Refused {
                reason: Reason::Off,
                note: None
            }
        );
    }
    // And a reader made directly, on a thread of its own.
    let direct = std::thread::spawn(|| ShellReader::new().read('C'))
        .join()
        .unwrap();
    assert!(
        matches!(direct, Shell::Value { vt: VT_I4, .. }),
        "{}",
        direct.name()
    );
}

/// The Windows readers, with fveapi's call or the shell's reading made to hang.
struct Hanging {
    readers: Windows,
    fve: bool,
}

struct HangingShell(ShellReader);

impl ShellRead for HangingShell {
    fn read(&mut self, letter: char) -> Shell {
        std::thread::sleep(Duration::from_secs(30));
        self.0.read(letter)
    }
}

impl FveCall for Hanging {
    fn mount_volume(&self, letter: char) -> Option<VolumeName> {
        self.readers.mount_volume(letter)
    }

    fn volume_named(&self, volume: &VolumeName) -> Option<VolumeName> {
        self.readers.volume_named(volume)
    }

    fn call(&self, name: &str) -> Result<Raw, NoReading> {
        if self.fve {
            std::thread::sleep(Duration::from_secs(30));
        }
        self.readers.call(name)
    }
}

impl Platform for Hanging {
    type Shell = HangingShell;

    fn load(&self) -> Result<(), NoReading> {
        self.readers.load()
    }

    fn system_dir(&self) -> Option<PathBuf> {
        self.readers.system_dir()
    }

    fn written(&self, path: &Path) -> Located {
        self.readers.written(path)
    }

    fn resolved(&self, path: &Path, create: bool) -> Located {
        self.readers.resolved(path, create)
    }

    fn letter(&self, volume: &VolumeName) -> Option<char> {
        self.readers.letter(volume)
    }

    fn guid_form(&self) -> bool {
        self.readers.guid_form()
    }

    fn shell(&self) -> HangingShell {
        HangingShell(self.readers.shell())
    }
}

#[test]
fn reading_time_limit() {
    let limits = Limits {
        fve: Duration::from_secs(2),
        shell_after_fve: Some(Duration::from_millis(250)),
        shell: Duration::from_secs(3),
    };
    // fveapi hangs: abandoned at its limit, no reading.
    let hanging_fve = Protection::new(Hanging {
        readers: Windows::new(),
        fve: true,
    });
    let started = Instant::now();
    let reading = hanging_fve
        .begin(request(vec![root('C')]), limits)
        .complete();
    let took = started.elapsed();
    assert!(
        took < Duration::from_secs(4),
        "returned within fveapi's limit ({} ms)",
        took.as_millis()
    );
    assert!(!reading.decision.confirmed);
    assert!(!reading.volumes.is_empty());
    assert!(reading
        .volumes
        .iter()
        .all(|volume| volume.fve.fve == Fve::Unread(NoReading::TimedOut)));
    // The shell hangs (every shell call does here): abandoned at its limit, no opinion, and
    // fveapi's reading of C: stands.
    let hanging_shell = Protection::new(Hanging {
        readers: Windows::new(),
        fve: false,
    });
    let started = Instant::now();
    let mut pending = hanging_shell.begin(request(vec![root('C')]), limits);
    let mode = pending.mode();
    assert!(!mode.full, "the mode is set without the shell");
    let full = pending.complete();
    let took = started.elapsed();
    assert!(
        took < Duration::from_secs(5),
        "returned within the shell's limit ({} ms)",
        took.as_millis()
    );
    assert!(full.full);
    let c = full
        .volumes
        .iter()
        .find(|volume| volume.letter == Some('C'))
        .expect("C: is in the reading");
    assert_eq!(c.shell, Shell::TimedOut);
    assert!(
        matches!(c.fve.fve, Fve::Read { .. }),
        "{}",
        outcome_text(&c.fve)
    );
    show(&format!(
        "reading_time_limit: a hanging reader abandoned within its limit: true ({} ms)",
        took.as_millis()
    ));
}

#[test]
fn gate_and_residual_places_on_this_pc() {
    let local = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .expect("LOCALAPPDATA");
    let app = local.join(format!(
        "app.uniiverse.desktop.protection-check-{}",
        std::process::id()
    ));
    let places = protection::places(app.clone(), app.clone(), None, None);
    assert_eq!(
        places.local_app_data.as_deref(),
        Some(local.as_path()),
        "the known folder is %LOCALAPPDATA%"
    );
    assert_eq!(places.package_family, None, "a test binary runs unpackaged");
    let list = protection::gate_paths(&places);
    assert_eq!(list.len(), 4);
    let residual_places = protection::residual_places("uniiverse.exe");
    // The places as the registry names them, by drive letter (before any is read).
    let named: Vec<String> = residual_places
        .iter()
        .map(|place| {
            let drive = place.path.as_deref().and_then(|path| {
                let text = path.to_string_lossy();
                match text.as_bytes() {
                    [letter, b':', ..] if letter.is_ascii_alphabetic() => {
                        Some(char::from(letter.to_ascii_uppercase()))
                    }
                    _ => None,
                }
            });
            format!(
                "{} {}",
                place.kind.name(),
                drive.map_or_else(|| "none".to_owned(), |drive| format!("{drive}:"))
            )
        })
        .collect();
    let reading = Protection::new(Windows::new()).read(Request {
        gate: list.into_iter().map(|(_, path)| path).collect(),
        profile: protection::profile_paths(),
        residual: residual_places,
    });
    // Every gate folder exists now (made where missing) and resolves.
    let made = app.join("webview").is_dir() && app.join("image-cache").is_dir();
    let _ = std::fs::remove_dir_all(&app);
    assert!(made, "the missing gate folders were made");
    assert!(reading.full && reading.module_checked);
    assert!(reading.decision.volumes >= 1);
    assert!(
        reading.profile_confirmed.is_some(),
        "the profile's folders were read"
    );
    let residual: Vec<String> = reading
        .residual
        .iter()
        .map(|place| {
            format!(
                "{} {}",
                place.kind.name(),
                place
                    .drive
                    .map_or_else(|| "none".to_owned(), |drive| format!("{drive}:"))
            )
        })
        .collect();
    let wmi = wmi_paging_drives();
    show(&format!(
        "gate_and_residual_places_on_this_pc: {} of {} gate volumes confirmed, reason {}; profile confirmed {}; residual: {}; as the registry names them: {}; paging files as WMI names them: {}",
        reading.decision.confirmed_volumes,
        reading.decision.volumes,
        reading.decision.reason.map_or("none", Reason::name),
        reading.profile_confirmed.unwrap_or(false),
        if residual.is_empty() { "none".to_owned() } else { residual.join(", ") },
        if named.is_empty() { "none".to_owned() } else { named.join(", ") },
        wmi.as_ref().map_or_else(
            || "not read".to_owned(),
            |drives| drives.iter().map(|drive| format!("{drive}:")).collect::<Vec<_>>().join(", ")
        ),
    ));
    if on_runner() {
        // Nothing on the runner is encrypted, so every residual place is reported. Where the
        // paging file lies is the runner image's choice: D: in probe run 2 (image 20261129.326.1,
        // both WMI and the registry), C: as the reader read it in run 48903867832 (image
        // 20261207.335.1). So the reader's drives are held to WMI's (Win32_PageFileUsage, as the
        // by-hand probe reads them), a witness beside the registry values the reader uses.
        assert!(!reading.decision.confirmed);
        let paging: Vec<Option<char>> = reading
            .residual
            .iter()
            .filter(|place| place.kind == ResidualKind::PagingFile)
            .map(|place| place.drive)
            .collect();
        assert!(
            paging.iter().all(Option::is_some),
            "every paging file's drive was read: {}",
            residual.join(", ")
        );
        let mut paging: Vec<char> = paging.into_iter().flatten().collect();
        paging.sort_unstable();
        paging.dedup();
        let wmi = wmi.expect("WMI names the paging files (Win32_PageFileUsage)");
        assert!(!wmi.is_empty(), "the runner has a paging file");
        assert_eq!(
            paging, wmi,
            "the paging files' drives: as the reader read them, and as WMI names them"
        );
        // The kernel's dump file, %SystemRoot%\MEMORY.DMP, on the system drive.
        assert!(reading
            .residual
            .iter()
            .any(|place| place.kind == ResidualKind::CrashDump && place.drive == Some('C')));
    }
}

/// The paging files' drives as WMI's `Win32_PageFileUsage` names them, as the by-hand probe reads
/// them; none if Windows PowerShell gives no answer. Windows PowerShell runs without the
/// `PSModulePath` the job's pwsh sets, which would keep it from loading its own modules.
fn wmi_paging_drives() -> Option<Vec<char>> {
    let output = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-CimInstance -ClassName Win32_PageFileUsage -ErrorAction Stop | ForEach-Object { $_.Name }",
        ])
        .env_remove("PSModulePath")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let mut drives: Vec<char> = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| match line.trim().as_bytes() {
            [letter, b':', ..] if letter.is_ascii_alphabetic() => {
                Some(char::from(letter.to_ascii_uppercase()))
            }
            _ => None,
        })
        .collect();
    drives.sort_unstable();
    drives.dedup();
    Some(drives)
}
