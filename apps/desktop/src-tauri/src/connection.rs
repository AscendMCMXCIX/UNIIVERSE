//! The connection state (docs/2.0/decisions/0022-connectivity-required.md, decision 2;
//! client.md 3.8; PLAN-phase9.md 9ab): how old the copy's last applied pull is, held by the shell
//! for every window of the session, with the window's visibility, its wakes, its page loads and
//! the boot time. A member's data is on screen only while the last applied pull is younger than
//! `CONNECTION_GRACE`.
//!
//! - **Stamps.** Each 200 of the sync routes that the relay passes to the page is stamped as it
//!   arrives (`stamp`): both clocks are read then and kept, with the session generation its
//!   request was sent in, in a ring of the last `STAMPS_KEPT`. The relay reads the clocks as the
//!   answer arrives (`arrival`) and stamps it once it passes it on (`stamp_arrived`): an answer it
//!   refuses leaves no stamp, and the drive's reading before the write does not date one later.
//!   The page reports the answer it applied by its stamp (`applied`). Only a stamp in the ring, of
//!   the current generation and newer than the last one applied, is taken; any other is
//!   `NotRelayed` and changes nothing. So the age runs from a server's answer, and a fault in the
//!   page cannot reset it without one.
//! - **The age** is the larger of the wall-clock and monotonic differences since that answer
//!   arrived, so neither a sleep that stops the monotonic clock nor a wall clock moved back can
//!   lengthen it. The window is locked while no pull has been applied in the session (`never`),
//!   from when the age reaches the grace (`grace`), and from when the wall clock reads more than
//!   phase 8's tolerance (`session::CLOCK_TOLERANCE_MS`) before that arrival (`clockBack`). Either
//!   expiry holds until the next applied pull: setting the clock again lifts nothing.
//! - **The version** goes up at every change a page acts on: a pull applied, an expiry, a session
//!   change (`reset`), the window's visibility, a wake and a page load. `wait` (the long-poll)
//!   answers every waiting document at once when it does, and each at the latest at its limit, so
//!   that every window learns the lock without Tauri's events. A waiting call also wakes when the
//!   grace would end, and every call and every wake reads the clocks again, because the monotonic
//!   clock, and tokio's timers with it, may stop while the PC sleeps.
//! - **Visible** means not minimised, not hidden, the Windows session not locked and the PC not
//!   suspended. Focus never counts: an activation is a wake only.
//!
//! Every reading of time goes through the injected `Clock` (src/commands.rs), so that the tests
//! move the wall clock and the monotonic clock apart. This module is the state alone: the page
//! reaches it only through a command of its own (`connection_state`, with its own permission), and
//! the relay's stamps and the window's events are given to it by the code that receives them.
//!
//! The native check's own builds, and the tests, also have a clock offset (`offset_to`): both
//! clocks read that much later, so that a check sees the grace end without a real wait. Only the
//! native check's harness sets it, through a file (src/clock_steps.rs; kickoff answer 5.3), never
//! the page. The release build has none of it: the field and its reading are compiled only with
//! the `native-check-cuts` feature, which only the WebDriver builds turn on.

use std::collections::VecDeque;
#[cfg(any(test, feature = "native-check-cuts"))]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tokio::sync::watch;
use tokio::time::Instant;

use crate::commands::Clock;
use crate::session::CLOCK_TOLERANCE_MS;

/// How long an applied pull keeps a member's data on screen, counted from its answer's arrival
/// (ADR 0022, decision 2).
pub const CONNECTION_GRACE: Duration = Duration::from_secs(600);
/// How many relayed answers' stamps are kept (client.md 3.8): an older one can no longer be
/// applied.
pub const STAMPS_KEPT: usize = 16;
/// The longest a waiting call waits for a change before it answers with the state as it is (the
/// long-poll).
pub const LONG_POLL_LIMIT: Duration = Duration::from_secs(30);
/// How far back `recentLoads` counts page loads: the memory breaker's 10 minutes (client.md 11.1).
pub const RECENT_LOADS_WINDOW: Duration = Duration::from_secs(600);
/// The most page loads `recentLoads` counts, so that a reload loop holds no more than this many
/// times. The memory breaker stops at three.
pub const RECENT_LOADS_KEPT: usize = 64;

const GRACE_MS: u64 = CONNECTION_GRACE.as_secs() * 1_000;
const RECENT_LOADS_WINDOW_MS: u64 = RECENT_LOADS_WINDOW.as_secs() * 1_000;

/// Why the window is locked, or `none` while it is not.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// No pull has been applied in the session.
    Never,
    /// The age reached `CONNECTION_GRACE`.
    Grace,
    /// The wall clock read more than phase 8's tolerance before the last applied pull's arrival.
    ClockBack,
    /// Not locked.
    None,
}

/// What woke the window: each is a reason for the page to try a pull at once (client.md 3.10).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WakeKind {
    /// Restored from minimised.
    Restore,
    /// Activated (focus), which never changes the window's visibility.
    Activate,
    /// The Windows session unlocked.
    Unlock,
    /// The PC resumed from sleep.
    Resume,
    /// Shown after being hidden.
    Shown,
}

/// The last wake: its number in the process, from 1, and its kind.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Wake {
    pub seq: u64,
    pub kind: WakeKind,
}

/// What `connection_state` answers the page (client.md 3.8), in camelCase.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// One more at every change a page acts on (the module's notes).
    pub version: u64,
    /// The session generation (`Connection::reset`).
    pub generation: u64,
    /// When the last applied pull's answer arrived, on the wall clock: in this session only.
    pub last_applied_ms: Option<i64>,
    /// How old that answer is: the larger of the two clocks' differences.
    pub age_ms: Option<u64>,
    pub locked: bool,
    pub why: Why,
    pub grace_ms: u64,
    pub visible: bool,
    /// None until the process's first wake.
    pub wake: Option<Wake>,
    /// The app's own pages that finished loading in the process.
    pub page_loads: u32,
    /// Those of the last `RECENT_LOADS_WINDOW`, the process's first left out, and at most
    /// `RECENT_LOADS_KEPT`.
    pub recent_loads: u32,
    /// When the PC started, on the wall clock, as given at the process's start.
    pub boot_ms: i64,
}

/// An `applied` that names no stamp the relay gave in this session, or one already spent.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[error("the answer reported as applied is not one the shell relayed in this session")]
pub struct NotRelayed;

