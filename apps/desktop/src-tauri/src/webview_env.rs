//! WebView2's environment, made by the shell on every PC (K17; encryption-gate.md §3.2, §3.4, §3.10;
//! PLAN-phase8.md 8ab), and the guards around it:
//!   - `remove_overrides`: at the top of `main`, before any thread starts, the four `WEBVIEW2_*`
//!     variables that could change where WebView2 runs or what it is told are removed (each logged
//!     as a boolean). `WEBVIEW2_USER_DATA_FOLDER` stays, for 8o's folder check (LM19);
//!   - `browser_args`: the window's `additionalBrowserArgs`, or wry's defaults (`WRY_DEFAULT_ARGS`,
//!     as wry-0.58.2 `src/webview2/mod.rs:343-350` builds them); a window with a proxy and no
//!     arguments of its own is refused, as `scripts/webdriver-build.mjs` refuses it;
//!   - `judge_policies`: WebView2's policies `AdditionalBrowserArguments` and
//!     `BrowserExecutableFolder`, under HKLM then HKCU, by the executable's file name, the AUMID
//!     when packaged, and `*`. In Memory any value blocks the start; in Disk a
//!     `BrowserExecutableFolder` value blocks it, and so do arguments other than the proxy
//!     switches. `ReleaseChannels` and `ChannelSearchKind` are logged only;
//!   - `judge_crash_folder`: WebView2's crash reports (`FailureReportFolderPath`), judged once the
//!     environment exists and before the window: inside the web folder, as designed; outside it, in
//!     Disk, its volume must be confirmed; outside it in Memory, or unreadable, the start is
//!     blocked;
//!   - `Cleanup`: in Memory, what lies under that folder is deleted at +5 s, +30 s and +120 s after
//!     a web view process fails, every 60 s, and at exit, following no link and counting only;
//!   - `inprivate_verdict`: in Memory, the web view's profile must read InPrivate within 5 s;
//!   - `stops_key` and `keeps_menu_item`: Save As and Print are off on every PC (§3.10).
//!
//! The rules are platform-free and tested here with injected readers; `win` holds the WebView2
//! calls (Windows only).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use tauri::utils::config::WindowConfig;
use tokio::sync::Notify;

use crate::web_folder::{lies_inside, Mode, Swept};

/// What wry passes to WebView2 when a window sets no arguments of its own (wry-0.58.2
/// `src/webview2/mod.rs:343-350`): its default features, and the autoplay policy (autoplay is on by
/// default, wry `src/lib.rs:882`, and Tauri sets nothing else). The same text as
/// `scripts/webdriver-build.mjs`'s `WRY_DEFAULT_ARGS`; `environment_args` holds the two equal and
/// fails when `Cargo.lock` locks another wry.
pub const WRY_DEFAULT_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";
/// The wry version `WRY_DEFAULT_ARGS` was copied from.
pub const WRY_VERSION: &str = "0.58.2";

/// The variables removed at the top of `main` (§3.2), in the order they are logged.
pub const REMOVED_VARIABLES: [&str; 4] = [
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
    "WEBVIEW2_RELEASE_CHANNELS",
    "WEBVIEW2_CHANNEL_SEARCH_KIND",
];
/// The variable left in place: 8o's folder check reads where it sends the folder (`Elsewhere`).
pub const KEPT_VARIABLE: &str = "WEBVIEW2_USER_DATA_FOLDER";

/// The only switches a Disk process accepts from the `AdditionalBrowserArguments` policy.
pub const PROXY_SWITCHES: [&str; 4] = [
    "--proxy-server",
    "--proxy-bypass-list",
    "--proxy-pac-url",
    "--no-proxy-server",
];

/// Where WebView2's policies are read, under HKLM and then HKCU, followed by the policy's name.
pub const POLICY_KEY: &str = r"Software\Policies\Microsoft\Edge\WebView2";

/// The context menu's items kept, by WebView2's item names (`ICoreWebView2ContextMenuItem::Name`):
/// cut, copy, paste, paste as plain text, select all, undo, redo, and the spelling suggestions.
pub const MENU_ITEMS_KEPT: [&str; 8] = [
    "cut",
    "copy",
    "paste",
    "pasteAndMatchStyle",
    "selectAll",
    "undo",
    "redo",
    "spellCheck",
];

