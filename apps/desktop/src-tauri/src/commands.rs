//! The commands the web view may call, each granted by name in capabilities/main.json. Nothing
//! else of the native side is reachable from it: no file system, shell, process, HTTP or updater
//! plugin permissions are granted.
//!
//! The session (docs/2.0/decisions/0006-desktop-auth.md; PLAN-phase8.md 8k, desktop-session
//! §3.4). The session record (src/session.rs) holds the token; the server client (src/server.rs)
//! only sends. No reply, status or error carries a token.
//!   - `session_status` shows the record, a live one only while its member owns the window's web
//!     folder (LP1); its first call in a process makes the members' pictures match it, and with
//!     `refresh` it asks the server for the session (K6), saying whether the server answered
//!     (X13) and, when the answer updated the record, the server's time (X10). With `write` it
//!     gives a sync write's permit (X8; client.md 3.3).
//!   - `sign_in` takes an attempt id: one sign-in runs at a time, and an attempt sent twice gets
//!     the first one's outcome, with no second request (K11). The pending end goes first. Its
//!     commit keeps the web folder's one owner (8p; local-protection §3.4): the same member keeps
//!     the folder, a folder with no owner is claimed, and another member's sign-in writes a new
//!     folder and restarts the app.
//!   - `sign_out` is native first and never waits on the network (K2): a new folder with no owner,
//!     the record's token (a live one or one an ended record kept) to the pending end, the
//!     members' pictures out, then the restart; the next process sends the server's end.
//!   - `server_request` sends the action call and phase 9's three sync routes alone (K6;
//!     `PAGE_REQUESTS`), with the live session's token. A 401 ends only the session it was sent
//!     with: `account-ended` removes the record and restarts the app (K3), any other 401 ends a
//!     live one, keeping its token for the end check. A sync route's 200 is stamped as it arrives
//!     (`Connection`, src/connection.rs), so that the page reports it applied by its stamp.
//!   - `connection_state` gives the connection state (client.md 3.8): how old the last applied
//!     pull is, whether the window is locked and visible, its wakes and page loads. The page reports
//!     an answer applied there by its stamp, and waits there for the next change (the long-poll).
//!     Every change of the session locks it (X11, `session_changed`).
//!   - Identity changes (a sign-in's commit, a sign-out, a removal) take the `identity` lock and
//!     write `web-folder.json` before the record, so that a process cut after any step leaves what
//!     the next start finishes (local-protection §3.5). Once one has asked for the restart, the
//!     commands send nothing more: the status says `restarting`, and the others answer kind
//!     `restarting`.
//!   - The end check asks the server about an ended record's token: once at each start, after a
//!     sign-in that did not succeed (at most once a minute), and when the window regains focus (at
//!     most hourly). Only `account-ended` acts.
//!   - Any token the shell lets go of while the server may still hold its session goes to the
//!     pending end (K12), which is sent after the window is built and before any sign-in: an ended
//!     record's too, because the device's clock alone may have ended it.
//!
//! The commands run on `Host`, the app (`AppHandle`) or a test's own (tests/commands.rs).

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, Runtime, Window, WindowEvent};
use tauri_plugin_updater::Update;

use crate::connection::{
    self, Connection, NotRelayed, Snapshot as ConnectionSnapshot, LONG_POLL_LIMIT,
};
use crate::error::{Error, Result};
use crate::images::Images;
use crate::instance::InstanceLock;
use crate::protection::{Reading, Reason, Residual};
use crate::server::{
    image_session, PictureGate, ServerClient, Upstream, PAGE_REQUESTS, SYNC_PULL, SYNC_SNAPSHOT,
    SYNC_START,
};
use crate::session::{
    self, device_expiry, reduce_facts, retention_days, Facts, Found, Keep, Live, Moved, Sessions,
    Token, DEFAULT_RETENTION_DAYS, END_CHECK_FOCUS_GAP_MS, END_CHECK_REFUSAL_GAP_MS,
    MAX_LIFETIME_MS,
};
use crate::updates::{self, UpdateInfo};
use crate::web_folder::{
    self, owner_tag, FolderCheck, FolderId, FolderState, Holder, Mode, Notice, OwnerTag, Started,
};
use crate::webview_env::ProtectionCheck;
use crate::window_state;

/// The longest username a sign-in sends, in bytes; a longer one is refused and nothing is sent.
pub const MAX_USERNAME_BYTES: usize = 256;
/// The longest password a sign-in sends, in bytes.
pub const MAX_PASSWORD_BYTES: usize = 1_024;
/// The most characters of a refused sign-in's code or text the page gets.
pub const REFUSAL_TEXT_CHARS: usize = 300;
/// How long `sign_in` and `session_status` wait for the folder check's result (local-protection
/// §3.3): with none by then, the folder is unknown.
pub const FOLDER_CHECK_LIMIT: Duration = Duration::from_secs(5);
/// How long after an identity change's reply the process restarts (K2): the reply reaches the page
/// first.
pub const RESTART_DELAY: Duration = Duration::from_millis(100);
/// How long `sign_in` and `session_status` wait for the start's protection checks (8ab: WebView2's
/// policies, its crash-report folder, and in Memory the InPrivate check): with no result by then,
/// the start is blocked (`protection`).
pub const PROTECTION_CHECK_LIMIT: Duration = Duration::from_secs(5);
/// How long a full confirming reading serves the writes of member data (encryption-gate.md §2.4),
/// counted from when the reading began (RV-G2-A3).
pub const READING_FRESH_FOR: Duration = Duration::from_secs(60);
/// How long a write waits for a staler reading to be renewed (encryption-gate.md §2.4).
pub const RENEW_LIMIT: Duration = Duration::from_secs(5);
/// How fresh a full confirming reading must be for a sync write's permit (X8; client.md 3.3),
/// counted from when it began. The page commits only while the reading is younger than
/// `READING_FRESH_FOR`, so a permit leaves its transaction at least 15 s, within ADR 0032's 60 s.
pub const PERMIT_FRESH_FOR: Duration = Duration::from_secs(45);
/// Phase 9's copy-only routes (encryption-gate.md §2.5; server.md 3.5): the sync start, its
/// snapshot pages (a full sync's, a refill's, a growth read's) and its pulls, each also a
/// `PAGE_REQUESTS` entry. Their answers are refused, rather than relayed unmarked, when the disk
/// may not take them; their 200s are stamped (`Connection`).
pub const COPY_ONLY_ROUTES: &[(&str, &str)] = &[
    ("POST", SYNC_START),
    ("POST", SYNC_SNAPSHOT),
    ("POST", SYNC_PULL),
];

/// The shell's clocks: the device's time in milliseconds since the epoch, which the session
/// record's rules read (src/session.rs), and a steady clock for the end check's gaps, which a
/// change of the device's time cannot move. Tests give their own.
#[derive(Clone)]
pub struct Clock {
    wall: Arc<dyn Fn() -> i64 + Send + Sync>,
    steady: Arc<dyn Fn() -> Duration + Send + Sync>,
}

impl Clock {
    pub fn system() -> Clock {
        let start = std::time::Instant::now();
        Clock::new(
            || {
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
            },
            move || start.elapsed(),
        )
    }

    pub fn new(
        wall: impl Fn() -> i64 + Send + Sync + 'static,
        steady: impl Fn() -> Duration + Send + Sync + 'static,
    ) -> Clock {
        Clock {
            wall: Arc::new(wall),
            steady: Arc::new(steady),
        }
    }

    pub fn now(&self) -> i64 {
        (self.wall)()
    }

    pub fn steady(&self) -> Duration {
        (self.steady)()
    }
}

/// An update found by `update_check`, kept until `update_install` takes it, and the session's
/// generation: each change of the session adds one and drops the update, so no update outlives
/// the session it was checked with, and a check that was out across a change keeps nothing
/// (P8D-06).
pub struct PendingUpdate<U = Update> {
    generation: u64,
    update: Option<U>,
}

impl<U> Default for PendingUpdate<U> {
    fn default() -> Self {
        PendingUpdate {
            generation: 0,
            update: None,
        }
    }
}

impl<U> PendingUpdate<U> {
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// The session changed: a new generation, and no update.
    pub fn changed(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.update = None;
    }

    /// Keeps `update`, found with the session of `generation`, unless the session changed since.
    pub fn keep(&mut self, generation: u64, update: Option<U>) -> Result<()> {
        if generation != self.generation {
            return Err(Error::Update(
                "the session changed during the check; check again".into(),
            ));
        }
        self.update = update;
        Ok(())
    }

    pub fn take(&mut self) -> Option<U> {
        self.update.take()
    }
}

/// What started an end check (PLAN-phase8.md K3).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trigger {
    /// The process's start, after the window: once.
    Start,
    /// A sign-in that did not succeed: at most once a minute.
    Refused,
    /// The window regained focus: at most once an hour after any end check.
    Focus,
}

/// What an end check did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EndCheck {
    /// Not run: stopped for this process, another running, not due, or no session here.
    Skipped,
    /// No ended record holds a token: nothing was sent.
    NoToken,
    /// Sent, and no answer came back: nothing changes.
    Unanswered,
    /// Answered with this status, which changes nothing.
    Kept(u16),
    /// Answered `account-ended`: the record that held the token is removed.
    Removed,
}

/// The end check's state: one at a time, the start's once, and the times the last ones went out.
#[derive(Default)]
struct EndChecks {
    running: AtomicBool,
    /// The start failed to end the record: no end check runs in this process (8o sets it).
    off: AtomicBool,
    started: AtomicBool,
    /// When the last end check went out, and the last after a refused sign-in (steady time).
    last: Mutex<Option<Duration>>,
    last_refused: Mutex<Option<Duration>>,
}

/// Clears the running flag when the end check ends, however it ends.
struct Running<'a>(&'a AtomicBool);

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl EndChecks {
    fn begin(&self) -> Option<Running<'_>> {
        self.running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .ok()
            .map(|_| Running(&self.running))
    }

    /// Whether an end check of `trigger` may go out at `now`.
    fn due(&self, trigger: Trigger, now: Duration) -> bool {
        let gap_passed = |last: Option<Duration>, gap: i64| {
            let gap = Duration::from_millis(u64::try_from(gap).unwrap_or(u64::MAX));
            last.is_none_or(|last| now.saturating_sub(last) >= gap)
        };
        match trigger {
            Trigger::Start => !self.started.swap(true, Ordering::SeqCst),
            Trigger::Refused => gap_passed(*lock(&self.last_refused), END_CHECK_REFUSAL_GAP_MS),
            Trigger::Focus => gap_passed(*lock(&self.last), END_CHECK_FOCUS_GAP_MS),
        }
    }

    fn sent(&self, trigger: Trigger, now: Duration) {
        *lock(&self.last) = Some(now);
        if trigger == Trigger::Refused {
            *lock(&self.last_refused) = Some(now);
        }
    }
}

/// What a write of member data may do in this process now (encryption-gate.md §2.4, §2.5).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WriteGate {
    /// A Memory process, or a start whose protection checks blocked it: nothing goes to the disk.
    Memory,
    /// A Disk process before `changed`, under a full confirming reading no older than
    /// `READING_FRESH_FOR`.
    Disk,
    /// A Disk process after a reading refused (`changed`): nothing more goes to the disk.
    Changed,
    /// A Disk process whose reading before this write failed: held this time only; the next write
    /// reads again.
    Unread,
}

/// A relayed route, as the relay's mark treats it (encryption-gate.md §2.5).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Route {
    /// The action call (`server::PAGE_REQUESTS`).
    Action,
    /// One of phase 9's copy-only routes (`COPY_ONLY_ROUTES`).
    CopyOnly,
    /// Any other relayed route.
    Other,
}

/// The route of a relayed request.
pub fn route_of(method: &str, path: &str) -> Route {
    if COPY_ONLY_ROUTES.contains(&(method, path)) {
        Route::CopyOnly
    } else if PAGE_REQUESTS.contains(&(method, path)) {
        Route::Action
    } else {
        Route::Other
    }
}