/// When a sync answer arrived, on both clocks (`Connection::arrival`), until the relay stamps it.
#[derive(Clone, Copy, Debug)]
pub struct Arrival(At);

/// A moment, on both clocks.
#[derive(Clone, Copy, Debug)]
struct At {
    wall: i64,
    mono: Duration,
}

impl At {
    /// How long before `now` this was, in milliseconds: the larger of the wall-clock and monotonic
    /// differences, never below zero.
    fn age(self, now: At) -> u64 {
        let wall = now.wall.saturating_sub(self.wall);
        let mono = now.mono.saturating_sub(self.mono).as_millis();
        let mono = i64::try_from(mono).unwrap_or(i64::MAX);
        u64::try_from(wall.max(mono)).unwrap_or(0)
    }

    /// This moment on both clocks moved `ms` later (the clock offset), each saturating.
    #[cfg(any(test, feature = "native-check-cuts"))]
    fn later(self, ms: u64) -> At {
        At {
            wall: self
                .wall
                .saturating_add(i64::try_from(ms).unwrap_or(i64::MAX)),
            mono: self.mono.saturating_add(Duration::from_millis(ms)),
        }
    }
}

/// An answer the relay passed to the page: its stamp, the generation its request was sent in, and
/// when it arrived.
struct Relayed {
    stamp: u64,
    generation: u64,
    arrived: At,
}

/// The session's last applied pull: its answer's stamp and arrival.
struct Applied {
    stamp: u64,
    arrived: At,
}

struct State {
    version: u64,
    generation: u64,
    /// The next stamp given: from 1, one more each time, never given twice in the process.
    next_stamp: u64,
    /// The last `STAMPS_KEPT` relayed answers, oldest first.
    relayed: VecDeque<Relayed>,
    applied: Option<Applied>,
    /// The expiry the clocks reached since the last applied pull, held until the next one.
    expired: Option<Why>,
    minimised: bool,
    hidden: bool,
    session_locked: bool,
    suspended: bool,
    wake: Option<Wake>,
    page_loads: u32,
    /// The loads after the process's first, while they are recent, oldest first.
    recent_loads: VecDeque<At>,
}

impl State {
    fn visible(&self) -> bool {
        !(self.minimised || self.hidden || self.session_locked || self.suspended)
    }

    /// Reads the clocks at `now`: the loads that are no longer recent go, and an expiry the clocks
    /// have reached is held. Whether an expiry was reached now.
    fn settle(&mut self, now: At) -> bool {
        self.recent_loads
            .retain(|load| load.age(now) < RECENT_LOADS_WINDOW_MS);
        let (Some(applied), None) = (&self.applied, self.expired) else {
            return false;
        };
        let why = if now.wall < applied.arrived.wall.saturating_sub(CLOCK_TOLERANCE_MS) {
            Why::ClockBack
        } else if applied.arrived.age(now) >= GRACE_MS {
            Why::Grace
        } else {
            return false;
        };
        self.expired = Some(why);
        true
    }

    /// How long until the grace ends, while the session's applied pull has not expired.
    fn until_grace(&self, now: At) -> Option<Duration> {
        match (&self.applied, self.expired) {
            (Some(applied), None) => Some(Duration::from_millis(
                GRACE_MS.saturating_sub(applied.arrived.age(now)),
            )),
            _ => None,
        }
    }

    /// Takes the answer stamped `stamp` as the session's last applied pull: only a relayed answer
    /// still in the ring, of the current generation, and newer than the last one applied. It and
    /// every older stamp are then spent.
    fn take(&mut self, stamp: u64) -> Result<(), NotRelayed> {
        let index = self
            .relayed
            .iter()
            .position(|relayed| relayed.stamp == stamp)
            .ok_or(NotRelayed)?;
        let relayed = &self.relayed[index];
        let newer = self
            .applied
            .as_ref()
            .is_none_or(|applied| stamp > applied.stamp);
        if relayed.generation != self.generation || !newer {
            return Err(NotRelayed);
        }
        let arrived = relayed.arrived;
        self.relayed.drain(..=index);
        self.applied = Some(Applied { stamp, arrived });
        self.expired = None;
        Ok(())
    }

    fn snapshot(&self, now: At, boot_ms: i64) -> Snapshot {
        let why = match (&self.applied, self.expired) {
            (None, _) => Why::Never,
            (Some(_), Some(why)) => why,
            (Some(_), None) => Why::None,
        };
        let recent = self
            .recent_loads
            .iter()
            .filter(|load| load.age(now) < RECENT_LOADS_WINDOW_MS)
            .count();
        Snapshot {
            version: self.version,
            generation: self.generation,
            last_applied_ms: self.applied.as_ref().map(|applied| applied.arrived.wall),
            age_ms: self
                .applied
                .as_ref()
                .map(|applied| applied.arrived.age(now)),
            locked: why != Why::None,
            why,
            grace_ms: GRACE_MS,
            visible: self.visible(),
            wake: self.wake,
            page_loads: self.page_loads,
            recent_loads: u32::try_from(recent).unwrap_or(u32::MAX),
            boot_ms,
        }
    }
}

/// The connection state of one process: one for every window, its session keyed by phase 8's
/// session generation (`reset`).
pub struct Connection {
    clock: Clock,
    boot_ms: i64,
    state: Mutex<State>,
    /// Told of every change, so that each waiting call reads the state again.
    changes: watch::Sender<()>,
    /// The clock offset in milliseconds (`offset_to`): 0 until the native check's harness moves
    /// it, and only ever larger. Written under the state's lock.
    #[cfg(any(test, feature = "native-check-cuts"))]
    offset_ms: AtomicU64,
}

impl Connection {
    /// The state as a process starts: generation 0, as phase 8's (src/commands.rs,
    /// `PendingUpdate`), no pull applied, and the window hidden, as it is built (tauri.conf.json's
    /// `visible: false`). `boot_ms` is when the PC started, on the wall clock.
    pub fn new(clock: Clock, boot_ms: i64) -> Connection {
        Connection {
            clock,
            boot_ms,
            state: Mutex::new(State {
                version: 1,
                generation: 0,
                next_stamp: 1,
                relayed: VecDeque::with_capacity(STAMPS_KEPT + 1),
                applied: None,
                expired: None,
                minimised: false,
                hidden: true,
                session_locked: false,
                suspended: false,
                wake: None,
                page_loads: 0,
                recent_loads: VecDeque::new(),
            }),
            changes: watch::Sender::new(()),
            #[cfg(any(test, feature = "native-check-cuts"))]
            offset_ms: AtomicU64::new(0),
        }
    }

