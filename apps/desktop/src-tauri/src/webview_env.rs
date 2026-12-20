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
//!     a web view process fails, every 60 s, and at exit, following no link and counting only; in
//!     Disk it is kept until the copy may not stay, then deleted the same way, the first time at
//!     once (`follow_reports`, `web_view_failed`: RV-G2-C1);
//!   - `inprivate_verdict`: in Memory, the web view's profile must read InPrivate within 5 s;
//!   - `stops_key` and `keeps_menu_item`: Save As and Print are off on every PC (§3.10), and the
//!     context menu keeps no item of the spelling group (RV-G2-B1).
//!
//! The rules are platform-free and tested here with injected readers; `win` holds the WebView2
//! calls (Windows only).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use tauri::utils::config::WindowConfig;
use tokio::sync::Notify;

use crate::commands::{ProtectionState, Shell, WriteGate};
use crate::web_folder::{lies_inside, note, Mode, Swept};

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

/// The context menu's items kept, by WebView2's item names (`ICoreWebView2ContextMenuItem::Name`),
/// on every PC: cut, copy, paste, paste as plain text, select all, undo and redo, each only as a
/// command (`keeps_menu_item`). The names are WebView2's English labels in lower camel case. Paste
/// as plain text is kept under both of the names it may carry: Chromium's command
/// (`pasteAndMatchStyle`) and its label (`pasteAsPlainText`). A name missed only removes an item.
/// Nothing of the spelling group is kept (RV-G2-B1): WebView2 names all of it `spellCheck`
/// ("spellcheck items will be spellCheck", ICoreWebView2ContextMenuItem::get_Name), Add to
/// dictionary included, which writes the word to the profile's custom dictionary and to the
/// Windows spellchecker's (%APPDATA%\Microsoft\Spelling), outside every folder the app sweeps. The
/// misspelled word stays underlined; only the menu's suggestions are lost.
pub const MENU_ITEMS_KEPT: [&str; 8] = [
    "cut",
    "copy",
    "paste",
    "pasteAndMatchStyle",
    "pasteAsPlainText",
    "selectAll",
    "undo",
    "redo",
];

/// After a web view process fails, wherever the crash reports are deleted (Memory, or Disk once its
/// copy may not stay): when what lies under the crash-report folder is deleted (Crashpad writes
/// asynchronously, so one deletion could miss a file).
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
/// set once (the first block, or `Ok` once all passed), and waited for by `sign_in`,
/// `session_status`, `server_request` and the members' pictures as they wait for 8o's folder
/// check (`Shell::block`, and `Shell::page_token` for the last two: RV-D-A1, RV-G2-B3).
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

/// When the crash reports are deleted, on the session's steady clock: `CLEANUP_EVERY` from the
/// start, and `CLEANUP_AFTER_FAILURE` after each failed process.
#[derive(Debug)]
pub struct Cleanup {
    regular: Duration,
    after_failure: Vec<Duration>,
}

impl Cleanup {
    /// A schedule started at `now` (Memory's, from the window).
    pub fn new(now: Duration) -> Self {
        Self {
            regular: now + CLEANUP_EVERY,
            after_failure: Vec::new(),
        }
    }

