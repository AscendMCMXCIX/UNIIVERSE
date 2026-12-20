//! The session commands (src/commands.rs) against a synthetic server (tests/common) and the mock
//! credential store: RC1–RC16 (desktop-session's S1–S16, PLAN-phase8.md K10), RC18 and RC19 (K3),
//! 8o's start and folder check, and 8p's identity changes (local-protection §3.4–3.5, §4): the
//! sign-in's commit, the native-first sign-out and an ended account's removal, each cut after every
//! step of its order, then the next process's start. RC14's two halves are also units in
//! src/commands.rs and src/updates.rs, and RC17 is in tests/images.rs. Synthetic accounts and tokens
//! only; nothing here prints a token.

mod common;

use std::any::Any;
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use common::{serve_fn, Answer, Mock, Recorded};
use keyring_core::api::{CredentialApi, CredentialStoreApi};
use keyring_core::{CredentialStore, Entry};
use serde_json::{json, Value};
use tauri::http::{Method, Request, StatusCode};
use tokio::sync::Semaphore;
use uniiverse_desktop::commands::{
    after_window, connection_state_for, end_check, page_request, relay, route_of,
    send_pending_ends, sign_in_attempt, sign_out_now, start_early_check, start_end_record,
    start_holder, status, status_for, Block, CacheDir, Clock, EndCheck, Host, PageReply, Route,
    SessionState, SessionStatus, Shell, SignInReply, SignedOut, Step, Task, Trigger, WriteGate,
    WritePermit, FOLDER_CHECK_LIMIT, PERMIT_FRESH_FOR, PROTECTION_CHECK_LIMIT, READING_FRESH_FOR,
    RENEW_LIMIT,
};
use uniiverse_desktop::connection::{self, NotRelayed, Snapshot as ConnectionSnapshot, WakeKind};
use uniiverse_desktop::error::Error;
use uniiverse_desktop::images::Images;
use uniiverse_desktop::protection::{Decision, Reading, Reason, Residual, ResidualKind};
use uniiverse_desktop::secure::{platform_session_store, SessionStore};
use uniiverse_desktop::server::{image_session, parse_origin, PictureGate, ServerClient, Timeouts};
use uniiverse_desktop::session::{
    decode, encode, reduce_facts, Decoded, Facts, Found, Keep, Live, Record, Sessions, Token,
    DAY_MS, DEFAULT_RETENTION_DAYS, HIDDEN_COPY_MAX_DAYS, MAX_LIFETIME_MS,
};
use uniiverse_desktop::web_folder::{
    self, carry_out, new_folder_id, owner_tag, plan_start, FolderId, FolderState, Holder, Mode,
    Notice, Outcome, OwnerTag, Plan, Read, StartSteps, State, Why, FORMAT, WEB_ROOT,
};
use uniiverse_desktop::webview_env::{
    follow_reports, inprivate_verdict, web_view_failed, Guard, Guards, InPrivate,
};

const VERSION: &str = "9.8.7-test.1";
const IDENTIFIER: &str = "app.uniiverse.desktop.test";
const USER: &str = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";
const OTHER_USER: &str = "5b0e2c4a-1d3f-4a6b-8c7d-9e0f1a2b3c4d";
/// A third member, for `commit_stress`.
const THIRD_USER: &str = "9c8d7e6f-5a4b-4c3d-8e2f-1a0b9c8d7e6f";
const HOUR: i64 = 3_600_000;
/// The device's time at the start of each test (1 Dec 2026, in milliseconds).
const T0: i64 = 1_796_083_200_000;
/// The server's time, an hour off the device's: only differences between its times count (K5).
const SERVER_T0: i64 = T0 + HOUR;
const ATTEMPT: &str = "0d6f4a52-8c1b-4e7a-9f3d-2b5c6e7f8a90";
/// Phase 9's three sync routes (server.md 3.5), as page script names them.
const SYNC_ROUTES: [&str; 3] = [
    "/api/desktop/sync/start",
    "/api/desktop/sync/snapshot",
    "/api/desktop/sync/pull",
];

/// The `n`th synthetic token: 49 characters of the token's alphabet.
fn token(n: usize) -> String {
    format!("d1.synthetic-token-{n:0>30}")
}

fn attempt(n: usize) -> String {
    format!("0d6f4a52-8c1b-4e7a-9f3d-{n:012x}")
}

fn bearer(n: usize) -> Option<String> {
    Some(format!("Bearer {}", token(n)))
}

fn json_answer(status: u16, body: Value) -> Answer {
    Answer::new(status, "application/json", body.to_string())
}

/// A session snapshot of `user`, as `sessionFromUser` gives it.
fn snapshot(user: &str, label: &str) -> Value {
    json!({
        "userId": user, "role": "player", "label": label, "playerId": null, "username": "demo",
        "hasPassword": true, "mustChangePassword": false, "setupComplete": true,
        "capabilities": { "viewTeam": true }, "avatarVersion": 0, "teamMember": true, "admin": false
    })
}

fn facts() -> Value {
    json!({
        "riotConfigured": true, "publicRiotData": false, "timeZone": "Europe/Paris",
        "defaultRiotPlatform": "EUW1", "changeLogRetentionDays": 30
    })
}

/// A sign-in's 200 for `user`, with `token`, for 24 hours (K5: times in milliseconds).
fn granted(token: &str, user: &str) -> Value {
    json!({
        "ok": true, "token": token, "session": snapshot(user, "Demo"), "facts": facts(),
        "serverTime": SERVER_T0, "expiresAt": SERVER_T0 + 24 * HOUR
    })
}

/// A session check's 200 for `user`.
fn session_answer(user: &str, label: &str) -> Value {
    json!({
        "ok": true, "session": snapshot(user, label), "facts": facts(),
        "serverTime": SERVER_T0, "expiresAt": SERVER_T0 + 24 * HOUR
    })
}

fn refused(error: &str) -> Value {
    json!({ "ok": false, "error": error })
}

/// The Accept WebView2 sends with an image load (tests/images.rs), which the image scheme
/// requires.
const IMAGE_ACCEPT: &str = "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";

/// The smallest PNG the shell's sniffing accepts: a member's picture, as the server sends it.
fn png() -> Vec<u8> {
    let mut body = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR".to_vec();
    body.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
    body
}

/// What the synthetic server answers next, by request: the front of each queue first, then its
/// default. A sign-in's default is a 200 with the next token (`token(1)`, `token(2)`, …).
#[derive(Default)]
struct Script {
    sign_in: Mutex<VecDeque<Answer>>,
    session: Mutex<VecDeque<Answer>>,
    end: Mutex<VecDeque<Answer>>,
    action: Mutex<VecDeque<Answer>>,
    /// The three sync routes, in the order they are asked (phase 9; server.md 3.5).
    sync: Mutex<VecDeque<Answer>>,
    issued: AtomicUsize,
}

impl Script {
    fn next(queue: &Mutex<VecDeque<Answer>>) -> Option<Answer> {
        queue.lock().unwrap().pop_front()
    }

    fn answer(&self, request: &Recorded) -> Answer {
        match (request.method.as_str(), request.path.as_str()) {
            ("POST", "/api/desktop/session") => Self::next(&self.sign_in).unwrap_or_else(|| {
                let n = self.issued.fetch_add(1, Ordering::SeqCst) + 1;
                json_answer(200, granted(&token(n), USER))
            }),
            ("GET", "/api/desktop/session") => Self::next(&self.session)
                .unwrap_or_else(|| json_answer(200, session_answer(USER, "Demo"))),
            ("POST", "/api/desktop/session/end") => {
                Self::next(&self.end).unwrap_or_else(|| json_answer(200, json!({ "ok": true })))
            }
            ("POST", "/api/desktop/actions/run") => Self::next(&self.action)
                .unwrap_or_else(|| json_answer(200, json!({ "ok": true, "value": 1 }))),
            ("POST", path) if SYNC_ROUTES.contains(&path) => Self::next(&self.sync)
                .unwrap_or_else(|| json_answer(200, json!({ "ok": true, "protocol": 2 }))),
            // A member's picture, through the server's bearer route (`Harness::picture`).
            ("GET", path) if path.starts_with("/api/desktop/images/") => {
                Answer::new(200, "image/png", png())
            }
            _ => Answer::untyped(404, Vec::new()),
        }
    }

    fn queue(queue: &Mutex<VecDeque<Answer>>, answer: Answer) {
        queue.lock().unwrap().push_back(answer);
    }
}

/// The app as the commands see it (`Host`): the shell, the images, a cache folder, whether the
/// instance lock is held, and the background tasks it started, which `settle` waits for.
#[derive(Clone)]
struct App(Arc<Inner>);

struct Inner {
    shell: Shell,
    images: Images,
    /// The app's cache folder, which outlives a process (`Harness::next_process`).
    cache: Arc<tempfile::TempDir>,
    held: AtomicBool,
    tasks: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    /// The restarts an identity change asked for in this process (`Host::restart`).
    restarts: AtomicUsize,
    /// The step after which this process stops, as a process cut there would (`Host::reached`).
    cut: Mutex<Option<Step>>,
}

/// The panic a cut process stops with (`Host::reached`).
const CUT: &str = "the process was cut here";

impl Host for App {
    fn shell(&self) -> &Shell {
        &self.0.shell
    }
    fn images(&self) -> &Images {
        &self.0.images
    }
    fn cache_dir(&self) -> CacheDir {
        let dir = self.0.cache.path().to_path_buf();
        Box::new(move || Some(dir))
    }
    fn instance_held(&self) -> bool {
        self.0.held.load(Ordering::SeqCst)
    }
    fn updates(&self) -> bool {
        false
    }
    fn spawn(&self, task: Task) {
        self.0.tasks.lock().unwrap().push(tokio::spawn(task));
    }
    fn restart(&self) {
        self.0.restarts.fetch_add(1, Ordering::SeqCst);
    }
    fn reached(&self, step: Step) {
        if *self.0.cut.lock().unwrap() == Some(step) {
            panic!("{CUT}");
        }
    }
}

impl App {
    fn restarts(&self) -> usize {
        self.0.restarts.load(Ordering::SeqCst)
    }

    /// The process stops after `step` of its next identity change, as a process cut there would.
    fn cut_after(&self, step: Step) {
        *self.0.cut.lock().unwrap() = Some(step);
    }

    /// Waits for every background task started so far, and for those they start.
    async fn settle(&self) {
        loop {
            let tasks: Vec<_> = std::mem::take(&mut *self.0.tasks.lock().unwrap());
            if tasks.is_empty() {
                return;
            }
            for task in tasks {
                task.await.unwrap();
            }
        }
    }
}

struct Harness {
    app: App,
    server: Mock,
    script: Arc<Script>,
    /// The device's time and the steady clock, in milliseconds, which the test moves.
    wall: Arc<AtomicI64>,
    steady: Arc<AtomicU64>,
    /// The session's credentials, as the shell's own thread sees them.
    credentials: SessionStore,
    /// The credential store, which outlives a process (each process opens its credentials there),
    /// and what it refuses.
    open: Open,
    refusals: Arc<Refusals>,
    /// The app's local data folder, which holds `web-folder.json` and the web folders.
    folder: Arc<tempfile::TempDir>,
    timeouts: Timeouts,
    /// The plan this process's start carried out (8o), and what it did.
    plan: Plan,
    started: web_folder::Started,
}

/// Small limits, so a server that never answers costs a test well under a second.
fn quick() -> Timeouts {
    let limit = Duration::from_millis(400);
    Timeouts {
        connect: Duration::from_secs(2),
        sign_in: limit,
        end: limit,
        refresh: limit,
        action: limit,
        image: limit,
        branding: limit,
    }
}

/// RC12's limits: each its own, 600 ms from any other, so that a request given another request's
/// limit gives up outside its own window (`gave_up_at`).
fn spaced() -> Timeouts {
    let ms = Duration::from_millis;
    Timeouts {
        sign_in: ms(300),
        end: ms(900),
        refresh: ms(1_500),
        action: ms(2_100),
        image: ms(2_700),
        branding: ms(3_300),
        connect: ms(3_900),
    }
}

/// Asserts that `what`, sent after `started`, gave up at `limit`: no sooner (less 50 ms for the
/// timer's grain), and less than 400 ms after it, short of every other limit of `spaced`.
fn gave_up_at(what: &str, started: Instant, limit: Duration) {
    took_its_limit(what, started.elapsed(), limit);
}

/// Asserts that `what` took `took` for its `limit`, within `gave_up_at`'s window.
fn took_its_limit(what: &str, took: Duration, limit: Duration) {
    let window =
        limit.saturating_sub(Duration::from_millis(50))..limit + Duration::from_millis(400);
    assert!(
        window.contains(&took),
        "{what} gave up after {took:?}, its limit {limit:?}"
    );
}

/// The harness, with the folder check answered `Own`, as on a start that chose its folder and
/// found WebView2 on it (8o).
async fn harness() -> Harness {
    harness_with(quick()).await
}

/// The harness with `timeouts`, the folder check answered `Own`.
async fn harness_with(timeouts: Timeouts) -> Harness {
    harness_of(timeouts, Some(FolderState::Own), Some(Ok(()))).await
}

/// The harness, with the folder check answered `folder`, or not answered (8o).
async fn harness_folder(folder: Option<FolderState>) -> Harness {
    harness_of(quick(), folder, Some(Ok(()))).await
}

async fn harness_of(
    timeouts: Timeouts,
    folder: Option<FolderState>,
    protection: Option<Result<(), Guard>>,
) -> Harness {
    harness_in(Stored::Mock, timeouts, folder, protection).await
}

/// Opens the session's credentials, as each process does at its start.
type Open = Arc<dyn Fn() -> SessionStore + Send + Sync>;

/// Where a harness keeps the session's credentials.
enum Stored {
    /// The mock, behind what the test makes it refuse (`Refusals`).
    Mock,
    /// The platform's own store, as the app keeps them (`platform_session_store`; on Windows,
    /// Credential Manager, Local), for the server at a host no other test or run uses. Nothing is
    /// refused there.
    Platform(String),
}

async fn harness_in(
    stored: Stored,
    timeouts: Timeouts,
    folder: Option<FolderState>,
    protection: Option<Result<(), Guard>>,
) -> Harness {
    let script = Arc::new(Script::default());
    let route = script.clone();
    let server = serve_fn(Arc::new(move |request: &Recorded| route.answer(request))).await;
    let refusals = Arc::new(Refusals::default());
    let open: Open = match stored {
        Stored::Mock => {
            let store: Arc<CredentialStore> = Arc::new(RefusingStore {
                inner: keyring_core::mock::Store::new().unwrap(),
                refusals: refusals.clone(),
            });
            let authority = server.origin.trim_start_matches("http://").to_owned();
            Arc::new(move || SessionStore::new(store.clone(), IDENTIFIER, &authority))
        }
        Stored::Platform(host) => {
            Arc::new(move || platform_session_store(IDENTIFIER, &host).unwrap())
        }
    };
    let parts = Parts {
        server,
        script,
        wall: Arc::new(AtomicI64::new(T0)),
        steady: Arc::new(AtomicU64::new(0)),
        credentials: open(),
        open,
        refusals,
        cache: Arc::new(tempfile::tempdir().unwrap()),
        folder: Arc::new(tempfile::tempdir().unwrap()),
        timeouts,
    };
    let h = Harness::process(parts, Mode::Disk, Early::Free).await;
    if let Some(folder) = folder {
        assert!(h.app.0.shell.data_folder.set(folder));
    }
    if let Some(checked) = protection {
        assert!(h.app.0.shell.protection.check.set(checked));
    }
    h
}

/// What outlives a process: the server, the clocks, the credential store, the cache folder and the
/// app's local data folder.
struct Parts {
    server: Mock,
    script: Arc<Script>,
    wall: Arc<AtomicI64>,
    steady: Arc<AtomicU64>,
    credentials: SessionStore,
    open: Open,
    refusals: Arc<Refusals>,
    cache: Arc<tempfile::TempDir>,
    folder: Arc<tempfile::TempDir>,
    timeouts: Timeouts,
}

/// How a start's early check (K6) meets the rest of the start, as a test orders it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Early {
    /// Its answer is handled whenever it comes, as the runtime runs it.
    Free,
    /// The start waits, once it has sent it, until its answer has been handled: a server that
    /// answers before the start is done.
    First,
}

/// The start's steps, as the app's (src/web_folder.rs) carry them out for the server `origin`, on a
/// blocking thread: the credential and the pictures' work through the runtime's handle, the sweep
/// at once.
struct TestSteps {
    app: App,
    app_folder: PathBuf,
    origin: String,
    runtime: tokio::runtime::Handle,
    early: Early,
}

impl StartSteps for TestSteps {
    fn prepare(&mut self, id: &FolderId) -> io::Result<()> {
        web_folder::prepare(&self.app_folder, id)
    }
    fn write(&mut self, state: &State) -> io::Result<()> {
        web_folder::write_at_start(&self.app_folder, state)
    }
    fn settle(&mut self, state: &State) {
        self.app
            .0
            .shell
            .settle(&self.app_folder, &self.origin, state);
    }
    fn early_check(&mut self) {
        start_early_check(&self.app);
        if self.early == Early::First {
            let app = self.app.clone();
            self.runtime.block_on(async move { app.settle().await });
        }
    }
    fn end_record(&mut self) -> bool {
        self.runtime.block_on(start_end_record(&self.app))
    }
    fn pictures_out(&mut self) {
        let images = &self.app.0.images;
        self.runtime
            .block_on(images.signed_out(self.app.cache_dir()));
    }
    fn sweep(&mut self, keep: &FolderId) {
        web_folder::sweep(&self.app_folder, keep);
    }
}

/// A Disk start's readings, as `web_folder::start` records them (RV-E-B2): the first, which
/// decided Disk, and item 6's, the chosen folder resolved again just before the builder, which
/// began `after` ms of the steady clock later.
struct Resolved {
    first: Reading,
    item_6: Item6,
    after: u64,
}

/// Item 6's reading of the chosen folder: one that did not confirm it, or, on Windows, this PC's
/// own (`web_folder::resolve_web_folder`).
enum Item6 {
    Refusing(Reading),
    #[cfg(windows)]
    ThisPc,
}

impl Harness {
    /// A process: a new shell on what outlives it, and its start (8o; local-protection §3.2) in
    /// `mode`, carried out in its order, its early check's answer handled as `early` orders it,
    /// then what it did given to the commands (`Shell::after_start`). The folder check and the work
    /// after the window are the caller's.
    async fn process(parts: Parts, mode: Mode, early: Early) -> Harness {
        Harness::process_resolved(parts, mode, early, None).await
    }

    /// `process`, whose start, given `resolved`, goes through item 6 and records its readings as
    /// `web_folder::start` does: the plan resolved again (`plan_on_web_folder`), the mode and the
    /// readings settled before anything is carried out (`settle_readings`), and the status's
    /// `removed` once it is. The start's full reading, completed on its own thread in the app, is
    /// the caller's to record.
    async fn process_resolved(
        parts: Parts,
        mode: Mode,
        early: Early,
        resolved: Option<Resolved>,
    ) -> Harness {
        let sessions = Sessions::start((parts.open)());
        let client = ServerClient::new(
            parse_origin(&parts.server.origin).unwrap(),
            VERSION,
            parts.timeouts,
        );
        let origin = client
            .as_ref()
            .unwrap()
            .origin()
            .origin()
            .ascii_serialization();
        let clock = {
            let (wall, steady) = (parts.wall.clone(), parts.steady.clone());
            Clock::new(
                move || wall.load(Ordering::SeqCst),
                move || Duration::from_millis(steady.load(Ordering::SeqCst)),
            )
        };
        let app = App(Arc::new(Inner {
            shell: Shell::new(client, sessions, clock),
            images: Images::new(VERSION),
            cache: parts.cache.clone(),
            held: AtomicBool::new(true),
            tasks: Mutex::default(),
            restarts: AtomicUsize::new(0),
            cut: Mutex::new(None),
        }));
        let app_folder = parts.folder.path().to_path_buf();
        let holder = start_holder(&app).await;
        let live = matches!(holder, Holder::Member { live: true, .. });
        let state_refused = parts.refusals.state_reads.load(Ordering::SeqCst);
        let steady = parts.steady.clone();
        let steps = TestSteps {
            app: app.clone(),
            app_folder: app_folder.clone(),
            origin: origin.clone(),
            runtime: tokio::runtime::Handle::current(),
            early,
        };
        let (plan, started) = tokio::task::spawn_blocking(move || {
            let mut steps = steps;
            let fresh = new_folder_id(&steps.app_folder).unwrap();
            // The start's read, or the stand-in that refuses it (RV-F2-2) through the read's own
            // retries and mapping.
            let found = if state_refused {
                let path = steps.app_folder.join(web_folder::STATE_FILE);
                web_folder::read_with(&path, |_| {
                    Err(io::Error::from(io::ErrorKind::PermissionDenied))
                })
            } else {
                web_folder::read(&steps.app_folder)
            };
            let plan_for = |mode| {
                plan_start(
                    true,
                    found.clone(),
                    &origin,
                    holder.clone(),
                    mode,
                    fresh.clone(),
                )
            };
            let Some(Resolved {
                first,
                item_6,
                after,
            }) = resolved
            else {
                let plan = plan_for(mode);
                let started = carry_out(&plan, live, &mut steps);
                steps.app.0.shell.after_start(&started);
                return (plan, started);
            };
            let shell = &steps.app.0.shell;
            let began = shell.steady();
            let (plan, mode, refused) = web_folder::plan_on_web_folder(mode, plan_for, |folder| {
                // Only this PC's reader, on Windows, reads the folder.
                #[cfg(not(windows))]
                let _ = folder;
                steady.fetch_add(after, Ordering::SeqCst);
                match item_6 {
                    Item6::Refusing(reading) => Err(Some(Box::new((reading, shell.steady())))),
                    #[cfg(windows)]
                    Item6::ThisPc => web_folder::resolve_web_folder(
                        shell,
                        &web_folder::folder_path(&steps.app_folder, folder),
                    ),
                }
            });
            let refused = refused.flatten().map(|refused| *refused);
            web_folder::settle_readings(shell, mode, Some(first), refused, began, true);
            let started = carry_out(&plan, live, &mut steps);
            if plan.removed && !started.fell_back {
                steps.app.0.shell.protection.mark_removed();
            }
            steps.app.0.shell.after_start(&started);
            (plan, started)
        })
        .await
        .unwrap();
        Harness {
            app,
            server: parts.server,
            script: parts.script,
            wall: parts.wall,
            steady: parts.steady,
            credentials: parts.credentials,
            open: parts.open,
            refusals: parts.refusals,
            folder: parts.folder,
            timeouts: parts.timeouts,
            plan,
            started,
        }
    }

    /// The process ends, a restart's or a cut's: its background work goes with it. Then the next
    /// one starts on what it left, in Disk mode (`process`), its folder check answers `Own` unless
    /// the start made it unknown, its protection checks pass (8ab), as the window's would, and the
    /// work after the window starts: the pending end and the start's end check (`after_window`).
    async fn next_process(self) -> Harness {
        self.next_process_in(Mode::Disk).await
    }

    async fn next_process_in(self, mode: Mode) -> Harness {
        self.next_process_with(mode, Early::Free).await
    }

    async fn next_process_with(self, mode: Mode, early: Early) -> Harness {
        self.next_process_of(mode, early, None).await
    }

    /// `next_process`, a Disk start through item 6 with `resolved`'s readings
    /// (`process_resolved`).
    async fn next_process_resolved(self, resolved: Resolved) -> Harness {
        self.next_process_of(Mode::Disk, Early::Free, Some(resolved))
            .await
    }

    async fn next_process_of(
        self,
        mode: Mode,
        early: Early,
        resolved: Option<Resolved>,
    ) -> Harness {
        for task in std::mem::take(&mut *self.app.0.tasks.lock().unwrap()) {
            task.abort();
        }
        let parts = Parts {
            server: self.server,
            script: self.script,
            wall: self.wall,
            steady: self.steady,
            credentials: self.credentials,
            open: self.open,
            refusals: self.refusals,
            cache: self.app.0.cache.clone(),
            folder: self.folder,
            timeouts: self.timeouts,
        };
        let h = Harness::process_resolved(parts, mode, early, resolved).await;
        h.app.0.shell.data_folder.set(FolderState::Own);
        h.app.0.shell.protection.check.set(Ok(()));
        after_window(&h.app);
        h
    }

    /// The app's local data folder.
    fn app_folder(&self) -> &Path {
        self.folder.path()
    }

    /// `web-folder.json` as it is.
    fn state(&self) -> State {
        match web_folder::read(self.app_folder()) {
            Read::Ok(state) => state,
            other => panic!("not a state: {other:?}"),
        }
    }

    /// The web folders on disk, by id.
    fn web_folders(&self) -> Vec<String> {
        let mut found: Vec<String> = fs::read_dir(self.app_folder().join(WEB_ROOT))
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        found.sort();
        found
    }
}

/// What the test's credential store refuses, every time until told otherwise (the mock's own
/// injected error answers the next call only), and how many reads of the record it was asked for.
#[derive(Default)]
struct Refusals {
    /// Deleting the record: `take`, `take_if` and `take_to_pending` fail, and it stays.
    record_deletes: AtomicBool,
    /// Reading the record answers that there is none (`NoEntry`) while it exists: a false NotFound
    /// (RV-F1-1).
    record_reads_missing: AtomicBool,
    /// Reading the record fails: the store cannot be read (RV-F1-1).
    record_reads: AtomicBool,
    /// The start's read of `web-folder.json` is refused at every attempt while the file is there
    /// (another program holding it with no read sharing, or with a byte-range lock): not the
    /// store's, the harness's stand-in for the start's state read (RV-F2-2).
    state_reads: AtomicBool,
    /// How many reads of the record the store was asked for, answered or refused: a test waits
    /// for a command's read to know that it has taken the record as it stood then (RV-N-1).
    record_reads_asked: AtomicUsize,
}

/// The mock store, refusing what `Refusals` says.
struct RefusingStore {
    inner: Arc<CredentialStore>,
    refusals: Arc<Refusals>,
}

struct RefusingCredential {
    inner: Entry,
    pending: bool,
    refusals: Arc<Refusals>,
}

