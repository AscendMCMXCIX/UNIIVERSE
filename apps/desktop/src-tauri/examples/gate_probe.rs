//! gate_probe (PLAN-phase8 8aa; encryption-gate.md §7.5): runs the shipping protection reader
//! (src/protection.rs) on the drive letters it is given, as the by-hand BitLocker probe
//! (apps/desktop/scripts/bitlocker-probe.ps1) runs it in each of BitLocker's states and as each of
//! its readers: an administrator, an unelevated administrator account, and a standard user.
//!
//! For each drive it prints one JSON line: the volume's class, the shell's note if any, fveapi's
//! answer (the structure checks' verdict, the flags in hex, the converted percentage, the HRESULT,
//! the header after the call, the tail, the name's form), the shell's VARTYPE and value, the gate's
//! decision for that drive alone, and fveapi read through both forms of the volume's name side by
//! side. It prints no names, no paths beyond drive letters, and no volume GUIDs.
//!
//! Usage: `gate_probe Q [C D …]`. Exits 0 once every drive has been read, whatever its class; 2 on a
//! wrong argument, or off Windows.
//!
//! `gate_probe --app <folder>` reads instead the gate list the app's start reads for its folder
//! (src/protection.rs, gate_paths: the folder, its `webview` and `image-cache` folders, and `%TEMP%`
//! as this process has it), with the start's own reader, and prints one JSON line: `copy`, "disk"
//! when the gate confirms and "memory" when not, the reason and drive letter of the first volume
//! not confirmed, the volumes' counts, and the reading's own flags. The native check's disk pass
//! (PLAN-phase8 8c, K18) reads it, with `TEMP` as the app's launches have it, until the app's own
//! status says it (8ab). It prints no path.
//!
//! `gate_probe --start <folder> <executable>` times the start's own reading instead (PLAN-phase8
//! 8w, ADR 0022's third measurement: the gate's time at start, against K17's limits): the request
//! the app's start makes for its folder (src/web_folder.rs, begin_reading and request_for: the gate
//! list, the profile's folders, and the residual places for the app's executable, by its file name),
//! begun with the start's limits (`Limits::START`), and its mode awaited as the start awaits it; in
//! a Disk start, the window's folder's own reading (web_folder_confirmed, a second mode before the
//! web view is made; here over the `webview` folder the start's folder lies in); then the full
//! reading. It prints one JSON line: `copy`, how long the mode waited (`waitedMs`), when fveapi and
//! the shell had answered (`fveMs`, `shellMs`, null for one that had not), `webFolderMs` (the second
//! reading's wait, null in a Memory start), and the full reading's own (`full`). It prints no path.

fn main() {
    #[cfg(windows)]
    std::process::exit(probe::run(std::env::args().skip(1).collect()));
    #[cfg(not(windows))]
    {
        eprintln!("gate_probe: Windows only");
        std::process::exit(2);
    }
}

#[cfg(windows)]
mod probe {
    use std::path::PathBuf;

    use serde_json::{json, Value};
    use uniiverse_desktop::protection::{
        self, compare_forms, Fve, FveOutcome, Item, Judgement, Protection, Reading, Request, Shell,
        Windows,
    };
    use uniiverse_desktop::web_folder::WEB_ROOT;

    const USAGE: &str = "gate_probe: give one drive letter for each argument, such as Q or Q:, \
         or --app <folder>, or --start <folder> <executable>";

    fn hex(value: i32) -> String {
        format!("0x{:08X}", value.cast_unsigned())
    }

    fn fve_json(outcome: &FveOutcome) -> Value {
        let raw = outcome.raw;
        json!({
            "check": match outcome.fve {
                Fve::Read { .. } => "accepted",
                Fve::Unread(reason) => reason.name(),
            },
            "flags": raw.map(|raw| format!("0x{:08X}", raw.flags)),
            // A NaN (the sentinel left in place) has no JSON form: null.
            "percent": raw.map(|raw| raw.percent).filter(|percent| percent.is_finite()),
            "hr": raw.map(|raw| hex(raw.hr)),
            "header": raw.map(|raw| json!({ "size": raw.size, "version": raw.version })),
            "tail": raw.map(|raw| raw.tail_intact),
            "form": if outcome.guid_form { "guid" } else { "letter" },
        })
    }

    fn shell_json(shell: &Shell) -> Value {
        match *shell {
            Shell::Value { hr, vt, value } => {
                json!({ "state": shell.name(), "vt": vt, "value": value, "hr": hex(hr) })
            }
            Shell::Failed { hr } => json!({ "state": shell.name(), "hr": hex(hr) }),
            other => json!({ "state": other.name() }),
        }
    }

    fn letter(argument: &str) -> Option<char> {
        match argument.trim_end_matches(['\\', ':']).as_bytes() {
            [letter] if letter.is_ascii_alphabetic() => {
                Some(char::from(letter.to_ascii_uppercase()))
            }
            _ => None,
        }
    }

