//! The commands the web view may call, each granted by name in capabilities/main.json. Nothing
//! else of the native side is reachable from it: no file system, shell, process, HTTP or updater
//! plugin permissions are granted.
//!
//! The session (docs/2.0/decisions/0006-desktop-auth.md; PLAN-phase8.md 8k, desktop-session
//! §3.4). The session record (src/session.rs) holds the token; the server client (src/server.rs)
//! only sends. No reply, status or error carries a token.
//!   - `session_status` shows the record; its first call in a process makes the members' pictures
//!     match it, and with `refresh` it asks the server for the session (K6).
//!   - `sign_in` takes an attempt id: one sign-in runs at a time, and an attempt sent twice gets
//!     the first one's outcome, with no second request (K11). The pending end goes first.
//!   - `sign_out` moves the record's token, a live one or one an ended record kept, to the pending
//!     end before anything touches the network (K2); the server's end is sent in the background.
//!   - `server_request` sends the action call alone (K6), with the live session's token. A 401
//!     ends only the session it was sent with: `account-ended` removes the record (K3), any other
//!     401 ends a live one, keeping its token for the end check.
//!   - The end check asks the server about an ended record's token: once at each start, after a
//!     sign-in that did not succeed (at most once a minute), and when the window regains focus (at
//!     most hourly). Only `account-ended` acts.
//!   - Any token the shell lets go of while the server may still hold its session goes to the
//!     pending end (K12), which is sent after the window is built and before any sign-in: an ended
//!     record's too, because the device's clock alone may have ended it.
//!
//! The commands run on `Host`, the app (`AppHandle`) or a test's own (tests/commands.rs).

use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager, Runtime, Window, WindowEvent};
use tauri_plugin_updater::Update;

use crate::error::{Error, Result};
use crate::images::Images;
use crate::instance::InstanceLock;
use crate::protection::{Reading, Reason, Residual};
use crate::server::{image_session, PictureGate, ServerClient, Upstream, PAGE_REQUESTS};
use crate::session::{
    self, device_expiry, reduce_facts, retention_days, Facts, Found, Keep, Live, Moved, Sessions,
    Token, DEFAULT_RETENTION_DAYS, END_CHECK_FOCUS_GAP_MS, END_CHECK_REFUSAL_GAP_MS,
    MAX_LIFETIME_MS,
};
use crate::updates::{self, UpdateInfo};
use crate::web_folder::{owner_tag, FolderCheck, FolderState, Holder, Mode};
use crate::webview_env::ProtectionCheck;
use crate::window_state;

/// The longest username a sign-in sends, in bytes; a longer one is refused and nothing is sent.
pub const MAX_USERNAME_BYTES: usize = 256;
/// The longest password a sign-in sends, in bytes.
pub const MAX_PASSWORD_BYTES: usize = 1_024;
/// How long a sign-out, or an ended account's removal, waits for the members' pictures to leave
/// the disk (D4 #5).
pub const EMPTY_TRASH_LIMIT: Duration = Duration::from_secs(5);
/// The most characters of a refused sign-in's code or text the page gets.
pub const REFUSAL_TEXT_CHARS: usize = 300;
/// How long `sign_in` and `session_status` wait for the folder check's result (local-protection
/// §3.3): with none by then, the folder is unknown.
pub const FOLDER_CHECK_LIMIT: Duration = Duration::from_secs(5);
/// How long `sign_in` and `session_status` wait for the start's protection checks (8ab: WebView2's
/// policies, its crash-report folder, and in Memory the InPrivate check): with no result by then,
/// the start is blocked (`protection`).
pub const PROTECTION_CHECK_LIMIT: Duration = Duration::from_secs(5);
/// How long a full confirming reading serves the writes of member data (encryption-gate.md §2.4).
pub const READING_FRESH_FOR: Duration = Duration::from_secs(60);
/// How long a write waits for a staler reading to be renewed (encryption-gate.md §2.4).
pub const RENEW_LIMIT: Duration = Duration::from_secs(5);
/// Phase 9's copy-only routes (pulls, snapshot pages, refill pages; encryption-gate.md §2.5):
/// none yet. Their answers are refused, rather than relayed unmarked, when the disk may not take
/// them.
pub const COPY_ONLY_ROUTES: &[(&str, &str)] = &[];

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