    /// The session generation in force. A request reads it before its token, for its answer's
    /// stamp (src/commands.rs, `page_request`; RV-N-1).
    pub fn generation(&self) -> u64 {
        self.state().generation
    }

    /// A change of the session (a sign-in, a sign-out, an ended account: phase 8's generation).
    /// The applied pull and any expiry are forgotten, so that the window is locked (`never`) until
    /// a pull is applied in `generation`, and the other generations' stamps go. The window's own
    /// state stays: its visibility, its wakes and its page loads.
    pub fn reset(&self, generation: u64) {
        self.change(|state, _| {
            state.generation = generation;
            state.applied = None;
            state.expired = None;
            state
                .relayed
                .retain(|relayed| relayed.generation == generation);
            true
        });
    }

    /// The stamp of a sync answer of 200 that the relay passes to the page, given as it arrives.
    /// Both clocks are read now, and kept with `sent_in`, the generation its request was sent in
    /// (`generation`, read before the request's token). Nothing changes for the page until it
    /// reports the answer applied.
    pub fn stamp(&self, sent_in: u64) -> u64 {
        self.stamp_arrived(sent_in, self.arrival())
    }

    /// The clocks as a sync answer arrives, for its stamp once the relay passes it on.
    pub fn arrival(&self) -> Arrival {
        Arrival(self.now())
    }

    /// `stamp`, for an answer that arrived at `arrival`: the relay reads the clocks as the answer
    /// arrives and stamps it once it has passed its checks, so that the age runs from the arrival
    /// and an answer it refuses is never stamped.
    pub fn stamp_arrived(&self, sent_in: u64, arrival: Arrival) -> u64 {
        let mut state = self.state();
        let Arrival(arrived) = arrival;
        let stamp = state.next_stamp;
        state.next_stamp += 1;
        state.relayed.push_back(Relayed {
            stamp,
            generation: sent_in,
            arrived,
        });
        if state.relayed.len() > STAMPS_KEPT {
            state.relayed.pop_front();
        }
        stamp
    }

    /// The page applied the answer stamped `stamp`: from now on the age runs from that answer's
    /// arrival. Refused, with nothing changed, for any stamp but an unspent one of this session
    /// newer than the last one applied (mutant 14). Never waits.
    pub fn applied(&self, stamp: u64) -> Result<Snapshot, NotRelayed> {
        let mut state = self.state();
        let now = self.now();
        let taken = state.take(stamp);
        let snapshot = self.commit(&mut state, now, taken.is_ok());
        taken.map(|()| snapshot)
    }

    /// The state now, with the clocks read again.
    pub fn snapshot(&self) -> Snapshot {
        let mut state = self.state();
        let now = self.now();
        self.commit(&mut state, now, false)
    }

    /// The long-poll: the state as soon as its version is above `since`, or at `limit` as it is
    /// then. A change answers every waiting call at once. A call also reads the clocks again when
    /// the grace would end, so that an expiry answers it at that moment.
    pub async fn wait(&self, since: u64, limit: Duration) -> Snapshot {
        let mut changes = self.changes.subscribe();
        let deadline = Instant::now() + limit;
        loop {
            let (snapshot, until_grace) = {
                let mut state = self.state();
                let now = self.now();
                let snapshot = self.commit(&mut state, now, false);
                (snapshot, state.until_grace(now))
            };
            let checked = Instant::now();
            if snapshot.version > since || checked >= deadline {
                return snapshot;
            }
            let until = until_grace.map_or(deadline, |left| deadline.min(checked + left));
            // A change or the time: either way, the state is read again. The sender lives as long
            // as `self`, so `changed` cannot fail here.
            let _ = tokio::time::timeout_at(until, changes.changed()).await;
        }
    }

    /// The window minimised or not, as its last resize left it (tauri's `WindowEvent::Resized`
    /// and `Window::is_minimized`). Coming back from minimised is a wake (`restore`); a resize
    /// that changes neither is nothing.
    pub fn minimised(&self, minimised: bool) {
        self.event(|state| {
            let restored = state.minimised && !minimised;
            state.minimised = minimised;
            restored.then_some(WakeKind::Restore)
        });
    }

    /// The window hidden, or shown, by the shell. Shown after being hidden is a wake (`shown`).
    pub fn hidden(&self, hidden: bool) {
        self.event(|state| {
            let shown = state.hidden && !hidden;
            state.hidden = hidden;
            shown.then_some(WakeKind::Shown)
        });
    }

    /// The Windows session locked (`WTS_SESSION_LOCK`) or unlocked (`WTS_SESSION_UNLOCK`). Each
    /// unlock is a wake (`unlock`).
    pub fn session_locked(&self, locked: bool) {
        self.event(|state| {
            state.session_locked = locked;
            (!locked).then_some(WakeKind::Unlock)
        });
    }

    /// The PC suspending (`PBT_APMSUSPEND`) or resuming (`PBT_APMRESUMEAUTOMATIC`). Each resume is
    /// a wake (`resume`), which, as every wake does, reads the clocks again.
    pub fn suspended(&self, suspended: bool) {
        self.event(|state| {
            state.suspended = suspended;
            (!suspended).then_some(WakeKind::Resume)
        });
    }

    /// The window activated (tauri's `WindowEvent::Focused(true)`): a wake (`activate`), never a
    /// change of visibility.
    pub fn activated(&self) {
        self.event(|_| Some(WakeKind::Activate));
    }

    /// A page of the app's own origins finished loading. Every load after the process's first
    /// counts toward `recentLoads`.
    pub fn page_loaded(&self) {
        self.change(|state, now| {
            if state.page_loads > 0 {
                state.recent_loads.push_back(now);
                if state.recent_loads.len() > RECENT_LOADS_KEPT {
                    state.recent_loads.pop_front();
                }
            }
            state.page_loads = state.page_loads.saturating_add(1);
            true
        });
    }

    /// A window's event: a change of its visibility, or a wake, is a change.
    fn event(&self, event: impl FnOnce(&mut State) -> Option<WakeKind>) {
        self.change(|state, _| {
            let visible = state.visible();
            let wake = event(state);
            if let Some(kind) = wake {
                let seq = state.wake.map_or(1, |last| last.seq + 1);
                state.wake = Some(Wake { seq, kind });
            }
            wake.is_some() || state.visible() != visible
        });
    }