impl CredentialStoreApi for RefusingStore {
    fn vendor(&self) -> String {
        "a refusing store, for tests".into()
    }
    fn id(&self) -> String {
        "refusing".into()
    }
    fn build(
        &self,
        service: &str,
        user: &str,
        modifiers: Option<&HashMap<&str, &str>>,
    ) -> keyring_core::Result<Entry> {
        Ok(Entry::new_with_credential(Arc::new(RefusingCredential {
            inner: self.inner.build(service, user, modifiers)?,
            pending: user.starts_with("desktop-session-end:"),
            refusals: self.refusals.clone(),
        })))
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

impl CredentialApi for RefusingCredential {
    fn set_secret(&self, secret: &[u8]) -> keyring_core::Result<()> {
        self.inner.set_secret(secret)
    }
    fn get_secret(&self) -> keyring_core::Result<Vec<u8>> {
        if !self.pending {
            self.refusals
                .record_reads_asked
                .fetch_add(1, Ordering::SeqCst);
        }
        if !self.pending && self.refusals.record_reads_missing.load(Ordering::SeqCst) {
            return Err(keyring_core::Error::NoEntry);
        }
        if !self.pending && self.refusals.record_reads.load(Ordering::SeqCst) {
            return Err(keyring_core::Error::Invalid(
                "test".into(),
                "refused".into(),
            ));
        }
        self.inner.get_secret()
    }
    fn delete_credential(&self) -> keyring_core::Result<()> {
        if !self.pending && self.refusals.record_deletes.load(Ordering::SeqCst) {
            return Err(keyring_core::Error::Invalid(
                "test".into(),
                "refused".into(),
            ));
        }
        self.inner.delete_credential()
    }
    fn get_credential(&self) -> keyring_core::Result<Option<Arc<keyring_core::Credential>>> {
        Ok(None)
    }
    fn get_specifiers(&self) -> Option<(String, String)> {
        self.inner.get_specifiers()
    }
    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// The test's own token equal to `held`: a Token has no Display, and its Debug shows nothing.
fn known(held: &Token) -> String {
    assert_eq!(format!("{held:?}"), "Token(..)");
    (1..=64)
        .map(token)
        .find(|candidate| Token::parse(candidate).as_ref() == Some(held))
        .expect("one of the test's tokens")
}

fn key(token: &str) -> String {
    image_session(&Token::parse(token).unwrap())
}

fn gate() -> Arc<Semaphore> {
    Arc::new(Semaphore::new(0))
}

async fn wait_until(mut done: impl FnMut() -> bool) {
    for _ in 0..500 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out");
}

impl Harness {
    async fn sign_in(&self, n: usize) -> Result<SignInReply, Error> {
        sign_in_attempt(&self.app, &attempt(n), "demo", "a synthetic password").await
    }

    async fn status(&self) -> SessionState {
        status(&self.app, false).await.unwrap().session
    }

    async fn refresh(&self) -> SessionState {
        status(&self.app, true).await.unwrap().session
    }

    async fn action(&self) -> Result<PageReply, Error> {
        let body = json!({ "action": "a", "args": [] });
        page_request(&self.app, "POST", "/api/desktop/actions/run", Some(body)).await
    }

    /// A sync route's request, as the page's transport sends it (phase 9).
    async fn sync(&self, path: &str) -> Result<PageReply, Error> {
        let body = json!({ "protocol": 2 });
        page_request(&self.app, "POST", path, Some(body)).await
    }

    /// The action call, in the background.
    fn action_later(&self) -> tokio::task::JoinHandle<Result<PageReply, Error>> {
        let app = self.app.clone();
        tokio::spawn(async move {
            page_request(&app, "POST", "/api/desktop/actions/run", Some(json!({}))).await
        })
    }

    fn sessions(&self) -> &Sessions {
        self.app.0.shell.sessions.as_ref().unwrap()
    }

    fn now(&self) -> i64 {
        self.wall.load(Ordering::SeqCst)
    }

    /// The record as stored, decoded.
    fn record(&self) -> Option<Record> {
        match self
            .credentials
            .record
            .get()
            .unwrap()
            .map(|bytes| decode(&bytes))
        {
            None => None,
            Some(Decoded::Record(record)) => Some(record),
            Some(other) => panic!("not a record: {other:?}"),
        }
    }

    async fn live(&self) -> Option<String> {
        let live = self.sessions().live_token(self.now()).await.unwrap();
        live.map(|(token, _)| known(&token))
    }

    async fn ended_token(&self) -> Option<String> {
        let ended = self.sessions().ended_token(self.now()).await.unwrap();
        ended.map(|token| known(&token))
    }

    async fn pending(&self) -> Vec<String> {
        let tokens = self.sessions().pending(self.now()).await.unwrap();
        tokens.iter().map(known).collect()
    }

    /// The bearer of each request the server saw with `method` to `path`.
    fn sent(&self, method: &str, path: &str) -> Vec<Option<String>> {
        self.server
            .recorded()
            .into_iter()
            .filter(|r| r.method == method && r.path == path)
            .map(|r| r.authorization)
            .collect()
    }

    fn sign_ins(&self) -> usize {
        self.sent("POST", "/api/desktop/session").len()
    }

    /// When the first sign-in reached the server.
    fn sign_in_arrived(&self) -> Instant {
        self.server
            .recorded()
            .into_iter()
            .find(|r| r.method == "POST" && r.path == "/api/desktop/session")
            .expect("a sign-in")
            .arrived
    }

    fn checks(&self) -> Vec<Option<String>> {
        self.sent("GET", "/api/desktop/session")
    }

    fn ends(&self) -> Vec<Option<String>> {
        self.sent("POST", "/api/desktop/session/end")
    }

    fn actions(&self) -> Vec<Option<String>> {
        self.sent("POST", "/api/desktop/actions/run")
    }

    fn advance(&self, ms: i64) {
        self.wall.fetch_add(ms, Ordering::SeqCst);
        self.steady
            .fetch_add(u64::try_from(ms).unwrap(), Ordering::SeqCst);
    }

    fn private_dir(&self) -> PathBuf {
        let cache = self.app.0.cache.path();
        cache.join("image-cache").join("v1").join("private")
    }

    /// The session folders of members' pictures.
    fn private_folders(&self) -> Vec<String> {
        let mut found: Vec<String> = fs::read_dir(self.private_dir())
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        found.sort();
        found
    }

    /// One member's picture, loaded by the window through the image scheme as lib.rs serves it:
    /// through the shell's upstream, then kept (on the disk where the drive's protection lets
    /// it). The answer's status.
    async fn picture(&self) -> StatusCode {
        let address = format!("imagecache://localhost/server/api/avatars/{USER}?v=1");
        let request = Request::builder()
            .method(Method::GET)
            .uri(address)
            .header("accept", IMAGE_ACCEPT)
            .body(Vec::new())
            .unwrap();
        let shell = &self.app.0.shell;
        let images = &self.app.0.images;
        let (response, pending) = images
            .serve(shell.upstream(true), "main", &request, self.app.cache_dir())
            .await;
        pending.keep(Some(shell as &dyn PictureGate), true).await;
        response.status()
    }

    /// The bearer of each member's picture the server was asked for.
    fn pictures_asked(&self) -> Vec<Option<String>> {
        self.server
            .recorded()
            .into_iter()
            .filter(|r| r.method == "GET" && r.path.starts_with("/api/desktop/images/"))
            .map(|r| r.authorization)
            .collect()
    }

    /// The window's other uses of a live record holding `token(n)` that the status blocks for
    /// `reason` (RV-D-A1): an action call, refused as `reason` with nothing sent, then a member's
    /// picture, 401 with nothing asked for and nothing kept under the record's session. What went
    /// wrong, each said by kind and status alone.
    async fn used_while_blocked(&self, n: usize, reason: &str) -> Vec<String> {
        let mut wrong = Vec::new();
        let (actions, pictures) = (self.actions().len(), self.pictures_asked().len());
        let kept = self.pictures_kept(&token(n));
        match self.action().await {
            Ok(reply) => wrong.push(format!("the action call answered {}", reply.status)),
            Err(error) if error.kind() != reason => {
                wrong.push(format!("the action call was refused as {}", error.kind()));
            }
            Err(_) => {}
        }
        if self.actions().len() != actions {
            wrong.push("the action call went out with the record's token".into());
        }
        let answered = self.picture().await;
        if answered != StatusCode::UNAUTHORIZED {
            wrong.push(format!("a member's picture answered {answered}"));
        }
        if self.pictures_asked().len() != pictures {
            wrong.push("a member's picture was asked for with the record's token".into());
        }
        if self.pictures_kept(&token(n)) != kept {
            wrong.push("a member's picture was kept under the record's session".into());
        }
        wrong
    }

    /// How many members' pictures `token`'s session folder holds on disk.
    fn pictures_kept(&self, token: &str) -> usize {
        fs::read_dir(self.private_dir().join(key(token))).map_or(0, |entries| entries.count())
    }

    /// A member's picture on disk in `token`'s session folder, as an earlier run left it.
    fn picture_on_disk(&self, token: &str) {
        let folder = self.private_dir().join(key(token));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join(format!("{}.img", "a".repeat(40))), b"picture").unwrap();
    }

    /// The window's folder claimed for `user`, as a sign-in's commit claims it before it writes
    /// the record (local-protection §3.4, step 4): its state, then the shell's owner.
    fn claim_for(&self, user: &str) {
        let state = State {
            owner: owned_by(user),
            notice: None,
            ..self.state()
        };
        web_folder::write(self.app_folder(), &state).unwrap();
        self.app.0.shell.claimed(owner_tag(user));
    }

    /// A live record of USER holding `token(n)`, as a sign-in leaves it, put in place without one:
    /// the window's folder claimed for USER (`claim_for`), then the record.
    async fn plant_live(&self, n: usize) {
        self.claim_for(USER);
        let now = self.now();
        let live = Live::new(
            Token::parse(&token(n)).unwrap(),
            USER,
            now,
            now + 24 * HOUR,
            DEFAULT_RETENTION_DAYS,
            Some(snapshot(USER, "Demo")),
            reduce_facts(Some(&facts())),
        )
        .unwrap();
        self.sessions().replace(live, now).await.unwrap();
    }

    /// An ended record holding `token(1)`: signed in, then a `signed-out` 401 on an action call.
    async fn ended_with_token(&self) {
        self.sign_in(1).await.unwrap();
        Script::queue(&self.script.action, json_answer(401, refused("signed-out")));
        assert!(self.action().await.unwrap().ended);
        assert_eq!(self.ended_token().await, Some(token(1)));
    }
}

// ---- RC1–RC3 ----------------------------------------------------------------------------------

#[tokio::test]
async fn rc1_a_late_401_leaves_a_newer_session() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let held = gate();
    Script::queue(
        &h.script.action,
        json_answer(401, refused("signed-out")).gated(held.clone()),
    );
    let late = h.action_later();
    wait_until(|| h.actions().len() == 1).await;
    // A sign-in while the action call is out: token 2 replaces token 1, which goes to the
    // pending end (K12).
    h.sign_in(2).await.unwrap();
    held.add_permits(1);
    let reply = late.await.unwrap().unwrap();
    assert_eq!((reply.status, reply.ended), (401, false));
    assert_eq!(h.live().await, Some(token(2)));
    assert_eq!(h.actions(), vec![bearer(1)]);
    // Token 1's session was ended on the server, in the background, and the list is empty again.
    h.app.settle().await;
    assert_eq!(h.ends(), vec![bearer(1)]);
    assert!(h.pending().await.is_empty());
}

#[tokio::test]
async fn rc2_a_401_for_the_stored_token_ends_the_session_and_keeps_the_token() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.picture_on_disk(&token(1));
    Script::queue(&h.script.action, json_answer(401, refused("signed-out")));
    let reply = h.action().await.unwrap();
    assert_eq!((reply.status, reply.ended), (401, true));
    assert_eq!(reply.body, refused("signed-out"));
    match h.status().await {
        SessionState::Ended { user_id, ended_at } => {
            assert_eq!((user_id.as_str(), ended_at), (USER, T0));
        }
        other => panic!("not ended: {other:?}"),
    }
    // The token stays in the record, for the end check (K3) and, once a sign-out or a sign-in lets
    // the record go, for the server's end (RV-N2-4): nothing goes to the pending end now, and the
    // session's pictures are gone.
    assert_eq!(h.ended_token().await, Some(token(1)));
    assert!(h.pending().await.is_empty());
    assert!(h.private_folders().is_empty());
    // No other request carries it.
    assert_eq!(h.action().await.unwrap_err().kind(), "signedOut");
    assert_eq!(h.actions().len(), 1);
}

/// Two calls out at once with the live token, a focus refresh and a save or two reads, both
/// answered `signed-out` (RV-E-A1): the first answer ends the record, and the second, for the token
/// the ended record still holds, says the session ended too, not that a newer sign-in had replaced
/// it (`stale`, RC1).
#[tokio::test]
async fn rc2_a_second_401_for_the_ended_session_s_token_says_ended_too() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let (first, second) = (gate(), gate());
    for held in [&first, &second] {
        let answer = json_answer(401, refused("signed-out")).gated(held.clone());
        Script::queue(&h.script.action, answer);
    }
    let calls = [h.action_later(), h.action_later()];
    wait_until(|| h.actions().len() == 2).await;
    first.add_permits(1);
    wait_until(|| matches!(h.record(), Some(Record::Ended(_)))).await;
    h.advance(1_000);
    second.add_permits(1);
    for call in calls {
        let reply = call.await.unwrap().unwrap();
        assert_eq!((reply.status, reply.ended), (401, true));
    }
    // The record ended once, at the first answer, and keeps the token for the end check (K3).
    match h.status().await {
        SessionState::Ended { user_id, ended_at } => {
            assert_eq!((user_id.as_str(), ended_at), (USER, T0));
        }
        other => panic!("not ended: {other:?}"),
    }
    assert_eq!(h.ended_token().await, Some(token(1)));
    assert!(h.pending().await.is_empty());
    assert_eq!(h.actions(), vec![bearer(1), bearer(1)]);
}

/// The same when the session check found out first (RV-E-A1): the refresh's `signed-out` ends the
/// record, and a save sent with the same token, answered 401 after it, says the session ended.
#[tokio::test]
async fn rc2_a_401_after_the_refresh_ended_the_same_token_says_ended() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let held = gate();
    let answer = json_answer(401, refused("signed-out")).gated(held.clone());
    Script::queue(&h.script.action, answer);
    let save = h.action_later();
    wait_until(|| h.actions().len() == 1).await;
    Script::queue(&h.script.session, json_answer(401, refused("signed-out")));
    assert!(matches!(h.refresh().await, SessionState::Ended { .. }));
    held.add_permits(1);
    let reply = save.await.unwrap().unwrap();
    assert_eq!((reply.status, reply.ended), (401, true));
    assert_eq!(h.ended_token().await, Some(token(1)));
}

#[tokio::test]
async fn rc3_an_attempt_sent_twice_signs_in_once() {
    let h = harness().await;
    let held = gate();
    Script::queue(
        &h.script.sign_in,
        json_answer(200, granted(&token(50), USER)).gated(held.clone()),
    );
    let sign_in = |id: String| {
        let app = h.app.clone();
        tokio::spawn(async move { sign_in_attempt(&app, &id, "demo", "pw").await })
    };
    let first = sign_in(ATTEMPT.to_owned());
    let again = sign_in(ATTEMPT.to_owned());
    // Another attempt waits for the first: one sign-in at a time.
    let other = sign_in(attempt(9));
    wait_until(|| h.sign_ins() == 1).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(h.sign_ins(), 1, "one sign-in request at a time");
    held.add_permits(1);
    let (first, again) = (first.await.unwrap().unwrap(), again.await.unwrap().unwrap());
    assert_eq!(first, again);
    assert_eq!((first.status, first.body), (200, json!({ "ok": true })));
    other.await.unwrap().unwrap();
    assert_eq!(
        h.sign_ins(),
        2,
        "the repeat sent nothing; the other attempt sent its own"
    );

    // A refusal is kept too: the same attempt again sends nothing.
    Script::queue(&h.script.sign_in, json_answer(401, refused("credentials")));
    let refusal = sign_in_attempt(&h.app, &attempt(10), "demo", "wrong")
        .await
        .unwrap();
    let repeat = sign_in_attempt(&h.app, &attempt(10), "demo", "wrong")
        .await
        .unwrap();
    assert_eq!(refusal.status, 401);
    assert_eq!(refusal, repeat);
    assert_eq!(h.sign_ins(), 3);
}

#[tokio::test]
async fn rc3_the_arguments_are_checked_before_anything_is_sent() {
    let h = harness().await;
    let not_uuids = [
        "",
        "not-a-uuid",
        "0d6f4a52-8c1b-4e7a-9f3d-2b5c6e7f8a9",
        "0d6f4a52x8c1b-4e7a-9f3d-2b5c6e7f8a90",
        "0d6f4a52-8c1b-4e7a-9f3d-2b5c6e7f8a90 ",
    ];
    for bad in not_uuids {
        let error = sign_in_attempt(&h.app, bad, "demo", "pw")
            .await
            .unwrap_err();
        assert_eq!(error.kind(), "invalid", "{bad:?}");
    }
    let long_name = "n".repeat(257);
    let error = sign_in_attempt(&h.app, ATTEMPT, &long_name, "pw")
        .await
        .unwrap_err();
    assert_eq!(error.kind(), "tooLarge");
    assert!(!error.to_string().contains(&long_name));
    let long_password = "p".repeat(1_025);
    let error = sign_in_attempt(&h.app, ATTEMPT, "demo", &long_password)
        .await
        .unwrap_err();
    assert_eq!(error.kind(), "tooLarge");
    assert!(!error.to_string().contains(&long_password));
    assert_eq!(h.server.connections(), 0);
    // At the limits, it is sent.
    let reply = sign_in_attempt(&h.app, ATTEMPT, &"n".repeat(256), &"p".repeat(1_024)).await;
    assert_eq!(reply.unwrap().status, 200);
}

// ---- RC4: sign-out ------------------------------------------------------------------------------

#[tokio::test]
async fn rc4_sign_out_answers_before_any_network() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.picture_on_disk(&token(1));
    let never = gate();
    Script::queue(
        &h.script.end,
        Answer::untyped(200, Vec::new()).gated(never.clone()),
    );
    let started = Instant::now();
    let reply = sign_out_now(&h.app).await.unwrap();
    // When it answers, before this test lets anything else run: no record, nothing sent, and no
    // member's picture left in the private folder; the app restarts (K2).
    assert!(h.ends().is_empty());
    assert!(h.record().is_none());
    assert!(h.private_folders().is_empty());
    assert!(started.elapsed() < Duration::from_secs(2));
    assert!(reply.restarting);
    assert_eq!(h.pending().await, vec![token(1)]);
    assert_eq!(h.status().await, SessionState::Restarting);
    // Nothing goes out from the process that signed out: the next one sends the end.
    h.app.settle().await;
    assert!(h.ends().is_empty());

    // The end the server never answered stays in the list, for the next start or sign-in.
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!(h.ends(), vec![bearer(1)]);
    assert_eq!(h.pending().await, vec![token(1)]);
    assert_eq!(h.status().await, SessionState::None);
    // A sign-in sends it first, then signs in.
    h.sign_in(2).await.unwrap();
    assert_eq!(h.ends(), vec![bearer(1), bearer(1)]);
    assert!(h.pending().await.is_empty());
    let sent = h.server.recorded();
    let end = sent
        .iter()
        .rposition(|r| r.path == "/api/desktop/session/end");
    let sign_in = sent.iter().rposition(|r| r.path == "/api/desktop/session");
    assert!(
        end.unwrap() < sign_in.unwrap(),
        "the pending end goes before the sign-in"
    );
}

#[tokio::test]
async fn rc4_the_pending_end_keeps_an_item_until_a_200_or_a_401() {
    let h = harness().await;
    for n in 1..=3 {
        h.sign_in(n).await.unwrap();
    }
    h.app.settle().await;
    sign_out_now(&h.app).await.unwrap();
    let h = h.next_process().await;
    h.app.settle().await;
    // Tokens 1 and 2 were ended after the sign-ins that replaced them, and 3 by the process after
    // the sign-out.
    assert_eq!(h.ends(), vec![bearer(1), bearer(2), bearer(3)]);
    assert!(h.pending().await.is_empty());

    for n in [4, 5, 6] {
        let token = Token::parse(&token(n)).unwrap();
        assert!(h
            .sessions()
            .push_pending(token, T0 + HOUR, T0)
            .await
            .unwrap());
    }
    for answer in [
        json_answer(503, json!(null)),
        json_answer(401, refused("signed-out")),
        json_answer(200, json!({ "ok": true })),
    ] {
        Script::queue(&h.script.end, answer);
    }
    assert_eq!(send_pending_ends(&h.app).await, 2);
    assert_eq!(h.pending().await, vec![token(4)]);
}

/// Four ends in the pending end (`MAX_PENDING`), each answered only after 5 s, past every limit.
async fn four_stalled_ends(h: &Harness) {
    for n in 4..=7 {
        let token = Token::parse(&token(n)).unwrap();
        assert!(h
            .sessions()
            .push_pending(token, T0 + HOUR, T0)
            .await
            .unwrap());
        let stalled = Answer::untyped(200, Vec::new()).delayed(Duration::from_secs(5));
        Script::queue(&h.script.end, stalled);
    }
}

/// How many ends the server saw before the first sign-in.
fn ends_before_the_sign_in(h: &Harness) -> usize {
    let sent = h.server.recorded();
    let sign_in = sent
        .iter()
        .position(|r| r.method == "POST" && r.path == "/api/desktop/session")
        .expect("a sign-in");
    sent[..sign_in]
        .iter()
        .filter(|r| r.path == "/api/desktop/session/end")
        .count()
}

/// Asserts that the pending end before a sign-in sent at `started` gave up at the end's `limit`,
/// timed to the sign-in's arrival at the server. The sign-in's own work after its answer is not
/// the end's: since 8p it claims the folder and writes its state, which took the whole sign-in
/// past the window on Windows (Desktop run 50540969986: 1.34 s and 1.39 s, the window's end 1.3 s).
fn pending_end_gave_up(h: &Harness, started: Instant, limit: Duration) {
    let waited = h.sign_in_arrived().duration_since(started);
    took_its_limit("the pending end before the sign-in", waited, limit);
}

#[tokio::test]
async fn rc4_a_sign_in_waits_for_the_pending_end_no_longer_than_its_limit() {
    // RV-N1-2. The pending end goes before a sign-in for at most the end's own limit (PLAN-phase8.md
    // 8k: "10 s at most"; 900 ms in `spaced`), not for every end in it: four ends the server never
    // answers would take 3.6 s. The ends not answered stay for later.
    let limits = spaced();
    let h = harness_with(limits).await;
    four_stalled_ends(&h).await;
    let started = Instant::now();
    let reply = h.sign_in(1).await.unwrap();
    pending_end_gave_up(&h, started, limits.end);
    assert_eq!(reply.status, 200);
    // The first end, and a second only when its own limit ran out with the bound.
    let before = ends_before_the_sign_in(&h);
    assert!(
        (1..=2).contains(&before),
        "{before} ends before the sign-in"
    );
    assert_eq!(h.live().await, Some(token(1)));
    assert_eq!(h.pending().await.len(), 4);
}

#[tokio::test]
async fn rc4_a_sign_in_waits_for_a_running_pending_end_no_longer_than_its_limit() {
    // RV-N1-2. The start's sender (`after_window`) holds the pending end while the server stalls: a
    // sign-in waits for it no longer than the end's limit either, not for its four ends and then a
    // pass of its own.
    let limits = spaced();
    let h = harness_with(limits).await;
    four_stalled_ends(&h).await;
    after_window(&h.app);
    wait_until(|| !h.ends().is_empty()).await;
    let started = Instant::now();
    let reply = h.sign_in(1).await.unwrap();
    pending_end_gave_up(&h, started, limits.end);
    assert_eq!(reply.status, 200);
    let before = ends_before_the_sign_in(&h);
    assert!(before < 4, "{before} ends before the sign-in");
    // The start's sender goes on: it sends each end once, and keeps every one never answered.
    h.app.settle().await;
    assert_eq!(h.ends().len(), 4);
    assert_eq!(h.pending().await.len(), 4);
}

#[tokio::test]
async fn a_session_the_device_clock_ended_is_still_ended_at_the_server() {
    // RV-N2-4. A clock moved back more than the tolerance ends the session on the PC, while the
    // server still holds it: a sign-out, and a sign-in in its place, have the server end it.
    let back = |h: &Harness| h.wall.fetch_sub(10 * 60_000, Ordering::SeqCst);
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    back(&h);
    assert!(matches!(h.status().await, SessionState::Ended { .. }));
    sign_out_now(&h.app).await.unwrap();
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!(h.ends(), vec![bearer(1)]);
    assert!(h.pending().await.is_empty());

    let h = harness().await;
    h.sign_in(1).await.unwrap();
    back(&h);
    assert!(matches!(h.status().await, SessionState::Ended { .. }));
    h.sign_in(2).await.unwrap();
    h.app.settle().await;
    assert_eq!(h.ends(), vec![bearer(1)]);
    assert_eq!(h.live().await, Some(token(2)));
    assert!(h.pending().await.is_empty());
}

/// A session signed in, then the device's clock stepped forward two days (RV-N2-R1): a slow clock
/// that Windows' time sync corrected, or one changed by hand. Its expiry ends the record, which
/// keeps the token, while the server may hold the session for most of a day more; the device cannot
/// tell the step from two days that really passed.
async fn stepped_forward_two_days() -> Harness {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.advance(48 * HOUR);
    assert!(matches!(h.status().await, SessionState::Ended { .. }));
    assert_eq!(h.ended_token().await, Some(token(1)));
    h
}

#[tokio::test]
async fn a_sign_out_ends_at_the_server_a_kept_token_whatever_its_age() {
    // RV-N2-R1. Past its sign-in plus `MAX_LIFETIME_MS` on the device's clock, the token an ended
    // record kept still goes to the server's end: the server answers 200, or 401 if it has ended
    // the session itself, and the item goes either way. The sign-out is native first (8p, K2): the
    // process that signed out sends nothing, and the next one, after the restart, sends the end.
    let h = stepped_forward_two_days().await;
    assert!(sign_out_now(&h.app).await.unwrap().restarting);
    h.app.settle().await;
    assert!(h.ends().is_empty());
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!(h.ends(), vec![bearer(1)]);
    assert!(h.record().is_none());
    assert!(h.pending().await.is_empty());
}

#[tokio::test]
async fn a_sign_in_ends_at_the_server_a_kept_token_whatever_its_age() {
    // RV-N2-R1, with a sign-in in place of the sign-out.
    let h = stepped_forward_two_days().await;
    h.sign_in(2).await.unwrap();
    h.app.settle().await;
    assert_eq!(h.ends(), vec![bearer(1)]);
    assert_eq!(h.live().await, Some(token(2)));
    assert!(h.pending().await.is_empty());
}

// ---- RC5–RC7: what the server answers -------------------------------------------------------------

#[tokio::test]
async fn rc5_a_malformed_sign_in_answer_stores_nothing() {
    let h = harness().await;
    let without = |n: usize, field: &str| {
        let mut body = granted(&token(n), USER);
        body.as_object_mut().unwrap().remove(field);
        body
    };
    let with = |n: usize, field: &str, value: Value| {
        let mut body = granted(&token(n), USER);
        body[field] = value;
        body
    };
    // With no token that can be read: nothing goes anywhere.
    let unreadable = [
        ("no token", json_answer(200, without(1, "token"))),
        (
            "a short token",
            json_answer(200, with(1, "token", json!("d1.short"))),
        ),
        (
            "a token with a space",
            json_answer(200, with(1, "token", json!(format!("{} x", token(1))))),
        ),
        (
            "not JSON",
            Answer::new(200, "application/json", "{not json"),
        ),
        (
            "an array",
            json_answer(200, json!([granted(&token(1), USER)])),
        ),
    ];
    for (n, (label, answer)) in (1..).zip(unreadable) {
        Script::queue(&h.script.sign_in, answer);
        let error = h.sign_in(n).await.unwrap_err();
        assert_eq!(error.kind(), "badResponse", "{label}");
        assert!(h.record().is_none(), "{label}");
        assert!(h.pending().await.is_empty(), "{label}");
    }
    assert_eq!(h.sign_ins(), 5);

    // With a token that can be read: it goes to the pending end, which ends it (K12).
    let readable = [
        ("ok false", with(20, "ok", json!(false))),
        ("no session", without(21, "session")),
        (
            "a session that is no object",
            with(22, "session", json!("x")),
        ),
        (
            "a user id that is no UUID",
            with(23, "session", json!({ "userId": "admin" })),
        ),
        ("no server time", without(24, "serverTime")),
        (
            "a server time as text",
            with(25, "serverTime", json!(SERVER_T0.to_string())),
        ),
        ("a fractional expiry", with(26, "expiresAt", json!(1.5e12))),
        (
            "an expiry at the server's time",
            with(27, "expiresAt", json!(SERVER_T0)),
        ),
        (
            "an expiry before it",
            with(28, "expiresAt", json!(SERVER_T0 - 1)),
        ),
        (
            "a lifetime over the limit",
            with(29, "expiresAt", json!(SERVER_T0 + MAX_LIFETIME_MS + 1)),
        ),
    ];
    for (n, (label, body)) in (20..).zip(readable) {
        Script::queue(&h.script.sign_in, json_answer(200, body));
        let error = h.sign_in(n).await.unwrap_err();
        assert_eq!(error.kind(), "badResponse", "{label}");
        assert!(h.record().is_none(), "{label}");
        h.app.settle().await;
        assert_eq!(h.ends().last(), Some(&bearer(n)), "{label}");
        assert!(h.pending().await.is_empty(), "{label}");
    }
    assert_eq!(h.ends().len(), 10);
    assert_eq!(h.status().await, SessionState::None);
}