/// The drive's protection as this process read it (K17; encryption-gate.md §2.4, §2.5, §3.11):
/// the mode the start decided, which never changes within a process; the latest reading with the
/// steady time it was recorded; the last full reading that confirmed; whether a reading refused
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

#[derive(Default)]
struct Readings {
    latest: Option<(Reading, Duration)>,
    /// When the last full reading that confirmed was recorded, and whether it confirmed the
    /// profile's volumes (`keep_snapshot`, §2.2).
    confirmed: Option<(Duration, bool)>,
    /// A full reading refused: in a Disk process, `changed` (§2.5).
    refused: bool,
    /// The residual places that are not confirmed, from the latest full reading (§2.3).
    residual: Vec<Residual>,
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

    /// The latest reading, with the steady time it was recorded.
    pub fn latest(&self) -> Option<(Reading, Duration)> {
        lock(&self.readings).latest.clone()
    }

    /// Keeps `reading` as the latest, recorded at `at`. A full reading that confirms serves the
    /// writes for `READING_FRESH_FOR`; one that refuses sets `changed` in a Disk process; one that
    /// fails (no reading) changes neither. Whether this reading set `changed`.
    fn record(&self, reading: Reading, at: Duration) -> bool {
        let mut readings = lock(&self.readings);
        let was = readings.refused;
        if reading.full {
            if reading.decision.confirmed {
                readings.confirmed = Some((at, reading.profile_confirmed == Some(true)));
            } else if reading.decision.refused {
                readings.refused = true;
            }
            readings.residual = reading.residual.clone();
        }
        readings.latest = Some((reading, at));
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

    /// What a write may do at `now` without a new reading; none when a Disk process's last full
    /// confirming reading is older than `READING_FRESH_FOR` (or there is none): then it reads first.
    pub fn settled(&self, now: Duration) -> Option<WriteGate> {
        if self.memory_only() {
            return Some(WriteGate::Memory);
        }
        let readings = lock(&self.readings);
        if readings.refused {
            return Some(WriteGate::Changed);
        }
        match readings.confirmed {
            Some((at, _)) if now.saturating_sub(at) <= READING_FRESH_FOR => Some(WriteGate::Disk),
            _ => None,
        }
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
    early: Mutex<Option<tokio::sync::oneshot::Receiver<Refreshed>>>,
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
        }
    }

    /// The start found a later build's state file (row 2): from now on the status answers `newer`.
    pub fn mark_newer_state(&self) {
        self.newer_state.store(true, Ordering::SeqCst);
    }

    /// Keeps `reading` as the latest, with the steady time now. A reading that refuses in a Disk
    /// process sets `changed` (encryption-gate.md §2.5): the record's snapshot is stripped then,
    /// in a process that holds the instance lock (`held`). Whether this reading set `changed`.
    pub fn record_reading(&self, reading: Reading, held: bool) -> bool {
        let changed = self.protection.record(reading, self.clock.steady());
        if changed {
            self.strip_snapshot(held);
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
        let protection = &self.protection;
        if let Some(gate) = protection.settled(self.clock.steady()) {
            return gate;
        }
        let _one = protection.renewing.lock().await;
        if let Some(gate) = protection.settled(self.clock.steady()) {
            return gate;
        }
        let Some(renew) = protection.renewer.get().cloned() else {
            return WriteGate::Unread;
        };
        let renewed =
            tokio::time::timeout(RENEW_LIMIT, tokio::task::spawn_blocking(move || renew()));
        if let Ok(Ok(reading)) = renewed.await {
            self.record_reading(reading, held);
        }
        protection
            .settled(self.clock.steady())
            .unwrap_or(WriteGate::Unread)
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

/// Members' pictures follow the drive's protection (encryption-gate.md §3.6): off the disk in a
/// Memory process or a blocked start; in a Disk process, written only under `write_gate`'s `Disk`.
impl PictureGate for Shell {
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
}

/// The session as the page sees it: never the token. `state` names the variant.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum SessionState {
    None,
    /// A newer app's record, kept as it is.
    Newer,
    #[serde(rename_all = "camelCase")]
    Ended {
        user_id: String,
        ended_at: i64,
    },
    /// A live or ended record that this process does not use: the web view's folder is not the
    /// one the start chose, or that could not be told (8o). Nothing of the record is shown.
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
    },
}

/// Why a record is blocked.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Block {
    /// The folder check did not give `Own` (local-protection §3.3).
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
    /// A Disk process in which a reading refused (encryption-gate.md §2.5).
    pub changed: bool,
    /// This start condemned a folder used in Disk mode (encryption-gate.md §3.1, §5.3).
    pub removed: bool,
    /// The residual places that are not confirmed (encryption-gate.md §2.3).
    pub residual: Vec<ResidualPlace>,
}

