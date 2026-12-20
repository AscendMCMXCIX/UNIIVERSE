//! Requests from the desktop to the UNIIVERSE server (docs/2.0/decisions/0006-desktop-auth.md).
//!
//! The web view never holds the session token and never talks to the server itself (its content
//! security policy allows no remote connections). It asks the commands (src/commands.rs), which
//! send through this module. This module holds no token and no store: the session record
//! (src/session.rs) keeps the token, and each request here is given the one it sends. It:
//!   - sends only to the one server this build was made for (https, or a loopback address in
//!     development), fixed at build time and never settable from the web view;
//!   - sends the session's own requests (sign-in, its end, the session check) to their fixed
//!     paths, and page script's requests only where `PAGE_REQUESTS` allows (K6: the action call,
//!     and phase 9's three sync routes, each POST with no query), checked on the joined URL before
//!     anything is sent;
//!   - for the image scheme (src/images), sends a member's picture with the live session's token
//!     (`Upstream`), and two kinds of GET without any credential: the team's branding
//!     (`/api/branding/...`) and public lineup pictures (`/api/public/...`). No header of the web
//!     view's request is copied upstream (server.md §3.16.6);
//!   - names a session to the image scheme only by a hash of its token (`image_session`);
//!   - goes through the system's proxy (reqwest's system-proxy: the environment's ALL_PROXY,
//!     HTTP_PROXY, HTTPS_PROXY and NO_PROXY, and on Windows the current user's Internet Settings
//!     where the environment names none; tests/proxy.rs, tests/proxy_windows.rs), never for a
//!     loopback origin, which a proxy cannot reach (desktop-session §3.5). Neither PAC nor WPAD is
//!     used, and a per-protocol Windows value (`http=…;https=…`) does not parse, so it leaves the
//!     request direct;
//!   - gives each request its own time limit (`Timeouts`), follows no redirects and accepts
//!     answers up to a size limit;
//!   - tells "nothing was sent" (no connection) apart from "sent, but no answer came back" (the
//!     server may have acted), so the web view never takes an unanswered change for an unsent one;
//!     and of a connection refused for its certificate's dates it says so (`Detail`), as a PC
//!     whose clock is wrong sees it (client.md 3.7).

use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

use reqwest::{redirect::Policy, Method};
use rustls::CertificateError;
use serde_json::{json, Value};
use url::{Host, Url};

use crate::error::{Detail, Error, Result};
use crate::images::fetch::Sent;
use crate::images::store::{digest_hex, SESSION_CHARS};
use crate::images::Target;
use crate::session::{Sessions, Token};

/// TLS for the whole process: rustls with ring, the provider the updater plugin installs too, so the
/// app carries one. rustls 0.23.48 deprecates ring's provider for its lack of post-quantum key
/// exchange; moving to aws-lc-rs follows the updater plugin (docs/2.0/decisions/0006-desktop-auth.md).
/// Installing it again is a no-op.
pub fn install_crypto_provider() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
}

/// The largest answer accepted (a snapshot page is well under 1 MB).
pub const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const PREFIX: &str = "/api/desktop/";
/// The action call (docs/2.0/decisions/0012-desktop-action-call.md).
const ACTIONS: &str = "/api/desktop/actions/";
/// The action call's one path.
pub const ACTION_RUN: &str = "/api/desktop/actions/run";
/// Phase 9's sync routes (server.md 3.5; client.md 3.6): the start, a snapshot page and a pull, each
/// POST, each copy-only (src/commands.rs, `COPY_ONLY_ROUTES`), each under the client's own limit
/// (`REQUEST_TIMEOUT`).
pub const SYNC_START: &str = "/api/desktop/sync/start";
pub const SYNC_SNAPSHOT: &str = "/api/desktop/sync/snapshot";
pub const SYNC_PULL: &str = "/api/desktop/sync/pull";
/// The requests page script may send through `server_request` (PLAN-phase8.md K6, P8D-05): the
/// method and the joined URL's path must equal an entry, with no query. The session's own paths
/// are never on it: the shell sends those itself. The action call, and phase 9's three sync routes
/// (PLAN-phase9.md 9aa).
pub const PAGE_REQUESTS: &[(&str, &str)] = &[
    ("POST", ACTION_RUN),
    ("POST", SYNC_START),
    ("POST", SYNC_SNAPSHOT),
    ("POST", SYNC_PULL),
];
/// How long any other desktop request may take, from connecting to the end of the answer: the
/// client's limit for a request that names none of its own. The sync routes take it: above their
/// `maxDuration` of 30 s (server.md 3.5; client.md 3.6), so that the server, not the shell, ends a
/// slow one.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
/// The sync routes' `maxDuration` (server.md 3.5): the shell's limit for them stays above it.
pub const SYNC_MAX_DURATION: Duration = Duration::from_secs(30);
/// An action call may run as long as the server lets an action run (the route's maxDuration,
/// 300 s, as long as the web's own pages allow), and a little more for the answer to arrive. A
/// test in the web's suite (src/server/desktop/action-timeout.test.ts) keeps the two in step.
pub const ACTION_TIMEOUT: Duration = Duration::from_secs(310);

/// How long a member's or a public lineup's picture may take, from connecting to its last byte.
pub const IMAGE_TIMEOUT: Duration = Duration::from_secs(30);
/// The same for the team's branding, whose files go up to 20 MB (BRAND_LIMITS,
/// src/domain/branding.ts).
pub const BRANDING_TIMEOUT: Duration = Duration::from_secs(120);
/// What a session key is a hash of, with the token: the image scheme names a session's folder of
/// member pictures with it (src/images/store.rs).
const IMAGE_SESSION: &[u8] = b"uniiverse-image-session";

/// The time limits of the server's requests (desktop-session §3.5), from connecting to the end of
/// the answer; a connection must be made within `connect`. Tests give small ones.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Timeouts {
    pub connect: Duration,
    pub sign_in: Duration,
    /// A session's end (`/session/end`), sent from the pending end.
    pub end: Duration,
    /// The session check (GET `/api/desktop/session`): the refresh, and the end check.
    pub refresh: Duration,
    /// The action call.
    pub action: Duration,
    pub image: Duration,
    pub branding: Duration,
}

