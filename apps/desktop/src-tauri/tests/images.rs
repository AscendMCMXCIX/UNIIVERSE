//! The image scheme end to end (src/images and server.rs), against local servers standing in for
//! the build's server, Data Dragon and CommunityDragon (tests/common): what goes out, with which
//! credentials and to where; what is kept, and in which folder; what is refused with no request;
//! and how failures, a 401, the server's version gate (426) and CommunityDragon's refusal (D9)
//! are answered. Synthetic tokens and images only.

mod common;

use std::collections::VecDeque;
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use common::{serve, serve_each, Answer, Mock};
use keyring_core::CredentialStore;
use tauri::http::{header, Method, Request, Response, StatusCode};
use tokio::net::TcpListener;
use tokio::sync::Semaphore;
use uniiverse_desktop::images::route::Origins;
use uniiverse_desktop::images::store::{digest_hex, Key, Written, SESSION_CHARS};
use uniiverse_desktop::images::{Images, Limits, ResponderGuard, Source, APP_ORIGIN, SANDBOX};
use uniiverse_desktop::secure::SessionStore;
use uniiverse_desktop::server::{parse_origin, PictureGate, ServerClient, Timeouts, Upstream};
use uniiverse_desktop::session::{decode, encode, Decoded, Facts, Live, Record, Sessions, Token};
use url::Url;

/// The version the image state is made with. It is not the package's own, so a client that named
/// a version of its own (a constant, or Cargo's) is caught.
const VERSION: &str = "9.8.7-test.1";
/// The build whose session the shell here keeps: the store keeps each build's apart (src/secure.rs).
const IDENTIFIER: &str = "app.uniiverse.desktop";
const TOKEN: &str = "synthetic-session-token-0000000000000000000";
const OTHER_TOKEN: &str = "another-synthetic-session-token-00000000000";
const UUID: &str = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";
const CREST: &str =
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/gold.svg";
const ICON: &str = "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-top.png";
const OTHER_ICON: &str = "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-jungle.png";

/// The Accept each web view sends with an image load (an <img>, a CSS image): WebKitGTK's, as the
/// handler is given it in the release shell on Linux, and Chromium's, which WebView2 sends.
const WEBKIT_IMAGE_ACCEPT: &str =
    "image/webp,video/*;q=0.8,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5";
const CHROMIUM_IMAGE_ACCEPT: &str =
    "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
/// The platform's own, which `Shell::request` sends, as the web view does.
const IMAGE_ACCEPT: &str = if cfg!(windows) {
    CHROMIUM_IMAGE_ACCEPT
} else {
    WEBKIT_IMAGE_ACCEPT
};
/// The Accept each web view sends with a navigation: WebKitGTK's, as the handler is given it, and
/// Chromium's.
const WEBKIT_DOCUMENT_ACCEPT: &str =
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const CHROMIUM_DOCUMENT_ACCEPT: &str = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7";

/// Requests that do not show an image load: a navigation as each web view sends it (WebKitGTK's,
/// as the handler is given it; Chromium's with and without its fetch metadata), a frame's, and
/// requests that show nothing. Each is labelled for the assertion's message.
fn not_image_loads() -> Vec<(&'static str, Vec<(&'static str, &'static str)>)> {
    vec![
        (
            "WebKitGTK's navigation",
            vec![
                ("accept", WEBKIT_DOCUMENT_ACCEPT),
                ("upgrade-insecure-requests", "1"),
            ],
        ),
        (
            "Chromium's navigation",
            vec![
                ("accept", CHROMIUM_DOCUMENT_ACCEPT),
                ("upgrade-insecure-requests", "1"),
            ],
        ),
        (
            "Chromium's navigation with its fetch metadata",
            vec![
                ("accept", CHROMIUM_DOCUMENT_ACCEPT),
                ("upgrade-insecure-requests", "1"),
                ("sec-fetch-dest", "document"),
                ("sec-fetch-mode", "navigate"),
                ("sec-fetch-site", "cross-site"),
                ("sec-fetch-user", "?1"),
            ],
        ),
        (
            "a frame's navigation",
            vec![
                ("accept", CHROMIUM_DOCUMENT_ACCEPT),
                ("sec-fetch-dest", "iframe"),
                ("sec-fetch-mode", "navigate"),
            ],
        ),
        ("no header", vec![]),
        ("an Accept of anything", vec![("accept", "*/*")]),
    ]
}

/// The smallest PNG the shell's sniffing accepts.
fn png() -> Vec<u8> {
    let mut body = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR".to_vec();
    body.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
    body
}

/// A PNG padded with zeros to `len` bytes: still a PNG to the sniffing, and told apart by length.
fn padded(len: usize) -> Vec<u8> {
    let mut body = png();
    body.resize(len, 0);
    body
}

fn svg() -> Vec<u8> {
    b"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>".to_vec()
}

fn item(file: &str) -> String {
    format!("ddragon/cdn/16.22.1/img/item/{file}")
}

/// One of many members' ids, told apart by `i`.
fn member_id(i: usize) -> String {
    format!("3f2a6c1e-9b4d-4e8f-a1b2-{i:012x}")
}

/// The profile picture of the member `member_id(i)`.
fn avatar(i: usize) -> String {
    format!("server/api/avatars/{}?v=1", member_id(i))
}

/// A session's folder name, by the documented formula (src/images/store.rs).
fn session_key(token: &str) -> String {
    digest_hex(
        &[b"uniiverse-image-session", token.as_bytes()],
        SESSION_CHARS,
    )
}

fn limits() -> Limits {
    Limits {
        retry_delays: [Duration::ZERO; 3],
        ..Limits::default()
    }
}

struct Upstreams {
    server: Mock,
    ddragon: Mock,
    cdragon: Mock,
}

async fn upstreams(server: Vec<Answer>, ddragon: Vec<Answer>, cdragon: Vec<Answer>) -> Upstreams {
    Upstreams {
        server: serve(server).await,
        ddragon: serve(ddragon).await,
        cdragon: serve(cdragon).await,
    }
}

impl Upstreams {
    /// Connections each has accepted: the server's, Data Dragon's and CommunityDragon's.
    fn connections(&self) -> (usize, usize, usize) {
        (
            self.server.connections(),
            self.ddragon.connections(),
            self.cdragon.connections(),
        )
    }
}

/// The server client as lib.rs makes it, on `origin`, with the version the image state has and
/// `timeouts`: the app's own (`Timeouts::default()`) unless a test gives its own.
fn server_client(origin: &str, version: &str, timeouts: Timeouts) -> ServerClient {
    ServerClient::new(parse_origin(origin).unwrap(), version, timeouts).unwrap()
}

/// The server client's limits for RC12's image half (RV-N1-R1), as tests/commands.rs's `spaced`:
/// each its own, 600 ms from any other, so that a fetch given another request's limit gives up
/// outside its own window (`gave_up_at`).
fn spaced() -> Timeouts {
    let ms = Duration::from_millis;
    Timeouts {
        image: ms(300),
        branding: ms(900),
        end: ms(1_500),
        sign_in: ms(2_100),
        refresh: ms(2_700),
        action: ms(3_300),
        connect: ms(3_900),
    }
}

/// Asserts that `what`, asked for at `started`, gave up at `limit`: no sooner (less 50 ms for the
/// timer's grain), and less than 400 ms after it, short of every other limit of `spaced`.
#[track_caller]
fn gave_up_at(what: &str, started: Instant, limit: Duration) {
    let took = started.elapsed();
    let window =
        limit.saturating_sub(Duration::from_millis(50))..limit + Duration::from_millis(400);
    assert!(
        window.contains(&took),
        "{what} gave up after {took:?}, its limit {limit:?}"
    );
}

/// The device's time, in milliseconds since the epoch, as the shell's clock reads it.
fn now() -> i64 {
    let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    i64::try_from(since.unwrap().as_millis()).unwrap()
}

/// The drive's protection as the image scheme asks it (`server::PictureGate`), standing in for the
/// shell's (src/commands.rs, `write_gate`): a Memory process, or a Disk process whose reading before
/// each write of a member's picture gives the next of `disk` (false once they run out: a reading
/// that refused or failed). How often it was asked is counted.
struct Gate {
    memory: bool,
    disk: Mutex<VecDeque<bool>>,
    asked: AtomicUsize,
}

impl Gate {
    fn memory() -> Arc<Gate> {
        Arc::new(Gate {
            memory: true,
            disk: Mutex::default(),
            asked: AtomicUsize::new(0),
        })
    }

    fn disk(answers: &[bool]) -> Arc<Gate> {
        Arc::new(Gate {
            memory: false,
            disk: Mutex::new(answers.iter().copied().collect()),
            asked: AtomicUsize::new(0),
        })
    }

    fn asked(&self) -> usize {
        self.asked.load(Ordering::SeqCst)
    }
}