    /// The status of the app's places, for the app's folder `app` (its cache folder is the same on
    /// Windows): the gate list as the start builds it before a web folder is chosen.
    fn app_status(app: PathBuf) -> i32 {
        // As the app's main does, first.
        let hardened = protection::harden_dll_search();
        let reader = Protection::new(Windows::new());
        let places = protection::places(app.clone(), app, None, None);
        let reading = reader.read(Request::gate(protection::gate_paths(&places)));
        let decision = reading.decision;
        let line = json!({
            "copy": if decision.confirmed { "disk" } else { "memory" },
            "reason": decision.reason.map(|reason| reason.name()),
            "drive": decision.drive.map(|drive| drive.to_string()),
            "volumes": decision.volumes,
            "confirmedVolumes": decision.confirmed_volumes,
            "full": reading.full,
            "modulePath": reading.module_checked,
            "dllSearchHardened": hardened,
        });
        println!("{line}");
        0
    }

    /// A reading's copy and times, for `--start`.
    fn timed(reading: &Reading) -> Value {
        json!({
            "copy": if reading.decision.confirmed { "disk" } else { "memory" },
            "waitedMs": reading.waited_ms,
            "fveMs": reading.fve_ms,
            "shellMs": reading.shell_ms,
        })
    }

    /// The start's own reading for the app's folder `app`, timed, with the residual places of the
    /// app's executable `executable` (its file name): see the module's comment.
    fn start_timing(app: PathBuf, executable: &str) -> i32 {
        // As the app's main does, first.
        let _hardened = protection::harden_dll_search();
        let reader = Protection::new(Windows::new());
        // On Windows the app's cache folder is its local data folder, as the start has it.
        let places = protection::places(app.clone(), app.clone(), None, None);
        let request = Request {
            gate: protection::gate_paths(&places)
                .into_iter()
                .map(|(_, path)| path)
                .collect(),
            profile: protection::profile_paths(),
            residual: protection::residual_places(executable),
        };
        let mut pending = reader.start(request);
        let mode = pending.mode();
        let web_folder = mode.decision.confirmed.then(|| {
            reader
                .start(Request::gate(vec![(Item::WebFolder, app.join(WEB_ROOT))]))
                .mode()
                .waited_ms
        });
        let full = pending.complete();
        let mut line = timed(&mode);
        line["webFolderMs"] = json!(web_folder);
        line["full"] = timed(&full);
        println!("{line}");
        0
    }

    pub fn run(arguments: Vec<String>) -> i32 {
        if arguments.first().map(String::as_str) == Some("--start") {
            return match arguments.as_slice() {
                [_, folder, executable] if !folder.is_empty() && !executable.is_empty() => {
                    start_timing(PathBuf::from(folder), executable)
                }
                _ => {
                    eprintln!("{USAGE}");
                    2
                }
            };
        }
        if arguments.first().map(String::as_str) == Some("--app") {
            return match arguments.as_slice() {
                [_, folder] if !folder.is_empty() => app_status(PathBuf::from(folder)),
                _ => {
                    eprintln!("{USAGE}");
                    2
                }
            };
        }
        let Some(letters) = arguments
            .iter()
            .map(|argument| letter(argument))
            .collect::<Option<Vec<char>>>()
            .filter(|letters| !letters.is_empty())
        else {
            eprintln!("{USAGE}");
            return 2;
        };
        // As the app's main does, first.
        let hardened = protection::harden_dll_search();
        let reader = Protection::new(Windows::new());
        for letter in letters {
            let reading = reader.read(Request {
                gate: vec![PathBuf::from(format!("{letter}:\\"))],
                ..Request::default()
            });
            let volume = reading
                .volumes
                .iter()
                .find(|volume| volume.gate && volume.letter == Some(letter));
            let note = volume.and_then(|volume| match volume.judgement {
                Judgement::Refused {
                    note: Some(note), ..
                } => Some(note.name()),
                _ => None,
            });
            let decision = reading.decision;
            let forms = compare_forms(letter);
            let line = json!({
                "drive": letter.to_string(),
                "class": volume.map(|volume| volume.judgement.class_name()),
                "note": note,
                "fve": volume.map(|volume| fve_json(&volume.fve)),
                "shell": volume.map(|volume| shell_json(&volume.shell)),
                "gate": {
                    "confirmed": decision.confirmed,
                    "reason": decision.reason.map(|reason| reason.name()),
                    "drive": decision.drive.map(|drive| drive.to_string()),
                    "volumes": decision.volumes,
                    "confirmedVolumes": decision.confirmed_volumes,
                },
                "forms": forms.map(|forms| json!({
                    "letter": fve_json(&forms.letter),
                    "guid": fve_json(&forms.guid),
                    "equal": forms.equal,
                })),
                "modulePath": reading.module_checked,
                "dllSearchHardened": hardened,
                "full": reading.full,
                "fveMs": reading.fve_ms,
                "shellMs": reading.shell_ms,
            });
            println!("{line}");
        }
        0
    }
}