/// A sign-in's answer for the page: `{ok: true}` after a 200, otherwise the server's refusal,
/// reduced (`refusal_body`). Never the token.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SignInReply {
    pub status: u16,
    pub body: Value,
    /// Whether the app restarts now (8p); false until then.
    pub restarting: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct SignedOut {
    /// Whether the app restarts now (8p); false until then.
    pub restarting: bool,
}

/// A page request's answer: the server's status and body, and whether this answer ended the
/// stored session.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PageReply {
    pub status: u16,
    pub body: Value,
    pub ended: bool,
    /// Whether the page may store this answer in a copy on the disk (encryption-gate.md §2.5): a
    /// Disk process, before `changed`, under a full confirming reading no older than
    /// `READING_FRESH_FOR` when the answer arrived (`relay`).
    pub disk: bool,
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
    let expires_at = device_expiry(now, time("serverTime")?, time("expiresAt")?)?;
    let facts = fields.get("facts");
    Ok(Granted {
        user_id: user_id.to_owned(),
        session: session.clone(),
        facts: reduce_facts(facts),
        retention: retention_days(facts),
        expires_at,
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

/// A change of the session: no early check, a new update generation, no update, and the members'
/// pictures moved to match (`live_key`, the new live session's key, keeps its folder alone; None keeps none).
async fn session_changed<H: Host>(host: &H, live_key: Option<String>) {
    // The early check was the previous session's: the next check sends anew.
    lock(&host.shell().early).take();
    host.shell().pending_update().changed();
    let images = host.images();
    match live_key {
        Some(key) => images.signed_in(Some(key), host.cache_dir()).await,
        None => images.signed_out(host.cache_dir()).await,
    };
}

/// The first status of a process makes the members' pictures match the record, whatever came
/// before it (P8D-09): a process stopped between a record's change and the pictures' move, a
/// garbage record, a credential removed outside the app. A live session keeps its own folder
/// alone; anything else keeps none.
async fn reconcile<H: Host>(host: &H, sessions: &Sessions) {
    let live = sessions.live_token(host.shell().clock.now()).await;
    let key = live.ok().flatten().map(|(token, _)| image_session(&token));
    let images = host.images();
    match key {
        Some(key) => images.signed_in(Some(key), host.cache_dir()).await,
        None => images.signed_out(host.cache_dir()).await,
    };
}

/// K3's removal, until 8p: for an `account-ended` answer to `sent`, the record goes only while it
/// still holds `sent`; then, as at a sign-out, the cached attempt, the update and the members'
/// pictures go. Nothing goes to the pending end: the server holds no session to end. Whether the
/// record was removed.
async fn end_account<H: Host>(host: &H, sessions: &Sessions, sent: &Token) -> bool {
    if !matches!(sessions.take_if(sent).await, Ok(true)) {
        return false;
    }
    host.shell().forget_attempt();
    session_changed(host, None).await;
    host.images().empty_trash_now(EMPTY_TRASH_LIMIT).await;
    true
}

/// A 401 for `sent` on the refresh or the action call (desktop-session §3.3): `account-ended`
/// removes the record while it holds `sent` (K3); any other 401 ends a live record holding `sent`,
/// keeping the token for the end check. A 401 for an older token changes nothing. Whether this
/// answer ended the stored session.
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
    false
}

/// What a refresh did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Refreshed {
    Updated,
    NotUpdated,
    /// 426: this version is refused; the record is kept.
    Outdated,
    /// The answer ended or removed the session (a 401, or a session for another account).
    Ended,
}