impl Default for Timeouts {
    fn default() -> Self {
        Timeouts {
            connect: Duration::from_secs(10),
            sign_in: Duration::from_secs(30),
            end: Duration::from_secs(10),
            refresh: Duration::from_secs(15),
            action: ACTION_TIMEOUT,
            image: IMAGE_TIMEOUT,
            branding: BRANDING_TIMEOUT,
        }
    }
}

impl Timeouts {
    /// The limit of a page request to `path`: the action call's for the action endpoint's own
    /// path, the client's for any other.
    pub fn page(&self, path: &str) -> Duration {
        if path.starts_with(ACTIONS) {
            self.action
        } else {
            REQUEST_TIMEOUT
        }
    }
}

/// The session key of `token`: 32 hexadecimal characters of SHA-256("uniiverse-image-session",
/// NUL, token).
fn session_key(token: &str) -> String {
    digest_hex(&[IMAGE_SESSION, token.as_bytes()], SESSION_CHARS)
}

/// The session key the image scheme keeps and serves `token`'s member pictures under: a hash, so
/// no token ever reaches the image store.
pub fn image_session(token: &Token) -> String {
    session_key(token.secret())
}

/// The path and query of `url`, as `endpoint` takes them.
fn path_and_query(url: &Url) -> String {
    match url.query() {
        Some(query) => format!("{}?{query}", url.path()),
        None => url.path().to_owned(),
    }
}

/// The address of a branding or public lineup picture on the origin, and its time limit, checked
/// again after it is rebuilt: on the origin, under /api/branding/ or /api/public/, with a query of
/// exactly `v=` and digits. Anything else is refused.
fn public_image(origin: &Url, target: &Target, timeouts: &Timeouts) -> Result<(Url, Duration)> {
    let (prefix, timeout) = match target {
        Target::Branding { .. } => ("/api/branding/", timeouts.branding),
        Target::Public { .. } => ("/api/public/", timeouts.image),
        _ => return Err(Error::Path("not a public image".into())),
    };
    let url = target
        .upstream(origin)
        .ok_or_else(|| Error::Path("not a public image".into()))?;
    let versioned = url
        .query()
        .and_then(|query| query.strip_prefix("v="))
        .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()));
    if url.origin() != origin.origin() || !url.path().starts_with(prefix) || !versioned {
        return Err(Error::Path("not a public image".into()));
    }
    Ok((url, timeout))
}

/// A failed send: before a connection was made nothing was sent; after, the server may have acted.
/// A connection refused for its certificate's dates says so (`Detail::CertificateDate`): the cause
/// may be this PC's clock (client.md 3.7).
fn send_error(error: reqwest::Error) -> Error {
    if error.is_connect() {
        Error::Unreachable(certificate_date(&error).then_some(Detail::CertificateDate))
    } else {
        Error::NoAnswer
    }
}

/// Whether `error`'s chain holds rustls's refusal of a certificate for its dates: expired, or not
/// yet valid, by the platform's verifier or by webpki. At each `std::io::Error` the walk goes into
/// the error it wraps (`get_ref`): its `source()` is that inner error's own source, which skips
/// the inner error itself, and the TLS error sits inside two of them (hyper-rustls's, around
/// tokio-rustls's). The walk stops after a few links: the chain is short.
fn certificate_date(error: &(dyn std::error::Error + 'static)) -> bool {
    let mut next = Some(error);
    for _ in 0..16 {
        let Some(current) = next else {
            return false;
        };
        if let Some(rustls::Error::InvalidCertificate(refused)) =
            current.downcast_ref::<rustls::Error>()
        {
            return matches!(
                refused,
                CertificateError::Expired
                    | CertificateError::ExpiredContext { .. }
                    | CertificateError::NotValidYet
                    | CertificateError::NotValidYetContext { .. }
            );
        }
        next = match current.downcast_ref::<std::io::Error>() {
            Some(io) => io
                .get_ref()
                .map(|inner| inner as &(dyn std::error::Error + 'static)),
            None => current.source(),
        };
    }
    false
}

/// Whether `url`'s host is this PC's own loopback: `localhost`, 127.0.0.0/8 or ::1.
fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

/// The server this build talks to: https, or http on a loopback address for development. An origin
/// only: no path, query, fragment or credentials.
pub fn parse_origin(value: &str) -> Result<Url> {
    let url = Url::parse(value).map_err(|_| Error::Origin(value.into()))?;
    let loopback = is_loopback(&url);
    let bare = url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.username().is_empty()
        && url.password().is_none();
    match url.scheme() {
        "https" if bare && url.host().is_some() => Ok(url),
        "http" if bare && loopback => Ok(url),
        _ => Err(Error::Origin(value.into())),
    }
}

/// The URL of a desktop endpoint on the origin, or an error for anything else. The path is checked
/// before it is joined (plain characters, no dot segments, no percent-encoding outside the query)
/// and the joined URL again (same origin, still under the prefix).
pub fn endpoint(origin: &Url, path: &str) -> Result<Url> {
    let refuse = || Error::Path(path.chars().take(200).collect());
    let (route, query) = path.split_once('?').unwrap_or((path, ""));
    let route_ok = route.starts_with(PREFIX)
        && route
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
        && !route.contains("..")
        && !route.contains("//")
        && !route.contains("/./");
    let query_ok = query
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"-_.~%=&+,".contains(&b));
    if path.len() > 2048 || !route_ok || !query_ok {
        return Err(refuse());
    }
    let url = origin.join(path).map_err(|_| refuse())?;
    if url.origin() != origin.origin() || !url.path().starts_with(PREFIX) {
        return Err(refuse());
    }
    Ok(url)
}

/// A server's answer as it came: its status and its JSON body (null for an empty or unreadable
/// error answer). Not for the page as it is: a sign-in's holds the token, which the commands take
/// out first. Its Debug shows the status alone.
pub struct Answer {
    pub status: u16,
    pub body: Value,
}

impl std::fmt::Debug for Answer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Answer")
            .field("status", &self.status)
            .finish_non_exhaustive()
    }
}

/// A page request that `PAGE_REQUESTS` allows: its method, its address and its time limit.
#[derive(Debug)]
pub struct PageCall {
    method: Method,
    url: Url,
    timeout: Duration,
}

pub struct ServerClient {
    origin: Url,
    http: reqwest::Client,
    timeouts: Timeouts,
}