/// The relay's mark for an answer on `route` under `gate` (encryption-gate.md §2.5): `disk` true
/// only under `WriteGate::Disk`. After `changed`, or when the reading before it failed, a
/// copy-only route's answer is refused (`protectionChanged`, `protectionUnread`), and any other
/// answer is relayed with `disk: false`. In Memory nothing is refused.
pub fn relay(route: Route, gate: WriteGate) -> Result<bool> {
    match (gate, route) {
        (WriteGate::Disk, _) => Ok(true),
        (WriteGate::Changed, Route::CopyOnly) => Err(Error::ProtectionChanged),
        (WriteGate::Unread, Route::CopyOnly) => Err(Error::ProtectionUnread),
        _ => Ok(false),
    }
}

/// A reading the shell asks for before a write when the last full confirming one is staler than
/// `READING_FRESH_FOR` (on Windows, `Protection::read` over the gate list and the profile's
/// folders; tests give their own). Run on a blocking thread, waited for up to `RENEW_LIMIT`.
pub type Renewer = Arc<dyn Fn() -> Reading + Send + Sync>;

/// What a Disk process does once `changed` (`ProtectionState::when_changed`): window.rs's starts
/// the deletion of WebView2's crash reports in the web folder (`webview_env::follow_reports`,
/// RV-G2-C1). It may run more than once.
pub type ChangedHook = Arc<dyn Fn() + Send + Sync>;

/// The drive's protection as this process read it (K17; encryption-gate.md §2.4, §2.5, §3.11):
/// the mode the start decided, which never changes within a process; the latest reading with the
/// steady time it began; the last full reading that confirmed; whether a reading refused
/// (in Disk, `changed`); the residual places; whether the start removed a disk copy; and the
/// start's protection checks (8ab).
#[derive(Default)]
pub struct ProtectionState {
    mode: OnceLock<Mode>,
    readings: Mutex<Readings>,
    /// The start's protection checks (`webview_env`): `blocked` with reason `protection` until
    /// they pass.
    pub check: ProtectionCheck,
    removed: AtomicBool,
    renewer: OnceLock<Renewer>,
    /// One renewal at a time: a write that finds one running waits for it, then uses its reading.
    renewing: tokio::sync::Mutex<()>,
}

/// Each reading is kept with the steady time it began (RV-G2-A3), not the time it was recorded: a
/// reading's answers can come up to `RENEW_LIMIT` after its start, and a write rests on what the
/// drive was then.
#[derive(Default)]
struct Readings {
    latest: Option<(Reading, Duration)>,
    /// When the last full reading that confirmed began, and whether it confirmed the profile's
    /// volumes (`keep_snapshot`, §2.2).
    confirmed: Option<(Duration, bool)>,
    /// A full reading refused: in a Disk process, `changed` (§2.5).
    refused: bool,
    /// The residual places that are not confirmed, from the latest full reading (§2.3), with the
    /// steady time it began: a later reading that is not full (item 6's, RV-E-B2) leaves them.
    residual: Option<(Duration, Vec<Residual>)>,
    /// Run once `changed` (`when_changed`): kept under the same lock as `refused`, so that a hook
    /// set as a reading refuses is run by one of the two, or both.
    on_changed: Option<ChangedHook>,
}

impl ProtectionState {
    /// Sets the mode: the first one set stays. Whether this call set it.
    pub fn set_mode(&self, mode: Mode) -> bool {
        self.mode.set(mode).is_ok()
    }

    /// The mode: Memory until the start has set it.
    pub fn mode(&self) -> Mode {
        self.mode.get().copied().unwrap_or(Mode::Memory)
    }

    /// The latest reading, with the steady time it began.
    pub fn latest(&self) -> Option<(Reading, Duration)> {
        lock(&self.readings).latest.clone()
    }

    /// Keeps `reading`, which began at `began`. A full reading that confirms serves the writes for
    /// `READING_FRESH_FOR` from `began`; one that refuses sets `changed` in a Disk process; one
    /// that fails (no reading) changes neither. A reading that began before the latest (the
    /// start's full reading, completed on its own thread after a write's renewal) replaces neither
    /// the latest nor the confirming one; a refusal still sets `changed`, and becomes the latest
    /// whenever it began, so that the status's reason and drive say what refused. The residual
    /// places are the latest full reading's, by when each began as for the confirming one: a later
    /// reading that is not full (item 6's, RV-E-B2) leaves them to a full one that began before it.
    /// Whether this reading set `changed`.
    fn record(&self, reading: Reading, began: Duration) -> bool {
        let mut readings = lock(&self.readings);
        let was = readings.refused;
        let refusal = reading.full && !reading.decision.confirmed && reading.decision.refused;
        let newest = refusal
            || readings
                .latest
                .as_ref()
                .is_none_or(|(_, latest)| began >= *latest);
        if reading.full {
            if reading.decision.confirmed {
                if readings.confirmed.is_none_or(|(at, _)| began >= at) {
                    readings.confirmed = Some((began, reading.profile_confirmed == Some(true)));
                }
            } else if reading.decision.refused {
                readings.refused = true;
            }
            if refusal
                || readings
                    .residual
                    .as_ref()
                    .is_none_or(|(latest, _)| began >= *latest)
            {
                readings.residual = Some((began, reading.residual.clone()));
            }
        }
        if newest {
            readings.latest = Some((reading, began));
        }
        !was && readings.refused && self.mode() == Mode::Disk
    }

    /// The protection checks blocked this start (`protection`).
    pub fn blocked(&self) -> bool {
        matches!(self.check.get(), Some(Err(_)))
    }

    /// Nothing of a member's goes to the disk in this process: Memory, or a blocked start.
    pub fn memory_only(&self) -> bool {
        self.mode() == Mode::Memory || self.blocked()
    }

    /// `changed` (§2.5): a Disk process in which a reading refused.
    pub fn changed(&self) -> bool {
        self.mode() == Mode::Disk && lock(&self.readings).refused
    }

    /// This start condemned a folder used in Disk mode (§3.1, §5.3): the status says `removed`.
    pub fn mark_removed(&self) {
        self.removed.store(true, Ordering::SeqCst);
    }

    pub fn removed(&self) -> bool {
        self.removed.load(Ordering::SeqCst)
    }

    /// The reading a write renews a stale one with; the first set stays.
    pub fn set_renewer(&self, renewer: Renewer) -> bool {
        self.renewer.set(renewer).is_ok()
    }

    /// Runs `hook` once `changed` (§2.5): now if it already is, otherwise after the reading that
    /// sets it (`Shell::record_reading`). The first hook set stays; whether this call set it.
    pub fn when_changed(&self, hook: ChangedHook) -> bool {
        let (set, now) = {
            let mut readings = lock(&self.readings);
            let set = readings.on_changed.is_none();
            if set {
                readings.on_changed = Some(Arc::clone(&hook));
            }
            (set, readings.refused && self.mode() == Mode::Disk)
        };
        if set && now {
            hook();
        }
        set
    }

    /// The hook `changed` runs, if one was set.
    fn changed_hook(&self) -> Option<ChangedHook> {
        lock(&self.readings).on_changed.clone()
    }

    /// What a write may do at `now` without a new reading; none when a Disk process's last full
    /// confirming reading is older than `READING_FRESH_FOR` (or there is none): then it reads first.
    pub fn settled(&self, now: Duration) -> Option<WriteGate> {
        self.settled_for(now, READING_FRESH_FOR)
            .map(|(gate, _)| gate)
    }

    /// `settled`, under a reading no older than `fresh_for`, with that reading's age at `now` in
    /// `Disk`: the write gate's 60 s, or the sync write permit's 45 s (X8).
    fn settled_for(
        &self,
        now: Duration,
        fresh_for: Duration,
    ) -> Option<(WriteGate, Option<Duration>)> {
        if self.memory_only() {
            return Some((WriteGate::Memory, None));
        }
        let readings = lock(&self.readings);
        if readings.refused {
            return Some((WriteGate::Changed, None));
        }
        let (at, _) = readings.confirmed?;
        let age = now.saturating_sub(at);
        (age <= fresh_for).then_some((WriteGate::Disk, Some(age)))
    }

    /// `keep_snapshot` (§2.2) at `now`: a Disk process, not blocked, before `changed`, under a full
    /// reading no older than `READING_FRESH_FOR` that confirmed the profile's volumes. Asked on the
    /// credentials thread at each write of the record; it never reads the drive itself (the
    /// commands renew a stale reading first, `Shell::write_gate`).
    pub fn keep_snapshot(&self, now: Duration) -> bool {
        self.settled(now) == Some(WriteGate::Disk)
            && lock(&self.readings)
                .confirmed
                .is_some_and(|(_, profile)| profile)
    }

    /// The status's `residual`: each residual place that is not confirmed, by kind and drive.
    fn residual(&self) -> Vec<ResidualPlace> {
        lock(&self.readings)
            .residual
            .iter()
            .flat_map(|(_, places)| places)
            .map(|residual| ResidualPlace {
                kind: residual.kind.name(),
                drive: residual.drive.map(|drive| drive.to_string()),
            })
            .collect()
    }

    /// The status's `reason` and `drive`: none and none when the latest reading confirms; its
    /// reason (unknown without one) and drive letter otherwise; unknown with no reading.
    fn reason_and_drive(&self) -> (Option<&'static str>, Option<String>) {
        match self.latest() {
            Some((reading, _)) if reading.decision.confirmed => (None, None),
            Some((reading, _)) => (
                Some(
                    reading
                        .decision
                        .reason
                        .map_or(Reason::Unknown.name(), Reason::name),
                ),
                reading.decision.drive.map(|drive| drive.to_string()),
            ),
            None => (Some(Reason::Unknown.name()), None),
        }
    }
}

/// The web folder the window uses, as the start settled it (8o; rows 3 to 10), whose state an
/// identity change writes (8p; local-protection §3.4).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WebFolder {
    /// The app's local data folder, which holds `web-folder.json`.
    pub app_folder: PathBuf,
    /// This build's server, as an origin: the state's `origin`.
    pub origin: String,
    /// The window's folder.
    pub folder: FolderId,
}

/// The steps of an identity change, in their order (local-protection §3.5): the state first, then
/// the record, then the members' pictures. A test's host can stop a change after any of them
/// (`Host::reached`), as a process cut there would stop.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    /// `web-folder.json` written (or its write failed).
    State,
    /// The record replaced, moved to the pending end or taken (or that failed).
    Record,
    /// The members' pictures moved.
    Pictures,
}

/// The native check's cut switch (RV-F2-1; scripts/native-check-local.mjs, LM15): with it, the
/// process stops after the step of an identity change that `CUT_VARIABLE` names in its environment
/// ("state", "record" or "pictures"), exiting at once with `CUT_EXIT_CODE`, as a process cut there
/// would stop. It is compiled only into the native check's own builds, with the `native-check-cuts`
/// feature that the WebDriver builds turn on (scripts/webdriver-build.mjs, and build-shells.mjs
/// --webdriver through it), D2's check package included, which the runner packs from the WebDriver
/// release shell (RV-F2-R2); the release build, its installer and anything uploaded have no switch,
/// whatever their environment holds.
pub const CUT_VARIABLE: &str = "UNIIVERSE_CUT_AFTER";
/// The exit code of a process the cut switch stopped.
pub const CUT_EXIT_CODE: i32 = 86;

/// The step the cut switch's `value` names (`CUT_VARIABLE`), if any.
pub fn cut_step(value: Option<&str>) -> Option<Step> {
    match value? {
        "state" => Some(Step::State),
        "record" => Some(Step::Record),
        "pictures" => Some(Step::Pictures),
        _ => None,
    }
}