/// The refresh (K6): the session check with the live token, applied to the record only while it
/// still holds that token, for the same member. One at a time.
async fn refresh<H: Host>(host: &H, server: &ServerClient, sessions: &Sessions) -> Refreshed {
    let shell = host.shell();
    let _one = shell.refresh_lock.lock().await;
    let Ok(Some((token, user_id))) = sessions.live_token(shell.clock.now()).await else {
        return Refreshed::NotUpdated;
    };
    let Ok(answer) = server.session(&token).await else {
        return Refreshed::NotUpdated;
    };
    let now = shell.clock.now();
    match answer.status {
        200 => match granted(&answer.body, now) {
            Ok(fresh) if fresh.user_id == user_id => {
                // The record's snapshot is a write of member data: in a Disk process, under a
                // fresh full reading (renewed first), or not on the disk (`keep_snapshot`).
                shell.write_gate(host.instance_held()).await;
                let now = shell.clock.now();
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
                    Refreshed::Updated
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
    }
}

/// `session_status`: the record as the page may see it, after the clock's rules. The first call in
/// a process reconciles the members' pictures; a record that left live since changes the session;
/// with `refresh` and a live record, the server is asked first, or the early check is joined.
///
/// The start's facts come first (8o): after a later build's state file (row 2) the answer is
/// `newer`, whatever the record; a live or ended record is `blocked` unless the folder check gave
/// `Own`, waited for up to `FOLDER_CHECK_LIMIT`, and nothing is sent for it. With no record there is
/// no wait: the answer stays `none`.
pub async fn status<H: Host>(host: &H, refresh_first: bool) -> Result<SessionStatus> {
    let shell = host.shell();
    let server = shell.server()?;
    let sessions = shell.sessions(host.instance_held())?;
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
    let recorded = !newer && matches!(loaded.found, Found::Live(_) | Found::Ended(_));
    let blocked = if !recorded {
        None
    } else if shell.data_folder.wait(FOLDER_CHECK_LIMIT).await != FolderState::Own {
        Some(Block::DataFolder)
    } else if shell
        .protection
        .check
        .wait(PROTECTION_CHECK_LIMIT)
        .await
        .is_err()
    {
        Some(Block::Protection)
    } else {
        None
    };
    let mut refreshed = None;
    if refresh_first && !newer && blocked.is_none() && matches!(loaded.found, Found::Live(_)) {
        let done = match early {
            // The sender is gone only if its task was: no answer came.
            Some(answer) => answer.await.unwrap_or(Refreshed::NotUpdated),
            None => refresh(host, server, sessions).await,
        };
        refreshed = Some(done);
        loaded = sessions.load(shell.clock.now()).await?;
        if loaded.left_live {
            session_changed(host, None).await;
        }
    }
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
            refreshed: refreshed.map(|done| done == Refreshed::Updated),
            outdated: refreshed
                .filter(|done| *done == Refreshed::Outdated)
                .map(|_| true),
        },
    };
    let (reason, drive) = shell.protection.reason_and_drive();
    Ok(SessionStatus {
        reason: (!matches!(session, SessionState::Blocked { .. })).then_some(reason),
        session,
        server: server.origin().origin().ascii_serialization(),
        updates: host.updates(),
        copy: shell.protection.mode(),
        drive,
        changed: shell.protection.changed(),
        removed: shell.protection.removed(),
        residual: shell.protection.residual(),
    })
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
            _ => Refreshed::NotUpdated,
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

/// One sign-in request and what follows from its answer.
async fn sign_in_once<H: Host>(
    host: &H,
    server: &ServerClient,
    sessions: &Sessions,
    username: &str,
    password: &str,
) -> Result<SignInReply> {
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
    let expires_at = live.expires_at;
    // The record's snapshot is a write of member data: in a Disk process, under a fresh full
    // reading (renewed first), or not on the disk (`keep_snapshot`).
    host.shell().write_gate(host.instance_held()).await;
    match sessions.replace(live, now).await {
        Ok(moved) => {
            session_changed(host, Some(image_session(&token))).await;
            // The previous record's token, if any, is in the pending end (K12): a live one, or one
            // an ended record kept.
            if moved != Moved::Nothing {
                spawn_pending_ends(host);
            }
            Ok(SignInReply {
                status: 200,
                body: json!({ "ok": true }),
                restarting: false,
            })
        }
        Err(error) => {
            // The record could not be written: the new session is ended in the background (K12).
            let _ = sessions.push_pending(token, expires_at, now).await;
            spawn_pending_ends(host);
            Err(error)
        }
    }
}

/// `sign_in`: the attempt id must be a UUID, the username at most `MAX_USERNAME_BYTES` and the
/// password at most `MAX_PASSWORD_BYTES`, and the folder check must give `Own` (waited for up to
/// `FOLDER_CHECK_LIMIT`; `dataFolder` otherwise); otherwise nothing is sent. One sign-in runs at a time,
/// and an attempt id sent again gets the first one's outcome with no request (K11). The pending
/// end goes first, for at most its limit (K2). A sign-in that does not succeed changes nothing
/// itself; with an ended record's token held, it starts one end check (K3).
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
    let _ = tokio::time::timeout(server.timeouts().end, send_pending_ends(host)).await;
    let outcome = sign_in_once(host, server, sessions, username, password).await;
    if !matches!(outcome, Ok(SignInReply { status: 200, .. })) {
        start_end_check(host, Trigger::Refused);
    }
    shell.remember_attempt(attempt, &outcome);
    outcome
}