    /// Runs `change` on the state, at the clocks' reading, and commits it. `change` says whether
    /// it changed what the page sees.
    fn change(&self, change: impl FnOnce(&mut State, At) -> bool) {
        let mut state = self.state();
        let now = self.now();
        let changed = change(&mut state, now);
        self.commit(&mut state, now, changed);
    }

    /// Reads the clocks into the state at `now` (`State::settle`). On a change, `changed` or an
    /// expiry reached now, the version goes up one and every waiting call is told. The state as
    /// the page sees it.
    fn commit(&self, state: &mut State, now: At, changed: bool) -> Snapshot {
        let expired = state.settle(now);
        if expired || changed {
            state.version += 1;
            self.changes.send_modify(|_| {});
        }
        state.snapshot(now, self.boot_ms)
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(not(any(test, feature = "native-check-cuts")))]
    fn now(&self) -> At {
        At {
            wall: self.clock.now(),
            mono: self.clock.steady(),
        }
    }

    /// The clocks, each moved by the clock offset (`offset_to`).
    #[cfg(any(test, feature = "native-check-cuts"))]
    fn now(&self) -> At {
        let at = At {
            wall: self.clock.now(),
            mono: self.clock.steady(),
        };
        at.later(self.offset_ms.load(Ordering::SeqCst))
    }

    /// The native check's clock offset (src/clock_steps.rs; kickoff answer 5.3), in its own builds
    /// and the tests alone: from now on both clocks read `total_ms` later than they would, the
    /// offset since the process started, never a difference. Every waiting call is told, so that it
    /// reads the clocks again and sets its timer for the grace's end at its new time; the version
    /// goes up only for an expiry the clocks reached. Refused, with nothing changed, for a total
    /// below the one in force.
    #[cfg(any(test, feature = "native-check-cuts"))]
    pub fn offset_to(&self, total_ms: u64) -> bool {
        let mut state = self.state();
        if total_ms < self.offset_ms.load(Ordering::SeqCst) {
            return false;
        }
        self.offset_ms.store(total_ms, Ordering::SeqCst);
        let now = self.now();
        self.commit(&mut state, now, false);
        self.changes.send_modify(|_| {});
        true
    }
}

/// When the PC started, on the wall clock (`bootMs`, client.md 3.8): the wall clock's `now_ms`
/// less the time since boot. 0 when that time is unknown or the result is not after the epoch,
/// which the page reads as unknown.
pub fn boot_ms(now_ms: i64, since_boot: Option<Duration>) -> i64 {
    let since = since_boot.and_then(|since| i64::try_from(since.as_millis()).ok());
    match since.and_then(|since| now_ms.checked_sub(since)) {
        Some(boot) if boot > 0 => boot,
        _ => 0,
    }
}

/// The time since the PC started, sleep and hibernation included: `GetTickCount64` on Windows.
#[cfg(windows)]
pub fn since_boot() -> Option<Duration> {
    // SAFETY: GetTickCount64 takes nothing, and only reads the system's tick count.
    let ms = unsafe { windows::Win32::System::SystemInformation::GetTickCount64() };
    Some(Duration::from_millis(ms))
}

/// The time since the PC started, suspend included: Linux's `/proc/uptime`, the boot clock
/// (`CLOCK_BOOTTIME`), for the test shell.
#[cfg(target_os = "linux")]
pub fn since_boot() -> Option<Duration> {
    std::fs::read_to_string("/proc/uptime")
        .ok()
        .as_deref()
        .and_then(parse_uptime)
}

/// Elsewhere, not known.
#[cfg(not(any(windows, target_os = "linux")))]
pub fn since_boot() -> Option<Duration> {
    None
}

