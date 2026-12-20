//! The protection reader's platform-free tests (encryption-gate.md §7.2): the classes, the
//! structure checks, the module's path, the letter rule, the rule that fuses the two readers, the
//! decision, the gate list and the time limits, with injected readers and, for the limits, a
//! simulated clock. Made-up volume GUIDs, flags from the probe's runs and windows_exporter's
//! readings.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

use super::*;

// --- Helpers ------------------------------------------------------------------------------------

/// A made-up volume GUID name: `\\?\Volume{0000000n-0000-4000-8000-000000000000}\`.
fn volume(n: u32) -> VolumeName {
    VolumeName::new(&format!(
        r"\\?\Volume{{{n:08x}-0000-4000-8000-000000000000}}\"
    ))
    .unwrap()
}

/// A buffer as a call that answered `flags` and `percent` leaves it.
fn answered(flags: u32, percent: f64) -> StatusBuffer {
    let mut buffer = StatusBuffer::new();
    let bytes = buffer.bytes_mut();
    bytes[8..12].copy_from_slice(&flags.to_le_bytes());
    bytes[16..24].copy_from_slice(&percent.to_le_bytes());
    buffer
}

const ON: u32 = 0x0020_1109;
const EMPTY: Shell = Shell::Value {
    hr: 0x0004_01A0,
    vt: VT_EMPTY,
    value: None,
};

fn i4(value: i64) -> Shell {
    Shell::Value {
        hr: 0,
        vt: VT_I4,
        value: Some(value),
    }
}

fn refused(reason: Reason) -> Judgement {
    Judgement::Refused { reason, note: None }
}

fn judged(letter: char, judgement: Judgement) -> Judged {
    Judged {
        letter: Some(letter),
        judgement,
    }
}

fn both(place: Place) -> Entry {
    Entry {
        written: place,
        resolved: place,
    }
}

// --- classify_every_observed_state, predicate_bits, reasons_cover_predicate -----------------

/// The probe's 13 states (runs 1 and 2: the VHDX, C: and D:) and windows_exporter's eight Windows
/// 11 readings (§1.1): 21 readings, each with its verdict (none: confirmed).
const OBSERVED: &[(u32, Option<Reason>)] = &[
    (0x0000_0004, Some(Reason::Off)),
    (0x0000_4004, Some(Reason::Off)),
    (0x0020_01A1, Some(Reason::Converting)),
    (0x0020_2121, Some(Reason::Converting)),
    (0x0004_01A1, Some(Reason::Converting)),
    (0x0004_2121, Some(Reason::Converting)),
    (0x0020_1109, None),
    (0x0120_1109, None),
    (0x0004_1109, None),
    (0x0004_5309, None),
    (0x0020_1909, Some(Reason::Locked)),
    (0x0004_1909, Some(Reason::Locked)),
    (0x0020_0191, Some(Reason::Decrypting)),
    (0x0020_2111, Some(Reason::Decrypting)),
    (0x0004_0191, Some(Reason::Decrypting)),
    (0x0004_2111, Some(Reason::Decrypting)),
    (0x0020_0509, Some(Reason::Suspended)),
    (0x0120_0509, Some(Reason::Suspended)),
    (0x0004_0509, Some(Reason::Suspended)),
    (0x0000_0409, Some(Reason::ClearKey)),
    (0x0100_0409, Some(Reason::ClearKey)),
];

#[test]
fn classify_every_observed_state() {
    assert_eq!(OBSERVED.len(), 21);
    for &(flags, reason) in OBSERVED {
        let class = reason.map_or(Class::On, Class::Refused);
        assert_eq!(classify(flags), class, "0x{flags:08X}");
        assert_eq!(predicate(flags), reason.is_none(), "0x{flags:08X}");
        // Through the whole rule: an accepted reading, and a shell with no opinion.
        let percent = if flags & 0x8 != 0 { 100.0 } else { 1.6 };
        let fve = accept(&answered(flags, percent).raw(0));
        assert_eq!(fve, Fve::Read { flags, percent }, "0x{flags:08X}");
        assert_eq!(fuse(&fve, &EMPTY).reason(), reason, "0x{flags:08X}");
    }
}

#[test]
fn predicate_bits() {
    // The constants are the bits §1.4 names, and with the two harmless bits they cover the 16
    // low bits exactly once.
    assert_eq!(REQUIRED, 0x1 | 0x8 | 0x100 | 0x1000);
    assert_eq!(
        REFUSED,
        0x4 | 0x10 | 0x20 | 0x40 | 0x80 | 0x400 | 0x800 | 0x2000
    );
    assert_eq!(UNSEEN_LOW, 0x2 | 0x8000);
    let harmless = 0x200 | 0x4000;
    for (a, b) in [
        (REQUIRED, REFUSED),
        (REQUIRED, UNSEEN_LOW),
        (REFUSED, UNSEEN_LOW),
        (REQUIRED | REFUSED | UNSEEN_LOW, harmless),
    ] {
        assert_eq!(a & b, 0);
    }
    assert_eq!(REQUIRED | REFUSED | UNSEEN_LOW | harmless, 0xFFFF);

    assert!(predicate(ON));
    assert_eq!(classify(ON), Class::On);
    for bit in [0x1, 0x8, 0x100, 0x1000] {
        assert!(!predicate(ON & !bit), "without 0x{bit:X}");
        assert_ne!(classify(ON & !bit), Class::On, "without 0x{bit:X}");
    }
    for bit in [0x4, 0x10, 0x20, 0x40, 0x80, 0x400, 0x800, 0x2000] {
        assert!(!predicate(ON | bit), "with 0x{bit:X}");
        assert_ne!(classify(ON | bit), Class::On, "with 0x{bit:X}");
    }
    for bit in [0x2, 0x8000] {
        assert!(!predicate(ON | bit), "with 0x{bit:X}");
        assert_eq!(
            classify(ON | bit),
            Class::Refused(Reason::Unknown),
            "with 0x{bit:X}"
        );
    }
    for bit in [
        0x200,
        0x4000,
        0x1_0000,
        0x4_0000,
        0x20_0000,
        0x0100_0000,
        0x8000_0000,
    ] {
        assert!(predicate(ON | bit), "with 0x{bit:X}");
        assert_eq!(classify(ON | bit), Class::On, "with 0x{bit:X}");
    }
}

#[test]
fn reasons_cover_predicate() {
    let mut patterns = 0;
    for high in [0, 0x1_0000, 0x4_0000, 0x20_0000, 0x0100_0000, 0x8000_0000] {
        for low in 0..=0xFFFF_u32 {
            let flags = high | low;
            assert_eq!(
                classify(flags) == Class::On,
                predicate(flags),
                "0x{flags:08X}"
            );
            patterns += 1;
        }
    }
    assert_eq!(patterns, 393_216);
}

// --- structure_checks -----------------------------------------------------------------------------

#[test]
fn structure_checks() {
    // The buffer as the call is given it.
    assert_eq!(std::mem::align_of::<StatusBuffer>(), 8);
    assert_eq!(std::mem::size_of::<StatusBuffer>(), 4096);
    let mut fresh = StatusBuffer::new();
    let raw = fresh.raw(0);
    assert_eq!((raw.size, raw.version, raw.flags), (32, 1, SENTINEL));
    assert!(raw.percent.is_nan());
    assert!(raw.tail_intact);
    assert!(fresh.bytes_mut()[32..].iter().all(|&byte| byte == 0xA5));
    assert!(fresh.bytes_mut()[12..16].iter().all(|&byte| byte == 0));
    assert!(fresh.bytes_mut()[24..32].iter().all(|&byte| byte == 0));

    // Answers that pass.
    assert_eq!(
        accept(&answered(ON, 100.0).raw(0)),
        Fve::Read {
            flags: ON,
            percent: 100.0
        }
    );
    assert_eq!(
        accept(&answered(0x4, 0.0).raw(0)),
        Fve::Read {
            flags: 0x4,
            percent: 0.0
        }
    );
    // Check 1: S_OK only.
    for hr in [1, 0x0004_01A0, 0x8007_0005_u32 as i32] {
        assert_eq!(
            accept(&answered(ON, 100.0).raw(hr)),
            Fve::Unread(NoReading::Hresult(hr)),
            "0x{hr:08X}"
        );
    }
    // Check 2: the header as given.
    for (at, value) in [(0, 33_u32), (0, 31), (0, 0), (4, 2), (4, 0)] {
        let mut buffer = answered(ON, 100.0);
        buffer.bytes_mut()[at..at + 4].copy_from_slice(&value.to_le_bytes());
        assert_eq!(
            accept(&buffer.raw(0)),
            Fve::Unread(NoReading::Header),
            "{at}: {value}"
        );
    }
    let mut longer = answered(ON, 100.0);
    longer.bytes_mut()[0..4].copy_from_slice(&40_u32.to_le_bytes());
    let longer = accept(&longer.raw(0));
    if HEADER_AS_GIVEN {
        assert_eq!(longer, Fve::Unread(NoReading::Header));
    } else {
        assert!(matches!(longer, Fve::Read { .. }));
    }
    // Check 3: one changed tail byte.
    for at in [32, 33, 1000, 4095] {
        let mut buffer = answered(ON, 100.0);
        buffer.bytes_mut()[at] = 0;
        assert_eq!(
            accept(&buffer.raw(0)),
            Fve::Unread(NoReading::Tail),
            "byte {at}"
        );
    }
    // Check 4: the sentinel left in place.
    assert_eq!(
        accept(&answered(SENTINEL, 0.0).raw(0)),
        Fve::Unread(NoReading::Sentinel)
    );
    let mut untouched = StatusBuffer::new();
    untouched.bytes_mut()[16..24].copy_from_slice(&0.0_f64.to_le_bytes());
    assert_eq!(accept(&untouched.raw(0)), Fve::Unread(NoReading::Sentinel));
    // Check 5: a number from 0 to 100.
    for percent in [
        f64::NAN,
        101.0,
        100.000_1,
        -1.0,
        f64::INFINITY,
        f64::NEG_INFINITY,
    ] {
        assert_eq!(
            accept(&answered(0x4, percent).raw(0)),
            Fve::Unread(NoReading::Percent),
            "{percent}"
        );
    }
    // Check 6: fully encrypted reads within 0.5 of 100.
    if CHECK_FULL_PERCENT {
        for percent in [50.0, 99.4, 0.0] {
            assert_eq!(
                accept(&answered(ON, percent).raw(0)),
                Fve::Unread(NoReading::NotFull),
                "{percent}"
            );
        }
        assert!(matches!(
            accept(&answered(ON, 99.5).raw(0)),
            Fve::Read { .. }
        ));
    } else {
        assert!(matches!(
            accept(&answered(ON, 50.0).raw(0)),
            Fve::Read { .. }
        ));
    }
}