impl ServerClient {
    /// A client for the build's server. `version` is the app's own version, which every request
    /// names in its User-Agent (`UNIIVERSE-Desktop/<version>`): the shell passes its package
    /// version, read from apps/desktop/package.json through tauri.conf.json, so the server sees the
    /// version the build was made from. `timeouts` are each request's limits. The system's proxy
    /// is read here, as the client is built (the app builds one as it starts, so a change to the
    /// proxy takes effect at its next start). A loopback origin has none, whatever the environment
    /// or Windows' settings name: a proxy cannot reach this PC's loopback, and hyper-util exempts
    /// no loopback address of its own.
    pub fn new(origin: Url, version: &str, timeouts: Timeouts) -> Result<Self> {
        Self::built(origin, version, timeouts, |builder| builder)
    }

    /// `new`, with `adjust` given the client's builder last: the tests' local TLS server adds the
    /// root it trusts and the address it listens on there. The app adjusts nothing.
    fn built(
        origin: Url,
        version: &str,
        timeouts: Timeouts,
        adjust: impl FnOnce(reqwest::ClientBuilder) -> reqwest::ClientBuilder,
    ) -> Result<Self> {
        install_crypto_provider();
        let mut builder = reqwest::Client::builder()
            .redirect(Policy::none())
            .connect_timeout(timeouts.connect)
            .timeout(REQUEST_TIMEOUT)
            .https_only(origin.scheme() == "https")
            .user_agent(format!("UNIIVERSE-Desktop/{version}"));
        if is_loopback(&origin) {
            builder = builder.no_proxy();
        }
        let http = adjust(builder)
            .build()
            .map_err(|_| Error::Unreachable(None))?;
        Ok(Self {
            origin,
            http,
            timeouts,
        })
    }

    pub fn origin(&self) -> &Url {
        &self.origin
    }

    pub fn timeouts(&self) -> &Timeouts {
        &self.timeouts
    }

    /// Signs in with a username and password, with no bearer and no cookie: the server's answer as
    /// it came, its token included, for the commands to store and take out (src/commands.rs).
    pub async fn sign_in(&self, username: &str, password: &str) -> Result<Answer> {
        let url = endpoint(&self.origin, "/api/desktop/session")?;
        let response = self
            .http
            .post(url)
            .timeout(self.timeouts.sign_in)
            .json(&json!({ "username": username, "password": password }))
            .send()
            .await
            .map_err(send_error)?;
        answer(response).await
    }

    /// Ends `token`'s session on the server (the pending end, K2): the status it answered. The
    /// server's end is idempotent, so a retry is safe.
    pub async fn sign_out(&self, token: &Token) -> Result<u16> {
        let url = endpoint(&self.origin, "/api/desktop/session/end")?;
        let response = self
            .http
            .post(url)
            .timeout(self.timeouts.end)
            .bearer_auth(token.secret())
            .send()
            .await
            .map_err(send_error)?;
        Ok(response.status().as_u16())
    }

    /// The session check, GET `/api/desktop/session` with `token`: the refresh of a live session,
    /// and the end check of an ended one (K3).
    pub async fn session(&self, token: &Token) -> Result<Answer> {
        let url = endpoint(&self.origin, "/api/desktop/session")?;
        let response = self
            .http
            .get(url)
            .timeout(self.timeouts.refresh)
            .bearer_auth(token.secret())
            .send()
            .await
            .map_err(send_error)?;
        answer(response).await
    }

    /// The page request of `method` to `path`, if `PAGE_REQUESTS` allows it: checked on the URL
    /// that `endpoint` joins, so neither a query, a trailing slash nor an encoding reaches another
    /// path. Nothing is sent here. A method that is not GET or POST, or a path the list allows
    /// with another method, is refused as `method`; any other path as `path`.
    pub fn page_call(&self, method: &str, path: &str) -> Result<PageCall> {
        let verb = match method {
            "GET" => Method::GET,
            "POST" => Method::POST,
            other => return Err(Error::Method(other.chars().take(20).collect())),
        };
        let url = endpoint(&self.origin, path)?;
        let listed = |(_, listed): &&(&str, &str)| url.path() == *listed;
        let entry = PAGE_REQUESTS
            .iter()
            .find(listed)
            .filter(|_| url.query().is_none())
            .ok_or_else(|| Error::Path(path.chars().take(200).collect()))?;
        if entry.0 != method {
            return Err(Error::Method(method.to_owned()));
        }
        Ok(PageCall {
            timeout: self.timeouts.page(url.path()),
            method: verb,
            url,
        })
    }

    /// Sends an allowed page request with `token`.
    pub async fn request(
        &self,
        call: &PageCall,
        body: Option<Value>,
        token: &Token,
    ) -> Result<Answer> {
        let mut request = self
            .http
            .request(call.method.clone(), call.url.clone())
            .timeout(call.timeout)
            .bearer_auth(token.secret());
        if let Some(body) = body {
            request = request.json(&body);
        }
        answer(request.send().await.map_err(send_error)?).await
    }

    /// A member's picture through the server's bearer route (`/api/desktop/images/...?v=`, through
    /// `endpoint`), with `token`. Nothing here touches the session, whatever the answer: an image
    /// can race a newer sign-in, so a 401 only stops the image scheme asking for that session's
    /// pictures.
    pub(crate) async fn fetch_member_image(&self, target: &Target, token: &Token) -> Result<Sent> {
        let Target::Member { .. } = target else {
            return Err(Error::Path("not a member's picture".into()));
        };
        let upstream = target
            .upstream(&self.origin)
            .ok_or_else(|| Error::Path("not a member's picture".into()))?;
        let url = endpoint(&self.origin, &path_and_query(&upstream))?;
        let sent = self
            .http
            .get(url)
            .timeout(self.timeouts.image)
            .bearer_auth(token.secret())
            .send()
            .await;
        Ok(Sent::from(sent))
    }

    /// The team's branding or a public lineup's picture through its public route, with no token
    /// and no other credential (this client keeps no cookies), as the web's own pages fetch them.
    pub(crate) async fn fetch_public_image(&self, target: &Target) -> Result<Sent> {
        let (url, timeout) = public_image(&self.origin, target, &self.timeouts)?;
        Ok(Sent::from(self.http.get(url).timeout(timeout).send().await))
    }
}