#[tokio::test]
async fn rc6_unknown_fields_and_a_large_snapshot_never_refuse_a_sign_in() {
    let h = harness().await;
    let mut body = granted(&token(1), USER);
    body["somethingNew"] = json!({ "nested": [1, 2, 3] });
    body["facts"] = json!({
        "riotConfigured": "yes", "publicRiotData": true, "timeZone": "Europe/Paris; drop",
        "defaultRiotPlatform": "EUW1", "changeLogRetentionDays": 45, "unknownFact": 1
    });
    body["session"]["biography"] = json!("x".repeat(3_000));
    Script::queue(&h.script.sign_in, json_answer(200, body));
    assert_eq!(h.sign_in(1).await.unwrap().status, 200);
    match h.status().await {
        SessionState::Live {
            user_id,
            snapshot,
            facts,
            signed_in_at,
            expires_at,
            ..
        } => {
            assert_eq!(user_id, USER);
            assert_eq!(snapshot, None, "too large for the record: kept as null");
            assert_eq!(
                serde_json::to_value(&facts).unwrap(),
                json!({ "publicRiotData": true, "defaultRiotPlatform": "EUW1" })
            );
            // The device's time plus the lifetime the server granted (K5).
            assert_eq!((signed_in_at, expires_at), (T0, T0 + 24 * HOUR));
        }
        other => panic!("not live: {other:?}"),
    }
    let Some(Record::Live(live)) = h.record() else {
        panic!("not live");
    };
    assert_eq!(live.retention_days, 45);
}

#[tokio::test]
async fn rc7_a_refresh_updates_the_record_for_the_same_member_only() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    Script::queue(
        &h.script.session,
        json_answer(200, session_answer(USER, "Renamed")),
    );
    match h.refresh().await {
        SessionState::Live {
            snapshot,
            refreshed,
            ..
        } => {
            assert_eq!(refreshed, Some(true));
            assert_eq!(snapshot.unwrap()["label"], json!("Renamed"));
        }
        other => panic!("not live: {other:?}"),
    }
    assert_eq!(h.checks(), vec![bearer(1)]);

    // A refresh never extends the session.
    let mut longer = session_answer(USER, "Renamed");
    longer["serverTime"] = json!(SERVER_T0 + HOUR);
    longer["expiresAt"] = json!(SERVER_T0 + 25 * HOUR);
    h.advance(HOUR);
    Script::queue(&h.script.session, json_answer(200, longer));
    match h.refresh().await {
        SessionState::Live { expires_at, .. } => assert_eq!(expires_at, T0 + 24 * HOUR),
        other => panic!("not live: {other:?}"),
    }

    // Unanswered, refused or not understood: nothing changes.
    for answer in [
        json_answer(503, json!(null)),
        json_answer(403, refused("browser")),
        json_answer(429, refused("throttled")),
        json_answer(200, json!({ "ok": true })),
        json_answer(200, json!({ "ok": true, "session": { "userId": "x" } })),
    ] {
        Script::queue(&h.script.session, answer);
        match h.refresh().await {
            SessionState::Live {
                refreshed,
                outdated,
                ..
            } => assert_eq!((refreshed, outdated), (Some(false), None)),
            other => panic!("not live: {other:?}"),
        }
    }
    // 426: kept, and outdated.
    Script::queue(&h.script.session, json_answer(426, refused("outdated")));
    match h.refresh().await {
        SessionState::Live { outdated, .. } => assert_eq!(outdated, Some(true)),
        other => panic!("not live: {other:?}"),
    }

    // Another member's session: this one ends, and keeps no token (P8).
    Script::queue(
        &h.script.session,
        json_answer(200, session_answer(OTHER_USER, "Other")),
    );
    match h.refresh().await {
        SessionState::Ended { user_id, .. } => assert_eq!(user_id, USER),
        other => panic!("not ended: {other:?}"),
    }
    assert_eq!(h.ended_token().await, None);
}

#[tokio::test]
async fn rc7_a_late_refresh_answer_revives_nothing_and_overwrites_nothing() {
    let refreshing = |h: &Harness| {
        let app = h.app.clone();
        tokio::spawn(async move { status(&app, true).await })
    };
    // After a sign-out.
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let held = gate();
    let late = json_answer(200, session_answer(USER, "Late")).gated(held.clone());
    Script::queue(&h.script.session, late);
    let refresh = refreshing(&h);
    wait_until(|| h.checks().len() == 1).await;
    sign_out_now(&h.app).await.unwrap();
    held.add_permits(1);
    assert_eq!(
        refresh.await.unwrap().unwrap().session,
        SessionState::Restarting
    );
    assert!(h.record().is_none());

    // After a newer sign-in: the newer record keeps its own snapshot.
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let held = gate();
    let late = json_answer(200, session_answer(USER, "Late")).gated(held.clone());
    Script::queue(&h.script.session, late);
    let refresh = refreshing(&h);
    wait_until(|| h.checks().len() == 1).await;
    h.sign_in(2).await.unwrap();
    held.add_permits(1);
    match refresh.await.unwrap().unwrap().session {
        SessionState::Live {
            snapshot,
            refreshed,
            ..
        } => {
            assert_eq!(refreshed, Some(false));
            assert_eq!(snapshot.unwrap()["label"], json!("Demo"));
        }
        other => panic!("not live: {other:?}"),
    }
    assert_eq!(h.live().await, Some(token(2)));
}

// ---- RC8, RC9: what page script may send, and with which session -----------------------------------

#[tokio::test]
async fn rc8_page_script_reaches_the_action_call_and_the_sync_routes_alone() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let before = h.server.recorded().len();
    let refused_calls = [
        ("POST", "/api/desktop/session", "path"),
        ("GET", "/api/desktop/session", "path"),
        ("POST", "/api/desktop/session?x=1", "path"),
        ("POST", "/api/desktop/session/", "path"),
        ("POST", "/api/desktop/session/end", "path"),
        ("POST", "/api/desktop/session/end?x", "path"),
        ("POST", "/api/desktop/actions/run?x=1", "path"),
        ("POST", "/api/desktop/actions/run?", "path"),
        ("POST", "/api/desktop/actions/run/", "path"),
        ("POST", "/api/desktop/actions/other", "path"),
        ("POST", "/api/desktop/sync/pull?x=1", "path"),
        ("POST", "/api/desktop/sync/pull/", "path"),
        ("POST", "/api/desktop/sync/other", "path"),
        ("POST", "/api/desktop/sync", "path"),
        ("POST", "/api/desktop/sync/%70ull", "path"),
        ("POST", "/api/desktop/sync/start/../pull", "path"),
        ("GET", "/api/desktop/sync/pull", "method"),
        ("GET", "/api/desktop/sync/start", "method"),
        ("PUT", "/api/desktop/sync/snapshot", "method"),
        ("POST", "/api/desktop/%61ctions/run", "path"),
        ("POST", "/api/desktop/actions/../session", "path"),
        ("POST", "/api/admin/users", "path"),
        (
            "POST",
            "https://elsewhere.example/api/desktop/actions/run",
            "path",
        ),
        ("GET", "/api/desktop/actions/run", "method"),
        ("DELETE", "/api/desktop/actions/run", "method"),
        ("post", "/api/desktop/actions/run", "method"),
        ("PUT", "/api/desktop/session", "method"),
    ];
    for (method, path, kind) in refused_calls {
        let error = page_request(&h.app, method, path, Some(json!({})))
            .await
            .unwrap_err();
        assert_eq!(error.kind(), kind, "{method} {path}");
    }
    assert_eq!(
        h.server.recorded().len(),
        before,
        "nothing reached the server"
    );
    let reply = h.action().await.unwrap();
    assert_eq!((reply.status, reply.ended), (200, false));
    assert_eq!(h.actions(), vec![bearer(1)]);
    // Each sync route, with the session, and nothing else (phase 9; server.md 3.5).
    for path in SYNC_ROUTES {
        let reply = h.sync(path).await.unwrap();
        assert_eq!((reply.status, reply.ended), (200, false), "{path}");
        assert_eq!(h.sent("POST", path), vec![bearer(1)], "{path}");
    }
    assert_eq!(h.server.recorded().len(), before + 4);
}

#[tokio::test]
async fn rc9_without_a_live_session_nothing_is_sent() {
    let h = harness().await;
    assert_eq!(h.action().await.unwrap_err().kind(), "signedOut");
    // An expired session: ended by the clock, its token kept for the end check and, once a sign-out
    // or a sign-in lets the record go, the server's end; no other request carries it.
    h.sign_in(1).await.unwrap();
    h.advance(24 * HOUR);
    assert_eq!(h.action().await.unwrap_err().kind(), "signedOut");
    assert!(matches!(h.status().await, SessionState::Ended { .. }));
    // A newer app's record.
    h.credentials
        .record
        .set(br#"{"v":2,"state":"live"}"#)
        .unwrap();
    assert_eq!(h.action().await.unwrap_err().kind(), "signedOut");
    assert_eq!(h.status().await, SessionState::Newer);
    // The image scheme gets no member's session either.
    let upstream = h.app.0.shell.upstream(true).unwrap();
    assert_eq!(upstream.member_session().await.unwrap(), None);
    assert!(h.actions().is_empty());
}

// ---- RC10: a refused sign-in ------------------------------------------------------------------------

#[tokio::test]
async fn rc10_a_refused_sign_in_changes_nothing_and_starts_one_end_check() {
    let h = harness().await;
    h.ended_with_token().await;
    let stored = h.record();
    let refusals = [
        json_answer(403, refused("browser")),
        json_answer(
            401,
            json!({ "ok": false, "error": "credentials", "message": "Wrong username or password." }),
        ),
        json_answer(
            429,
            json!({ "ok": false, "error": "throttled", "message": "Try later.", "retryAfter": 30 }),
        ),
        json_answer(503, refused("unavailable")),
        json_answer(400, refused("bad-request")),
        Answer::untyped(502, Vec::new()),
    ];
    for (n, answer) in (100..).zip(refusals) {
        Script::queue(&h.script.sign_in, answer);
        let reply = h.sign_in(n).await.unwrap();
        assert_ne!(reply.status, 200);
        assert_eq!(reply.body["ok"], json!(false));
        assert!(!reply.restarting);
        assert_eq!(h.record(), stored, "a refusal changes nothing itself");
    }
    h.app.settle().await;
    // One end check, with the ended record's token, for all of them within the minute.
    assert_eq!(h.checks(), vec![bearer(1)]);
    assert_eq!(h.record(), stored);

    // A sign-in the server did not answer counts as one that did not succeed, a minute later.
    h.advance(60_000);
    let slow = Answer::untyped(200, Vec::new()).delayed(Duration::from_secs(2));
    Script::queue(&h.script.sign_in, slow);
    assert_eq!(h.sign_in(200).await.unwrap_err().kind(), "noAnswer");
    h.app.settle().await;
    assert_eq!(h.checks(), vec![bearer(1), bearer(1)]);

    // With no ended token held, a refusal starts no check.
    let h = harness().await;
    Script::queue(&h.script.sign_in, json_answer(401, refused("credentials")));
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    assert!(h.checks().is_empty());
}

// ---- RC11, RC12: the requests themselves ---------------------------------------------------------------

#[tokio::test]
async fn rc11_every_request_names_the_version_and_a_sign_in_carries_no_credential() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.action().await.unwrap();
    h.refresh().await;
    sign_out_now(&h.app).await.unwrap();
    // The end goes from the next process.
    let h = h.next_process().await;
    h.app.settle().await;
    let sent = h.server.recorded();
    assert_eq!(sent.len(), 4);
    let agent = format!("UNIIVERSE-Desktop/{VERSION}");
    for request in &sent {
        assert_eq!(
            request.user_agent.as_deref(),
            Some(agent.as_str()),
            "{}",
            request.path
        );
        assert!(request.header("cookie").is_none());
        assert!(request.header("origin").is_none());
    }
    let sign_in = &sent[0];
    assert_eq!(
        (sign_in.method.as_str(), sign_in.path.as_str()),
        ("POST", "/api/desktop/session")
    );
    assert_eq!(sign_in.authorization, None);
    assert_eq!(
        serde_json::from_str::<Value>(&sign_in.body).unwrap(),
        json!({ "username": "demo", "password": "a synthetic password" })
    );
    for request in &sent[1..] {
        assert_eq!(request.authorization, bearer(1), "{}", request.path);
    }
}

#[tokio::test]
async fn rc12_every_request_gives_up_at_its_own_limit() {
    // RV-N1-1: every limit is its own (`spaced`), so a request given another request's limit gives
    // up outside its window. Each answer comes after 5 s, past every limit.
    let limits = spaced();
    let h = harness_with(limits).await;
    let slow = || Answer::untyped(200, Vec::new()).delayed(Duration::from_secs(5));
    // The sign-in.
    Script::queue(&h.script.sign_in, slow());
    let started = Instant::now();
    assert_eq!(h.sign_in(1).await.unwrap_err().kind(), "noAnswer");
    gave_up_at("the sign-in", started, limits.sign_in);
    // The action call.
    h.sign_in(2).await.unwrap();
    Script::queue(&h.script.action, slow());
    let started = Instant::now();
    assert_eq!(h.action().await.unwrap_err().kind(), "noAnswer");
    gave_up_at("the action call", started, limits.action);
    // A lost answer ends no session.
    assert_eq!(h.live().await, Some(token(1)));
    // The refresh: no answer is no change.
    Script::queue(&h.script.session, slow());
    let started = Instant::now();
    assert!(matches!(
        h.refresh().await,
        SessionState::Live {
            refreshed: Some(false),
            ..
        }
    ));
    gave_up_at("the refresh", started, limits.refresh);
    // The end check, the session check with an ended record's token: no answer changes nothing.
    Script::queue(&h.script.action, json_answer(401, refused("signed-out")));
    assert!(h.action().await.unwrap().ended);
    h.app.settle().await;
    let stored = h.record();
    Script::queue(&h.script.session, slow());
    let started = Instant::now();
    assert_eq!(
        end_check(&h.app, Trigger::Start).await,
        EndCheck::Unanswered
    );
    gave_up_at("the end check", started, limits.refresh);
    assert_eq!(h.record(), stored);
    // The end, of the token the ended record kept, from the next process: kept for later.
    Script::queue(&h.script.end, slow());
    sign_out_now(&h.app).await.unwrap();
    let h = h.next_process().await;
    let started = Instant::now();
    h.app.settle().await;
    gave_up_at("the end", started, limits.end);
    assert_eq!(h.pending().await, vec![token(1)]);
}

// ---- RC13: no token in any reply or error --------------------------------------------------------------

#[tokio::test]
async fn rc13_no_reply_status_or_error_carries_a_token() {
    let h = harness().await;
    let mut shown: Vec<String> = Vec::new();

    let reply = h.sign_in(1).await.unwrap();
    shown.push(serde_json::to_string(&reply).unwrap());
    shown.push(format!("{reply:?}"));
    // A refusal that carries a token among its fields: none of them but its own go through.
    let mut echo = refused("credentials");
    echo["token"] = json!(token(1));
    echo["session"] = json!({ "token": token(1) });
    Script::queue(&h.script.sign_in, json_answer(401, echo));
    let reply = h.sign_in(2).await.unwrap();
    shown.push(serde_json::to_string(&reply).unwrap());
    // An answer not understood, with a token that can be read.
    let mut bad = granted(&token(3), USER);
    bad["serverTime"] = json!("now");
    Script::queue(&h.script.sign_in, json_answer(200, bad));
    let error = h.sign_in(3).await.unwrap_err();
    shown.push(serde_json::to_string(&error).unwrap());
    shown.push(format!("{error:?} {error}"));
    // The live session's status, refreshed.
    let live = status(&h.app, true).await.unwrap();
    shown.push(serde_json::to_string(&live).unwrap());
    shown.push(format!("{live:?}"));
    let reply = h.action().await.unwrap();
    shown.push(serde_json::to_string(&reply).unwrap());
    for (method, path) in [("GET", "/api/desktop/session"), ("DELETE", "/x")] {
        let error = page_request(&h.app, method, path, None).await.unwrap_err();
        shown.push(serde_json::to_string(&error).unwrap());
    }
    // An ended session, which keeps its token.
    Script::queue(&h.script.action, json_answer(401, refused("signed-out")));
    let reply = h.action().await.unwrap();
    shown.push(format!("{reply:?}"));
    let ended = status(&h.app, true).await.unwrap();
    shown.push(serde_json::to_string(&ended).unwrap());
    shown.push(format!("{ended:?}"));
    let error = h.action().await.unwrap_err();
    shown.push(serde_json::to_string(&error).unwrap());
    // A sign-out.
    h.sign_in(4).await.unwrap();
    let out = sign_out_now(&h.app).await.unwrap();
    shown.push(serde_json::to_string(&out).unwrap());
    h.app.settle().await;

    assert_eq!(shown.len(), 15);
    for text in &shown {
        assert!(!text.contains("synthetic-token"), "a token in a reply");
    }
}

// ---- RC14: the update's generation --------------------------------------------------------------------

#[tokio::test]
async fn rc14_each_change_of_the_session_starts_a_new_update_generation() {
    let generation = |h: &Harness| h.app.0.shell.pending.lock().unwrap().generation();
    let h = harness().await;
    let start = generation(&h);
    h.sign_in(1).await.unwrap();
    assert_eq!(generation(&h), start + 1);
    // The first status matches the pictures to the record, and changes no session.
    h.status().await;
    assert_eq!(generation(&h), start + 1);
    sign_out_now(&h.app).await.unwrap();
    assert_eq!(generation(&h), start + 2);
    // In the next process: an end by the server, and a session that expires while the app runs.
    let h = h.next_process().await;
    let start = generation(&h);
    h.sign_in(2).await.unwrap();
    Script::queue(&h.script.action, json_answer(401, refused("signed-out")));
    h.action().await.unwrap();
    assert_eq!(generation(&h), start + 2);
    h.sign_in(3).await.unwrap();
    h.advance(24 * HOUR);
    h.status().await;
    assert_eq!(generation(&h), start + 4);
    // A refused sign-in changes nothing.
    Script::queue(&h.script.sign_in, json_answer(401, refused("credentials")));
    h.sign_in(4).await.unwrap();
    assert_eq!(generation(&h), start + 4);
}

// ---- RC15: one process per credential --------------------------------------------------------------------

#[tokio::test]
async fn rc15_without_the_instance_lock_the_session_is_neither_read_nor_written() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let stored = h.credentials.record.get().unwrap();
    let sent = h.server.recorded().len();
    h.app.0.held.store(false, Ordering::SeqCst);
    assert_eq!(
        status(&h.app, true).await.unwrap_err().kind(),
        "credentialStore"
    );
    assert_eq!(h.sign_in(2).await.unwrap_err().kind(), "credentialStore");
    assert_eq!(
        sign_out_now(&h.app).await.unwrap_err().kind(),
        "credentialStore"
    );
    assert_eq!(h.action().await.unwrap_err().kind(), "credentialStore");
    assert_eq!(send_pending_ends(&h.app).await, 0);
    assert_eq!(end_check(&h.app, Trigger::Start).await, EndCheck::Skipped);
    // The image scheme gets no session either: refused, never another process's.
    let upstream = h.app.0.shell.upstream(false).unwrap();
    assert_eq!(
        upstream.member_session().await.unwrap_err().kind(),
        "credentialStore"
    );
    assert_eq!(h.credentials.record.get().unwrap(), stored);
    assert_eq!(h.server.recorded().len(), sent);
}

// ---- RC16: the start's reconcile -----------------------------------------------------------------------

#[tokio::test]
async fn rc16_the_first_status_removes_the_pictures_of_any_session_not_live() {
    // A credential deleted behind the app's back (N13), with a picture still cached.
    let h = harness().await;
    h.picture_on_disk(&token(1));
    assert_eq!(h.private_folders(), vec![key(&token(1))]);
    assert_eq!(h.status().await, SessionState::None);
    assert!(h.private_folders().is_empty());
    // Only the first status in a process reconciles.
    h.picture_on_disk(&token(2));
    h.status().await;
    assert_eq!(h.private_folders(), vec![key(&token(2))]);
}

#[tokio::test]
async fn rc16_the_first_status_leaves_the_live_session_s_pictures_alone() {
    let h = harness().await;
    // A live session as a sign-in leaves it: the folder the member's, then the record.
    h.claim_for(USER);
    let live = Live::new(
        Token::parse(&token(1)).unwrap(),
        USER,
        T0,
        T0 + HOUR,
        30,
        None,
        Facts::default(),
    )
    .unwrap();
    h.sessions().replace(live, T0).await.unwrap();
    h.picture_on_disk(&token(1));
    h.picture_on_disk(&token(2));
    assert!(matches!(h.status().await, SessionState::Live { .. }));
    assert_eq!(h.private_folders(), vec![key(&token(1))]);
}

// ---- RC18: account-ended ------------------------------------------------------------------------------

#[tokio::test]
async fn rc18_account_ended_on_the_action_call_removes_the_record() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.picture_on_disk(&token(1));
    Script::queue(&h.script.action, json_answer(401, refused("account-ended")));
    let reply = h.action().await.unwrap();
    assert_eq!((reply.status, reply.ended), (401, true));
    assert!(h.record().is_none());
    assert!(h.private_folders().is_empty());
    // K2's steps (8p): the app restarts, on a new folder with no owner and the notice.
    assert_eq!(h.status().await, SessionState::Restarting);
    assert_eq!(h.app.restarts(), 1);
    // The server holds no session to end: nothing goes to the pending end.
    assert!(h.pending().await.is_empty());
    let h = h.next_process().await;
    h.app.settle().await;
    assert!(h.ends().is_empty());
    assert_eq!(h.status().await, SessionState::None);
    assert_eq!(h.shown().await["notice"], "accountEnded");
}

#[tokio::test]
async fn rc18_account_ended_on_the_refresh_and_the_end_check_removes_the_record() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    Script::queue(
        &h.script.session,
        json_answer(401, refused("account-ended")),
    );
    assert_eq!(h.refresh().await, SessionState::Restarting);
    assert!(h.record().is_none());
    assert_eq!(h.app.restarts(), 1);

    let h = harness().await;
    h.ended_with_token().await;
    Script::queue(
        &h.script.session,
        json_answer(401, refused("account-ended")),
    );
    assert_eq!(end_check(&h.app, Trigger::Start).await, EndCheck::Removed);
    assert!(h.record().is_none());
    assert_eq!(h.checks(), vec![bearer(1)]);
    assert_eq!(h.app.restarts(), 1);
}

#[tokio::test]
async fn rc18_account_ended_for_an_older_token_removes_nothing() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let held = gate();
    Script::queue(
        &h.script.action,
        json_answer(401, refused("account-ended")).gated(held.clone()),
    );
    let late = h.action_later();
    wait_until(|| h.actions().len() == 1).await;
    h.sign_in(2).await.unwrap();
    held.add_permits(1);
    assert!(!late.await.unwrap().unwrap().ended);
    assert_eq!(h.live().await, Some(token(2)));
}

#[tokio::test]
async fn rc18_no_other_answer_removes_anything() {
    let others = || {
        [
            ("signed-out", json_answer(401, refused("signed-out"))),
            ("a bare 401", Answer::untyped(401, Vec::new())),
            (
                "an unknown code",
                json_answer(401, refused("something-new")),
            ),
            ("403", json_answer(403, refused("browser"))),
            ("426", json_answer(426, refused("outdated"))),
            ("429", json_answer(429, refused("throttled"))),
            ("500", json_answer(500, json!(null))),
            ("503", json_answer(503, refused("unavailable"))),
            ("200", json_answer(200, session_answer(USER, "Demo"))),
        ]
    };
    // The end check: the ended record and its token stay, whatever else it answers.
    let h = harness().await;
    h.ended_with_token().await;
    let stored = h.record();
    for (label, answer) in others() {
        Script::queue(&h.script.session, answer);
        h.advance(HOUR);
        let done = end_check(&h.app, Trigger::Focus).await;
        assert!(matches!(done, EndCheck::Kept(_)), "{label}: {done:?}");
        assert_eq!(h.record(), stored, "{label}");
    }
    // No answer at all.
    let slow = Answer::untyped(200, Vec::new()).delayed(Duration::from_secs(3));
    Script::queue(&h.script.session, slow);
    h.advance(HOUR);
    assert_eq!(
        end_check(&h.app, Trigger::Focus).await,
        EndCheck::Unanswered
    );
    assert_eq!(h.record(), stored);
    assert_eq!(h.checks().len(), 10);

    // The action call: a 401 ends a live session, keeping its token; nothing removes it.
    for (label, answer) in others() {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        Script::queue(&h.script.action, answer);
        let reply = h.action().await.unwrap();
        assert_eq!(reply.ended, reply.status == 401, "{label}");
        if reply.ended {
            assert_eq!(h.ended_token().await, Some(token(1)), "{label}");
        } else {
            assert_eq!(h.live().await, Some(token(1)), "{label}");
        }
    }

    // The refresh: a 401 ends the live session, keeping its token for the end check; any other
    // answer, or none, keeps it live. Nothing removes the record (RV-N2-2).
    let slow = Answer::untyped(200, Vec::new()).delayed(Duration::from_secs(3));
    for (label, answer) in others().into_iter().chain([("no answer", slow)]) {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        let unauthorized = answer.status == 401 && label != "no answer";
        Script::queue(&h.script.session, answer);
        let state = h.refresh().await;
        assert_eq!(h.checks(), vec![bearer(1)], "{label}");
        assert!(h.record().is_some(), "{label}: the record is kept");
        if unauthorized {
            assert!(
                matches!(&state, SessionState::Ended { user_id, .. } if user_id == USER),
                "{label}: {state:?}"
            );
            assert_eq!(h.ended_token().await, Some(token(1)), "{label}");
            assert_eq!(h.live().await, None, "{label}");
        } else {
            assert!(
                matches!(&state, SessionState::Live { user_id, .. } if user_id == USER),
                "{label}: {state:?}"
            );
            assert_eq!(h.live().await, Some(token(1)), "{label}");
        }
        // Neither ends the session at the server: nothing goes to the pending end.
        assert!(h.pending().await.is_empty(), "{label}");
    }
}

// ---- RC19: when the end check runs -------------------------------------------------------------------------

#[tokio::test]
async fn rc19_the_end_check_runs_once_at_start() {
    let h = harness().await;
    h.ended_with_token().await;
    after_window(&h.app);
    h.app.settle().await;
    assert_eq!(h.checks(), vec![bearer(1)]);
    assert_eq!(end_check(&h.app, Trigger::Start).await, EndCheck::Skipped);
    assert_eq!(h.checks().len(), 1);
}

#[tokio::test]
async fn rc19_after_refused_sign_ins_at_most_once_a_minute() {
    let h = harness().await;
    h.ended_with_token().await;
    assert_eq!(
        end_check(&h.app, Trigger::Refused).await,
        EndCheck::Kept(200)
    );
    h.advance(59_999);
    assert_eq!(end_check(&h.app, Trigger::Refused).await, EndCheck::Skipped);
    h.advance(1);
    assert_eq!(
        end_check(&h.app, Trigger::Refused).await,
        EndCheck::Kept(200)
    );
    assert_eq!(h.checks().len(), 2);
}

#[tokio::test]
async fn rc19_on_focus_at_most_once_an_hour() {
    let h = harness().await;
    h.ended_with_token().await;
    // The start's check counts: the window's first focus comes right after it.
    assert_eq!(end_check(&h.app, Trigger::Start).await, EndCheck::Kept(200));
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Skipped);
    h.advance(HOUR - 1);
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Skipped);
    h.advance(1);
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Kept(200));
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Skipped);
    assert_eq!(h.checks().len(), 2);
}

#[tokio::test]
async fn rc19_never_two_at_once() {
    let h = harness().await;
    h.ended_with_token().await;
    let held = gate();
    let answer = json_answer(200, session_answer(USER, "Demo")).gated(held.clone());
    Script::queue(&h.script.session, answer);
    let first = {
        let app = h.app.clone();
        tokio::spawn(async move { end_check(&app, Trigger::Start).await })
    };
    wait_until(|| h.checks().len() == 1).await;
    assert_eq!(end_check(&h.app, Trigger::Refused).await, EndCheck::Skipped);
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Skipped);
    held.add_permits(1);
    assert_eq!(first.await.unwrap(), EndCheck::Kept(200));
    assert_eq!(h.checks().len(), 1);
}