/// The native side's state: the server client and the session record (each an error when this
/// build's server address, or the credential store, is unusable), the update found and its
/// generation, and the sign-in's, the refresh's, the pending end's and the end check's state.
pub struct Shell {
    pub server: std::result::Result<ServerClient, Error>,
    pub sessions: std::result::Result<Sessions, Error>,
    pub pending: Mutex<PendingUpdate>,
    /// One sign-in at a time (K11).
    pub sign_in_lock: tokio::sync::Mutex<()>,
    /// The last sign-in's attempt id and its outcome, which holds no token.
    pub last_attempt: Mutex<Option<(String, Result<SignInReply>)>>,
    /// One refresh at a time.
    pub refresh_lock: tokio::sync::Mutex<()>,
    /// The first `session_status` of the process has made the members' pictures match the record.
    pub reconciled: AtomicBool,
    /// One pending-end sender at a time.
    ends: tokio::sync::Mutex<()>,
    checks: EndChecks,
    clock: Clock,
    /// The folder check's result (8o; local-protection §3.3): set after the window is built, or
    /// by a start that fell back or could not end the record.
    pub data_folder: Arc<FolderCheck>,
    /// The drive's protection: the mode, the readings and the start's checks (8o, 8ab; K17).
    pub protection: Arc<ProtectionState>,
    /// The state file is a later build's (the start's row 2): the status answers `newer`.
    newer_state: AtomicBool,
    /// The early check's answer, until the first `session_status` with `refresh` takes it (K6).
    early: Mutex<Option<tokio::sync::oneshot::Receiver<Refresh>>>,
    /// One identity change at a time (8p; local-protection §3.4, F3): a sign-in's commit, a
    /// sign-out, an ended account's removal. Held only around local writes, never across the network.
    identity: tokio::sync::Mutex<()>,
    /// One more at every sign-out, removal and sign-in commit: a sign-in whose request was out across
    /// a change keeps nothing of its answer (K12).
    identity_epoch: AtomicU64,
    /// A restart is due (K2): the commands send nothing more.
    restarting: AtomicBool,
    /// The window's web folder, once the start has written its state (`settle`).
    web_folder: OnceLock<WebFolder>,
    /// The state's notice as the start found it, until a sign-in claims the folder (K3).
    notice: Mutex<Option<Notice>>,
    /// The owner of the window's web folder (LP1; local-protection F1), held here rather than
    /// read again from `web-folder.json`: as the start settled it, then as this process's sign-in
    /// claimed it (`claimed`). A switch, a sign-out and a removal write a new folder for the next
    /// process and leave the window's folder as it was, with its owner, until the restart. A live
    /// record runs only in its own member's folder (`owns`: in `status`, the refresh, and the
    /// page's requests and members' pictures, `page_token`, RV-D-A1): a start that read the record
    /// as absent or unreadable can leave one beside a folder its member does not own (RV-F1-1).
    folder_owner: Mutex<Option<OwnerTag>>,
    /// The connection state (src/connection.rs; client.md 3.8): each 200 of a sync route is
    /// stamped there as it arrives (`page_request`).
    pub connection: Arc<Connection>,
}

impl Shell {
    pub fn new(
        server: std::result::Result<ServerClient, Error>,
        sessions: std::result::Result<Sessions, Error>,
        clock: Clock,
    ) -> Shell {
        let protection = Arc::new(ProtectionState::default());
        if let Ok(sessions) = &sessions {
            // `keep_snapshot` (encryption-gate.md §2.2), asked at each write of the record.
            let (rule, steady) = (Arc::clone(&protection), clock.clone());
            sessions.keep_snapshot_when(Arc::new(move || rule.keep_snapshot(steady.steady())));
        }
        // When the PC started, on the wall clock (client.md 3.8's `bootMs`): 0 where it cannot be
        // told, which the page reads as unknown.
        let boot_ms = connection::boot_ms(clock.now(), connection::since_boot());
        let connection = Arc::new(Connection::new(clock.clone(), boot_ms));
        Shell {
            server,
            sessions,
            pending: Mutex::default(),
            sign_in_lock: tokio::sync::Mutex::new(()),
            last_attempt: Mutex::new(None),
            refresh_lock: tokio::sync::Mutex::new(()),
            reconciled: AtomicBool::new(false),
            ends: tokio::sync::Mutex::new(()),
            checks: EndChecks::default(),
            clock,
            data_folder: Arc::default(),
            protection,
            newer_state: AtomicBool::new(false),
            early: Mutex::new(None),
            identity: tokio::sync::Mutex::new(()),
            identity_epoch: AtomicU64::new(0),
            restarting: AtomicBool::new(false),
            web_folder: OnceLock::new(),
            notice: Mutex::new(None),
            folder_owner: Mutex::new(None),
            connection,
        }
    }

    /// The start's step once the state of the window's folder is written or kept (rows 3 to 10;
    /// `web_folder::carry_out`), in `app_folder` for the server `origin`: the folder, the state's
    /// notice and its owner go to the identity changes (8p) and the status (LP1). It comes before
    /// the early check (K6), whose answer can remove an ended account's record before the start is
    /// done (K3). Rows 1 and 2, and a start that falls back, give none: nothing writes the state
    /// then, and no record runs in the window's folder.
    pub fn settle(&self, app_folder: &Path, origin: &str, state: &web_folder::State) {
        let settled = WebFolder {
            app_folder: app_folder.to_path_buf(),
            origin: origin.to_owned(),
            folder: state.folder.clone(),
        };
        if self.web_folder.set(settled).is_ok() {
            *lock(&self.notice) = state.notice;
            *lock(&self.folder_owner) = state.owner.clone();
        }
    }

    /// A sign-in's claim of the window's folder (local-protection §3.4, step 4), once its state
    /// names `owner`: from now on the folder is that member's. `commit` calls it under the identity
    /// lock, after the state is written and before the record.
    pub fn claimed(&self, owner: OwnerTag) {
        *lock(&self.folder_owner) = Some(owner);
    }

    /// Whether the window's web folder is `user_id`'s (LP1): its owner, as the start settled it or
    /// this process's sign-in claimed it, is their account's tag. Never before the start settled a
    /// folder.
    fn owns(&self, user_id: &str) -> bool {
        lock(&self.folder_owner).as_ref() == Some(&owner_tag(user_id))
    }

    /// Why a recorded session is not used in this window (`status`'s `blocked`): `DataFolder` when
    /// the folder check did not give `Own` (8o, waited for up to `FOLDER_CHECK_LIMIT`) or, for a
    /// live record of `member`, its member does not own the window's folder (LP1; RV-F1-1); then
    /// `Protection` when the start's protection checks did not pass (8ab, waited for up to
    /// `PROTECTION_CHECK_LIMIT`). An ended record (no `member`) is asked the checks alone.
    async fn block(&self, member: Option<&str>) -> Option<Block> {
        if self.data_folder.wait(FOLDER_CHECK_LIMIT).await != FolderState::Own
            || member.is_some_and(|member| !self.owns(member))
        {
            Some(Block::DataFolder)
        } else if self
            .protection
            .check
            .wait(PROTECTION_CHECK_LIMIT)
            .await
            .is_err()
        {
            Some(Block::Protection)
        } else {
            None
        }
    }

    /// The live session's token for the page's own requests: `server_request` and members'
    /// pictures (RV-D-A1). Given only where `status` would not block the record, waiting for the
    /// checks as it waits (`block`); refused otherwise as the status blocks it (`dataFolder`,
    /// `protection`), so that nothing is sent with a record the window does not run: a switch's,
    /// written before its restart, or one a start left beside a folder its member does not own.
    /// `signedOut`, with no wait, while no session is live.
    async fn page_token(&self, sessions: &Sessions) -> Result<Token> {
        let Some((token, user_id)) = sessions.live_token(self.clock.now()).await? else {
            return Err(Error::SignedOut);
        };
        match self.block(Some(&user_id)).await {
            None => Ok(token),
            Some(Block::DataFolder) => Err(Error::DataFolder),
            Some(Block::Protection) => Err(Error::Protection),
        }
    }

    /// What the start leaves the commands once it is done (src/web_folder.rs, `start`): a start
    /// that fell back, or could not end the record, makes the folder check unknown before the window
    /// exists, so that no session runs in a folder its member does not own; a later build's state
    /// file makes the status answer `newer`.
    pub fn after_start(&self, started: &Started) {
        if started.unchecked() {
            self.data_folder.set(FolderState::Unknown);
        }
        if started.newer {
            self.mark_newer_state();
        }
    }

    /// The window's web folder, as the start settled it; none before, or in rows 1 and 2.
    pub fn web_folder(&self) -> Option<&WebFolder> {
        self.web_folder.get()
    }

    /// Whether a restart is due (K2): set once by the identity change that asks for it.
    pub fn restarting(&self) -> bool {
        self.restarting.load(Ordering::SeqCst)
    }

    /// The start found a later build's state file (row 2): from now on the status answers `newer`.
    pub fn mark_newer_state(&self) {
        self.newer_state.store(true, Ordering::SeqCst);
    }

    /// The steady time now: a reading's start, taken before it begins (`record_reading`).
    pub fn steady(&self) -> Duration {
        self.clock.steady()
    }

    /// Keeps `reading`, which began at the steady time `began` (`steady`, taken before the reading
    /// started): its freshness counts from then (RV-G2-A3). A reading that refuses in a Disk
    /// process sets `changed` (encryption-gate.md §2.5): the record's snapshot is stripped then,
    /// in a process that holds the instance lock (`held`), and the hook window.rs set runs (the
    /// crash reports' deletion, `ProtectionState::when_changed`). Whether this reading set
    /// `changed`.
    pub fn record_reading(&self, reading: Reading, began: Duration, held: bool) -> bool {
        let changed = self.protection.record(reading, began);
        if changed {
            self.strip_snapshot(held);
            if let Some(hook) = self.protection.changed_hook() {
                hook();
            }
        }
        changed
    }

    /// `keep_snapshot` now (encryption-gate.md §2.2), without a reading: the start strips a stored
    /// snapshot when its full reading does not allow it.
    pub fn keeps_snapshot(&self) -> bool {
        self.protection.keep_snapshot(self.clock.steady())
    }

    /// Moves the record's stored snapshot into memory (`Sessions::strip_snapshot`), in a process
    /// that holds the instance lock: a start that may not keep it, and `changed`.
    pub fn strip_snapshot(&self, held: bool) {
        if let (true, Ok(sessions)) = (held, &self.sessions) {
            sessions.strip_snapshot(self.clock.now());
        }
    }

    /// What a write of member data may do now (encryption-gate.md §2.4): in a Disk process, a full
    /// confirming reading no older than `READING_FRESH_FOR`; a staler one is renewed first, on a
    /// blocking thread, waited for up to `RENEW_LIMIT`. One renewal runs at a time, and a write that
    /// finds one running uses its reading. A renewal that refuses sets `changed`; one that fails, or
    /// takes longer, holds this write alone (`Unread`). There is no timer: nothing reads while
    /// nothing is written.
    pub async fn write_gate(&self, held: bool) -> WriteGate {
        self.gate_for(held, READING_FRESH_FOR).await.0
    }

    /// A sync write's permit (X8; client.md 3.3, `DiskGuard.begin`): `write_gate`, under a full
    /// confirming reading no older than `PERMIT_FRESH_FOR`, renewed first when staler, the same
    /// way. `ok` only in `Disk`, with the reading's age, from when it began, for the page to add
    /// its own time to before it commits; never in Memory, after `changed`, or when the renewal
    /// failed or took longer than `RENEW_LIMIT`.
    pub async fn write_permit(&self, held: bool) -> WritePermit {
        match self.gate_for(held, PERMIT_FRESH_FOR).await {
            (WriteGate::Disk, Some(age)) => WritePermit {
                ok: true,
                age_ms: Some(u64::try_from(age.as_millis()).unwrap_or(u64::MAX)),
            },
            _ => WritePermit::REFUSED,
        }
    }

    /// `write_gate` under a reading no older than `fresh_for`, and the reading's age in `Disk`.
    async fn gate_for(&self, held: bool, fresh_for: Duration) -> (WriteGate, Option<Duration>) {
        let protection = &self.protection;
        if let Some(settled) = protection.settled_for(self.clock.steady(), fresh_for) {
            return settled;
        }
        let _one = protection.renewing.lock().await;
        if let Some(settled) = protection.settled_for(self.clock.steady(), fresh_for) {
            return settled;
        }
        let Some(renew) = protection.renewer.get().cloned() else {
            return (WriteGate::Unread, None);
        };
        let began = self.clock.steady();
        let renewed =
            tokio::time::timeout(RENEW_LIMIT, tokio::task::spawn_blocking(move || renew()));
        if let Ok(Ok(reading)) = renewed.await {
            self.record_reading(reading, began, held);
        }
        protection
            .settled_for(self.clock.steady(), fresh_for)
            .unwrap_or((WriteGate::Unread, None))
    }

    fn server(&self) -> Result<&ServerClient> {
        self.server.as_ref().map_err(Clone::clone)
    }

    /// The session record, in a process that holds the instance lock (`held`): one writer for the
    /// credential across processes (P8D-08).
    fn sessions(&self, held: bool) -> Result<&Sessions> {
        let sessions = self.sessions.as_ref().map_err(Clone::clone)?;
        if !held {
            return Err(Error::CredentialStore(
                "another window of the app may be open; the sign-in is not used here".into(),
            ));
        }
        Ok(sessions)
    }