    /// A schedule started at `now` whose first deletion is due at once (Disk's, from the moment
    /// its copy may not stay: RV-G2-C1).
    pub fn at_once(now: Duration) -> Self {
        Self {
            regular: now,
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

/// A context menu item's kind (`COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuItemKind {
    Command,
    CheckBox,
    Radio,
    Separator,
    Submenu,
}

/// Whether the context menu keeps an item: a command named in `MENU_ITEMS_KEPT`. A submenu goes
/// whatever its name, since the filter never reads its children (RV-G2-B1), and so does any other
/// kind, or one that could not be read (`None`).
pub fn keeps_menu_item(name: &str, kind: Option<MenuItemKind>) -> bool {
    kind == Some(MenuItemKind::Command) && MENU_ITEMS_KEPT.contains(&name)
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

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

// --- The running process's guards (window.rs) -------------------------------------------------------

/// The web view's guards in the running process (src/window.rs, in Tauri's managed state): the
/// attempts stopped, and the deletion of what lies under the crash-report folder: in Memory from
/// the window on, in Disk once its copy may not stay (`follow_reports`, RV-G2-C1).
#[derive(Debug, Default)]
pub struct Guards {
    pub stopped: Stopped,
    reports: OnceLock<Reports>,
}

/// The crash-report folder whose contents are deleted, and, once the deletions have started,
/// when: none while a Disk process keeps them.
#[derive(Debug)]
struct Reports {
    folder: PathBuf,
    started: Instant,
    schedule: Mutex<Option<Cleanup>>,
    wake: Condvar,
}

impl Reports {
    fn now(&self) -> Duration {
        self.started.elapsed()
    }
}

impl Guards {
    /// In Memory, once the window exists: what lies under `folder` (inside the web folder) is
    /// deleted every `CLEANUP_EVERY`, after each failed web view process (`process_failed`), and at
    /// exit (`at_exit`). The schedule's thread runs for the life of the process. Whether this call
    /// started it: once per process, and false if its thread could not start (the deletion at exit
    /// still runs).
    pub fn delete_reports_in(self: &Arc<Self>, folder: PathBuf) -> bool {
        self.keep_reports_in(folder) && self.start_deletions(Cleanup::new)
    }

    /// In Disk, once the window exists: `folder` is kept, and nothing under it is deleted while the
    /// disk copy may stay, as LM24's Disk case has it, until `delete_reports_now`. Whether this call
    /// set it: once per process.
    pub fn keep_reports_in(&self, folder: PathBuf) -> bool {
        let reports = Reports {
            folder,
            started: Instant::now(),
            schedule: Mutex::new(None),
            wake: Condvar::new(),
        };
        self.reports.set(reports).is_ok()
    }

    /// In Disk, once its copy may not stay (`changed`, or a failed process the write gate does not
    /// answer `Disk` for: `web_view_failed`): Memory's deletions from now on, the first at once
    /// (RV-G2-C1). Whether this call started them: false where they run already or no folder is
    /// kept. If their thread cannot start, the deletion at once runs here, and the one at exit
    /// still runs.
    pub fn delete_reports_now(self: &Arc<Self>) -> bool {
        self.start_deletions(Cleanup::at_once)
    }

    /// A crash-report folder is kept and nothing under it is deleted yet (Disk, before its copy may
    /// not stay).
    pub fn keeps_reports(&self) -> bool {
        self.reports
            .get()
            .is_some_and(|reports| lock(&reports.schedule).is_none())
    }

    fn start_deletions(self: &Arc<Self>, schedule: fn(Duration) -> Cleanup) -> bool {
        let Some(reports) = self.reports.get() else {
            return false;
        };
        {
            let mut current = lock(&reports.schedule);
            if current.is_some() {
                return false;
            }
            *current = Some(schedule(reports.now()));
        }
        let guards = Arc::clone(self);
        let started = thread::Builder::new()
            .name("crash-reports".to_owned())
            .spawn(move || guards.deletions())
            .is_ok();
        if !started {
            let due = lock(&reports.schedule)
                .as_mut()
                .is_some_and(|schedule| schedule.due(reports.now()));
            if due {
                self.delete(reports);
            }
        }
        started
    }

    /// A web view process failed (`ProcessFailed`): deletions at +5 s, +30 s and +120 s, where the
    /// deletions run.
    pub fn process_failed(&self) {
        if let Some(reports) = self.reports.get() {
            if let Some(schedule) = lock(&reports.schedule).as_mut() {
                schedule.failed(reports.now());
            }
            reports.wake.notify_all();
        }
    }

    /// At the app's exit (`RunEvent::Exit`): the last deletion, where the deletions run, then the
    /// counts, for the log.
    pub fn at_exit(&self) {
        if let Some(reports) = self.reports.get() {
            let deleting = lock(&reports.schedule).is_some();
            if deleting {
                self.delete(reports);
            }
        }
        note(&self.stopped.line());
    }

    fn delete(&self, reports: &Reports) {
        let swept = delete_reports(&reports.folder);
        Stopped::count(&self.stopped.reports_deleted, swept.removed);
    }

    /// The schedule's thread: waits for the next deadline (or a failure's), deletes when one is due.
    fn deletions(&self) {
        let Some(reports) = self.reports.get() else {
            return;
        };
        loop {
            let due = {
                let mut current = lock(&reports.schedule);
                let now = reports.now();
                let Some(schedule) = current.as_mut() else {
                    return;
                };
                let due = schedule.due(now);
                if !due {
                    let wait = schedule.next(now);
                    drop(
                        reports
                            .wake
                            .wait_timeout(current, wait)
                            .unwrap_or_else(PoisonError::into_inner),
                    );
                }
                due
            };
            if due {
                self.delete(reports);
            }
        }
    }
}

/// The crash reports' deletion in the running process, once the window exists (`win::attach_guards`;
/// §3.4): in Memory, from now on (`Guards::delete_reports_in`). In Disk the folder is kept while
/// the copy may stay, and its deletions start, on Memory's schedule and the first at once, from the
/// reading that sets `changed` (`ProtectionState::when_changed`, now if it already has), or from a
/// failed process the write gate does not answer `Disk` for (`web_view_failed`): RV-G2-C1.
pub fn follow_reports(
    guards: &Arc<Guards>,
    mode: Mode,
    reports: Option<PathBuf>,
    protection: &ProtectionState,
) {
    let Some(folder) = reports else {
        return;
    };
    match mode {
        Mode::Memory => {
            guards.delete_reports_in(folder);
        }
        Mode::Disk => {
            if guards.keep_reports_in(folder) {
                let deletes = Arc::clone(guards);
                protection.when_changed(Arc::new(move || {
                    deletes.delete_reports_now();
                }));
            }
        }
    }
}

/// A web view process failed (`ProcessFailed`, on every PC; a dump may follow). Where a Disk
/// process keeps its crash reports, the write gate is asked first, renewing a stale reading: unless
/// it answers `Disk`, the deletions start (`Guards::delete_reports_now`). A renewal that refuses
/// sets `changed`, and one that fails counts as not confirmed (RV-G2-C1). Then the deletions after
/// a failure, where they run (`Guards::process_failed`).
pub async fn web_view_failed(shell: &Shell, guards: &Arc<Guards>, held: bool) {
    if guards.keeps_reports() && shell.write_gate(held).await != WriteGate::Disk {
        guards.delete_reports_now();
    }
    guards.process_failed();
}

/// `Guards::at_exit` for the app's own guards, if setup made them (src/lib.rs, `RunEvent::Exit`).
pub fn at_exit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;
    if let Some(guards) = app.try_state::<Arc<Guards>>() {
        guards.at_exit();
    }
}

/// The WebView2 calls (Windows): the policies, the environment, the crash-report folder, and, once
/// the window exists, the handlers and the InPrivate check. Each runs on the main thread in setup,
/// as wry's own environment and Tauri's `with_webview` do.
#[cfg(windows)]
pub mod win {
    use std::ffi::c_void;
    use std::path::{Path, PathBuf};
    use std::sync::{mpsc, Arc};
    use std::thread;

    use tauri::utils::config::WindowConfig;
    use tauri::{Manager, Runtime, WebviewWindow};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2AcceleratorKeyPressedEventArgs,
        ICoreWebView2AcceleratorKeyPressedEventArgs2, ICoreWebView2ContextMenuRequestedEventArgs,
        ICoreWebView2Controller, ICoreWebView2Environment, ICoreWebView2EnvironmentOptions,
        ICoreWebView2_11, ICoreWebView2_13, ICoreWebView2_25, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND,
        COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_CHECK_BOX, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND,
        COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_RADIO, COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR,
        COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU, COREWEBVIEW2_KEY_EVENT_KIND,
        COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN,
        COREWEBVIEW2_SCROLLBAR_STYLE_DEFAULT,
    };
    use webview2_com::{
        take_pwstr, AcceleratorKeyPressedEventHandler, ContextMenuRequestedEventHandler,
        CoreWebView2EnvironmentOptions, CreateCoreWebView2EnvironmentCompletedHandler,
        ProcessFailedEventHandler, SaveAsUIShowingEventHandler,
    };
    use windows::Win32::Foundation::{
        ERROR_FILE_NOT_FOUND, ERROR_INSUFFICIENT_BUFFER, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS,
        E_POINTER, E_UNEXPECTED, WIN32_ERROR,
    };
    use windows::Win32::Globalization::{
        GetUserDefaultUILanguage, LCIDToLocaleName, LOCALE_ALLOW_NEUTRAL_NAMES, MAX_LOCALE_NAME,
    };
    use windows::Win32::Storage::Packaging::Appx::GetCurrentApplicationUserModelId;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE,
        RRF_NOEXPAND, RRF_RT_ANY,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, VIRTUAL_KEY, VK_CONTROL, VK_MENU, VK_SHIFT,
    };
    use windows_core::{Interface, BOOL, HSTRING, PCWSTR, PWSTR};