#[tokio::test]
async fn rc19_none_after_a_start_that_failed_to_end_the_record() {
    let h = harness().await;
    h.ended_with_token().await;
    h.app.0.shell.stop_end_checks();
    for trigger in [Trigger::Start, Trigger::Refused, Trigger::Focus] {
        assert_eq!(end_check(&h.app, trigger).await, EndCheck::Skipped);
    }
    Script::queue(&h.script.sign_in, json_answer(401, refused("credentials")));
    h.sign_in(5).await.unwrap();
    h.app.settle().await;
    assert!(h.checks().is_empty());
}

#[tokio::test]
async fn rc19_without_an_ended_token_nothing_is_sent() {
    let h = harness().await;
    assert_eq!(end_check(&h.app, Trigger::Start).await, EndCheck::NoToken);
    h.sign_in(1).await.unwrap();
    // A live record's token never goes to the end check.
    assert_eq!(end_check(&h.app, Trigger::Refused).await, EndCheck::NoToken);
    assert!(h.checks().is_empty());
}

// ---- The image scheme's session ---------------------------------------------------------------------------

#[tokio::test]
async fn the_image_scheme_s_session_follows_the_live_record() {
    let h = harness().await;
    let upstream = h.app.0.shell.upstream(true).unwrap();
    assert_eq!(upstream.member_session().await.unwrap(), None);
    h.sign_in(1).await.unwrap();
    assert_eq!(
        upstream.member_session().await.unwrap(),
        Some(key(&token(1)))
    );
    h.sign_in(2).await.unwrap();
    assert_eq!(
        upstream.member_session().await.unwrap(),
        Some(key(&token(2)))
    );
    h.advance(24 * HOUR);
    assert_eq!(upstream.member_session().await.unwrap(), None);
}

// ---- 8o: the folder check, the copy's mode and the drive's protection, the early check --------------

/// A reading of the drive's protection as the start's reader gives it.
fn reading(confirmed: bool, reason: Option<Reason>, drive: Option<char>) -> Reading {
    Reading {
        full: true,
        decision: Decision {
            confirmed,
            reason,
            drive,
            refused: !confirmed && reason.is_some_and(|reason| reason != Reason::Unknown),
            volumes: 1,
            confirmed_volumes: usize::from(confirmed),
        },
        profile_confirmed: Some(confirmed),
        residual: Vec::new(),
        volumes: Vec::new(),
        module_checked: true,
        fve_ms: Some(1),
        shell_ms: Some(1),
        waited_ms: 1,
    }
}

fn shown(status: &SessionStatus) -> Value {
    serde_json::to_value(status).unwrap()
}

#[tokio::test]
async fn o8_a_record_is_blocked_unless_the_folder_is_the_app_s_own() {
    for folder in [FolderState::Elsewhere, FolderState::Unknown] {
        let h = harness_folder(Some(folder)).await;
        // No record: none, so the sign-in page shows, and the form's sign-in is refused with
        // nothing sent.
        assert_eq!(h.status().await, SessionState::None, "{folder:?}");
        let refusal = h.sign_in(1).await.unwrap_err();
        assert_eq!(refusal.kind(), "dataFolder", "{folder:?}");
        assert_eq!(h.sign_ins(), 0, "{folder:?}");
        assert!(h.record().is_none(), "{folder:?}");
        // A live record: blocked, with or without the check, and nothing sent.
        h.plant_live(1).await;
        let blocked = SessionState::Blocked {
            reason: Block::DataFolder,
        };
        assert_eq!(h.status().await, blocked, "{folder:?}");
        assert_eq!(h.refresh().await, blocked, "{folder:?}");
        assert!(h.checks().is_empty(), "{folder:?}");
        let text = serde_json::to_string(&status(&h.app, false).await.unwrap()).unwrap();
        assert_eq!(text.matches("\"reason\"").count(), 1, "{text}");
        let value: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["state"], "blocked");
        assert_eq!(value["reason"], "dataFolder");
        for member in ["userId", "snapshot", "facts", "expiresAt"] {
            assert!(value.get(member).is_none(), "{member}: {text}");
        }
        // Nor do the page's own requests use it (RV-D-A1): an action call and a member's picture
        // are refused with nothing sent.
        let wrong = h.used_while_blocked(1, "dataFolder").await;
        assert!(wrong.is_empty(), "{folder:?}: {wrong:#?}");
        // An ended record, as a `signed-out` 401 leaves it (put in place: no request goes out
        // here to end it): blocked too.
        let sent = Token::parse(&token(1)).unwrap();
        let ended = h.sessions().forget_if(&sent, h.now(), Keep::Token).await;
        assert!(ended.unwrap(), "{folder:?}");
        assert_eq!(h.ended_token().await, Some(token(1)), "{folder:?}");
        assert_eq!(h.status().await, blocked, "{folder:?}");
        // Sign-out still works, and restarts the app (K2).
        assert!(sign_out_now(&h.app).await.unwrap().restarting);
        assert!(h.record().is_none());
        assert_eq!(h.status().await, SessionState::Restarting, "{folder:?}");
    }
}

#[tokio::test]
async fn o8_sign_in_and_status_wait_for_the_folder_check() {
    assert_eq!(FOLDER_CHECK_LIMIT, Duration::from_secs(5));
    // No record: the status does not wait, nor the action call, signed out with nothing sent.
    let h = harness_folder(None).await;
    let started = Instant::now();
    assert_eq!(h.status().await, SessionState::None);
    assert_eq!(h.action().await.unwrap_err().kind(), "signedOut");
    assert!(started.elapsed() < Duration::from_secs(2));
    // A live record, a sign-in and an action call (RV-D-A1): all wait, then go on once the check
    // answers `Own`.
    h.plant_live(1).await;
    let app = h.app.clone();
    let status_later = tokio::spawn(async move { status(&app, false).await.unwrap().session });
    let app = h.app.clone();
    let sign_in_later = tokio::spawn(async move {
        sign_in_attempt(&app, &attempt(2), "demo", "a synthetic password").await
    });
    let action_later = h.action_later();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        !status_later.is_finished(),
        "the status waits for the check"
    );
    assert!(
        !sign_in_later.is_finished(),
        "the sign-in waits for the check"
    );
    assert!(
        !action_later.is_finished(),
        "the action call waits for the check"
    );
    assert_eq!(h.sign_ins(), 0);
    assert!(h.actions().is_empty(), "no action call sent yet");
    assert!(h.app.0.shell.data_folder.set(FolderState::Own));
    assert!(matches!(
        status_later.await.unwrap(),
        SessionState::Live { .. }
    ));
    assert_eq!(sign_in_later.await.unwrap().unwrap().status, 200);
    assert_eq!(h.sign_ins(), 1);
    assert_eq!(action_later.await.unwrap().unwrap().status, 200);
    assert_eq!(h.actions().len(), 1);
    // A sign-out while an action call waits for the check: once the check answers, the call is
    // `restarting`, with nothing sent (K2).
    let h = harness_folder(None).await;
    h.plant_live(1).await;
    let action_later = h.action_later();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(sign_out_now(&h.app).await.unwrap().restarting);
    assert!(h.app.0.shell.data_folder.set(FolderState::Own));
    let refused = action_later.await.unwrap().unwrap_err();
    assert_eq!(refused.kind(), "restarting");
    assert!(
        h.actions().is_empty(),
        "nothing sent once the restart is due"
    );
}

#[tokio::test]
async fn o8_the_status_names_the_copy_s_mode_and_the_drive_s_protection() {
    // Nothing read yet (as on Linux, which has no reader): Memory, not confirmed.
    let h = harness().await;
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(value["copy"], "memory");
    assert_eq!(value["reason"], "unknown");
    assert_eq!(value["drive"], Value::Null);
    // A Disk start, its reading confirmed: no reason, no drive.
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    shell.record_reading(reading(true, None, None), shell.steady(), true);
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(value["copy"], "disk");
    assert_eq!(value["reason"], Value::Null);
    assert_eq!(value["drive"], Value::Null);
    // The mode never changes within a process; the reason and the drive follow the latest reading.
    assert!(!shell.protection.set_mode(Mode::Memory));
    shell.record_reading(
        reading(false, Some(Reason::Suspended), Some('D')),
        shell.steady(),
        true,
    );
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(value["copy"], "disk");
    assert_eq!(value["reason"], "suspended");
    assert_eq!(value["drive"], "D");
    // A Memory start, the drive off; a reading with no reason reads unknown.
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Memory));
    shell.record_reading(
        reading(false, Some(Reason::Off), Some('C')),
        shell.steady(),
        true,
    );
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(
        (&value["copy"], &value["reason"], &value["drive"]),
        (&json!("memory"), &json!("off"), &json!("C"))
    );
    shell.record_reading(reading(false, None, None), shell.steady(), true);
    assert_eq!(
        shown(&status(&h.app, false).await.unwrap())["reason"],
        "unknown"
    );
    // A live record's status carries them too.
    h.plant_live(1).await;
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(value["state"], "live");
    assert_eq!(value["copy"], "memory");
    assert_eq!(value["reason"], "unknown");
}

#[tokio::test]
async fn o8_a_newer_state_file_answers_newer() {
    let h = harness().await;
    h.plant_live(1).await;
    h.app.0.shell.mark_newer_state();
    assert_eq!(h.status().await, SessionState::Newer);
    assert_eq!(h.refresh().await, SessionState::Newer);
    assert!(
        h.checks().is_empty(),
        "no check for a session the page will not open"
    );
}

#[tokio::test]
async fn o8_the_first_refresh_joins_the_early_check() {
    let h = harness().await;
    h.plant_live(1).await;
    let held = gate();
    let answer = json_answer(200, session_answer(USER, "Fresh")).gated(held.clone());
    Script::queue(&h.script.session, answer);
    start_early_check(&h.app);
    wait_until(|| h.checks().len() == 1).await;
    // A status without the check neither waits for it nor takes it.
    assert!(matches!(
        h.status().await,
        SessionState::Live {
            refreshed: None,
            ..
        }
    ));
    let app = h.app.clone();
    let joined = tokio::spawn(async move { status(&app, true).await.unwrap().session });
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        h.checks(),
        vec![bearer(1)],
        "the page's check sends nothing of its own"
    );
    held.add_permits(1);
    match joined.await.unwrap() {
        SessionState::Live {
            refreshed,
            snapshot,
            ..
        } => {
            assert_eq!(refreshed, Some(true));
            assert_eq!(snapshot.unwrap()["label"], "Fresh");
        }
        other => panic!("not live: {other:?}"),
    }
    assert_eq!(h.checks().len(), 1);
    // A later check sends anew.
    assert!(matches!(
        h.refresh().await,
        SessionState::Live {
            refreshed: Some(true),
            ..
        }
    ));
    assert_eq!(h.checks().len(), 2);
}

#[tokio::test]
async fn o8_an_early_check_answered_before_the_page_asks_is_taken_once() {
    let h = harness().await;
    h.plant_live(1).await;
    start_early_check(&h.app);
    h.app.settle().await;
    assert_eq!(h.checks().len(), 1);
    assert!(matches!(
        h.refresh().await,
        SessionState::Live {
            refreshed: Some(true),
            ..
        }
    ));
    assert_eq!(h.checks().len(), 1, "taken, not sent again");
    h.refresh().await;
    assert_eq!(h.checks().len(), 2);
}

#[tokio::test]
async fn o8_without_an_answer_the_joined_check_says_not_refreshed() {
    let h = harness().await;
    h.plant_live(1).await;
    Script::queue(&h.script.session, Answer::untyped(503, Vec::new()));
    start_early_check(&h.app);
    h.app.settle().await;
    assert!(matches!(
        h.refresh().await,
        SessionState::Live {
            refreshed: Some(false),
            ..
        }
    ));
    assert_eq!(h.checks().len(), 1);
}

#[tokio::test]
async fn o8_an_early_check_that_ends_the_session_is_seen_by_the_page() {
    let h = harness().await;
    h.plant_live(1).await;
    Script::queue(&h.script.session, json_answer(401, refused("signed-out")));
    start_early_check(&h.app);
    h.app.settle().await;
    assert!(matches!(h.refresh().await, SessionState::Ended { .. }));
    assert_eq!(h.checks().len(), 1);
}

#[tokio::test]
async fn o8_a_change_of_session_drops_the_early_check() {
    let h = harness().await;
    h.plant_live(1).await;
    let held = gate();
    let answer = json_answer(200, session_answer(USER, "Old")).gated(held.clone());
    Script::queue(&h.script.session, answer);
    start_early_check(&h.app);
    wait_until(|| h.checks().len() == 1).await;
    // A sign-in of the same member is a change of the session that keeps the process (a sign-out
    // restarts it, below). The planted record's token was not the server's: the new sign-in's is
    // named explicitly.
    Script::queue(
        &h.script.sign_in,
        json_answer(200, granted(&token(2), USER)),
    );
    h.sign_in(2).await.unwrap();
    held.add_permits(1);
    h.app.settle().await;
    match h.refresh().await {
        SessionState::Live {
            refreshed,
            snapshot,
            ..
        } => {
            assert_eq!(refreshed, Some(true));
            assert_eq!(snapshot.unwrap()["label"], "Demo");
        }
        other => panic!("not live: {other:?}"),
    }
    assert_eq!(h.checks(), vec![bearer(1), bearer(2)]);

    // A sign-out drops it too: its late answer revives nothing.
    let h = harness().await;
    h.plant_live(1).await;
    let held = gate();
    let answer = json_answer(200, session_answer(USER, "Old")).gated(held.clone());
    Script::queue(&h.script.session, answer);
    start_early_check(&h.app);
    wait_until(|| h.checks().len() == 1).await;
    sign_out_now(&h.app).await.unwrap();
    held.add_permits(1);
    h.app.settle().await;
    assert!(h.record().is_none());
    assert_eq!(h.refresh().await, SessionState::Restarting);
    assert_eq!(h.checks().len(), 1);
}

#[tokio::test]
async fn o8_the_start_reads_and_ends_the_record() {
    let h = harness().await;
    assert_eq!(start_holder(&h.app).await, Holder::None);
    h.plant_live(1).await;
    let tag = owner_tag(USER);
    assert_eq!(
        start_holder(&h.app).await,
        Holder::Member {
            tag: tag.clone(),
            live: true
        }
    );
    // Ended: still the member's, hidden.
    Script::queue(&h.script.action, json_answer(401, refused("signed-out")));
    assert!(h.action().await.unwrap().ended);
    assert_eq!(
        start_holder(&h.app).await,
        Holder::Member { tag, live: false }
    );
    // Ending it moves its token to the pending end; the end check stays on.
    assert!(start_end_record(&h.app).await);
    assert!(h.record().is_none());
    assert_eq!(h.pending().await, vec![token(1)]);
    assert_eq!(start_holder(&h.app).await, Holder::None);
    // Without the instance lock, the record is not read: unreadable here.
    h.app.0.held.store(false, Ordering::SeqCst);
    assert_eq!(start_holder(&h.app).await, Holder::StoreError);
}

// ---- 8p: identity changes (local-protection §3.4–3.5, §4; PLAN-phase8.md K2, K3, K12) ------------

/// A sign-in's 200 for `user`, with `token(n)`.
fn granted_to(n: usize, user: &str) -> Answer {
    json_answer(200, granted(&token(n), user))
}

impl Harness {
    /// A sign-in of `user`, the server giving `token(n)`.
    async fn sign_in_as(&self, n: usize, user: &str) -> Result<SignInReply, Error> {
        Script::queue(&self.script.sign_in, granted_to(n, user));
        self.sign_in(n).await
    }

    /// The status as the page reads it.
    async fn shown(&self) -> Value {
        shown(&status(&self.app, false).await.unwrap())
    }
}

/// How far an identity change got before its process ended: not begun, cut after a step of its
/// order (`Host::reached`), or done.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Prefix {
    Nothing,
    Cut(Step),
    All,
}

const PREFIXES: [Prefix; 5] = [
    Prefix::Nothing,
    Prefix::Cut(Step::State),
    Prefix::Cut(Step::Record),
    Prefix::Cut(Step::Pictures),
    Prefix::All,
];

/// Runs `change` in a task of its own, cut after `prefix`'s step if it names one: then the task
/// stops there, and None comes back.
async fn run_to<T: Send + 'static>(
    app: &App,
    prefix: Prefix,
    change: impl std::future::Future<Output = T> + Send + 'static,
) -> Option<T> {
    if let Prefix::Cut(step) = prefix {
        app.cut_after(step);
    }
    match tokio::spawn(change).await {
        Ok(value) => {
            assert!(!matches!(prefix, Prefix::Cut(_)), "{prefix:?}: not cut");
            Some(value)
        }
        Err(error) if error.is_panic() => {
            let payload = error.into_panic();
            let said = payload
                .downcast_ref::<String>()
                .map(String::as_str)
                .unwrap_or_default();
            assert_eq!(said, CUT, "{prefix:?}: stopped by the cut alone");
            None
        }
        Err(error) => panic!("{error}"),
    }
}

/// The owner a state names for `user`.
fn owned_by(user: &str) -> Option<OwnerTag> {
    Some(owner_tag(user))
}

#[tokio::test]
async fn crash_points_sign_out() {
    // K2's order: the state (a new folder, no owner), the record to the pending end, the pictures,
    // then the restart. Every prefix lands on a start row that finishes the sign-out, or on one
    // that sees no change (local-protection §3.5).
    for prefix in PREFIXES {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        h.app.settle().await;
        h.picture_on_disk(&token(1));
        let before = h.state();
        assert_eq!(
            before.owner,
            owned_by(USER),
            "the sign-in claimed the folder"
        );
        if prefix != Prefix::Nothing {
            let app = h.app.clone();
            let reply = run_to(&h.app, prefix, async move { sign_out_now(&app).await }).await;
            if prefix == Prefix::All {
                // Native first: the reply comes with nothing sent, the restart asked for once.
                assert_eq!(reply.unwrap().unwrap(), SignedOut { restarting: true });
                assert!(h.ends().is_empty());
                assert_eq!(h.app.restarts(), 1);
                assert_eq!(h.status().await, SessionState::Restarting);
            } else {
                assert_eq!(h.app.restarts(), 0, "{prefix:?}");
            }
        }
        let h = h.next_process().await;
        h.app.settle().await;
        let row = h.plan.row;
        let state = h.state();
        if prefix == Prefix::Nothing {
            // The sign-out never began: still signed in, in the same folder (row 8).
            assert_eq!(row, 8);
            assert_eq!(state, before);
            assert_eq!(h.live().await, Some(token(1)));
            assert!(h.ends().is_empty());
            continue;
        }
        // Cut after the state: row 7 ends the record; after the record: row 6.
        let expected = if prefix == Prefix::Cut(Step::State) {
            7
        } else {
            6
        };
        assert_eq!(row, expected, "{prefix:?}");
        assert_eq!(state.owner, None, "{prefix:?}");
        assert_eq!(state.notice, None, "{prefix:?}");
        assert_ne!(state.folder, before.folder, "{prefix:?}: a new folder");
        // The old folder is gone (the sweep), the record too, and the next process ended the
        // session at the server.
        assert_eq!(
            h.web_folders(),
            vec![state.folder.as_str().to_owned()],
            "{prefix:?}"
        );
        assert!(h.record().is_none(), "{prefix:?}");
        assert_eq!(h.ends(), vec![bearer(1)], "{prefix:?}");
        assert!(h.pending().await.is_empty(), "{prefix:?}");
        assert_eq!(h.status().await, SessionState::None, "{prefix:?}");
        assert!(
            h.private_folders().is_empty(),
            "{prefix:?}: no member's picture"
        );
        assert!(h.shown().await.get("notice").is_none(), "{prefix:?}");
    }
}

#[tokio::test]
async fn crash_points_claim() {
    // RV-F2-3. A first sign-in into the start's fresh folder (no owner): the claim writes the
    // member as the folder's owner, the same folder, then the record, then the pictures (local-
    // protection §3.4, step 4). Every prefix lands on a start row that sees the claim whole or not
    // at all (§3.5): not begun, row 6; the state alone (owner T, no record), row 10, which condemns
    // the claimed folder; from the record on, row 8, the member live in the claimed folder. No
    // restart; a picture an earlier session left is out once the next process's status ran.
    for prefix in PREFIXES {
        let h = harness().await;
        let fresh = h.state();
        assert_eq!(
            (fresh.owner.clone(), fresh.notice),
            (None, None),
            "a fresh folder"
        );
        h.picture_on_disk(&token(9));
        if prefix != Prefix::Nothing {
            let app = h.app.clone();
            let reply = run_to(&h.app, prefix, async move {
                sign_in_attempt(&app, &attempt(1), "demo", "a synthetic password").await
            })
            .await;
            let state = h.state();
            assert_eq!(state.owner, owned_by(USER), "{prefix:?}: claimed");
            assert_eq!(state.folder, fresh.folder, "{prefix:?}: in place");
            if prefix == Prefix::All {
                let reply = reply.unwrap().unwrap();
                assert_eq!(
                    (reply.status, reply.body, reply.restarting),
                    (200, json!({ "ok": true }), false)
                );
                assert_eq!(h.live().await, Some(token(1)));
            }
        }
        assert_eq!(h.app.restarts(), 0, "{prefix:?}: a claim never restarts");
        let h = h.next_process().await;
        h.app.settle().await;
        let state = h.state();
        match prefix {
            Prefix::Nothing => {
                assert_eq!((h.plan.row, h.plan.outcome), (6, Outcome::Fresh));
                assert_eq!(state, fresh);
                assert!(h.record().is_none());
            }
            // The claimed folder with no record: condemned (a new folder, no owner) and swept.
            Prefix::Cut(Step::State) => {
                assert_eq!(
                    (h.plan.row, h.plan.outcome),
                    (10, Outcome::Condemned(Why::NoRecord))
                );
                assert_eq!(state.owner, None);
                assert_ne!(state.folder, fresh.folder, "the claimed folder condemned");
                assert!(h.record().is_none());
                assert!(h.pending().await.is_empty(), "nothing pending");
                assert!(h.ends().is_empty());
            }
            // The record took: the member, live in the claimed folder (row 8).
            _ => {
                assert_eq!(
                    (h.plan.row, h.plan.outcome),
                    (8, Outcome::Kept),
                    "{prefix:?}"
                );
                assert_eq!(state.owner, owned_by(USER), "{prefix:?}");
                assert_eq!(state.folder, fresh.folder, "{prefix:?}");
                assert_eq!(h.live().await, Some(token(1)), "{prefix:?}");
                assert!(h.pending().await.is_empty(), "{prefix:?}");
                assert!(h.ends().is_empty(), "{prefix:?}");
            }
        }
        // Only the folder in use is left, and none of the earlier session's pictures.
        assert_eq!(
            h.web_folders(),
            vec![state.folder.as_str().to_owned()],
            "{prefix:?}"
        );
        h.status().await;
        assert!(!h.private_folders().contains(&key(&token(9))), "{prefix:?}");
        assert_eq!(h.app.restarts(), 0, "{prefix:?}");
    }
}

#[tokio::test]
async fn crash_points_switch() {
    // A sign-in of another member than the folder's owner: the state (a new folder, the new owner),
    // then the record, then the pictures and the restart (local-protection §3.4, step 5).
    for prefix in PREFIXES {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        h.app.settle().await;
        h.picture_on_disk(&token(1));
        let before = h.state();
        let mut switched = None;
        if prefix != Prefix::Nothing {
            Script::queue(&h.script.sign_in, granted_to(2, OTHER_USER));
            let app = h.app.clone();
            let reply = run_to(&h.app, prefix, async move {
                sign_in_attempt(&app, &attempt(2), "other", "a synthetic password").await
            })
            .await;
            let state = h.state();
            assert_eq!(state.owner, owned_by(OTHER_USER), "{prefix:?}");
            assert_ne!(state.folder, before.folder, "{prefix:?}: a new folder");
            assert!(!state.disk, "{prefix:?}: no member data in it yet");
            switched = Some(state.folder);
            if prefix == Prefix::All {
                let reply = reply.unwrap().unwrap();
                assert_eq!(
                    (reply.status, reply.body, reply.restarting),
                    (200, json!({ "ok": true }), true)
                );
                assert_eq!(h.app.restarts(), 1);
                assert_eq!(h.status().await, SessionState::Restarting);
                // Nothing goes out while the app restarts: the previous token waits for the next.
                assert!(h.ends().is_empty());
            }
        }
        // Once the record took, the next start keeps the new member's live record (row 8) and
        // checks it first, which the server answers for that member.
        let took = !matches!(prefix, Prefix::Nothing | Prefix::Cut(Step::State));
        if took {
            Script::queue(
                &h.script.session,
                json_answer(200, session_answer(OTHER_USER, "Demo")),
            );
        }
        let h = h.next_process().await;
        h.app.settle().await;
        let state = h.state();
        match prefix {
            Prefix::Nothing => {
                assert_eq!(h.plan.row, 8);
                assert_eq!(state, before);
                assert_eq!(h.live().await, Some(token(1)));
                assert_eq!(h.checks(), vec![bearer(1)]);
            }
            // The new owner's folder with the old member's record: row 9 condemns both folders,
            // ends the old record, and leaves no owner; the new member signs in again.
            Prefix::Cut(Step::State) => {
                assert_eq!(h.plan.row, 9);
                assert_eq!(state.owner, None);
                assert_ne!(Some(&state.folder), switched.as_ref());
                assert_ne!(state.folder, before.folder);
                assert!(h.record().is_none());
                assert_eq!(h.ends(), vec![bearer(1)]);
            }
            // The record took: the new member, live in the new folder (row 8); the old member's
            // token, moved to the pending end by the commit, is ended by the next process.
            _ => {
                assert!(took);
                assert_eq!(h.plan.row, 8, "{prefix:?}");
                assert_eq!(state.owner, owned_by(OTHER_USER), "{prefix:?}");
                assert_eq!(Some(&state.folder), switched.as_ref(), "{prefix:?}");
                assert_eq!(h.checks(), vec![bearer(2)], "{prefix:?}");
                assert_eq!(h.live().await, Some(token(2)), "{prefix:?}");
                assert_eq!(h.ends(), vec![bearer(1)], "{prefix:?}");
            }
        }
        // Only the folder in use is left, with none of the old member's pictures.
        assert_eq!(
            h.web_folders(),
            vec![state.folder.as_str().to_owned()],
            "{prefix:?}"
        );
        if prefix != Prefix::Nothing {
            h.status().await;
            assert!(!h.private_folders().contains(&key(&token(1))), "{prefix:?}");
        }
    }
}