/// `sign_out`, until 8p: the record goes before anything touches the network, its token to the
/// pending end (K2), a live one or one an ended record kept; then the update and the members'
/// pictures, emptied from the disk before the reply (D4 #5). The server's end is sent in the
/// background. A record that could not be taken is `credentialStore`, after the rest is done.
pub async fn sign_out_now<H: Host>(host: &H) -> Result<SignedOut> {
    let shell = host.shell();
    let sessions = shell.sessions(host.instance_held())?;
    shell.forget_attempt();
    let taken = sessions.take_to_pending(shell.clock.now()).await;
    session_changed(host, None).await;
    host.images().empty_trash_now(EMPTY_TRASH_LIMIT).await;
    spawn_pending_ends(host);
    taken.map(|_| SignedOut { restarting: false })
}

/// `server_request`: `PAGE_REQUESTS` alone (K6), with the live session's token; refused with
/// nothing sent otherwise, and `signedOut` with no live session. A 401 is handled by
/// `on_unauthorized`; `ended` says whether this answer ended the stored session.
pub async fn page_request<H: Host>(
    host: &H,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<PageReply> {
    let shell = host.shell();
    let server = shell.server()?;
    let sessions = shell.sessions(host.instance_held())?;
    let call = server.page_call(method, path)?;
    let route = route_of(method, path);
    // A copy-only route is not sent once the disk may take none of its answers (`changed`).
    if route == Route::CopyOnly && shell.protection.changed() {
        return Err(Error::ProtectionChanged);
    }
    let Some((token, _)) = sessions.live_token(shell.clock.now()).await? else {
        return Err(Error::SignedOut);
    };
    let answer = server.request(&call, body, &token).await?;
    let ended = answer.status == 401 && on_unauthorized(host, sessions, &token, &answer.body).await;
    // The relay's mark, as the answer arrives (encryption-gate.md §2.5).
    let disk = relay(route, shell.write_gate(host.instance_held()).await)?;
    Ok(PageReply {
        status: answer.status,
        body: answer.body,
        ended,
        disk,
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
            Err(Error::Unreachable) => break,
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
/// at a time, never after `Shell::stop_end_checks`, and only when `trigger` is due.
pub async fn end_check<H: Host>(host: &H, trigger: Trigger) -> EndCheck {
    let shell = host.shell();
    if shell.checks.off.load(Ordering::SeqCst) {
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

/// The window's events the session follows: the main window regaining focus starts an end check,
/// at most hourly (K3).
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() == crate::window::MAIN && matches!(event, WindowEvent::Focused(true)) {
        start_end_check(window.app_handle(), Trigger::Focus);
    }
}

#[tauri::command]
pub async fn session_status(app: AppHandle, refresh: Option<bool>) -> Result<SessionStatus> {
    status(&app, refresh.unwrap_or(false)).await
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

/// Checks for an update with the live session's token. The generation is read before the token,
/// and the update is kept only if the session has not changed since (P8D-06).
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<UpdateInfo>> {
    let shell = app.shell();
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
            },
            server: "https://uniiverse.example".into(),
            updates: false,
            copy: Mode::Disk,
            reason: Some(None),
            drive: None,
            changed: false,
            removed: false,
            residual: Vec::new(),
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
            changed: true,
            removed: true,
            residual: vec![ResidualPlace {
                kind: "pagingFile",
                drive: Some("D".into()),
            }],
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
            changed: false,
            removed: false,
            residual: Vec::new(),
        };
        assert_eq!(
            serde_json::to_value(&none).unwrap(),
            json!({
                "state": "none", "server": "s", "updates": false, "copy": "memory",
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
            changed: false,
            removed: false,
            residual: Vec::new(),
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
}