/// `/proc/uptime`'s first field, seconds with a decimal fraction, read to the millisecond: digits,
/// then a point and more digits, or none. Anything else is unread.
#[cfg_attr(not(any(test, target_os = "linux")), allow(dead_code))]
fn parse_uptime(text: &str) -> Option<Duration> {
    let first = text.split_whitespace().next()?;
    let (whole, fraction) = first.split_once('.').unwrap_or((first, "0"));
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || !digits(fraction) {
        return None;
    }
    let millis: String = fraction.chars().chain("000".chars()).take(3).collect();
    let seconds = Duration::from_secs(whole.parse().ok()?);
    Some(seconds + Duration::from_millis(millis.parse().ok()?))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicI64, Ordering};
    use std::sync::Arc;

    use serde_json::json;
    use tokio::task::JoinHandle;
    use tokio::time::{advance, Instant};

    use super::*;

    /// A device time (1 Dec 2026, in milliseconds since the epoch): the wall clock as each test
    /// starts.
    const T0: i64 = 1_796_083_200_000;
    /// The boot time the tests give.
    const BOOT: i64 = T0 - 3_600_000;
    const MINUTE_MS: i64 = 60_000;
    const MINUTE_MS_U64: u64 = 60_000;
    const MINUTE: Duration = Duration::from_secs(60);
    const MS: Duration = Duration::from_millis(1);
    const SECOND: Duration = Duration::from_secs(1);
    /// Longer than the grace: a waiting call that only its own limit would answer.
    const HOUR: Duration = Duration::from_secs(3_600);

    /// The injected clocks. Both follow tokio's clock, which each test pauses (`start_paused`) and
    /// moves itself (`advance`), so that the waiting calls' timers move with them. The wall clock
    /// can also be moved alone (`move_wall`): as a person or a time server sets it, or as a sleep
    /// that stopped the monotonic clock, and every timer with it, leaves it.
    struct Clocks {
        start: Instant,
        wall_moved: AtomicI64,
    }

    impl Clocks {
        fn wall(&self) -> i64 {
            T0 + millis(self.start.elapsed()) + self.wall_moved.load(Ordering::SeqCst)
        }

        fn mono(&self) -> Duration {
            self.start.elapsed()
        }

        fn move_wall(&self, by_ms: i64) {
            self.wall_moved.fetch_add(by_ms, Ordering::SeqCst);
        }
    }

    fn millis(duration: Duration) -> i64 {
        i64::try_from(duration.as_millis()).unwrap()
    }

    /// The connection state as a process starts, on the injected clocks.
    fn process() -> (Arc<Connection>, Arc<Clocks>) {
        let clocks = Arc::new(Clocks {
            start: Instant::now(),
            wall_moved: AtomicI64::new(0),
        });
        let (wall, mono) = (Arc::clone(&clocks), Arc::clone(&clocks));
        let clock = Clock::new(move || wall.wall(), move || mono.mono());
        (Arc::new(Connection::new(clock, BOOT)), clocks)
    }

    /// A sync answer relayed now, in the current session, then reported applied.
    fn pull(connection: &Connection) -> Snapshot {
        let stamp = connection.stamp(connection.generation());
        connection
            .applied(stamp)
            .expect("a stamp just relayed is taken")
    }

    /// A document's waiting call, on its own task.
    fn waiter(connection: &Arc<Connection>, since: u64, limit: Duration) -> JoinHandle<Snapshot> {
        let connection = Arc::clone(connection);
        tokio::spawn(async move { connection.wait(since, limit).await })
    }

    /// Lets the waiting calls run as far as they can at the present time.
    async fn run_waiters() {
        for _ in 0..16 {
            tokio::task::yield_now().await;
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_process_starts_locked_until_its_first_pull_is_applied() {
        let (connection, _) = process();
        let start = connection.snapshot();
        assert_eq!(
            start,
            Snapshot {
                version: 1,
                generation: 0,
                last_applied_ms: None,
                age_ms: None,
                locked: true,
                why: Why::Never,
                grace_ms: 600_000,
                // The window is built hidden (tauri.conf.json), and shown by src/window.rs.
                visible: false,
                wake: None,
                page_loads: 0,
                recent_loads: 0,
                boot_ms: BOOT,
            }
        );
        // The page reads it with client.md 3.8's names.
        assert_eq!(
            serde_json::to_value(&start).unwrap(),
            json!({
                "version": 1,
                "generation": 0,
                "lastAppliedMs": null,
                "ageMs": null,
                "locked": true,
                "why": "never",
                "graceMs": 600_000,
                "visible": false,
                "wake": null,
                "pageLoads": 0,
                "recentLoads": 0,
                "bootMs": BOOT,
            })
        );
        // Time alone opens nothing.
        advance(HOUR).await;
        assert_eq!(connection.snapshot(), start);
        // A pull applied opens it, from its answer's arrival.
        let applied = pull(&connection);
        assert_eq!(
            (applied.version, applied.locked, applied.why),
            (2, false, Why::None)
        );
        assert_eq!(
            (applied.last_applied_ms, applied.age_ms),
            (Some(T0 + millis(HOUR)), Some(0))
        );
        let value = serde_json::to_value(&applied).unwrap();
        assert_eq!(
            (&value["why"], &value["lastAppliedMs"], &value["ageMs"]),
            (&json!("none"), &json!(T0 + millis(HOUR)), &json!(0))
        );
        // ADR 0022's 10 minutes, phase 8's tolerance of 5, and client.md 3.8's ring and wait.
        assert_eq!(CONNECTION_GRACE, Duration::from_secs(600));
        assert_eq!(CLOCK_TOLERANCE_MS, 5 * MINUTE_MS);
        assert_eq!(STAMPS_KEPT, 16);
        assert_eq!(LONG_POLL_LIMIT, Duration::from_secs(30));
    }

    #[tokio::test(start_paused = true)]
    async fn a_stamp_dates_its_answer_from_its_arrival_not_from_when_the_relay_passed_it() {
        // The relay reads the drive before a write, for up to 5 s (src/commands.rs, `RENEW_LIMIT`),
        // between an answer's arrival and its stamp: the age still runs from the arrival.
        let (connection, _) = process();
        let arrival = connection.arrival();
        advance(4 * SECOND).await;
        let stamp = connection.stamp_arrived(connection.generation(), arrival);
        let applied = connection.applied(stamp).unwrap();
        assert_eq!(
            (applied.last_applied_ms, applied.age_ms),
            (Some(T0), Some(4_000))
        );
        // `stamp` reads the clocks itself, as it is called.
        let stamp = connection.stamp(connection.generation());
        let applied = connection.applied(stamp).unwrap();
        assert_eq!(
            (applied.last_applied_ms, applied.age_ms),
            (Some(T0 + 4_000), Some(0))
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_age_is_the_larger_of_the_wall_clock_and_monotonic_differences() {
        // A sleep that stopped the monotonic clock: the wall clock moved on alone, and counts.
        let (connection, clocks) = process();
        pull(&connection);
        advance(9 * MINUTE).await;
        let open = connection.snapshot();
        assert_eq!(
            (open.age_ms, open.locked, open.why),
            (Some(540_000), false, Why::None)
        );
        clocks.move_wall(MINUTE_MS);
        let slept = connection.snapshot();
        assert_eq!(slept.age_ms, Some(600_000));
        assert_eq!((slept.locked, slept.why), (true, Why::Grace));

        // A wall clock moved back, within the tolerance: the monotonic difference counts.
        let (connection, clocks) = process();
        pull(&connection);
        clocks.move_wall(-4 * MINUTE_MS);
        advance(9 * MINUTE).await;
        let open = connection.snapshot();
        assert_eq!(
            (open.age_ms, open.locked, open.why),
            (Some(540_000), false, Why::None)
        );
        advance(MINUTE).await;
        let late = connection.snapshot();
        assert_eq!(late.age_ms, Some(600_000));
        assert_eq!((late.locked, late.why), (true, Why::Grace));
    }

    #[tokio::test(start_paused = true)]
    async fn a_wall_clock_set_back_more_than_five_minutes_locks_until_the_next_applied_pull() {
        let (connection, clocks) = process();
        let applied = pull(&connection);
        advance(MINUTE).await;
        // Back to exactly 5 minutes before the pull's arrival: within phase 8's tolerance, and
        // the age is the monotonic minute.
        clocks.move_wall(-6 * MINUTE_MS);
        let edge = connection.snapshot();
        assert_eq!(
            (edge.locked, edge.why, edge.age_ms, edge.version),
            (false, Why::None, Some(60_000), applied.version)
        );
        // One millisecond further back: locked at once, nine minutes early.
        clocks.move_wall(-1);
        let back = connection.snapshot();
        assert_eq!(
            (back.locked, back.why, back.version),
            (true, Why::ClockBack, applied.version + 1)
        );
        // Set right again, the clock does not lift it, nor does time: only an applied pull.
        clocks.move_wall(6 * MINUTE_MS + 1);
        advance(MINUTE).await;
        let righted = connection.snapshot();
        assert_eq!(
            (righted.locked, righted.why, righted.version),
            (true, Why::ClockBack, back.version)
        );
        let again = pull(&connection);
        assert_eq!(
            (again.locked, again.why, again.age_ms, again.version),
            (false, Why::None, Some(0), back.version + 1)
        );
        // The grace's own expiry holds the same way: a clock moved back after it lifts nothing.
        clocks.move_wall(10 * MINUTE_MS);
        assert_eq!(connection.snapshot().why, Why::Grace);
        clocks.move_wall(-10 * MINUTE_MS);
        let held = connection.snapshot();
        assert_eq!(
            (held.locked, held.why, held.age_ms),
            (true, Why::Grace, Some(0))
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_grace_expires_on_its_own_and_every_waiting_document_hears_at_once() {
        let (connection, _) = process();
        let applied = pull(&connection);
        // Two documents wait, each with a limit longer than the grace: only the grace's timer can
        // answer them in time.
        let first = waiter(&connection, applied.version, HOUR);
        let second = waiter(&connection, applied.version, HOUR);
        run_waiters().await;
        advance(CONNECTION_GRACE - MS).await;
        run_waiters().await;
        assert!(!first.is_finished() && !second.is_finished());
        advance(MS).await;
        run_waiters().await;
        assert!(first.is_finished() && second.is_finished());
        let (first, second) = (first.await.unwrap(), second.await.unwrap());
        assert_eq!(first, second);
        assert_eq!(
            (first.locked, first.why, first.age_ms, first.version),
            (true, Why::Grace, Some(600_000), applied.version + 1)
        );

        // With no document waiting, the next call finds it.
        let (connection, _) = process();
        let applied = pull(&connection);
        advance(CONNECTION_GRACE - MS).await;
        let open = connection.snapshot();
        assert_eq!(
            (open.locked, open.age_ms, open.version),
            (false, Some(599_999), applied.version)
        );
        advance(MS).await;
        let expired = connection.snapshot();
        assert_eq!(
            (expired.locked, expired.why, expired.version),
            (true, Why::Grace, applied.version + 1)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn an_applied_pull_is_taken_only_by_a_stamp_the_relay_gave_in_this_session() {
        // Mutant 14: the shell accepts an unstamped `applied`.
        let (connection, _) = process();
        let start = connection.snapshot();
        for forged in [0, 1, 2, 1 << 53, u64::MAX] {
            assert_eq!(connection.applied(forged), Err(NotRelayed), "{forged}");
        }
        assert_eq!(connection.snapshot(), start);
        // A stamp not given yet is refused; the one given is taken, and the age counts from the
        // answer's arrival, not from the report.
        let first = connection.stamp(connection.generation());
        assert_eq!(connection.applied(first + 1), Err(NotRelayed));
        advance(MINUTE).await;
        let applied = connection.applied(first).unwrap();
        assert_eq!(
            (applied.locked, applied.last_applied_ms, applied.age_ms),
            (false, Some(T0), Some(60_000))
        );
        // Once only.
        assert_eq!(connection.applied(first), Err(NotRelayed));
        // Only one newer than the last applied.
        let older = connection.stamp(connection.generation());
        let newer = connection.stamp(connection.generation());
        advance(MINUTE).await;
        connection.applied(newer).unwrap();
        assert_eq!(connection.applied(older), Err(NotRelayed));
        // A refusal moves nothing: the age goes on from the last applied pull's arrival.
        advance(MINUTE).await;
        let kept = connection.snapshot();
        assert_eq!(
            (kept.last_applied_ms, kept.age_ms),
            (Some(T0 + MINUTE_MS), Some(120_000))
        );
        // Of this session only: a stamp given before a session change, or for a request sent
        // before it and answered after, is refused after it.
        let generation = connection.generation();
        let before = connection.stamp(generation);
        connection.reset(generation + 1);
        let answered_after = connection.stamp(generation);
        assert_eq!(connection.applied(before), Err(NotRelayed));
        assert_eq!(connection.applied(answered_after), Err(NotRelayed));
        let reset = connection.snapshot();
        assert_eq!(
            (
                reset.generation,
                reset.locked,
                reset.why,
                reset.last_applied_ms
            ),
            (generation + 1, true, Why::Never, None)
        );
        assert!(!pull(&connection).locked);
        // The last STAMPS_KEPT only.
        let stamps: Vec<u64> = (0..=STAMPS_KEPT)
            .map(|_| connection.stamp(connection.generation()))
            .collect();
        assert_eq!(connection.applied(stamps[0]), Err(NotRelayed));
        assert!(connection.applied(stamps[1]).is_ok());
        assert!(connection.applied(stamps[STAMPS_KEPT]).is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn the_long_poll_answers_every_waiting_document_at_once_and_each_within_its_limit() {
        let (connection, _) = process();
        let version = connection.snapshot().version;
        // A document behind is answered at once.
        assert_eq!(
            connection.wait(version - 1, LONG_POLL_LIMIT).await.version,
            version
        );
        // Two documents wait: one change answers both, with the same snapshot.
        let first = waiter(&connection, version, LONG_POLL_LIMIT);
        let second = waiter(&connection, version, LONG_POLL_LIMIT);
        run_waiters().await;
        assert!(!first.is_finished() && !second.is_finished());
        connection.page_loaded();
        run_waiters().await;
        assert!(first.is_finished() && second.is_finished());
        let (first, second) = (first.await.unwrap(), second.await.unwrap());
        assert_eq!(first, second);
        assert_eq!((first.version, first.page_loads), (version + 1, 1));
        // With nothing new, it answers at its limit, with the same version.
        let quiet = waiter(&connection, version + 1, LONG_POLL_LIMIT);
        run_waiters().await;
        advance(LONG_POLL_LIMIT - MS).await;
        run_waiters().await;
        assert!(!quiet.is_finished());
        advance(MS).await;
        run_waiters().await;
        assert!(quiet.is_finished());
        assert_eq!(quiet.await.unwrap().version, version + 1);
        // An answer relayed is no change for the documents: its application is.
        let waiting = waiter(&connection, version + 1, LONG_POLL_LIMIT);
        run_waiters().await;
        let stamp = connection.stamp(connection.generation());
        run_waiters().await;
        assert!(!waiting.is_finished());
        connection.applied(stamp).unwrap();
        run_waiters().await;
        assert!(waiting.is_finished());
        let applied = waiting.await.unwrap();
        assert_eq!((applied.version, applied.locked), (version + 2, false));
    }

    #[tokio::test(start_paused = true)]
    async fn visibility_follows_minimise_hiding_the_session_lock_and_suspend_and_never_focus() {
        let (connection, _) = process();
        let look = || {
            let snapshot = connection.snapshot();
            let wake = snapshot.wake.map(|wake| (wake.seq, wake.kind));
            (snapshot.visible, wake, snapshot.version)
        };
        use WakeKind::{Activate, Restore, Resume, Shown, Unlock};
        // Built hidden; shown once its page has loaded: a wake.
        assert_eq!(look(), (false, None, 1));
        connection.hidden(false);
        assert_eq!(look(), (true, Some((1, Shown)), 2));
        // Minimised: not visible, and resizes while minimised change nothing. Restored: a wake.
        connection.minimised(true);
        assert_eq!(look(), (false, Some((1, Shown)), 3));
        connection.minimised(true);
        assert_eq!(look(), (false, Some((1, Shown)), 3));
        connection.minimised(false);
        assert_eq!(look(), (true, Some((2, Restore)), 4));
        // A resize of a visible window changes nothing.
        connection.minimised(false);
        assert_eq!(look(), (true, Some((2, Restore)), 4));
        // The Windows session locked, then unlocked: a wake.
        connection.session_locked(true);
        assert_eq!(look(), (false, Some((2, Restore)), 5));
        connection.session_locked(false);
        assert_eq!(look(), (true, Some((3, Unlock)), 6));
        // Suspended, then resumed: a wake.
        connection.suspended(true);
        assert_eq!(look(), (false, Some((3, Unlock)), 7));
        connection.suspended(false);
        assert_eq!(look(), (true, Some((4, Resume)), 8));
        // Focus is a wake only, visible or not.
        connection.activated();
        assert_eq!(look(), (true, Some((5, Activate)), 9));
        connection.minimised(true);
        connection.activated();
        assert_eq!(look(), (false, Some((6, Activate)), 11));
        // Each cause holds on its own. Locked and suspended while minimised: nothing changes to
        // see. Resumed, then unlocked, while still minimised: wakes, still not visible.
        connection.session_locked(true);
        connection.suspended(true);
        assert_eq!(look(), (false, Some((6, Activate)), 11));
        connection.suspended(false);
        assert_eq!(look(), (false, Some((7, Resume)), 12));
        connection.session_locked(false);
        assert_eq!(look(), (false, Some((8, Unlock)), 13));
        connection.minimised(false);
        assert_eq!(look(), (true, Some((9, Restore)), 14));
        // Hidden by the shell, then shown again: a wake.
        connection.hidden(true);
        assert_eq!(look(), (false, Some((9, Restore)), 15));
        connection.hidden(false);
        assert_eq!(look(), (true, Some((10, Shown)), 16));
    }

    #[tokio::test(start_paused = true)]
    async fn a_resume_reads_the_clocks_again_whatever_the_monotonic_clock_did_in_sleep() {
        let (connection, clocks) = process();
        connection.hidden(false);
        pull(&connection);
        connection.suspended(true);
        let asleep = connection.snapshot();
        assert_eq!((asleep.visible, asleep.locked), (false, false));
        let waiting = waiter(&connection, asleep.version, LONG_POLL_LIMIT);
        run_waiters().await;
        // Twenty minutes of sleep on the wall clock alone: the monotonic clock stood still, and
        // every timer with it.
        clocks.move_wall(20 * MINUTE_MS);
        run_waiters().await;
        assert!(!waiting.is_finished());
        // The resume answers the waiting document at once, locked: one change, one version.
        connection.suspended(false);
        run_waiters().await;
        assert!(waiting.is_finished());
        let woken = waiting.await.unwrap();
        assert_eq!(
            (woken.visible, woken.locked, woken.why, woken.version),
            (true, true, Why::Grace, asleep.version + 1)
        );
        assert_eq!(
            (woken.wake.map(|wake| wake.kind), woken.age_ms),
            (Some(WakeKind::Resume), Some(1_200_000))
        );
    }

    #[tokio::test(start_paused = true)]
    async fn page_loads_are_counted_and_recent_ones_leave_out_the_process_s_first() {
        let (connection, clocks) = process();
        let version = connection.snapshot().version;
        // The process's first load is the start, never a recent one.
        connection.page_loaded();
        let first = connection.snapshot();
        assert_eq!(
            (first.page_loads, first.recent_loads, first.version),
            (1, 0, version + 1)
        );
        // Reloads at 1 and 5 minutes.
        advance(MINUTE).await;
        connection.page_loaded();
        advance(4 * MINUTE).await;
        connection.page_loaded();
        let loads = connection.snapshot();
        assert_eq!(
            (loads.page_loads, loads.recent_loads, loads.version),
            (3, 2, version + 3)
        );
        // Ten minutes after it, the first reload is no longer recent. Time alone changes no
        // version.
        advance(6 * MINUTE - MS).await;
        assert_eq!(connection.snapshot().recent_loads, 2);
        advance(MS).await;
        let aged = connection.snapshot();
        assert_eq!(
            (aged.page_loads, aged.recent_loads, aged.version),
            (3, 1, loads.version)
        );
        // The larger difference again: a sleep on the wall clock alone ages the other.
        clocks.move_wall(5 * MINUTE_MS);
        let slept = connection.snapshot();
        assert_eq!((slept.page_loads, slept.recent_loads), (3, 0));
        // A reload loop is counted up to RECENT_LOADS_KEPT.
        for _ in 0..100 {
            connection.page_loaded();
        }
        let looping = connection.snapshot();
        assert_eq!(
            (looping.page_loads, looping.recent_loads, looping.version),
            (103, 64, loads.version + 100)
        );
        assert_eq!(RECENT_LOADS_KEPT, 64);
    }

    #[tokio::test(start_paused = true)]
    async fn a_session_change_forgets_the_applied_pull_and_keeps_the_window_s_own_state() {
        let (connection, _) = process();
        connection.hidden(false);
        connection.page_loaded();
        let applied = pull(&connection);
        let waiting = waiter(&connection, applied.version, LONG_POLL_LIMIT);
        run_waiters().await;
        connection.reset(7);
        run_waiters().await;
        assert!(waiting.is_finished());
        let reset = waiting.await.unwrap();
        assert_eq!(
            reset,
            Snapshot {
                version: applied.version + 1,
                generation: 7,
                last_applied_ms: None,
                age_ms: None,
                locked: true,
                why: Why::Never,
                ..applied.clone()
            }
        );
        assert!(reset.visible && reset.page_loads == 1 && reset.wake.is_some());
        // An expiry is the old session's too.
        let applied = pull(&connection);
        advance(CONNECTION_GRACE).await;
        assert_eq!(connection.snapshot().why, Why::Grace);
        connection.reset(8);
        assert_eq!(connection.snapshot().why, Why::Never);
        assert!(!pull(&connection).locked);
        assert!(applied.version < connection.snapshot().version);
    }

    #[tokio::test(start_paused = true)]
    async fn an_advance_moves_both_clocks_and_recomputes_the_grace_timer() {
        // The native check's clock offset (src/clock_steps.rs; kickoff answer 5.3): one advance
        // moves the wall clock and the monotonic clock alike, and a document already waiting hears
        // the grace's end at its new time.
        let (connection, clocks) = process();
        let applied = pull(&connection);
        let waiting = waiter(&connection, applied.version, HOUR);
        run_waiters().await;
        assert!(connection.offset_to(9 * MINUTE_MS_U64));
        run_waiters().await;
        // Both clocks moved by the offset, with no time passing.
        let now = connection.now();
        assert_eq!((now.wall, now.mono), (T0 + 9 * MINUTE_MS, 9 * MINUTE));
        // Time alone is no change for the documents: the waiting call reads the clocks again and
        // waits on.
        assert!(!waiting.is_finished());
        let moved = connection.snapshot();
        assert_eq!(
            (moved.age_ms, moved.locked, moved.why, moved.version),
            (Some(540_000), false, Why::None, applied.version)
        );
        // Either clock alone keeps the age: the wall clock set back by the offset leaves the
        // monotonic clock's nine minutes.
        clocks.move_wall(-9 * MINUTE_MS);
        assert_eq!(connection.snapshot().age_ms, Some(540_000));
        clocks.move_wall(9 * MINUTE_MS);
        // The grace timer was recomputed: one more minute ends the grace, not ten.
        advance(MINUTE - MS).await;
        run_waiters().await;
        assert!(!waiting.is_finished());
        advance(MS).await;
        run_waiters().await;
        assert!(waiting.is_finished());
        let expired = waiting.await.unwrap();
        assert_eq!(
            (expired.locked, expired.why, expired.age_ms, expired.version),
            (true, Why::Grace, Some(600_000), applied.version + 1)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn an_advance_past_the_grace_locks_at_once_and_an_offset_never_goes_back() {
        let (connection, _) = process();
        let applied = pull(&connection);
        let waiting = waiter(&connection, applied.version, HOUR);
        run_waiters().await;
        // The whole grace in one step: every waiting document hears the lock at once.
        assert!(connection.offset_to(GRACE_MS));
        run_waiters().await;
        assert!(waiting.is_finished());
        let locked = waiting.await.unwrap();
        assert_eq!(
            (locked.locked, locked.why, locked.age_ms, locked.version),
            (true, Why::Grace, Some(600_000), applied.version + 1)
        );
        // An offset below the one in force is refused and changes nothing; the same one again is
        // taken and changes nothing either.
        assert!(!connection.offset_to(GRACE_MS - 1));
        assert!(connection.offset_to(GRACE_MS));
        assert_eq!(connection.snapshot(), locked);
        let now = connection.now();
        assert_eq!((now.wall, now.mono), (T0 + 600_000, CONNECTION_GRACE));
        // A pull after it is dated on the moved clocks, and opens the window from there.
        let again = pull(&connection);
        assert_eq!(
            (again.locked, again.last_applied_ms, again.age_ms),
            (false, Some(T0 + 600_000), Some(0))
        );
        // Page loads age by an advance too: the memory breaker's window is on the same clocks.
        connection.page_loaded();
        connection.page_loaded();
        let loads = connection.snapshot();
        assert_eq!((loads.page_loads, loads.recent_loads), (2, 1));
        assert!(connection.offset_to(GRACE_MS + RECENT_LOADS_WINDOW_MS));
        let aged = connection.snapshot();
        assert_eq!(
            (aged.page_loads, aged.recent_loads, aged.why),
            (2, 0, Why::Grace)
        );
        // An offset too large for the wall clock saturates; nothing panics.
        assert!(connection.offset_to(u64::MAX));
        assert_eq!(connection.now().wall, i64::MAX);
        assert_eq!(connection.snapshot().why, Why::Grace);
    }

    #[test]
    fn the_boot_time_is_the_wall_clock_less_the_time_since_boot() {
        assert_eq!(boot_ms(T0, Some(HOUR)), T0 - 3_600_000);
        assert_eq!(boot_ms(T0, Some(Duration::ZERO)), T0);
        // Unknown, or not after the epoch: 0, which the page reads as unknown.
        assert_eq!(boot_ms(T0, None), 0);
        assert_eq!(boot_ms(5_000, Some(10 * SECOND)), 0);
        assert_eq!(boot_ms(5_000, Some(5 * SECOND)), 0);
        assert_eq!(boot_ms(T0, Some(Duration::MAX)), 0);
        assert_eq!(boot_ms(-1, Some(Duration::ZERO)), 0);
    }

    #[test]
    fn the_time_since_boot_is_read_from_proc_uptime_s_first_field() {
        // Linux's /proc/uptime: seconds since boot, suspend included (CLOCK_BOOTTIME), to the
        // hundredth, then the idle time.
        assert_eq!(
            parse_uptime("12345.67 98765.43\n"),
            Some(Duration::from_millis(12_345_670))
        );
        assert_eq!(parse_uptime("7 1"), Some(7 * SECOND));
        assert_eq!(parse_uptime("0.5"), Some(500 * MS));
        assert_eq!(
            parse_uptime("1.23456 0"),
            Some(Duration::from_millis(1_234))
        );
        for unread in [
            "",
            " ",
            "-1.00 0",
            "abc 0",
            "1.2x 0",
            ".5 0",
            "1. 0",
            "1e3 0",
            "NaN 0",
            // More seconds than a u64 holds.
            "18446744073709551616 0",
        ] {
            assert_eq!(parse_uptime(unread), None, "{unread:?}");
        }
    }

    #[cfg(any(windows, target_os = "linux"))]
    #[test]
    fn the_time_since_boot_is_read_on_this_system() {
        // GetTickCount64 on Windows, /proc/uptime on Linux: the PC has been up for some time, and
        // that time does not go back.
        let first = since_boot().expect("read");
        std::thread::sleep(Duration::from_millis(30));
        let second = since_boot().expect("read");
        assert!(first > Duration::ZERO);
        assert!(second >= first, "{first:?} then {second:?}");
    }
}
