//! The protection reader on Windows, for real (encryption-gate.md §7.3; Windows only, on a Windows
//! machine or the Desktop workflow's runner): fveapi loaded from System32 with its module's path
//! checked, the volumes as written and as resolved, the letter check, the shell property, the time
//! limits, and the gate list and residual places of this PC. On the unencrypted runner these can
//! fail only on the safe side: the rules only a protected volume can test are tested with injected
//! readers (src/protection/tests.rs) and through gate_probe in the by-hand probe (§7.5).
//!
//! On the runner (GitHub sets `CI`) the runner's facts are required, not skipped. What a test
//! records (drive letters, flags in hex, booleans) goes to the log and to the job's summary; never a
//! path beyond a drive letter, or a volume GUID (`VolumeName`'s `Debug` hides it).

#![cfg(windows)]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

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
            // Not encrypted: C: 0x00004004 and D: 0x00000004 in probe run 2.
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
    let reading = Protection::new(platform).read(request(vec![link.clone()]));
    // The junction goes first: removing it leaves its target alone.
    let _ = std::fs::remove_dir(&link);
    let _ = std::fs::remove_dir_all(&base);
    let _ = std::fs::remove_dir_all(&target);
    assert!(made.status.success(), "mklink /J made the junction");
    assert_eq!(
        written,
        Located::Volume(temp_volume.clone()),
        "as written: the temporary folder's volume"
    );
    assert_eq!(
        resolved,
        Located::Volume(platform.mount_volume(other).unwrap()),
        "as resolved: the target's volume"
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
    let reading = Protection::new(Windows::new()).read(Request {
        gate: list.into_iter().map(|(_, path)| path).collect(),
        profile: protection::profile_paths(),
        residual: protection::residual_places("uniiverse.exe"),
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
    show(&format!(
        "gate_and_residual_places_on_this_pc: {} of {} gate volumes confirmed, reason {}; profile confirmed {}; residual: {}",
        reading.decision.confirmed_volumes,
        reading.decision.volumes,
        reading.decision.reason.map_or("none", Reason::name),
        reading.profile_confirmed.unwrap_or(false),
        if residual.is_empty() { "none".to_owned() } else { residual.join(", ") },
    ));
    if on_runner() {
        // Probe run 2: the paging file on D:, the dump file on C:, both unencrypted.
        assert!(!reading.decision.confirmed);
        assert!(reading
            .residual
            .iter()
            .any(|place| place.kind == ResidualKind::PagingFile && place.drive == Some('D')));
        assert!(reading
            .residual
            .iter()
            .any(|place| place.kind == ResidualKind::CrashDump && place.drive == Some('C')));
    }
}