#[tokio::test]
async fn crash_points_account_ended() {
    // K3: an `account-ended` answer removes the record with K2's steps, the notice in the new state,
    // and `take` in place of the pending end. Cut before its state, nothing changed, and the next
    // contact asks again; cut later, start rows 7 and 6 finish it, with the notice.
    for prefix in PREFIXES {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        h.app.settle().await;
        h.picture_on_disk(&token(1));
        let before = h.state();
        if prefix == Prefix::Nothing {
            // The next contact: the start's early check, answered `account-ended` again.
            Script::queue(
                &h.script.session,
                json_answer(401, refused("account-ended")),
            );
        } else {
            Script::queue(&h.script.action, json_answer(401, refused("account-ended")));
            let app = h.app.clone();
            let reply = run_to(&h.app, prefix, async move {
                let body = json!({ "action": "a", "args": [] });
                page_request(&app, "POST", "/api/desktop/actions/run", Some(body)).await
            })
            .await;
            let state = h.state();
            assert_eq!(state.owner, None, "{prefix:?}");
            assert_eq!(state.notice, Some(Notice::AccountEnded), "{prefix:?}");
            assert_ne!(state.folder, before.folder, "{prefix:?}");
            if prefix == Prefix::All {
                let reply = reply.unwrap().unwrap();
                assert_eq!((reply.status, reply.ended), (401, true));
                assert!(h.record().is_none());
                assert_eq!(h.app.restarts(), 1);
                assert_eq!(h.status().await, SessionState::Restarting);
            }
        }
        let h = h.next_process().await;
        h.app.settle().await;
        let h = if prefix == Prefix::Nothing {
            // Row 8 kept the session, its early check was answered `account-ended`: the removal
            // ran in that process, which restarts; the one after it starts on row 6.
            assert_eq!(h.plan.row, 8);
            assert_eq!(h.checks(), vec![bearer(1)]);
            assert_eq!(h.app.restarts(), 1);
            let h = h.next_process().await;
            h.app.settle().await;
            assert_eq!(h.plan.row, 6);
            h
        } else {
            let expected = if prefix == Prefix::Cut(Step::State) {
                7
            } else {
                6
            };
            assert_eq!(h.plan.row, expected, "{prefix:?}");
            h
        };
        let state = h.state();
        assert_eq!(state.owner, None, "{prefix:?}");
        assert_eq!(state.notice, Some(Notice::AccountEnded), "{prefix:?}");
        assert!(h.record().is_none(), "{prefix:?}");
        assert_eq!(
            h.web_folders(),
            vec![state.folder.as_str().to_owned()],
            "{prefix:?}"
        );
        // Row 7 ends the record it finds the usual way: its token goes to the pending end, one
        // request the server answers. Otherwise nothing is sent: the server holds no session.
        let ends = if prefix == Prefix::Cut(Step::State) {
            vec![bearer(1)]
        } else {
            vec![]
        };
        assert_eq!(h.ends(), ends, "{prefix:?}");
        // The start screen's notice, with `none`, until a sign-in claims the folder.
        let shown = h.shown().await;
        assert_eq!(shown["state"], "none", "{prefix:?}");
        assert_eq!(shown["notice"], "accountEnded", "{prefix:?}");
        assert!(h.private_folders().is_empty(), "{prefix:?}");
        h.sign_in_as(3, USER).await.unwrap();
        let claimed = h.state();
        assert_eq!(claimed.owner, owned_by(USER), "{prefix:?}");
        assert_eq!(claimed.notice, None, "{prefix:?}");
        assert_eq!(
            claimed.folder, state.folder,
            "{prefix:?}: the claim keeps the folder"
        );
        assert_eq!(h.app.restarts(), 0, "{prefix:?}");
        assert!(h.shown().await.get("notice").is_none(), "{prefix:?}");
    }
}

#[tokio::test]
async fn account_ended_at_the_early_check_either_side_of_the_start() {
    // K3 with K6: the start's early check is answered `account-ended`. The removal writes the state
    // of the window's folder, which the start settles once that state is written, before the early
    // check goes: an answer handled before the start is done (a server that answers at once) ends
    // the same way as one handled after it, the new state with no owner and the notice, and the
    // next start on row 6.
    for early in [Early::First, Early::Free] {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        h.app.settle().await;
        let before = h.state();
        let held = gate();
        let ended = json_answer(401, refused("account-ended"));
        Script::queue(
            &h.script.session,
            match early {
                Early::First => ended,
                Early::Free => ended.gated(held.clone()),
            },
        );
        let h = h.next_process_with(Mode::Disk, early).await;
        assert_eq!(h.plan.row, 8, "{early:?}");
        assert!(h.started.early_check, "{early:?}");
        if early == Early::Free {
            // The start is done, and its answer still out.
            assert_eq!(h.app.restarts(), 0);
            assert_eq!(h.state(), before);
            held.add_permits(1);
        }
        h.app.settle().await;
        assert_eq!(h.checks(), vec![bearer(1)], "{early:?}");
        assert_eq!(h.app.restarts(), 1, "{early:?}");
        assert!(h.record().is_none(), "{early:?}");
        let state = h.state();
        assert_eq!(state.owner, None, "{early:?}");
        assert_eq!(state.notice, Some(Notice::AccountEnded), "{early:?}");
        assert_ne!(state.folder, before.folder, "{early:?}");
        let h = h.next_process().await;
        h.app.settle().await;
        assert_eq!(h.plan.row, 6, "{early:?}");
        assert_eq!(h.state().folder, state.folder, "{early:?}");
        assert_eq!(h.state().notice, Some(Notice::AccountEnded), "{early:?}");
        assert_eq!(
            h.web_folders(),
            vec![state.folder.as_str().to_owned()],
            "{early:?}"
        );
        assert!(h.ends().is_empty(), "{early:?}");
        let shown = h.shown().await;
        assert_eq!(shown["state"], "none", "{early:?}");
        assert_eq!(shown["notice"], "accountEnded", "{early:?}");
    }
}

#[tokio::test]
async fn late_sign_in_after_sign_out() {
    // LP4: a sign-in whose answer comes after a sign-out keeps nothing; its token goes to the
    // pending end with the signed-out one, and the reply is `sessionChanged` (K12).
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    let held = gate();
    Script::queue(&h.script.sign_in, granted_to(2, USER).gated(held.clone()));
    let app = h.app.clone();
    let late = tokio::spawn(async move {
        sign_in_attempt(&app, &attempt(2), "demo", "a synthetic password").await
    });
    wait_until(|| h.sign_ins() == 2).await;
    assert!(sign_out_now(&h.app).await.unwrap().restarting);
    let signed_out = h.state();
    held.add_permits(1);
    assert_eq!(late.await.unwrap().unwrap_err().kind(), "sessionChanged");
    // Nothing written: no record, and the sign-out's state.
    assert!(h.record().is_none());
    assert_eq!(h.state(), signed_out);
    assert_eq!(signed_out.owner, None);
    let mut pending = h.pending().await;
    pending.sort();
    assert_eq!(pending, vec![token(1), token(2)]);
    assert!(h.ends().is_empty());
    assert_eq!(h.app.restarts(), 1);
    // The next process ends both at the server.
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!(h.plan.row, 6);
    let mut ends = h.ends();
    ends.sort();
    assert_eq!(ends, vec![bearer(1), bearer(2)]);
    assert!(h.pending().await.is_empty());
    assert_eq!(h.status().await, SessionState::None);
}

#[tokio::test]
async fn late_refresh_after_switch() {
    // LP4: a refresh answered after another member's sign-in writes nothing: `update_if` compares
    // the token, and the status says only that the app restarts.
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let held = gate();
    let late = json_answer(200, session_answer(USER, "Late")).gated(held.clone());
    Script::queue(&h.script.session, late);
    let app = h.app.clone();
    let refresh = tokio::spawn(async move { status(&app, true).await });
    wait_until(|| h.checks().len() == 1).await;
    assert!(h.sign_in_as(2, OTHER_USER).await.unwrap().restarting);
    let switched = h.state();
    held.add_permits(1);
    assert_eq!(
        refresh.await.unwrap().unwrap().session,
        SessionState::Restarting
    );
    match h.sessions().load(h.now()).await.unwrap().found {
        Found::Live(view) => {
            assert_eq!(view.user_id, OTHER_USER);
            assert_eq!(view.snapshot.unwrap()["label"], "Demo");
        }
        other => panic!("not live: {other:?}"),
    }
    assert_eq!(h.live().await, Some(token(2)));
    assert_eq!(h.state(), switched);
    assert_eq!(switched.owner, owned_by(OTHER_USER));
    assert_eq!(h.app.restarts(), 1);
    // While it restarts nothing else is sent.
    let sent = h.server.recorded().len();
    assert_eq!(h.refresh().await, SessionState::Restarting);
    assert_eq!(h.action().await.unwrap_err().kind(), "restarting");
    assert_eq!(h.sign_in(3).await.unwrap_err().kind(), "restarting");
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Skipped);
    assert_eq!(h.server.recorded().len(), sent);
}

#[tokio::test]
async fn late_account_ended_after_switch() {
    // K3: an `account-ended` for a token the record no longer holds deletes nothing.
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let held = gate();
    Script::queue(
        &h.script.action,
        json_answer(401, refused("account-ended")).gated(held.clone()),
    );
    let late = h.action_later();
    wait_until(|| h.actions().len() == 1).await;
    assert!(h.sign_in_as(2, OTHER_USER).await.unwrap().restarting);
    let switched = h.state();
    held.add_permits(1);
    let reply = late.await.unwrap().unwrap();
    assert_eq!((reply.status, reply.ended), (401, false));
    assert_eq!(h.live().await, Some(token(2)));
    assert_eq!(h.state(), switched);
    assert_eq!(h.app.restarts(), 1, "the switch's restart alone");
    // The next process: the new member, in the switch's folder, with no notice. Its start keeps the
    // live record (row 8) and checks it first, which the server answers for that member.
    Script::queue(
        &h.script.session,
        json_answer(200, session_answer(OTHER_USER, "Demo")),
    );
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!(h.plan.row, 8);
    assert_eq!(h.checks(), vec![bearer(2)]);
    assert_eq!(h.state().folder, switched.folder);
    assert_eq!(h.live().await, Some(token(2)));
    assert!(h.shown().await.get("notice").is_none());
}

#[tokio::test]
async fn account_ended_store_stuck() {
    // A store that reads the record but refuses every `take`. One `account-ended` gives at most one
    // restart; the next start skips the end check; a later `account-ended`, with no owner, writes
    // nothing and asks no restart. At most one end check a process.
    //
    // The end check's answer, for an ended record holding its token.
    let h = harness().await;
    h.ended_with_token().await;
    h.refusals.record_deletes.store(true, Ordering::SeqCst);
    let claimed = h.state();
    Script::queue(
        &h.script.session,
        json_answer(401, refused("account-ended")),
    );
    assert_eq!(end_check(&h.app, Trigger::Start).await, EndCheck::Kept(401));
    assert_eq!(h.app.restarts(), 1);
    let written = h.state();
    assert_eq!(
        (written.owner.clone(), written.notice),
        (None, Some(Notice::AccountEnded))
    );
    assert_ne!(written.folder, claimed.folder);
    assert!(h.record().is_some(), "the store kept the record");
    let h = h.next_process().await;
    assert_eq!(h.plan.row, 7);
    assert!(h.started.end_failed, "the start could not end the record");
    h.app.settle().await;
    assert_eq!(h.checks().len(), 1, "the first process's end check alone");
    for trigger in [Trigger::Start, Trigger::Refused, Trigger::Focus] {
        assert_eq!(end_check(&h.app, trigger).await, EndCheck::Skipped);
    }
    assert_eq!(
        h.status().await,
        SessionState::Blocked {
            reason: Block::DataFolder
        }
    );
    assert_eq!(h.app.restarts(), 0);

    // Two answers on the action call at once, for a live record: one restart.
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.refusals.record_deletes.store(true, Ordering::SeqCst);
    let held = gate();
    for _ in 0..2 {
        Script::queue(
            &h.script.action,
            json_answer(401, refused("account-ended")).gated(held.clone()),
        );
    }
    let calls = [h.action_later(), h.action_later()];
    wait_until(|| h.actions().len() == 2).await;
    held.add_permits(2);
    for call in calls {
        let reply = call.await.unwrap().unwrap();
        assert_eq!((reply.status, reply.ended), (401, false));
    }
    assert_eq!(h.app.restarts(), 1);
    assert_eq!(h.state().notice, Some(Notice::AccountEnded));
    // The next start fails to end it again: its folder check is unknown, so nothing there sends
    // the record's token (the status, the action call and the members' pictures are blocked,
    // RV-D-A1; no end check runs), and nothing is written or restarted.
    let h = h.next_process().await;
    assert_eq!((h.plan.row, h.started.end_failed), (7, true));
    h.app.settle().await;
    let left = h.state();
    let wrong = h.used_while_blocked(1, "dataFolder").await;
    assert!(wrong.is_empty(), "{wrong:#?}");
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Skipped);
    assert_eq!(h.state(), left);
    assert!(h.record().is_some());
    assert_eq!(h.app.restarts(), 0);

    // A later `account-ended` with no owner: a start that read the record as absent left it
    // beside a new folder with no owner (row 10), and it expired since, so the end check asks.
    // With the store stuck it writes nothing and asks no restart; once the store deletes again,
    // the next one removes the record, still writing nothing else.
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    h.refusals
        .record_reads_missing
        .store(true, Ordering::SeqCst);
    let h = h.next_process().await;
    h.refusals
        .record_reads_missing
        .store(false, Ordering::SeqCst);
    assert_eq!(h.plan.row, 10);
    h.app.settle().await;
    let left = h.state();
    assert_eq!(left.owner, None);
    h.refusals.record_deletes.store(true, Ordering::SeqCst);
    h.advance(24 * HOUR);
    Script::queue(
        &h.script.session,
        json_answer(401, refused("account-ended")),
    );
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Kept(401));
    assert_eq!(h.state(), left);
    assert!(h.record().is_some());
    assert_eq!(h.app.restarts(), 0);
    h.refusals.record_deletes.store(false, Ordering::SeqCst);
    h.advance(HOUR);
    Script::queue(
        &h.script.session,
        json_answer(401, refused("account-ended")),
    );
    assert_eq!(end_check(&h.app, Trigger::Focus).await, EndCheck::Removed);
    assert!(h.record().is_none());
    assert_eq!(h.state(), left);
    assert_eq!(h.app.restarts(), 0);
}

#[tokio::test]
async fn a_state_that_cannot_be_kept_keeps_no_record() {
    // local-protection §3.4, step 6: a state that cannot be read as this process left it, or cannot
    // be written, stores no record; the new token goes to the pending end, and the reply is
    // `storage`. Nothing restarts. The claim's case (RV-F2-3) is a first sign-in into the start's
    // folder with no owner, whose state cannot be written: no record at all, the folder unclaimed.
    let other_folder = |h: &Harness| -> Option<Box<dyn Any>> {
        let mut state = h.state();
        state.folder = FolderId::try_from("00112233445566ff".to_owned()).unwrap();
        web_folder::write(h.app_folder(), &state).unwrap();
        None
    };
    let damaged = |h: &Harness| -> Option<Box<dyn Any>> {
        fs::write(h.app_folder().join(web_folder::STATE_FILE), b"{").unwrap();
        None
    };
    let newer = |h: &Harness| -> Option<Box<dyn Any>> {
        let text = json!({ "format": FORMAT + 1, "folder": h.state().folder.as_str() });
        fs::write(
            h.app_folder().join(web_folder::STATE_FILE),
            text.to_string(),
        )
        .unwrap();
        None
    };
    // A switch whose new state cannot be written: `webview` is a file, so that no new folder can
    // be named (a path under a file is not a directory).
    #[cfg(not(windows))]
    let no_new_state = |h: &Harness| -> Option<Box<dyn Any>> {
        let root = h.app_folder().join(WEB_ROOT);
        fs::rename(&root, h.app_folder().join("webview-moved")).unwrap();
        fs::write(&root, b"").unwrap();
        None
    };
    // A claim's state, written on the same folder, cannot be refused that way: at the state's
    // temporary file's name, a folder the write cannot empty (`Unremovable`), where the write
    // removes whatever it finds there.
    #[cfg(not(windows))]
    let claim_refused = |h: &Harness| -> Option<Box<dyn Any>> {
        let temporary = h.app_folder().join(web_folder::TEMPORARY_FILE);
        fs::create_dir(&temporary).unwrap();
        fs::write(temporary.join("kept"), b"").unwrap();
        Some(Box::new(Unremovable::new(temporary)))
    };
    // Windows answers NotFound for a path under a file, a name the switch takes as free (run
    // 50507129353): there the state's temporary file is held open with no sharing, so that the
    // write cannot remove it.
    #[cfg(windows)]
    let no_new_state = |h: &Harness| -> Option<Box<dyn Any>> {
        use std::os::windows::fs::OpenOptionsExt;
        let held = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(0)
            .open(h.app_folder().join(web_folder::TEMPORARY_FILE))
            .unwrap();
        Some(Box::new(held))
    };
    #[cfg(windows)]
    let claim_refused = no_new_state;
    /// How a case breaks the state before the sign-in's commit: what it holds meanwhile.
    type Breaks<'a> = &'a dyn Fn(&Harness) -> Option<Box<dyn Any>>;
    // Each case: its label, how it breaks the state, the member who signs in, and whether member
    // 1 signed in first (otherwise the sign-in claims the start's folder with no owner).
    let cases: [(&str, Breaks, &str, bool); 5] = [
        ("another folder", &other_folder, USER, true),
        ("damaged", &damaged, USER, true),
        ("newer", &newer, USER, true),
        ("no new state", &no_new_state, OTHER_USER, true),
        ("a claim's state refused", &claim_refused, USER, false),
    ];
    for (label, break_it, user, first) in cases {
        let h = harness().await;
        let before = if first {
            h.sign_in(1).await.unwrap();
            h.app.settle().await;
            Some(token(1))
        } else {
            None
        };
        let state = h.state();
        let held = break_it(&h);
        let error = h.sign_in_as(2, user).await.unwrap_err();
        drop(held);
        assert_eq!(error.kind(), "storage", "{label}");
        assert_eq!(h.live().await, before, "{label}: the record as it was");
        if !first {
            assert!(h.record().is_none(), "{label}: no record");
            assert_eq!(h.state(), state, "{label}: the folder not claimed");
            assert_eq!(h.status().await, SessionState::None, "{label}");
        }
        assert_eq!(h.pending().await, vec![token(2)], "{label}");
        assert_eq!(h.app.restarts(), 0, "{label}");
    }
}

/// A folder that cannot be emptied while this lives (Linux): read-only, or, where the test runs as
/// root, which permissions do not stop, immutable (`chattr +i`). Restored when dropped, so that the
/// test's folder can be deleted.
#[cfg(not(windows))]
struct Unremovable {
    path: PathBuf,
    immutable: bool,
}

#[cfg(not(windows))]
impl Unremovable {
    fn new(path: PathBuf) -> Unremovable {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o555)).unwrap();
        let mut held = Unremovable {
            path,
            immutable: false,
        };
        if !held.holds() {
            let made = std::process::Command::new("chattr")
                .arg("+i")
                .arg(&held.path)
                .status();
            held.immutable = made.is_ok_and(|status| status.success());
        }
        assert!(
            held.holds(),
            "a folder that cannot be emptied (read-only, or immutable as root)"
        );
        held
    }

    /// Whether nothing can be added to the folder, nor removed from it.
    fn holds(&self) -> bool {
        let probe = self.path.join("probe");
        match fs::write(&probe, b"") {
            Ok(()) => {
                let _ = fs::remove_file(&probe);
                false
            }
            Err(_) => true,
        }
    }
}

#[cfg(not(windows))]
impl Drop for Unremovable {
    fn drop(&mut self) {
        use std::os::unix::fs::PermissionsExt;
        if self.immutable {
            let _ = std::process::Command::new("chattr")
                .arg("-i")
                .arg(&self.path)
                .status();
        }
        let _ = fs::set_permissions(&self.path, fs::Permissions::from_mode(0o755));
    }
}

// ---- RV-F1-1: a live record runs only in its own member's folder (LP1; local-protection F1) -----

/// The name that stands for `user`'s web data in a web folder: their owner tag's, never their id.
fn web_data(user: &str) -> String {
    format!("web-data-{}", owner_tag(user).as_str())
}

/// The status of a record this process does not use, for its folder.
fn folder_blocked() -> SessionState {
    SessionState::Blocked {
        reason: Block::DataFolder,
    }
}

impl Harness {
    /// The window's web folder in this process.
    fn window_folder(&self) -> PathBuf {
        let id = self
            .started
            .folder
            .as_ref()
            .expect("a start that chose a folder");
        web_folder::folder_path(self.app_folder(), id)
    }

    /// The page's start, as far as members' web data goes (src/platform/start-decision.ts): a live
    /// status opens the member's copy in the window's folder, and a file of that member's stands
    /// in for what their session writes there; any other answer opens nothing. The status.
    async fn page_start(&self) -> SessionState {
        let session = self.status().await;
        if let SessionState::Live { user_id, .. } = &session {
            fs::write(self.window_folder().join(web_data(user_id)), b"web data").unwrap();
        }
        session
    }

    /// Whether the window's folder holds `user`'s web data (`page_start`).
    fn holds_web_data_of(&self, user: &str) -> bool {
        self.window_folder().join(web_data(user)).exists()
    }
}

/// How member 1's session ends, once the start that misread its record is done (RV-F1-1). Its
/// live record is not used there: the page's own requests are refused with nothing sent
/// (RV-D-A1), so no answer to them can end it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Ending {
    /// Its expiry passes on the device's clock: the record ends, kept hidden, with its token.
    Expired,
    /// It expires, then the end check is answered `account-ended`: in a folder with no owner, the
    /// record alone goes (K3), and the folder stays.
    AccountEnded,
    /// The app restarts: row 7 ends the record and, in Disk, keeps the folder.
    Restart,
}

/// The page's own requests are refused for member 1's live record (RV-D-A1); then member 1's
/// session ends as `ending` says; then member 2 signs in, the server giving `token(n)`, and the
/// page starts on member 2's live session. The process member 2's session runs in.
async fn member_2_after(h: Harness, ending: Ending, n: usize) -> Harness {
    let wrong = h.used_while_blocked(1, "dataFolder").await;
    assert!(wrong.is_empty(), "{ending:?}: {wrong:#?}");
    let h = match ending {
        Ending::Expired | Ending::AccountEnded => {
            h.advance(24 * HOUR);
            assert_eq!(h.ended_token().await, Some(token(1)), "{ending:?}");
            if ending == Ending::AccountEnded {
                let left = h.state();
                Script::queue(
                    &h.script.session,
                    json_answer(401, refused("account-ended")),
                );
                let checked = end_check(&h.app, Trigger::Focus).await;
                assert_eq!(checked, EndCheck::Removed, "{ending:?}");
                assert!(h.record().is_none(), "{ending:?}");
                assert_eq!(h.state(), left, "{ending:?}: the folder stays");
            }
            assert_eq!(h.app.restarts(), 0, "{ending:?}");
            h
        }
        Ending::Restart => {
            let h = h.next_process().await;
            h.app.settle().await;
            assert_eq!(h.plan.row, 7, "{ending:?}");
            h
        }
    };
    let reply = h.sign_in_as(n, OTHER_USER).await.unwrap();
    assert_eq!((reply.status, reply.restarting), (200, false), "{ending:?}");
    match h.page_start().await {
        SessionState::Live { user_id, .. } => assert_eq!(user_id, OTHER_USER, "{ending:?}"),
        other => panic!("{ending:?}: member 2 not live: {other:?}"),
    }
    h
}

/// What went wrong in a case, once member 2's session runs (`member_2_after`): member 2's folder
/// holds member 1's web data, member 1's first status (`first`) was not blocked, or it left member
/// 1's pictures (`kept`), which the next start takes out (rows 7 and 9).
fn verdicts(case: &str, h: &Harness, first: &SessionState, kept: bool) -> Vec<String> {
    let mut wrong = Vec::new();
    if kept {
        wrong.push(format!(
            "{case}: member 1's pictures kept by a status that does not use their record"
        ));
    }
    if h.holds_web_data_of(USER) {
        wrong.push(format!(
            "{case}: member 2's session runs in a folder that holds member 1's web data"
        ));
    }
    if *first != folder_blocked() {
        wrong.push(format!(
            "{case}: member 1's first status was {}",
            kind(first)
        ));
    }
    wrong
}

/// A status's kind alone, never its member.
fn kind(session: &SessionState) -> &'static str {
    match session {
        SessionState::None => "none",
        SessionState::Restarting => "restarting",
        SessionState::Newer => "newer",
        SessionState::Ended { .. } => "ended",
        SessionState::Blocked { .. } => "blocked",
        SessionState::Live { .. } => "live",
    }
}