/// After a web view process fails, in Memory: when what lies under the crash-report folder is
/// deleted (Crashpad writes asynchronously, so one deletion could miss a file).
pub const CLEANUP_AFTER_FAILURE: [Duration; 3] = [
    Duration::from_secs(5),
    Duration::from_secs(30),
    Duration::from_secs(120),
];
/// The same deletion, for the whole session, for a dump written without any process failing.
pub const CLEANUP_EVERY: Duration = Duration::from_secs(60);
/// How long the InPrivate check may take, after `build()`.
pub const INPRIVATE_LIMIT: Duration = Duration::from_secs(5);

// --- The variables (main.rs) --------------------------------------------------------------------

/// Which of `REMOVED_VARIABLES` were set, in their order: logged as booleans, never their values.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Overrides {
    pub found: [bool; 4],
}

impl Overrides {
    /// The log's booleans.
    pub fn line(&self) -> String {
        let found: Vec<String> = REMOVED_VARIABLES
            .iter()
            .zip(self.found)
            .map(|(name, found)| format!("{name}: {found}"))
            .collect();
        format!("[webview] variables removed: {}", found.join(", "))
    }
}

static OVERRIDES: OnceLock<Overrides> = OnceLock::new();

/// Removes `REMOVED_VARIABLES` with `remove` where `present` finds them, never
/// `WEBVIEW2_USER_DATA_FOLDER`; which were found.
pub fn remove_overrides(present: impl Fn(&str) -> bool, mut remove: impl FnMut(&str)) -> Overrides {
    let mut found = [false; 4];
    for (slot, name) in found.iter_mut().zip(REMOVED_VARIABLES) {
        if present(name) {
            *slot = true;
            remove(name);
        }
    }
    Overrides { found }
}

/// `remove_overrides` on the process's own environment, first in `main`, before any thread starts.
/// What it found is kept for the protection log.
pub fn remove_process_overrides() -> Overrides {
    let found = remove_overrides(
        |name| std::env::var_os(name).is_some(),
        |name| std::env::remove_var(name),
    );
    let _ = OVERRIDES.set(found);
    found
}

/// What `remove_process_overrides` found, if it ran.
pub fn process_overrides() -> Option<Overrides> {
    OVERRIDES.get().copied()
}

// --- The browser arguments --------------------------------------------------------------------------

/// The arguments the environment gets for `window`: its `additionalBrowserArgs`, or wry's defaults.
/// A window with a proxy and none of its own is refused: wry adds the proxy to its defaults, which
/// the shell's environment would replace without it.
pub fn browser_args(window: &WindowConfig) -> Result<String, String> {
    match (&window.additional_browser_args, &window.proxy_url) {
        (Some(arguments), _) => Ok(arguments.clone()),
        (None, Some(_)) => Err(
            "a window with a proxy needs additionalBrowserArgs of its own: the shell's environment \
             does not add the proxy to wry's defaults"
                .to_owned(),
        ),
        (None, None) => Ok(WRY_DEFAULT_ARGS.to_owned()),
    }
}

// --- WebView2's policies ----------------------------------------------------------------------------

/// The WebView2 policies the start reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Policy {
    AdditionalBrowserArguments,
    BrowserExecutableFolder,
    ReleaseChannels,
    ChannelSearchKind,
}

impl Policy {
    pub const ALL: [Policy; 4] = [
        Policy::AdditionalBrowserArguments,
        Policy::BrowserExecutableFolder,
        Policy::ReleaseChannels,
        Policy::ChannelSearchKind,
    ];

    /// The policy's registry key's name, under `POLICY_KEY`.
    pub fn name(self) -> &'static str {
        match self {
            Policy::AdditionalBrowserArguments => "AdditionalBrowserArguments",
            Policy::BrowserExecutableFolder => "BrowserExecutableFolder",
            Policy::ReleaseChannels => "ReleaseChannels",
            Policy::ChannelSearchKind => "ChannelSearchKind",
        }
    }
}

/// The registry's two hives the policies are read under, in this order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hive {
    LocalMachine,
    CurrentUser,
}

/// One registry value as the policies' reader gives it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RegistryValue {
    Absent,
    /// A value whose text could not be read (another type, an error): it counts as set.
    Unreadable,
    Text(String),
}

/// A policy value found: which policy, under which hive and value name, and its text if readable.
/// Logged by policy and hive only.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PolicyFound {
    pub policy: Policy,
    pub hive: Hive,
    pub text: Option<String>,
}

/// The running executable's file name, if it can be told: a policy's value name, and the residual
/// places' `LocalDumps` subkey.
pub fn executable_name() -> Option<String> {
    let path = std::env::current_exe().ok()?;
    Some(path.file_name()?.to_string_lossy().into_owned())
}