impl PictureGate for Gate {
    /// The record's live token, as an upstream without a gate reads it; the shell's own, which
    /// gives none for a record its status blocks (RV-D-A1), is tested in tests/commands.rs.
    fn live_token<'a>(
        &'a self,
        sessions: &'a Sessions,
    ) -> Pin<Box<dyn Future<Output = uniiverse_desktop::error::Result<Option<Token>>> + Send + 'a>>
    {
        Box::pin(async move {
            let live = sessions.live_token(now()).await?;
            Ok(live.map(|(token, _)| token))
        })
    }

    fn memory_only(&self) -> bool {
        self.memory
    }

    fn disk_write(&self, held: bool) -> Pin<Box<dyn Future<Output = bool> + Send + '_>> {
        assert!(held, "asked only in a process that holds the instance lock");
        self.asked.fetch_add(1, Ordering::SeqCst);
        let answer = self.disk.lock().unwrap().pop_front().unwrap_or(false);
        Box::pin(std::future::ready(answer))
    }
}

/// The shell's side: the image state, the server client, the session record on the mock
/// credential store (as the shell's own thread reads it, and as a test writes it), a cache
/// folder, and the drive's protection, when a test gives one (lib.rs gives the shell's).
struct Shell {
    images: Images,
    server: Option<ServerClient>,
    sessions: Sessions,
    credentials: SessionStore,
    cache: tempfile::TempDir,
    gate: Option<Arc<Gate>>,
}

impl Shell {
    fn new(up: &Upstreams, limits: Limits) -> Shell {
        Shell::with_version(up, limits, VERSION)
    }

    fn with_version(up: &Upstreams, limits: Limits, version: &str) -> Shell {
        Shell::with_client(up, limits, version, Timeouts::default())
    }

    /// The shell, its server client with `timeouts`, as tests/commands.rs's `harness_with` gives its
    /// own (RV-N1-R1).
    fn with_timeouts(up: &Upstreams, limits: Limits, timeouts: Timeouts) -> Shell {
        Shell::with_client(up, limits, VERSION, timeouts)
    }

    fn with_client(up: &Upstreams, limits: Limits, version: &str, timeouts: Timeouts) -> Shell {
        let store: Arc<CredentialStore> = keyring_core::mock::Store::new().unwrap();
        let origins = Origins::new(&up.ddragon.origin, &up.cdragon.origin).unwrap();
        let sessions = SessionStore::new(store.clone(), IDENTIFIER, "127.0.0.1");
        Shell {
            images: Images::with_origins(version, limits, origins),
            server: Some(server_client(&up.server.origin, version, timeouts)),
            sessions: Sessions::start(sessions).unwrap(),
            credentials: SessionStore::new(store, IDENTIFIER, "127.0.0.1"),
            cache: tempfile::tempdir().unwrap(),
            gate: None,
        }
    }

    /// The same, asking `gate` where members' pictures go, as lib.rs asks the shell.
    fn with_gate(self, gate: Arc<Gate>) -> Shell {
        Shell {
            gate: Some(gate),
            ..self
        }
    }

    /// The session record holds a live session with `token`, as after a sign-in.
    fn sign_in(&self, token: &str) {
        let now = now();
        let token = Token::parse(token).unwrap();
        let live = Live::new(
            token,
            UUID,
            now,
            now + 3_600_000,
            30,
            None,
            Facts::default(),
        );
        let record = encode(&Record::Live(live.unwrap())).unwrap();
        self.credentials.record.set(&record).unwrap();
    }

    /// The record is gone, as after a sign-out.
    fn sign_out(&self) {
        self.credentials.record.delete().unwrap();
    }

    /// The live session's token, as stored: one of the test's.
    fn live_token(&self) -> Option<&'static str> {
        let bytes = self.credentials.record.get().unwrap()?;
        let Decoded::Record(Record::Live(live)) = decode(&bytes) else {
            return None;
        };
        [TOKEN, OTHER_TOKEN]
            .into_iter()
            .find(|token| Token::parse(token).as_ref() == Some(live.token()))
    }

    /// A GET of imagecache://localhost/`path` from the main window, kept after its answer.
    async fn get(&self, path: &str) -> (Response<Vec<u8>>, Option<Written>) {
        let address = format!("imagecache://localhost/{path}");
        self.request("main", Method::GET, &address).await
    }

    /// A request from the window labelled `label`, sent as the platform's web view sends an image
    /// load: with its Accept.
    async fn request(
        &self,
        label: &str,
        method: Method,
        address: &str,
    ) -> (Response<Vec<u8>>, Option<Written>) {
        self.request_with(label, method, address, &[("accept", IMAGE_ACCEPT)])
            .await
    }

    /// A request carrying exactly `headers`, kept after its answer.
    async fn request_with(
        &self,
        label: &str,
        method: Method,
        address: &str,
        headers: &[(&str, &str)],
    ) -> (Response<Vec<u8>>, Option<Written>) {
        let mut builder = Request::builder().method(method).uri(address);
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        let request = builder
            .body(Vec::new())
            .unwrap_or_else(|e| panic!("{address}: {e}"));
        let dir = self.cache.path().to_path_buf();
        // What lib.rs gives the scheme: the live session's token, read from the record for each
        // request, and the drive's protection, if the test gives one.
        let gate = self.gate.as_deref().map(|gate| gate as &dyn PictureGate);
        let upstream = (self.server.as_ref()).map(|server| {
            let upstream = Upstream::new(server, Some(&self.sessions), &now);
            match gate {
                Some(gate) => upstream.with_gate(gate),
                None => upstream,
            }
        });
        let (response, pending) = self
            .images
            .serve(upstream, label, &request, move || Some(dir))
            .await;
        (response, pending.keep(gate, true).await)
    }

    fn layout(&self) -> PathBuf {
        self.cache.path().join("image-cache").join("v1")
    }

    /// Every entry kept, public or private.
    fn kept(&self) -> Vec<PathBuf> {
        files(&self.layout())
    }

    fn public(&self) -> Vec<String> {
        names(&self.layout().join("public"))
    }

    /// The entries in `token`'s session folder.
    fn private(&self, token: &str) -> Vec<String> {
        names(&self.layout().join("private").join(session_key(token)))
    }

    /// The session folders of members' pictures.
    fn private_folders(&self) -> Vec<String> {
        let mut found: Vec<String> = fs::read_dir(self.layout().join("private"))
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

    fn trash(&self) -> Vec<PathBuf> {
        files(&self.cache.path().join("image-cache").join("trash"))
    }

    /// The cache folder, as the commands give it.
    fn dir(&self) -> impl FnOnce() -> Option<PathBuf> + Send + 'static {
        let dir = self.cache.path().to_path_buf();
        move || Some(dir)
    }
}

fn files(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                found.extend(files(&path));
            } else {
                found.push(path);
            }
        }
    }
    found.sort();
    found
}

fn names(dir: &Path) -> Vec<String> {
    files(dir)
        .iter()
        .map(|path| path.file_name().unwrap().to_string_lossy().into_owned())
        .collect()
}

/// The file name of the entry fetched from `address` for `source`.
fn entry_name(source: Source, address: &str) -> String {
    format!(
        "{}.img",
        Key::of(source, &Url::parse(address).unwrap()).as_str()
    )
}

/// An empty refusal, as every error is answered: the page's own fallback shows.
#[track_caller]
fn assert_refused(response: &Response<Vec<u8>>, status: StatusCode) {
    assert_eq!(response.status(), status);
    assert!(response.body().is_empty());
    let headers = response.headers();
    assert_eq!(headers[header::CONTENT_LENGTH], "0");
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    assert_eq!(headers[header::CONTENT_SECURITY_POLICY], SANDBOX);
    assert!(headers.get(header::CONTENT_TYPE).is_none());
    assert!(headers.get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
}

/// An image answer of `body`, typed as its bytes, never a document.
#[track_caller]
fn assert_image(response: &Response<Vec<u8>>, body: &[u8], content_type: &str) {
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.body(), body);
    let headers = response.headers();
    assert_eq!(headers[header::CONTENT_TYPE], content_type);
    assert_eq!(headers[header::CONTENT_LENGTH], body.len().to_string());
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[header::CONTENT_SECURITY_POLICY], SANDBOX);
}

fn contains(haystack: &[u8], needle: &str) -> bool {
    haystack
        .windows(needle.len())
        .any(|window| window == needle.as_bytes())
}

async fn wait_until(mut done: impl FnMut() -> bool) {
    for _ in 0..1_000 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out");
}

/// Asks for every path at once, each on its own task, as a page's images load: the answers come
/// back in the order of `paths`.
async fn all_at_once(
    shell: &Arc<Shell>,
    paths: Vec<String>,
) -> Vec<(Response<Vec<u8>>, Option<Written>)> {
    let tasks: Vec<_> = paths
        .into_iter()
        .map(|path| {
            let shell = shell.clone();
            tokio::spawn(async move { shell.get(&path).await })
        })
        .collect();
    let mut answers = Vec::new();
    for task in tasks {
        answers.push(task.await.unwrap());
    }
    answers
}