    use super::{
        browser_args, executable_name, follow_reports, inprivate_verdict, judge_crash_folder,
        judge_policies, keeps_menu_item, policies_line, policy_value_names, read_policies,
        stops_key, web_view_failed, CrashReports, Guard, Guards, Hive, InPrivate, MenuItemKind,
        ProtectionCheck, RegistryValue, Stopped, INPRIVATE_LIMIT,
    };
    use crate::commands::Shell;
    use crate::instance::InstanceLock;
    use crate::protection::Item;
    use crate::web_folder::{self, note, Mode};

    /// What the builder gets: the environment, and the crash-report folder where the start may go
    /// on with it (inside the web folder, or, in Disk, on a confirmed volume); none where it blocks.
    pub struct Prepared {
        pub environment: ICoreWebView2Environment,
        pub reports: Option<PathBuf>,
    }

    /// Step 6 of the start (encryption-gate.md §2.4): WebView2's policies are read and judged, the
    /// environment is made on `folder` (the window's web folder) with the window's arguments, and
    /// its crash-report folder is judged (§3.4). What blocks sets `check` (the first block stays);
    /// the window is still built, so that the page can say the session is blocked. An environment
    /// that cannot be made fails the start, as wry's own would, and so does a window with a proxy
    /// and no arguments of its own.
    pub fn prepare(
        mode: Mode,
        folder: Option<&Path>,
        window: &WindowConfig,
        check: &ProtectionCheck,
    ) -> Result<Prepared, String> {
        let arguments = browser_args(window)?;
        let names = policy_value_names(executable_name().as_deref(), aumid().as_deref());
        let found = read_policies(&names, read_value);
        note(&policies_line(&found));
        if let Err(guard) = judge_policies(mode, &found) {
            block(check, guard);
        }
        let environment = environment(folder, &arguments)?;
        let reports = web_folder::webview2::crash_reports(&environment);
        let verdict = match folder {
            Some(folder) => judge_crash_folder(mode, folder, reports.as_deref(), |existing| {
                web_folder::volume_confirmed(Item::CrashReports, existing)
            }),
            None => Err(Guard::CrashReports),
        };
        let reports = match verdict {
            Ok(CrashReports::Inside) => {
                note("[webview] crash reports: inside the web folder");
                reports
            }
            Ok(CrashReports::OnConfirmedVolume) => {
                // Item 7 joins the gate list of the readings before writes (§2.1).
                note("[webview] crash reports: outside the web folder, on a confirmed volume");
                if let Some(reports) = &reports {
                    web_folder::gate_crash_reports(reports.clone());
                }
                reports
            }
            Err(guard) => {
                block(check, guard);
                None
            }
        };
        Ok(Prepared {
            environment,
            reports,
        })
    }