/// The value names each policy key is read with: the executable's file name, the AUMID when the
/// app runs packaged, and `*`.
pub fn policy_value_names(executable: Option<&str>, aumid: Option<&str>) -> Vec<String> {
    executable
        .into_iter()
        .chain(aumid)
        .chain(Some("*"))
        .map(str::to_owned)
        .collect()
}

/// Every policy value set, read through `read(hive, key, value name)`: each policy under HKLM,
/// then HKCU, with each of `names`.
pub fn read_policies(
    names: &[String],
    read: impl Fn(Hive, &str, &str) -> RegistryValue,
) -> Vec<PolicyFound> {
    let mut found = Vec::new();
    for hive in [Hive::LocalMachine, Hive::CurrentUser] {
        for policy in Policy::ALL {
            let key = format!("{POLICY_KEY}\\{}", policy.name());
            for name in names {
                let text = match read(hive, &key, name) {
                    RegistryValue::Absent => continue,
                    RegistryValue::Unreadable => None,
                    RegistryValue::Text(text) => Some(text),
                };
                found.push(PolicyFound { policy, hive, text });
            }
        }
    }
    found
}

/// The policies' log line: which policies are set, under which hive; never a value.
pub fn policies_line(found: &[PolicyFound]) -> String {
    let set: Vec<String> = found
        .iter()
        .map(|found| {
            let hive = match found.hive {
                Hive::LocalMachine => "HKLM",
                Hive::CurrentUser => "HKCU",
            };
            format!("{} ({hive})", found.policy.name())
        })
        .collect();
    format!(
        "[webview] policies set: {}",
        if set.is_empty() {
            "none".to_owned()
        } else {
            set.join(", ")
        }
    )
}

/// Whether `arguments` hold the proxy switches alone (none at all included).
pub fn only_proxy_switches(arguments: &str) -> bool {
    arguments.split_whitespace().all(|argument| {
        let switch = argument
            .split_once('=')
            .map_or(argument, |(switch, _)| switch);
        PROXY_SWITCHES.contains(&switch)
    })
}

/// The policies' verdict for a start in `mode`: in Memory, any value of `AdditionalBrowserArguments`
/// or `BrowserExecutableFolder` blocks it; in Disk, a `BrowserExecutableFolder` value does, and an
/// `AdditionalBrowserArguments` value with anything but the proxy switches (or one that cannot be
/// read). `ReleaseChannels` and `ChannelSearchKind` never block.
pub fn judge_policies(mode: Mode, found: &[PolicyFound]) -> Result<(), Guard> {
    let blocks = |found: &PolicyFound| match (found.policy, mode) {
        (Policy::ReleaseChannels | Policy::ChannelSearchKind, _) => false,
        (Policy::BrowserExecutableFolder, _)
        | (Policy::AdditionalBrowserArguments, Mode::Memory) => true,
        (Policy::AdditionalBrowserArguments, Mode::Disk) => {
            !found.text.as_deref().is_some_and(only_proxy_switches)
        }
    };
    if found.iter().any(blocks) {
        Err(Guard::Policies)
    } else {
        Ok(())
    }
}

// --- What blocks a start ------------------------------------------------------------------------------

/// What blocked a start's session (`blocked: protection`): logged by name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Guard {
    /// A WebView2 policy (or, in Memory, any of the two policies' values).
    Policies,
    /// The crash-report folder lies outside the web folder where that is not allowed, or could not
    /// be read.
    CrashReports,
    /// In Memory, the web view's profile did not read InPrivate within its limit.
    InPrivate,
    /// No result came within the limit.
    Unanswered,
}

impl Guard {
    pub fn name(self) -> &'static str {
        match self {
            Guard::Policies => "policies",
            Guard::CrashReports => "crashReports",
            Guard::InPrivate => "inPrivate",
            Guard::Unanswered => "unanswered",
        }
    }
}

/// The start's protection checks: the policies, the crash-report folder and the InPrivate check,
/// set once (the first block, or `Ok` once all passed), and waited for by `sign_in` and
/// `session_status` as they wait for 8o's folder check.
#[derive(Debug, Default)]
pub struct ProtectionCheck {
    state: OnceLock<Result<(), Guard>>,
    set: Notify,
}

impl ProtectionCheck {
    /// Sets the result: the first one set stays. Whether this call set it.
    pub fn set(&self, result: Result<(), Guard>) -> bool {
        let first = self.state.set(result).is_ok();
        if first {
            self.set.notify_waiters();
        }
        first
    }

    /// The result, if set.
    pub fn get(&self) -> Option<Result<(), Guard>> {
        self.state.get().copied()
    }