/// What the image scheme may ask of the server (src/images): the server's origin, members'
/// pictures with the token of the session that is live when each is asked for, read from the
/// session record each time (so an ended session serves no private picture), and the public
/// pictures. It never gives the scheme the token. `sessions` is None when this process may not
/// read the record (it holds no instance lock, or the store could not be opened): then members'
/// pictures are refused. `gate`, the shell's (`PictureGate`), gives the token only where the
/// window uses the live session (a record its status blocks serves no picture: RV-D-A1) and says
/// where a member's picture may be kept; without one (the image tests' own), the token is read
/// from the record alone, and the picture kept on the disk.
#[derive(Clone, Copy)]
pub struct Upstream<'a> {
    server: &'a ServerClient,
    sessions: Option<&'a Sessions>,
    now: &'a (dyn Fn() -> i64 + Send + Sync),
    gate: Option<&'a dyn PictureGate>,
}

/// The shell's rules for members' pictures (src/commands.rs): whether the window may use the live
/// session for one at all, and where the drive's protection lets one be kept (encryption-gate.md
/// §3.6). Art is never asked about: it needs no session and stays on the disk.
pub trait PictureGate: Send + Sync {
    /// The live session's token, read from `sessions` for each picture: None while no session is
    /// live, or while the window may not use it, as its status would block it (the folder check
    /// not `Own`, a member who does not own the window's folder, the protection checks not passed:
    /// RV-D-A1), waiting for those checks as the status does.
    fn live_token<'a>(
        &'a self,
        sessions: &'a Sessions,
    ) -> Pin<Box<dyn Future<Output = Result<Option<Token>>> + Send + 'a>>;
    /// Members' pictures stay off the disk entirely, neither read from it nor written to it: a
    /// Memory process, or a start whose protection checks blocked it.
    fn memory_only(&self) -> bool;
    /// Before a member's picture is written to the disk: whether it may be now, in a Disk process
    /// before `changed`, under a full confirming reading no older than 60 s, renewed first when
    /// staler (up to 5 s). False sends it to the memory partition. `held`: this process holds the
    /// instance lock.
    fn disk_write(&self, held: bool) -> Pin<Box<dyn Future<Output = bool> + Send + '_>>;
}

impl<'a> Upstream<'a> {
    pub fn new(
        server: &'a ServerClient,
        sessions: Option<&'a Sessions>,
        now: &'a (dyn Fn() -> i64 + Send + Sync),
    ) -> Self {
        Upstream {
            server,
            sessions,
            now,
            gate: None,
        }
    }

    /// The same, with the shell's rules for members' pictures: whether the live session may be
    /// used for one, and where it goes.
    pub fn with_gate(self, gate: &'a dyn PictureGate) -> Self {
        Upstream {
            gate: Some(gate),
            ..self
        }
    }

    /// The shell's rules for members' pictures, if this upstream has them.
    pub fn gate(&self) -> Option<&'a dyn PictureGate> {
        self.gate
    }

    /// Whether this process may read the record: it holds the instance lock.
    pub fn held(&self) -> bool {
        self.sessions.is_some()
    }

    pub fn origin(&self) -> &'a Url {
        self.server.origin()
    }

    /// The live session's token, read for each request: through the gate, which gives none for a
    /// session the window does not use (`PictureGate::live_token`); without one, from the record.
    async fn live_token(&self) -> Result<Option<Token>> {
        let sessions = self
            .sessions
            .ok_or_else(|| Error::CredentialStore("the session is not available here".into()))?;
        match self.gate {
            Some(gate) => gate.live_token(sessions).await,
            None => Ok(sessions
                .live_token((self.now)())
                .await?
                .map(|(token, _)| token)),
        }
    }

    /// The live session's key (`image_session`), None when no session is live.
    pub async fn member_session(&self) -> Result<Option<String>> {
        Ok(self.live_token().await?.map(|token| image_session(&token)))
    }

    /// A member's picture with the session live now, and the key of the session it was sent
    /// with: `SignedOut` when none is live.
    pub async fn fetch_member_image(&self, target: &Target) -> Result<(String, Sent)> {
        let token = self.live_token().await?.ok_or(Error::SignedOut)?;
        let sent = self.server.fetch_member_image(target, &token).await?;
        Ok((image_session(&token), sent))
    }

    pub async fn fetch_public_image(&self, target: &Target) -> Result<Sent> {
        self.server.fetch_public_image(target).await
    }
}

/// The answer's status and JSON body.
async fn answer(response: reqwest::Response) -> Result<Answer> {
    let status = response.status().as_u16();
    Ok(Answer {
        status,
        body: read_body(response).await?,
    })
}