    fn block(check: &ProtectionCheck, guard: Guard) {
        note(&format!("[webview] blocked: {}", guard.name()));
        check.set(Err(guard));
    }

    /// Once the window is built (§3.2, §3.4, §3.10): Save As and Print off on every PC (the keys,
    /// the context menu and Save As itself); the crash reports' deletion (`follow_reports`: in
    /// Memory from now on, in Disk once its copy may not stay), moved by each failed process,
    /// whose handler is attached on every PC (`web_view_failed`, RV-G2-C1); in Memory, the
    /// InPrivate check, whose verdict sets `Shell.protection.check` (in Disk the check is passed
    /// here, unless something before the window blocked it). A web view that could not be given
    /// its handlers fails the start: Save As would stay open.
    pub fn attach_guards<R: Runtime>(
        window: &WebviewWindow<R>,
        mode: Mode,
        guards: &Arc<Guards>,
        reports: Option<PathBuf>,
    ) -> Result<(), String> {
        let app = window.app_handle().clone();
        follow_reports(guards, mode, reports, &app.state::<Shell>().protection);
        let (sent, attached) = mpsc::channel();
        let handlers = Arc::clone(guards);
        let failed = app.clone();
        window
            .with_webview(move |webview| {
                let outcome = attach(&webview.controller(), &handlers, failed);
                let _ = sent.send(outcome.map_err(|error| error.to_string()));
            })
            .map_err(|error| error.to_string())?;
        attached.try_recv().unwrap_or_else(|_| {
            Err("the web view was not given its Save As and Print handlers in setup".to_owned())
        })?;
        if mode == Mode::Disk {
            app.state::<Shell>().protection.check.set(Ok(()));
            return Ok(());
        }
        // Memory: the InPrivate check. Tauri runs `with_webview` before it returns in setup, so the
        // answer is normally there at once; otherwise a thread waits for it up to INPRIVATE_LIMIT,
        // and no answer blocks.
        let (sent, read) = mpsc::channel();
        let asked = window.with_webview(move |webview| {
            let _ = sent.send(inprivate(&webview.controller()));
        });
        if asked.is_err() {
            settle_inprivate(&app, None);
            return Ok(());
        }
        if let Ok(answer) = read.try_recv() {
            settle_inprivate(&app, Some(answer));
            return Ok(());
        }
        let waiting = app.clone();
        let waited = thread::Builder::new()
            .name("inprivate-check".to_owned())
            .spawn(move || settle_inprivate(&waiting, read.recv_timeout(INPRIVATE_LIMIT).ok()));
        if waited.is_err() {
            settle_inprivate(&app, None);
        }
        Ok(())
    }

    fn settle_inprivate<R: Runtime>(app: &tauri::AppHandle<R>, answer: Option<InPrivate>) {
        note(&format!("[webview] InPrivate: {answer:?}"));
        let verdict = inprivate_verdict(answer);
        if let Err(guard) = verdict {
            note(&format!("[webview] blocked: {}", guard.name()));
        }
        app.state::<Shell>().protection.check.set(verdict);
    }