    /// What the image scheme may ask of the server (`server::Upstream`): None without a usable
    /// server; members' pictures are refused in a process that does not hold the instance lock.
    pub fn upstream(&self, held: bool) -> Option<Upstream<'_>> {
        let server = self.server.as_ref().ok()?;
        let sessions = self.sessions.as_ref().ok().filter(|_| held);
        Some(Upstream::new(server, sessions, &*self.clock.wall).with_gate(self))
    }

    /// No end check runs in this process any more: its start failed to end the record
    /// (PLAN-phase8.md K3; the start, 8o, calls it).
    pub fn stop_end_checks(&self) {
        self.checks.off.store(true, Ordering::SeqCst);
    }

    fn pending_update(&self) -> MutexGuard<'_, PendingUpdate> {
        lock(&self.pending)
    }

    fn cached_attempt(&self, attempt: &str) -> Option<Result<SignInReply>> {
        lock(&self.last_attempt)
            .as_ref()
            .filter(|(id, _)| id == attempt)
            .map(|(_, outcome)| outcome.clone())
    }

    fn remember_attempt(&self, attempt: &str, outcome: &Result<SignInReply>) {
        *lock(&self.last_attempt) = Some((attempt.to_owned(), outcome.clone()));
    }

    fn forget_attempt(&self) {
        *lock(&self.last_attempt) = None;
    }
}

/// Members' pictures use the live session only where the page's own requests do (`page_token`:
/// a record the status blocks serves none, RV-D-A1), and follow the drive's protection
/// (encryption-gate.md §3.6): off the disk in a Memory process or a blocked start; in a Disk
/// process, written only under `write_gate`'s `Disk`.
impl PictureGate for Shell {
    fn live_token<'a>(
        &'a self,
        sessions: &'a Sessions,
    ) -> Pin<Box<dyn Future<Output = Result<Option<Token>>> + Send + 'a>> {
        Box::pin(async move {
            match self.page_token(sessions).await {
                Ok(token) => Ok(Some(token)),
                Err(Error::SignedOut | Error::DataFolder | Error::Protection) => Ok(None),
                Err(error) => Err(error),
            }
        })
    }

    fn memory_only(&self) -> bool {
        self.protection.memory_only()
    }

    fn disk_write(&self, held: bool) -> Pin<Box<dyn Future<Output = bool> + Send + '_>> {
        Box::pin(async move { self.write_gate(held).await == WriteGate::Disk })
    }
}

/// A task run in the background: the pending end, an end check.
pub type Task = Pin<Box<dyn Future<Output = ()> + Send + 'static>>;
/// The app's cache folder, asked for when the image store first needs it.
pub type CacheDir = Box<dyn FnOnce() -> Option<PathBuf> + Send + 'static>;

/// What the commands need of the app: its state, its cache folder, whether this process holds the
/// instance lock, whether it checks for updates, and a runtime for background work.
pub trait Host: Clone + Send + Sync + 'static {
    fn shell(&self) -> &Shell;
    fn images(&self) -> &Images;
    fn cache_dir(&self) -> CacheDir;
    /// Whether this process holds the instance lock (src/instance.rs): without it, the session is
    /// neither read nor written here (P8D-08).
    fn instance_held(&self) -> bool;
    fn updates(&self) -> bool;
    fn spawn(&self, task: Task);
    /// The restart an identity change asks for (K2), once a process: the window's size and position
    /// saved, the window hidden, and the process restarted `RESTART_DELAY` later, after the
    /// command's reply has gone.
    fn restart(&self);
    /// An identity change has reached `step` of its order (local-protection §3.5). The app goes
    /// on; a test's host may stop there, as a process cut at that point would.
    fn reached(&self, _step: Step) {}
}

impl<R: Runtime> Host for AppHandle<R> {
    fn shell(&self) -> &Shell {
        self.state::<Shell>().inner()
    }

    fn images(&self) -> &Images {
        self.state::<Images>().inner()
    }

    fn cache_dir(&self) -> CacheDir {
        let app = self.clone();
        Box::new(move || app.path().app_cache_dir().ok())
    }

    fn instance_held(&self) -> bool {
        self.try_state::<InstanceLock>().is_some()
    }

    fn updates(&self) -> bool {
        updates::configured(self.config())
    }

    fn spawn(&self, task: Task) {
        tauri::async_runtime::spawn(task);
    }

    fn restart(&self) {
        window_state::save_now(self);
        if let Some(window) = self.get_webview_window(crate::window::MAIN) {
            let _ = window.hide();
            self.shell().connection.hidden(true);
        }
        let app = self.clone();
        let later = std::thread::Builder::new()
            .name("restart".to_owned())
            .spawn(move || {
                std::thread::sleep(RESTART_DELAY);
                app.request_restart();
            });
        // Without its thread, at once: the reply may then not reach the page, the restart does.
        if later.is_err() {
            self.request_restart();
        }
    }

    /// The cut switch (`cut_step`), in the native check's own builds alone: read once from the
    /// process's environment; at its step the process exits at once, nothing after it done.
    #[cfg(feature = "native-check-cuts")]
    fn reached(&self, step: Step) {
        static CUT: OnceLock<Option<Step>> = OnceLock::new();
        let cut = *CUT.get_or_init(|| cut_step(std::env::var(CUT_VARIABLE).ok().as_deref()));
        if cut == Some(step) {
            std::process::exit(CUT_EXIT_CODE);
        }
    }
}

/// The session as the page sees it: never the token. `state` names the variant.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum SessionState {
    None,
    /// An identity change is restarting the app (K2): nothing of the record is shown, and nothing
    /// is sent until the next process.
    Restarting,
    /// A newer app's record, kept as it is.
    Newer,
    #[serde(rename_all = "camelCase")]
    Ended {
        user_id: String,
        ended_at: i64,
    },
    /// A live or ended record that this process does not use: the web view's folder is not the
    /// one the start chose, or that could not be told (8o); or a live record's member does not own
    /// the window's folder (LP1). Nothing of the record is shown.
    Blocked {
        reason: Block,
    },
    #[serde(rename_all = "camelCase")]
    Live {
        user_id: String,
        signed_in_at: i64,
        expires_at: i64,
        /// The server's snapshot of the session, or null when none is stored.
        snapshot: Option<Value>,
        facts: Facts,
        /// With `refresh`: whether the server's answer updated the record.
        #[serde(skip_serializing_if = "Option::is_none")]
        refreshed: Option<bool>,
        /// With `refresh`: the server refused this version (426); the record is kept.
        #[serde(skip_serializing_if = "Option::is_none")]
        outdated: Option<bool>,
        /// With `refresh`, when its answer updated the record: the answer's `serverTime`, the
        /// server's clock in milliseconds (X10), by which the start adopts the newer of the check's
        /// snapshot and the first pull's (client.md 7.2, change 3).
        #[serde(skip_serializing_if = "Option::is_none")]
        server_time: Option<i64>,
    },
}

/// Why a record is blocked.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Block {
    /// The folder check did not give `Own` (local-protection §3.3), or a live record's member does
    /// not own the window's folder (LP1; RV-F1-1).
    DataFolder,
    /// The start's protection checks did not pass (encryption-gate.md §3.11): WebView2's
    /// policies, its crash-report folder, or in Memory the InPrivate check.
    Protection,
}

/// A residual place that is not confirmed (encryption-gate.md §2.3, §3.11): its kind
/// (`pagingFile`, `hibernation`, `crashDump`), and its drive letter, null when it could not be
/// read.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ResidualPlace {
    pub kind: &'static str,
    pub drive: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SessionStatus {
    #[serde(flatten)]
    pub session: SessionState,
    /// The server this build talks to, as an origin.
    pub server: String,
    /// Whether this build checks for updates.
    pub updates: bool,
    /// The copy's mode (K17): "disk" or "memory", as the start decided it.
    pub copy: Mode,
    /// Why the latest reading of the drive's protection did not confirm it: null when it did.
    /// Left out of a `blocked` status, whose own `reason` names the block.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<Option<&'static str>>,
    /// The drive letter the reason concerns, such as "D"; null when none.
    pub drive: Option<String>,
    /// Why there is no session, when the shell knows: `accountEnded` while the folder's state holds
    /// the notice (K3), until a sign-in claims the folder. Only with `none`; left out otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notice: Option<Notice>,
    /// A Disk process in which a reading refused (encryption-gate.md §2.5).
    pub changed: bool,
    /// This start condemned a folder used in Disk mode (encryption-gate.md §3.1, §5.3).
    pub removed: bool,
    /// The residual places that are not confirmed (encryption-gate.md §2.3).
    pub residual: Vec<ResidualPlace>,
    /// With `refresh`, when the status asked the server or joined the early check: whether the
    /// server answered (X13), an answer of its own (a JSON body, whatever its status), as against
    /// none (nothing sent, a network failure) or one that is not its JSON (a proxy's page). The
    /// page counts it as an answer from the server (sync-status.ts, `noteServerAnswered`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub answered: Option<bool>,
    /// With `write`: a sync write's permit (X8; `Shell::write_permit`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub write: Option<WritePermit>,
}

/// A sync write's permit (X8; client.md 3.3): whether a write may begin on the disk now, and the
/// age of the full confirming reading it rests on, in milliseconds from when that reading began
/// (null when it may not).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WritePermit {
    pub ok: bool,
    pub age_ms: Option<u64>,
}

impl WritePermit {
    /// No write on the disk now.
    pub const REFUSED: WritePermit = WritePermit {
        ok: false,
        age_ms: None,
    };
}

/// A sign-in's answer for the page: `{ok: true}` after a 200, otherwise the server's refusal,
/// reduced (`refusal_body`). Never the token.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SignInReply {
    pub status: u16,
    pub body: Value,
    /// Whether the app restarts now: a sign-in for another member than the folder's owner (8p).
    pub restarting: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SignedOut {
    /// Whether the app restarts now (K2): always, once a sign-out answers; one that could do nothing
    /// answers an error instead.
    pub restarting: bool,
}

/// A page request's answer: the server's status and body, and whether this answer ended the
/// stored session.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PageReply {
    pub status: u16,
    pub body: Value,
    /// Whether a 401 says the stored session that sent the request is over (`on_unauthorized`):
    /// false for a session a newer sign-in had replaced (RC1), which the page calls `stale`.
    pub ended: bool,
    /// Whether the page may store this answer in a copy on the disk (encryption-gate.md §2.5): a
    /// Disk process, before `changed`, under a full confirming reading no older than
    /// `READING_FRESH_FOR` when the answer arrived (`relay`).
    pub disk: bool,
    /// A sync route's 200: its stamp (`Connection::stamp_arrived`), which the page reports when it
    /// has applied the answer (client.md 3.8, X9). Null for any other answer.
    pub stamp: Option<u64>,
}

/// Whether an answer's body is the server's `account-ended` refusal (K3).
fn account_ended(body: &Value) -> bool {
    body.get("error").and_then(Value::as_str) == Some("account-ended")
}

/// A sign-in's or a session check's 200, as the shell keeps it (desktop-session §3.1's strict
/// checks): `ok` true; a `session` object whose `userId` is a UUID; `serverTime` and `expiresAt`
/// integers, in milliseconds, at most `MAX_LIFETIME_MS` apart. Unknown fields are never a reason
/// to refuse; facts out of their shape are dropped.
struct Granted {
    user_id: String,
    session: Value,
    facts: Facts,
    retention: Option<u32>,
    expires_at: i64,
    /// The answer's `serverTime` (X10).
    server_time: i64,
}

fn granted(body: &Value, now: i64) -> Result<Granted> {
    let fields = body
        .as_object()
        .filter(|fields| fields.get("ok") == Some(&Value::Bool(true)))
        .ok_or(Error::BadResponse)?;
    let session = fields
        .get("session")
        .filter(|session| session.is_object())
        .ok_or(Error::BadResponse)?;
    let user_id = session
        .get("userId")
        .and_then(Value::as_str)
        .filter(|id| session::is_uuid(id))
        .ok_or(Error::BadResponse)?;
    let time = |name: &str| {
        fields
            .get(name)
            .and_then(Value::as_i64)
            .ok_or(Error::BadResponse)
    };
    let server_time = time("serverTime")?;
    let expires_at = device_expiry(now, server_time, time("expiresAt")?)?;
    let facts = fields.get("facts");
    Ok(Granted {
        user_id: user_id.to_owned(),
        session: session.clone(),
        facts: reduce_facts(facts),
        retention: retention_days(facts),
        expires_at,
        server_time,
    })
}