#[tokio::test]
async fn branding_goes_out_without_credentials_is_kept_and_answered_from_disk_after() {
    let up = upstreams(vec![Answer::new(200, "image/png", png())], vec![], vec![]).await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let (response, written) = shell.get("server/api/branding/logo?v=3").await;
    assert_image(&response, &png(), "image/png");
    assert!(response
        .headers()
        .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        .is_none());
    assert_eq!(written, Some(Written::Stored));
    let sent = up.server.recorded();
    assert_eq!(sent.len(), 1);
    assert_eq!(
        (sent[0].method.as_str(), sent[0].path.as_str()),
        ("GET", "/api/branding/logo?v=3")
    );
    assert_eq!(sent[0].authorization, None);
    assert_eq!(sent[0].header("cookie"), None);
    // Kept with Data Dragon's art, named by its key, and answered from disk after.
    let address = format!("{}/api/branding/logo?v=3", up.server.origin);
    assert_eq!(shell.public(), vec![entry_name(Source::Branding, &address)]);
    let (again, written) = shell.get("server/api/branding/logo?v=3").await;
    assert_image(&again, &png(), "image/png");
    assert_eq!(written, None);
    assert_eq!(up.connections(), (1, 0, 0));
}

#[tokio::test]
async fn a_member_s_picture_goes_out_with_the_bearer_and_is_kept_in_its_session_s_folder() {
    // Declared as WebP, a PNG by its bytes: answered as what the bytes are.
    let up = upstreams(vec![Answer::new(200, "image/webp", png())], vec![], vec![]).await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let path = format!("server/api/avatars/{UUID}?v=1");
    let (response, written) = shell.get(&path).await;
    assert_image(&response, &png(), "image/png");
    assert_eq!(written, Some(Written::Stored));
    let sent = up.server.recorded();
    assert_eq!(sent.len(), 1);
    assert_eq!(
        sent[0].path,
        format!("/api/desktop/images/avatars/{UUID}?v=1")
    );
    assert_eq!(
        sent[0].authorization.as_deref(),
        Some(format!("Bearer {TOKEN}").as_str())
    );
    let address = format!("{}/api/desktop/images/avatars/{UUID}?v=1", up.server.origin);
    assert_eq!(
        shell.private(TOKEN),
        vec![entry_name(Source::Member, &address)]
    );
    assert!(shell.public().is_empty());
    // Answered from its session's folder after.
    let (again, written) = shell.get(&path).await;
    assert_image(&again, &png(), "image/png");
    assert_eq!(written, None);
    assert_eq!(up.connections(), (1, 0, 0));
    // The token is in no file, no path and no answer: only a hash of it names the folder.
    for file in shell.kept() {
        assert!(!contains(&fs::read(&file).unwrap(), TOKEN));
        assert!(!file.to_string_lossy().contains(TOKEN));
    }
    for answer in [&response, &again] {
        assert!(!contains(answer.body(), TOKEN));
        assert!(answer
            .headers()
            .values()
            .all(|value| !contains(value.as_bytes(), TOKEN)));
    }
}

#[tokio::test]
async fn signed_out_a_member_s_picture_is_refused_without_a_request() {
    let up = upstreams(vec![], vec![], vec![]).await;
    let shell = Shell::new(&up, limits());
    for path in [
        format!("server/api/avatars/{UUID}?v=1"),
        format!("server/api/card-banners/{UUID}?v=1"),
    ] {
        let (response, written) = shell.get(&path).await;
        assert_refused(&response, StatusCode::UNAUTHORIZED);
        assert_eq!(written, None);
    }
    assert_eq!(up.connections(), (0, 0, 0));
    assert!(shell.kept().is_empty());
}