    /// The result, waiting for it at most `limit`: blocked (`Unanswered`) if none came by then.
    pub async fn wait(&self, limit: Duration) -> Result<(), Guard> {
        let notified = self.set.notified();
        let mut notified = std::pin::pin!(notified);
        // Registered before the result is read, so that a result set in between still wakes it.
        notified.as_mut().enable();
        if let Some(result) = self.get() {
            return result;
        }
        let _ = tokio::time::timeout(limit, notified).await;
        self.get().unwrap_or(Err(Guard::Unanswered))
    }
}

// --- Crash reports (§3.4) -------------------------------------------------------------------------------

/// Where the crash reports lie, when the start may go on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CrashReports {
    /// Inside the web folder: they go with it.
    Inside,
    /// Outside it, in Disk, on a confirmed volume (the gate's item 7).
    OnConfirmedVolume,
}

/// The crash-report folder's verdict for a start in `mode` whose web folder is `web_folder`:
/// `reports` none when it could not be read. Outside the web folder, in Disk, `volume_confirmed`
/// reads its volume (the folder, or its nearest existing parent).
pub fn judge_crash_folder(
    mode: Mode,
    web_folder: &Path,
    reports: Option<&Path>,
    volume_confirmed: impl FnOnce(&Path) -> bool,
) -> Result<CrashReports, Guard> {
    let reports = reports.ok_or(Guard::CrashReports)?;
    if lies_inside(reports, web_folder) == Some(true) {
        return Ok(CrashReports::Inside);
    }
    match mode {
        Mode::Memory => Err(Guard::CrashReports),
        Mode::Disk => match nearest_existing(reports) {
            Some(existing) if volume_confirmed(&existing) => Ok(CrashReports::OnConfirmedVolume),
            _ => Err(Guard::CrashReports),
        },
    }
}

/// The folder itself if it exists, otherwise its nearest existing parent: what a reading of its
/// volume reads.
pub fn nearest_existing(path: &Path) -> Option<PathBuf> {
    path.ancestors()
        .find_map(|candidate| std::fs::canonicalize(candidate).ok())
}

/// When the crash reports are deleted, in Memory, on the session's steady clock: `CLEANUP_EVERY`
/// from the start, and `CLEANUP_AFTER_FAILURE` after each failed process.
#[derive(Debug)]
pub struct Cleanup {
    regular: Duration,
    after_failure: Vec<Duration>,
}

impl Cleanup {
    /// A schedule started at `now`.
    pub fn new(now: Duration) -> Self {
        Self {
            regular: now + CLEANUP_EVERY,
            after_failure: Vec::new(),
        }
    }

    /// A web view process failed at `now`.
    pub fn failed(&mut self, now: Duration) {
        self.after_failure
            .extend(CLEANUP_AFTER_FAILURE.iter().map(|after| now + *after));
        self.after_failure.sort();
    }

    /// Whether a deletion is due at `now`; the deadlines it settles are passed.
    pub fn due(&mut self, now: Duration) -> bool {
        let mut due = false;
        if self.regular <= now {
            due = true;
            // The next minute after `now`: a late wake settles every minute it passed.
            while self.regular <= now {
                self.regular += CLEANUP_EVERY;
            }
        }
        let before = self.after_failure.len();
        self.after_failure.retain(|deadline| *deadline > now);
        due || self.after_failure.len() < before
    }

    /// How long until the next deletion is due, from `now`.
    pub fn next(&self, now: Duration) -> Duration {
        let next = self
            .after_failure
            .iter()
            .copied()
            .chain(Some(self.regular))
            .min()
            .unwrap_or(self.regular);
        next.saturating_sub(now)
    }
}

/// Deletes what lies under `folder`, by the sweep's rules: the folder is entered only if it is a
/// real folder (never through a link or a junction); names come only from `read_dir`; a link inside
/// is removed itself, never followed. Counts only.
pub fn delete_reports(folder: &Path) -> Swept {
    crate::web_folder::delete_under(folder)
}

// --- InPrivate (§3.2) -----------------------------------------------------------------------------------

/// The InPrivate check's reading: `ICoreWebView2_13::Profile()`, then `IsInPrivateModeEnabled`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InPrivate {
    /// The profile answered.
    Read(bool),
    /// The web view lacks `ICoreWebView2_13` (`E_NOINTERFACE`).
    NoInterface,
    /// A call failed.
    Failed,
}

/// The InPrivate check's verdict, in Memory: only a profile that reads InPrivate passes; false, a
/// missing interface, an error, or no answer within `INPRIVATE_LIMIT` (none) each block.
pub fn inprivate_verdict(answer: Option<InPrivate>) -> Result<(), Guard> {
    match answer {
        Some(InPrivate::Read(true)) => Ok(()),
        _ => Err(Guard::InPrivate),
    }
}