/// A text of the server's for the page: control characters removed, at most
/// `REFUSAL_TEXT_CHARS` characters.
fn clean(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_control())
        .take(REFUSAL_TEXT_CHARS)
        .collect()
}

/// A refused sign-in's body for the page: `{ok: false, error, message?, retryAfter?}`, the code
/// and the text each `clean`, the code null when there is none, and the wait only as whole
/// seconds. Nothing else of the answer goes through.
fn refusal_body(body: &Value) -> Value {
    let text = |name: &str| body.get(name).and_then(Value::as_str).map(clean);
    let mut out = Map::new();
    out.insert("ok".into(), Value::Bool(false));
    out.insert(
        "error".into(),
        text("error").map_or(Value::Null, Value::String),
    );
    if let Some(message) = text("message") {
        out.insert("message".into(), Value::String(message));
    }
    if let Some(wait) = body.get("retryAfter").and_then(Value::as_u64) {
        out.insert("retryAfter".into(), wait.into());
    }
    Value::Object(out)
}

/// A change of the session: no early check, a new generation, no update, the connection state
/// locked until a pull is applied in the new generation (X11; client.md 3.8), and the members'
/// pictures moved to match (`live_key`, the new live session's key, keeps its folder alone; None keeps none).
/// Called once the store has answered the record's write, which `page_request`'s stamp relies on
/// (RV-N-1): the record changed, or, in a sign-out or an ended account, the store refused the
/// delete, and the record then keeps its token until K2's restart hides the window or the server
/// refuses it with a 401 account-ended.
async fn session_changed<H: Host>(host: &H, live_key: Option<String>) {
    // The early check was the previous session's: the next check sends anew.
    lock(&host.shell().early).take();
    {
        // Under the update's lock, so that the connection state's generations follow phase 8's in
        // order: the answers relayed in an earlier one can no longer be reported applied.
        let mut pending = host.shell().pending_update();
        pending.changed();
        host.shell().connection.reset(pending.generation());
    }
    let images = host.images();
    match live_key {
        Some(key) => images.signed_in(Some(key), host.cache_dir()).await,
        None => images.signed_out(host.cache_dir()).await,
    };
}

/// The first status of a process makes the members' pictures match the record, whatever came
/// before it (P8D-09): a process stopped between a record's change and the pictures' move, a
/// garbage record, a credential removed outside the app. A live session keeps its own folder
/// alone, while its member owns the window's web folder, or, in Disk, while the start settled
/// none (rows 2 and 11, and a start that fell back: it took nothing out, the status uses no
/// record, and the next start decides; RV-F2-2). In Memory such a start keeps none: no member's
/// picture stays on a disk whose protection is not confirmed (ADR 0021; RV-F2-R1), as every Memory
/// row from 3 to 10 takes them out, while the record, the web folders and the state stay as row 11
/// left them. Anything else keeps none, a live record the status does not use beside a settled
/// folder included (LP1; RV-F1-1), as the next start's row 7 or 9 would.
async fn reconcile<H: Host>(host: &H, sessions: &Sessions) {
    let shell = host.shell();
    let live = sessions.live_token(shell.clock.now()).await;
    let settled = shell.web_folder().is_some();
    let key = live
        .ok()
        .flatten()
        .filter(|(_, user_id)| {
            if settled {
                shell.owns(user_id)
            } else {
                shell.protection.mode() == Mode::Disk
            }
        })
        .map(|(token, _)| image_session(&token));
    let images = host.images();
    match key {
        Some(key) => images.signed_in(Some(key), host.cache_dir()).await,
        None => images.signed_out(host.cache_dir()).await,
    };
}

// --- Identity changes (8p; local-protection §3.4) -------------------------------------------------

/// The state file as the window's folder has it: this build's, for this server. None before the
/// start settled the folder (`Shell::settle`), and for any other read.
fn read_state(shell: &Shell) -> Option<(&WebFolder, web_folder::State)> {
    let settled = shell.web_folder()?;
    match web_folder::read(&settled.app_folder) {
        web_folder::Read::Ok(state) if state.origin == settled.origin => Some((settled, state)),
        _ => None,
    }
}

/// Writes a new folder with no owner as the state (K2, K3), with `notice`: the window's folder,
/// and every other, is the next start's sweep's. The new folder has held nothing, on the disk or
/// off it. Fails before the start settled the folder.
fn write_fresh_state(shell: &Shell, notice: Option<Notice>) -> std::io::Result<()> {
    let settled = shell
        .web_folder()
        .ok_or_else(|| std::io::Error::other("the start settled no web folder"))?;
    let folder = web_folder::new_folder_id(&settled.app_folder)?;
    web_folder::write(
        &settled.app_folder,
        &web_folder::State {
            format: web_folder::FORMAT,
            origin: settled.origin.clone(),
            folder,
            owner: None,
            disk: false,
            notice,
        },
    )
}

/// Asks for the restart (K2), once a process: `restarting` first, so that from now on the commands
/// send nothing, then the host's restart (`Host::restart`).
fn begin_restart<H: Host>(host: &H) {
    if !host.shell().restarting.swap(true, Ordering::SeqCst) {
        host.restart();
    }
}

/// K3's removal, for an `account-ended` answer to `sent`, under the identity lock: nothing unless
/// the record still holds `sent`. When the state already has no owner, the folder in use holds
/// nothing of the member (F1: a start whose end of the record failed, or that read the record as
/// absent or unreadable, after which nothing is sent there with the live record, `Shell::block`,
/// and only an end check, once the record has ended, can bring the answer; or an earlier change in
/// this process): the record is taken again, and nothing else is written or asked, no restart.
/// Otherwise K2's steps: a new folder with no owner and the notice, the record taken (`take_if`,
/// never the pending end: the server holds no session to end), the cached attempt, the update and
/// the members' pictures out, and the restart; a state that cannot be written leaves the next
/// start's row 10 to condemn the folder, and a record that cannot be taken its row 7. When neither
/// could be done, nothing changed: no restart. Whether the record was removed.
async fn end_account<H: Host>(host: &H, sessions: &Sessions, sent: &Token) -> bool {
    let shell = host.shell();
    let _identity = shell.identity.lock().await;
    if !matches!(sessions.holds(sent).await, Ok(true)) {
        return false;
    }
    if matches!(read_state(shell), Some((_, state)) if state.owner.is_none()) {
        let removed = matches!(sessions.take_if(sent).await, Ok(true));
        if removed {
            shell.forget_attempt();
            session_changed(host, None).await;
        }
        return removed;
    }
    shell.identity_epoch.fetch_add(1, Ordering::SeqCst);
    shell.forget_attempt();
    let written = write_fresh_state(shell, Some(Notice::AccountEnded));
    host.reached(Step::State);
    let removed = matches!(sessions.take_if(sent).await, Ok(true));
    host.reached(Step::Record);
    session_changed(host, None).await;
    host.reached(Step::Pictures);
    if written.is_ok() || removed {
        begin_restart(host);
    }
    removed
}

/// A 401 for `sent` on the refresh or the action call (desktop-session §3.3): `account-ended`
/// removes the record while it holds `sent` (K3); any other 401 ends a live record holding `sent`,
/// keeping the token for the end check. A 401 for an older token changes nothing. Whether the
/// stored session that sent it is over: this answer ended it (or removed it), or an earlier answer
/// for the same token had ended it, as when two requests were out at once (RV-E-A1). Not for a
/// record holding another token, or none (RC1, or after an `account-ended` removal).
async fn on_unauthorized<H: Host>(
    host: &H,
    sessions: &Sessions,
    sent: &Token,
    body: &Value,
) -> bool {
    if account_ended(body) {
        return end_account(host, sessions, sent).await;
    }
    let now = host.shell().clock.now();
    if matches!(sessions.forget_if(sent, now, Keep::Token).await, Ok(true)) {
        session_changed(host, None).await;
        return true;
    }
    // Already ended, by an earlier answer for the same token: nothing changes, and the page is told
    // the session is over rather than that a newer sign-in replaced it.
    matches!(sessions.ended_token(now).await, Ok(Some(token)) if token == *sent)
}

/// What a refresh did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Refreshed {
    /// The answer updated the record; its `serverTime` (X10).
    Updated {
        server_time: i64,
    },
    NotUpdated,
    /// 426: this version is refused; the record is kept.
    Outdated,
    /// The answer ended or removed the session (a 401, or a session for another account).
    Ended,
}

/// A refresh's outcome: what it did, and whether the server answered it (X13): an answer of the
/// server's own, a JSON body whatever its status, as against nothing sent, a network failure, or
/// an answer that is not the server's JSON (a proxy's page, a body cut off or too large).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Refresh {
    done: Refreshed,
    answered: bool,
}

impl Refresh {
    /// A refresh the server did not answer: none was sent, or none came back as its own.
    const UNANSWERED: Refresh = Refresh {
        done: Refreshed::NotUpdated,
        answered: false,
    };
}

/// The refresh (K6): the session check with the live token of the window's folder's owner
/// (`owns`; nothing is sent for another member's record), applied to the record only while it
/// still holds that token, for the same member. One at a time.
async fn refresh<H: Host>(host: &H, server: &ServerClient, sessions: &Sessions) -> Refresh {
    let shell = host.shell();
    let _one = shell.refresh_lock.lock().await;
    let Ok(Some((token, user_id))) = sessions.live_token(shell.clock.now()).await else {
        return Refresh::UNANSWERED;
    };
    // Only a record of the folder's owner (LP1; RV-D-A1): read once this refresh holds the lock,
    // it can be a switch's, written after the status that asked for this refresh checked its own
    // (`Shell::block`). The status's checks are not waited for here: a status asked them first,
    // and the start's early check goes out before the window (K6).
    if !shell.owns(&user_id) {
        return Refresh::UNANSWERED;
    }
    let Ok(answer) = server.session(&token).await else {
        return Refresh::UNANSWERED;
    };
    let answered = answer.body.is_object();
    let now = shell.clock.now();
    let done = match answer.status {
        200 => match granted(&answer.body, now) {
            Ok(fresh) if fresh.user_id == user_id => {
                // The record's snapshot is a write of member data: in a Disk process, under a
                // fresh full reading (renewed first), or not on the disk (`keep_snapshot`).
                shell.write_gate(host.instance_held()).await;
                let now = shell.clock.now();
                let server_time = fresh.server_time;
                let updated = sessions
                    .update_if(&token, now, move |live: &mut Live| {
                        live.snapshot = Some(fresh.session);
                        live.facts = fresh.facts;
                        if let Some(days) = fresh.retention {
                            live.retention_days = days;
                        }
                        live.expires_at = fresh.expires_at;
                    })
                    .await;
                if matches!(updated, Ok(true)) {
                    Refreshed::Updated { server_time }
                } else {
                    Refreshed::NotUpdated
                }
            }
            // Another account's session (P8): this one ends, keeping no token.
            Ok(_) => {
                if matches!(
                    sessions.forget_if(&token, now, Keep::Nothing).await,
                    Ok(true)
                ) {
                    session_changed(host, None).await;
                }
                Refreshed::Ended
            }
            Err(_) => Refreshed::NotUpdated,
        },
        401 => {
            on_unauthorized(host, sessions, &token, &answer.body).await;
            Refreshed::Ended
        }
        426 => Refreshed::Outdated,
        _ => Refreshed::NotUpdated,
    };
    Refresh { done, answered }
}