#[tokio::test]
async fn a_record_the_start_read_as_absent_never_runs_in_a_folder_it_does_not_own() {
    // RV-F1-1, row 10. Member 1 is signed in: the folder is theirs and the record live. The next
    // start reads no record while it exists (the store's false NotFound): row 10 condemns the
    // folder (a new one with no owner; the old one swept, the pictures out) and leaves the record,
    // which the page's first status then finds. Member 1's live record must not run in a folder
    // with no owner: once their session ends, whichever way, member 2's sign-in claims that folder
    // in place, which is right only while it has held no member's session (F1).
    let mut wrong = Vec::new();
    for ending in [Ending::Expired, Ending::AccountEnded, Ending::Restart] {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        h.app.settle().await;
        assert!(
            matches!(h.page_start().await, SessionState::Live { .. }),
            "{ending:?}"
        );
        h.picture_on_disk(&token(1));
        let claimed = h.state();
        h.refusals
            .record_reads_missing
            .store(true, Ordering::SeqCst);
        let h = h.next_process().await;
        h.refusals
            .record_reads_missing
            .store(false, Ordering::SeqCst);
        assert_eq!(h.plan.row, 10, "{ending:?}");
        let fresh = h.state();
        assert_eq!(fresh.owner, None, "{ending:?}");
        assert_ne!(fresh.folder, claimed.folder, "{ending:?}");
        assert_eq!(
            h.live().await,
            Some(token(1)),
            "{ending:?}: the record left"
        );
        let first = h.page_start().await;
        let kept = h.private_folders().contains(&key(&token(1)));
        let h = member_2_after(h, ending, 2).await;
        assert_eq!(
            h.state().owner,
            owned_by(OTHER_USER),
            "{ending:?}: member 2's folder"
        );
        wrong.extend(verdicts(&format!("{ending:?}"), &h, &first, kept));
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[tokio::test]
async fn a_record_the_start_could_not_read_never_runs_in_a_folder_it_does_not_own() {
    // RV-F1-1, rows 3 and 4: the store refuses the record's reads at the start only, so the start
    // leaves the record as it is, and the page's first status finds member 1's live record beside
    // a folder that is not theirs: a new one with no owner after a damaged state (row 3); the one
    // an interrupted sign-out left, with no owner, or the one an interrupted switch left, member
    // 2's (row 4). It must not run there: member 2 then gets that folder, by a claim in place or
    // as its owner.
    let cases = [
        "a damaged state",
        "an interrupted sign-out",
        "an interrupted switch",
    ];
    let mut wrong = Vec::new();
    for case in cases {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        h.app.settle().await;
        assert!(
            matches!(h.page_start().await, SessionState::Live { .. }),
            "{case}"
        );
        h.picture_on_disk(&token(1));
        match case {
            "a damaged state" => {
                fs::write(h.app_folder().join(web_folder::STATE_FILE), b"{").unwrap();
            }
            "an interrupted sign-out" => {
                let app = h.app.clone();
                let cut = Prefix::Cut(Step::State);
                run_to(&h.app, cut, async move { sign_out_now(&app).await }).await;
                assert_eq!(h.state().owner, None, "{case}");
            }
            _ => {
                Script::queue(&h.script.sign_in, granted_to(2, OTHER_USER));
                let app = h.app.clone();
                let cut = Prefix::Cut(Step::State);
                run_to(&h.app, cut, async move {
                    sign_in_attempt(&app, &attempt(2), "other", "a synthetic password").await
                })
                .await;
                assert_eq!(h.state().owner, owned_by(OTHER_USER), "{case}");
            }
        }
        let left = (case != "a damaged state").then(|| h.state());
        h.refusals.record_reads.store(true, Ordering::SeqCst);
        let h = h.next_process().await;
        h.refusals.record_reads.store(false, Ordering::SeqCst);
        let row = if left.is_none() { 3 } else { 4 };
        assert_eq!(h.plan.row, row, "{case}");
        if let Some(left) = left {
            assert_eq!(h.state().folder, left.folder, "{case}: the folder kept");
        }
        assert_eq!(h.live().await, Some(token(1)), "{case}: the record left");
        let first = h.page_start().await;
        let kept = h.private_folders().contains(&key(&token(1)));
        let h = member_2_after(h, Ending::Expired, 3).await;
        wrong.extend(verdicts(case, &h, &first, kept));
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[tokio::test]
async fn a_switch_s_new_member_is_never_live_in_the_old_member_s_folder() {
    // RV-F1-1. A switch writes a new folder for the new member, then the record, then restarts;
    // the window keeps the old member's folder until the restart. A status between the record and
    // the restart (the switch's task, stopped there, stands for one paused there) finds the new
    // member's live record in the old member's folder: blocked, so that nothing of the new
    // member's session opens there. RV-D-A1: nor do the page's own requests use it there: an
    // action call and a member's picture are refused with nothing sent, and no picture of the
    // new member's session is kept. A Disk process, whose pictures go to the disk.
    let h = harness().await;
    h.disk(Vec::new());
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    assert!(matches!(h.page_start().await, SessionState::Live { .. }));
    Script::queue(&h.script.sign_in, granted_to(2, OTHER_USER));
    let app = h.app.clone();
    run_to(&h.app, Prefix::Cut(Step::Record), async move {
        sign_in_attempt(&app, &attempt(2), "other", "a synthetic password").await
    })
    .await;
    assert_eq!(h.live().await, Some(token(2)));
    assert_eq!(h.app.restarts(), 0, "the restart not yet asked for");
    let status = h.page_start().await;
    assert!(
        !h.holds_web_data_of(OTHER_USER),
        "member 2's session runs in member 1's folder"
    );
    assert!(status == folder_blocked(), "{}", kind(&status));
    let wrong = h.used_while_blocked(2, "dataFolder").await;
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[tokio::test]
async fn a_switch_during_the_status_s_refresh_is_never_live_in_the_old_member_s_folder() {
    // RV-F1-1. The same, when the switch's record lands while the status's refresh is out: the
    // status answers the record as it loads it again, the new member's, in the old member's folder.
    // RV-D-A1: a refresh waiting for that one (the start's early check stands in for it: it reads
    // the record only once it has the refresh's lock, so after the switch) sends nothing for the
    // new member's record either.
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    let held = gate();
    Script::queue(
        &h.script.session,
        json_answer(200, session_answer(USER, "Demo")).gated(held.clone()),
    );
    let app = h.app.clone();
    let asked = tokio::spawn(async move { status(&app, true).await.unwrap().session });
    wait_until(|| h.checks().len() == 1).await;
    Script::queue(
        &h.script.session,
        json_answer(200, session_answer(OTHER_USER, "Other")),
    );
    start_early_check(&h.app);
    Script::queue(&h.script.sign_in, granted_to(2, OTHER_USER));
    let app = h.app.clone();
    run_to(&h.app, Prefix::Cut(Step::Record), async move {
        sign_in_attempt(&app, &attempt(2), "other", "a synthetic password").await
    })
    .await;
    assert_eq!(h.live().await, Some(token(2)));
    held.add_permits(1);
    let status = asked.await.unwrap();
    assert!(status == folder_blocked(), "{}", kind(&status));
    h.app.settle().await;
    let checks = h.checks();
    assert_eq!(checks.len(), 1, "a refresh went out for member 2's record");
    assert!(checks[0] == bearer(1), "the status's refresh, member 1's");
    assert_eq!(h.app.restarts(), 0);
}

/// A small generator with a seed of its own (xorshift64*), so that a failing round can be run again.
struct Draws(u64);

impl Draws {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) % n
    }
}

/// local-protection §4's invariant, once nothing runs: the folder's owner is the record's member;
/// or the folder has no owner and there is no record; or it has one and there is no record (the
/// next start condemns it). A record in a folder with no owner is allowed only after a cut, or
/// after a start that read the record as absent or unreadable, whose live record the status then
/// does not use (RV-F1-1); neither happens here.
async fn invariant(h: &Harness, seed: u64) {
    let owner = h.state().owner;
    match (owner, start_holder(&h.app).await) {
        (Some(owner), Holder::Member { tag, .. }) => {
            assert_eq!(
                owner, tag,
                "seed {seed:#x}: the owner is the record's member"
            );
        }
        (_, Holder::None) => {}
        (None, Holder::Member { .. }) => {
            panic!("seed {seed:#x}: a record in a folder with no owner")
        }
        (_, other) => panic!("seed {seed:#x}: the record could not be read: {other:?}"),
    }
}

#[tokio::test]
async fn commit_stress() {
    // LP4: 32 tasks at a time, each after a random wait and answered after a random delay: sign-ins
    // of three members, sign-outs, action calls and refreshes answered 200, `signed-out` or
    // `account-ended`. Once they are done the invariant holds, the restart was asked for once at
    // most, and the next start keeps the invariant. Six rounds, each in the process the last one
    // left.
    let members = [USER, OTHER_USER, THIRD_USER];
    let mut h = harness().await;
    let mut restarted = 0;
    for round in 0..6u64 {
        let seed = 0x8f00_5eed_0000_0001 ^ (round << 32);
        let mut draws = Draws(seed);
        let mut tasks = Vec::new();
        for n in 0..32u64 {
            let wait = Duration::from_millis(draws.below(25));
            let delay = Duration::from_millis(draws.below(25));
            let app = h.app.clone();
            let ended = match draws.below(3) {
                0 => json_answer(200, json!({ "ok": true, "value": 1 })),
                1 => json_answer(401, refused("signed-out")),
                _ => json_answer(401, refused("account-ended")),
            }
            .delayed(delay);
            let task: Task = match draws.below(5) {
                0 | 1 => {
                    let t = usize::try_from(round * 32 + n).unwrap() + 100;
                    let member = members[usize::try_from(draws.below(3)).unwrap()];
                    Script::queue(&h.script.sign_in, granted_to(t, member).delayed(delay));
                    Box::pin(async move {
                        tokio::time::sleep(wait).await;
                        let _ = sign_in_attempt(&app, &attempt(t), "demo", "a synthetic password")
                            .await;
                    })
                }
                2 => Box::pin(async move {
                    tokio::time::sleep(wait).await;
                    let _ = sign_out_now(&app).await;
                }),
                3 => {
                    Script::queue(&h.script.action, ended);
                    Box::pin(async move {
                        tokio::time::sleep(wait).await;
                        let _ = page_request(&app, "POST", "/api/desktop/actions/run", None).await;
                    })
                }
                _ => {
                    let answer = match draws.below(3) {
                        0 => json_answer(200, session_answer(members[0], "Stress")).delayed(delay),
                        _ => ended,
                    };
                    Script::queue(&h.script.session, answer);
                    Box::pin(async move {
                        tokio::time::sleep(wait).await;
                        let _ = status(&app, true).await;
                    })
                }
            };
            tasks.push(tokio::spawn(task));
        }
        for task in tasks {
            task.await.unwrap();
        }
        h.app.settle().await;
        invariant(&h, seed).await;
        assert!(
            h.app.restarts() <= 1,
            "seed {seed:#x}: one restart a process"
        );
        restarted += h.app.restarts();
        for queue in [&h.script.sign_in, &h.script.session, &h.script.action] {
            queue.lock().unwrap().clear();
        }
        h = h.next_process().await;
        h.app.settle().await;
        invariant(&h, seed).await;
    }
    assert!(restarted > 0, "the rounds changed identities");
}

// ---- RV-F2-2: a state file the start cannot read is not a damaged one (local-protection §3.1) -----

/// Member 1 signed in, the page started on their live session (their web data in their folder),
/// their pictures on the disk. The harness, their claim (the state file) and the web folders.
async fn member_1_in_their_folder() -> (Harness, State, Vec<String>) {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    assert!(matches!(h.page_start().await, SessionState::Live { .. }));
    h.picture_on_disk(&token(1));
    let claimed = h.state();
    assert_eq!(claimed.owner, owned_by(USER));
    let folders = h.web_folders();
    (h, claimed, folders)
}

/// What the process whose start could not read the state file did wrong (RV-F2-2), member 1's
/// folder and live record as they were before it (`claimed`, `folders`), its protection mode
/// `mode`, set before the first status as the start's `settle_mode` sets it: no row may act on a
/// file it cannot read. Its start writes, ends, takes out and sweeps nothing, and leaves the folder
/// check unknown; the record stays live, nothing pending and no end sent; the web folders and
/// member 1's web data stay; the status answers blocked (dataFolder) and a sign-in dataFolder, with
/// nothing sent. Member 1's pictures stay through the start; the first status keeps them in Disk
/// and takes them out in Memory, where no member's picture stays on a disk whose protection is not
/// confirmed (RV-F2-R1). The state file is the caller's to read: it may hold it.
async fn unread_start_verdicts(
    h: &Harness,
    claimed: &State,
    folders: &[String],
    mode: Mode,
) -> Vec<String> {
    assert!(
        h.app.0.shell.protection.set_mode(mode),
        "the mode was set before the first status"
    );
    let mut wrong = Vec::new();
    let plan = &h.plan;
    if plan.write || plan.end_record || plan.pictures_out || plan.sweep {
        wrong.push(format!(
            "row {}: writes {}, ends the record {}, takes the pictures out {}, sweeps {}",
            plan.row, plan.write, plan.end_record, plan.pictures_out, plan.sweep
        ));
    }
    if !h.started.unchecked() {
        wrong.push("the folder check is not left unknown".to_owned());
    }
    if h.web_folders() != folders {
        wrong.push("the web folders changed".to_owned());
    }
    let data = web_folder::folder_path(h.app_folder(), &claimed.folder).join(web_data(USER));
    if !data.exists() {
        wrong.push("member 1's web data is gone".to_owned());
    }
    if h.live().await != Some(token(1)) {
        wrong.push("the record is not live".to_owned());
    }
    if !h.pending().await.is_empty() {
        wrong.push("a token is pending".to_owned());
    }
    if !h.ends().is_empty() {
        wrong.push("an end was sent".to_owned());
    }
    if !h.private_folders().contains(&key(&token(1))) {
        wrong.push("the start took member 1's pictures out".to_owned());
    }
    let status = h.status().await;
    if status != folder_blocked() {
        wrong.push(format!("the status answered {}", kind(&status)));
    }
    let kept = h.private_folders().contains(&key(&token(1)));
    match mode {
        Mode::Disk if !kept => {
            wrong.push("the first status took member 1's pictures out".to_owned())
        }
        Mode::Memory if kept => wrong.push(
            "the first status kept member 1's pictures on a disk whose protection is not confirmed"
                .to_owned(),
        ),
        _ => {}
    }
    let sign_ins = h.sign_ins();
    match h.sign_in_as(2, OTHER_USER).await {
        Err(error) if error.kind() == "dataFolder" => {}
        Err(error) => wrong.push(format!("a sign-in answered {}", error.kind())),
        Ok(_) => wrong.push("a sign-in went through".to_owned()),
    }
    if h.sign_ins() != sign_ins {
        wrong.push("a sign-in was sent".to_owned());
    }
    h.app.settle().await;
    wrong
}

/// The next process, after the one whose start could not read the state file: it reads it, and
/// keeps member 1's folder and session (row 8), their web data in their folder.
async fn member_1_kept(h: Harness, claimed: &State) {
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!((h.plan.row, h.plan.outcome), (8, Outcome::Kept));
    assert_eq!(h.state(), *claimed);
    assert!(matches!(h.page_start().await, SessionState::Live { .. }));
    assert!(h.holds_web_data_of(USER));
    assert!(h.ends().is_empty());
    assert_eq!(h.app.restarts(), 0);
}

#[tokio::test]
async fn a_state_the_start_cannot_read_ends_nothing_and_sweeps_nothing() {
    // RV-F2-2. The start's every attempt to read web-folder.json is refused (PermissionDenied: the
    // harness's stand-in for the start's read, through its retries) while the file holds member
    // 1's claim and their record is live: not a damaged file, and no row may act on it.
    let (h, claimed, folders) = member_1_in_their_folder().await;
    h.refusals.state_reads.store(true, Ordering::SeqCst);
    let h = h.next_process().await;
    h.refusals.state_reads.store(false, Ordering::SeqCst);
    h.app.settle().await;
    let mut wrong = unread_start_verdicts(&h, &claimed, &folders, Mode::Disk).await;
    if web_folder::read(h.app_folder()) != Read::Ok(claimed.clone()) {
        wrong.push("the state file changed".to_owned());
    }
    assert!(wrong.is_empty(), "row {}: {wrong:#?}", h.plan.row);
    member_1_kept(h, &claimed).await;
}

#[tokio::test]
async fn a_state_the_start_cannot_read_in_memory_takes_only_the_pictures_out() {
    // RV-F2-R1. As above, but the drive's protection is lost since member 1's Disk session, so the
    // start runs in Memory: row 11 still writes, ends and sweeps nothing, and the record, the web
    // folders and the state stay; but no member's picture stays on a disk whose protection is not
    // confirmed (ADR 0021, D4 option B), so the first status takes member 1's out, as every Memory
    // row from 3 to 10 does. Nothing in Memory reads them: they are a cache, fetched again in Disk.
    let (h, claimed, folders) = member_1_in_their_folder().await;
    h.refusals.state_reads.store(true, Ordering::SeqCst);
    let h = h.next_process_in(Mode::Memory).await;
    h.refusals.state_reads.store(false, Ordering::SeqCst);
    h.app.settle().await;
    let mut wrong = unread_start_verdicts(&h, &claimed, &folders, Mode::Memory).await;
    if web_folder::read(h.app_folder()) != Read::Ok(claimed.clone()) {
        wrong.push("the state file changed".to_owned());
    }
    assert!(wrong.is_empty(), "row {}: {wrong:#?}", h.plan.row);
    member_1_kept(h, &claimed).await;
}

#[cfg(windows)]
#[tokio::test]
async fn a_state_locked_across_the_start_ends_nothing_and_sweeps_nothing() {
    // RV-F2-2 on Windows: another handle holds an exclusive byte-range lock over the whole of
    // web-folder.json (LockFileEx) across the start, so that every read of it fails with a lock
    // violation, an error that is neither NotFound nor InvalidData: no row may act on it.
    let (h, claimed, folders) = member_1_in_their_folder().await;
    let held = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(h.app_folder().join(web_folder::STATE_FILE))
        .unwrap();
    held.lock().unwrap();
    let h = h.next_process().await;
    h.app.settle().await;
    let mut wrong = unread_start_verdicts(&h, &claimed, &folders, Mode::Disk).await;
    held.unlock().unwrap();
    drop(held);
    if web_folder::read(h.app_folder()) != Read::Ok(claimed.clone()) {
        wrong.push("the state file changed".to_owned());
    }
    assert!(wrong.is_empty(), "row {}: {wrong:#?}", h.plan.row);
    member_1_kept(h, &claimed).await;
}

// ---- 8q: D4 #4, the age limit for a hidden copy (local-protection §3.12; PLAN-phase8.md K4) -------

const DAY: i64 = DAY_MS;
const MINUTE: i64 = 60_000;

/// A host no other test or run uses, for credentials in the platform's store.
fn unique_host(label: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .subsec_nanos();
    format!("{label}-{}-{nanos}.invalid", std::process::id())
}

/// Deletes the session's credentials for a host in the platform's store when it is dropped, so a
/// test that fails leaves nothing behind either.
struct Forget(String);

impl Drop for Forget {
    fn drop(&mut self) {
        if let Ok(store) = platform_session_store(IDENTIFIER, &self.0) {
            let _ = store.record.delete();
            let _ = store.pending.delete();
        }
    }
}

/// A harness whose credentials are in the platform's store, as the app keeps them, under a host
/// of their own, deleted when the guard is dropped.
async fn platform_harness(label: &str) -> (Harness, Forget) {
    let host = unique_host(label);
    let forget = Forget(host.clone());
    let stored = Stored::Platform(host);
    let h = harness_in(stored, quick(), Some(FolderState::Own), Some(Ok(()))).await;
    (h, forget)
}

/// A sign-in's 200 for USER with `token(n)`, its facts carrying `retention` days, or none.
fn granted_keeping(n: usize, retention: Option<u32>) -> Answer {
    let mut answer = granted(&token(n), USER);
    let facts = answer["facts"].as_object_mut().unwrap();
    match retention {
        Some(days) => facts.insert("changeLogRetentionDays".into(), json!(days)),
        None => facts.remove("changeLogRetentionDays"),
    };
    json_answer(200, answer)
}

/// D4 #4 at the start, for a session the server granted with `retention` days in its facts (none:
/// `DEFAULT_RETENTION_DAYS`), which the record stores as `stored`. Hidden from its expiry, the copy
/// is kept at 29 days of hidden time (row 8); at 31, `load` deletes the record and row 10 condemns
/// the member's folder before the window exists: a new folder with no owner, the old one swept, the
/// members' pictures out, and the record's token gone with it (desktop-session.md R2).
async fn stale_record_condemns_folder_in(h: Harness, retention: Option<u32>, stored: u32) {
    Script::queue(&h.script.sign_in, granted_keeping(1, retention));
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    h.picture_on_disk(&token(1));
    let claimed = h.state();
    assert_eq!(
        claimed.owner,
        owned_by(USER),
        "the sign-in claimed the folder"
    );
    let Some(Record::Live(live)) = h.record() else {
        panic!("not live");
    };
    assert_eq!(live.retention_days, stored);
    let expired = live.expires_at;

    // 29 days hidden: kept, hidden (row 8); the start's end check sends the kept token.
    h.advance(expired - h.now() + 29 * DAY);
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!((h.plan.row, h.plan.outcome), (8, Outcome::Kept), "{stored}");
    assert_eq!(h.state(), claimed, "{stored}");
    assert_eq!(
        h.web_folders(),
        vec![claimed.folder.as_str().to_owned()],
        "{stored}"
    );
    let hidden = SessionState::Ended {
        user_id: USER.into(),
        ended_at: expired,
    };
    assert_eq!(h.status().await, hidden, "{stored}");
    assert_eq!(h.checks(), vec![bearer(1)], "{stored}");

    // 31 days hidden: the record is deleted, then the folder condemned. (The ended session's first
    // status took its pictures out, P8D-09; one is put back, for the start to take out.)
    h.picture_on_disk(&token(1));
    h.advance(2 * DAY);
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!(
        (h.plan.row, h.plan.outcome),
        (10, Outcome::Condemned(Why::NoRecord)),
        "{stored}"
    );
    assert!(h.record().is_none(), "{stored}");
    let state = h.state();
    assert_eq!(
        (state.owner.clone(), state.notice),
        (None, None),
        "{stored}"
    );
    assert_ne!(state.folder, claimed.folder, "{stored}: a new folder");
    assert_eq!(
        h.web_folders(),
        vec![state.folder.as_str().to_owned()],
        "{stored}: the old folder swept"
    );
    assert!(h.private_folders().is_empty(), "{stored}");
    assert_eq!(h.status().await, SessionState::None, "{stored}");
    // Nothing is left to end or to check: the token went with the record.
    assert!(h.pending().await.is_empty(), "{stored}");
    assert!(h.ends().is_empty(), "{stored}");
    assert_eq!(h.checks(), vec![bearer(1)], "{stored}: no end check");
    assert!(h.shown().await.get("notice").is_none(), "{stored}");
}

#[tokio::test]
async fn stale_record_condemns_folder() {
    // No retention in the facts (DEFAULT_RETENTION_DAYS); then a stored retention of 365, which the
    // hidden bound still ends at 30 days (ADR 0022, decision 5). On Windows, in Credential Manager.
    assert_eq!(
        HIDDEN_COPY_MAX_DAYS, 30,
        "29 and 31 days are either side of it"
    );
    for (label, retention, stored) in [("stale-default", None, 30), ("stale-365", Some(365), 365)] {
        if cfg!(windows) {
            let (h, _forget) = platform_harness(label).await;
            stale_record_condemns_folder_in(h, retention, stored).await;
        } else {
            stale_record_condemns_folder_in(harness().await, retention, stored).await;
        }
    }
}

#[tokio::test]
#[cfg(target_os = "linux")]
#[ignore = "needs a session keyring (keyctl session -)"]
async fn stale_record_condemns_folder_in_the_kernel_keyring() {
    // The same in Linux's platform store, the kernel keyring:
    // `keyctl session - cargo test --test commands stale_record -- --include-ignored`.
    for (label, retention, stored) in [("stale-default", None, 30), ("stale-365", Some(365), 365)] {
        let (h, _forget) = platform_harness(label).await;
        stale_record_condemns_folder_in(h, retention, stored).await;
    }
}

#[tokio::test]
async fn clock_fast_at_sign_in_then_corrected() {
    // P8-CLOCK-CORRECTION-WIPE (local-protection §8): the device's clock reads 60 minutes fast at
    // the sign-in, and is corrected while the app is closed. The next start ends the session by the
    // clock rule (desktop-session.md §3.3) and keeps the copy, hidden: nothing is deleted on a time
    // comparison but hidden time against the hidden bound, so the copy goes only after 30 days of
    // hidden time, counted from the correction.
    let h = harness().await;
    // The device reads T0; the true time is 60 minutes earlier.
    h.sign_in(1).await.unwrap();
    h.app.settle().await;
    h.picture_on_disk(&token(1));
    let claimed = h.state();
    assert_eq!(claimed.owner, owned_by(USER));

    // Closed; ten minutes later the clock is corrected, to 50 minutes before the sign-in's time.
    let corrected = T0 - 50 * MINUTE;
    h.wall.store(corrected, Ordering::SeqCst);
    h.steady
        .fetch_add(u64::try_from(10 * MINUTE).unwrap(), Ordering::SeqCst);
    let mut h = h.next_process().await;
    h.app.settle().await;
    // Hidden: the member's folder kept with the ended record (row 8), its token kept for the end
    // check, whose 200 changes nothing; nothing ended at the server.
    let hidden = SessionState::Ended {
        user_id: USER.into(),
        ended_at: corrected,
    };
    assert_eq!((h.plan.row, h.plan.outcome), (8, Outcome::Kept));
    assert_eq!(h.state(), claimed);
    assert_eq!(h.web_folders(), vec![claimed.folder.as_str().to_owned()]);
    assert_eq!(h.status().await, hidden);
    assert_eq!(h.checks(), vec![bearer(1)]);
    assert_eq!(h.ended_token().await, Some(token(1)));
    assert!(h.ends().is_empty());

    // Past the sign-in's own expiry on the device's clock, then a minute short of 30 days hidden:
    // still hidden, ended at the correction.
    for at in [T0 + 25 * HOUR, corrected + 30 * DAY - MINUTE] {
        h.advance(at - h.now());
        h = h.next_process().await;
        h.app.settle().await;
        assert_eq!((h.plan.row, h.plan.outcome), (8, Outcome::Kept), "{at}");
        assert_eq!(h.state(), claimed, "{at}");
        assert_eq!(h.status().await, hidden, "{at}");
    }

    // 30 days hidden: the record is deleted, and the folder condemned (row 10), the pictures out.
    h.picture_on_disk(&token(1));
    h.advance(MINUTE);
    let h = h.next_process().await;
    h.app.settle().await;
    assert_eq!(
        (h.plan.row, h.plan.outcome),
        (10, Outcome::Condemned(Why::NoRecord))
    );
    assert!(h.record().is_none());
    let state = h.state();
    assert_eq!(state.owner, None);
    assert_ne!(state.folder, claimed.folder);
    assert_eq!(h.web_folders(), vec![state.folder.as_str().to_owned()]);
    assert!(h.private_folders().is_empty());
    assert_eq!(h.status().await, SessionState::None);
}

// ---- 8ab: memory-only mode in the commands (encryption-gate.md §2.2–§2.5, §3.2, §3.11) --------------

/// A full reading that confirms the gate but not the profile's volumes (the runner's disk pass:
/// the app's folder on the VHDX, the profile on C:).
fn gate_only() -> Reading {
    let mut confirms = reading(true, None, None);
    confirms.profile_confirmed = Some(false);
    confirms
}

/// A full reading that refuses: a suspended volume.
fn refusing() -> Reading {
    reading(false, Some(Reason::Suspended), Some('D'))
}

/// A full reading that fails: no reading.
fn failing() -> Reading {
    reading(false, None, None)
}

impl Harness {
    /// A Disk process whose start's full reading, recorded now, confirmed the gate and the
    /// profile's volumes. Its renewals give `renewals` in turn, then fail; how many ran is counted.
    fn disk(&self, renewals: Vec<Reading>) -> Arc<AtomicUsize> {
        let shell = &self.app.0.shell;
        assert!(shell.protection.set_mode(Mode::Disk));
        assert!(!shell.record_reading(reading(true, None, None), shell.steady(), true));
        let queue = Mutex::new(VecDeque::from(renewals));
        let count = Arc::new(AtomicUsize::new(0));
        let counted = Arc::clone(&count);
        assert!(shell.protection.set_renewer(Arc::new(move || {
            counted.fetch_add(1, Ordering::SeqCst);
            queue.lock().unwrap().pop_front().unwrap_or_else(failing)
        })));
        count
    }

    /// The live record's snapshot as stored on the disk.
    fn stored_snapshot(&self) -> Option<Value> {
        match self.record() {
            Some(Record::Live(live)) => live.snapshot,
            other => panic!("not live: {other:?}"),
        }
    }

    /// The live session's snapshot as the status shows it.
    async fn shown_snapshot(&self) -> Option<Value> {
        match self.status().await {
            SessionState::Live { snapshot, .. } => snapshot,
            other => panic!("not live: {other:?}"),
        }
    }

    fn renamed(&self, label: &str) {
        Script::queue(
            &self.script.session,
            json_answer(200, session_answer(USER, label)),
        );
    }
}

#[tokio::test]
async fn keep_snapshot_rules() {
    // Disk, not blocked, before `changed`, under a fresh full reading that confirms the profile's
    // volumes: the record keeps its snapshot.
    let h = harness().await;
    h.disk(Vec::new());
    h.sign_in(1).await.unwrap();
    assert_eq!(h.stored_snapshot().unwrap()["label"], "Demo");
    // In Memory: never on the disk; the status shows it from memory.
    let h = harness().await;
    assert!(h.app.0.shell.protection.set_mode(Mode::Memory));
    h.sign_in(1).await.unwrap();
    assert_eq!(h.stored_snapshot(), None);
    assert_eq!(h.shown_snapshot().await.unwrap()["label"], "Demo");
    h.renamed("Renamed");
    assert!(matches!(
        h.refresh().await,
        SessionState::Live {
            refreshed: Some(true),
            ..
        }
    ));
    assert_eq!(h.stored_snapshot(), None, "a refresh's 200 in Memory");
    assert_eq!(h.shown_snapshot().await.unwrap()["label"], "Renamed");
    // Disk, but the profile's volumes not confirmed (the runner's disk pass): null.
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    shell.record_reading(gate_only(), shell.steady(), true);
    h.sign_in(1).await.unwrap();
    assert_eq!(h.stored_snapshot(), None);
    assert_eq!(h.shown_snapshot().await.unwrap()["label"], "Demo");
    // Disk, blocked by the start's protection checks: null.
    let h = harness_of(quick(), Some(FolderState::Own), Some(Err(Guard::Policies))).await;
    h.disk(Vec::new());
    h.plant_live(1).await;
    assert_eq!(h.stored_snapshot(), None, "blocked: never on the disk");
    // Disk, the full reading older than 60 s: renewed first; a confirming renewal keeps it.
    let h = harness().await;
    let renewals = h.disk(vec![reading(true, None, None)]);
    h.advance(61_000);
    h.sign_in(1).await.unwrap();
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    assert_eq!(h.stored_snapshot().unwrap()["label"], "Demo");
    // A failed reading stores null that time only: the next write, under a confirming reading,
    // stores it again.
    let h = harness().await;
    let renewals = h.disk(vec![failing(), reading(true, None, None)]);
    h.sign_in(1).await.unwrap();
    assert_eq!(h.stored_snapshot().unwrap()["label"], "Demo");
    h.advance(61_000);
    h.renamed("Failed read");
    assert!(matches!(
        h.refresh().await,
        SessionState::Live {
            refreshed: Some(true),
            ..
        }
    ));
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    assert_eq!(
        h.stored_snapshot(),
        None,
        "the reading before the write failed"
    );
    assert_eq!(h.shown_snapshot().await.unwrap()["label"], "Failed read");
    assert!(
        !h.app.0.shell.protection.changed(),
        "a failed reading is no refusal"
    );
    h.advance(61_000);
    h.renamed("Read again");
    h.refresh().await;
    assert_eq!(renewals.load(Ordering::SeqCst), 2);
    assert_eq!(h.stored_snapshot().unwrap()["label"], "Read again");
    // After `changed`: a refresh's 200, a sign-in and an update each store null.
    let h = harness().await;
    h.disk(vec![refusing()]);
    h.sign_in(1).await.unwrap();
    assert_eq!(h.stored_snapshot().unwrap()["label"], "Demo");
    h.advance(61_000);
    h.renamed("After the refusal");
    h.refresh().await;
    assert!(h.app.0.shell.protection.changed());
    assert_eq!(h.stored_snapshot(), None, "a refresh's 200 after changed");
    assert_eq!(
        h.shown_snapshot().await.unwrap()["label"],
        "After the refusal"
    );
    h.sign_in(2).await.unwrap();
    assert_eq!(h.stored_snapshot(), None, "a sign-in after changed");
    assert_eq!(h.shown_snapshot().await.unwrap()["label"], "Demo");
    let token = Token::parse(&token(2)).unwrap();
    let updated = h
        .sessions()
        .update_if(&token, h.now(), |live: &mut Live| {
            live.snapshot = Some(snapshot(USER, "Updated"));
        })
        .await;
    assert!(updated.unwrap());
    assert_eq!(h.stored_snapshot(), None, "an update_if after changed");
    assert_eq!(h.shown_snapshot().await.unwrap()["label"], "Updated");
    // The snapshot kept in memory goes with the session: the same sign-in's record, written again
    // after the sign-out (here by the test, beside the shell), shows none. The sign-out restarts the
    // app (8p, K2), and until then the status answers `restarting`: the record is read as the status
    // reads it, through this process's credential thread.
    let Some(Record::Live(stored)) = h.record() else {
        panic!("not live");
    };
    assert!(sign_out_now(&h.app).await.unwrap().restarting);
    assert_eq!(h.status().await, SessionState::Restarting);
    let bytes = encode(&Record::Live(stored)).unwrap();
    h.credentials.record.set(&bytes).unwrap();
    let Found::Live(view) = h.sessions().load(h.now()).await.unwrap().found else {
        panic!("not live");
    };
    assert_eq!(view.snapshot, None, "nothing of the signed-out session's");
}

#[tokio::test]
async fn write_freshness() {
    assert_eq!(READING_FRESH_FOR, Duration::from_secs(60));
    assert_eq!(RENEW_LIMIT, Duration::from_secs(5));
    let h = harness().await;
    let renewals = h.disk(vec![reading(true, None, None)]);
    let shell = &h.app.0.shell;
    // Within 60 s of the full confirming reading: no reading.
    h.advance(60_000);
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(renewals.load(Ordering::SeqCst), 0);
    // Staler: read first.
    h.advance(1);
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    // The renewal serves the next minute's writes.
    h.advance(30_000);
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    // A start reading without the shell's answer (not full) serves no write.
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    let mut partial = reading(true, None, None);
    partial.full = false;
    partial.shell_ms = None;
    shell.record_reading(partial, shell.steady(), true);
    assert_eq!(
        shell.write_gate(true).await,
        WriteGate::Unread,
        "no renewer: unread"
    );
    let count = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&count);
    assert!(shell.protection.set_renewer(Arc::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        reading(true, None, None)
    })));
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(count.load(Ordering::SeqCst), 1, "the write read first");
    // Writes at the same time share one renewal.
    let h = harness().await;
    let shell_count = Arc::new(AtomicUsize::new(0));
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    let counted = Arc::clone(&shell_count);
    assert!(shell.protection.set_renewer(Arc::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        reading(true, None, None)
    })));
    let writes: Vec<_> = (0..4)
        .map(|_| {
            let app = h.app.clone();
            tokio::spawn(async move { app.0.shell.write_gate(true).await })
        })
        .collect();
    for write in writes {
        assert_eq!(write.await.unwrap(), WriteGate::Disk);
    }
    assert_eq!(shell_count.load(Ordering::SeqCst), 1, "one renewal, joined");
    // In Memory nothing is read, and nothing goes to the disk.
    let h = harness().await;
    assert!(h.app.0.shell.protection.set_mode(Mode::Memory));
    assert_eq!(h.app.0.shell.write_gate(true).await, WriteGate::Memory);
}