// --- Save As and Print (§3.10) ----------------------------------------------------------------------------

/// Whether the browser's action is taken from a key: Ctrl+P, Ctrl+Shift+P, Ctrl+S and Ctrl+Shift+S
/// (`key` a virtual-key code; P and S are their capital letters' codes). Every other key keeps its
/// browser action: find, zoom, copy and paste.
pub fn stops_key(key: u32, ctrl: bool, shift: bool, alt: bool) -> bool {
    let _ = shift;
    ctrl && !alt && (key == u32::from(b'P') || key == u32::from(b'S'))
}

/// Whether the context menu keeps an item, by its name (`MENU_ITEMS_KEPT`).
pub fn keeps_menu_item(name: &str) -> bool {
    MENU_ITEMS_KEPT.contains(&name)
}

/// The attempts stopped, for the log: counts only.
#[derive(Debug, Default)]
pub struct Stopped {
    pub keys: AtomicUsize,
    pub menu_items: AtomicUsize,
    pub save_as: AtomicUsize,
    pub reports_deleted: AtomicUsize,
}

impl Stopped {
    pub fn count(counter: &AtomicUsize, by: usize) {
        counter.fetch_add(by, Ordering::Relaxed);
    }

    /// The log's counts.
    pub fn line(&self) -> String {
        format!(
            "[webview] stopped: {} keys, {} context-menu items, {} Save As; crash reports deleted: {}",
            self.keys.load(Ordering::Relaxed),
            self.menu_items.load(Ordering::Relaxed),
            self.save_as.load(Ordering::Relaxed),
            self.reports_deleted.load(Ordering::Relaxed),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};
    use std::fs;
    use std::sync::{Mutex, PoisonError};

    fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
        mutex.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn window(json: serde_json::Value) -> WindowConfig {
        serde_json::from_value(json).unwrap()
    }

    /// The main window of a configuration file.
    fn main_window(text: &str) -> WindowConfig {
        let config: serde_json::Value = serde_json::from_str(text).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        let main = windows.iter().find(|w| w["label"] == "main").unwrap();
        window(main.clone())
    }

    #[test]
    fn environment_args() {
        // Without additionalBrowserArgs: wry's defaults, which hold msSmartScreenProtection (Q1a).
        let release = main_window(include_str!("../tauri.conf.json"));
        assert_eq!(release.additional_browser_args, None);
        let args = browser_args(&release).unwrap();
        assert_eq!(args, WRY_DEFAULT_ARGS);
        assert!(args.contains("msSmartScreenProtection"), "{args}");
        // The test shell's configuration changes no window's arguments.
        let test: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.test.conf.json")).unwrap();
        assert!(
            !test.to_string().contains("additionalBrowserArgs"),
            "the test shell sets no arguments of its own"
        );
        // The WebDriver build's (scripts/webdriver-build.mjs): wry's defaults and the DevTools port,
        // which the environment passes as they are.
        let script = include_str!("../../scripts/webdriver-build.mjs");
        let quoted = format!("export const WRY_DEFAULT_ARGS = \"{WRY_DEFAULT_ARGS}\";");
        assert!(
            script.contains(&quoted),
            "the script's WRY_DEFAULT_ARGS is this one"
        );
        assert!(script.contains(&format!("export const WRY_VERSION = \"{WRY_VERSION}\";")));
        let mut webdriver = release.clone();
        webdriver.additional_browser_args =
            Some(format!("{WRY_DEFAULT_ARGS} --remote-debugging-port=0"));
        let args = browser_args(&webdriver).unwrap();
        assert!(args.contains("msSmartScreenProtection"), "{args}");
        assert!(args.ends_with(" --remote-debugging-port=0"), "{args}");
        // A window's own arguments are passed as they are, a proxy beside them included.
        let own = window(serde_json::json!({
            "label": "main", "additionalBrowserArgs": "--disable-features=msWebOOUI",
            "proxyUrl": "http://127.0.0.1:8080"
        }));
        assert_eq!(browser_args(&own).unwrap(), "--disable-features=msWebOOUI");
        // A proxy with no arguments of its own is refused.
        let proxy =
            window(serde_json::json!({ "label": "main", "proxyUrl": "http://127.0.0.1:8080" }));
        assert!(browser_args(&proxy).is_err());
        // The test fails when Cargo.lock locks another wry: WRY_DEFAULT_ARGS is that version's.
        let lock = include_str!("../Cargo.lock");
        let wry: Vec<&str> = lock
            .split("[[package]]")
            .filter(|package| package.contains("\nname = \"wry\"\n"))
            .filter_map(|package| {
                package
                    .lines()
                    .find_map(|line| line.strip_prefix("version = \""))
                    .map(|version| version.trim_end_matches('"'))
            })
            .collect();
        assert_eq!(
            wry,
            vec![WRY_VERSION],
            "check WRY_DEFAULT_ARGS against wry {wry:?}'s src/webview2/mod.rs"
        );
    }

    #[test]
    fn environment_overrides() {
        // The four variables are removed and logged as booleans; the folder's stays.
        let set: BTreeSet<&str> = [
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "WEBVIEW2_RELEASE_CHANNELS",
            KEPT_VARIABLE,
        ]
        .into();
        let mut removed = Vec::new();
        let found = remove_overrides(
            |name| set.contains(name),
            |name| removed.push(name.to_owned()),
        );
        assert_eq!(found.found, [true, false, true, false]);
        assert_eq!(
            removed,
            vec![
                "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
                "WEBVIEW2_RELEASE_CHANNELS"
            ]
        );
        let line = found.line();
        assert!(
            line.contains("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: true"),
            "{line}"
        );
        assert!(
            line.contains("WEBVIEW2_CHANNEL_SEARCH_KIND: false"),
            "{line}"
        );
        assert!(!line.contains(KEPT_VARIABLE), "{line}");
        let none = remove_overrides(|_| false, |name| panic!("removed {name}"));
        assert_eq!(none.found, [false; 4]);

        // Each policy's value names: the executable, the AUMID when packaged, and `*`.
        assert_eq!(
            policy_value_names(Some("uniiverse.exe"), None),
            vec!["uniiverse.exe", "*"]
        );
        assert_eq!(
            policy_value_names(Some("uniiverse.exe"), Some("Family_abc!App")),
            vec!["uniiverse.exe", "Family_abc!App", "*"]
        );
        assert_eq!(policy_value_names(None, None), vec!["*"]);
        // Read under HKLM, then HKCU, each policy with each name.
        let names = policy_value_names(Some("uniiverse.exe"), Some("Family_abc!App"));
        let asked = Mutex::new(Vec::new());
        let values: BTreeMap<(&str, &str), RegistryValue> = [
            (
                ("AdditionalBrowserArguments", "*"),
                RegistryValue::Text("--proxy-server=http://proxy:8080".into()),
            ),
            (
                ("ReleaseChannels", "uniiverse.exe"),
                RegistryValue::Text("2".into()),
            ),
        ]
        .into();
        let found = read_policies(&names, |hive, key, name| {
            lock(&asked).push((hive, key.to_owned(), name.to_owned()));
            let policy = key.rsplit('\\').next().unwrap();
            match hive {
                Hive::CurrentUser => values
                    .get(&(policy, name))
                    .cloned()
                    .unwrap_or(RegistryValue::Absent),
                Hive::LocalMachine => RegistryValue::Absent,
            }
        });
        let asked = asked.into_inner().unwrap();
        assert_eq!(asked.len(), 2 * 4 * 3);
        assert_eq!(asked[0].0, Hive::LocalMachine);
        assert_eq!(asked[12].0, Hive::CurrentUser);
        assert_eq!(
            asked[0].1,
            format!("{POLICY_KEY}\\AdditionalBrowserArguments")
        );
        assert_eq!(
            asked
                .iter()
                .take(3)
                .map(|(_, _, name)| name.as_str())
                .collect::<Vec<_>>(),
            vec!["uniiverse.exe", "Family_abc!App", "*"]
        );
        assert_eq!(
            found,
            vec![
                PolicyFound {
                    policy: Policy::AdditionalBrowserArguments,
                    hive: Hive::CurrentUser,
                    text: Some("--proxy-server=http://proxy:8080".into())
                },
                PolicyFound {
                    policy: Policy::ReleaseChannels,
                    hive: Hive::CurrentUser,
                    text: Some("2".into())
                },
            ]
        );
        // The verdicts.
        let one = |policy, text: Option<&str>| {
            vec![PolicyFound {
                policy,
                hive: Hive::LocalMachine,
                text: text.map(str::to_owned),
            }]
        };
        let proxy = one(
            Policy::AdditionalBrowserArguments,
            Some("--proxy-server=http://p:1 --proxy-bypass-list=<local>"),
        );
        let logging = one(
            Policy::AdditionalBrowserArguments,
            Some("--enable-logging --v=1"),
        );
        let mixed = one(
            Policy::AdditionalBrowserArguments,
            Some("--proxy-server=http://p:1 --log-net-log=C:\\x.json"),
        );
        let unreadable = one(Policy::AdditionalBrowserArguments, None);
        let folder = one(Policy::BrowserExecutableFolder, Some("C:\\WebView2"));
        let channels = one(Policy::ReleaseChannels, Some("0,1"));
        let search = one(Policy::ChannelSearchKind, Some("1"));
        let pac = one(
            Policy::AdditionalBrowserArguments,
            Some("--proxy-pac-url=http://p/pac --no-proxy-server"),
        );
        assert_eq!(judge_policies(Mode::Disk, &[]), Ok(()));
        assert_eq!(judge_policies(Mode::Memory, &[]), Ok(()));
        for (found, disk, memory) in [
            (&proxy, Ok(()), Err(Guard::Policies)),
            (&pac, Ok(()), Err(Guard::Policies)),
            (&logging, Err(Guard::Policies), Err(Guard::Policies)),
            (&mixed, Err(Guard::Policies), Err(Guard::Policies)),
            (&unreadable, Err(Guard::Policies), Err(Guard::Policies)),
            (&folder, Err(Guard::Policies), Err(Guard::Policies)),
            (&channels, Ok(()), Ok(())),
            (&search, Ok(()), Ok(())),
        ] {
            assert_eq!(judge_policies(Mode::Disk, found), disk, "Disk: {found:?}");
            assert_eq!(
                judge_policies(Mode::Memory, found),
                memory,
                "Memory: {found:?}"
            );
        }
        assert!(only_proxy_switches(""));
        assert!(only_proxy_switches("--no-proxy-server"));
        assert!(only_proxy_switches("  --proxy-server=socks5://p:1080  "));
        assert!(!only_proxy_switches("--proxy-server-other=1"));
        assert!(!only_proxy_switches("--proxy-server=a b"));
        assert!(!only_proxy_switches("--PROXY-SERVER=x"));
    }

    #[test]
    fn crash_folder_rules() {
        let root = tempfile::tempdir().unwrap();
        let web = root.path().join("webview").join("aaaaaaaaaaaaaaaa");
        fs::create_dir_all(&web).unwrap();
        let inside = web.join("EBWebView").join("Crashpad");
        let outside = root.path().join("elsewhere").join("Crashpad");
        let never = |_: &Path| -> bool { panic!("an inside folder reads no volume") };
        for mode in [Mode::Disk, Mode::Memory] {
            // Inside the web folder (not created yet): as designed, in both modes.
            assert_eq!(
                judge_crash_folder(mode, &web, Some(&inside), never),
                Ok(CrashReports::Inside)
            );
            // Unreadable: blocked in both modes.
            assert_eq!(
                judge_crash_folder(mode, &web, None, |_| true),
                Err(Guard::CrashReports)
            );
        }
        // Outside, in Disk: its volume joins the gate, read at its nearest existing parent.
        let read = Mutex::new(Vec::new());
        assert_eq!(
            judge_crash_folder(Mode::Disk, &web, Some(&outside), |path| {
                lock(&read).push(path.to_path_buf());
                true
            }),
            Ok(CrashReports::OnConfirmedVolume)
        );
        assert_eq!(
            lock(&read).as_slice(),
            [fs::canonicalize(root.path()).unwrap()]
        );
        assert_eq!(
            judge_crash_folder(Mode::Disk, &web, Some(&outside), |_| false),
            Err(Guard::CrashReports)
        );
        // Outside, in Memory: blocked, whatever the volume.
        assert_eq!(
            judge_crash_folder(Mode::Memory, &web, Some(&outside), |_| true),
            Err(Guard::CrashReports)
        );
        // The web folder itself is not inside itself.
        assert_eq!(
            judge_crash_folder(Mode::Memory, &web, Some(&web), |_| true),
            Err(Guard::CrashReports)
        );
        assert_eq!(
            nearest_existing(&outside),
            Some(fs::canonicalize(root.path()).unwrap())
        );
    }

    #[test]
    fn crash_cleanup_bounds() {
        let s = Duration::from_secs;
        // Every 60 s from the start.
        let mut cleanup = Cleanup::new(s(0));
        assert_eq!(cleanup.next(s(0)), s(60));
        assert!(!cleanup.due(s(59)));
        assert!(cleanup.due(s(60)));
        assert!(!cleanup.due(s(61)), "settled until the next minute");
        assert_eq!(cleanup.next(s(61)), s(59));
        // A failure at 100 s: +5, +30 and +120 s, beside the minutes.
        cleanup.failed(s(100));
        assert_eq!(cleanup.next(s(100)), s(5));
        assert!(!cleanup.due(s(104)));
        assert!(cleanup.due(s(105)));
        assert!(!cleanup.due(s(106)));
        assert_eq!(
            cleanup.next(s(106)),
            s(14),
            "the minute at 120 s comes first"
        );
        assert!(cleanup.due(s(120)));
        assert!(cleanup.due(s(130)));
        assert!(!cleanup.due(s(131)));
        assert!(cleanup.due(s(180)));
        assert!(!cleanup.due(s(219)));
        assert!(cleanup.due(s(220)));
        assert!(!cleanup.due(s(221)));
        assert_eq!(cleanup.next(s(221)), s(19));
        // A late wake settles every deadline it passed at once.
        let mut late = Cleanup::new(s(0));
        late.failed(s(1));
        assert!(late.due(s(500)));
        assert!(!late.due(s(501)));

        // The deletion: everything under the folder, links removed and never followed.
        let root = tempfile::tempdir().unwrap();
        let reports = root.path().join("Crashpad");
        let kept = root.path().join("kept");
        fs::create_dir_all(reports.join("reports")).unwrap();
        fs::create_dir_all(&kept).unwrap();
        fs::write(kept.join("member.txt"), b"kept").unwrap();
        fs::write(reports.join("reports").join("a.dmp"), b"dump").unwrap();
        fs::write(reports.join("settings.dat"), b"x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&kept, reports.join("link")).unwrap();
        let swept = delete_reports(&reports);
        assert_eq!(swept.left, 0);
        assert_eq!(swept.removed, if cfg!(unix) { 3 } else { 2 });
        assert!(reports.is_dir(), "the folder itself stays");
        assert_eq!(fs::read_dir(&reports).unwrap().count(), 0);
        assert!(kept.join("member.txt").exists(), "a link is never followed");
        // A folder that is itself a link is not entered.
        #[cfg(unix)]
        {
            let through = root.path().join("through");
            std::os::unix::fs::symlink(&kept, &through).unwrap();
            assert_eq!(
                delete_reports(&through),
                Swept {
                    removed: 0,
                    left: 1
                }
            );
            assert!(kept.join("member.txt").exists());
        }
        // A folder that does not exist: nothing to do.
        assert_eq!(delete_reports(&root.path().join("none")), Swept::default());
    }

    #[test]
    fn inprivate_rules() {
        assert_eq!(INPRIVATE_LIMIT, Duration::from_secs(5));
        assert_eq!(inprivate_verdict(Some(InPrivate::Read(true))), Ok(()));
        for answer in [
            Some(InPrivate::Read(false)),
            Some(InPrivate::NoInterface),
            Some(InPrivate::Failed),
            None,
        ] {
            assert_eq!(
                inprivate_verdict(answer),
                Err(Guard::InPrivate),
                "{answer:?}"
            );
        }
    }

    #[test]
    fn save_print_rules() {
        let (p, s) = (u32::from(b'P'), u32::from(b'S'));
        for key in [p, s] {
            assert!(stops_key(key, true, false, false));
            assert!(stops_key(key, true, true, false));
            assert!(!stops_key(key, false, false, false), "the letter alone");
            assert!(!stops_key(key, false, true, false));
            assert!(
                !stops_key(key, true, false, true),
                "AltGr (Ctrl+Alt) types a character"
            );
        }
        // Find, copy, paste and zoom keep their browser actions.
        const VK_OEM_PLUS: u32 = 0xBB;
        const VK_ADD: u32 = 0x6B;
        for key in [
            u32::from(b'F'),
            u32::from(b'C'),
            u32::from(b'V'),
            VK_OEM_PLUS,
            VK_ADD,
        ] {
            assert!(!stops_key(key, true, false, false), "{key:#x}");
            assert!(!stops_key(key, true, true, false), "{key:#x}");
        }
        for name in MENU_ITEMS_KEPT {
            assert!(keeps_menu_item(name), "{name}");
        }
        for name in [
            "saveAs",
            "print",
            "saveImageAs",
            "saveLinkAs",
            "saveMediaAs",
            "copyImage",
            "copyImageLocation",
            "webCapture",
            "share",
            "createQrCode",
            "inspectElement",
            "openLinkInNewWindow",
            "back",
            "forward",
            "reload",
            "other",
            "",
            "Cut",
            "COPY",
        ] {
            assert!(!keeps_menu_item(name), "{name}");
        }
    }
}