/// `session_status`: the record as the page may see it, after the clock's rules. The first call in
/// a process reconciles the members' pictures; a record that left live since changes the session;
/// with `refresh` and a live record, the server is asked first, or the early check is joined.
///
/// The start's facts come first (8o): after a later build's state file (row 2) the answer is
/// `newer`, whatever the record; a live or ended record is `blocked` unless the folder check gave
/// `Own`, waited for up to `FOLDER_CHECK_LIMIT`, and nothing is sent for it. A live record is also
/// `blocked`, and nothing sent for it, while its member does not own the window's folder (LP1;
/// RV-F1-1): a start that read it as absent or unreadable left it beside a folder with no owner or
/// another member's, which the next start settles (rows 7 to 10); or a switch wrote it before its
/// restart. Then the protection checks (8ab). The page's own requests and the members' pictures
/// follow the same rule (`Shell::block`, `page_token`: RV-D-A1). With no record there is no wait:
/// the answer stays `none`, with the folder's notice if it holds one (K3). Once an identity change
/// has asked for the restart the answer is `restarting`, with nothing read or sent (K2).
pub async fn status<H: Host>(host: &H, refresh_first: bool) -> Result<SessionStatus> {
    status_for(host, refresh_first, false).await
}

/// `status`, with a sync write's permit when `write` asks for one (X8; client.md 3.3): taken
/// before the record is read, so that a renewal that refuses shows as `changed` in this status.
/// Restarting, it is refused, with nothing read.
pub async fn status_for<H: Host>(
    host: &H,
    refresh_first: bool,
    write: bool,
) -> Result<SessionStatus> {
    let shell = host.shell();
    let server = shell.server()?;
    let sessions = shell.sessions(host.instance_held())?;
    // An identity change is restarting the app: nothing is read or sent (K2).
    if shell.restarting() {
        return Ok(restarting_status(host, server, write));
    }
    let permit = if write {
        Some(shell.write_permit(host.instance_held()).await)
    } else {
        None
    };
    // The early check goes to the first status that asks for the check, whatever it finds (K6).
    let early = if refresh_first {
        lock(&shell.early).take()
    } else {
        None
    };
    let mut loaded = sessions.load(shell.clock.now()).await?;
    if !shell.reconciled.swap(true, Ordering::SeqCst) {
        reconcile(host, sessions).await;
    }
    if loaded.left_live {
        session_changed(host, None).await;
    }
    let newer = shell.newer_state.load(Ordering::SeqCst);
    // LP1 (RV-F1-1): a live record whose member does not own the window's folder is not used here.
    let foreign = |found: &Found| matches!(found, Found::Live(live) if !shell.owns(&live.user_id));
    let blocked = match &loaded.found {
        _ if newer => None,
        Found::Live(live) => shell.block(Some(&live.user_id)).await,
        Found::Ended(_) => shell.block(None).await,
        Found::None | Found::Newer => None,
    };
    let mut refreshed = None;
    if refresh_first && !newer && blocked.is_none() && matches!(loaded.found, Found::Live(_)) {
        let done = match early {
            // The sender is gone only if its task was: no answer came.
            Some(answer) => answer.await.unwrap_or(Refresh::UNANSWERED),
            None => refresh(host, server, sessions).await,
        };
        refreshed = Some(done);
        // The refresh's answer removed an ended account's record, which restarts the app (K3).
        if shell.restarting() {
            return Ok(restarting_status(host, server, write));
        }
        loaded = sessions.load(shell.clock.now()).await?;
        if loaded.left_live {
            session_changed(host, None).await;
        }
    }
    // The record loaded again can be another member's: a switch's, written while the refresh was
    // out, before its restart (the window keeps the old member's folder until then).
    let blocked = blocked.or_else(|| foreign(&loaded.found).then_some(Block::DataFolder));
    let session = match (loaded.found, blocked) {
        _ if newer => SessionState::Newer,
        (_, Some(reason)) => SessionState::Blocked { reason },
        (Found::None, None) => SessionState::None,
        (Found::Newer, None) => SessionState::Newer,
        (Found::Ended(ended), None) => SessionState::Ended {
            user_id: ended.user_id,
            ended_at: ended.ended_at,
        },
        (Found::Live(live), None) => SessionState::Live {
            user_id: live.user_id,
            signed_in_at: live.signed_in_at,
            expires_at: live.expires_at,
            snapshot: live.snapshot,
            facts: live.facts,
            refreshed: refreshed.map(|refresh| matches!(refresh.done, Refreshed::Updated { .. })),
            outdated: refreshed
                .filter(|refresh| refresh.done == Refreshed::Outdated)
                .map(|_| true),
            server_time: match refreshed.map(|refresh| refresh.done) {
                Some(Refreshed::Updated { server_time }) => Some(server_time),
                _ => None,
            },
        },
    };
    let (reason, drive) = shell.protection.reason_and_drive();
    // The state's notice, with `none` alone (K3).
    let notice = match session {
        SessionState::None => *lock(&shell.notice),
        _ => None,
    };
    Ok(SessionStatus {
        reason: (!matches!(session, SessionState::Blocked { .. })).then_some(reason),
        session,
        server: server.origin().origin().ascii_serialization(),
        updates: host.updates(),
        copy: shell.protection.mode(),
        drive,
        notice,
        changed: shell.protection.changed(),
        removed: shell.protection.removed(),
        residual: shell.protection.residual(),
        answered: refreshed.map(|refresh| refresh.answered),
        write: permit,
    })
}

/// The status while an identity change restarts the app (K2): the state alone, nothing of a record,
/// and with `write` a refused permit, nothing read.
fn restarting_status<H: Host>(host: &H, server: &ServerClient, write: bool) -> SessionStatus {
    let shell = host.shell();
    let (reason, drive) = shell.protection.reason_and_drive();
    SessionStatus {
        session: SessionState::Restarting,
        server: server.origin().origin().ascii_serialization(),
        updates: host.updates(),
        copy: shell.protection.mode(),
        reason: Some(reason),
        drive,
        notice: None,
        changed: shell.protection.changed(),
        removed: shell.protection.removed(),
        residual: shell.protection.residual(),
        answered: None,
        write: write.then_some(WritePermit::REFUSED),
    }
}

/// The early check (K6; ADR 0022, decision 1): the refresh, sent by the start before the window
/// exists when it keeps a live record (row 8). The first `session_status` with `refresh` joins it
/// rather than sending its own; a change of the session drops it.
pub fn start_early_check<H: Host>(host: &H) {
    let (sender, answer) = tokio::sync::oneshot::channel();
    *lock(&host.shell().early) = Some(answer);
    let app = host.clone();
    host.spawn(Box::pin(async move {
        let shell = app.shell();
        let done = match (shell.server(), shell.sessions(app.instance_held())) {
            (Ok(server), Ok(sessions)) => refresh(&app, server, sessions).await,
            _ => Refresh::UNANSWERED,
        };
        // Nobody waits once a status took it, or a change of the session dropped it.
        let _ = sender.send(done);
    }));
}

/// The record as the start reads it (8o), in a process that holds the instance lock:
/// `Sessions::load` at the device's time. Unreadable when it cannot be read here.
pub async fn start_holder<H: Host>(host: &H) -> Holder {
    let shell = host.shell();
    let Ok(sessions) = shell.sessions(host.instance_held()) else {
        return Holder::StoreError;
    };
    match sessions.load(shell.clock.now()).await {
        Ok(loaded) => match loaded.found {
            Found::None => Holder::None,
            Found::Newer => Holder::Newer,
            Found::Live(live) => Holder::Member {
                tag: owner_tag(&live.user_id),
                live: true,
            },
            Found::Ended(ended) => Holder::Member {
                tag: owner_tag(&ended.user_id),
                live: false,
            },
        },
        Err(_) => Holder::StoreError,
    }
}

/// The start's end of the record (rows 5, 7 and 9): `take_to_pending`, so that a live token, or
/// one an ended record kept, goes to the pending end, sent after the window. When it fails, no end
/// check runs in this process (K3). Whether the record was ended.
pub async fn start_end_record<H: Host>(host: &H) -> bool {
    let shell = host.shell();
    let ended = match shell.sessions(host.instance_held()) {
        Ok(sessions) => sessions.take_to_pending(shell.clock.now()).await.is_ok(),
        Err(_) => false,
    };
    if !ended {
        shell.stop_end_checks();
    }
    ended
}

/// One sign-in request and what follows from its answer. The identity epoch is read before the
/// request goes (local-protection §3.4): a change of identity while it is out keeps nothing of the
/// answer.
async fn sign_in_once<H: Host>(
    host: &H,
    server: &ServerClient,
    sessions: &Sessions,
    username: &str,
    password: &str,
) -> Result<SignInReply> {
    let epoch = host.shell().identity_epoch.load(Ordering::SeqCst);
    let answer = server.sign_in(username, password).await?;
    let now = host.shell().clock.now();
    if answer.status != 200 {
        return Ok(SignInReply {
            status: answer.status,
            body: refusal_body(&answer.body),
            restarting: false,
        });
    }
    let mut body = answer.body;
    // The token comes out of the answer first, and goes nowhere but the record or the pending end.
    let token = body
        .as_object_mut()
        .and_then(|fields| fields.remove("token"))
        .as_ref()
        .and_then(Value::as_str)
        .and_then(Token::parse);
    let Some(token) = token else {
        return Err(Error::BadResponse);
    };
    let live = granted(&body, now).and_then(|fresh| {
        Live::new(
            token.clone(),
            &fresh.user_id,
            now,
            fresh.expires_at,
            fresh.retention.unwrap_or(DEFAULT_RETENTION_DAYS),
            Some(fresh.session),
            fresh.facts,
        )
    });
    let live = match live {
        Ok(live) => live,
        Err(error) => {
            // An answer not understood, with a token that can be read: its session is ended in
            // the background (K12), for as long as it could last.
            let until = now.saturating_add(MAX_LIFETIME_MS);
            let _ = sessions.push_pending(token, until, now).await;
            spawn_pending_ends(host);
            return Err(error);
        }
    };
    commit(host, sessions, live, epoch, now).await
}

/// A sign-in's commit (local-protection §3.4, steps 1 to 7), under the identity lock, after the
/// strict checks of its 200:
/// 1. the epoch moved while the request was out (a sign-out or a removal; a restart is due): the
///    answer is discarded, its token goes to the pending end, and the reply is `sessionChanged`;
/// 2. the state is read again: it must be this build's, for this server, naming the window's
///    folder; otherwise nothing is written, the token goes to the pending end, and the reply is
///    `storage`;
/// 3. the same owner keeps the folder, and the record is replaced;
/// 4. a folder with no owner is claimed: the state with the member's tag (and no notice), then the
///    record, with no restart, the folder being fresh (F1);
/// 5. another owner's folder is left for a new one: the state with a new folder and the member's
///    tag, then the record, the pictures, and the restart (`{restarting: true}`); once that state is
///    written the app restarts, whatever the record's write answered;
/// 6. a state that cannot be written writes no record: `storage`;
/// 7. the epoch moves on.
///
/// A record that cannot be written sends the new token to the pending end (K12). The previous
/// record's token, if any, is in the pending end once the record is replaced: sent now unless the
/// app restarts, in which case the next process sends it.
async fn commit<H: Host>(
    host: &H,
    sessions: &Sessions,
    live: Live,
    epoch: u64,
    now: i64,
) -> Result<SignInReply> {
    let shell = host.shell();
    let token = live.token().clone();
    let expires_at = live.expires_at;
    let _identity = shell.identity.lock().await;
    if shell.identity_epoch.load(Ordering::SeqCst) != epoch || shell.restarting() {
        let _ = sessions.push_pending(token, expires_at, now).await;
        return Err(Error::SessionChanged);
    }
    shell.identity_epoch.fetch_add(1, Ordering::SeqCst);
    let Some((settled, state)) =
        read_state(shell).filter(|(settled, state)| state.folder == settled.folder)
    else {
        let _ = sessions.push_pending(token, expires_at, now).await;
        return Err(Error::Storage);
    };
    let tag = owner_tag(live.user_id());
    let switch = match &state.owner {
        Some(owner) if *owner == tag => false,
        owner => {
            let switch = owner.is_some();
            let written = if switch {
                web_folder::new_folder_id(&settled.app_folder).and_then(|folder| {
                    web_folder::write(
                        &settled.app_folder,
                        &web_folder::State {
                            folder,
                            owner: Some(tag.clone()),
                            disk: false,
                            notice: None,
                            ..state
                        },
                    )
                })
            } else {
                web_folder::write(
                    &settled.app_folder,
                    &web_folder::State {
                        owner: Some(tag.clone()),
                        notice: None,
                        ..state
                    },
                )
            };
            if written.is_err() {
                let _ = sessions.push_pending(token, expires_at, now).await;
                return Err(Error::Storage);
            }
            // The state no longer holds the notice (K3).
            *lock(&shell.notice) = None;
            // A claim makes the window's folder the member's (LP1). A switch leaves it the old
            // owner's: the window keeps it until the restart, and the new member's record is not
            // used there meanwhile (`owns`): the status blocks it (`Shell::block`), the refresh
            // sends nothing for it, the page's requests and the members' pictures get no token of
            // it (`page_token`), and the first status's `reconcile` keeps no picture of it. The
            // end check reads an ended record's token alone; the update check and install (no
            // page calls them yet) send the live token for the update alone, to the server's own
            // origin.
            if !switch {
                shell.claimed(tag);
            }
            host.reached(Step::State);
            switch
        }
    };
    // The record's snapshot is a write of member data: in a Disk process, under a fresh full
    // reading (renewed first), or not on the disk (`keep_snapshot`).
    shell.write_gate(host.instance_held()).await;
    let replaced = sessions.replace(live, now).await;
    host.reached(Step::Record);
    match replaced {
        Ok(moved) => {
            session_changed(host, Some(image_session(&token))).await;
            host.reached(Step::Pictures);
            if switch {
                begin_restart(host);
            } else if moved != Moved::Nothing {
                // The previous record's token, a live one or one an ended record kept (K12).
                spawn_pending_ends(host);
            }
            Ok(SignInReply {
                status: 200,
                body: json!({ "ok": true }),
                restarting: switch,
            })
        }
        Err(error) => {
            // The record could not be written: the new session is ended in the background (K12),
            // by the next process after a switch, whose state names the new folder already.
            let _ = sessions.push_pending(token, expires_at, now).await;
            if switch {
                begin_restart(host);
            } else {
                spawn_pending_ends(host);
            }
            Err(error)
        }
    }
}