    /// The handlers, on the web view's own thread (the main thread, inside `with_webview`). A failed
    /// process is handled on the async runtime (`web_view_failed` may renew a reading).
    fn attach<R: Runtime>(
        controller: &ICoreWebView2Controller,
        guards: &Arc<Guards>,
        app: tauri::AppHandle<R>,
    ) -> windows_core::Result<()> {
        let keys = Arc::clone(guards);
        let keys = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| match args {
            Some(args) => stop_key(&args, &keys.stopped),
            None => Ok(()),
        }));
        let menus = Arc::clone(guards);
        let menus = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| match args {
            Some(args) => filter_menu(&args, &menus.stopped),
            None => Ok(()),
        }));
        let saves = Arc::clone(guards);
        let saves = SaveAsUIShowingEventHandler::create(Box::new(move |_, args| match args {
            Some(args) => cancel_save_as(&args, &saves.stopped),
            None => Ok(()),
        }));
        let failures = Arc::clone(guards);
        let failures = ProcessFailedEventHandler::create(Box::new(move |_, _| {
            let (app, guards) = (app.clone(), Arc::clone(&failures));
            tauri::async_runtime::spawn(async move {
                let held = app.try_state::<InstanceLock>().is_some();
                web_view_failed(&app.state::<Shell>(), &guards, held).await;
            });
            Ok(())
        }));
        let mut token = 0i64;
        // SAFETY: COM calls on the web view's own thread (the main thread, where Tauri runs
        // `with_webview`), on the controller Tauri hands over, which is alive while it runs; the
        // handlers are COM objects the calls keep, and the token is a local each call writes.
        unsafe {
            // The keys: wry installs no handler of its own (§3.2).
            controller.add_AcceleratorKeyPressed(&keys, &mut token)?;
            let webview = controller.CoreWebView2()?;
            match webview.cast::<ICoreWebView2_11>() {
                Ok(webview) => webview.add_ContextMenuRequested(&menus, &mut token)?,
                Err(_) => {
                    note("[webview] no ICoreWebView2_11: the default context menus are off");
                    webview
                        .Settings()?
                        .SetAreDefaultContextMenusEnabled(false)?;
                }
            }
            match webview.cast::<ICoreWebView2_25>() {
                Ok(webview) => webview.add_SaveAsUIShowing(&saves, &mut token)?,
                Err(_) => note(
                    "[webview] no ICoreWebView2_25: Save As is stopped at its keys and in the menu",
                ),
            }
            webview.add_ProcessFailed(&failures, &mut token)?;
        }
        Ok(())
    }

    /// Whether a modifier key is down, by this thread's keyboard state.
    fn key_down(key: VIRTUAL_KEY) -> bool {
        // SAFETY: reads the calling thread's keyboard state; no pointer is passed.
        unsafe { GetKeyState(i32::from(key.0)) < 0 }
    }

    /// AcceleratorKeyPressed: takes the browser's action away from Ctrl+P, Ctrl+Shift+P, Ctrl+S and
    /// Ctrl+Shift+S (`stops_key`); the page still gets the key. `Handled` where
    /// `IsBrowserAcceleratorKeyEnabled` is missing.
    fn stop_key(
        args: &ICoreWebView2AcceleratorKeyPressedEventArgs,
        stopped: &Stopped,
    ) -> windows_core::Result<()> {
        // SAFETY: COM calls on the web view's thread, inside the event, with the arguments WebView2
        // passes to it, into locals they write.
        unsafe {
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
            args.KeyEventKind(&mut kind)?;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN
            {
                return Ok(());
            }
            let mut key = 0u32;
            args.VirtualKey(&mut key)?;
            if !stops_key(
                key,
                key_down(VK_CONTROL),
                key_down(VK_SHIFT),
                key_down(VK_MENU),
            ) {
                return Ok(());
            }
            match args.cast::<ICoreWebView2AcceleratorKeyPressedEventArgs2>() {
                Ok(args) => args.SetIsBrowserAcceleratorKeyEnabled(false)?,
                Err(_) => args.SetHandled(true)?,
            }
        }
        Stopped::count(&stopped.keys, 1);
        note(&stopped.line());
        Ok(())
    }

    /// ContextMenuRequested: keeps only the commands `MENU_ITEMS_KEPT` names (`keeps_menu_item`):
    /// by name and kind, so that a submenu, whose children are not read, goes whatever its name
    /// (RV-G2-B1). A menu that cannot be read through is not shown at all (`Handled`).
    fn filter_menu(
        args: &ICoreWebView2ContextMenuRequestedEventArgs,
        stopped: &Stopped,
    ) -> windows_core::Result<()> {
        let mut removed = 0;
        // SAFETY: COM calls on the web view's thread, inside the event, with the arguments WebView2
        // passes to it; each name WebView2 allocates is taken (and freed) by take_pwstr, and each
        // kind is written into a local.
        let filtered: windows_core::Result<()> = unsafe {
            (|| {
                let items = args.MenuItems()?;
                let mut count = 0u32;
                items.Count(&mut count)?;
                for index in (0..count).rev() {
                    let item = items.GetValueAtIndex(index)?;
                    let mut name = PWSTR::null();
                    item.Name(&mut name)?;
                    let name = take_pwstr(name);
                    let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
                    item.Kind(&mut kind)?;
                    if !keeps_menu_item(&name, menu_item_kind(kind)) {
                        items.RemoveValueAtIndex(index)?;
                        removed += 1;
                    }
                }
                Ok(())
            })()
        };
        if removed > 0 {
            Stopped::count(&stopped.menu_items, removed);
            note(&stopped.line());
        }
        if filtered.is_err() {
            // SAFETY: as above.
            unsafe { args.SetHandled(true)? };
        }
        Ok(())
    }

    /// An item's kind as `keeps_menu_item` reads it; none for a kind this build does not know.
    fn menu_item_kind(kind: COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND) -> Option<MenuItemKind> {
        match kind {
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_COMMAND => Some(MenuItemKind::Command),
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_CHECK_BOX => Some(MenuItemKind::CheckBox),
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_RADIO => Some(MenuItemKind::Radio),
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR => Some(MenuItemKind::Separator),
            COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SUBMENU => Some(MenuItemKind::Submenu),
            _ => None,
        }
    }

    /// SaveAsUIShowing: cancelled every time (§3.10).
    fn cancel_save_as(
        args: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2SaveAsUIShowingEventArgs,
        stopped: &Stopped,
    ) -> windows_core::Result<()> {
        // SAFETY: a COM call on the web view's thread, inside the event, with its arguments.
        unsafe { args.SetCancel(true)? };
        Stopped::count(&stopped.save_as, 1);
        note(&stopped.line());
        Ok(())
    }

    /// The InPrivate check's reading: `ICoreWebView2_13::Profile()`, then `IsInPrivateModeEnabled`.
    fn inprivate(controller: &ICoreWebView2Controller) -> InPrivate {
        // SAFETY: COM calls on the web view's own thread, on the controller Tauri hands over, into
        // a local BOOL.
        unsafe {
            let Ok(webview) = controller.CoreWebView2() else {
                return InPrivate::Failed;
            };
            let Ok(webview) = webview.cast::<ICoreWebView2_13>() else {
                return InPrivate::NoInterface;
            };
            let Ok(profile) = webview.Profile() else {
                return InPrivate::Failed;
            };
            let mut enabled = BOOL::default();
            match profile.IsInPrivateModeEnabled(&mut enabled) {
                Ok(()) => InPrivate::Read(enabled.as_bool()),
                Err(_) => InPrivate::Failed,
            }
        }
    }

    /// The environment, made on this thread's single-threaded apartment, which it enters first as
    /// wry-0.58.2's `new_in_hwnd` does before an environment of its own (`src/webview2/mod.rs:127`).
    /// In setup the main thread has not entered COM yet: tao enters it only as it makes the window,
    /// and WebView2 makes no environment on a thread outside COM (run 50508150298: setup failed,
    /// and both shells exited with 101 at start). COM stays entered for the process's life, as
    /// wry leaves it, and the window's build finds it entered.
    pub(crate) fn environment(
        folder: Option<&Path>,
        arguments: &str,
    ) -> Result<ICoreWebView2Environment, String> {
        // SAFETY: enters this thread's single-threaded apartment, as wry does: S_FALSE where it
        // has already; where the thread is in the multithreaded one, WebView2's call below fails.
        let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
        made_in(folder, arguments)
    }

    /// WebView2's calls alone, on this thread as it is (`environment` enters the apartment first):
    /// the environment as wry-0.58.2's `create_environment` makes it (`src/webview2/mod.rs:332-410`),
    /// with the shell's arguments, extensions off, the user's language, the default scroll bar
    /// style, and custom crash reporting on: WebView2's crash reports stay on the PC.
    pub(crate) fn made_in(
        folder: Option<&Path>,
        arguments: &str,
    ) -> Result<ICoreWebView2Environment, String> {
        let folder = folder.map(HSTRING::from).unwrap_or_default();
        let (sent, made) = mpsc::channel();
        let options = CoreWebView2EnvironmentOptions::default();
        let handler = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(
            move |error, environment| {
                let made = error
                    .and_then(|()| environment.ok_or_else(|| windows_core::Error::from(E_POINTER)));
                sent.send(made)
                    .map_err(|_| windows_core::Error::from(E_UNEXPECTED))
            },
        ));
        // SAFETY: the options' setters write cells nothing reads until the call below; the call
        // runs on the main thread (setup), with a folder string that outlives it, and its handler
        // only sends what WebView2 gives it. wait_with_pump pumps this thread's messages until it
        // has.
        unsafe {
            options.set_additional_browser_arguments(arguments.to_owned());
            options.set_are_browser_extensions_enabled(false);
            options.set_language(user_language());
            options.set_scroll_bar_style(COREWEBVIEW2_SCROLLBAR_STYLE_DEFAULT);
            options.set_is_custom_crash_reporting_enabled(true);
            CreateCoreWebView2EnvironmentWithOptions(
                PCWSTR::null(),
                &folder,
                &ICoreWebView2EnvironmentOptions::from(options),
                &handler,
            )
            .map_err(|error| error.to_string())?;
        }
        webview2_com::wait_with_pump(made)
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())
    }

    /// The user's interface language, as wry gives WebView2 (`GetUserDefaultUILanguage`, then
    /// `LCIDToLocaleName`), without the buffer's trailing NULs.
    fn user_language() -> String {
        let mut name = [0u16; MAX_LOCALE_NAME as usize];
        // SAFETY: a buffer of MAX_LOCALE_NAME units, which the call writes within its length.
        unsafe {
            LCIDToLocaleName(
                u32::from(GetUserDefaultUILanguage()),
                Some(&mut name),
                LOCALE_ALLOW_NEUTRAL_NAMES,
            );
        }
        let end = name
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(name.len());
        String::from_utf16_lossy(&name[..end])
    }

    /// The app's AUMID when it runs packaged; none otherwise.
    fn aumid() -> Option<String> {
        let mut length = 0u32;
        // SAFETY: a writable length and no buffer: asks for the length.
        let error = unsafe { GetCurrentApplicationUserModelId(&mut length, None) };
        if error != ERROR_INSUFFICIENT_BUFFER || length == 0 {
            return None;
        }
        let mut buffer = vec![0u16; length as usize];
        // SAFETY: a buffer of the length asked for.
        let error = unsafe {
            GetCurrentApplicationUserModelId(&mut length, Some(PWSTR(buffer.as_mut_ptr())))
        };
        if error != ERROR_SUCCESS {
            return None;
        }
        let end = buffer
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(buffer.len());
        String::from_utf16(&buffer[..end])
            .ok()
            .filter(|aumid| !aumid.is_empty())
    }

    /// One policy value, under `hive`: absent, its text (a string value), or unreadable (any other
    /// type, or an error), which counts as set.
    fn read_value(hive: Hive, key: &str, name: &str) -> RegistryValue {
        let root = match hive {
            Hive::LocalMachine => HKEY_LOCAL_MACHINE,
            Hive::CurrentUser => HKEY_CURRENT_USER,
        };
        let (key, name) = (HSTRING::from(key), HSTRING::from(name));
        let flags = RRF_RT_ANY | RRF_NOEXPAND;
        let absent =
            |error: WIN32_ERROR| error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND;
        let text = |kind: REG_VALUE_TYPE| kind == REG_SZ || kind == REG_EXPAND_SZ;
        let mut kind = REG_VALUE_TYPE::default();
        let mut size = 0u32;
        // SAFETY: NUL-terminated names, a writable type and size, no buffer: asks for the size.
        let error = unsafe {
            RegGetValueW(
                root,
                &key,
                &name,
                flags,
                Some(&mut kind),
                None,
                Some(&mut size),
            )
        };
        if absent(error) {
            return RegistryValue::Absent;
        }
        if error != ERROR_SUCCESS || !text(kind) || size > 1 << 16 {
            return RegistryValue::Unreadable;
        }
        let mut data = vec![0u16; (size as usize).div_ceil(2).max(1)];
        let mut bytes = u32::try_from(data.len() * 2).unwrap_or(u32::MAX);
        // SAFETY: a buffer of `bytes` bytes, which the call writes within.
        let error = unsafe {
            RegGetValueW(
                root,
                &key,
                &name,
                flags,
                Some(&mut kind),
                Some(data.as_mut_ptr().cast::<c_void>()),
                Some(&mut bytes),
            )
        };
        if absent(error) {
            return RegistryValue::Absent;
        }
        if error != ERROR_SUCCESS || !text(kind) {
            return RegistryValue::Unreadable;
        }
        data.truncate(bytes as usize / 2);
        let end = data
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(data.len());
        match String::from_utf16(&data[..end]) {
            Ok(text) => RegistryValue::Text(text),
            Err(_) => RegistryValue::Unreadable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};
    use std::fs;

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

    /// Run 50508150298 (both shells exited with 101 at start): setup makes the environment on the
    /// main thread before the window, when that thread has not entered COM yet. On such a thread,
    /// here a new one, WebView2's calls alone make no environment; `environment` enters the
    /// thread's single-threaded apartment first and makes it, and its crash-report folder, with
    /// custom crash reporting on, lies inside the web folder, so that a Memory start goes on (§3.4).
    /// Windows only, with the PC's WebView2 runtime; each try is bounded.
    #[cfg(windows)]
    #[test]
    fn environment_needs_the_apartment() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("webview").join("aaaaaaaaaaaaaaaa");
        fs::create_dir_all(&folder).unwrap();
        // On a thread that has not entered COM, as the main thread in setup: no environment.
        let at = folder.clone();
        let alone = on_new_thread(move || win::made_in(Some(&at), WRY_DEFAULT_ARGS).map(|_| ()));
        assert!(
            alone.is_err(),
            "WebView2 made an environment on a thread outside COM"
        );
        // The apartment entered first: made, its crash reports inside the web folder.
        let at = folder.clone();
        let made = on_new_thread(move || {
            win::environment(Some(&at), WRY_DEFAULT_ARGS).map(|environment| {
                let reports = crate::web_folder::webview2::crash_reports(&environment);
                judge_crash_folder(Mode::Memory, &at, reports.as_deref(), |_| false)
            })
        });
        assert_eq!(made, Ok(Ok(CrashReports::Inside)));
    }

    /// `run` on a new thread, which has entered no COM apartment; its outcome within 60 s.
    #[cfg(windows)]
    fn on_new_thread<T: Send + 'static>(run: impl FnOnce() -> T + Send + 'static) -> T {
        let (sent, outcome) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = sent.send(run());
        });
        outcome
            .recv_timeout(Duration::from_secs(60))
            .expect("an outcome within 60 s")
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
        // Disk's, from the moment its copy may not stay (RV-G2-C1): due at once, then every 60 s.
        let mut now = Cleanup::at_once(s(300));
        assert_eq!(now.next(s(300)), s(0));
        assert!(now.due(s(300)));
        assert!(!now.due(s(301)));
        assert_eq!(now.next(s(301)), s(59));
        assert!(now.due(s(360)));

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

        // The running process's deletion (`Guards`, window.rs), in Memory: started once, moved by
        // a failed process, and run at exit, its count kept for the log.
        let running = root.path().join("Crashpad-running");
        fs::create_dir_all(running.join("reports")).unwrap();
        fs::write(running.join("reports").join("b.dmp"), b"dump").unwrap();
        fs::write(running.join("settings.dat"), b"x").unwrap();
        let guards = Arc::new(Guards::default());
        assert!(guards.delete_reports_in(running.clone()));
        assert!(
            !guards.delete_reports_in(root.path().to_path_buf()),
            "one folder per process"
        );
        guards.process_failed();
        guards.at_exit();
        assert!(running.is_dir());
        assert_eq!(
            fs::read_dir(&running).unwrap().count(),
            0,
            "deleted at exit"
        );
        // Counted as the sweep counts: each entry directly under the folder.
        assert_eq!(guards.stopped.reports_deleted.load(Ordering::Relaxed), 2);
        assert!(kept.join("member.txt").exists(), "only the folder given");
        // Without a folder (a folder that blocked the start), the exit deletes nothing.
        let disk = Guards::default();
        disk.process_failed();
        disk.at_exit();
        assert_eq!(disk.stopped.reports_deleted.load(Ordering::Relaxed), 0);
        assert!(disk.stopped.line().contains("crash reports deleted: 0"));
        // In Disk the folder is kept: a failure and the exit delete nothing until the deletions
        // start (`delete_reports_now`, RV-G2-C1), once.
        let kept_reports = root.path().join("Crashpad-kept");
        fs::create_dir_all(&kept_reports).unwrap();
        fs::write(kept_reports.join("c.dmp"), b"dump").unwrap();
        let disk = Arc::new(Guards::default());
        assert!(!disk.delete_reports_now(), "no folder kept yet");
        assert!(disk.keep_reports_in(kept_reports.clone()));
        assert!(disk.keeps_reports());
        disk.process_failed();
        disk.at_exit();
        assert_eq!(fs::read_dir(&kept_reports).unwrap().count(), 1, "kept");
        assert!(disk.delete_reports_now());
        assert!(!disk.delete_reports_now(), "started once");
        assert!(!disk.keeps_reports());
        disk.at_exit();
        assert_eq!(fs::read_dir(&kept_reports).unwrap().count(), 0);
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
            assert!(keeps_menu_item(name, Some(MenuItemKind::Command)), "{name}");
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
            assert!(
                !keeps_menu_item(name, Some(MenuItemKind::Command)),
                "{name}"
            );
        }
    }

    /// RV-G2-B1: WebView2 names every item of the spelling group `spellCheck`
    /// (ICoreWebView2ContextMenuItem::get_Name: "spellcheck items will be spellCheck"): the
    /// suggestions, which only replace text, and Add to dictionary, which writes the word to the
    /// profile's custom dictionary in the web folder and to the Windows spellchecker's own, under
    /// %APPDATA%\Microsoft\Spelling, outside every folder the app sweeps. A name cannot tell them
    /// apart, so the menu keeps none of them, on every PC.
    #[test]
    fn the_menu_keeps_no_spelling_item() {
        assert!(!MENU_ITEMS_KEPT.contains(&"spellCheck"));
        assert!(
            !keeps_menu_item("spellCheck", Some(MenuItemKind::Command)),
            "the spelling group"
        );
        // Only a command is kept: a submenu's children are never read, so a submenu goes whatever
        // its name, and so do check boxes, radio items, separators and a kind not known here.
        for name in MENU_ITEMS_KEPT {
            assert!(keeps_menu_item(name, Some(MenuItemKind::Command)), "{name}");
            for kind in [
                Some(MenuItemKind::Submenu),
                Some(MenuItemKind::CheckBox),
                Some(MenuItemKind::Radio),
                Some(MenuItemKind::Separator),
                None,
            ] {
                assert!(!keeps_menu_item(name, kind), "{name}: {kind:?}");
            }
        }
    }
}