/// The answer's JSON, within the size limit; an empty or non-JSON error answer (a proxy's error page) is null.
async fn read_body(mut response: reqwest::Response) -> Result<Value> {
    let success = response.status().is_success();
    if response
        .content_length()
        .is_some_and(|n| n > MAX_RESPONSE_BYTES as u64)
    {
        return Err(Error::TooLarge(MAX_RESPONSE_BYTES));
    }
    let mut bytes = Vec::new();
    // The server has answered by now, so a body cut off on the way is an answer lost, not a request unsent.
    while let Some(chunk) = response.chunk().await.map_err(|_| Error::NoAnswer)? {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(Error::TooLarge(MAX_RESPONSE_BYTES));
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() {
        return Ok(Value::Null);
    }
    match serde_json::from_slice(&bytes) {
        Ok(value) => Ok(value),
        Err(_) if !success => Ok(Value::Null),
        Err(_) => Err(Error::BadResponse),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_https_origins_and_loopback_http_only() {
        for good in [
            "https://uniiverse.example",
            "https://uniiverse.example/",
            "http://127.0.0.1:3000",
            "http://localhost:3000",
            "http://[::1]:3000",
        ] {
            assert!(parse_origin(good).is_ok(), "{good}");
        }
        for bad in [
            "http://uniiverse.example",
            "https://uniiverse.example/app",
            "https://user:pw@uniiverse.example",
            "https://uniiverse.example/?x=1",
            "https://uniiverse.example/#x",
            "ftp://uniiverse.example",
            "file:///etc/passwd",
            "not a url",
            "http://10.0.0.5:3000",
        ] {
            assert!(parse_origin(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn reaches_only_desktop_endpoints_on_the_origin() {
        let origin = parse_origin("https://uniiverse.example").unwrap();
        for good in [
            "/api/desktop/sync/pull",
            "/api/desktop/sync/pull?cursor=123.45&limit=500",
            "/api/desktop/session",
            "/api/desktop/actions/run?name=save-lineup",
        ] {
            let url = endpoint(&origin, good).unwrap_or_else(|e| panic!("{good}: {e}"));
            assert_eq!(url.origin(), origin.origin());
            assert!(url.path().starts_with(PREFIX), "{good}");
        }
        for bad in [
            "/api/admin/users",
            "/api/desktop",
            "/api/desktop/../admin",
            "/api/desktop/%2e%2e/admin",
            "/api/desktop/./sync",
            "/api/desktop//sync",
            "//evil.example/api/desktop/sync",
            "https://evil.example/api/desktop/sync",
            "/api/desktop/sync#fragment",
            "/api/desktop/sync\\..\\admin",
            "/api/desktop/sync?next=https://evil.example/",
            "/api/desktop/sy nc",
            "api/desktop/sync",
            "",
        ] {
            assert!(endpoint(&origin, bad).is_err(), "{bad}");
        }
        let long = format!("/api/desktop/{}", "a".repeat(2100));
        assert!(endpoint(&origin, &long).is_err());
    }

    #[test]
    fn a_session_key_is_the_documented_hash_of_its_token() {
        // The formula src/images/store.rs documents, and its pinned value for this token.
        assert_eq!(
            session_key("synthetic-session-token"),
            "5505e0824db2a10ddb578a871a408b0a"
        );
        assert_eq!(session_key("synthetic-session-token").len(), SESSION_CHARS);
        assert_ne!(session_key("a"), session_key("b"));
        // It holds nothing of the token.
        assert!(!session_key("synthetic-session-token").contains("synthetic"));
    }

    fn target(path: &str) -> Target {
        let uri = format!("imagecache://localhost/{path}").parse().unwrap();
        crate::images::route::parse(&uri).unwrap_or_else(|| panic!("{path}"))
    }

    const UUID: &str = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";

    #[test]
    fn public_images_go_to_their_public_routes_on_the_origin_only() {
        let origin = parse_origin("https://uniiverse.example").unwrap();
        let timeouts = Timeouts::default();
        let (url, timeout) =
            public_image(&origin, &target("server/api/branding/logo?v=3"), &timeouts).unwrap();
        assert_eq!(
            url.as_str(),
            "https://uniiverse.example/api/branding/logo?v=3"
        );
        assert_eq!(timeout, BRANDING_TIMEOUT);
        let lineup = target(&format!("server/api/public/card-banners/{UUID}?v=4"));
        let (url, timeout) = public_image(&origin, &lineup, &timeouts).unwrap();
        assert_eq!(
            url.as_str(),
            format!("https://uniiverse.example/api/public/card-banners/{UUID}?v=4")
        );
        assert_eq!(timeout, IMAGE_TIMEOUT);
        // A member's picture, Data Dragon's art and CommunityDragon's files are not public images.
        for other in [
            format!("server/api/avatars/{UUID}?v=1"),
            "ddragon/cdn/img/champion/tiles/Aatrox_0.jpg".into(),
            "cdragon/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/iron.svg".into(),
        ] {
            assert!(
                public_image(&origin, &target(&other), &timeouts).is_err(),
                "{other}"
            );
        }
        // A target built by hand is checked again: the version must be digits.
        let forged = Target::Branding {
            asset: "logo",
            version: "1&x=2".into(),
        };
        assert!(public_image(&origin, &forged, &timeouts).is_err());
        let empty = Target::Public {
            picture: crate::images::Picture::Avatar,
            id: UUID.into(),
            version: String::new(),
        };
        assert!(public_image(&origin, &empty, &timeouts).is_err());
    }

    #[test]
    fn a_member_s_picture_goes_to_its_bearer_route_under_the_desktop_prefix() {
        let origin = parse_origin("https://uniiverse.example").unwrap();
        let avatar = target(&format!("server/api/avatars/{UUID}?v=1"));
        let upstream = avatar.upstream(&origin).unwrap();
        let url = endpoint(&origin, &path_and_query(&upstream)).unwrap();
        assert_eq!(
            url.as_str(),
            format!("https://uniiverse.example/api/desktop/images/avatars/{UUID}?v=1")
        );
        let banner = target(&format!("server/api/card-banners/{UUID}?v=2"));
        let url = endpoint(&origin, &path_and_query(&banner.upstream(&origin).unwrap())).unwrap();
        assert_eq!(
            url.as_str(),
            format!("https://uniiverse.example/api/desktop/images/card-banners/{UUID}?v=2")
        );
    }

    #[test]
    fn gives_an_action_call_as_long_as_the_server_gives_an_action() {
        let timeouts = Timeouts::default();
        assert_eq!(timeouts.page("/api/desktop/actions/run"), ACTION_TIMEOUT);
        assert!(ACTION_TIMEOUT > Duration::from_secs(300));
        for other in [
            "/api/desktop/session",
            "/api/desktop/sync/pull",
            "/api/desktop/actionsrun",
            "/api/desktop/action/run",
        ] {
            assert_eq!(timeouts.page(other), REQUEST_TIMEOUT, "{other}");
        }
    }

    #[test]
    fn each_request_has_its_own_time_limit() {
        // desktop-session §3.5: sign-in 30 s, the end 10 s, the session check 15 s, the action call
        // 310 s, pictures 30 s and branding 120 s; a connection within 10 s.
        let timeouts = Timeouts::default();
        let secs = |d: Duration| d.as_secs();
        assert_eq!(
            [
                secs(timeouts.connect),
                secs(timeouts.sign_in),
                secs(timeouts.end),
                secs(timeouts.refresh),
                secs(timeouts.action),
                secs(timeouts.image),
                secs(timeouts.branding)
            ],
            [10, 30, 10, 15, 310, 30, 120]
        );
    }

    #[test]
    fn page_script_may_send_the_action_call_and_the_three_sync_routes_alone() {
        // K6 and P8D-05: four entries, each checked on the joined URL, with no query (N9's cases);
        // PLAN-phase9.md 9aa adds the sync routes, each tested on its own below.
        assert_eq!(
            PAGE_REQUESTS,
            [
                ("POST", "/api/desktop/actions/run"),
                ("POST", "/api/desktop/sync/start"),
                ("POST", "/api/desktop/sync/snapshot"),
                ("POST", "/api/desktop/sync/pull"),
            ]
        );
        let origin = parse_origin("https://uniiverse.example").unwrap();
        let client = ServerClient::new(origin, "1.0.0", Timeouts::default()).unwrap();
        let call = client
            .page_call("POST", "/api/desktop/actions/run")
            .unwrap();
        assert_eq!(
            call.url.as_str(),
            "https://uniiverse.example/api/desktop/actions/run"
        );
        assert_eq!(call.method, Method::POST);
        assert_eq!(call.timeout, ACTION_TIMEOUT);
        for path in [
            "/api/desktop/session",
            "/api/desktop/session?x=1",
            "/api/desktop/session/",
            "/api/desktop/session/end",
            "/api/desktop/session/end?x",
            "/api/desktop/actions/run?x=1",
            "/api/desktop/actions/run/",
            "/api/desktop/actions/run?",
            "/api/desktop/actions/other",
            "/api/desktop/sync",
            "/api/desktop/sync/",
            "/api/desktop/sync/other",
            "/api/desktop/sync/pulls",
            "/api/desktop/sync/Pull",
            "/api/desktop/sync/start/snapshot",
            "/api/desktop/images/avatars/3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718?v=1",
            "/api/desktop/update/windows/x86_64/1.0.0",
            "/api/admin/users",
        ] {
            for method in ["GET", "POST"] {
                let refused = client.page_call(method, path).unwrap_err();
                assert!(
                    matches!(refused, Error::Path(_)),
                    "{method} {path}: {refused:?}"
                );
            }
        }
        // The action call's own path with another method, and any other method anywhere.
        assert!(matches!(
            client.page_call("GET", "/api/desktop/actions/run"),
            Err(Error::Method(_))
        ));
        for method in ["DELETE", "PUT", "post", ""] {
            assert!(matches!(
                client.page_call(method, "/api/desktop/actions/run"),
                Err(Error::Method(_))
            ));
        }
    }

    /// One sync route's entry (server.md 3.5; PLAN-phase9.md 9aa): POST to its own path alone,
    /// under the client's own limit, which is above the routes' `maxDuration`; GET there is the
    /// wrong method; a query, a trailing slash, a longer path or a dot segment reaches nothing.
    fn sync_entry(path: &str) {
        let origin = parse_origin("https://uniiverse.example").unwrap();
        let client = ServerClient::new(origin, "1.0.0", Timeouts::default()).unwrap();
        assert!(PAGE_REQUESTS.contains(&("POST", path)), "{path}");
        let call = client.page_call("POST", path).unwrap();
        assert_eq!(
            call.url.as_str(),
            format!("https://uniiverse.example{path}")
        );
        assert_eq!(call.method, Method::POST);
        assert_eq!(call.timeout, REQUEST_TIMEOUT, "{path}");
        assert!(call.timeout > SYNC_MAX_DURATION, "{path}");
        for method in ["GET", "DELETE", "PUT", "post"] {
            assert!(
                matches!(client.page_call(method, path), Err(Error::Method(_))),
                "{method} {path}"
            );
        }
        for other in [
            format!("{path}?x=1"),
            format!("{path}?"),
            format!("{path}/"),
            format!("{path}/x"),
            format!("{path}/../pull"),
            path.to_uppercase(),
        ] {
            for method in ["GET", "POST"] {
                let refused = client.page_call(method, &other).unwrap_err();
                assert!(
                    matches!(refused, Error::Path(_)),
                    "{method} {other}: {refused:?}"
                );
            }
        }
    }

    #[test]
    fn page_script_may_send_a_sync_start() {
        sync_entry(SYNC_START);
        assert_eq!(SYNC_START, "/api/desktop/sync/start");
    }

    #[test]
    fn page_script_may_send_a_sync_snapshot_page() {
        sync_entry(SYNC_SNAPSHOT);
        assert_eq!(SYNC_SNAPSHOT, "/api/desktop/sync/snapshot");
    }

    #[test]
    fn page_script_may_send_a_sync_pull() {
        sync_entry(SYNC_PULL);
        assert_eq!(SYNC_PULL, "/api/desktop/sync/pull");
    }

    #[test]
    fn the_sync_routes_get_the_client_s_limit_above_their_max_duration() {
        // client.md 3.6: the shell's 60 s stays above the routes' 30 s, so a slow pull is ended by
        // the server's limit, not cut by the shell's. The routes' own maxDuration is the web side's
        // (9m's route files keep it at SYNC_MAX_DURATION).
        let timeouts = Timeouts::default();
        for path in [SYNC_START, SYNC_SNAPSHOT, SYNC_PULL] {
            assert_eq!(timeouts.page(path), REQUEST_TIMEOUT, "{path}");
        }
        assert_eq!(SYNC_MAX_DURATION, Duration::from_secs(30));
        assert!(REQUEST_TIMEOUT > SYNC_MAX_DURATION);
    }

    /// A local TLS server for the certificate-date detail (client.md 3.7): its certificates are
    /// made at run time (ECDSA P-256 with ring, which the app already carries), under a test
    /// authority the client trusts beside the system's roots, through the same platform verifier
    /// the app's client uses (reqwest's `tls_certs_merge`; production adds no root). No key or
    /// certificate is stored anywhere.
    mod tls {
        use std::io::{Read, Write};
        use std::net::{SocketAddr, TcpListener};
        use std::sync::Arc;
        use std::time::{Duration, SystemTime, UNIX_EPOCH};

        use ring::rand::{SecureRandom, SystemRandom};
        use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};
        use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};

        pub const DAY: i64 = 86_400;

        const ECDSA_SHA256: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02];
        const EC_PUBLIC_KEY: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
        const P256: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
        const COMMON_NAME: &[u8] = &[0x55, 0x04, 0x03];
        const SUBJECT_KEY_ID: &[u8] = &[0x55, 0x1d, 0x0e];
        const KEY_USAGE: &[u8] = &[0x55, 0x1d, 0x0f];
        const SUBJECT_ALT_NAME: &[u8] = &[0x55, 0x1d, 0x11];
        const BASIC_CONSTRAINTS: &[u8] = &[0x55, 0x1d, 0x13];
        const AUTHORITY_KEY_ID: &[u8] = &[0x55, 0x1d, 0x23];
        const EXT_KEY_USAGE: &[u8] = &[0x55, 0x1d, 0x25];
        const SERVER_AUTH: &[u8] = &[0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01];

        fn tlv(tag: u8, content: &[u8]) -> Vec<u8> {
            let mut out = vec![tag];
            let len = content.len();
            if len < 0x80 {
                out.push(len as u8);
            } else if len < 0x100 {
                out.extend([0x81, len as u8]);
            } else {
                out.extend([0x82, (len >> 8) as u8, len as u8]);
            }
            out.extend_from_slice(content);
            out
        }

        fn seq(parts: &[&[u8]]) -> Vec<u8> {
            tlv(0x30, &parts.concat())
        }

        fn oid(id: &[u8]) -> Vec<u8> {
            tlv(0x06, id)
        }

        /// A BIT STRING of whole bytes.
        fn bits(bytes: &[u8]) -> Vec<u8> {
            tlv(0x03, &[&[0u8][..], bytes].concat())
        }

        fn extension(id: &[u8], critical: bool, value: &[u8]) -> Vec<u8> {
            let flag = if critical {
                tlv(0x01, &[0xff])
            } else {
                Vec::new()
            };
            seq(&[&oid(id), &flag, &tlv(0x04, value)])
        }

        fn name(common: &str) -> Vec<u8> {
            let attribute = seq(&[&oid(COMMON_NAME), &tlv(0x0c, common.as_bytes())]);
            seq(&[&tlv(0x31, &attribute)])
        }

        /// UTCTime of `secs` since the epoch (years 1950 to 2049).
        fn utc_time(secs: i64) -> Vec<u8> {
            let (days, rest) = (secs.div_euclid(DAY), secs.rem_euclid(DAY));
            // Howard Hinnant's civil_from_days.
            let z = days + 719_468;
            let era = z.div_euclid(146_097);
            let doe = z.rem_euclid(146_097);
            let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
            let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
            let mp = (5 * doy + 2) / 153;
            let day = doy - (153 * mp + 2) / 5 + 1;
            let month = if mp < 10 { mp + 3 } else { mp - 9 };
            let year = yoe + era * 400 + i64::from(month <= 2);
            let text = format!(
                "{:02}{month:02}{day:02}{:02}{:02}{:02}Z",
                year % 100,
                rest / 3_600,
                rest % 3_600 / 60,
                rest % 60
            );
            tlv(0x17, text.as_bytes())
        }

        pub fn now() -> i64 {
            let since = SystemTime::now().duration_since(UNIX_EPOCH).unwrap();
            i64::try_from(since.as_secs()).unwrap()
        }

        /// A test authority: its key, made now, and its self-signed certificate, valid from two
        /// days ago to two days ahead.
        pub struct Authority {
            key: EcdsaKeyPair,
            name: Vec<u8>,
            key_id: Vec<u8>,
            pub der: Vec<u8>,
        }

        fn key_pair() -> (EcdsaKeyPair, Vec<u8>) {
            let rng = SystemRandom::new();
            let pkcs8 =
                EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
            let key =
                EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, pkcs8.as_ref(), &rng)
                    .unwrap();
            (key, pkcs8.as_ref().to_vec())
        }

        fn key_id(key: &EcdsaKeyPair) -> Vec<u8> {
            let digest = ring::digest::digest(&ring::digest::SHA256, key.public_key().as_ref());
            digest.as_ref()[..20].to_vec()
        }

        /// The DER of a certificate for `subject`'s key, signed by `issuer`'s.
        #[allow(clippy::too_many_arguments)]
        fn certificate(
            issuer: &EcdsaKeyPair,
            issuer_name: &[u8],
            subject: &EcdsaKeyPair,
            subject_name: &[u8],
            not_before: i64,
            not_after: i64,
            extensions: &[Vec<u8>],
        ) -> Vec<u8> {
            let rng = SystemRandom::new();
            let mut serial = [0u8; 16];
            rng.fill(&mut serial).unwrap();
            serial[0] = (serial[0] & 0x7f) | 0x01;
            let algorithm = seq(&[&oid(ECDSA_SHA256)]);
            let key_info = seq(&[
                &seq(&[&oid(EC_PUBLIC_KEY), &oid(P256)]),
                &bits(subject.public_key().as_ref()),
            ]);
            let extensions: Vec<&[u8]> = extensions.iter().map(Vec::as_slice).collect();
            let tbs = seq(&[
                &tlv(0xa0, &tlv(0x02, &[2])),
                &tlv(0x02, &serial),
                &algorithm,
                issuer_name,
                &seq(&[&utc_time(not_before), &utc_time(not_after)]),
                subject_name,
                &key_info,
                &tlv(0xa3, &seq(&extensions)),
            ]);
            let signature = issuer.sign(&rng, &tbs).unwrap();
            seq(&[&tbs, &algorithm, &bits(signature.as_ref())])
        }

        impl Authority {
            pub fn new(common: &str) -> Authority {
                let (key, _) = key_pair();
                let name = name(common);
                let key_id = key_id(&key);
                let now = now();
                let der = certificate(
                    &key,
                    &name,
                    &key,
                    &name,
                    now - 2 * DAY,
                    now + 2 * DAY,
                    &[
                        extension(BASIC_CONSTRAINTS, true, &seq(&[&tlv(0x01, &[0xff])])),
                        // keyCertSign and cRLSign.
                        extension(KEY_USAGE, true, &tlv(0x03, &[0x01, 0x06])),
                        extension(SUBJECT_KEY_ID, false, &tlv(0x04, &key_id)),
                    ],
                );
                Authority {
                    key,
                    name,
                    key_id,
                    der,
                }
            }

            /// A server certificate for `localhost`, valid from `not_before` to `not_after`
            /// (seconds since the epoch), and its PKCS#8 key.
            pub fn leaf(&self, not_before: i64, not_after: i64) -> (Vec<u8>, Vec<u8>) {
                let (key, pkcs8) = key_pair();
                let der = certificate(
                    &self.key,
                    &self.name,
                    &key,
                    &name("localhost"),
                    not_before,
                    not_after,
                    &[
                        extension(BASIC_CONSTRAINTS, false, &seq(&[])),
                        // digitalSignature.
                        extension(KEY_USAGE, true, &tlv(0x03, &[0x07, 0x80])),
                        extension(EXT_KEY_USAGE, false, &seq(&[&oid(SERVER_AUTH)])),
                        extension(SUBJECT_ALT_NAME, false, &seq(&[&tlv(0x82, b"localhost")])),
                        extension(AUTHORITY_KEY_ID, false, &seq(&[&tlv(0x80, &self.key_id)])),
                    ],
                );
                (der, pkcs8)
            }
        }

        /// Serves TLS with `certificate` and `key` on a loopback port, on a thread of its own: a
        /// request whose handshake completes is answered 200 with `{"ok":true}`. The address.
        pub fn serve(certificate: Vec<u8>, key: Vec<u8>) -> SocketAddr {
            super::install_crypto_provider();
            let config = rustls::ServerConfig::builder()
                .with_no_client_auth()
                .with_single_cert(
                    vec![CertificateDer::from(certificate)],
                    PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)),
                )
                .unwrap();
            let config = Arc::new(config);
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            std::thread::spawn(move || {
                for stream in listener.incoming().take(4).flatten() {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
                    let Ok(connection) = rustls::ServerConnection::new(Arc::clone(&config)) else {
                        continue;
                    };
                    let mut tls = rustls::StreamOwned::new(connection, stream);
                    let mut received = Vec::new();
                    let mut chunk = [0u8; 4096];
                    let whole = loop {
                        match tls.read(&mut chunk) {
                            Ok(0) | Err(_) => break false,
                            Ok(n) => received.extend_from_slice(&chunk[..n]),
                        }
                        let text = String::from_utf8_lossy(&received);
                        if let Some((head, body)) = text.split_once("\r\n\r\n") {
                            let length = head
                                .lines()
                                .find_map(|line| {
                                    let (name, value) = line.split_once(':')?;
                                    name.eq_ignore_ascii_case("content-length")
                                        .then(|| value.trim().parse::<usize>().ok())?
                                })
                                .unwrap_or(0);
                            if body.len() >= length {
                                break true;
                            }
                        }
                    };
                    if whole {
                        let body = br#"{"ok":true}"#;
                        let head = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = tls.write_all(head.as_bytes());
                        let _ = tls.write_all(body);
                        tls.conn.send_close_notify();
                        let _ = tls.flush();
                    }
                }
            });
            address
        }
    }

    /// The client the app makes, for `https://localhost:<port>` reached at `address`, trusting
    /// `authority` beside the system's roots.
    fn trusting(authority: &tls::Authority, address: std::net::SocketAddr) -> ServerClient {
        let origin = parse_origin(&format!("https://localhost:{}", address.port())).unwrap();
        let root = reqwest::Certificate::from_der(&authority.der).unwrap();
        ServerClient::built(origin, "1.0.0", Timeouts::default(), |builder| {
            builder
                .tls_certs_merge([root])
                .resolve("localhost", address)
        })
        .unwrap()
    }

    /// A sync pull to the local TLS server serving `certificate`: the server's status, or the
    /// error.
    async fn pull_from(
        authority: &tls::Authority,
        (certificate, key): (Vec<u8>, Vec<u8>),
    ) -> Result<u16> {
        let address = tls::serve(certificate, key);
        let client = trusting(authority, address);
        let call = client.page_call("POST", SYNC_PULL)?;
        let token = Token::parse("test-token-never-in-the-web-view-0000000000").unwrap();
        let answer = client.request(&call, Some(json!({})), &token).await?;
        Ok(answer.status)
    }

    #[tokio::test]
    async fn a_certificate_refused_for_its_dates_is_unreachable_with_the_date_detail() {
        // client.md 3.7: an expired certificate, and one not yet valid, under a root the client
        // trusts. Nothing was sent (`Unreachable`), and the page is told the cause may be this
        // PC's clock (`certificateDate`). A walk over `source()` alone never reaches the TLS error,
        // which two `std::io::Error`s wrap (mutant 22).
        let authority = tls::Authority::new("UNIIVERSE test authority");
        let now = tls::now();
        let (day, dated) = (tls::DAY, Some(Detail::CertificateDate));
        // The control: the same authority and client, with a certificate valid now.
        let valid = authority.leaf(now - day, now + day);
        assert_eq!(pull_from(&authority, valid).await.unwrap(), 200);
        let expired = authority.leaf(now - 2 * day, now - day);
        let error = pull_from(&authority, expired).await.unwrap_err();
        assert!(
            matches!(error, Error::Unreachable(detail) if detail == dated),
            "expired: {error:?}"
        );
        let early = authority.leaf(now + day, now + 2 * day);
        let error = pull_from(&authority, early).await.unwrap_err();
        assert!(
            matches!(error, Error::Unreachable(detail) if detail == dated),
            "not yet valid: {error:?}"
        );
        assert_eq!(
            serde_json::to_value(&error).unwrap()["detail"],
            "certificateDate"
        );
    }

    #[tokio::test]
    async fn a_certificate_refused_for_another_reason_has_no_detail() {
        // A certificate valid now, from an authority the client does not trust: unreachable, with
        // no detail, as for a captive portal's (ADR 0022: the page's default hint).
        let trusted = tls::Authority::new("UNIIVERSE test authority");
        let other = tls::Authority::new("UNIIVERSE other authority");
        let now = tls::now();
        let (certificate, key) = other.leaf(now - tls::DAY, now + tls::DAY);
        let address = tls::serve(certificate, key);
        let client = trusting(&trusted, address);
        let call = client.page_call("POST", SYNC_PULL).unwrap();
        let token = Token::parse("test-token-never-in-the-web-view-0000000000").unwrap();
        let error = client
            .request(&call, Some(json!({})), &token)
            .await
            .unwrap_err();
        assert!(matches!(error, Error::Unreachable(None)), "{error:?}");
        assert_eq!(serde_json::to_value(&error).unwrap().get("detail"), None);
    }
}