/// `sign_in`: the attempt id must be a UUID, the username at most `MAX_USERNAME_BYTES` and the
/// password at most `MAX_PASSWORD_BYTES`, and the folder check must give `Own` (waited for up to
/// `FOLDER_CHECK_LIMIT`; `dataFolder` otherwise); otherwise nothing is sent. One sign-in runs at a time,
/// and an attempt id sent again gets the first one's outcome with no request (K11); any other
/// attempt, once a restart is due, is `restarting` with nothing sent. The pending end goes first,
/// for at most its limit (K2). The answer's session is kept by `commit`. A sign-in that does not
/// succeed changes nothing itself; with an ended record's token held, it starts one end check (K3).
pub async fn sign_in_attempt<H: Host>(
    host: &H,
    attempt: &str,
    username: &str,
    password: &str,
) -> Result<SignInReply> {
    let shell = host.shell();
    let server = shell.server()?;
    let sessions = shell.sessions(host.instance_held())?;
    if !session::is_uuid(attempt) {
        return Err(Error::Invalid("the sign-in attempt is not a UUID".into()));
    }
    if username.len() > MAX_USERNAME_BYTES {
        return Err(Error::TooLong("username", MAX_USERNAME_BYTES));
    }
    if password.len() > MAX_PASSWORD_BYTES {
        return Err(Error::TooLong("password", MAX_PASSWORD_BYTES));
    }
    // Never into a folder that is not the start's own (8o): nothing is sent.
    if shell.data_folder.wait(FOLDER_CHECK_LIMIT).await != FolderState::Own {
        return Err(Error::DataFolder);
    }
    // Never in a start whose protection checks did not pass (8ab): nothing is sent.
    if shell
        .protection
        .check
        .wait(PROTECTION_CHECK_LIMIT)
        .await
        .is_err()
    {
        return Err(Error::Protection);
    }
    let _one = shell.sign_in_lock.lock().await;
    if let Some(outcome) = shell.cached_attempt(attempt) {
        return outcome;
    }
    // An identity change is restarting the app: nothing is sent (K2).
    if shell.restarting() {
        return Err(Error::Restarting);
    }
    let _ = tokio::time::timeout(server.timeouts().end, send_pending_ends(host)).await;
    let outcome = sign_in_once(host, server, sessions, username, password).await;
    if !matches!(outcome, Ok(SignInReply { status: 200, .. })) {
        start_end_check(host, Trigger::Refused);
    }
    shell.remember_attempt(attempt, &outcome);
    outcome
}

/// `sign_out` (K2; local-protection §3.4), native first, never waiting on the network, under the
/// identity lock:
/// 1. the epoch moves on, and the cached attempt goes;
/// 2. the state: a new folder with no owner (if it cannot be written, the next start's row 10
///    reaches the same end);
/// 3. the record's token to the pending end, a live one or one an ended record kept, and the
///    record deleted (if that fails, the next start's row 7 finishes it);
/// 4. the update and the members' pictures, whatever the store answered;
/// 5. the restart: `restarting`, the window's state saved, the window hidden; the reply
///    `{restarting: true}`, then the restart `RESTART_DELAY` later (`Host::restart`).
///
/// The next process sends the server's end, and empties the pictures' trash. When neither the
/// state nor the record could be changed, nothing was: the record's error, and no restart. A
/// sign-out again, before the restart, makes another fresh folder.
pub async fn sign_out_now<H: Host>(host: &H) -> Result<SignedOut> {
    let shell = host.shell();
    let sessions = shell.sessions(host.instance_held())?;
    let _identity = shell.identity.lock().await;
    shell.identity_epoch.fetch_add(1, Ordering::SeqCst);
    shell.forget_attempt();
    let written = write_fresh_state(shell, None);
    host.reached(Step::State);
    let taken = sessions.take_to_pending(shell.clock.now()).await;
    host.reached(Step::Record);
    session_changed(host, None).await;
    host.reached(Step::Pictures);
    if let (Err(_), Err(error)) = (&written, taken) {
        return Err(error);
    }
    begin_restart(host);
    Ok(SignedOut { restarting: true })
}

/// `server_request`: `PAGE_REQUESTS` alone (K6), with the live session's token; refused with
/// nothing sent otherwise, `signedOut` with no live session, `dataFolder` or `protection` where
/// the status blocks the record (`page_token`, waiting for the checks as it does: RV-D-A1), and
/// `restarting` once an identity change has asked for the restart (K2), before the checks or
/// after them. A 401 is handled by `on_unauthorized`; `ended` says whether the stored session that
/// sent the request is over: this answer ended it, or an earlier one for the same token had.
pub async fn page_request<H: Host>(
    host: &H,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<PageReply> {
    let shell = host.shell();
    let server = shell.server()?;
    let sessions = shell.sessions(host.instance_held())?;
    // An identity change is restarting the app: nothing is sent (K2).
    if shell.restarting() {
        return Err(Error::Restarting);
    }
    let call = server.page_call(method, path)?;
    let route = route_of(method, path);
    // A copy-only route is not sent once the disk may take none of its answers (`changed`).
    if route == Route::CopyOnly && shell.protection.changed() {
        return Err(Error::ProtectionChanged);
    }
    // The session generation the request is sent in, for its answer's stamp (client.md 3.8): read
    // before the token, as `update_check` reads its own (P8D-06). Every change of the session
    // moves the generation only once the store has answered the record's write
    // (`session_changed`). Where the record changed, a change between the two reads can pair an
    // earlier generation with the new session's token, whose answer the page then cannot report
    // applied (one more pull), but never the previous session's token with the new generation
    // (RV-N-1). Where the store refused a sign-out's or an ended account's delete, the record
    // keeps its token, and a request can pair it with the new generation, until K2's restart hides
    // the window or the server refuses it with a 401 account-ended.
    let sent_in = shell.connection.generation();
    // The token only where the status would not block the record (RV-D-A1).
    let token = shell.page_token(sessions).await?;
    // The checks can have waited: an identity change since then asked for the restart (K2).
    if shell.restarting() {
        return Err(Error::Restarting);
    }
    let answer = server.request(&call, body, &token).await?;
    // A sync route's 200: the clocks as it arrives, before the drive's reading below.
    let arrival =
        (route == Route::CopyOnly && answer.status == 200).then(|| shell.connection.arrival());
    let ended = answer.status == 401 && on_unauthorized(host, sessions, &token, &answer.body).await;
    // The relay's mark, as the answer arrives (encryption-gate.md §2.5).
    let disk = relay(route, shell.write_gate(host.instance_held()).await)?;
    // Stamped only once it is relayed: an answer refused above has no stamp.
    let stamp = arrival.map(|arrival| shell.connection.stamp_arrived(sent_in, arrival));
    Ok(PageReply {
        status: answer.status,
        body: answer.body,
        ended,
        disk,
        stamp,
    })
}

/// The pending end (K2): the server's end of each token in it, one at a time; an item goes on a
/// 200 or a 401 (the server holds no such session), and stays otherwise, for the next start or
/// sign-in. It stops at the first server it cannot reach. One sender at a time. How many it ended.
pub async fn send_pending_ends<H: Host>(host: &H) -> usize {
    let shell = host.shell();
    let (Ok(server), Ok(sessions)) = (shell.server(), shell.sessions(host.instance_held())) else {
        return 0;
    };
    let _one = shell.ends.lock().await;
    let Ok(tokens) = sessions.pending(shell.clock.now()).await else {
        return 0;
    };
    let mut ended = 0;
    for token in tokens {
        match server.sign_out(&token).await {
            Ok(200 | 401) => {
                if matches!(sessions.drop_pending(&token).await, Ok(true)) {
                    ended += 1;
                }
            }
            Err(Error::Unreachable(_)) => break,
            _ => {}
        }
    }
    ended
}

fn spawn_pending_ends<H: Host>(host: &H) {
    let host_ = host.clone();
    host.spawn(Box::pin(async move {
        send_pending_ends(&host_).await;
    }));
}

/// The end check (PLAN-phase8.md K3): while an ended record holds a token, the session check with
/// it; only `account-ended` acts, removing the record while it still holds that token. One runs
/// at a time, never after `Shell::stop_end_checks` or once a restart is due, and only when
/// `trigger` is due.
pub async fn end_check<H: Host>(host: &H, trigger: Trigger) -> EndCheck {
    let shell = host.shell();
    if shell.checks.off.load(Ordering::SeqCst) || shell.restarting() {
        return EndCheck::Skipped;
    }
    let (Ok(server), Ok(sessions)) = (shell.server(), shell.sessions(host.instance_held())) else {
        return EndCheck::Skipped;
    };
    let Some(_running) = shell.checks.begin() else {
        return EndCheck::Skipped;
    };
    let steady = shell.clock.steady();
    if !shell.checks.due(trigger, steady) {
        return EndCheck::Skipped;
    }
    let Ok(Some(token)) = sessions.ended_token(shell.clock.now()).await else {
        return EndCheck::NoToken;
    };
    shell.checks.sent(trigger, steady);
    match server.session(&token).await {
        Err(_) => EndCheck::Unanswered,
        Ok(answer) if answer.status == 401 && account_ended(&answer.body) => {
            if end_account(host, sessions, &token).await {
                EndCheck::Removed
            } else {
                EndCheck::Kept(401)
            }
        }
        Ok(answer) => EndCheck::Kept(answer.status),
    }
}

/// Starts an end check of `trigger` in the background.
pub fn start_end_check<H: Host>(host: &H, trigger: Trigger) {
    let host_ = host.clone();
    host.spawn(Box::pin(async move {
        end_check(&host_, trigger).await;
    }));
}

/// After the window is built (lib.rs, `setup`): the pending end, and the start's end check, in the
/// background.
pub fn after_window<H: Host>(host: &H) {
    spawn_pending_ends(host);
    start_end_check(host, Trigger::Start);
}

/// The main window's events the shell follows: regaining focus starts an end check, at most hourly
/// (K3), and is a wake of the connection state (`activate`), which never changes its visibility; a
/// resize tells the connection state whether the window is minimised (client.md 3.8: tauri's
/// `Resized` and `is_minimized`, read on the main thread, where this runs).
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != crate::window::MAIN {
        return;
    }
    let app = window.app_handle();
    match event {
        WindowEvent::Focused(true) => {
            app.shell().connection.activated();
            start_end_check(app, Trigger::Focus);
        }
        WindowEvent::Resized(_) => {
            if let Ok(minimised) = window.is_minimized() {
                app.shell().connection.minimised(minimised);
            }
        }
        _ => {}
    }
}