/// RV-G2-A3: a reading serves the writes for `READING_FRESH_FOR` from when it began, not from when
/// it was recorded (encryption-gate.md §2.4: "a full confirming reading no older than 60 s"). A
/// renewal that takes the shell's whole time serves them until 60 s after it began, not 65.
#[tokio::test]
async fn a_reading_s_freshness_counts_from_its_start() {
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    let steady = Arc::clone(&h.steady);
    let count = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&count);
    assert!(shell.protection.set_renewer(Arc::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        // The reading takes the shell's whole time (`RENEW_LIMIT`) by the steady clock.
        steady.fetch_add(5_000, Ordering::SeqCst);
        reading(true, None, None)
    })));
    // No reading yet: the write renews first. The renewal began now and was recorded 5 s later.
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(count.load(Ordering::SeqCst), 1);
    // 60 s after the renewal began (55 s after it was recorded): served without a reading.
    h.advance(55_000);
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(
        count.load(Ordering::SeqCst),
        1,
        "60 s after the renewal began"
    );
    // 61 s after it began: read again, though it was recorded only 56 s ago.
    h.advance(1_000);
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(
        count.load(Ordering::SeqCst),
        2,
        "61 s after the renewal began: read again"
    );
}

/// RV-G2-A3: a reading that began before the latest (the start's full reading, completed on its
/// own thread after a write's renewal) replaces neither the latest nor the confirming one. A
/// refusal that began earlier still sets `changed`, and the status's reason and drive say what
/// refused.
#[tokio::test]
async fn an_older_reading_recorded_late_replaces_no_newer_one() {
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    // The start's reading began first; a write's renewal began 3 s later and was recorded first.
    let start = shell.steady();
    h.advance(3_000);
    let renewal = shell.steady();
    let newer = reading(true, None, None);
    assert!(!shell.record_reading(newer.clone(), renewal, true));
    // The start's full reading comes in after it: it confirms the gate but not the profile.
    assert!(!shell.record_reading(gate_only(), start, true));
    assert_eq!(
        shell.protection.latest(),
        Some((newer, renewal)),
        "the newer reading stays the latest"
    );
    assert!(
        shell.keeps_snapshot(),
        "the newer reading, which confirmed the profile's volumes, still decides"
    );
    // The renewal's reading serves the writes until 60 s after it began; no renewer: unread.
    h.advance(60_000);
    assert_eq!(shell.write_gate(true).await, WriteGate::Disk);
    h.advance(1);
    assert_eq!(shell.write_gate(true).await, WriteGate::Unread);
    // A refusal that began before the latest still sets `changed`, and becomes the latest.
    assert!(shell.record_reading(refusing(), start, true));
    assert!(shell.protection.changed());
    assert_eq!(shell.write_gate(true).await, WriteGate::Changed);
    assert_eq!(
        shell.protection.latest(),
        Some((refusing(), start)),
        "the status says what refused"
    );
}

#[tokio::test]
async fn relay_rules() {
    // The mark, by gate and route.
    for route in [Route::CopyOnly, Route::Other, Route::Action] {
        assert!(!relay(route, WriteGate::Memory).unwrap(), "{route:?}");
        assert!(relay(route, WriteGate::Disk).unwrap(), "{route:?}");
    }
    for (gate, kind) in [
        (WriteGate::Changed, "protectionChanged"),
        (WriteGate::Unread, "protectionUnread"),
    ] {
        assert_eq!(relay(Route::CopyOnly, gate).unwrap_err().kind(), kind);
        assert!(!relay(Route::Other, gate).unwrap());
        assert!(!relay(Route::Action, gate).unwrap());
    }
    // The routes: the action call, and phase 9's three sync routes, copy-only (server.md 3.5).
    assert_eq!(route_of("POST", "/api/desktop/actions/run"), Route::Action);
    for path in SYNC_ROUTES {
        assert_eq!(route_of("POST", path), Route::CopyOnly, "{path}");
        assert_eq!(route_of("GET", path), Route::Other, "{path}");
    }
    assert_eq!(route_of("POST", "/api/desktop/sync/other"), Route::Other);
    // The action call through the shell, in Disk: fresh and confirming; stale, then confirming;
    // stale, then refusing; stale, then failing; and after `changed`.
    let h = harness().await;
    let renewals = h.disk(vec![reading(true, None, None), refusing()]);
    h.sign_in(1).await.unwrap();
    let marked = |reply: PageReply| (reply.status, reply.disk);
    Script::queue(&h.script.action, json_answer(200, json!({ "ok": true })));
    assert_eq!(
        marked(h.action().await.unwrap()),
        (200, true),
        "fresh and confirming"
    );
    h.advance(61_000);
    Script::queue(&h.script.action, json_answer(200, json!({ "ok": true })));
    assert_eq!(
        marked(h.action().await.unwrap()),
        (200, true),
        "stale, then confirming"
    );
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    h.advance(61_000);
    Script::queue(&h.script.action, json_answer(200, json!({ "ok": true })));
    assert_eq!(
        marked(h.action().await.unwrap()),
        (200, false),
        "stale, then refusing"
    );
    assert!(h.app.0.shell.protection.changed());
    Script::queue(&h.script.action, json_answer(200, json!({ "ok": true })));
    assert_eq!(
        marked(h.action().await.unwrap()),
        (200, false),
        "after changed"
    );
    assert_eq!(renewals.load(Ordering::SeqCst), 2, "changed reads no more");
    let h = harness().await;
    let renewals = h.disk(vec![failing(), reading(true, None, None)]);
    h.sign_in(1).await.unwrap();
    h.advance(61_000);
    Script::queue(&h.script.action, json_answer(200, json!({ "ok": true })));
    assert_eq!(
        marked(h.action().await.unwrap()),
        (200, false),
        "stale, then failing"
    );
    assert!(!h.app.0.shell.protection.changed());
    Script::queue(&h.script.action, json_answer(200, json!({ "ok": true })));
    assert_eq!(
        marked(h.action().await.unwrap()),
        (200, true),
        "the next write reads again"
    );
    assert_eq!(renewals.load(Ordering::SeqCst), 2);
    // In Memory: `disk` is false and nothing is refused.
    let h = harness().await;
    assert!(h.app.0.shell.protection.set_mode(Mode::Memory));
    h.sign_in(1).await.unwrap();
    Script::queue(&h.script.action, json_answer(200, json!({ "ok": true })));
    assert_eq!(marked(h.action().await.unwrap()), (200, false));
    let text = serde_json::to_value(PageReply {
        status: 200,
        body: json!({}),
        ended: false,
        disk: true,
        stamp: None,
    })
    .unwrap();
    assert_eq!(
        text,
        json!({ "status": 200, "body": {}, "ended": false, "disk": true, "stamp": null })
    );
    let stamped = PageReply {
        status: 200,
        body: json!({}),
        ended: false,
        disk: false,
        stamp: Some(7),
    };
    assert_eq!(serde_json::to_value(stamped).unwrap()["stamp"], json!(7));
}

#[tokio::test]
async fn changed_after_refusal() {
    // A refusing reading in Disk sets `changed`, strips the record's snapshot and marks the status.
    let h = harness().await;
    h.disk(Vec::new());
    h.sign_in(1).await.unwrap();
    assert_eq!(h.stored_snapshot().unwrap()["label"], "Demo");
    let shell = &h.app.0.shell;
    assert!(!shell.protection.changed());
    assert!(
        shell.record_reading(refusing(), shell.steady(), true),
        "the reading set changed"
    );
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(value["changed"], true);
    assert_eq!(
        (&value["reason"], &value["drive"]),
        (&json!("suspended"), &json!("D"))
    );
    assert_eq!(h.stored_snapshot(), None, "stripped");
    assert_eq!(
        h.shown_snapshot().await.unwrap()["label"],
        "Demo",
        "kept in memory"
    );
    // A later confirming reading does not undo it; the next refusing one sets nothing new.
    assert!(!shell.record_reading(reading(true, None, None), shell.steady(), true));
    assert!(shell.protection.changed());
    assert_eq!(shell.write_gate(true).await, WriteGate::Changed);
    assert!(!shell.record_reading(refusing(), shell.steady(), true));
    // A failed reading does not set `changed`; it holds only its write.
    let h = harness().await;
    h.disk(Vec::new());
    h.sign_in(1).await.unwrap();
    let shell = &h.app.0.shell;
    assert!(!shell.record_reading(failing(), shell.steady(), true));
    assert!(!shell.protection.changed());
    assert_eq!(
        h.stored_snapshot().unwrap()["label"],
        "Demo",
        "nothing stripped"
    );
    assert_eq!(
        shown(&status(&h.app, false).await.unwrap())["changed"],
        false
    );
    // A partial reading that refuses (no shell answer yet) is no full reading: no `changed`.
    let mut partial = refusing();
    partial.full = false;
    assert!(!shell.record_reading(partial, shell.steady(), true));
    assert!(!shell.protection.changed());
    // In Memory a refusing reading changes nothing: `changed` is a Disk process's.
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Memory));
    h.sign_in(1).await.unwrap();
    assert!(!shell.record_reading(refusing(), shell.steady(), true));
    assert!(!shell.protection.changed());
    // Without the instance lock nothing is stripped (one writer for the credential, P8D-08).
    let h = harness().await;
    h.disk(Vec::new());
    h.sign_in(1).await.unwrap();
    assert!(h
        .app
        .0
        .shell
        .record_reading(refusing(), h.app.0.shell.steady(), false));
    assert_eq!(h.stored_snapshot().unwrap()["label"], "Demo");
}

/// A crash-report folder under `root` as a failed web view process leaves it: a dump in `reports`
/// and Crashpad's settings, two entries directly under it (the sweep counts each once).
fn crash_folder(root: &Path) -> PathBuf {
    let folder = root.join("Crashpad");
    fs::create_dir_all(folder.join("reports")).unwrap();
    fs::write(folder.join("reports").join("a.dmp"), b"dump").unwrap();
    fs::write(folder.join("settings.dat"), b"settings").unwrap();
    folder
}

/// How many entries `folder` holds.
fn entries(folder: &Path) -> usize {
    fs::read_dir(folder).map_or(0, Iterator::count)
}