#[tokio::test]
async fn a_server_401_refuses_that_session_s_pictures_and_leaves_its_token() {
    let up = upstreams(
        vec![
            Answer::new(200, "image/png", png()),
            Answer::new(401, "application/json", r#"{"error":"Signed out."}"#),
            Answer::new(200, "image/png", padded(64)),
        ],
        vec![],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let avatar = format!("server/api/avatars/{UUID}?v=1");
    let banner = format!("server/api/card-banners/{UUID}?v=1");
    assert_image(&shell.get(&avatar).await.0, &png(), "image/png");
    let (response, written) = shell.get(&banner).await;
    assert_refused(&response, StatusCode::UNAUTHORIZED);
    assert_eq!(written, None);
    // The token is left alone: an image can race a newer sign-in (server.rs).
    assert_eq!(shell.live_token(), Some(TOKEN));
    // That session's pictures: no request goes out, and its folder is not served.
    for path in [&avatar, &banner] {
        assert_refused(&shell.get(path).await.0, StatusCode::UNAUTHORIZED);
    }
    assert_eq!(up.connections(), (2, 0, 0));
    assert_eq!(shell.private(TOKEN).len(), 1, "on disk, but not served");
    // Another session's are asked for, with its own token.
    shell.sign_in(OTHER_TOKEN);
    assert_image(&shell.get(&avatar).await.0, &padded(64), "image/png");
    let sent = up.server.recorded();
    assert_eq!(sent.len(), 3);
    assert_eq!(
        sent[2].authorization.as_deref(),
        Some(format!("Bearer {OTHER_TOKEN}").as_str())
    );
    assert_eq!(shell.private(OTHER_TOKEN).len(), 1);
}

#[tokio::test]
async fn public_lineup_pictures_carry_no_credentials_and_are_never_kept() {
    let up = upstreams(
        vec![
            Answer::new(200, "image/png", png()),
            Answer::new(200, "image/png", png()),
        ],
        vec![],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let path = format!("server/api/public/avatars/{UUID}?v=2");
    for _ in 0..2 {
        let (response, written) = shell.get(&path).await;
        assert_image(&response, &png(), "image/png");
        assert_eq!(written, None);
    }
    let sent = up.server.recorded();
    assert_eq!(sent.len(), 2, "never kept: each request goes out");
    for request in &sent {
        assert_eq!(request.path, format!("/api/public/avatars/{UUID}?v=2"));
        assert_eq!(request.authorization, None);
        assert_eq!(request.header("cookie"), None);
    }
    assert!(shell.kept().is_empty());
}

#[tokio::test]
async fn a_redirect_is_not_followed() {
    let elsewhere = serve(vec![Answer::new(200, "image/png", png())]).await;
    let location = format!("{}/x.png", elsewhere.origin);
    let up = upstreams(
        vec![Answer::new(302, "text/plain", "").header("Location", &location)],
        vec![Answer::new(301, "text/plain", "").header("Location", &location)],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    let (response, written) = shell.get("server/api/branding/background?v=1").await;
    assert_refused(&response, StatusCode::BAD_GATEWAY);
    assert_eq!(written, None);
    let (response, written) = shell.get(&item("3078.png")).await;
    assert_refused(&response, StatusCode::BAD_GATEWAY);
    assert_eq!(written, None);
    assert_eq!(elsewhere.connections(), 0);
    assert_eq!(up.connections(), (1, 1, 0));
    assert!(shell.kept().is_empty());
}

#[tokio::test]
async fn an_oversized_body_is_refused_with_or_without_its_length() {
    const CAP: usize = 4 * 1024 * 1024;
    let up = upstreams(
        vec![],
        vec![
            Answer::new(200, "image/png", padded(CAP + 1)),
            Answer::new(200, "image/png", padded(CAP + 1)).close_delimited(),
            Answer::new(200, "image/png", padded(CAP)).close_delimited(),
        ],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    for file in ["1001.png", "1004.png"] {
        let (response, written) = shell.get(&item(file)).await;
        assert_refused(&response, StatusCode::BAD_GATEWAY);
        assert_eq!(written, None);
    }
    assert!(shell.kept().is_empty());
    // At the cap, a body with no declared length is read whole.
    let (response, written) = shell.get(&item("1006.png")).await;
    assert_image(&response, &padded(CAP), "image/png");
    assert_eq!(written, Some(Written::Stored));
    assert_eq!(shell.public().len(), 1);
}

#[tokio::test]
async fn a_page_is_never_an_image() {
    let page = "<!doctype html><html><body>not an image</body></html>";
    let up = upstreams(
        vec![],
        vec![
            Answer::new(200, "text/html", page),
            Answer::new(200, "image/png", page),
            // SVG is accepted for the branding logo alone.
            Answer::new(200, "image/svg+xml", svg()),
            Answer::untyped(200, png()),
        ],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    for file in ["1001.png", "1004.png", "1006.png", "1011.png"] {
        let (response, written) = shell.get(&item(file)).await;
        assert_refused(&response, StatusCode::BAD_GATEWAY);
        assert_eq!(written, None, "{file}");
    }
    assert!(shell.kept().is_empty());
    assert_eq!(up.connections(), (0, 4, 0));
}

#[tokio::test]
async fn three_failures_close_a_source_until_its_interval_has_passed() {
    let up = upstreams(
        vec![
            Answer::untyped(503, ""),
            Answer::new(200, "image/png", png()),
        ],
        vec![
            Answer::untyped(500, ""),
            Answer::untyped(503, ""),
            Answer::untyped(502, ""),
            Answer::new(200, "image/png", png()),
        ],
        vec![],
    )
    .await;
    let interval = Duration::from_millis(400);
    let shell = Shell::new(
        &up,
        Limits {
            breaker_interval: interval,
            ..limits()
        },
    );
    for file in ["1001.png", "1004.png", "1006.png"] {
        assert_refused(&shell.get(&item(file)).await.0, StatusCode::BAD_GATEWAY);
    }
    // Closed: 503, with no connection.
    assert_refused(
        &shell.get(&item("1011.png")).await.0,
        StatusCode::SERVICE_UNAVAILABLE,
    );
    assert_eq!(up.connections(), (0, 3, 0));
    // Each source has its own: the server's branding still goes out (one failure of its own).
    assert_refused(
        &shell.get("server/api/branding/logo?v=1").await.0,
        StatusCode::BAD_GATEWAY,
    );
    assert_image(
        &shell.get("server/api/branding/logo?v=1").await.0,
        &png(),
        "image/png",
    );
    // Open again after the interval.
    tokio::time::sleep(interval + Duration::from_millis(50)).await;
    let (response, written) = shell.get(&item("1011.png")).await;
    assert_image(&response, &png(), "image/png");
    assert_eq!(written, Some(Written::Stored));
    assert_eq!(up.connections(), (2, 4, 0));
}

#[tokio::test]
async fn a_source_that_cannot_be_reached_is_closed_after_three_tries() {
    // A port that was just free: nothing listens there now.
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let closed = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let up = upstreams(vec![], vec![], vec![]).await;
    let mut shell = Shell::new(&up, limits());
    shell.images = Images::with_origins(
        VERSION,
        limits(),
        Origins::new(&closed, &up.cdragon.origin).unwrap(),
    );
    for file in ["1001.png", "1004.png", "1006.png"] {
        assert_refused(&shell.get(&item(file)).await.0, StatusCode::BAD_GATEWAY);
    }
    // No attempt now: closed.
    assert_refused(
        &shell.get(&item("1011.png")).await.0,
        StatusCode::SERVICE_UNAVAILABLE,
    );
}

#[tokio::test]
async fn two_requests_at_once_for_one_image_send_one_request() {
    let gate = Arc::new(Semaphore::new(0));
    let up = upstreams(
        vec![],
        vec![Answer::new(200, "image/png", png()).gated(gate.clone())],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    let path = item("3078.png");
    let first = shell.get(&path);
    let second = async {
        wait_until(|| up.ddragon.recorded().len() == 1).await;
        shell.get(&path).await
    };
    let release = async {
        wait_until(|| up.ddragon.recorded().len() == 1).await;
        // Time for the second request to reach the first's fetch and wait for it.
        tokio::time::sleep(Duration::from_millis(300)).await;
        gate.add_permits(1);
    };
    let ((a, kept_a), (b, kept_b), ()) = tokio::join!(first, second, release);
    assert_image(&a, &png(), "image/png");
    assert_image(&b, &png(), "image/png");
    assert_eq!(kept_a, Some(Written::Stored));
    assert_eq!(kept_b, None, "the second read the first's entry");
    assert_eq!(up.connections(), (0, 1, 0));
}

/// The shell's upstreams, with `server` or `ddragon` standing in for the one under test and
/// servers that send nothing for the others.
async fn upstreams_with(server: Option<Mock>, ddragon: Option<Mock>) -> Upstreams {
    Upstreams {
        server: match server {
            Some(mock) => mock,
            None => serve(vec![]).await,
        },
        ddragon: match ddragon {
            Some(mock) => mock,
            None => serve(vec![]).await,
        },
        cdragon: serve(vec![]).await,
    }
}

/// A 401 for a member's picture, held until the test lets it go.
fn held_refusal(gate: &Arc<Semaphore>) -> Answer {
    Answer::new(401, "application/json", r#"{"error":"Signed out."}"#).gated(gate.clone())
}

#[tokio::test]
async fn pictures_waiting_for_a_permit_when_their_session_is_refused_never_go_out() {
    let gate = Arc::new(Semaphore::new(0));
    let up = upstreams_with(Some(serve_each(held_refusal(&gate)).await), None).await;
    let shell = Arc::new(Shell::new(&up, limits()));
    shell.sign_in(TOKEN);
    // Twelve pictures at once: four go out (the server's four permits), eight wait for a permit.
    let page = all_at_once(&shell, (0..12).map(avatar).collect());
    let refuse = async {
        wait_until(|| up.server.recorded().len() == 4).await;
        // Time for the other eight to reach the permits and wait there.
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(up.server.recorded().len(), 4, "the permits hold the rest");
        gate.add_permits(12);
    };
    let (answers, ()) = tokio::join!(page, refuse);
    for (response, written) in &answers {
        assert_refused(response, StatusCode::UNAUTHORIZED);
        assert_eq!(*written, None);
    }
    // The four sent before the refusal went out; none of the eight that waited for a permit did.
    assert_eq!(up.server.recorded().len(), 4);
    assert_eq!(up.connections(), (4, 0, 0));
    // The token is left alone, and a later picture of that session is refused with no request.
    assert_eq!(shell.live_token(), Some(TOKEN));
    assert_refused(&shell.get(&avatar(12)).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(up.connections(), (4, 0, 0));
}

#[tokio::test]
async fn requests_waiting_for_a_picture_s_fetch_send_nothing_once_its_session_is_refused() {
    let gate = Arc::new(Semaphore::new(0));
    let up = upstreams_with(Some(serve_each(held_refusal(&gate)).await), None).await;
    let shell = Arc::new(Shell::new(&up, limits()));
    shell.sign_in(TOKEN);
    // Six requests for one picture: one goes out, five wait for its fetch (single flight).
    let page = all_at_once(&shell, vec![avatar(7); 6]);
    let refuse = async {
        wait_until(|| up.server.recorded().len() == 1).await;
        // Time for the other five to reach the first's fetch and wait for it.
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(up.server.recorded().len(), 1, "one fetch at a time");
        gate.add_permits(6);
    };
    let (answers, ()) = tokio::join!(page, refuse);
    for (response, written) in &answers {
        assert_refused(response, StatusCode::UNAUTHORIZED);
        assert_eq!(*written, None);
    }
    assert_eq!(
        up.connections(),
        (1, 0, 0),
        "the five that waited sent nothing"
    );
}

#[tokio::test]
async fn requests_waiting_for_a_permit_when_their_source_closes_never_go_out() {
    // Data Dragon fails every request, each answer held until the test lets it go.
    let gate = Arc::new(Semaphore::new(0));
    let failing = Answer::untyped(503, "").gated(gate.clone());
    let up = upstreams_with(None, Some(serve_each(failing).await)).await;
    // The release interval (30 s): once closed, the source stays closed for the whole test.
    let shell = Arc::new(Shell::new(&up, limits()));
    // Twelve items at once: six go out (Data Dragon's six permits), six wait for a permit.
    let page = all_at_once(
        &shell,
        (0..12)
            .map(|i| item(&format!("{}.png", 2000 + i)))
            .collect(),
    );
    let fail = async {
        wait_until(|| up.ddragon.recorded().len() == 6).await;
        // Time for the other six to reach the permits and wait there.
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(up.ddragon.recorded().len(), 6, "the permits hold the rest");
        // The first two failures each give their permit to a request that waited: it goes out.
        gate.add_permits(1);
        wait_until(|| up.ddragon.recorded().len() == 7).await;
        gate.add_permits(1);
        wait_until(|| up.ddragon.recorded().len() == 8).await;
        // The third closes the source: none of the four still waiting may go out after it.
        gate.add_permits(12);
    };
    let (answers, ()) = tokio::join!(page, fail);
    let mut statuses: Vec<u16> = answers
        .iter()
        .map(|(response, _)| response.status().as_u16())
        .collect();
    statuses.sort_unstable();
    // The eight that went out failed (502); the four that waited are answered 503, unsent.
    assert_eq!(statuses, [vec![502; 8], vec![503; 4]].concat());
    for (response, written) in &answers {
        assert_refused(response, response.status());
        assert_eq!(*written, None);
    }
    assert_eq!(up.connections(), (0, 8, 0));
    // Still closed: a later request is answered 503 with no connection.
    assert_refused(
        &shell.get(&item("3078.png")).await.0,
        StatusCode::SERVICE_UNAVAILABLE,
    );
    assert_eq!(up.connections(), (0, 8, 0));
}

#[tokio::test]
async fn a_picture_waiting_for_a_permit_across_a_sign_in_never_goes_out() {
    let gate = Arc::new(Semaphore::new(0));
    let held = Answer::new(200, "image/png", png()).gated(gate.clone());
    let up = upstreams_with(Some(serve_each(held).await), None).await;
    let shell = Arc::new(Shell::new(&up, limits()));
    shell.sign_in(TOKEN);
    // Four pictures take the server's four permits.
    let page = all_at_once(&shell, (0..4).map(avatar).collect());
    let sign_in = async {
        wait_until(|| up.server.recorded().len() == 4).await;
        // A fifth notes its session as it begins, then reads the disk: that read deletes the
        // damaged entry left in its place, which shows that the fifth has begun.
        let address = format!(
            "{}/api/desktop/images/avatars/{}?v=1",
            up.server.origin,
            member_id(4)
        );
        let damaged = shell
            .layout()
            .join("private")
            .join(session_key(TOKEN))
            .join(entry_name(Source::Member, &address));
        fs::create_dir_all(damaged.parent().unwrap()).unwrap();
        fs::write(&damaged, b"not an entry").unwrap();
        let fifth = tokio::spawn({
            let shell = shell.clone();
            async move { shell.get(&avatar(4)).await }
        });
        wait_until(|| !damaged.exists()).await;
        // Another member signs in while it waits for a permit, as commands.rs signs in.
        shell.sign_in(OTHER_TOKEN);
        assert!(
            shell
                .images
                .signed_in(Some(session_key(OTHER_TOKEN)), shell.dir())
                .await
        );
        gate.add_permits(5);
        fifth.await.unwrap()
    };
    let (answers, (response, written)) = tokio::join!(page, sign_in);
    // The four sent before the sign-in are answered to the page, and not kept.
    for (answer, kept) in &answers {
        assert_image(answer, &png(), "image/png");
        assert_eq!(*kept, Some(Written::Dropped));
    }
    // The fifth goes no further: the session it began in is over. Nothing went out with the new
    // member's token for a picture asked for before the sign-in.
    assert_refused(&response, StatusCode::UNAUTHORIZED);
    assert_eq!(written, None);
    let sent = up.server.recorded();
    assert_eq!(sent.len(), 4);
    for request in &sent {
        assert_eq!(
            request.authorization.as_deref(),
            Some(format!("Bearer {TOKEN}").as_str())
        );
    }
    assert!(shell.private_folders().is_empty());
}

#[tokio::test]
async fn an_unversioned_image_is_fetched_again_after_its_age_and_served_stale_if_that_fails() {
    let up = upstreams(
        vec![],
        vec![
            Answer::new(200, "image/png", png()),
            Answer::untyped(500, ""),
            Answer::new(200, "image/png", padded(48)),
            Answer::untyped(500, ""),
            Answer::untyped(500, ""),
            Answer::untyped(500, ""),
            Answer::new(200, "image/png", padded(40)),
        ],
        vec![],
    )
    .await;
    // An age of zero: an unversioned entry is past it at once.
    let shell = Shell::new(
        &up,
        Limits {
            refresh_age: Duration::ZERO,
            ..limits()
        },
    );
    let tile = "ddragon/cdn/img/champion/tiles/Aatrox_0.jpg";
    let (response, written) = shell.get(tile).await;
    assert_image(&response, &png(), "image/png");
    assert_eq!(written, Some(Written::Stored));
    // Past its age: asked again; the answer fails, so the copy on disk is answered.
    let (response, written) = shell.get(tile).await;
    assert_image(&response, &png(), "image/png");
    assert_eq!(written, None);
    // Asked again, and replaced.
    let (response, written) = shell.get(tile).await;
    assert_image(&response, &padded(48), "image/png");
    assert_eq!(written, Some(Written::Stored));
    // Three failures: the stale copy each time, then the source closes and the copy is answered
    // with no request.
    for _ in 0..4 {
        assert_image(&shell.get(tile).await.0, &padded(48), "image/png");
    }
    assert_eq!(up.connections(), (0, 6, 0));
    // A versioned image is never asked for again, whatever the age.
    let fresh = Shell::new(
        &up,
        Limits {
            refresh_age: Duration::ZERO,
            ..limits()
        },
    );
    assert_image(
        &fresh.get(&item("3078.png")).await.0,
        &padded(40),
        "image/png",
    );
    assert_image(
        &fresh.get(&item("3078.png")).await.0,
        &padded(40),
        "image/png",
    );
    assert_eq!(up.connections(), (0, 7, 0));
}

#[tokio::test]
async fn refused_requests_open_no_connection() {
    let up = upstreams(vec![], vec![], vec![]).await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let art = "imagecache://localhost/ddragon/cdn/16.22.1/img/item/3078.png";
    let avatar = format!("imagecache://localhost/server/api/avatars/{UUID}?v=1");
    // Another window: 403.
    for label in ["settings", "", "Main"] {
        for address in [art, avatar.as_str()] {
            let (response, _) = shell.request(label, Method::GET, address).await;
            assert_refused(&response, StatusCode::FORBIDDEN);
        }
    }
    // Another method: 405.
    for method in [
        Method::POST,
        Method::HEAD,
        Method::PUT,
        Method::DELETE,
        Method::OPTIONS,
    ] {
        let (response, _) = shell.request("main", method, art).await;
        assert_refused(&response, StatusCode::METHOD_NOT_ALLOWED);
    }
    // Another authority, or a path the allowlist does not parse: 404.
    for address in [
        "imagecache://evil.example/ddragon/cdn/16.22.1/img/item/3078.png".to_owned(),
        "imagecache://localhost:8080/ddragon/cdn/16.22.1/img/item/3078.png".into(),
        "imagecache://user@localhost/ddragon/cdn/16.22.1/img/item/3078.png".into(),
        "https://imagecache.localhost/ddragon/cdn/16.22.1/img/item/3078.png".into(),
        "imagecache://localhost/ddragon/cdn/16.22.1/img/item/../../../../x.png".into(),
        "imagecache://localhost/ddragon/cdn/16.22.1/img/item/%2e%2e%2fx.png".into(),
        "imagecache://localhost/ddragon/cdn/16.22.1/img/item/3078.png?v=1".into(),
        "imagecache://localhost/server/api/avatars/not-a-uuid?v=1".into(),
        format!("imagecache://localhost/server/api/avatars/{UUID}"),
        "imagecache://localhost/server/api/admin/users".into(),
        format!("imagecache://localhost/server/api/desktop/images/avatars/{UUID}?v=1"),
        "imagecache://localhost/cdragon/latest/plugins/rcp-be-lol-game-data/global/default/v1/perks.json"
            .into(),
        "imagecache://localhost/elsewhere/x.png".into(),
        "imagecache://localhost/".into(),
    ] {
        let (response, written) = shell.request("main", Method::GET, &address).await;
        assert_refused(&response, StatusCode::NOT_FOUND);
        assert_eq!(written, None);
    }
    assert_eq!(up.connections(), (0, 0, 0));
    assert!(shell.kept().is_empty());
}

/// M1-EXIT-1: in WebView2 a navigation to an image address reaches the handler (wry's filter
/// takes every resource context, documents included), and the navigation policy's cancel does not
/// stop it. The handler refuses it itself, before it reads the address: for a member's picture the
/// fetch would carry the session's bearer.
#[tokio::test]
async fn a_navigation_to_a_server_image_address_is_refused_and_the_server_is_never_asked() {
    let pictures = (0..12)
        .map(|_| Answer::new(200, "image/png", png()))
        .collect();
    let up = upstreams(pictures, vec![], vec![]).await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let mut answers = Vec::new();
    for path in [
        format!("server/api/avatars/{UUID}?v=1"),
        "server/api/branding/logo-static?v=1".to_owned(),
    ] {
        let address = format!("imagecache://localhost/{path}");
        for (shape, headers) in not_image_loads() {
            let answer = shell
                .request_with("main", Method::GET, &address, &headers)
                .await;
            answers.push((shape, answer));
        }
    }
    let sent = up.server.recorded();
    assert!(
        sent.is_empty(),
        "the server was asked {} time(s), {} with the session's bearer",
        sent.len(),
        sent.iter().filter(|r| r.authorization.is_some()).count()
    );
    assert_eq!(up.connections(), (0, 0, 0));
    for (shape, (response, written)) in answers {
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{shape}");
        assert_refused(&response, StatusCode::FORBIDDEN);
        assert_eq!(written, None, "{shape}");
    }
    assert!(shell.kept().is_empty());
    assert!(shell.private_folders().is_empty());
}

/// M1-EXIT-1, for Data Dragon: a navigation to its art is refused with nothing sent.
#[tokio::test]
async fn a_navigation_to_a_data_dragon_address_is_refused_with_no_network() {
    let art = (0..6)
        .map(|_| Answer::new(200, "image/png", png()))
        .collect();
    let up = upstreams(vec![], art, vec![]).await;
    let shell = Shell::new(&up, limits());
    let address = format!("imagecache://localhost/{}", item("3078.png"));
    let mut answers = Vec::new();
    for (shape, headers) in not_image_loads() {
        let answer = shell
            .request_with("main", Method::GET, &address, &headers)
            .await;
        answers.push((shape, answer));
    }
    assert_eq!(
        up.connections(),
        (0, 0, 0),
        "Data Dragon was asked {} time(s)",
        up.ddragon.recorded().len()
    );
    for (shape, (response, written)) in answers {
        assert_eq!(response.status(), StatusCode::FORBIDDEN, "{shape}");
        assert_refused(&response, StatusCode::FORBIDDEN);
        assert_eq!(written, None, "{shape}");
    }
    assert!(shell.kept().is_empty());
}

/// M1-EXIT-1's other side: an image load is still answered, as each web view sends it, with or
/// without the fetch metadata a later engine may add (an <img>'s no-cors, a crossOrigin image's
/// cors).
#[tokio::test]
async fn an_image_load_as_each_web_view_sends_it_is_still_served() {
    let shapes: [(&str, Vec<(&str, &str)>); 5] = [
        ("WebKitGTK's", vec![("accept", WEBKIT_IMAGE_ACCEPT)]),
        ("Chromium's", vec![("accept", CHROMIUM_IMAGE_ACCEPT)]),
        (
            "Chromium's with its fetch metadata",
            vec![
                ("accept", CHROMIUM_IMAGE_ACCEPT),
                ("sec-fetch-dest", "image"),
                ("sec-fetch-mode", "no-cors"),
                ("sec-fetch-site", "cross-site"),
            ],
        ),
        (
            "a crossOrigin image's",
            vec![
                ("accept", CHROMIUM_IMAGE_ACCEPT),
                ("sec-fetch-dest", "image"),
                ("sec-fetch-mode", "cors"),
            ],
        ),
        (
            "the fetch metadata alone",
            vec![("sec-fetch-dest", "image"), ("sec-fetch-mode", "no-cors")],
        ),
    ];
    let pictures = || {
        (0..5)
            .map(|_| Answer::new(200, "image/png", png()))
            .collect()
    };
    let up = upstreams(pictures(), pictures(), vec![]).await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    for (i, (shape, headers)) in shapes.iter().enumerate() {
        for path in [avatar(i), item(&format!("{i}.png"))] {
            let address = format!("imagecache://localhost/{path}");
            let (response, written) = shell
                .request_with("main", Method::GET, &address, headers)
                .await;
            assert_eq!(response.status(), StatusCode::OK, "{shape}: {path}");
            assert_image(&response, &png(), "image/png");
            assert_eq!(written, Some(Written::Stored), "{shape}: {path}");
        }
    }
    assert_eq!(up.connections(), (5, 5, 0));
    let bearer = format!("Bearer {TOKEN}");
    let sent = up.server.recorded();
    assert_eq!(sent.len(), 5);
    assert!(sent
        .iter()
        .all(|r| r.authorization.as_deref() == Some(bearer.as_str())));
    assert_eq!(shell.private(TOKEN).len(), 5);
}

#[tokio::test]
async fn the_server_s_version_gate_is_answered_502_and_refuses_nothing() {
    let gate = || Answer::new(426, "application/json", r#"{"error":"Update required."}"#);
    let up = upstreams(
        vec![
            gate(),
            Answer::new(200, "image/png", png()),
            gate(),
            gate(),
            gate(),
            Answer::new(200, "image/png", png()),
        ],
        vec![],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let avatar = format!("server/api/avatars/{UUID}?v=1");
    let (response, written) = shell.get(&avatar).await;
    assert_refused(&response, StatusCode::BAD_GATEWAY);
    assert_eq!(written, None);
    // Not a 401: the token stays, and nothing is kept.
    assert_eq!(shell.live_token(), Some(TOKEN));
    assert!(shell.kept().is_empty());
    // The session is not refused and the answer not remembered: the next request asks again.
    let (response, written) = shell.get(&avatar).await;
    assert_image(&response, &png(), "image/png");
    assert_eq!(written, Some(Written::Stored));
    // Nor is it a failure: three in a row do not close the source.
    for _ in 0..3 {
        assert_refused(
            &shell.get("server/api/branding/logo?v=1").await.0,
            StatusCode::BAD_GATEWAY,
        );
    }
    assert_image(
        &shell.get("server/api/branding/logo?v=1").await.0,
        &png(),
        "image/png",
    );
    assert_eq!(up.connections(), (6, 0, 0));
}

#[tokio::test]
async fn community_dragon_s_files_are_refused_with_nothing_fetched_while_its_cap_is_zero() {
    let up = upstreams(
        vec![],
        vec![],
        vec![
            Answer::new(200, "image/svg+xml", svg()),
            Answer::new(200, "image/png", png()),
        ],
    )
    .await;
    // The release limits: D9's cap is zero.
    let shell = Shell::new(&up, Limits::default());
    shell.sign_in(TOKEN);
    for path in [CREST, ICON] {
        let (response, written) = shell.get(&format!("cdragon/{path}")).await;
        assert_refused(&response, StatusCode::NOT_FOUND);
        assert_eq!(written, None);
    }
    assert_eq!(up.connections(), (0, 0, 0));
    assert!(shell.kept().is_empty());
}

#[tokio::test]
async fn with_d9_s_cap_lifted_community_dragon_s_files_come_without_credentials() {
    // The cap option A sets, given here as tests may: 64 KiB a file.
    const LIFTED: usize = 64 * 1024;
    let up = upstreams(
        vec![],
        vec![],
        vec![
            Answer::new(200, "image/svg+xml", svg()),
            Answer::new(200, "image/png", padded(LIFTED)),
            Answer::new(200, "image/png", padded(LIFTED + 1)).close_delimited(),
        ],
    )
    .await;
    let shell = Shell::new(
        &up,
        Limits {
            community_dragon_cap: LIFTED,
            ..limits()
        },
    );
    shell.sign_in(TOKEN);
    let (crest, written) = shell.get(&format!("cdragon/{CREST}")).await;
    assert_image(&crest, &svg(), "image/svg+xml");
    // The app's own origin may read it: the web draws role icons as CSS masks, which need CORS.
    assert_eq!(
        crest.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
        APP_ORIGIN
    );
    assert_eq!(written, Some(Written::Stored));
    let (icon, written) = shell.get(&format!("cdragon/{ICON}")).await;
    assert_image(&icon, &padded(LIFTED), "image/png");
    assert_eq!(
        icon.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
        APP_ORIGIN
    );
    assert_eq!(written, Some(Written::Stored));
    let sent = up.cdragon.recorded();
    assert_eq!(sent[0].path, format!("/{CREST}"));
    assert_eq!(sent[1].path, format!("/{ICON}"));
    for request in &sent {
        assert_eq!(request.authorization, None);
        assert_eq!(request.header("cookie"), None);
        assert_eq!(
            request.user_agent.as_deref(),
            Some(format!("UNIIVERSE-Desktop/{VERSION}").as_str())
        );
        assert!(request
            .headers
            .iter()
            .all(|(_, value)| !value.contains(TOKEN)));
    }
    // Kept with Data Dragon's art, and answered from disk after.
    assert_eq!(shell.public().len(), 2);
    assert_image(
        &shell.get(&format!("cdragon/{CREST}")).await.0,
        &svg(),
        "image/svg+xml",
    );
    // Its cap holds.
    assert_refused(
        &shell.get(&format!("cdragon/{OTHER_ICON}")).await.0,
        StatusCode::BAD_GATEWAY,
    );
    assert_eq!(up.connections(), (0, 0, 3));
}

#[tokio::test]
async fn data_dragon_is_asked_with_the_given_version_and_no_credential() {
    let up = upstreams(vec![], vec![Answer::new(200, "image/png", png())], vec![]).await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let art = "ddragon/cdn/16.22.1/img/champion/Aatrox.png";
    let (response, written) = shell.get(art).await;
    assert_image(&response, &png(), "image/png");
    assert!(response
        .headers()
        .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
        .is_none());
    assert_eq!(written, Some(Written::Stored));
    let sent = up.ddragon.recorded();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].path, "/cdn/16.22.1/img/champion/Aatrox.png");
    assert_eq!(
        sent[0].user_agent.as_deref(),
        Some("UNIIVERSE-Desktop/9.8.7-test.1")
    );
    assert_eq!(sent[0].authorization, None);
    assert_eq!(sent[0].header("cookie"), None);
    assert_eq!(sent[0].header("referer"), None);
    assert!(sent[0]
        .headers
        .iter()
        .all(|(_, value)| !value.contains(TOKEN)));
    // Another version, another agent: no constant passes both (K11).
    let up = upstreams(vec![], vec![Answer::new(200, "image/png", png())], vec![]).await;
    let shell = Shell::with_version(&up, limits(), "2.1.0");
    assert_image(&shell.get(art).await.0, &png(), "image/png");
    assert_eq!(
        up.ddragon.recorded()[0].user_agent.as_deref(),
        Some("UNIIVERSE-Desktop/2.1.0")
    );
}

#[tokio::test]
async fn past_its_deadline_a_request_is_answered_504() {
    let late = || Answer::new(200, "image/png", png()).delayed(Duration::from_secs(3));
    let up = upstreams(vec![late()], vec![late()], vec![]).await;
    let shell = Shell::new(
        &up,
        Limits {
            deadline: Duration::from_millis(300),
            branding_deadline: Duration::from_millis(700),
            ..limits()
        },
    );
    let started = Instant::now();
    let (response, written) = shell.get(&item("3078.png")).await;
    assert_refused(&response, StatusCode::GATEWAY_TIMEOUT);
    assert_eq!(written, None);
    assert!(started.elapsed() < Duration::from_secs(2));
    // The branding has a deadline of its own.
    let started = Instant::now();
    let (response, _) = shell.get("server/api/branding/logo?v=1").await;
    assert_refused(&response, StatusCode::GATEWAY_TIMEOUT);
    let took = started.elapsed();
    assert!(
        took >= Duration::from_millis(700) && took < Duration::from_secs(2),
        "{took:?}"
    );
    assert!(shell.kept().is_empty());
}

/// RC12's image half (RV-N1-R1): a member's picture and a public lineup's give up at the image's
/// limit, and the branding at its own, each well before the image scheme's deadlines; the server
/// answers each only after 5 s. Answered 504, and nothing kept.
#[tokio::test]
async fn rc12_each_server_image_gives_up_at_its_own_limit() {
    let late = Answer::new(200, "image/png", png()).delayed(Duration::from_secs(5));
    let up = upstreams_with(Some(serve_each(late).await), None).await;
    let timeouts = spaced();
    let deadlines = Limits {
        deadline: Duration::from_secs(2),
        branding_deadline: Duration::from_secs(3),
        ..limits()
    };
    let shell = Shell::with_timeouts(&up, deadlines, timeouts);
    shell.sign_in(TOKEN);
    let asked = [
        (
            "a member's picture",
            format!("server/api/avatars/{UUID}?v=1"),
            timeouts.image,
        ),
        (
            "a public lineup's picture",
            format!("server/api/public/avatars/{UUID}?v=1"),
            timeouts.image,
        ),
        (
            "the branding",
            "server/api/branding/logo?v=1".to_owned(),
            timeouts.branding,
        ),
    ];
    for (what, path, limit) in &asked {
        let started = Instant::now();
        let (response, written) = shell.get(path).await;
        gave_up_at(what, started, *limit);
        assert_refused(&response, StatusCode::GATEWAY_TIMEOUT);
        assert_eq!(written, None, "{what}");
    }
    // Each went out once, the member's picture alone with the session's bearer.
    let sent = up.server.recorded();
    assert_eq!(sent.len(), 3);
    assert_eq!(
        sent[0].authorization.as_deref(),
        Some(format!("Bearer {TOKEN}").as_str())
    );
    assert!(sent[1..].iter().all(|r| r.authorization.is_none()));
    assert!(shell.kept().is_empty());
}

#[tokio::test]
async fn a_miss_is_remembered_for_its_age_but_never_a_public_lineup_s() {
    let up = upstreams(
        vec![Answer::untyped(404, ""), Answer::untyped(404, "")],
        vec![
            Answer::untyped(404, ""),
            Answer::new(200, "text/html", "<html></html>"),
            Answer::new(200, "image/png", png()),
        ],
        vec![],
    )
    .await;
    let age = Duration::from_millis(400);
    let shell = Shell::new(
        &up,
        Limits {
            miss_age: age,
            ..limits()
        },
    );
    let missing = item("9999.png");
    let page = item("9998.png");
    assert_refused(&shell.get(&missing).await.0, StatusCode::NOT_FOUND);
    assert_refused(&shell.get(&page).await.0, StatusCode::BAD_GATEWAY);
    // Remembered: answered again with no request.
    assert_refused(&shell.get(&missing).await.0, StatusCode::NOT_FOUND);
    assert_refused(&shell.get(&page).await.0, StatusCode::BAD_GATEWAY);
    assert_eq!(up.connections(), (0, 2, 0));
    // A public lineup's is asked for each time.
    let lineup = format!("server/api/public/card-banners/{UUID}?v=1");
    assert_refused(&shell.get(&lineup).await.0, StatusCode::NOT_FOUND);
    assert_refused(&shell.get(&lineup).await.0, StatusCode::NOT_FOUND);
    assert_eq!(up.connections(), (2, 2, 0));
    // Past its age, asked again.
    tokio::time::sleep(age + Duration::from_millis(50)).await;
    assert_image(&shell.get(&missing).await.0, &png(), "image/png");
    assert_eq!(up.connections(), (2, 3, 0));
}

#[tokio::test]
async fn a_server_error_is_answered_502_and_nothing_is_kept() {
    let up = upstreams(
        vec![Answer::untyped(500, ""), Answer::untyped(503, "")],
        vec![],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let (response, written) = shell.get(&format!("server/api/avatars/{UUID}?v=1")).await;
    assert_refused(&response, StatusCode::BAD_GATEWAY);
    assert_eq!(written, None);
    let (response, written) = shell.get("server/api/branding/logo?v=1").await;
    assert_refused(&response, StatusCode::BAD_GATEWAY);
    assert_eq!(written, None);
    assert_eq!(shell.live_token(), Some(TOKEN));
    assert!(shell.kept().is_empty());
}

#[tokio::test]
async fn without_a_server_client_the_server_s_images_are_503_and_data_dragon_s_still_load() {
    let up = upstreams(vec![], vec![Answer::new(200, "image/png", png())], vec![]).await;
    let mut shell = Shell::new(&up, limits());
    shell.server = None;
    for path in [
        format!("server/api/avatars/{UUID}?v=1"),
        "server/api/branding/logo?v=1".into(),
        format!("server/api/public/avatars/{UUID}?v=1"),
    ] {
        assert_refused(&shell.get(&path).await.0, StatusCode::SERVICE_UNAVAILABLE);
    }
    assert_image(&shell.get(&item("3078.png")).await.0, &png(), "image/png");
    assert_eq!(up.connections(), (0, 1, 0));
}

#[test]
fn a_responder_dropped_unanswered_answers_an_empty_500() {
    let answers = Arc::new(Mutex::new(Vec::new()));
    let seen = answers.clone();
    drop(ResponderGuard::new(Box::new(move |response| {
        seen.lock().unwrap().push(response)
    })));
    let answers = answers.lock().unwrap();
    assert_eq!(answers.len(), 1);
    assert_refused(&answers[0], StatusCode::INTERNAL_SERVER_ERROR);
}

#[tokio::test]
async fn a_sign_in_moves_every_other_session_s_pictures_out_and_deletes_them() {
    let up = upstreams(
        vec![
            Answer::new(200, "image/png", png()),
            Answer::new(200, "image/png", padded(64)),
        ],
        vec![Answer::new(200, "image/png", png())],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    let avatar = format!("server/api/avatars/{UUID}?v=1");
    shell.sign_in(TOKEN);
    assert_image(&shell.get(&avatar).await.0, &png(), "image/png");
    assert_image(&shell.get(&item("3078.png")).await.0, &png(), "image/png");
    shell.sign_in(OTHER_TOKEN);
    assert_image(&shell.get(&avatar).await.0, &padded(64), "image/png");
    let mut both = vec![session_key(TOKEN), session_key(OTHER_TOKEN)];
    both.sort();
    assert_eq!(shell.private_folders(), both);
    assert!(
        shell
            .images
            .signed_in(Some(session_key(OTHER_TOKEN)), shell.dir())
            .await
    );
    // The new session's folder alone is left; the others are out at once, and deleted.
    assert_eq!(shell.private_folders(), vec![session_key(OTHER_TOKEN)]);
    wait_until(|| shell.trash().is_empty()).await;
    // Data Dragon's art stays, and the new session's pictures are still answered from disk.
    assert_eq!(shell.public().len(), 1);
    assert_image(&shell.get(&avatar).await.0, &padded(64), "image/png");
    assert_eq!(up.connections(), (2, 1, 0));
}

#[tokio::test]
async fn a_sign_out_moves_every_session_s_pictures_out_and_deletes_them() {
    let up = upstreams(
        vec![
            Answer::new(200, "image/png", png()),
            Answer::new(200, "image/png", png()),
        ],
        vec![Answer::new(200, "image/png", png())],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    let avatar = format!("server/api/avatars/{UUID}?v=1");
    for token in [TOKEN, OTHER_TOKEN] {
        shell.sign_in(token);
        assert_image(&shell.get(&avatar).await.0, &png(), "image/png");
    }
    assert_image(&shell.get(&item("3078.png")).await.0, &png(), "image/png");
    assert_eq!(shell.private_folders().len(), 2);
    shell.sign_out();
    assert!(shell.images.signed_out(shell.dir()).await);
    // v1/private is empty when the sign-out answers; trash is emptied after.
    assert!(shell.private_folders().is_empty());
    wait_until(|| shell.trash().is_empty()).await;
    assert_eq!(shell.public().len(), 1, "Data Dragon's art stays");
    // Signed out: no picture, and no request.
    assert_refused(&shell.get(&avatar).await.0, StatusCode::UNAUTHORIZED);
    assert_eq!(up.connections(), (2, 1, 0));
}

#[tokio::test]
async fn a_picture_fetched_across_a_sign_out_is_not_kept() {
    let gate = Arc::new(Semaphore::new(0));
    let up = upstreams(
        vec![Answer::new(200, "image/png", png()).gated(gate.clone())],
        vec![],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let avatar = format!("server/api/avatars/{UUID}?v=1");
    let fetch = shell.get(&avatar);
    let sign_out = async {
        wait_until(|| up.server.recorded().len() == 1).await;
        shell.sign_out();
        assert!(shell.images.signed_out(shell.dir()).await);
        gate.add_permits(1);
    };
    let ((response, written), ()) = tokio::join!(fetch, sign_out);
    // Answered to the page that asked, but not kept: the sign-out came between.
    assert_image(&response, &png(), "image/png");
    assert_eq!(written, Some(Written::Dropped));
    assert!(shell.private_folders().is_empty());
    assert!(shell.kept().is_empty());
}

#[tokio::test]
async fn a_sign_in_whose_session_cannot_be_read_back_keeps_no_folder() {
    let up = upstreams(vec![Answer::new(200, "image/png", png())], vec![], vec![]).await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let avatar = format!("server/api/avatars/{UUID}?v=1");
    assert_image(&shell.get(&avatar).await.0, &png(), "image/png");
    assert!(shell.images.signed_in(None, shell.dir()).await);
    assert!(shell.private_folders().is_empty());
}

#[tokio::test]
async fn a_sign_out_finds_the_folders_an_earlier_run_left() {
    let up = upstreams(vec![], vec![], vec![]).await;
    let shell = Shell::new(&up, limits());
    // A session folder from an earlier run, before this run's first image.
    let folder = shell.layout().join("private").join(session_key(TOKEN));
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join(format!("{}.img", "a".repeat(40))), png()).unwrap();
    assert!(shell.images.signed_out(shell.dir()).await);
    assert!(!folder.exists());
    assert!(shell.private_folders().is_empty());
    wait_until(|| shell.trash().is_empty()).await;
}

/// RC17 (PLAN-phase8.md K10): what the web view sends with an image load stays with it. A member's
/// picture, the team's branding, a public lineup's picture and Data Dragon's art each go out with
/// none of the web view's own headers: its Origin, its Referer, its cookies or its fetch metadata.
#[tokio::test]
async fn rc17_an_image_fetch_carries_none_of_the_web_view_s_headers() {
    let up = upstreams(
        (0..3)
            .map(|_| Answer::new(200, "image/png", png()))
            .collect(),
        vec![Answer::new(200, "image/png", png())],
        vec![],
    )
    .await;
    let shell = Shell::new(&up, limits());
    shell.sign_in(TOKEN);
    let referer = format!("{APP_ORIGIN}/team");
    let web_view = [
        ("accept", CHROMIUM_IMAGE_ACCEPT),
        ("origin", APP_ORIGIN),
        ("referer", referer.as_str()),
        ("cookie", "web-view-cookie=1"),
        ("sec-fetch-dest", "image"),
        ("sec-fetch-mode", "no-cors"),
        ("sec-fetch-site", "cross-site"),
        ("sec-ch-ua-platform", "\"Windows\""),
    ];
    for path in [
        format!("server/api/avatars/{UUID}?v=1"),
        "server/api/branding/logo?v=1".to_owned(),
        format!("server/api/public/avatars/{UUID}?v=1"),
        item("3078.png"),
    ] {
        let address = format!("imagecache://localhost/{path}");
        let (response, _) = shell
            .request_with("main", Method::GET, &address, &web_view)
            .await;
        assert_image(&response, &png(), "image/png");
    }
    let sent: Vec<_> = (up.server.recorded().into_iter())
        .chain(up.ddragon.recorded())
        .collect();
    assert_eq!(sent.len(), 4);
    for request in &sent {
        for (name, value) in &request.headers {
            let web_view_s = ["origin", "referer", "cookie"].contains(&name.as_str())
                || name.starts_with("sec-");
            assert!(!web_view_s, "{}: {name}", request.path);
            assert!(!value.contains("tauri") && !value.contains("web-view-cookie"));
        }
    }
    // The member's picture carries the session's bearer; nothing else carries any credential.
    assert_eq!(
        sent[0].authorization.as_deref(),
        Some(format!("Bearer {TOKEN}").as_str())
    );
    assert!(sent[1..]
        .iter()
        .all(|request| request.authorization.is_none()));
}

/// 8ab (encryption-gate.md §3.6): in a Memory process a member's picture is fetched, answered and
/// kept in the memory partition, and nothing of it reaches the disk: no file in its session's
/// folder, none in the temporary folder, and a picture an earlier Disk run left there is not read.
/// In a Disk process a picture whose write the drive's protection refuses (after `changed`, or a
/// reading that failed) goes to memory too; one it allows goes to the disk. Art stays on the disk.
#[tokio::test]
async fn no_member_file_in_memory() {
    let up = upstreams(
        vec![
            Answer::new(200, "image/png", png()),
            Answer::new(200, "image/png", padded(64)),
            Answer::new(200, "image/png", padded(96)),
        ],
        vec![Answer::new(200, "image/png", png())],
        vec![],
    )
    .await;
    let gate = Gate::memory();
    let shell = Shell::new(&up, limits()).with_gate(gate.clone());
    shell.sign_in(TOKEN);
    // A picture of this session that an earlier Disk run left on the disk.
    let left = shell.layout().join("private").join(session_key(TOKEN));
    fs::create_dir_all(&left).unwrap();
    let address = format!(
        "{}/api/desktop/images/avatars/{}?v=1",
        up.server.origin,
        member_id(2)
    );
    fs::write(left.join(entry_name(Source::Member, &address)), padded(32)).unwrap();
    let (response, written) = shell.get(&avatar(1)).await;
    assert_image(&response, &png(), "image/png");
    assert_eq!(written, Some(Written::InMemory));
    // Answered from memory after, with no request and no disk.
    let (again, written) = shell.get(&avatar(1)).await;
    assert_image(&again, &png(), "image/png");
    assert_eq!(written, None);
    // The earlier run's file is not read: the picture is fetched, and kept in memory.
    let (fetched, written) = shell.get(&avatar(2)).await;
    assert_image(&fetched, &padded(64), "image/png");
    assert_eq!(written, Some(Written::InMemory));
    assert_eq!(up.server.recorded().len(), 2);
    // Art: on the disk as ever.
    let (_, written) = shell.get(&item("1001.png")).await;
    assert_eq!(written, Some(Written::Stored));
    assert_eq!(shell.public().len(), 1);
    // Nothing of a member's on the disk but the earlier run's file; nothing in the temporary folder.
    assert_eq!(files(&shell.layout().join("private")).len(), 1);
    assert!(files(&shell.cache.path().join("image-cache").join("tmp")).is_empty());
    assert_eq!(gate.asked(), 0, "a Memory process never asks the drive");
    assert_eq!(shell.images.memory().len(), 2);
    // A sign-out empties the partition.
    assert!(shell.images.signed_out(shell.dir()).await);
    assert!(shell.images.memory().is_empty());
    // A Disk process: the first write refused (memory), the second allowed (disk).
    let up = upstreams(
        vec![
            Answer::new(200, "image/png", png()),
            Answer::new(200, "image/png", padded(64)),
        ],
        vec![],
        vec![],
    )
    .await;
    let gate = Gate::disk(&[false, true]);
    let shell = Shell::new(&up, limits()).with_gate(gate.clone());
    shell.sign_in(TOKEN);
    let (_, written) = shell.get(&avatar(1)).await;
    assert_eq!(written, Some(Written::InMemory));
    assert!(shell.private(TOKEN).is_empty());
    let (_, written) = shell.get(&avatar(2)).await;
    assert_eq!(written, Some(Written::Stored));
    assert_eq!(shell.private(TOKEN).len(), 1);
    assert_eq!(gate.asked(), 2);
    // The one in memory is answered from memory, the other from the disk: nothing is fetched.
    let (_, written) = shell.get(&avatar(1)).await;
    assert_eq!(written, None);
    let (_, written) = shell.get(&avatar(2)).await;
    assert_eq!(written, None);
    assert_eq!(up.server.recorded().len(), 2);
    assert!(files(&shell.cache.path().join("image-cache").join("tmp")).is_empty());
}