#[tauri::command]
pub async fn session_status(
    app: AppHandle,
    refresh: Option<bool>,
    write: Option<bool>,
) -> Result<SessionStatus> {
    status_for(&app, refresh.unwrap_or(false), write.unwrap_or(false)).await
}

#[tauri::command]
pub async fn sign_in(
    app: AppHandle,
    attempt: String,
    username: String,
    password: String,
) -> Result<SignInReply> {
    sign_in_attempt(&app, &attempt, &username, &password).await
}

#[tauri::command]
pub async fn sign_out(app: AppHandle) -> Result<SignedOut> {
    sign_out_now(&app).await
}

#[tauri::command]
pub async fn server_request(
    app: AppHandle,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<PageReply> {
    page_request(&app, &method, &path, body).await
}

/// `connection_state` (client.md 3.8). With `applied`, the stamp of a sync answer the page has
/// applied: taken only if the relay gave it in this session, unspent and newer than the last one
/// applied, and refused as `notRelayed` otherwise, with nothing changed (mutant 14); it never
/// waits, even with `since`. With `since` alone, the long-poll: the state as soon as its version
/// is above `since`, or after `LONG_POLL_LIMIT` as it is then. With neither, the state now. The
/// state holds no token and no member data: it is given without the instance lock, and while the
/// app restarts.
pub async fn connection_state_for<H: Host>(
    host: &H,
    applied: Option<u64>,
    since: Option<u64>,
) -> Result<ConnectionSnapshot> {
    let connection = &host.shell().connection;
    match (applied, since) {
        (Some(stamp), _) => connection
            .applied(stamp)
            .map_err(|NotRelayed| Error::NotRelayed),
        (None, Some(since)) => Ok(connection.wait(since, LONG_POLL_LIMIT).await),
        (None, None) => Ok(connection.snapshot()),
    }
}

#[tauri::command]
pub async fn connection_state(
    app: AppHandle,
    applied: Option<u64>,
    since: Option<u64>,
) -> Result<ConnectionSnapshot> {
    connection_state_for(&app, applied, since).await
}

/// Checks for an update with the live session's token. The generation is read before the token,
/// and the update is kept only if the session has not changed since (P8D-06). Nothing is sent once
/// an identity change has asked for the restart (K2).
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>> {
    let shell = app.shell();
    // An identity change is restarting the app: nothing is sent (K2).
    if shell.restarting() {
        return Err(Error::Restarting);
    }
    let server = shell.server()?;
    let sessions = shell.sessions(app.instance_held())?;
    let generation = shell.pending_update().generation();
    let token = sessions
        .live_token(shell.clock.now())
        .await?
        .map(|(token, _)| token);
    let update = updates::check(&app, server, token.as_ref()).await?;
    let info = update.as_ref().map(updates::info);
    shell.pending_update().keep(generation, update)?;
    Ok(info)
}

#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<()> {
    let shell = app.shell();
    let server = shell.server()?;
    let mut update = shell
        .pending_update()
        .take()
        .ok_or_else(|| Error::Update("no update to install; check first".into()))?;
    // The download carries the live session's token to the server's own origin alone (P8D-06).
    let live = match shell.sessions(app.instance_held()) {
        Ok(sessions) => sessions
            .live_token(shell.clock.now())
            .await
            .ok()
            .flatten()
            .map(|(token, _)| token),
        Err(_) => None,
    };
    updates::rewrite_authorization(
        &mut update.headers,
        &update.download_url,
        server.origin(),
        live.as_ref(),
    );
    // The window's size and position first: on Windows the installer starts and the process exits
    // inside download_and_install, with no window event or exit handler after it.
    window_state::save_now(&app);
    // Downloads, verifies the signature against the build's public key, then runs the installer.
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| Error::Update(e.to_string()))?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_cut_switch_names_each_step_and_nothing_else() {
        // RV-F2-1: the native check's switch, as LM15 sets it (scripts/native-check-local.mjs,
        // CUT_STEPS); any other value, or none, cuts nothing.
        assert_eq!(cut_step(Some("state")), Some(Step::State));
        assert_eq!(cut_step(Some("record")), Some(Step::Record));
        assert_eq!(cut_step(Some("pictures")), Some(Step::Pictures));
        for value in [None, Some(""), Some("State"), Some("all"), Some("state ")] {
            assert_eq!(cut_step(value), None, "{value:?}");
        }
        assert_eq!((CUT_VARIABLE, CUT_EXIT_CODE), ("UNIIVERSE_CUT_AFTER", 86));
    }

    #[test]
    fn s14_an_update_is_kept_only_with_the_session_it_was_checked_with() {
        // RC14's generation half (P8D-06).
        let mut pending = PendingUpdate::<u32>::default();
        let generation = pending.generation();
        pending.keep(generation, Some(7)).unwrap();
        assert_eq!(pending.take(), Some(7));
        assert_eq!(pending.take(), None);

        // A check that was out across a change keeps nothing.
        let generation = pending.generation();
        pending.changed();
        assert!(matches!(
            pending.keep(generation, Some(8)),
            Err(Error::Update(_))
        ));
        assert_eq!(pending.take(), None);

        // A change drops an update found before it.
        let generation = pending.generation();
        pending.keep(generation, Some(9)).unwrap();
        pending.changed();
        assert_eq!(pending.take(), None);
    }

    #[test]
    fn a_refused_sign_in_reaches_the_page_reduced() {
        let long = "x".repeat(400);
        let body = json!({
            "ok": false,
            "error": "credentials\u{0}\n",
            "message": format!("Wrong\u{7}password {long}"),
            "retryAfter": 12,
            "token": "d1.not-for-the-page-0000000000000000000000000",
            "session": { "userId": "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718" }
        });
        let reduced = refusal_body(&body);
        assert_eq!(reduced["ok"], json!(false));
        assert_eq!(reduced["error"], json!("credentials"));
        let message = reduced["message"].as_str().unwrap();
        assert!(message.starts_with("Wrongpassword xxx"));
        assert_eq!(message.chars().count(), REFUSAL_TEXT_CHARS);
        assert_eq!(reduced["retryAfter"], json!(12));
        assert_eq!(
            reduced.as_object().unwrap().keys().collect::<Vec<_>>(),
            ["error", "message", "ok", "retryAfter"]
        );
        // No code, an unreadable body, a wait that is not whole seconds: null, and nothing else.
        assert_eq!(
            refusal_body(&Value::Null),
            json!({ "ok": false, "error": null })
        );
        assert_eq!(
            refusal_body(&json!({ "error": 5, "retryAfter": 1.5 })),
            json!({ "ok": false, "error": null })
        );
    }

    #[test]
    fn the_status_names_its_state_and_carries_no_token() {
        let status = SessionStatus {
            session: SessionState::Live {
                user_id: "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718".into(),
                signed_in_at: 1,
                expires_at: 2,
                snapshot: None,
                facts: Facts::default(),
                refreshed: None,
                outdated: Some(true),
                server_time: None,
            },
            server: "https://uniiverse.example".into(),
            updates: false,
            copy: Mode::Disk,
            reason: Some(None),
            drive: None,
            notice: None,
            changed: false,
            removed: false,
            residual: Vec::new(),
            answered: None,
            write: None,
        };
        assert_eq!(
            serde_json::to_value(&status).unwrap(),
            json!({
                "state": "live",
                "userId": "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718",
                "signedInAt": 1,
                "expiresAt": 2,
                "snapshot": null,
                "facts": {},
                "outdated": true,
                "server": "https://uniiverse.example",
                "updates": false,
                "copy": "disk",
                "reason": null,
                "drive": null,
                "changed": false,
                "removed": false,
                "residual": []
            })
        );
        let ended = SessionStatus {
            session: SessionState::Ended {
                user_id: "u".into(),
                ended_at: 3,
            },
            server: "s".into(),
            updates: true,
            copy: Mode::Memory,
            reason: Some(Some("off")),
            drive: Some("D".into()),
            notice: None,
            changed: true,
            removed: true,
            residual: vec![ResidualPlace {
                kind: "pagingFile",
                drive: Some("D".into()),
            }],
            answered: None,
            write: None,
        };
        assert_eq!(
            serde_json::to_value(&ended).unwrap(),
            json!({
                "state": "ended", "userId": "u", "endedAt": 3, "server": "s", "updates": true,
                "copy": "memory", "reason": "off", "drive": "D", "changed": true,
                "removed": true, "residual": [{ "kind": "pagingFile", "drive": "D" }]
            })
        );
        let none = SessionStatus {
            session: SessionState::None,
            server: "s".into(),
            updates: false,
            copy: Mode::Memory,
            reason: Some(Some("unknown")),
            drive: None,
            notice: None,
            changed: false,
            removed: false,
            residual: Vec::new(),
            answered: None,
            write: None,
        };
        assert_eq!(
            serde_json::to_value(&none).unwrap(),
            json!({
                "state": "none", "server": "s", "updates": false, "copy": "memory",
                "reason": "unknown", "drive": null, "changed": false, "removed": false,
                "residual": []
            })
        );
        // After an ended account's removal (K3): the notice, with `none` alone.
        let notice = SessionStatus {
            notice: Some(Notice::AccountEnded),
            ..none.clone()
        };
        assert_eq!(
            serde_json::to_value(&notice).unwrap(),
            json!({
                "state": "none", "server": "s", "updates": false, "copy": "memory",
                "reason": "unknown", "drive": null, "notice": "accountEnded", "changed": false,
                "removed": false, "residual": []
            })
        );
        // While an identity change restarts the app (K2): the state alone, nothing of a record.
        let restarting = SessionStatus {
            session: SessionState::Restarting,
            ..none
        };
        assert_eq!(
            serde_json::to_value(&restarting).unwrap(),
            json!({
                "state": "restarting", "server": "s", "updates": false, "copy": "memory",
                "reason": "unknown", "drive": null, "changed": false, "removed": false,
                "residual": []
            })
        );
        // A blocked record: its own reason alone, and nothing of the record.
        let blocked = SessionStatus {
            session: SessionState::Blocked {
                reason: Block::DataFolder,
            },
            server: "s".into(),
            updates: false,
            copy: Mode::Memory,
            reason: None,
            drive: Some("C".into()),
            notice: None,
            changed: false,
            removed: false,
            residual: Vec::new(),
            answered: None,
            write: None,
        };
        let text = serde_json::to_string(&blocked).unwrap();
        assert_eq!(text.matches("\"reason\"").count(), 1, "{text}");
        assert_eq!(
            serde_json::from_str::<Value>(&text).unwrap(),
            json!({
                "state": "blocked", "reason": "dataFolder", "server": "s", "updates": false,
                "copy": "memory", "drive": "C", "changed": false, "removed": false, "residual": []
            })
        );
    }

    #[test]
    fn the_status_carries_the_server_s_time_its_answer_and_a_write_permit_when_asked() {
        let status = SessionStatus {
            session: SessionState::Live {
                user_id: "u".into(),
                signed_in_at: 1,
                expires_at: 2,
                snapshot: None,
                facts: Facts::default(),
                refreshed: Some(true),
                outdated: None,
                server_time: Some(1_700_000_000_000),
            },
            server: "s".into(),
            updates: false,
            copy: Mode::Disk,
            reason: Some(None),
            drive: None,
            notice: None,
            changed: false,
            removed: false,
            residual: Vec::new(),
            answered: Some(true),
            write: Some(WritePermit {
                ok: true,
                age_ms: Some(30_000),
            }),
        };
        assert_eq!(
            serde_json::to_value(&status).unwrap(),
            json!({
                "state": "live", "userId": "u", "signedInAt": 1, "expiresAt": 2,
                "snapshot": null, "facts": {}, "refreshed": true,
                "serverTime": 1_700_000_000_000_i64, "server": "s", "updates": false,
                "copy": "disk", "reason": null, "drive": null, "changed": false,
                "removed": false, "residual": [], "answered": true,
                "write": { "ok": true, "ageMs": 30_000 }
            })
        );
        // A refused permit has no age; a refresh the server did not answer says so.
        let refused = SessionStatus {
            session: SessionState::None,
            answered: Some(false),
            write: Some(WritePermit::REFUSED),
            ..status
        };
        let shown = serde_json::to_value(&refused).unwrap();
        assert_eq!(shown["answered"], json!(false));
        assert_eq!(shown["write"], json!({ "ok": false, "ageMs": null }));
        assert!(shown.get("serverTime").is_none(), "{shown}");
    }
}