/// The crash reports' count of entries deleted, once it reaches `n` or after 5 s (the deletion at
/// once runs on the guards' own thread).
async fn deleted(guards: &Guards, n: usize) -> usize {
    let started = Instant::now();
    loop {
        let count = guards.stopped.reports_deleted.load(Ordering::SeqCst);
        if count >= n || started.elapsed() > Duration::from_secs(5) {
            return count;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

#[tokio::test]
async fn c1_a_disk_process_deletes_its_crash_reports_once_changed() {
    // RV-G2-C1: a Disk process keeps WebView2's crash reports in the web folder while the disk
    // copy may stay. A failed web view process asks the write gate, which renews a stale reading;
    // a renewal that refuses sets `changed`: the dump is deleted at once, then after each failure
    // and at exit, and counted.
    let h = harness().await;
    let shell = &h.app.0.shell;
    let renewals = h.disk(vec![refusing()]);
    let root = tempfile::tempdir().unwrap();
    let folder = crash_folder(root.path());
    let guards = Arc::new(Guards::default());
    follow_reports(&guards, Mode::Disk, Some(folder.clone()), &shell.protection);
    assert_eq!(entries(&folder), 2, "kept while the disk copy may stay");
    h.advance(61_000);
    web_view_failed(shell, &guards, true).await;
    assert_eq!(deleted(&guards, 2).await, 2, "deleted at once once changed");
    assert_eq!(entries(&folder), 0);
    assert!(folder.is_dir(), "the folder itself stays");
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    assert!(shell.protection.changed());
    // A later dump: the next failure moves the deletions, and the exit deletes it.
    fs::write(folder.join("b.dmp"), b"dump").unwrap();
    web_view_failed(shell, &guards, true).await;
    guards.at_exit();
    assert_eq!(entries(&folder), 0, "deleted at exit");
    assert_eq!(guards.stopped.reports_deleted.load(Ordering::SeqCst), 3);
    assert_eq!(
        renewals.load(Ordering::SeqCst),
        1,
        "changed: nothing reads again"
    );

    // A renewal that confirms: the dump stays (LM24's Disk case), and nothing is counted.
    let h = harness().await;
    let shell = &h.app.0.shell;
    let renewals = h.disk(vec![reading(true, None, None)]);
    let root = tempfile::tempdir().unwrap();
    let folder = crash_folder(root.path());
    let guards = Arc::new(Guards::default());
    follow_reports(&guards, Mode::Disk, Some(folder.clone()), &shell.protection);
    h.advance(61_000);
    web_view_failed(shell, &guards, true).await;
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    assert!(!shell.protection.changed());
    // A fresh reading: no renewal, and the dump stays too.
    web_view_failed(shell, &guards, true).await;
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    tokio::time::sleep(Duration::from_millis(200)).await;
    guards.at_exit();
    assert_eq!(entries(&folder), 2, "a confirming reading keeps the dump");
    assert_eq!(guards.stopped.reports_deleted.load(Ordering::SeqCst), 0);

    // A renewal that fails counts as not confirmed: deleted, though `changed` is not set.
    let h = harness().await;
    let shell = &h.app.0.shell;
    let renewals = h.disk(Vec::new());
    let root = tempfile::tempdir().unwrap();
    let folder = crash_folder(root.path());
    let guards = Arc::new(Guards::default());
    follow_reports(&guards, Mode::Disk, Some(folder.clone()), &shell.protection);
    h.advance(61_000);
    web_view_failed(shell, &guards, true).await;
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    assert!(!shell.protection.changed());
    assert_eq!(deleted(&guards, 2).await, 2, "a failed renewal: deleted");
    assert_eq!(entries(&folder), 0);

    // `changed` with no failed process: a write's renewal refuses after the window exists, or the
    // start's full reading refused before it. Deleted at once either way.
    let h = harness().await;
    let shell = &h.app.0.shell;
    h.disk(vec![refusing()]);
    let root = tempfile::tempdir().unwrap();
    let folder = crash_folder(root.path());
    let guards = Arc::new(Guards::default());
    follow_reports(&guards, Mode::Disk, Some(folder.clone()), &shell.protection);
    h.advance(61_000);
    assert_eq!(shell.write_gate(true).await, WriteGate::Changed);
    assert_eq!(deleted(&guards, 2).await, 2, "a write's refusing renewal");
    assert_eq!(entries(&folder), 0);
    let h = harness().await;
    let shell = &h.app.0.shell;
    h.disk(Vec::new());
    assert!(shell.record_reading(refusing(), shell.steady(), true));
    let root = tempfile::tempdir().unwrap();
    let folder = crash_folder(root.path());
    let guards = Arc::new(Guards::default());
    follow_reports(&guards, Mode::Disk, Some(folder.clone()), &shell.protection);
    assert_eq!(deleted(&guards, 2).await, 2, "changed before the window");
    assert_eq!(entries(&folder), 0);

    // A Disk start the protection checks blocked writes nothing (`WriteGate::Memory`): a failed
    // process starts the deletions too.
    let h = harness_of(quick(), Some(FolderState::Own), Some(Err(Guard::Policies))).await;
    let shell = &h.app.0.shell;
    h.disk(Vec::new());
    let root = tempfile::tempdir().unwrap();
    let folder = crash_folder(root.path());
    let guards = Arc::new(Guards::default());
    follow_reports(&guards, Mode::Disk, Some(folder.clone()), &shell.protection);
    web_view_failed(shell, &guards, true).await;
    assert_eq!(deleted(&guards, 2).await, 2, "a blocked Disk start");

    // Memory, as before: the deletions run from the start; a failure moves them, the exit deletes.
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Memory));
    let root = tempfile::tempdir().unwrap();
    let folder = crash_folder(root.path());
    let guards = Arc::new(Guards::default());
    follow_reports(
        &guards,
        Mode::Memory,
        Some(folder.clone()),
        &shell.protection,
    );
    web_view_failed(shell, &guards, true).await;
    guards.at_exit();
    assert_eq!(entries(&folder), 0);
    assert_eq!(guards.stopped.reports_deleted.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn inprivate_rules_block_the_status_and_the_sign_in() {
    // The InPrivate check's verdicts (src/webview_env.rs), each set as the start sets it.
    assert_eq!(PROTECTION_CHECK_LIMIT, Duration::from_secs(5));
    for answer in [
        Some(InPrivate::Read(true)),
        Some(InPrivate::Read(false)),
        Some(InPrivate::NoInterface),
        Some(InPrivate::Failed),
    ] {
        let verdict = inprivate_verdict(answer);
        let h = harness_of(quick(), Some(FolderState::Own), Some(verdict)).await;
        assert!(h.app.0.shell.protection.set_mode(Mode::Memory));
        h.plant_live(1).await;
        if verdict.is_ok() {
            assert!(
                matches!(h.status().await, SessionState::Live { .. }),
                "{answer:?}"
            );
            assert_eq!(h.sign_in(2).await.unwrap().status, 200, "{answer:?}");
            continue;
        }
        let blocked = SessionState::Blocked {
            reason: Block::Protection,
        };
        assert_eq!(h.status().await, blocked, "{answer:?}");
        assert_eq!(h.refresh().await, blocked, "{answer:?}");
        let value = shown(&status(&h.app, false).await.unwrap());
        assert_eq!(
            (&value["state"], &value["reason"]),
            (&json!("blocked"), &json!("protection"))
        );
        assert_eq!(
            h.sign_in(2).await.unwrap_err().kind(),
            "protection",
            "{answer:?}"
        );
        assert_eq!(h.sign_ins(), 0, "nothing sent: {answer:?}");
        assert!(h.checks().is_empty(), "{answer:?}");
        // Nor do the page's own requests use it (RV-D-A1): an action call and a member's picture
        // are refused with nothing sent.
        let wrong = h.used_while_blocked(1, "protection").await;
        assert!(wrong.is_empty(), "{answer:?}: {wrong:#?}");
    }
    // No answer within 5 s: blocked too, after the wait, and the action call refused after it.
    let h = harness_of(quick(), Some(FolderState::Own), None).await;
    h.plant_live(1).await;
    let started = Instant::now();
    let app = h.app.clone();
    let sign_in = tokio::spawn(async move {
        sign_in_attempt(&app, &attempt(2), "demo", "a synthetic password").await
    });
    let action = h.action_later();
    assert_eq!(
        h.status().await,
        SessionState::Blocked {
            reason: Block::Protection
        }
    );
    assert_eq!(sign_in.await.unwrap().unwrap_err().kind(), "protection");
    assert_eq!(action.await.unwrap().unwrap_err().kind(), "protection");
    assert!(started.elapsed() >= PROTECTION_CHECK_LIMIT);
    assert_eq!(h.sign_ins(), 0);
    assert!(h.actions().is_empty());
    // The folder check comes first: a folder that is not the app's own is `dataFolder`, for the
    // status and the page's own requests alike.
    let h = harness_of(
        quick(),
        Some(FolderState::Elsewhere),
        Some(Err(Guard::InPrivate)),
    )
    .await;
    h.plant_live(1).await;
    assert_eq!(
        h.status().await,
        SessionState::Blocked {
            reason: Block::DataFolder
        }
    );
    let wrong = h.used_while_blocked(1, "dataFolder").await;
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[tokio::test]
async fn status_shape() {
    // Every status carries the copy's mode, the reason, the drive, `changed`, `removed` and the
    // residual places; a blocked one leaves its own reason alone.
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    let mut full = reading(true, None, None);
    full.residual = vec![
        Residual {
            kind: ResidualKind::PagingFile,
            drive: Some('D'),
        },
        Residual {
            kind: ResidualKind::CrashDump,
            drive: None,
        },
    ];
    shell.record_reading(full, shell.steady(), true);
    shell.protection.mark_removed();
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(
        value,
        json!({
            "state": "none", "server": value["server"], "updates": false, "copy": "disk",
            "reason": null, "drive": null, "changed": false, "removed": true,
            "residual": [{ "kind": "pagingFile", "drive": "D" }, { "kind": "crashDump", "drive": null }],
        })
    );
    h.sign_in(1).await.unwrap();
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(value["state"], "live");
    for member in ["copy", "reason", "drive", "changed", "removed", "residual"] {
        assert!(value.get(member).is_some(), "{member}");
    }
    // A partial reading keeps the residual places of the last full one.
    let mut partial = refusing();
    partial.full = false;
    shell.record_reading(partial, shell.steady(), true);
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(value["residual"].as_array().unwrap().len(), 2);
    assert_eq!(value["changed"], false);
    // Blocked: the block's reason, and the same fields beside it.
    let h = harness_of(
        quick(),
        Some(FolderState::Own),
        Some(Err(Guard::CrashReports)),
    )
    .await;
    h.plant_live(1).await;
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(
        value,
        json!({
            "state": "blocked", "reason": "protection", "server": value["server"],
            "updates": false, "copy": "memory", "drive": null, "changed": false,
            "removed": false, "residual": [],
        })
    );
}

/// Member 1's next start in Disk mode (their folder kept, row 8) that item 6 sends to Memory: the
/// first reading confirmed items 1 to 5, and the chosen folder, resolved again before the builder,
/// lies on D:, whose protection is off. The status for the page (encryption-gate.md §3.11, §5.3).
async fn sent_to_memory_by_item_6(first: Reading) -> (Harness, Duration) {
    let (h, claimed, _) = member_1_in_their_folder().await;
    assert!(
        claimed.disk,
        "member 1's session used the folder in Disk mode"
    );
    // The start's readings begin with the next process's start.
    let began = Duration::from_millis(h.steady.load(Ordering::SeqCst));
    let h = h
        .next_process_resolved(Resolved {
            first,
            item_6: Item6::Refusing(reading(false, Some(Reason::Off), Some('D'))),
            after: 300,
        })
        .await;
    assert_eq!(
        (h.plan.row, h.plan.removed),
        (8, true),
        "row 8 in Memory: member 1's Disk folder condemned"
    );
    (h, began)
}

/// A residual place, the page file on E:.
fn paging_file_on_e() -> Vec<Residual> {
    vec![Residual {
        kind: ResidualKind::PagingFile,
        drive: Some('E'),
    }]
}

#[tokio::test]
async fn a_start_item_6_sends_to_memory_says_why() {
    // RV-E-B2: the reading that sent the start to Memory is the status's latest, so its reason and
    // drive are item 6's, as for a start whose first reading did not confirm: the page reads off on
    // D:, its removed text names D:, and its panel opens by itself for `off` (§5.3). Item 6 read one
    // folder: the residual places stay the start's full reading's (§2.3).
    let mut first = reading(true, None, None);
    first.residual = paging_file_on_e();
    let (h, _) = sent_to_memory_by_item_6(first).await;
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(
        value,
        json!({
            "state": "live", "userId": value["userId"], "signedInAt": value["signedInAt"],
            "expiresAt": value["expiresAt"], "snapshot": value["snapshot"],
            "facts": value["facts"], "server": value["server"], "updates": false,
            "copy": "memory", "reason": "off", "drive": "D", "changed": false, "removed": true,
            "residual": [{ "kind": "pagingFile", "drive": "E" }],
        })
    );
}

#[tokio::test]
async fn item_6_s_reading_stays_the_latest_when_the_start_s_full_reading_comes_in() {
    // RV-E-B2: the start's full reading, completed on its own thread after item 6's reading though
    // it began before it, confirms items 1 to 5: it replaces neither item 6's reason and drive nor,
    // as the latest full reading, gives up its residual places. The first reading was not full:
    // the shell's veto had not answered when fveapi's answer decided Disk.
    let mut first = reading(true, None, None);
    first.full = false;
    let (h, began) = sent_to_memory_by_item_6(first).await;
    let shell = &h.app.0.shell;
    let mut full = reading(true, None, None);
    full.residual = paging_file_on_e();
    assert!(!shell.record_reading(full, began, true));
    let value = shown(&status(&h.app, false).await.unwrap());
    assert_eq!(
        (
            &value["copy"],
            &value["reason"],
            &value["drive"],
            &value["removed"]
        ),
        (&json!("memory"), &json!("off"), &json!("D"), &json!(true))
    );
    assert_eq!(value["changed"], false);
    assert_eq!(
        value["residual"],
        json!([{ "kind": "pagingFile", "drive": "E" }]),
        "the latest full reading's residual places"
    );
}

/// On the Desktop workflow's runner (GitHub sets `CI`): its facts are required there.
#[cfg(windows)]
fn on_runner() -> bool {
    std::env::var_os("CI").is_some()
}

#[cfg(windows)]
#[tokio::test]
async fn item_6_s_reading_of_this_pc_reaches_the_status() {
    // RV-E-B2 on Windows, with this PC's own reader for item 6 (`resolve_web_folder`): member 1's
    // kept folder, under the test's temporary folder, read again before the builder as the start
    // reads it, the first reading given as confirming items 1 to 5. On the runner, whose volumes
    // BitLocker does not protect (tests/protection_windows.rs, `fve_reads_runner_volumes`: off on
    // C: and D:), the start goes to Memory and its status says off on the folder's drive. Elsewhere
    // a PC whose volume is confirmed keeps Disk, with no reason.
    let (h, _, _) = member_1_in_their_folder().await;
    let letter = h
        .app_folder()
        .to_string_lossy()
        .chars()
        .next()
        .map(|letter| letter.to_ascii_uppercase().to_string());
    let h = h
        .next_process_resolved(Resolved {
            first: reading(true, None, None),
            item_6: Item6::ThisPc,
            after: 300,
        })
        .await;
    let value = shown(&status(&h.app, false).await.unwrap());
    let shown_now = (
        h.plan.row,
        h.plan.removed,
        value["copy"].clone(),
        value["reason"].clone(),
        value["drive"].clone(),
        value["removed"].clone(),
    );
    if on_runner() {
        assert_eq!(
            shown_now,
            (
                8,
                true,
                json!("memory"),
                json!("off"),
                json!(letter),
                json!(true)
            ),
            "item 6's reading of the folder's drive says why the copy is in memory"
        );
    } else if h.plan.removed {
        assert_eq!(
            (&shown_now.2, shown_now.3.is_string(), &shown_now.5),
            (&json!("memory"), true, &json!(true)),
            "item 6's reading says why the copy is in memory"
        );
    } else {
        assert_eq!(
            shown_now,
            (
                8,
                false,
                json!("disk"),
                json!(null),
                json!(null),
                json!(false)
            ),
            "a PC whose volume is confirmed keeps Disk"
        );
    }
}

// ---- 9aa: the sync routes through the relay; the status's permit, server time and answer ---------

/// A sync route's refusal: `code`, kebab-case on the wire (server.md 3.5).
fn sync_refusal(status: u16, code: &str) -> Answer {
    json_answer(status, refused(code))
}

/// The stamps (client.md 3.8): each sync route's 200, as the relay passes it to the page, is
/// stamped, each stamp newer than the last; no other answer is, and the page can report only an
/// unspent stamp of the session applied.
#[tokio::test]
async fn a_sync_route_s_200_is_stamped_as_the_relay_passes_it_on() {
    let h = harness().await;
    h.disk(Vec::new());
    h.sign_in(1).await.unwrap();
    let connection = &h.app.0.shell.connection;
    let mut stamps = Vec::new();
    for path in SYNC_ROUTES {
        let reply = h.sync(path).await.unwrap();
        assert_eq!(
            (reply.status, reply.ended, reply.disk),
            (200, false, true),
            "{path}"
        );
        stamps.push(reply.stamp.unwrap_or_else(|| panic!("{path}: no stamp")));
    }
    assert!(
        stamps.windows(2).all(|pair| pair[0] < pair[1]),
        "{stamps:?}"
    );
    // Applied 2 s after it arrived: the age runs from the arrival.
    h.advance(2_000);
    let applied = connection.applied(stamps[2]).unwrap();
    assert_eq!(
        (applied.last_applied_ms, applied.age_ms),
        (Some(T0), Some(2_000))
    );
    // Spent, it is refused; so is an older one, and one never given.
    assert_eq!(connection.applied(stamps[2]), Err(NotRelayed));
    assert_eq!(connection.applied(stamps[1]), Err(NotRelayed));
    assert_eq!(connection.applied(stamps[2] + 1), Err(NotRelayed));
    // No other answer has a stamp: the action call's 200, and a sync route's other answers.
    let action = h.action().await.unwrap();
    assert_eq!((action.status, action.stamp), (200, None));
    for answer in [
        sync_refusal(500, "failed"),
        sync_refusal(500, "answer-too-large"),
        sync_refusal(503, "unavailable"),
        sync_refusal(409, "ahead"),
        sync_refusal(409, "protocol"),
        sync_refusal(429, "slow-down"),
        sync_refusal(413, "too-large"),
        sync_refusal(403, "browser"),
        sync_refusal(400, "bad-request"),
        Answer::new(502, "text/html", "<html>bad gateway</html>"),
    ] {
        Script::queue(&h.script.sync, answer);
        let reply = h.sync("/api/desktop/sync/pull").await.unwrap();
        assert_eq!(reply.stamp, None, "{}", reply.status);
        assert_ne!(reply.status, 200);
    }
    // None was spent on them: the next 200's stamp follows the last one given.
    let next = h.sync("/api/desktop/sync/pull").await.unwrap();
    assert_eq!(next.stamp, Some(stamps[2] + 1));
}

/// An answer the relay refuses (the drive's reading before the write failed, or refused) is never
/// stamped: the page gets an error, and no stamp is spent.
#[tokio::test]
async fn a_sync_answer_the_relay_refuses_has_no_stamp() {
    let h = harness().await;
    let renewals = h.disk(vec![failing(), reading(true, None, None)]);
    h.sign_in(1).await.unwrap();
    let first = h
        .sync("/api/desktop/sync/start")
        .await
        .unwrap()
        .stamp
        .unwrap();
    h.advance(61_000);
    let error = h.sync("/api/desktop/sync/pull").await.unwrap_err();
    assert_eq!(error.kind(), "protectionUnread");
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    assert_eq!(
        h.sent("POST", "/api/desktop/sync/pull").len(),
        1,
        "it was answered"
    );
    let connection = &h.app.0.shell.connection;
    assert_eq!(connection.applied(first + 1), Err(NotRelayed));
    let next = h.sync("/api/desktop/sync/pull").await.unwrap();
    assert_eq!((next.disk, next.stamp), (true, Some(first + 1)));
    // A reading that refuses: protectionChanged, and no stamp either.
    let h = harness().await;
    h.disk(vec![refusing()]);
    h.sign_in(1).await.unwrap();
    let first = h
        .sync("/api/desktop/sync/start")
        .await
        .unwrap()
        .stamp
        .unwrap();
    h.advance(61_000);
    let error = h.sync("/api/desktop/sync/pull").await.unwrap_err();
    assert_eq!(error.kind(), "protectionChanged");
    assert_eq!(h.app.0.shell.connection.applied(first + 1), Err(NotRelayed));
}

/// The clocks are read as the answer arrives, before the drive's reading that the relay may wait
/// for (up to `RENEW_LIMIT`): that wait does not make the answer look newer than it is.
#[tokio::test]
async fn a_sync_answer_s_age_runs_from_its_arrival_not_from_the_drive_s_reading() {
    let h = harness().await;
    let shell = &h.app.0.shell;
    assert!(shell.protection.set_mode(Mode::Disk));
    let (wall, steady) = (Arc::clone(&h.wall), Arc::clone(&h.steady));
    let renewals = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&renewals);
    assert!(shell.protection.set_renewer(Arc::new(move || {
        counted.fetch_add(1, Ordering::SeqCst);
        // The reading takes 4 s, by both clocks.
        wall.fetch_add(4_000, Ordering::SeqCst);
        steady.fetch_add(4_000, Ordering::SeqCst);
        reading(true, None, None)
    })));
    h.sign_in(1).await.unwrap();
    h.advance(61_000);
    let before = renewals.load(Ordering::SeqCst);
    let arrived = h.now();
    let reply = h.sync("/api/desktop/sync/pull").await.unwrap();
    assert_eq!(renewals.load(Ordering::SeqCst), before + 1, "read first");
    assert_eq!(h.now(), arrived + 4_000);
    let applied = shell.connection.applied(reply.stamp.unwrap()).unwrap();
    assert_eq!(
        (applied.last_applied_ms, applied.age_ms),
        (Some(arrived), Some(4_000))
    );
}

/// The generation is read before the request is sent: an answer to a request sent before the
/// session changed is stamped with the generation before, and the page cannot report it applied.
#[tokio::test]
async fn a_sync_answer_keeps_the_generation_its_request_was_sent_in() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let connection = Arc::clone(&h.app.0.shell.connection);
    let held = gate();
    let pulled = json_answer(200, json!({ "ok": true, "protocol": 2 }));
    Script::queue(&h.script.sync, pulled.gated(held.clone()));
    let app = h.app.clone();
    let late = tokio::spawn(async move {
        page_request(&app, "POST", "/api/desktop/sync/pull", Some(json!({}))).await
    });
    wait_until(|| h.sent("POST", "/api/desktop/sync/pull").len() == 1).await;
    // The session changes while the answer is on its way (9ab gives each change to the state).
    connection.reset(connection.generation() + 1);
    held.add_permits(1);
    let reply = late.await.unwrap().unwrap();
    assert_eq!(connection.applied(reply.stamp.unwrap()), Err(NotRelayed));
    // A request sent in the new generation: its answer is taken.
    let now = h.sync("/api/desktop/sync/pull").await.unwrap();
    assert!(connection.applied(now.stamp.unwrap()).is_ok());
}

/// RV-N-1: the generation is read before the request's token, as `update_check` reads its own
/// (P8D-06). A pull that has taken the live token, then waits for the start's protection checks
/// while the session changes with no restart (here a status finding that the record left live,
/// which it does without waiting for the checks), is stamped with the generation before the
/// change: sent with the previous session's token, its answer cannot be reported applied, and the
/// new session stays locked until a pull of its own is applied (X11).
#[tokio::test]
async fn a_sync_answer_keeps_the_generation_its_token_was_taken_in() {
    let h = harness_of(quick(), Some(FolderState::Own), None).await;
    assert!(h.app.0.shell.protection.set_mode(Mode::Memory));
    h.plant_live(1).await;
    h.app.settle().await;
    let connection = Arc::clone(&h.app.0.shell.connection);
    let before = connection.generation();
    let reads = || h.refusals.record_reads_asked.load(Ordering::SeqCst);
    let read_before = reads();
    let pulled = json_answer(200, json!({ "ok": true, "protocol": 2 }));
    Script::queue(&h.script.sync, pulled);
    let app = h.app.clone();
    let pull = tokio::spawn(async move {
        page_request(&app, "POST", "/api/desktop/sync/pull", Some(json!({}))).await
    });
    // The pull has read the live record, so its token is token(1), and it waits for the checks.
    wait_until(|| reads() > read_before).await;
    // The device's clock ends the session: a status finds it without waiting for the checks, and
    // the session changes, with no restart.
    h.advance(25 * HOUR);
    let app = h.app.clone();
    let found = tokio::spawn(async move { status(&app, false).await });
    wait_until(|| connection.generation() > before).await;
    assert!(!pull.is_finished(), "the pull waits for the checks");
    assert!(h.app.0.shell.protection.check.set(Ok(())));
    let reply = pull.await.unwrap().unwrap();
    assert_eq!(reply.status, 200);
    assert_eq!(
        h.sent("POST", "/api/desktop/sync/pull"),
        vec![bearer(1)],
        "sent with the previous session's token"
    );
    let stamp = reply.stamp.expect("a sync route's 200 is stamped");
    let refused = connection_state_for(&h.app, Some(stamp), None).await;
    assert_eq!(
        refused.map_err(|error| error.kind()),
        Err("notRelayed"),
        "an answer to the previous session's token does not unlock the new session"
    );
    let after = h.connection().await;
    assert_eq!((after.locked, after.why), (true, connection::Why::Never));
    assert!(after.generation > before);
    let found = found.await.unwrap().unwrap();
    assert!(matches!(found.session, SessionState::Ended { .. }));
    assert_eq!(h.app.restarts(), 0);
}

/// Kickoff answers §5.1: a 401 `account-ended` on any sync route removes the ended account's
/// record (K3) exactly as on the action call; the shell matches that exact string, so a
/// camel-case name, another spelling or `signed-out` only ends the session, keeping its token.
#[tokio::test]
async fn account_ended_on_each_sync_route_removes_the_record() {
    for path in SYNC_ROUTES {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        Script::queue(&h.script.sync, sync_refusal(401, "account-ended"));
        let reply = h.sync(path).await.unwrap();
        assert_eq!(
            (reply.status, reply.ended, reply.stamp),
            (401, true, None),
            "{path}"
        );
        assert!(h.record().is_none(), "{path}");
        assert_eq!(h.status().await, SessionState::Restarting, "{path}");
        assert_eq!(h.app.restarts(), 1, "{path}");
        for code in [
            "signed-out",
            "accountEnded",
            "account_ended",
            "Account-Ended",
        ] {
            let h = harness().await;
            h.sign_in(1).await.unwrap();
            Script::queue(&h.script.sync, sync_refusal(401, code));
            let reply = h.sync(path).await.unwrap();
            assert_eq!((reply.status, reply.ended), (401, true), "{path} {code}");
            assert_eq!(h.ended_token().await, Some(token(1)), "{path} {code}");
            assert_eq!(h.app.restarts(), 0, "{path} {code}");
        }
    }
}

/// X8 (client.md 3.3): `session_status({write: true})` gives a sync write's permit, under a full
/// confirming reading no older than `PERMIT_FRESH_FOR` (renewed first, as the relay's writes are),
/// with that reading's age; refused in Memory, after `changed`, without a reading, and while the
/// app restarts. A plain status takes no reading and carries none.
#[tokio::test]
async fn a_sync_write_permit_needs_a_confirming_reading_no_older_than_45_s() {
    assert_eq!(PERMIT_FRESH_FOR, Duration::from_secs(45));
    let h = harness().await;
    let renewals = h.disk(vec![reading(true, None, None), failing(), refusing()]);
    h.sign_in(1).await.unwrap();
    let permit = |status: SessionStatus| status.write.expect("asked for");
    let ok = |age_ms| WritePermit {
        ok: true,
        age_ms: Some(age_ms),
    };
    h.advance(30_000);
    assert_eq!(
        permit(status_for(&h.app, false, true).await.unwrap()),
        ok(30_000)
    );
    h.advance(15_000);
    assert_eq!(
        permit(status_for(&h.app, false, true).await.unwrap()),
        ok(45_000)
    );
    assert_eq!(renewals.load(Ordering::SeqCst), 0);
    // Older than 45 s, though fresh enough for the relay's writes (60 s): read first.
    h.advance(1);
    assert_eq!(h.app.0.shell.write_gate(true).await, WriteGate::Disk);
    assert_eq!(renewals.load(Ordering::SeqCst), 0, "the relay's 60 s");
    assert_eq!(
        permit(status_for(&h.app, false, true).await.unwrap()),
        ok(0)
    );
    assert_eq!(renewals.load(Ordering::SeqCst), 1);
    // A reading that fails: refused, nothing changed.
    h.advance(46_000);
    let failed = status_for(&h.app, false, true).await.unwrap();
    assert_eq!(failed.write, Some(WritePermit::REFUSED));
    assert!(!failed.changed);
    // A reading that refuses: refused, and the same status shows the change.
    let refused_now = status_for(&h.app, false, true).await.unwrap();
    assert_eq!(refused_now.write, Some(WritePermit::REFUSED));
    assert!(refused_now.changed);
    assert_eq!(renewals.load(Ordering::SeqCst), 3);
    // Refused from then on, with no reading; a plain status carries no permit.
    let after = status_for(&h.app, false, true).await.unwrap();
    assert_eq!(after.write, Some(WritePermit::REFUSED));
    let plain = status(&h.app, false).await.unwrap();
    assert_eq!(plain.write, None);
    assert!(shown(&plain).get("write").is_none());
    assert_eq!(renewals.load(Ordering::SeqCst), 3);
    // In Memory: refused, nothing read.
    let h = harness().await;
    assert!(h.app.0.shell.protection.set_mode(Mode::Memory));
    h.sign_in(1).await.unwrap();
    let memory = status_for(&h.app, false, true).await.unwrap();
    assert_eq!(memory.write, Some(WritePermit::REFUSED));
    // While the app restarts: refused, nothing read.
    let h = harness().await;
    let renewals = h.disk(Vec::new());
    h.sign_in(1).await.unwrap();
    assert!(sign_out_now(&h.app).await.unwrap().restarting);
    h.advance(61_000);
    let restarting = status_for(&h.app, true, true).await.unwrap();
    assert_eq!(restarting.session, SessionState::Restarting);
    assert_eq!(restarting.write, Some(WritePermit::REFUSED));
    assert_eq!(renewals.load(Ordering::SeqCst), 0);
    assert_eq!(
        shown(&restarting)["write"],
        json!({ "ok": false, "ageMs": null })
    );
}

/// X10: a refresh the server answered with an update gives the status its `serverTime`, the
/// start's adoption reads it (client.md 3.9); no other status has one.
#[tokio::test]
async fn a_refreshed_status_carries_the_server_s_time() {
    let h = harness().await;
    h.sign_in(1).await.unwrap();
    let refreshed = shown(&status(&h.app, true).await.unwrap());
    assert_eq!(
        (&refreshed["refreshed"], &refreshed["serverTime"]),
        (&json!(true), &json!(SERVER_T0))
    );
    assert!(shown(&status(&h.app, false).await.unwrap())
        .get("serverTime")
        .is_none());
    for (label, answer) in [
        ("500", sync_refusal(500, "failed")),
        ("426", sync_refusal(426, "outdated")),
        (
            "no answer",
            Answer::untyped(200, Vec::new()).delayed(Duration::from_secs(3)),
        ),
    ] {
        Script::queue(&h.script.session, answer);
        let shown = shown(&status(&h.app, true).await.unwrap());
        assert_eq!(shown["refreshed"], json!(false), "{label}");
        assert!(shown.get("serverTime").is_none(), "{label}");
    }
    // The start's early check (K6): the first refreshing status joins its answer, and has its time.
    let before = h.checks().len();
    let h = h.next_process().await;
    let joined = shown(&status(&h.app, true).await.unwrap());
    assert_eq!(joined["serverTime"], json!(SERVER_T0));
    assert_eq!(h.checks().len(), before + 1, "the early check's answer");
}

/// X13: the status says whether the server answered its refresh, with a JSON answer of its own
/// whatever the status, as against a network failure, no answer in time, or a page that is not
/// the server's (`native.ts` calls `noteServerAnswered()` on it, client.md 3.7). With no refresh
/// sent, it says nothing.
#[tokio::test]
async fn the_status_says_whether_the_server_answered_its_refresh() {
    for (label, answer, answered) in [
        ("200", json_answer(200, session_answer(USER, "Demo")), true),
        ("500 failed", sync_refusal(500, "failed"), true),
        ("503 unavailable", sync_refusal(503, "unavailable"), true),
        ("426", sync_refusal(426, "outdated"), true),
        ("429", sync_refusal(429, "throttled"), true),
        ("401", sync_refusal(401, "signed-out"), true),
        (
            "another account's 200",
            json_answer(200, session_answer(OTHER_USER, "Other")),
            true,
        ),
        (
            "a proxy's page",
            Answer::new(502, "text/html", "<html>bad gateway</html>"),
            false,
        ),
        ("an empty 503", Answer::untyped(503, Vec::new()), false),
        (
            "no answer in time",
            Answer::untyped(200, Vec::new()).delayed(Duration::from_secs(3)),
            false,
        ),
    ] {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        Script::queue(&h.script.session, answer);
        let status = status(&h.app, true).await.unwrap();
        assert_eq!(status.answered, Some(answered), "{label}");
        assert_eq!(h.checks(), vec![bearer(1)], "{label}");
    }
    // No refresh asked, or none sent (no live session): nothing said.
    let h = harness().await;
    assert_eq!(status(&h.app, true).await.unwrap().answered, None);
    h.sign_in(1).await.unwrap();
    let plain = status(&h.app, false).await.unwrap();
    assert_eq!(plain.answered, None);
    assert!(shown(&plain).get("answered").is_none());
    assert!(h.checks().is_empty());
}

// ---- 9ab: the connection state's command, and every change of the session locks it (X11) -------

impl Harness {
    /// The connection state as the page reads it: `connection_state` with neither argument.
    async fn connection(&self) -> ConnectionSnapshot {
        connection_state_for(&self.app, None, None).await.unwrap()
    }

    /// A pull through the relay: its 200's stamp, not yet reported applied.
    async fn pulled(&self) -> u64 {
        let reply = self.sync("/api/desktop/sync/pull").await.unwrap();
        reply.stamp.expect("a sync route's 200 is stamped")
    }

    /// A pull applied, as the page reports it through the command (the window unlocked), then
    /// another relayed and not reported: the state then, and that unspent stamp.
    async fn unlocked(&self) -> (ConnectionSnapshot, u64) {
        let stamp = self.pulled().await;
        let applied = connection_state_for(&self.app, Some(stamp), None)
            .await
            .unwrap();
        assert_eq!(
            (applied.locked, applied.why),
            (false, connection::Why::None)
        );
        let unspent = self.pulled().await;
        (self.connection().await, unspent)
    }

    /// After a change of the session: locked as `never`, in phase 8's new generation, and
    /// `unspent`, relayed before the change, refused as `notRelayed`.
    async fn locked_since(&self, before: &ConnectionSnapshot, unspent: u64, change: &str) {
        let after = self.connection().await;
        assert_eq!(
            (after.locked, after.why),
            (true, connection::Why::Never),
            "{change}"
        );
        assert_eq!(
            (after.last_applied_ms, after.age_ms),
            (None, None),
            "{change}"
        );
        assert!(after.generation > before.generation, "{change}");
        assert!(after.version > before.version, "{change}");
        let phase_8 = self.app.0.shell.pending.lock().unwrap().generation();
        assert_eq!(after.generation, phase_8, "{change}: phase 8's generation");
        let refused = connection_state_for(&self.app, Some(unspent), None).await;
        assert_eq!(
            refused.map_err(|error| error.kind()),
            Err("notRelayed"),
            "{change}"
        );
    }
}

/// The command (client.md 3.8): with neither argument, the state; with `applied`, the stamp of an
/// answer the page applied, taken only if the relay gave it in this session and it is unspent and
/// newer than the last one applied (mutant 14), refused as `notRelayed` otherwise, with nothing
/// changed. `applied` never waits, even with `since`.
#[tokio::test]
async fn the_connection_state_command_takes_only_a_stamp_the_relay_gave() {
    let h = harness().await;
    let start = h.connection().await;
    assert_eq!(
        (start.locked, start.why, start.grace_ms),
        (true, connection::Why::Never, 600_000)
    );
    assert_eq!((start.last_applied_ms, start.age_ms), (None, None));
    // `bootMs`: the shell's wall clock at its start (the harness's T0) less the time since the PC
    // started, read then (client.md 3.8); 0, read as unknown, where that time is not known.
    match connection::since_boot() {
        Some(since) => {
            let since = i64::try_from(since.as_millis()).unwrap();
            assert!(
                (T0 - since..=T0).contains(&start.boot_ms),
                "the boot time is T0 less the time since boot"
            );
        }
        None => assert_eq!(start.boot_ms, 0),
    }
    h.sign_in(1).await.unwrap();
    let stamp = h.pulled().await;
    let before = h.connection().await;
    for forged in [0, stamp + 1, u64::MAX] {
        let refused = connection_state_for(&h.app, Some(forged), None).await;
        assert_eq!(
            refused.map_err(|error| error.kind()),
            Err("notRelayed"),
            "{forged}"
        );
    }
    assert_eq!(h.connection().await, before, "nothing changed");
    // The stamp the relay gave: taken, and the age runs from its answer's arrival.
    h.advance(2_000);
    let applied = connection_state_for(&h.app, Some(stamp), None)
        .await
        .unwrap();
    assert_eq!(
        (applied.locked, applied.why, applied.age_ms),
        (false, connection::Why::None, Some(2_000))
    );
    assert!(applied.version > before.version);
    // Spent: refused, at once, though `since` names the version in force.
    let again = tokio::time::timeout(
        Duration::from_secs(5),
        connection_state_for(&h.app, Some(stamp), Some(applied.version)),
    )
    .await
    .expect("applied never waits");
    assert_eq!(again.map_err(|error| error.kind()), Err("notRelayed"));
}

/// `since` (the long-poll): the state at once when its version is above `since`; otherwise each
/// call waits, and all answer at the next change (here an activation, a wake).
#[tokio::test]
async fn the_connection_state_command_waits_for_a_newer_version() {
    let h = harness().await;
    let now = h.connection().await;
    let at_once = connection_state_for(&h.app, None, Some(now.version - 1))
        .await
        .unwrap();
    assert_eq!(at_once, now);
    let waiting: Vec<_> = (0..2)
        .map(|_| {
            let app = h.app.clone();
            tokio::spawn(async move { connection_state_for(&app, None, Some(now.version)).await })
        })
        .collect();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(waiting.iter().all(|call| !call.is_finished()), "waiting");
    h.app.0.shell.connection.activated();
    for call in waiting {
        let answered = tokio::time::timeout(Duration::from_secs(5), call)
            .await
            .expect("answered at the change")
            .unwrap()
            .unwrap();
        assert_eq!(answered.version, now.version + 1);
        assert_eq!(
            answered.wake.map(|wake| wake.kind),
            Some(WakeKind::Activate)
        );
    }
}

/// X11 (client.md 3.8 and 7.2, change 4): every change of the session locks the connection state,
/// since no pull has been applied in the new one (`never`): a sign-in, the same member's again, a
/// 401 that ends the session, a session the device's clock ended, another member's sign-in, an
/// ended account's removal and a sign-out. Its generation is phase 8's new one, and an answer
/// relayed before the change can no longer be reported applied.
#[tokio::test]
async fn every_change_of_the_session_locks_the_connection_state() {
    let h = harness().await;
    let start = h.connection().await;
    h.sign_in(1).await.unwrap();
    let signed_in = h.connection().await;
    assert_eq!(signed_in.why, connection::Why::Never);
    assert!(signed_in.generation > start.generation, "a sign-in");
    // The same member's sign-in again.
    let (before, unspent) = h.unlocked().await;
    h.sign_in_as(2, USER).await.unwrap();
    h.locked_since(&before, unspent, "the same member's sign-in")
        .await;
    // A 401 that ends the session, its token kept for the end check.
    let (before, unspent) = h.unlocked().await;
    Script::queue(&h.script.action, json_answer(401, refused("signed-out")));
    assert!(h.action().await.unwrap().ended);
    h.locked_since(&before, unspent, "a 401").await;
    // A session the device's clock ended, as the status finds it.
    h.sign_in_as(3, USER).await.unwrap();
    let (before, unspent) = h.unlocked().await;
    h.advance(25 * HOUR);
    assert_eq!(
        h.connection().await.why,
        connection::Why::Grace,
        "the grace ended first"
    );
    h.status().await;
    h.locked_since(&before, unspent, "the device's clock").await;
    assert_eq!(h.app.restarts(), 0);
    // The changes that restart the app: each locks the state as it happens.
    for change in [
        "another member's sign-in",
        "an ended account's removal",
        "a sign-out",
    ] {
        let h = harness().await;
        h.sign_in(1).await.unwrap();
        let (before, unspent) = h.unlocked().await;
        match change {
            "another member's sign-in" => {
                assert!(h.sign_in_as(2, OTHER_USER).await.unwrap().restarting);
            }
            "an ended account's removal" => {
                Script::queue(&h.script.action, json_answer(401, refused("account-ended")));
                assert!(h.action().await.unwrap().ended);
            }
            _ => {
                assert!(sign_out_now(&h.app).await.unwrap().restarting);
            }
        }
        assert_eq!(h.app.restarts(), 1, "{change}");
        h.locked_since(&before, unspent, change).await;
    }
}