// --- module_path_rules --------------------------------------------------------------------------

#[test]
fn module_path_rules() {
    let system = r"C:\Windows\system32";
    for module in [
        r"C:\Windows\system32\fveapi.dll",
        r"C:\WINDOWS\SYSTEM32\FVEAPI.DLL",
        r"c:\windows\System32\FveApi.dll",
    ] {
        assert_eq!(check_module(Some(module), Some(system)), Ok(()), "{module}");
    }
    assert_eq!(
        check_module(
            Some(r"C:\Windows\System32\fveapi.dll"),
            Some(r"C:\Windows\System32\")
        ),
        Ok(())
    );
    for module in [
        // The application's folder: the per-user install folder is writable by the user.
        r"C:\Users\member\AppData\Local\UNIIVERSE\fveapi.dll",
        // A working folder: whatever launched the app.
        r"C:\Users\member\Downloads\fveapi.dll",
        // Any other folder.
        r"C:\Windows\SysWOW64\fveapi.dll",
        r"D:\Windows\system32\fveapi.dll",
        r"C:\Windows\system32\sub\fveapi.dll",
        r"C:\Windows\fveapi.dll",
        r"C:\Windows\system32\fveapi.dll.bak",
        r"C:\Windows\system32\xfveapi.dll",
        r"\\?\C:\Windows\system32\fveapi.dll",
        r"fveapi.dll",
        "",
    ] {
        assert_eq!(
            check_module(Some(module), Some(system)),
            Err(NoReading::ModulePath),
            "{module}"
        );
    }
    assert_eq!(check_module(None, Some(system)), Err(NoReading::ModulePath));
    assert_eq!(
        check_module(Some(r"C:\Windows\system32\fveapi.dll"), None),
        Err(NoReading::ModulePath)
    );
    assert_eq!(
        check_module(Some(r"\fveapi.dll"), Some("")),
        Err(NoReading::ModulePath)
    );
    assert_eq!(
        check_module(Some(r"\fveapi.dll"), Some(r"\")),
        Err(NoReading::ModulePath)
    );
}

/// What each of `load_module`'s steps was asked, in order.
#[derive(Default)]
struct LoadSteps(Mutex<Vec<&'static str>>);

impl LoadSteps {
    fn step(&self, name: &'static str) {
        self.0.lock().unwrap().push(name);
    }

    fn taken(&self) -> Vec<&'static str> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }

    /// `load_module` with a module that loads (`Some(1)`) or not, at `module`'s path, with
    /// `system` as the system folder and an export that is there or not.
    fn load(
        &self,
        loads: bool,
        module: Option<&str>,
        system: Option<&str>,
        exported: bool,
    ) -> Result<&'static str, NoReading> {
        load_module(
            || {
                self.step("load");
                loads.then_some(1u32)
            },
            |&handle| {
                assert_eq!(handle, 1);
                self.step("path");
                module.map(str::to_owned)
            },
            || {
                self.step("systemDir");
                system.map(str::to_owned)
            },
            |&handle| {
                assert_eq!(handle, 1);
                self.step("export");
                exported.then_some("FveGetStatusW")
            },
        )
    }
}

/// RV-G1-3: fveapi's loading checks the module's path before it looks up the export, so a module
/// of the same name already loaded from another folder, which Windows hands back to the load by
/// name, is never called (its Windows half: `fve_dll_loaded_elsewhere_refused`).
#[test]
fn load_checks_the_module() {
    let system = r"C:\Windows\system32";
    let steps = LoadSteps::default();
    let checked = vec!["load", "path", "systemDir"];
    let exported = vec!["load", "path", "systemDir", "export"];

    // A module of that name loaded from anywhere else: no reading, and its export is never looked
    // up, so nothing of it is called.
    for module in [
        r"C:\Users\member\AppData\Local\Temp\uniiverse-fveapi\fveapi.dll",
        r"C:\Users\member\AppData\Local\UNIIVERSE\fveapi.dll",
        r"C:\Users\member\Downloads\fveapi.dll",
        r"C:\Windows\SysWOW64\fveapi.dll",
        r"D:\Windows\system32\fveapi.dll",
    ] {
        assert_eq!(
            steps.load(true, Some(module), Some(system), true),
            Err(NoReading::ModulePath),
            "{module}"
        );
        assert_eq!(steps.taken(), checked, "{module}");
    }

    // System32's fveapi.dll: its export.
    for module in [
        r"C:\Windows\system32\fveapi.dll",
        r"C:\WINDOWS\SYSTEM32\FVEAPI.DLL",
    ] {
        assert_eq!(
            steps.load(true, Some(module), Some(system), true),
            Ok("FveGetStatusW"),
            "{module}"
        );
        assert_eq!(steps.taken(), exported, "{module}");
    }

    // No path for the module, or no system folder: no reading, no export.
    assert_eq!(
        steps.load(true, None, Some(system), true),
        Err(NoReading::ModulePath)
    );
    assert_eq!(steps.taken(), checked);
    assert_eq!(
        steps.load(true, Some(r"C:\Windows\system32\fveapi.dll"), None, true),
        Err(NoReading::ModulePath)
    );
    assert_eq!(steps.taken(), checked);

    // Not loaded: nothing else is asked.
    assert_eq!(
        steps.load(
            false,
            Some(r"C:\Windows\system32\fveapi.dll"),
            Some(system),
            true
        ),
        Err(NoReading::NotLoaded)
    );
    assert_eq!(steps.taken(), vec!["load"]);

    // System32's module without the export.
    assert_eq!(
        steps.load(
            true,
            Some(r"C:\Windows\system32\fveapi.dll"),
            Some(system),
            false
        ),
        Err(NoReading::NoExport)
    );
    assert_eq!(steps.taken(), exported);
}

// --- letter_rules ---------------------------------------------------------------------------------

/// fveapi as one volume's reading sees it: the letter's volume and the volume the GUID name opens,
/// each scripted call by call (the GUID name opens its own volume once its script is used up), and
/// the names it was called with.
struct Calls {
    mounts: Mutex<VecDeque<Option<VolumeName>>>,
    opens: Mutex<VecDeque<Option<VolumeName>>>,
    /// How many times the GUID name's volume was asked for.
    opened: Mutex<usize>,
    names: Mutex<Vec<String>>,
    raw: Raw,
}

impl Calls {
    fn new(mounts: Vec<Option<VolumeName>>, raw: Raw) -> Self {
        Self {
            mounts: Mutex::new(mounts.into()),
            opens: Mutex::new(VecDeque::new()),
            opened: Mutex::new(0),
            names: Mutex::new(Vec::new()),
            raw,
        }
    }

    /// The GUID name's volumes, one per call to `volume_named`.
    fn opening(self, opens: Vec<Option<VolumeName>>) -> Self {
        *self.opens.lock().unwrap() = opens.into();
        self
    }

    fn names(&self) -> Vec<String> {
        self.names.lock().unwrap().clone()
    }

    fn opened(&self) -> usize {
        *self.opened.lock().unwrap()
    }
}

impl FveCall for Calls {
    fn mount_volume(&self, _letter: char) -> Option<VolumeName> {
        self.mounts.lock().unwrap().pop_front().flatten()
    }

    fn volume_named(&self, volume: &VolumeName) -> Option<VolumeName> {
        *self.opened.lock().unwrap() += 1;
        self.opens
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| Some(volume.clone()))
    }

    fn call(&self, name: &str) -> Result<Raw, NoReading> {
        self.names.lock().unwrap().push(name.to_owned());
        Ok(self.raw)
    }
}

#[test]
fn letter_rules() {
    assert_eq!(letter_from_names(&[r"E:\tmp\"]), None);
    assert_eq!(letter_from_names(&[r"C:\Users\x\app\", r"E:\"]), Some('E'));
    assert_eq!(letter_from_names(&[r"e:\"]), Some('E'));
    assert_eq!(
        letter_from_names(&["E:", r"EE:\", r"1:\", "E:/", r"\\?\E:\", ""]),
        None
    );
    assert_eq!(letter_from_names::<&str>(&[]), None);

    let e = volume(1);
    let other = volume(2);
    let on = answered(ON, 100.0).raw(0);
    let read = Fve::Read {
        flags: ON,
        percent: 100.0,
    };

    // The letter names the volume just before and just after: read as \\.\E:.
    let calls = Calls::new(vec![Some(e.clone()), Some(e.clone())], on);
    let outcome = read_fve(&calls, &e, Some('E'), false);
    assert_eq!(outcome.fve, read);
    assert!(!outcome.guid_form);
    assert_eq!(calls.names(), [r"\\.\E:"]);
    // Another volume, or none, just before: no reading, and no call.
    for before in [Some(other.clone()), None] {
        let calls = Calls::new(vec![before, Some(e.clone())], on);
        assert_eq!(
            read_fve(&calls, &e, Some('E'), false).fve,
            Fve::Unread(NoReading::Letter)
        );
        assert!(calls.names().is_empty());
    }
    // Another volume, or none, just after: no reading.
    for after in [Some(other.clone()), None] {
        let calls = Calls::new(vec![Some(e.clone()), after], on);
        assert_eq!(
            read_fve(&calls, &e, Some('E'), false).fve,
            Fve::Unread(NoReading::Letter)
        );
        assert_eq!(calls.names(), [r"\\.\E:"]);
    }
    // fve_guid_path's result injected as true: the GUID form, even with a letter.
    let calls = Calls::new(Vec::new(), on);
    let outcome = read_fve(&calls, &e, Some('E'), true);
    assert_eq!(outcome.fve, read);
    assert!(outcome.guid_form);
    assert_eq!(calls.names(), [e.device()]);
    // No letter: the GUID form.
    let calls = Calls::new(Vec::new(), on);
    assert_eq!(read_fve(&calls, &e, None, false).fve, read);
    assert_eq!(calls.names(), [e.device()]);
    assert_eq!(fve_name(&e, Some('E'), false), r"\\.\E:");
    assert_eq!(fve_name(&e, Some('E'), true), e.device());
    assert_eq!(fve_name(&e, None, false), e.device());
    // The shipping readers (§1.5): the GUID form read as the letter form in fve_guid_path (Desktop
    // runs 48903867832 and 48912658378) and in all 60 of gate_probe's readings in the by-hand probe
    // (run 48912658378), so every reading names its volume by GUID, a volume with a letter too.
    assert_eq!(fve_name(&e, Some('E'), GUID_FORM), e.device());

    // The GUID name's form, and its secrecy.
    assert_eq!(
        e.as_str(),
        r"\\?\Volume{00000001-0000-4000-8000-000000000000}\"
    );
    assert_eq!(
        e.device(),
        r"\\?\Volume{00000001-0000-4000-8000-000000000000}"
    );
    for name in [
        r"\\?\Volume{00000001-0000-4000-8000-000000000000}",
        r"\\?\Volume{00000001-0000-4000-8000-00000000000}\",
        r"\\?\Volume{0000000g-0000-4000-8000-000000000000}\",
        r"\\?\Volume{00000001+0000-4000-8000-000000000000}\",
        r"\\.\Volume{00000001-0000-4000-8000-000000000000}\",
        r"C:\",
        "",
    ] {
        assert!(VolumeName::new(name).is_none(), "{name}");
    }
    assert_eq!(
        VolumeName::new(r"\\?\Volume{ABCDEF01-0000-4000-8000-000000000000}\"),
        VolumeName::new(r"\\?\Volume{abcdef01-0000-4000-8000-000000000000}\")
    );
    assert_eq!(format!("{e:?}"), "VolumeName(<hidden>)");
    assert_eq!(
        format!("{:?}", Located::Volume(e.clone())),
        "Volume(VolumeName(<hidden>))"
    );

    // Shares are never confirmed.
    for share in [
        r"\\server\share\x",
        r"\\?\UNC\server\share\x",
        r"\\?\unc\server\share",
    ] {
        assert!(is_share(share), "{share}");
    }
    for local in [r"C:\Users", r"\\?\C:\Users", r"\\.\C:", r"\\?\Volume{x}\"] {
        assert!(!is_share(local), "{local}");
    }
}

// --- guid_name_rules (RV-G2-A1) -------------------------------------------------------------------

/// The gate's volume U, unencrypted (the runner's C: reads 0x4004), and E, fully on, of one PC.
const U_GUID: &str = r"\\?\Volume{00000011-0000-4000-8000-000000000000}\";
const E_GUID: &str = r"\\?\Volume{00000012-0000-4000-8000-000000000000}\";
const U_DEVICE: &str = r"\Device\HarddiskVolume3";
const E_DEVICE: &str = r"\Device\HarddiskVolume5";

/// A model of how Windows resolves the names fveapi and its checks are given (an assumption about
/// Windows, which tests/protection_name_windows.rs checks there): `\\?\X` and `\\.\X` are `\??\X`,
/// looked up in the logon session's own DOS devices first (what `DefineDosDeviceW`, `subst` and
/// `net use` write, no administrator needed), then in `\GLOBAL??`, whose `Volume{…}` entries are the
/// mount manager's. A check that opens a name and asks the mount manager which volume it reached
/// (`mount_volume`, `volume_named`) sees a session's definition; the mount manager's volume list
/// does not.
struct Namespace {
    global: HashMap<String, &'static str>,
    local: Mutex<HashMap<String, &'static str>>,
    /// fveapi's flags, by device.
    flags: HashMap<&'static str, u32>,
    letters_asked: Mutex<Vec<char>>,
    names_called: Mutex<Vec<String>>,
}

impl Namespace {
    /// C: is U, E: is E, each with its GUID name in `\GLOBAL??`.
    fn new() -> Self {
        let dos = |guid: &str| guid[4..guid.len() - 1].to_owned();
        Self {
            global: HashMap::from([
                ("C:".to_owned(), U_DEVICE),
                ("E:".to_owned(), E_DEVICE),
                (dos(U_GUID), U_DEVICE),
                (dos(E_GUID), E_DEVICE),
            ]),
            local: Mutex::new(HashMap::new()),
            flags: HashMap::from([(U_DEVICE, 0x0000_4004), (E_DEVICE, 0x0000_1109)]),
            letters_asked: Mutex::new(Vec::new()),
            names_called: Mutex::new(Vec::new()),
        }
    }

    /// This session defines its own DOS device `name` (`DefineDosDeviceW`).
    fn define(&self, name: &str, device: &'static str) {
        self.local.lock().unwrap().insert(name.to_owned(), device);
    }

    /// `\??\name` as this process resolves it: the session's own entry first.
    fn device(&self, name: &str) -> Option<&'static str> {
        self.local
            .lock()
            .unwrap()
            .get(name)
            .copied()
            .or_else(|| self.global.get(name).copied())
    }

    /// The mount manager's GUID name for a device.
    fn mount_manager_name(&self, device: &str) -> Option<VolumeName> {
        let (dos, _) = self
            .global
            .iter()
            .find(|(name, at)| name.starts_with("Volume{") && **at == device)?;
        VolumeName::new(&format!(r"\\?\{dos}\"))
    }
}

impl FveCall for Namespace {
    fn mount_volume(&self, letter: char) -> Option<VolumeName> {
        self.letters_asked.lock().unwrap().push(letter);
        self.mount_manager_name(self.device(&format!("{letter}:"))?)
    }

    fn volume_named(&self, volume: &VolumeName) -> Option<VolumeName> {
        let dos = volume.device().strip_prefix(r"\\?\")?;
        self.mount_manager_name(self.device(dos)?)
    }

    /// `FveGetStatusW(name)`: the name opened as this process resolves it, that device read.
    fn call(&self, name: &str) -> Result<Raw, NoReading> {
        self.names_called.lock().unwrap().push(name.to_owned());
        let dos = name
            .strip_prefix(r"\\?\")
            .or_else(|| name.strip_prefix(r"\\.\"))
            .expect("a device name");
        let device = self
            .device(dos)
            .ok_or(NoReading::Hresult(0x8007_0002_u32 as i32))?;
        let flags = self.flags[device];
        let percent = if flags & 0x8 != 0 { 100.0 } else { 0.0 };
        Ok(answered(flags, percent).raw(0))
    }
}

fn confirms(outcome: &FveOutcome) -> bool {
    matches!(outcome.fve, Fve::Read { flags, .. } if predicate(flags))
}

#[test]
fn guid_name_rules() {
    let u = VolumeName::new(U_GUID).unwrap();
    let e = VolumeName::new(E_GUID).unwrap();
    let u_name = u.device().to_owned();
    // Nothing redefined: U reads off, by its letter and by its GUID.
    let pc = Namespace::new();
    for guid_form in [false, true] {
        let outcome = read_fve(&pc, &u, Some('C'), guid_form);
        assert_eq!(
            outcome.fve,
            Fve::Read {
                flags: 0x0000_4004,
                percent: 0.0
            },
            "guid form {guid_form}"
        );
    }
    // The session redefines C: as E's device: the letter form gives no reading (§1.5's defence).
    let pc = Namespace::new();
    pc.define("C:", E_DEVICE);
    assert_eq!(
        read_fve(&pc, &u, Some('C'), false).fve,
        Fve::Unread(NoReading::Letter)
    );
    assert!(pc.names_called.lock().unwrap().is_empty(), "and no call");
    // The session defines U's GUID name as E's device (RV-G2-A1): fveapi, given U's own GUID name,
    // would read E. The GUID form, which asks for no letter, binds the name as the letter is bound:
    // no reading, and no call.
    let pc = Namespace::new();
    pc.define(&u_name[4..], E_DEVICE);
    let outcome = read_fve(&pc, &u, Some('C'), true);
    assert!(
        !confirms(&outcome),
        "U is not confirmed through a GUID name this session redefined: {:?}",
        outcome.fve
    );
    assert_eq!(outcome.fve, Fve::Unread(NoReading::Name));
    assert!(outcome.guid_form);
    assert!(pc.names_called.lock().unwrap().is_empty(), "no call");
    assert!(pc.letters_asked.lock().unwrap().is_empty(), "no letter");
    // A volume without a letter is read by its GUID either way, and bound the same.
    assert_eq!(
        read_fve(&pc, &u, None, false).fve,
        Fve::Unread(NoReading::Name)
    );
    // E's own name still reads E.
    assert!(confirms(&read_fve(&pc, &e, Some('E'), true)));

    // The name checked just before and just after the call: another volume, or none, either time
    // gives no reading; before, with no call.
    let on = answered(ON, 100.0).raw(0);
    let read = Fve::Read {
        flags: ON,
        percent: 100.0,
    };
    let calls = Calls::new(Vec::new(), on);
    assert_eq!(read_fve(&calls, &e, Some('E'), true).fve, read);
    assert_eq!(calls.opened(), 2, "asked just before and just after");
    assert_eq!(calls.names(), [e.device()]);
    for before in [Some(u.clone()), None] {
        let calls = Calls::new(Vec::new(), on).opening(vec![before, Some(e.clone())]);
        assert_eq!(
            read_fve(&calls, &e, Some('E'), true).fve,
            Fve::Unread(NoReading::Name)
        );
        assert!(calls.names().is_empty());
    }
    for after in [Some(u.clone()), None] {
        let calls = Calls::new(Vec::new(), on).opening(vec![Some(e.clone()), after]);
        let outcome = read_fve(&calls, &e, Some('E'), true);
        assert_eq!(outcome.fve, Fve::Unread(NoReading::Name));
        assert_eq!(outcome.raw, Some(on), "the call was made");
        assert_eq!(calls.names(), [e.device()]);
    }
    assert_eq!(NoReading::Name.name(), "name");
    // A failure leaves the volume not confirmed, as unknown.
    let judgement = fuse(&Fve::Unread(NoReading::Name), &Shell::NotAsked);
    assert_eq!(judgement, Judgement::Unread);
    assert_eq!(judgement.reason(), Some(Reason::Unknown));
}

// --- written_volume_rules -----------------------------------------------------------------------

/// A PC's mount manager as `written_volume` asks it. `at` is `GetVolumeNameForVolumeMountPointW`:
/// a drive's root, a mounted folder and, as Windows Server 2025 answers, a junction, which gives
/// its target's volume (Desktop run 48903867832). `names` is `GetVolumePathNamesForVolumeNameW`:
/// a volume's drive roots and mounted folders, never a junction; `None` where it cannot be read.
struct Mounts {
    at: Vec<(&'static str, VolumeName)>,
    names: Vec<(VolumeName, Option<Vec<&'static str>>)>,
}

impl Mounts {
    fn written(&self, path: &str) -> Option<VolumeName> {
        let prefixes = mount_prefixes(path)?;
        written_volume(
            &prefixes,
            |prefix| {
                self.at
                    .iter()
                    .find(|(at, _)| at.eq_ignore_ascii_case(prefix))
                    .map(|(_, volume)| volume.clone())
            },
            |volume| {
                self.names
                    .iter()
                    .find(|(named, _)| named == volume)
                    .and_then(|(_, names)| names.clone())
                    .map(|names| names.into_iter().map(str::to_owned).collect())
            },
        )
    }
}

#[test]
fn written_volume_rules() {
    // A path's own prefixes, longest first, as mount points are named.
    assert_eq!(
        mount_prefixes(r"C:\a\b").unwrap(),
        [r"C:\a\b\", r"C:\a\", r"C:\"]
    );
    assert_eq!(mount_prefixes(r"C:\").unwrap(), [r"C:\"]);
    assert_eq!(
        mount_prefixes(r"\\?\c:\a\b\").unwrap(),
        [r"C:\a\b\", r"C:\a\", r"C:\"]
    );
    assert_eq!(
        mount_prefixes("C:/a//b/").unwrap(),
        [r"C:\a\b\", r"C:\a\", r"C:\"]
    );
    assert_eq!(
        mount_prefixes(r"D:\pagefile.sys").unwrap(),
        [r"D:\pagefile.sys\", r"D:\"]
    );
    // No drive and root, or a step up or in place: unresolved, so not confirmed.
    for path in [
        r"C:\a\..\b",
        r"C:\a\.\b",
        r"C:\..",
        "C:",
        r"C:a\b",
        r"a\b",
        r"\a\b",
        r"\\server\share\a",
        r"\\?\UNC\server\share\a",
        r"\\?\Volume{00000001-0000-4000-8000-000000000000}\a",
        r"\\.\C:\a",
        "",
    ] {
        assert_eq!(mount_prefixes(path), None, "{path}");
    }

    let c = volume(1);
    let d = volume(2);
    let e = volume(3);
    let f = volume(4);
    let app = r"C:\Users\x\AppData\Local\app.uniiverse.desktop\";
    let mounts = Mounts {
        at: vec![
            (r"C:\", c.clone()),
            (r"D:\", d.clone()),
            (r"E:\", e.clone()),
            // E is mounted on the app's folder: the disk pass's layout (§7.4).
            (app, e.clone()),
            // A junction from C: to D:, which Windows answers with its target's volume.
            (r"C:\Users\x\AppData\Local\Temp\link\", d.clone()),
            // A folder F is mounted on, whose mount names cannot be read.
            (r"C:\mnt\f\", f.clone()),
        ],
        names: vec![
            (c.clone(), Some(vec![r"C:\"])),
            (d.clone(), Some(vec![r"D:\"])),
            (e.clone(), Some(vec![r"E:\", app])),
            (f.clone(), None),
        ],
    };
    let cases = [
        (r"C:\", Some(&c)),
        (r"C:\Users\x\AppData\Local\Temp", Some(&c)),
        (r"D:\pagefile.sys", Some(&d)),
        // A mounted folder, what lies under it, and its volume through its own letter.
        (r"C:\Users\x\AppData\Local\app.uniiverse.desktop", Some(&e)),
        (
            r"C:\Users\x\AppData\Local\app.uniiverse.desktop\webview\1",
            Some(&e),
        ),
        (r"E:\webview", Some(&e)),
        // ASCII case, the \\?\ form and forward slashes name the same places.
        (
            r"c:\USERS\x\appdata\local\APP.UNIIVERSE.DESKTOP\webview",
            Some(&e),
        ),
        (
            r"\\?\C:\Users\x\AppData\Local\app.uniiverse.desktop\image-cache",
            Some(&e),
        ),
        (
            "C:/Users/x/AppData/Local/app.uniiverse.desktop/webview",
            Some(&e),
        ),
        // A junction, and what lies through it: on the junction's own volume, never its target's.
        (r"C:\Users\x\AppData\Local\Temp\link", Some(&c)),
        (r"C:\Users\x\AppData\Local\Temp\link\sub\file", Some(&c)),
        // A volume whose mount names cannot be read lists none: the folder's own volume.
        (r"C:\mnt\f\x", Some(&c)),
        // A drive whose root names no volume (a subst drive): unresolved.
        (r"S:\x", None),
        (r"C:\a\..\b", None),
    ];
    for (path, expected) in cases {
        assert_eq!(mounts.written(path).as_ref(), expected, "{path}");
    }
    // The mount manager unreadable at every prefix: unresolved.
    assert_eq!(
        written_volume(&mount_prefixes(r"C:\a").unwrap(), |_| None, |_| None),
        None
    );
}

// --- fuse_matrix ------------------------------------------------------------------------------------

#[test]
fn fuse_matrix() {
    let confirms = Fve::Read {
        flags: ON,
        percent: 100.0,
    };
    let refusing = [
        (0x0000_0004, Reason::Off),
        (0x0020_1909, Reason::Locked),
        (0x0020_0191, Reason::Decrypting),
        (0x0020_01A1, Reason::Converting),
        (0x0020_0509, Reason::Suspended),
        (0x0000_0409, Reason::ClearKey),
        (ON | 0x2, Reason::Unknown),
    ];
    let unread = Fve::Unread(NoReading::Hresult(0x8007_0005_u32 as i32));

    let agrees = [i4(1)];
    let mut vetoes: Vec<Shell> = [0, 2, 3, 4, 5, 6, 7, 8].into_iter().map(i4).collect();
    vetoes.push(Shell::Value {
        hr: 0,
        vt: VT_UI4,
        value: Some(1),
    });
    vetoes.push(Shell::Value {
        hr: 0,
        vt: VT_BSTR,
        value: None,
    });
    let silent = [
        EMPTY,
        Shell::Value {
            hr: 0,
            vt: VT_EMPTY,
            value: None,
        },
        Shell::Failed {
            hr: 0x8000_4005_u32 as i32,
        },
        Shell::WrongKey,
        Shell::TimedOut,
        Shell::NoLetter,
        Shell::Letter,
        Shell::Pending,
        Shell::NotAsked,
        Shell::Panicked,
    ];
    for shell in &agrees {
        assert_eq!(shell.opinion(), Opinion::Agrees, "{shell:?}");
    }
    for shell in &vetoes {
        assert_eq!(shell.opinion(), Opinion::Vetoes, "{shell:?}");
    }
    for shell in &silent {
        assert_eq!(shell.opinion(), Opinion::Silent, "{shell:?}");
    }

    let all: Vec<Shell> = agrees
        .iter()
        .chain(&vetoes)
        .chain(&silent)
        .copied()
        .collect();
    for shell in &all {
        // fveapi confirms: the shell can only veto.
        let expected = if vetoes.contains(shell) {
            Judgement::Refused {
                reason: Reason::Unknown,
                note: Some(Note::ShellVeto),
            }
        } else {
            Judgement::Confirmed
        };
        assert_eq!(fuse(&confirms, shell), expected, "confirms, {shell:?}");
        // fveapi refuses: its class, whatever the shell says; a 1 is logged.
        for (flags, reason) in refusing {
            let fve = Fve::Read {
                flags,
                percent: 50.0,
            };
            let note = (*shell == i4(1)).then_some(Note::ShellDisagrees);
            assert_eq!(
                fuse(&fve, shell),
                Judgement::Refused { reason, note },
                "0x{flags:08X}, {shell:?}"
            );
        }
        // No reading: not confirmed, whatever the shell says.
        assert_eq!(fuse(&unread, shell), Judgement::Unread, "unread, {shell:?}");
        assert_eq!(Judgement::Unread.reason(), Some(Reason::Unknown));
    }
}

// --- decide_volumes -------------------------------------------------------------------------------

#[test]
fn decide_volumes() {
    let v = Place::Volume;
    let c = judged('C', Judgement::Confirmed);

    // An empty list.
    let empty = decide(&[], &[c], Some(v(0)));
    assert!(!empty.confirmed);
    assert_eq!(
        (empty.reason, empty.drive, empty.refused),
        (Some(Reason::Unknown), None, false)
    );

    // Every path on the system volume, confirmed.
    let confirmed = decide(&[both(v(0)), both(v(0))], &[c], Some(v(0)));
    assert!(confirmed.confirmed);
    assert_eq!(
        (confirmed.reason, confirmed.drive, confirmed.refused),
        (None, None, false)
    );
    assert_eq!((confirmed.volumes, confirmed.confirmed_volumes), (1, 1));

    // An unresolved path, as written or as resolved.
    for entry in [
        Entry {
            written: v(0),
            resolved: Place::Unresolved,
        },
        Entry {
            written: Place::Unresolved,
            resolved: v(0),
        },
    ] {
        let unresolved = decide(&[both(v(0)), entry], &[c], Some(v(0)));
        assert!(!unresolved.confirmed);
        assert_eq!(
            (unresolved.reason, unresolved.drive, unresolved.refused),
            (Some(Reason::Unknown), None, false)
        );
    }
    // A UNC path or a remote drive.
    for entry in [
        both(Place::Remote),
        Entry {
            written: v(0),
            resolved: Place::Remote,
        },
    ] {
        let remote = decide(&[both(v(0)), entry], &[c], Some(v(0)));
        assert!(!remote.confirmed);
        assert_eq!(
            (remote.reason, remote.drive, remote.refused),
            (Some(Reason::Unknown), None, true)
        );
    }

    // One refusing volume among confirmed ones.
    let judgements = [
        c,
        judged('E', refused(Reason::Suspended)),
        judged('F', Judgement::Confirmed),
    ];
    let one = decide(
        &[both(v(0)), both(v(1)), both(v(2))],
        &judgements,
        Some(v(0)),
    );
    assert!(!one.confirmed);
    assert_eq!(
        (one.reason, one.drive, one.refused),
        (Some(Reason::Suspended), Some('E'), true)
    );
    assert_eq!((one.volumes, one.confirmed_volumes), (3, 2));

    // The reason from the first volume in list order; within a path, as written first.
    let judgements = [
        c,
        judged('E', refused(Reason::Locked)),
        judged('F', refused(Reason::Off)),
    ];
    let first = decide(&[both(v(2)), both(v(1))], &judgements, Some(v(0)));
    assert_eq!((first.reason, first.drive), (Some(Reason::Off), Some('F')));
    let first = decide(&[both(v(1)), both(v(2))], &judgements, Some(v(0)));
    assert_eq!(
        (first.reason, first.drive),
        (Some(Reason::Locked), Some('E'))
    );
    let first = decide(
        &[Entry {
            written: v(2),
            resolved: v(1),
        }],
        &judgements,
        Some(v(0)),
    );
    assert_eq!((first.reason, first.drive), (Some(Reason::Off), Some('F')));
    // A volume without a reading: unknown, with its letter, and a failure rather than a refusal.
    let unread = decide(
        &[both(v(1))],
        &[c, judged('E', Judgement::Unread)],
        Some(v(0)),
    );
    assert_eq!(
        (unread.reason, unread.drive, unread.refused),
        (Some(Reason::Unknown), Some('E'), false)
    );
    // A shell veto: unknown, a refusal.
    let veto = Judgement::Refused {
        reason: Reason::Unknown,
        note: Some(Note::ShellVeto),
    };
    let vetoed = decide(&[both(v(1))], &[c, judged('E', veto)], Some(v(0)));
    assert_eq!(
        (vetoed.reason, vetoed.drive, vetoed.refused),
        (Some(Reason::Unknown), Some('E'), true)
    );

    // Duplicates collapse by GUID, whatever its case.
    let mut volumes = Volumes::default();
    let a = volumes.place(Located::Volume(volume(0xab)));
    let upper = VolumeName::new(r"\\?\Volume{000000AB-0000-4000-8000-000000000000}\").unwrap();
    let b = volumes.place(Located::Volume(upper));
    let other = volumes.place(Located::Volume(volume(2)));
    assert_eq!((a, b, other), (v(0), v(0), v(1)));
    assert_eq!(volumes.len(), 2);
    assert_eq!(volumes.place(Located::Remote), Place::Remote);
    assert_eq!(volumes.place(Located::Unresolved), Place::Unresolved);
    assert_eq!(volumes.len(), 2);
    let counted = decide(
        &[
            both(v(0)),
            Entry {
                written: v(0),
                resolved: v(1),
            },
            both(v(1)),
        ],
        &[c, judged('E', Judgement::Confirmed)],
        Some(v(0)),
    );
    assert!(counted.confirmed);
    assert_eq!((counted.volumes, counted.confirmed_volumes), (2, 2));

    // The system volume, when a gate volume lies elsewhere: on and off pass; the rest refuse,
    // with the system letter as the drive.
    let e = judged('E', Judgement::Confirmed);
    for system in [Judgement::Confirmed, refused(Reason::Off)] {
        let passes = decide(&[both(v(1))], &[judged('C', system), e], Some(v(0)));
        assert!(passes.confirmed, "{system:?}");
        assert_eq!((passes.volumes, passes.confirmed_volumes), (1, 1));
    }
    let fve_off_shell_on = Judgement::Refused {
        reason: Reason::Off,
        note: Some(Note::ShellDisagrees),
    };
    assert!(
        decide(
            &[both(v(1))],
            &[judged('C', fve_off_shell_on), e],
            Some(v(0))
        )
        .confirmed
    );
    for (system, reason, refusal) in [
        (refused(Reason::Suspended), Reason::Suspended, true),
        (refused(Reason::ClearKey), Reason::ClearKey, true),
        (refused(Reason::Converting), Reason::Converting, true),
        (refused(Reason::Decrypting), Reason::Decrypting, true),
        (refused(Reason::Locked), Reason::Locked, true),
        (veto, Reason::Unknown, true),
        (Judgement::Unread, Reason::Unknown, false),
    ] {
        let refuses = decide(&[both(v(1))], &[judged('C', system), e], Some(v(0)));
        assert!(!refuses.confirmed, "{system:?}");
        assert_eq!(
            (refuses.reason, refuses.drive, refuses.refused),
            (Some(reason), Some('C'), refusal),
            "{system:?}"
        );
        // A gate volume's own refusal comes first.
        let first = decide(
            &[both(v(1))],
            &[judged('C', system), judged('E', refused(Reason::Off))],
            Some(v(0)),
        );
        assert_eq!(
            (first.reason, first.drive),
            (Some(Reason::Off), Some('E')),
            "{system:?}"
        );
    }
    // Every gate volume on the system volume: its own judgement alone.
    let alone = decide(
        &[both(v(0))],
        &[judged('C', refused(Reason::Off))],
        Some(v(0)),
    );
    assert_eq!((alone.reason, alone.drive), (Some(Reason::Off), Some('C')));
    // The system volume unknown: not confirmed.
    for system in [None, Some(Place::Unresolved)] {
        let unknown = decide(&[both(v(1))], &[c, e], system);
        assert!(!unknown.confirmed, "{system:?}");
        assert_eq!(
            (unknown.reason, unknown.drive),
            (Some(Reason::Unknown), None)
        );
    }

    // The crash-report folder's volume, when given (item 7): the last entry, and it gates.
    let mut entries = vec![both(v(0)); 6];
    entries.push(both(v(1)));
    let crash = decide(
        &entries,
        &[c, judged('G', refused(Reason::Converting))],
        Some(v(0)),
    );
    assert_eq!(
        (crash.reason, crash.drive),
        (Some(Reason::Converting), Some('G'))
    );
    assert!(
        decide(
            &entries,
            &[c, judged('G', Judgement::Confirmed)],
            Some(v(0))
        )
        .confirmed
    );
}

// --- gate_paths -----------------------------------------------------------------------------------

/// A platform made of maps, for readings run end to end on real threads.
#[derive(Default)]
struct Fake {
    written: HashMap<PathBuf, Located>,
    resolved: HashMap<PathBuf, Located>,
    letters: Vec<(VolumeName, char)>,
    system: Option<PathBuf>,
    /// fveapi's answers by the name it is given.
    raws: HashMap<String, Raw>,
    shells: HashMap<char, Shell>,
    guid_form: bool,
    load_error: Option<NoReading>,
    names: Mutex<Vec<String>>,
    /// `mount_volume`'s answers for a letter, one per call, before `letters` answers: a letter
    /// that moves to another volume, or goes, during a reading.
    mounts: Mutex<HashMap<char, VecDeque<Option<VolumeName>>>>,
    /// Each letter `mount_volume` was asked for, in order.
    mount_calls: Mutex<Vec<char>>,
    /// Each letter the shell reader was asked to read, in order (shared with each `FakeShell`).
    shell_calls: Arc<Mutex<Vec<char>>>,
    /// Readers that hang until the test drops the sender.
    hang_fve: Option<Arc<Mutex<Receiver<()>>>>,
    hang_shell: Option<Arc<Mutex<Receiver<()>>>>,
    /// The volume a GUID name opens (`volume_named`) where this session defined it as another
    /// device, by the name's `as_str`: any other GUID name opens its own volume (RV-G2-A1).
    opens: HashMap<String, Option<VolumeName>>,
}

impl Fake {
    /// A path on volume `n` (letter `letter`) as written, and on `m` (letter `other`) as resolved.
    fn path(&mut self, path: &Path, written: u32, resolved: u32) {
        self.written
            .insert(path.to_owned(), Located::Volume(volume(written)));
        self.resolved
            .insert(path.to_owned(), Located::Volume(volume(resolved)));
    }

    /// Volume `n` with drive letter `letter`, whose fveapi reading is `flags`.
    fn volume(&mut self, n: u32, letter: char, flags: u32) {
        self.letters.push((volume(n), letter));
        let percent = if flags & 0x8 != 0 { 100.0 } else { 0.0 };
        self.raws
            .insert(format!(r"\\.\{letter}:"), answered(flags, percent).raw(0));
        self.raws.insert(
            volume(n).device().to_owned(),
            answered(flags, percent).raw(0),
        );
    }
}

impl FveCall for Fake {
    fn mount_volume(&self, letter: char) -> Option<VolumeName> {
        self.mount_calls.lock().unwrap().push(letter);
        if let Some(answer) = self
            .mounts
            .lock()
            .unwrap()
            .get_mut(&letter)
            .and_then(VecDeque::pop_front)
        {
            return answer;
        }
        self.letters
            .iter()
            .find(|(_, mounted)| *mounted == letter)
            .map(|(volume, _)| volume.clone())
    }

    fn volume_named(&self, volume: &VolumeName) -> Option<VolumeName> {
        self.opens
            .get(volume.as_str())
            .cloned()
            .unwrap_or_else(|| Some(volume.clone()))
    }

    fn call(&self, name: &str) -> Result<Raw, NoReading> {
        if let Some(hang) = &self.hang_fve {
            let _ = hang.lock().unwrap().recv();
        }
        self.names.lock().unwrap().push(name.to_owned());
        Ok(self
            .raws
            .get(name)
            .copied()
            .unwrap_or_else(|| answered(0, 0.0).raw(0x8000_4005_u32 as i32)))
    }
}

struct FakeShell {
    shells: HashMap<char, Shell>,
    hang: Option<Arc<Mutex<Receiver<()>>>>,
    calls: Arc<Mutex<Vec<char>>>,
}

impl ShellRead for FakeShell {
    fn read(&mut self, letter: char) -> Shell {
        self.calls.lock().unwrap().push(letter);
        if let Some(hang) = &self.hang {
            let _ = hang.lock().unwrap().recv();
        }
        self.shells.get(&letter).copied().unwrap_or(EMPTY)
    }
}

impl Platform for Fake {
    type Shell = FakeShell;

    fn load(&self) -> Result<(), NoReading> {
        self.load_error.map_or(Ok(()), Err)
    }

    fn system_dir(&self) -> Option<PathBuf> {
        self.system.clone()
    }

    fn written(&self, path: &Path) -> Located {
        self.written
            .get(path)
            .cloned()
            .unwrap_or(Located::Unresolved)
    }

    fn resolved(&self, path: &Path, _create: bool) -> Located {
        self.resolved
            .get(path)
            .cloned()
            .unwrap_or(Located::Unresolved)
    }

    fn letter(&self, volume: &VolumeName) -> Option<char> {
        self.letters
            .iter()
            .find(|(mounted, _)| mounted == volume)
            .map(|(_, letter)| *letter)
    }

    fn guid_form(&self) -> bool {
        self.guid_form
    }

    fn shell(&self) -> FakeShell {
        FakeShell {
            shells: self.shells.clone(),
            hang: self.hang_shell.clone(),
            calls: Arc::clone(&self.shell_calls),
        }
    }
}

fn places() -> Places {
    let local = PathBuf::from(r"C:\Users\member\AppData\Local");
    let app = local.join("app.uniiverse.desktop");
    Places {
        app: app.clone(),
        cache: app.clone(),
        temp: local.join("Temp"),
        local_app_data: Some(local),
        package_family: Some("UNIIVERSE.Desktop_0a1b2c3d4e5f6".into()),
        web_folder: Some(app.join("webview").join("w1")),
        crash_reports: None,
    }
}

#[test]
fn gate_paths() {
    let places = places();
    let local = places.local_app_data.clone().unwrap();
    let app = places.app.clone();
    let list = super::gate_paths(&places);
    assert_eq!(
        list,
        vec![
            (Item::App, app.clone()),
            (Item::Webview, app.join("webview")),
            (Item::ImageCache, app.join(crate::images::store::FOLDER)),
            (Item::Temp, local.join("Temp")),
            (
                Item::LocalCache,
                local
                    .join("Packages")
                    .join("UNIIVERSE.Desktop_0a1b2c3d4e5f6")
                    .join("LocalCache"),
            ),
            (Item::WebFolder, app.join("webview").join("w1")),
        ]
    );
    assert_eq!(crate::images::store::FOLDER, "image-cache");
    // Not packaged: no LocalCache. No web folder chosen yet: no item 6.
    let unpackaged = Places {
        package_family: None,
        web_folder: None,
        ..places.clone()
    };
    let items: Vec<Item> = super::gate_paths(&unpackaged)
        .into_iter()
        .map(|(item, _)| item)
        .collect();
    assert_eq!(
        items,
        [Item::App, Item::Webview, Item::ImageCache, Item::Temp]
    );
    // The crash-report folder, when given: item 7, last.
    let crash = PathBuf::from(r"D:\reports");
    let with_crash = Places {
        crash_reports: Some(crash.clone()),
        ..places.clone()
    };
    assert_eq!(
        super::gate_paths(&with_crash).last(),
        Some(&(Item::CrashReports, crash))
    );

    // Each path as written and as resolved: every one of the twelve volumes gates. Path k lies on
    // volume 2k+1 as written and 2k+2 as resolved; the system folder on volume 100 (C:).
    let mut fake = Fake::default();
    let system = PathBuf::from(r"C:\Windows\System32");
    fake.system = Some(system.clone());
    fake.written.insert(system, Located::Volume(volume(100)));
    fake.volume(100, 'C', ON);
    let letters = ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];
    for (k, (_, path)) in list.iter().enumerate() {
        let k = u32::try_from(k).unwrap();
        fake.path(path, 2 * k + 1, 2 * k + 2);
    }
    let request = Request::gate(list.clone());
    let resolution = resolve(&fake, &request);
    assert_eq!(resolution.gate.len(), 6);
    for (k, entry) in resolution.gate.iter().enumerate() {
        assert_eq!(entry.written, Place::Volume(2 * k), "item {k}");
        assert_eq!(entry.resolved, Place::Volume(2 * k + 1), "item {k}");
    }
    assert_eq!(resolution.system, Some(Place::Volume(12)));
    let all_confirmed: Vec<Judged> = (0..13)
        .map(|at| Judged {
            letter: Some(if at == 12 { 'C' } else { letters[at] }),
            judgement: Judgement::Confirmed,
        })
        .collect();
    let confirmed = decide(&resolution.gate, &all_confirmed, resolution.system);
    assert!(confirmed.confirmed);
    assert_eq!((confirmed.volumes, confirmed.confirmed_volumes), (12, 12));
    for refusing in 0..12 {
        let mut judgements = all_confirmed.clone();
        judgements[refusing].judgement = refused(Reason::Suspended);
        let decision = decide(&resolution.gate, &judgements, resolution.system);
        assert!(!decision.confirmed, "volume {refusing}");
        assert_eq!(decision.drive, Some(letters[refusing]), "volume {refusing}");
    }
}

// --- start_limit --------------------------------------------------------------------------------

/// A reader's messages on a simulated clock: each arrives at its time, and a wait that ends before
/// the next one's time ends at its deadline.
struct Script<T>(VecDeque<(Duration, T)>);

impl<T> Inbox<T> for Script<T> {
    fn next_by(&mut self, deadline: Duration) -> Next<T> {
        match self.0.front() {
            Some((at, _)) if *at <= deadline => {
                let (at, message) = self.0.pop_front().unwrap();
                Next::Got(message, at)
            }
            _ => Next::Timeout(deadline),
        }
    }
}

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

/// One gate path on volume E:, which is also the system volume.
fn one_volume() -> Resolution {
    let mut volumes = Volumes::default();
    let place = volumes.place(Located::Volume(volume(1)));
    Resolution {
        volumes,
        letters: vec![Some('E')],
        gate: vec![both(place)],
        profile: Vec::new(),
        system: Some(place),
        residual: Vec::new(),
    }
}

fn fve_on() -> FveMsg {
    let raw = answered(ON, 100.0).raw(0);
    FveMsg::Done(
        Some(vec![FveOutcome {
            raw: Some(raw),
            fve: accept(&raw),
            guid_form: false,
        }]),
        true,
    )
}

fn shell_says(shell: Shell) -> ShellMsg {
    ShellMsg::Done(Some(vec![shell]))
}

fn waiter(
    limits: Limits,
    fve: Vec<(Duration, FveMsg)>,
    shell: Vec<(Duration, ShellMsg)>,
) -> Waiter<Script<FveMsg>, Script<ShellMsg>> {
    Waiter::new(limits, Script(fve.into()), Script(shell.into()))
}

#[test]
fn start_limit() {
    // fveapi never answers: not confirmed at 2 s, the reading's end.
    let mut never = waiter(
        Limits::START,
        vec![(ms(1), FveMsg::Resolved(one_volume()))],
        vec![(ms(100), shell_says(i4(1)))],
    );
    let mode = never.mode();
    assert_eq!(never.now, ms(2000));
    assert!(!mode.decision.confirmed);
    assert_eq!(
        (mode.decision.reason, mode.decision.drive),
        (Some(Reason::Unknown), Some('E'))
    );
    assert!(mode.full);
    assert_eq!(mode.volumes[0].fve.fve, Fve::Unread(NoReading::TimedOut));
    assert_eq!(mode.waited_ms, 2000);
    // Nothing is left to wait for.
    let full = never.complete();
    assert_eq!(never.now, ms(2000));
    assert!(!full.decision.confirmed);
    assert!(!changed(&mode, &full));

    // fveapi past its limit: dropped, even though it would confirm.
    let mut late = waiter(
        Limits::START,
        vec![
            (ms(1), FveMsg::Resolved(one_volume())),
            (ms(2500), fve_on()),
        ],
        vec![(ms(2600), shell_says(i4(1)))],
    );
    let mode = late.mode();
    assert!(!mode.decision.confirmed);
    assert_eq!(late.complete().decision.reason, Some(Reason::Unknown));

    // fveapi at 100 ms; the shell vetoes at 400 ms, later than 250 ms after fveapi: no say in the
    // mode, which waited until 350 ms. Its answer within 5 s completes the reading, and the veto
    // sets `changed` there, before the first write (every write needs a full reading).
    let mut slow = waiter(
        Limits::START,
        vec![(ms(1), FveMsg::Resolved(one_volume())), (ms(100), fve_on())],
        vec![(ms(400), shell_says(i4(2)))],
    );
    let mode = slow.mode();
    assert_eq!(slow.now, ms(350));
    assert!(mode.decision.confirmed);
    assert!(!mode.full);
    assert_eq!(mode.volumes[0].shell, Shell::Pending);
    assert_eq!(mode.fve_ms, Some(100));
    assert_eq!(mode.shell_ms, None);
    let full = slow.complete();
    assert_eq!(slow.now, ms(400));
    assert!(full.full);
    assert!(!full.decision.confirmed);
    assert_eq!(
        full.volumes[0].judgement,
        Judgement::Refused {
            reason: Reason::Unknown,
            note: Some(Note::ShellVeto)
        }
    );
    assert!(full.decision.refused);
    assert!(changed(&mode, &full));

    // The shell within 250 ms of fveapi: its veto counts in the mode.
    let mut quick = waiter(
        Limits::START,
        vec![(ms(1), FveMsg::Resolved(one_volume())), (ms(100), fve_on())],
        vec![(ms(300), shell_says(i4(2)))],
    );
    let mode = quick.mode();
    assert_eq!(quick.now, ms(300));
    assert!(mode.full);
    assert!(!mode.decision.confirmed);
    assert_eq!(mode.decision.reason, Some(Reason::Unknown));
    // ... and its agreement: confirmed, a full reading.
    let mut agrees = waiter(
        Limits::START,
        vec![(ms(1), FveMsg::Resolved(one_volume())), (ms(100), fve_on())],
        vec![(ms(120), shell_says(i4(1)))],
    );
    let mode = agrees.mode();
    assert!(mode.decision.confirmed && mode.full);

    // A shell answer past its 5 s limit is dropped: the full reading holds fveapi's confirmation,
    // with no opinion from the shell, and nothing changes.
    let mut dropped = waiter(
        Limits::START,
        vec![(ms(1), FveMsg::Resolved(one_volume())), (ms(100), fve_on())],
        vec![(ms(6000), shell_says(i4(2)))],
    );
    let mode = dropped.mode();
    assert!(mode.decision.confirmed);
    let full = dropped.complete();
    assert_eq!(dropped.now, ms(5000));
    assert!(full.full && full.decision.confirmed);
    assert_eq!(full.volumes[0].shell, Shell::TimedOut);
    assert!(!changed(&mode, &full));

    // Later readings: 5 s for each reader, from the reading's start.
    let mut later = waiter(
        Limits::LATER,
        vec![
            (ms(1), FveMsg::Resolved(one_volume())),
            (ms(3000), fve_on()),
        ],
        vec![(ms(4900), shell_says(i4(2)))],
    );
    let full = later.complete();
    assert_eq!(later.now, ms(4900));
    assert!(full.full);
    assert!(!full.decision.confirmed);
    let mut later = waiter(
        Limits::LATER,
        vec![
            (ms(1), FveMsg::Resolved(one_volume())),
            (ms(5001), fve_on()),
        ],
        Vec::new(),
    );
    assert!(!later.complete().decision.confirmed);
}

// --- Readings end to end, on real threads -----------------------------------------------------

/// Two gate paths, on E: and F:, and the system folder on C:.
fn two_volumes(e_flags: u32, f_flags: u32, c_flags: u32) -> (Fake, Request) {
    let mut fake = Fake::default();
    let system = PathBuf::from(r"C:\Windows\System32");
    fake.system = Some(system.clone());
    fake.written.insert(system, Located::Volume(volume(3)));
    fake.volume(1, 'E', e_flags);
    fake.volume(2, 'F', f_flags);
    fake.volume(3, 'C', c_flags);
    let app = PathBuf::from(r"E:\app");
    let temp = PathBuf::from(r"F:\temp");
    fake.path(&app, 1, 1);
    fake.path(&temp, 2, 2);
    let request = Request {
        gate: vec![app, temp],
        ..Request::default()
    };
    (fake, request)
}

#[test]
fn read_through_both_readers() {
    let (fake, request) = two_volumes(ON, 0x0120_1109, 0x0000_4004);
    let reader = Protection::new(fake);
    let reading = reader.read(request.clone());
    assert!(reading.full);
    assert!(reading.decision.confirmed, "{}", describe(&reading));
    assert!(reading.module_checked);
    assert_eq!(
        (reading.decision.volumes, reading.decision.confirmed_volumes),
        (2, 2)
    );
    let letters: Vec<Option<char>> = reading.volumes.iter().map(|volume| volume.letter).collect();
    assert_eq!(letters, [Some('E'), Some('F'), Some('C')]);
    assert!(reading.volumes[2].system && !reading.volumes[2].gate);
    assert_eq!(reading.volumes[2].judgement, refused(Reason::Off));
    // The start's mode, then its full reading.
    let mut pending = reader.start(request);
    let mode = pending.mode();
    assert!(mode.decision.confirmed);
    assert!(pending.complete().decision.confirmed);

    // A suspended F: refuses, with its letter; the log line names letters, classes and flags only.
    let (fake, request) = two_volumes(ON, 0x0120_0509, 0x0000_4004);
    let reading = Protection::new(fake).read(request);
    assert!(!reading.decision.confirmed);
    assert_eq!(
        (
            reading.decision.reason,
            reading.decision.drive,
            reading.decision.refused
        ),
        (Some(Reason::Suspended), Some('F'), true)
    );
    let line = describe(&reading);
    assert!(
        line.contains("not confirmed (suspended, drive F:)"),
        "{line}"
    );
    assert!(
        line.contains("F: (gate) suspended: fveapi 0x01200509"),
        "{line}"
    );
    assert!(!line.contains("Volume") && !line.contains(r"\"), "{line}");

    // The shell's veto on E:, its 1 beside F:'s refusal.
    let (mut fake, request) = two_volumes(ON, 0x0000_0004, 0x0000_4004);
    fake.shells.insert('E', i4(5));
    fake.shells.insert('F', i4(1));
    let reading = Protection::new(fake).read(request);
    assert_eq!(
        reading.volumes[0].judgement,
        Judgement::Refused {
            reason: Reason::Unknown,
            note: Some(Note::ShellVeto)
        }
    );
    assert_eq!(
        reading.volumes[1].judgement,
        Judgement::Refused {
            reason: Reason::Off,
            note: Some(Note::ShellDisagrees)
        }
    );
    assert_eq!(
        (reading.decision.reason, reading.decision.drive),
        (Some(Reason::Unknown), Some('E'))
    );
    assert!(describe(&reading).contains("shellVeto"));

    // The system volume suspended: refuses with C:, though both gate volumes confirm.
    let (fake, request) = two_volumes(ON, ON, 0x0020_0509);
    let reading = Protection::new(fake).read(request);
    assert_eq!(
        (reading.decision.reason, reading.decision.drive),
        (Some(Reason::Suspended), Some('C'))
    );
}

#[test]
fn read_without_fveapi_confirms_nothing() {
    for error in [
        NoReading::NotLoaded,
        NoReading::ModulePath,
        NoReading::NoExport,
    ] {
        let (mut fake, request) = two_volumes(ON, ON, ON);
        fake.load_error = Some(error);
        let reading = Protection::new(fake).read(request);
        assert!(reading.full);
        assert!(!reading.decision.confirmed);
        assert!(!reading.module_checked);
        assert_eq!(
            (reading.decision.reason, reading.decision.drive),
            (Some(Reason::Unknown), Some('E'))
        );
        for volume in &reading.volumes {
            assert_eq!(volume.fve.fve, Fve::Unread(error));
            // No shell thread without fveapi: nothing to veto.
            assert_eq!(volume.shell, Shell::NotAsked);
        }
    }
}

#[test]
fn guid_form_through_the_reading() {
    let (mut fake, request) = two_volumes(ON, ON, 0x4);
    fake.guid_form = true;
    let reader = Protection::new(fake);
    let reading = reader.read(request);
    assert!(reading.decision.confirmed);
    assert!(reading.volumes.iter().all(|volume| volume.fve.guid_form));
    let names = reader.platform.names.lock().unwrap().clone();
    assert_eq!(names.len(), 3);
    assert!(
        names.iter().all(|name| name.starts_with(r"\\?\Volume{")),
        "{}",
        names.len()
    );
}

#[test]
fn guid_name_redefined_through_the_reading() {
    // E: holds the app and reads off; F: holds TEMP and is fully on. This session defines E:'s GUID
    // name as F:'s device (RV-G2-A1): fveapi, given E:'s own GUID name, reads F:. Read end to end
    // with the shipping readers' form, E: gives no reading, and the gate does not confirm.
    let (mut fake, request) = two_volumes(0x0000_4004, ON, 0x4);
    fake.guid_form = GUID_FORM;
    fake.raws
        .insert(volume(1).device().to_owned(), answered(ON, 100.0).raw(0));
    fake.opens
        .insert(volume(1).as_str().to_owned(), Some(volume(2)));
    let reader = Protection::new(fake);
    let reading = reader.read(request);
    let e = &reading.volumes[0];
    assert_eq!(e.letter, Some('E'));
    assert_eq!(
        e.fve.fve,
        Fve::Unread(NoReading::Name),
        "{}",
        describe(&reading)
    );
    assert!(
        !reading.decision.confirmed,
        "E: is not confirmed through a GUID name this session redefined"
    );
    assert_eq!(
        (reading.decision.reason, reading.decision.drive),
        (Some(Reason::Unknown), Some('E'))
    );
    assert!(
        !reader
            .platform
            .names
            .lock()
            .unwrap()
            .iter()
            .any(|name| name == volume(1).device()),
        "fveapi was not given E:'s GUID name"
    );
    // F:'s own name still reads F:.
    assert_eq!(reading.volumes[1].judgement, Judgement::Confirmed);
}

/// The shell's letter, checked just before and just after its reading (§1.8), on the shipping
/// path: in the GUID form (`GUID_FORM`) fveapi reads each volume by its GUID and never asks for
/// the letter, so these two checks alone keep the shell's answer to the volume (RV-G1-2). Reads
/// E:, F: and C:, with `mounts` as `mount_volume`'s first answers for E: and the shell's 2 for E:,
/// which would veto E:'s confirmed fveapi reading if it were E:'s. Whatever the letter does, E:
/// stays confirmed: fveapi read it by its GUID, and the shell's answer is not its.
fn read_as_e_moves(mounts: Vec<Option<VolumeName>>) -> Protection<Fake> {
    let (mut fake, request) = two_volumes(ON, ON, 0x4);
    fake.guid_form = GUID_FORM;
    fake.shells.insert('E', i4(2));
    fake.mounts
        .lock()
        .unwrap()
        .insert('E', VecDeque::from(mounts));
    let reader = Protection::new(fake);
    let reading = reader.read(request);
    assert!(
        reading.volumes.iter().all(|volume| volume.fve.guid_form),
        "GUID_FORM: fveapi reads each volume by its GUID"
    );
    let names = reader.platform.names.lock().unwrap().clone();
    assert!(
        names.iter().any(|name| name == volume(1).device()),
        "{}",
        names.len()
    );
    let e = &reading.volumes[0];
    assert_eq!(
        (e.letter, e.shell, e.judgement),
        (Some('E'), Shell::Letter, Judgement::Confirmed)
    );
    assert!(reading.decision.confirmed);
    assert!(!describe(&reading).contains("shellVeto"));
    reader
}

/// How many times `letter` is in `calls`.
fn asked(calls: &Mutex<Vec<char>>, letter: char) -> usize {
    calls
        .lock()
        .unwrap()
        .iter()
        .filter(|&&asked| asked == letter)
        .count()
}

/// E: names volume 1 just before the shell's reading, and volume 2 just after it: the 2 the shell
/// read is volume 2's, and vetoes nothing of E:'s.
#[test]
fn shell_letter_checked_after_its_reading() {
    let reader = read_as_e_moves(vec![Some(volume(1)), Some(volume(2))]);
    assert_eq!(asked(&reader.platform.mount_calls, 'E'), 2);
    assert_eq!(asked(&reader.platform.shell_calls, 'E'), 1);
}

/// E: names no volume just before the shell's reading: the shell is never asked for it.
#[test]
fn shell_letter_checked_before_its_reading() {
    let reader = read_as_e_moves(vec![None]);
    assert_eq!(asked(&reader.platform.shell_calls, 'E'), 0);
    assert_eq!(asked(&reader.platform.mount_calls, 'E'), 1);
}

/// E: names another volume just before the shell's reading (and E:'s own just after it): the
/// shell is never asked for it, so the other volume's 2 is never taken for E:'s (RV-G1-R2). A check
/// before that refused only a letter naming no volume would read it, and veto E:.
#[test]
fn shell_letter_names_another_volume_before_its_reading() {
    let reader = read_as_e_moves(vec![Some(volume(2)), Some(volume(1))]);
    assert_eq!(asked(&reader.platform.shell_calls, 'E'), 0);
    assert_eq!(asked(&reader.platform.mount_calls, 'E'), 1);
}

/// E: names no volume just after the shell's reading, as while it is being moved or removed: the
/// reading is not E:'s (RV-G1-R2). A check after that refused only a letter naming another volume
/// would keep it, and veto E:.
#[test]
fn shell_letter_names_no_volume_after_its_reading() {
    let reader = read_as_e_moves(vec![Some(volume(1)), None]);
    assert_eq!(asked(&reader.platform.shell_calls, 'E'), 1);
    assert_eq!(asked(&reader.platform.mount_calls, 'E'), 2);
}

#[test]
fn read_never_blocks_past_its_limit() {
    let limits = Limits {
        fve: ms(300),
        shell_after_fve: Some(ms(50)),
        shell: ms(400),
    };
    // fveapi hangs: no reading at its limit, and the reader returns there.
    let (release_fve, hang) = mpsc::channel::<()>();
    let (mut fake, request) = two_volumes(ON, ON, ON);
    fake.hang_fve = Some(Arc::new(Mutex::new(hang)));
    let reader = Protection::new(fake);
    let started = Instant::now();
    let reading = reader.begin(request.clone(), limits).complete();
    let took = started.elapsed();
    assert!(took >= ms(300) && took < ms(2000), "{took:?}");
    assert!(!reading.decision.confirmed);
    assert_eq!(
        (reading.decision.reason, reading.decision.drive),
        (Some(Reason::Unknown), Some('E'))
    );
    assert_eq!(reading.volumes.len(), 3);
    assert!(reading
        .volumes
        .iter()
        .all(|volume| volume.fve.fve == Fve::Unread(NoReading::TimedOut)));
    // Abandoned readers are bounded: past the bound, a reading starts no new fveapi thread.
    for _ in 0..MAX_THREADS {
        let _ = reader.begin(request.clone(), limits).complete();
    }
    let bounded = Instant::now();
    let reading = reader.begin(request.clone(), limits).complete();
    assert!(bounded.elapsed() < ms(300), "{:?}", bounded.elapsed());
    assert!(!reading.decision.confirmed);
    drop(release_fve);

    // The shell hangs: no opinion at its limit; fveapi's reading stands.
    let (release_shell, hang) = mpsc::channel::<()>();
    let (mut fake, request) = two_volumes(ON, ON, ON);
    fake.hang_shell = Some(Arc::new(Mutex::new(hang)));
    let reader = Protection::new(fake);
    let started = Instant::now();
    let mut pending = reader.begin(request, limits);
    let mode = pending.mode();
    assert!(mode.decision.confirmed);
    assert!(!mode.full);
    let full = pending.complete();
    let took = started.elapsed();
    assert!(took >= ms(400) && took < ms(2000), "{took:?}");
    assert!(full.full && full.decision.confirmed);
    assert!(full
        .volumes
        .iter()
        .all(|volume| volume.shell == Shell::TimedOut));
    assert!(!changed(&mode, &full));
    drop(release_shell);
}

#[test]
fn profile_and_residual_places() {
    let (mut fake, mut request) = two_volumes(ON, ON, 0x0000_4004);
    // The profile on C: (off): read, never gating.
    let profile = PathBuf::from(r"C:\Users\member\AppData\Local");
    fake.path(&profile, 3, 3);
    request.profile = vec![profile];
    // The paging file on F: (confirmed), a dump file on C: (off), one unreadable value.
    let paging = PathBuf::from(r"F:\pagefile.sys");
    let dump = PathBuf::from(r"C:\Windows\MEMORY.DMP");
    fake.written
        .insert(paging.clone(), Located::Volume(volume(2)));
    fake.written
        .insert(dump.clone(), Located::Volume(volume(3)));
    request.residual = vec![
        ResidualPlace {
            kind: ResidualKind::PagingFile,
            path: Some(paging),
        },
        ResidualPlace {
            kind: ResidualKind::CrashDump,
            path: Some(dump),
        },
        ResidualPlace {
            kind: ResidualKind::Hibernation,
            path: None,
        },
    ];
    let reading = Protection::new(fake).read(request);
    assert!(reading.decision.confirmed);
    assert_eq!(reading.profile_confirmed, Some(false));
    assert_eq!(
        reading.residual,
        [
            Residual {
                kind: ResidualKind::CrashDump,
                drive: Some('C')
            },
            Residual {
                kind: ResidualKind::Hibernation,
                drive: None
            },
        ]
    );
    assert!(describe(&reading).contains("residual crashDump on C:"));
}

#[test]
fn residual_rules() {
    let read =
        |entries: &[&str]| Value::Read(entries.iter().map(|entry| entry.to_string()).collect());
    let paths = |places: Vec<ResidualPlace>| -> Vec<Option<PathBuf>> {
        places.into_iter().map(|place| place.path).collect()
    };
    // Paging files: those in use first, then the configured ones.
    assert_eq!(
        page_file_path(r"\??\D:\pagefile.sys"),
        Some(PathBuf::from(r"D:\pagefile.sys"))
    );
    assert_eq!(
        page_file_path(r"C:\pagefile.sys 1024 4096"),
        Some(PathBuf::from(r"C:\pagefile.sys"))
    );
    assert_eq!(page_file_path(r"?:\pagefile.sys"), None);
    assert_eq!(page_file_path(""), None);
    assert_eq!(
        paths(page_files(
            read(&[r"\??\D:\pagefile.sys"]),
            read(&[r"?:\pagefile.sys"])
        )),
        [Some(PathBuf::from(r"D:\pagefile.sys"))]
    );
    assert_eq!(
        paths(page_files(Value::Absent, read(&[r"?:\pagefile.sys"]))),
        [None]
    );
    assert_eq!(
        paths(page_files(read(&[""]), read(&[r"C:\pagefile.sys 0 0"]))),
        [Some(PathBuf::from(r"C:\pagefile.sys"))]
    );
    assert!(page_files(read(&[]), read(&[])).is_empty());
    assert!(page_files(Value::Absent, Value::Absent).is_empty());
    assert_eq!(paths(page_files(Value::Unreadable, Value::Absent)), [None]);

    // Expansion.
    let lookup = |name: &str| match name.to_ascii_lowercase().as_str() {
        "systemroot" => Some(r"C:\Windows".to_owned()),
        "localappdata" => Some(r"C:\Users\member\AppData\Local".to_owned()),
        _ => None,
    };
    assert_eq!(
        expand(r"%SystemRoot%\MEMORY.DMP", lookup).as_deref(),
        Some(r"C:\Windows\MEMORY.DMP")
    );
    assert_eq!(expand(r"D:\dumps", lookup).as_deref(), Some(r"D:\dumps"));
    assert_eq!(expand(r"%Unknown%\x", lookup), None);
    assert_eq!(expand(r"%SystemRoot\x", lookup), None);

    // Hibernation.
    let file = Some(PathBuf::from(r"C:\hiberfil.sys"));
    assert_eq!(
        paths(hibernation_places(
            Value::Read(1),
            Value::Read(false),
            file.clone()
        )),
        vec![file.clone()]
    );
    assert_eq!(
        paths(hibernation_places(
            Value::Absent,
            Value::Read(true),
            file.clone()
        )),
        vec![file.clone()]
    );
    assert!(hibernation_places(Value::Absent, Value::Read(false), file.clone()).is_empty());
    assert!(hibernation_places(Value::Read(0), Value::Read(false), file.clone()).is_empty());
    assert_eq!(
        paths(hibernation_places(
            Value::Unreadable,
            Value::Unreadable,
            file
        )),
        [None]
    );

    // Kernel dumps.
    let values = || {
        [
            Value::Read(r"%SystemRoot%\MEMORY.DMP".to_owned()),
            Value::Read(r"%SystemRoot%\Minidump".to_owned()),
            Value::Absent,
        ]
    };
    assert_eq!(
        paths(crash_control_places(Value::Read(7), values(), lookup)),
        [
            Some(PathBuf::from(r"C:\Windows\MEMORY.DMP")),
            Some(PathBuf::from(r"C:\Windows\Minidump"))
        ]
    );
    assert!(crash_control_places(Value::Read(0), values(), lookup).is_empty());
    assert_eq!(
        paths(crash_control_places(Value::Unreadable, values(), lookup)),
        [None]
    );
    assert_eq!(
        paths(crash_control_places(
            Value::Read(1),
            [
                Value::Unreadable,
                Value::Absent,
                Value::Read(r"E:\dedicated.sys".to_owned())
            ],
            lookup
        )),
        [None, Some(PathBuf::from(r"E:\dedicated.sys"))]
    );

    // Local dumps: the key's folder, its default, and the two programs' overrides.
    let default = Some(PathBuf::from(r"C:\Users\member\AppData\Local\CrashDumps"));
    assert!(local_dumps_places(
        Value::Absent,
        Value::Absent,
        [Value::Absent, Value::Absent],
        default.clone(),
        lookup
    )
    .is_empty());
    assert_eq!(
        paths(local_dumps_places(
            Value::Read(()),
            Value::Absent,
            [Value::Absent, Value::Absent],
            default.clone(),
            lookup
        )),
        vec![default.clone()]
    );
    assert_eq!(
        paths(local_dumps_places(
            Value::Read(()),
            Value::Read(r"D:\dumps".to_owned()),
            [Value::Read(r"%LOCALAPPDATA%\app".to_owned()), Value::Absent],
            default.clone(),
            lookup
        )),
        [
            Some(PathBuf::from(r"C:\Users\member\AppData\Local\app")),
            Some(PathBuf::from(r"D:\dumps"))
        ]
    );
    assert_eq!(
        paths(local_dumps_places(
            Value::Unreadable,
            Value::Absent,
            [Value::Absent, Value::Absent],
            default,
            lookup
        )),
        [None]
    );
}

#[test]
fn harden_dll_search_is_kept_for_the_log() {
    // On Windows the call restricts the test process's own DLL search; elsewhere it does nothing.
    let hardened = harden_dll_search();
    assert_eq!(hardened, cfg!(windows));
    assert_eq!(dll_search_hardened(), hardened);
}
