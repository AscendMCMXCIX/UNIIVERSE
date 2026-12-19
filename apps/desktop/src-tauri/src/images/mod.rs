//! Images from other hosts, for the web view, through one URI scheme in front of a disk cache
//! (the images decision record, ADR 0014).
//!
//! The web view loads no image from another host itself. The desktop's image seam (7r) rewrites
//! the addresses of Data Dragon's images and of the server's image routes onto this scheme, and
//! the shell answers them from its cache, or fetches them (`Images::serve`, registered in lib.rs):
//!   - `route` parses a request's address against a fixed allowlist, decoding each segment once,
//!     into a `Target`, and rebuilds the upstream address from the parsed parts on a fixed origin;
//!   - `check` accepts an upstream answer only if it is a 200 declared as an image, within its
//!     source's cap, whose bytes sniff as PNG, JPEG, GIF or WebP (SVG only for the branding logo,
//!     and CommunityDragon's crests once D9 lets them through);
//!   - `store` keeps answers on disk in `image-cache/` under the app's cache folder, and nowhere
//!     else, with members' pictures in a folder named after a hash of the session's token;
//!   - `fetch` holds Data Dragon's client (no credential ever), the capped body read, and the
//!     breaker, miss memory, single flight and permits. Members' pictures, the branding and public
//!     pictures are fetched by server.rs, the only module that holds the token: members' through
//!     the server's bearer routes, the others through their public routes with no credential.
//!
//! The sign-in and sign-out commands (commands.rs) move the members' pictures of other sessions
//! into trash (`Images::signed_in`, `Images::signed_out`).

pub mod check;
pub mod fetch;
pub mod memory;
pub mod route;
pub mod store;

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::http::{header, HeaderMap, HeaderValue, Method, Request, Response, StatusCode};

use crate::error::Error;
use crate::server::{PictureGate, Upstream};
use fetch::{Breakers, Failure, Flights, InFlight, Misses, Permits, ReadError, Sent, Slot};
use memory::MemoryPartition;
use route::Origins;
use store::{Entry, Key, Ticket, Written};

pub use store::Store;

/// The scheme's name. The web view asks for `imagecache://localhost/<path>` on Linux and
/// `https://imagecache.localhost/<path>` on Windows, which wry turns back into the first form
/// before the handler sees it (wry-0.58.2/src/custom_protocol_workaround.rs). The name
/// "images" would make WebView2's filter catch real `https://images.<host>` addresses.
pub const SCHEME: &str = "imagecache";

/// The only authority the scheme answers: no port, no user, no other host.
pub const AUTHORITY: &str = "localhost";

/// Every answer carries this policy, errors included: an answer is never a document that could
/// run anything (Tauri counts pages from any registered scheme as local, webview/mod.rs).
pub const SANDBOX: &str = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/// The only window whose image requests are answered: Tauri attaches every registered scheme to
/// every web view, with no permission of its own (manager/webview.rs).
pub const MAIN_WINDOW: &str = crate::window::MAIN;

/// The app's own origin, as its pages are served: by WebView2 with useHttpsScheme at
/// https://tauri.localhost, by the other web views at tauri://localhost. Only CommunityDragon's
/// answers name it, in Access-Control-Allow-Origin, for the role icons the web draws as CSS masks
/// (src/components/role-icon.tsx asks for them with crossOrigin), and only once D9 lets them
/// through: while its cap is zero, no answer carries it.
pub const APP_ORIGIN: &str = if cfg!(windows) {
    "https://tauri.localhost"
} else {
    "tauri://localhost"
};

/// Where an image comes from. Logs name it (with the status, never an address, an id or a token),
/// caps and keys depend on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Source {
    /// Riot's Data Dragon, fetched without credentials.
    DataDragon,
    /// The 15 CommunityDragon files the app builds: parsed, and refused until the owner decides D9.
    CommunityDragon,
    /// A member's picture or banner, through the server's bearer routes (/api/desktop/images/...).
    Member,
    /// The team's branding, through the server's public route, without credentials.
    Branding,
    /// A public lineup's picture or banner, through the server's public routes, without
    /// credentials. Never kept: the web serves them for five minutes, so a player who leaves
    /// stops appearing (src/server/public/image-response.ts).
    Public,
}

impl Source {
    /// The name in an entry's key (store::Key) and in logs. Stable: the native check seeds an
    /// entry with the documented key formula.
    pub fn name(self) -> &'static str {
        match self {
            Source::DataDragon => "ddragon",
            Source::CommunityDragon => "cdragon",
            Source::Member => "member",
            Source::Branding => "branding",
            Source::Public => "public",
        }
    }
}

/// A member's picture: the profile picture or the card banner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Picture {
    Avatar,
    CardBanner,
}

impl Picture {
    /// The routes' folder name: /api/avatars/, /api/card-banners/ and their siblings.
    pub fn folder(self) -> &'static str {
        match self {
            Picture::Avatar => "avatars",
            Picture::CardBanner => "card-banners",
        }
    }
}

/// A request the allowlist accepted (`route::parse`), holding only the parts it checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// A Data Dragon image: its path segments under the origin, decoded and checked. A versioned
    /// path (cdn/{version}/img/...) names one file for good; the others are fetched again after
    /// `Limits::refresh_age`.
    DataDragon {
        segments: Vec<String>,
        versioned: bool,
    },
    /// One of the CommunityDragon files the app builds (D9).
    CommunityDragon { path: &'static str },
    /// A member's picture: a canonical UUID and the digits of `?v=`.
    Member {
        picture: Picture,
        id: String,
        version: String,
    },
    /// A branding image: logo, background or appBackground, each with or without "-static".
    Branding {
        asset: &'static str,
        version: String,
    },
    /// A public lineup's picture: a canonical UUID and the digits of `?v=`.
    Public {
        picture: Picture,
        id: String,
        version: String,
    },
}

impl Target {
    pub fn source(&self) -> Source {
        match self {
            Target::DataDragon { .. } => Source::DataDragon,
            Target::CommunityDragon { .. } => Source::CommunityDragon,
            Target::Member { .. } => Source::Member,
            Target::Branding { .. } => Source::Branding,
            Target::Public { .. } => Source::Public,
        }
    }

    /// Whether the address names one version of the image for good, so its entry never expires:
    /// Data Dragon's cdn/{version}/... paths, and every server picture (each carries `?v=`).
    pub fn versioned(&self) -> bool {
        match self {
            Target::DataDragon { versioned, .. } => *versioned,
            Target::CommunityDragon { .. } => false,
            Target::Member { .. } | Target::Branding { .. } | Target::Public { .. } => true,
        }
    }

    /// Whether an SVG answer is accepted: for the branding logo and its still frame, by the
    /// server's own rule (src/server/branding/upload.ts allows only logos to be SVG, and a still
    /// frame the server does not hold is answered with its logo), and for the ten ranked crests,
    /// which CommunityDragon has only as SVG (D9: refused while its cap is zero).
    pub fn svg_allowed(&self) -> bool {
        match self {
            Target::Branding { asset, .. } => matches!(*asset, "logo" | "logo-static"),
            Target::CommunityDragon { path } => path.ends_with(".svg"),
            _ => false,
        }
    }
}

/// Which session's member pictures may be kept and served (ADR 0006: they follow the session,
/// as the local copy does). The store holds it behind one lock, which a member picture's write
/// and the moves into trash both take.
#[derive(Debug, Default)]
pub struct Partition {
    /// Goes up at every sign-in and sign-out: a fetch that began before is not kept.
    pub generation: u64,
    /// The session whose image request the server answered 401: its requests go no further, and
    /// its folder is not served. The token itself is left alone.
    pub refused: Option<String>,
}

/// The cache's limits, with release defaults; tests shrink them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Limits {
    /// Above this many bytes on disk, the least recently used entries are deleted...
    pub cap: u64,
    /// ...until at most this many remain.
    pub target: u64,
    /// An unversioned entry is fetched again this long after it was fetched (and still answered
    /// if that fails).
    pub refresh_age: Duration,
    /// The waits before each new attempt to rename a finished entry into place: Windows refuses a
    /// rename while another process (an antivirus, the indexer) has the file open.
    pub retry_delays: [Duration; 3],
    /// How long a source stays closed after three failures in a row (fetch::Breakers).
    pub breaker_interval: Duration,
    /// How long a 404 or a refused answer is remembered, so the same request goes out again no
    /// sooner (fetch::Misses).
    pub miss_age: Duration,
    /// The longest a request may take, from its arrival to its answer, waits for a permit or for
    /// another request's fetch of the same image included: past it, 504.
    pub deadline: Duration,
    /// The same for the team's branding, whose files go up to 20 MB.
    pub branding_deadline: Duration,
    /// The largest body accepted from CommunityDragon: `check::COMMUNITY_DRAGON_CAP` in a build.
    /// While it is zero, its files are refused with nothing fetched or kept (D9). Tests set it to
    /// try the fetch that the owner's choice of option A would switch on.
    pub community_dragon_cap: usize,
}

const MIB: u64 = 1024 * 1024;

impl Default for Limits {
    fn default() -> Self {
        Limits {
            cap: 300 * MIB,
            target: 240 * MIB,
            refresh_age: Duration::from_secs(7 * 24 * 60 * 60),
            retry_delays: [
                Duration::from_millis(50),
                Duration::from_millis(100),
                Duration::from_millis(200),
            ],
            breaker_interval: Duration::from_secs(30),
            miss_age: Duration::from_secs(10 * 60),
            deadline: Duration::from_secs(45),
            branding_deadline: Duration::from_secs(150),
            community_dragon_cap: check::COMMUNITY_DRAGON_CAP,
        }
    }
}

impl Limits {
    /// The largest body accepted from `source`, in bytes: its cap (check::cap), CommunityDragon's
    /// from these limits. A source whose cap is zero is refused before any fetch.
    pub fn body_cap(&self, source: Source) -> usize {
        match source {
            Source::CommunityDragon => self.community_dragon_cap,
            other => check::cap(other),
        }
    }

    /// Whether `source`'s images are kept on disk: never a public lineup's (the web serves them
    /// for five minutes), and CommunityDragon's only once its cap is above zero.
    pub fn kept(&self, source: Source) -> bool {
        match source {
            Source::Public => false,
            Source::CommunityDragon => self.community_dragon_cap > 0,
            Source::DataDragon | Source::Member | Source::Branding => true,
        }
    }

    /// The deadline of a request for `source`.
    pub fn deadline_for(&self, source: Source) -> Duration {
        match source {
            Source::Branding => self.branding_deadline,
            _ => self.deadline,
        }
    }
}

/// The image scheme's state, kept by the app (lib.rs: `.manage(images::Images::new(&version))`).
pub struct Images {
    user_agent: String,
    limits: Limits,
    origins: Origins,
    /// Data Dragon's and CommunityDragon's client; None if it could not be built (503 then).
    third_party: Option<reqwest::Client>,
    store: Arc<OnceLock<Store>>,
    /// Members' pictures that may not go to the disk (encryption-gate.md §3.6).
    memory: Arc<MemoryPartition>,
    breakers: Breakers,
    misses: Misses,
    flights: Flights,
    permits: Permits,
}

impl Images {
    /// `version` is the app's own, from its package information (K11): the Data Dragon client
    /// sends it in its User-Agent. No disk work: the store opens at its first use.
    pub fn new(version: &str) -> Self {
        Self::with_limits(version, Limits::default())
    }

    pub fn with_limits(version: &str, limits: Limits) -> Self {
        Self::with_origins(version, limits, Origins::release())
    }

    /// With Data Dragon and CommunityDragon at other origins: the tests' local servers. A build
    /// has `new`, with the release origins: nothing settable changes them.
    pub fn with_origins(version: &str, limits: Limits, origins: Origins) -> Self {
        let user_agent = format!("UNIIVERSE-Desktop/{version}");
        Images {
            third_party: fetch::third_party_client(&user_agent, origins.https()),
            breakers: Breakers::new(limits.breaker_interval),
            misses: Misses::new(limits.miss_age),
            flights: Flights::default(),
            permits: Permits::default(),
            store: Arc::default(),
            memory: Arc::default(),
            user_agent,
            limits,
            origins,
        }
    }

    /// The memory partition of members' pictures.
    pub fn memory(&self) -> &MemoryPartition {
        &self.memory
    }

    /// `UNIIVERSE-Desktop/<version>`, as every request the shell sends names itself.
    pub fn user_agent(&self) -> &str {
        &self.user_agent
    }

    pub fn limits(&self) -> &Limits {
        &self.limits
    }

    /// The disk store, opened once per process at its first use: `cache_dir` gives the app's cache
    /// folder (7q: `app.path().app_cache_dir()`), and the store keeps to its `image-cache` folder.
    /// The first caller runs the first-use scan, and any other waits for it. When the folder
    /// cannot be used, the store passes images through.
    pub fn store(&self, cache_dir: impl FnOnce() -> Option<PathBuf>) -> &Store {
        self.store
            .get_or_init(|| Store::open(cache_dir(), self.limits.clone()))
    }

    /// Opens the store at its first use, on a blocking thread: the first-use scan reads the disk.
    /// False only if that thread failed.
    async fn open_store(
        &self,
        cache_dir: impl FnOnce() -> Option<PathBuf> + Send + 'static,
    ) -> bool {
        if self.store.get().is_some() {
            return true;
        }
        let cell = self.store.clone();
        let limits = self.limits.clone();
        tokio::task::spawn_blocking(move || {
            cell.get_or_init(|| Store::open(cache_dir(), limits));
        })
        .await
        .is_ok()
    }

    /// Runs `work` on the opened store, on a blocking thread. None if the store is not open or the
    /// work failed.
    async fn on_store<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Store) -> T + Send + 'static,
    ) -> Option<T> {
        let cell = self.store.clone();
        tokio::task::spawn_blocking(move || cell.get().map(work))
            .await
            .ok()
            .flatten()
    }

    /// After a sign-in the server accepted: a new generation (a fetch that began before is not
    /// kept), nothing refused, and every other session's folder of members' pictures moved into
    /// trash, then deleted in the background. `session` is the new token's session key
    /// (`server::image_session`); None when it could not be read back, and then no folder is
    /// kept. False if the change could not be made, or a session's folder stayed in v1/private
    /// (development builds note how many); it never fails the sign-in.
    pub async fn signed_in(
        &self,
        session: Option<String>,
        cache_dir: impl FnOnce() -> Option<PathBuf> + Send + 'static,
    ) -> bool {
        let left = self
            .change_partition(cache_dir, move |store| match &session {
                Some(session) => store.signed_in(session),
                None => store.signed_out(),
            })
            .await;
        if left != Some(0) {
            lifecycle_note("sign-in", left);
        }
        left == Some(0)
    }

    /// After a sign-out, whatever the server answered: a new generation, nothing refused, and every
    /// session's folder of members' pictures moved into trash, then deleted in the background.
    /// False if the change could not be made, or a session's folder stayed in v1/private
    /// (development builds note how many); it never fails the sign-out.
    pub async fn signed_out(
        &self,
        cache_dir: impl FnOnce() -> Option<PathBuf> + Send + 'static,
    ) -> bool {
        let left = self.change_partition(cache_dir, Store::signed_out).await;
        if left != Some(0) {
            lifecycle_note("sign-out", left);
        }
        left == Some(0)
    }

    /// Opens the store if this is its first use (so folders left by an earlier run are found),
    /// makes `change` under the partition's lock on a blocking thread and waits for it, so the
    /// folders are out of v1/private when the command answers, then empties trash in the
    /// background. Returns how many session folders `change` left in v1/private (`Store::trash`),
    /// or None if the change could not be made.
    async fn change_partition(
        &self,
        cache_dir: impl FnOnce() -> Option<PathBuf> + Send + 'static,
        change: impl FnOnce(&Store) -> usize + Send + 'static,
    ) -> Option<usize> {
        // The memory partition follows the same generations: emptied at each sign-in and sign-out.
        self.memory.clear();
        if !self.open_store(cache_dir).await {
            return None;
        }
        let left = self.on_store(change).await;
        let cell = self.store.clone();
        tokio::task::spawn_blocking(move || {
            if let Some(store) = cell.get() {
                store.empty_trash();
            }
        });
        left
    }

    /// Empties the trash now, on a blocking thread, waiting at most `limit` (D4 #5: a sign-out
    /// answers with the members' pictures gone from the disk, not only moved). True once the trash
    /// was emptied; false when the store is not open, or it took longer (it then goes on).
    pub async fn empty_trash_now(&self, limit: Duration) -> bool {
        let cell = self.store.clone();
        let emptied =
            tokio::task::spawn_blocking(move || cell.get().map(Store::empty_trash).is_some());
        matches!(tokio::time::timeout(limit, emptied).await, Ok(Ok(true)))
    }

    /// Answers one request of the image scheme, from the window labelled `label`, with what it
    /// may ask of the server (None when this build's server is unusable: `server::Upstream`) and
    /// the app's cache folder (asked for at the store's first use). Refused with nothing fetched: another window
    /// (403), another method (405), a request that does not show it is an image load (403, before
    /// the address is read: `image_load`), an address the allowlist does not parse or a source
    /// whose cap is zero (404, CommunityDragon until D9). Past the deadline, 504. The image is
    /// answered first; what is left (keeping it on disk) is in the `Pending`, which the handler
    /// runs after answering.
    pub async fn serve(
        &self,
        server: Option<Upstream<'_>>,
        label: &str,
        request: &Request<Vec<u8>>,
        cache_dir: impl FnOnce() -> Option<PathBuf> + Send + 'static,
    ) -> (Response<Vec<u8>>, Pending) {
        if label != MAIN_WINDOW {
            return refused(StatusCode::FORBIDDEN);
        }
        if request.method() != Method::GET {
            return refused(StatusCode::METHOD_NOT_ALLOWED);
        }
        if !image_load(request.headers()) {
            return refused(StatusCode::FORBIDDEN);
        }
        let Some(target) = route::parse(request.uri()) else {
            return refused(StatusCode::NOT_FOUND);
        };
        let source = target.source();
        if self.limits.body_cap(source) == 0 {
            return refused(StatusCode::NOT_FOUND);
        }
        let deadline = self.limits.deadline_for(source);
        match tokio::time::timeout(deadline, self.answer(server, target, cache_dir)).await {
            Ok(answered) => answered,
            Err(_) => {
                note(source, StatusCode::GATEWAY_TIMEOUT, "deadline");
                refused(StatusCode::GATEWAY_TIMEOUT)
            }
        }
    }

    /// `serve` for an address the allowlist accepted, within its deadline.
    async fn answer(
        &self,
        server: Option<Upstream<'_>>,
        target: Target,
        cache_dir: impl FnOnce() -> Option<PathBuf> + Send + 'static,
    ) -> (Response<Vec<u8>>, Pending) {
        let source = target.source();
        let third_party = matches!(source, Source::DataDragon | Source::CommunityDragon);
        let server = match server {
            Some(server) => Some(server),
            None if third_party => None,
            None => return refused(StatusCode::SERVICE_UNAVAILABLE),
        };
        let origin = server
            .filter(|_| !third_party)
            .map(|server| server.origin());
        let Some(upstream) = target.upstream_on(origin, &self.origins) else {
            return refused(StatusCode::NOT_FOUND);
        };
        let key = Key::of(source, &upstream);
        // In a Memory process (or a blocked start), a member's picture is neither read from the
        // disk nor written to it: the memory partition alone (encryption-gate.md §3.6).
        let memory_only = source == Source::Member
            && server
                .and_then(|server| server.gate())
                .is_some_and(|gate| gate.memory_only());
        let memory_generation = self.memory.generation();
        // A member's picture belongs to the live session, named by its token's hash: none is
        // asked for, or read from disk, while no session is live.
        let session = match (source, server) {
            (Source::Member, Some(server)) => match server.member_session().await {
                Ok(Some(session)) => Some(session),
                Ok(None) => return refused(StatusCode::UNAUTHORIZED),
                Err(_) => return refused(StatusCode::SERVICE_UNAVAILABLE),
            },
            _ => None,
        };
        if !self.open_store(cache_dir).await {
            return refused(StatusCode::INTERNAL_SERVER_ERROR);
        }
        let looked = self
            .on_store({
                let (target, key) = (target.clone(), key.clone());
                move |store| {
                    let ticket = match session {
                        Some(session) => Some(store.ticket(&session).ok_or(())?),
                        None => None,
                    };
                    let entry = if memory_only {
                        None
                    } else {
                        store.read(&target, &key, ticket.as_ref())
                    };
                    Ok((ticket, entry))
                }
            })
            .await;
        let (ticket, mut cached) = match looked {
            Some(Ok(found)) => found,
            // Its session was refused: no request goes out for it, and its folder is not read.
            Some(Err(())) => return refused(StatusCode::UNAUTHORIZED),
            None => return refused(StatusCode::INTERNAL_SERVER_ERROR),
        };
        if let Some(entry) = cached
            .as_ref()
            .filter(|e| e.fresh(&target, now(), &self.limits))
        {
            return (image(&target, entry), Pending::default());
        }
        // A member's picture kept in memory: in a Memory process, and in a Disk process for those
        // the disk could not take.
        if let Some(ticket) = &ticket {
            if let Some(entry) = self.memory.get(ticket.session(), &key) {
                if entry.fresh(&target, now(), &self.limits) {
                    return (image(&target, &entry), Pending::default());
                }
                cached = cached.or(Some(entry));
            }
        }
        let slot = Slot {
            session: ticket.as_ref().map(|ticket| ticket.session().to_owned()),
            key: key.clone(),
        };
        // One fetch at a time for an image that is kept: a request that waited reads the disk
        // again, where the one it waited for may have kept it.
        let mut flight = None;
        if self.limits.kept(source) && !memory_only {
            let (held, waited) = self.flights.enter(slot.clone()).await;
            flight = Some(held);
            if waited {
                let again = self
                    .on_store({
                        let (target, key, ticket) = (target.clone(), key.clone(), ticket.clone());
                        move |store| store.read(&target, &key, ticket.as_ref())
                    })
                    .await
                    .flatten();
                if let Some(entry) = again
                    .as_ref()
                    .filter(|e| e.fresh(&target, now(), &self.limits))
                {
                    return (image(&target, entry), Pending::default());
                }
                cached = again.or(cached);
            }
        }
        if let Some(status) = self.misses.remembered(&slot, Instant::now()) {
            return (
                fallback(&target, cached, status_of(status)),
                Pending::default(),
            );
        }
        if !self.breakers.allows(source, Instant::now()) {
            note(source, StatusCode::SERVICE_UNAVAILABLE, "breaker open");
            return (
                fallback(&target, cached, StatusCode::SERVICE_UNAVAILABLE),
                Pending::default(),
            );
        }
        let Some(_permit) = self.permits.acquire(source).await else {
            return (
                fallback(&target, cached, StatusCode::SERVICE_UNAVAILABLE),
                Pending::default(),
            );
        };
        // The waits above (for another fetch of the same image, then for this permit) can be long:
        // what changed meanwhile is checked again before anything goes out. A member's picture
        // goes no further if its session was refused, or a sign-in or a sign-out came, since it
        // began; nothing goes out to a source that failures closed meanwhile.
        if let Some(held) = ticket.clone() {
            match self.on_store(move |store| store.current(&held)).await {
                Some(true) => {}
                Some(false) => return refused(StatusCode::UNAUTHORIZED),
                None => return refused(StatusCode::INTERNAL_SERVER_ERROR),
            }
        }
        if !self.breakers.allows(source, Instant::now()) {
            note(source, StatusCode::SERVICE_UNAVAILABLE, "breaker open");
            return (
                fallback(&target, cached, StatusCode::SERVICE_UNAVAILABLE),
                Pending::default(),
            );
        }
        let (used, sent) = match (source, server) {
            (Source::DataDragon | Source::CommunityDragon, _) => {
                let Some(client) = &self.third_party else {
                    return (
                        fallback(&target, cached, StatusCode::SERVICE_UNAVAILABLE),
                        Pending::default(),
                    );
                };
                (None, Sent::from(client.get(upstream).send().await))
            }
            (Source::Member, Some(server)) => match server.fetch_member_image(&target).await {
                Ok((used, sent)) => (Some(used), sent),
                Err(Error::SignedOut) => return refused(StatusCode::UNAUTHORIZED),
                Err(_) => return refused(StatusCode::SERVICE_UNAVAILABLE),
            },
            (Source::Branding | Source::Public, Some(server)) => {
                match server.fetch_public_image(&target).await {
                    Ok(sent) => (None, sent),
                    Err(_) => return refused(StatusCode::NOT_FOUND),
                }
            }
            (_, None) => return refused(StatusCode::SERVICE_UNAVAILABLE),
        };
        let response = match sent {
            Sent::Answer(response) => response,
            Sent::Failed(failure) => {
                self.breakers.failed(source, Instant::now());
                let status = failed_status(failure);
                note(source, status, "no answer");
                return (fallback(&target, cached, status), Pending::default());
            }
        };
        let status = response.status();
        if status.is_server_error() {
            self.breakers.failed(source, Instant::now());
            note(source, status, "server error");
            return (
                fallback(&target, cached, StatusCode::BAD_GATEWAY),
                Pending::default(),
            );
        }
        self.breakers.answered(source);
        match status.as_u16() {
            200 => {}
            // The server refused this session's picture: its session's pictures are asked for no
            // more and its folder is not served. The token is left alone (server.rs).
            401 if source == Source::Member => {
                if let Some(used) = used {
                    self.on_store(move |store| store.refuse(&used)).await;
                }
                note(source, status, "session refused");
                return refused(StatusCode::UNAUTHORIZED);
            }
            // K17: the server's version gate. Neither the session's fault nor the image's: nothing
            // is refused, kept or remembered, and the next request asks again.
            426 => {
                note(source, status, "version refused");
                return (
                    fallback(&target, cached, StatusCode::BAD_GATEWAY),
                    Pending::default(),
                );
            }
            404 => {
                return (
                    self.missed(&target, slot, cached, StatusCode::NOT_FOUND),
                    Pending::default(),
                )
            }
            _ => {
                note(source, status, "refused answer");
                return (
                    self.missed(&target, slot, cached, StatusCode::BAD_GATEWAY),
                    Pending::default(),
                );
            }
        }
        let declared = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let cap = self.limits.body_cap(source);
        let body = match fetch::read_capped(response, cap).await {
            Ok(body) => body,
            Err(ReadError::TooLarge) => {
                note(source, StatusCode::BAD_GATEWAY, "too large");
                return (
                    self.missed(&target, slot, cached, StatusCode::BAD_GATEWAY),
                    Pending::default(),
                );
            }
            Err(ReadError::Failed(failure)) => {
                self.breakers.failed(source, Instant::now());
                let status = failed_status(failure);
                note(source, status, "answer cut off");
                return (fallback(&target, cached, status), Pending::default());
            }
        };
        let kind = match check::check_within(&target, 200, declared.as_deref(), &body, cap) {
            Ok(kind) => kind,
            Err(_) => {
                note(source, StatusCode::BAD_GATEWAY, "not an image");
                return (
                    self.missed(&target, slot, cached, StatusCode::BAD_GATEWAY),
                    Pending::default(),
                );
            }
        };
        let entry = Entry {
            kind,
            fetched_at: now(),
            body,
        };
        let answer = image(&target, &entry);
        let keep = self.limits.kept(source) && same_session(ticket.as_ref(), used.as_deref());
        // A member's picture that may not go to the disk goes to the memory partition, for the
        // session it was fetched for, if no sign-in or sign-out came since its fetch began.
        let memory = ticket.as_ref().map(|ticket| MemoryHold {
            partition: Arc::clone(&self.memory),
            generation: memory_generation,
            session: ticket.session().to_owned(),
        });
        let write = keep.then(|| Write {
            store: self.store.clone(),
            target,
            key,
            entry,
            ticket,
            memory,
            disk: !memory_only,
        });
        (answer, Pending { write, flight })
    }

    /// A 404 or a refused answer: remembered (but never a public lineup's, whose pictures change
    /// within minutes), then answered with the entry on disk if there is one, else `status`.
    fn missed(
        &self,
        target: &Target,
        slot: Slot,
        cached: Option<Entry>,
        status: StatusCode,
    ) -> Response<Vec<u8>> {
        if target.source() != Source::Public {
            self.misses.remember(slot, status.as_u16(), Instant::now());
        }
        fallback(target, cached, status)
    }
}

/// What is left once a request is answered: keeping the image on disk, then letting the next
/// request for it in. The handler answers first, then runs `keep`.
#[derive(Default)]
pub struct Pending {
    write: Option<Write>,
    flight: Option<InFlight>,
}

struct Write {
    store: Arc<OnceLock<Store>>,
    target: Target,
    key: Key,
    entry: Entry,
    ticket: Option<Ticket>,
    /// A member's picture: where it goes when the disk may not take it.
    memory: Option<MemoryHold>,
    /// Whether the disk may take it at all: false in a Memory process.
    disk: bool,
}

/// A member's picture's place in the memory partition: its session, and the partition's
/// generation when its fetch began.
struct MemoryHold {
    partition: Arc<MemoryPartition>,
    generation: u64,
    session: String,
}

impl Pending {
    /// Keeps the image (on a blocking thread), then lets the next request for it in. A member's
    /// picture goes to the disk only where `gate` (the drive's protection; none in the image tests)
    /// lets it, asked just before the write in a process that holds the instance lock (`held`);
    /// otherwise to the memory partition. What became of the write, or None when there was
    /// nothing to keep.
    pub async fn keep(self, gate: Option<&dyn PictureGate>, held: bool) -> Option<Written> {
        let Pending { write, flight } = self;
        let written = match write {
            Some(write) => {
                let to_disk = write.disk
                    && match (&write.memory, gate) {
                        (Some(_), Some(gate)) => gate.disk_write(held).await,
                        _ => true,
                    };
                match (to_disk, write.memory) {
                    (false, Some(hold)) => Some(
                        if hold.partition.put(
                            hold.generation,
                            &hold.session,
                            write.key,
                            write.entry,
                        ) {
                            Written::InMemory
                        } else {
                            Written::Dropped
                        },
                    ),
                    (false, None) => Some(Written::NotKept),
                    (true, _) => tokio::task::spawn_blocking(move || {
                        write.store.get().map(|store| {
                            store.write(
                                &write.target,
                                &write.key,
                                &write.entry,
                                write.ticket.as_ref(),
                            )
                        })
                    })
                    .await
                    .ok()
                    .flatten(),
                }
            }
            None => None,
        };
        drop(flight);
        written
    }
}

/// Whether a fetched image may be kept under `ticket`: a member's picture only in the folder of
/// the session whose token fetched it (`used`, that token's session key), since a sign-in may have
/// come between the ticket and the fetch.
fn same_session(ticket: Option<&Ticket>, used: Option<&str>) -> bool {
    match (ticket, used) {
        (Some(ticket), Some(used)) => ticket.session() == used,
        _ => true,
    }
}

/// Seconds since 1970, as entries are dated.
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

fn refused(status: StatusCode) -> (Response<Vec<u8>>, Pending) {
    (empty(status), Pending::default())
}

/// Whether a request shows that it is an image load (an <img>, a CSS image, a preload of one), the
/// only request the scheme answers (ADR 0023, amending ADR 0014). In WebView2 a navigation to an
/// image address reaches the handler too: wry asks WebView2 for the scheme's requests in every
/// resource context, documents included, and the navigation policy's cancel does not stop the
/// request (the native check's imageNavigation, M1-EXIT-1). So the rule fails closed:
///   - refused when anything shows a navigation: an Upgrade-Insecure-Requests or Sec-Fetch-User
///     header, a Sec-Fetch-Mode other than no-cors or cors, or an Accept that begins with
///     text/html;
///   - otherwise answered only when it shows an image load: a Sec-Fetch-Dest of image wherever
///     that header is sent (any other destination is refused), and without it an Accept that
///     begins with image/. A request that shows neither, with no Accept, is refused.
///
/// Both web views send an image load's Accept, so the rule needs nothing a platform lacks.
/// WebKitGTK gives the handler "image/webp,video/*;q=0.8,image/png,image/svg+xml,image/*;q=0.8,
/// */*;q=0.5" for an image, and "text/html,application/xhtml+xml,..." with
/// Upgrade-Insecure-Requests for a navigation, and no Sec-Fetch-* header (seen in the release
/// shell on Linux). Chromium sends "image/avif,image/webp,image/apng,image/svg+xml,image/*,
/// */*;q=0.8" for an image, and "text/html,..." with Upgrade-Insecure-Requests for a navigation;
/// that WebView2 passes them to the handler is for the native check on Windows to confirm. A value
/// that is not visible ASCII is read as empty, so it never shows an image load.
pub fn image_load(headers: &HeaderMap) -> bool {
    let values = |name: &str| -> Vec<String> {
        headers
            .get_all(name)
            .iter()
            .map(|value| {
                value
                    .to_str()
                    .unwrap_or_default()
                    .trim()
                    .to_ascii_lowercase()
            })
            .collect()
    };
    let accepts = values("accept");
    let navigation = headers.contains_key("upgrade-insecure-requests")
        || headers.contains_key("sec-fetch-user")
        || values("sec-fetch-mode")
            .iter()
            .any(|mode| mode != "no-cors" && mode != "cors")
        || accepts.iter().any(|accept| accept.starts_with("text/html"));
    if navigation {
        return false;
    }
    let destinations = values("sec-fetch-dest");
    if !destinations.is_empty() {
        return destinations
            .iter()
            .all(|destination| destination == "image");
    }
    !accepts.is_empty() && accepts.iter().all(|accept| accept.starts_with("image/"))
}

fn status_of(code: u16) -> StatusCode {
    StatusCode::from_u16(code).unwrap_or(StatusCode::BAD_GATEWAY)
}

/// No answer: 504 when it took too long, 502 otherwise.
fn failed_status(failure: Failure) -> StatusCode {
    match failure {
        Failure::Timeout => StatusCode::GATEWAY_TIMEOUT,
        Failure::Connect | Failure::Broken => StatusCode::BAD_GATEWAY,
    }
}

/// The entry on disk, stale as it may be, rather than nothing; else an empty `status`.
fn fallback(target: &Target, cached: Option<Entry>, status: StatusCode) -> Response<Vec<u8>> {
    match cached {
        Some(entry) => image(target, &entry),
        None => empty(status),
    }
}

/// An image: its bytes, the type they sniffed as, and the headers every answer carries. Only a
/// CommunityDragon file names the app's origin as one that may read it (`APP_ORIGIN`).
fn image(target: &Target, entry: &Entry) -> Response<Vec<u8>> {
    let mut response = empty(StatusCode::OK);
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(entry.kind.content_type()),
    );
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(entry.body.len()));
    if target.source() == Source::CommunityDragon {
        headers.insert(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            HeaderValue::from_static(APP_ORIGIN),
        );
    }
    *response.body_mut() = entry.body.clone();
    response
}

/// In development builds, a line when a sign-in's or a sign-out's change to the members'
/// pictures could not be made (`left` None) or left session folders in v1/private: `step` is
/// fixed text, and the line gives a count, never a folder's name, a path or a token.
fn lifecycle_note(step: &'static str, left: Option<usize>) {
    if cfg!(debug_assertions) {
        eprintln!("{}", lifecycle_line(step, left));
    }
}

fn lifecycle_line(step: &'static str, left: Option<usize>) -> String {
    match left {
        Some(left) => format!(
            "[images] {step}: {left} session folder(s) of members' pictures could be neither moved nor deleted"
        ),
        None => format!("[images] {step}: the members' pictures could not be moved"),
    }
}

/// In development builds, a line about an answer that was not an image: the source, the status
/// and a fixed reason, never an address, an id or a token.
fn note(source: Source, status: StatusCode, why: &'static str) {
    if cfg!(debug_assertions) {
        eprintln!("{}", describe(source, status, why));
    }
}

fn describe(source: Source, status: StatusCode, why: &'static str) -> String {
    format!("[images] {}: {} ({why})", source.name(), status.as_u16())
}

/// How a scheme request is answered: wry's responder (a boxed `FnOnce`, tauri-2.13.0/src/app.rs).
pub type Respond = Box<dyn FnOnce(Response<Vec<u8>>) + Send>;

/// Answers a scheme request exactly once. wry finishes a request only when its responder is
/// called (WebView2's deferral, WebKitGTK's finish), so a responder dropped without an answer, on
/// an early return or a panic, would leave the image waiting forever: the guard answers an empty
/// 500 when it is dropped unanswered.
pub struct ResponderGuard(Option<Respond>);

impl ResponderGuard {
    pub fn new(respond: Respond) -> Self {
        ResponderGuard(Some(respond))
    }

    pub fn respond(mut self, response: Response<Vec<u8>>) {
        if let Some(respond) = self.0.take() {
            respond(response);
        }
    }
}

impl Drop for ResponderGuard {
    fn drop(&mut self) {
        if let Some(respond) = self.0.take() {
            respond(empty(StatusCode::INTERNAL_SERVER_ERROR));
        }
    }
}

/// An answer with no body, so the image fires 'error' and the page's own fallback shows. It
/// carries the headers every answer carries: nothing kept, nothing sniffed, nothing run.
pub fn empty(status: StatusCode) -> Response<Vec<u8>> {
    let mut response = Response::new(Vec::new());
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from_static("0"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(SANDBOX),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    fn assert_send_sync<T: Send + Sync>() {}

    #[test]
    fn the_state_can_be_managed_and_the_guard_moved_into_a_task() {
        assert_send_sync::<Images>();
        fn assert_send<T: Send>() {}
        assert_send::<ResponderGuard>();
    }

    #[test]
    fn the_constructor_takes_the_app_s_version_for_the_user_agent() {
        assert_eq!(
            Images::new("9.8.7-test.1").user_agent(),
            "UNIIVERSE-Desktop/9.8.7-test.1"
        );
        assert_eq!(Images::new("2.1.0").user_agent(), "UNIIVERSE-Desktop/2.1.0");
        assert_eq!(Images::new("2.1.0").limits(), &Limits::default());
    }

    #[test]
    fn the_store_opens_at_its_first_use_once_inside_image_cache() {
        let dir = tempfile::tempdir().unwrap();
        let images = Images::with_limits("1.0.0", Limits::default());
        // new() did no disk work.
        assert!(!dir.path().join("image-cache").exists());
        let store = images.store(|| Some(dir.path().to_path_buf()));
        assert!(store.usable());
        assert!(dir.path().join("image-cache/v1/public").is_dir());
        // Once per process: a later caller gets the same store, and its folder is never asked for.
        let other = tempfile::tempdir().unwrap();
        let again = images.store(|| Some(other.path().to_path_buf()));
        assert!(std::ptr::eq(store, again));
        assert!(!other.path().join("image-cache").exists());
    }

    #[test]
    fn release_limits() {
        let limits = Limits::default();
        assert_eq!(limits.cap, 300 * 1024 * 1024);
        assert_eq!(limits.target, 240 * 1024 * 1024);
        assert_eq!(limits.refresh_age, Duration::from_secs(604_800));
        assert_eq!(limits.retry_delays.map(|d| d.as_millis()), [50, 100, 200]);
        assert_eq!(limits.breaker_interval, Duration::from_secs(30));
        assert_eq!(limits.miss_age, Duration::from_secs(600));
        assert_eq!(limits.deadline, Duration::from_secs(45));
        assert_eq!(limits.branding_deadline, Duration::from_secs(150));
        // D9: CommunityDragon refused, its cap zero, until the owner chooses option A.
        assert_eq!(limits.community_dragon_cap, 0);
        assert_eq!(limits.community_dragon_cap, check::COMMUNITY_DRAGON_CAP);
    }

    #[test]
    fn each_source_has_its_cap_its_deadline_and_its_keeping() {
        let limits = Limits::default();
        for (source, cap, deadline, kept) in [
            (Source::DataDragon, 4 * 1024 * 1024, 45, true),
            (Source::CommunityDragon, 0, 45, false),
            (Source::Member, 1024 * 1024, 45, true),
            (Source::Branding, 24 * 1024 * 1024, 150, true),
            (Source::Public, 1024 * 1024, 45, false),
        ] {
            assert_eq!(limits.body_cap(source), cap, "{source:?}");
            assert_eq!(
                limits.deadline_for(source),
                Duration::from_secs(deadline),
                "{source:?}"
            );
            assert_eq!(limits.kept(source), kept, "{source:?}");
        }
        // Lifting D9's refusal: CommunityDragon fetched within its cap, and kept.
        let lifted = Limits {
            community_dragon_cap: 64 * 1024,
            ..Limits::default()
        };
        assert_eq!(lifted.body_cap(Source::CommunityDragon), 64 * 1024);
        assert!(lifted.kept(Source::CommunityDragon));
        assert!(!lifted.kept(Source::Public));
    }

    /// The answers a test responder was given.
    type Answers = Arc<Mutex<Vec<Response<Vec<u8>>>>>;

    fn recorder() -> (Respond, Answers) {
        let answers = Arc::new(Mutex::new(Vec::new()));
        let seen = answers.clone();
        (
            Box::new(move |response| seen.lock().unwrap().push(response)),
            answers,
        )
    }

    #[test]
    fn an_unanswered_guard_answers_an_empty_500_when_dropped() {
        let (respond, answers) = recorder();
        drop(ResponderGuard::new(respond));
        let answers = answers.lock().unwrap();
        assert_eq!(answers.len(), 1);
        assert_eq!(answers[0].status(), StatusCode::INTERNAL_SERVER_ERROR);
        assert!(answers[0].body().is_empty());
        assert_eq!(
            answers[0].headers()[header::CONTENT_SECURITY_POLICY],
            SANDBOX
        );
    }

    #[test]
    fn an_answered_guard_answers_once() {
        let (respond, answers) = recorder();
        ResponderGuard::new(respond).respond(empty(StatusCode::NOT_FOUND));
        let answers = answers.lock().unwrap();
        assert_eq!(answers.len(), 1);
        assert_eq!(answers[0].status(), StatusCode::NOT_FOUND);
    }

    #[test]
    fn a_task_that_panics_still_answers() {
        let (respond, answers) = recorder();
        let guard = ResponderGuard::new(respond);
        let outcome = std::thread::spawn(move || {
            let _guard = guard;
            panic!("a synthetic failure inside the handler");
        })
        .join();
        assert!(outcome.is_err());
        let answers = answers.lock().unwrap();
        assert_eq!(answers.len(), 1);
        assert_eq!(answers[0].status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[test]
    fn an_empty_answer_is_never_a_document() {
        for status in [
            StatusCode::UNAUTHORIZED,
            StatusCode::FORBIDDEN,
            StatusCode::NOT_FOUND,
            StatusCode::METHOD_NOT_ALLOWED,
            StatusCode::BAD_GATEWAY,
            StatusCode::SERVICE_UNAVAILABLE,
            StatusCode::GATEWAY_TIMEOUT,
        ] {
            let response = empty(status);
            assert_eq!(response.status(), status);
            assert!(response.body().is_empty());
            let headers = response.headers();
            assert_eq!(headers[header::CONTENT_LENGTH], "0");
            assert_eq!(headers[header::CACHE_CONTROL], "no-store");
            assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
            assert_eq!(headers[header::CONTENT_SECURITY_POLICY], SANDBOX);
            assert!(headers.get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());
            assert!(headers.get(header::CONTENT_TYPE).is_none());
        }
    }

    fn headers(pairs: &[(&'static str, &[u8])]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.append(*name, HeaderValue::from_bytes(value).unwrap());
        }
        map
    }

    #[test]
    fn only_a_request_that_shows_an_image_load_is_one() {
        const WEBKIT_IMAGE: &[u8] =
            b"image/webp,video/*;q=0.8,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5";
        const CHROMIUM_IMAGE: &[u8] =
            b"image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8";
        const WEBKIT_DOCUMENT: &[u8] =
            b"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
        const CHROMIUM_DOCUMENT: &[u8] = b"text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7";
        let loads: &[&[(&str, &[u8])]] = &[
            &[("accept", WEBKIT_IMAGE)],
            &[("accept", CHROMIUM_IMAGE)],
            &[("accept", b"image/png")],
            &[("accept", b" Image/PNG ")],
            &[("sec-fetch-dest", b"image"), ("sec-fetch-mode", b"no-cors")],
            &[
                ("accept", CHROMIUM_IMAGE),
                ("sec-fetch-dest", b"image"),
                ("sec-fetch-mode", b"cors"),
                ("sec-fetch-site", b"cross-site"),
            ],
            // A destination of image wins over an Accept that shows nothing.
            &[("accept", b"*/*"), ("sec-fetch-dest", b"image")],
        ];
        for pairs in loads {
            assert!(image_load(&headers(pairs)), "{pairs:?}");
        }
        let not_loads: &[&[(&str, &[u8])]] = &[
            // Nothing shows an image load.
            &[],
            &[("accept", b"*/*")],
            &[("accept", b"")],
            &[("user-agent", b"Mozilla/5.0")],
            // A navigation, as each web view sends it.
            &[
                ("accept", WEBKIT_DOCUMENT),
                ("upgrade-insecure-requests", b"1"),
            ],
            &[
                ("accept", CHROMIUM_DOCUMENT),
                ("upgrade-insecure-requests", b"1"),
            ],
            &[("accept", CHROMIUM_DOCUMENT)],
            // One sign of a navigation is enough, whatever else the request shows.
            &[
                ("accept", CHROMIUM_IMAGE),
                ("upgrade-insecure-requests", b"1"),
            ],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-user", b"?1")],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-mode", b"navigate")],
            &[
                ("sec-fetch-dest", b"image"),
                ("sec-fetch-mode", b"navigate"),
            ],
            &[
                ("sec-fetch-dest", b"image"),
                ("sec-fetch-mode", b"nested-navigate"),
            ],
            &[
                ("sec-fetch-dest", b"image"),
                ("sec-fetch-mode", b"same-origin"),
            ],
            &[("accept", b"text/html"), ("sec-fetch-dest", b"image")],
            // Any destination but an image's.
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-dest", b"document")],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-dest", b"iframe")],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-dest", b"frame")],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-dest", b"embed")],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-dest", b"object")],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-dest", b"empty")],
            &[("accept", CHROMIUM_IMAGE), ("sec-fetch-dest", b"")],
            // Two values of a header: every one must show an image load.
            &[("accept", CHROMIUM_IMAGE), ("accept", b"text/html")],
            &[("accept", CHROMIUM_IMAGE), ("accept", b"*/*")],
            &[
                ("sec-fetch-dest", b"image"),
                ("sec-fetch-dest", b"document"),
            ],
            // A value that is not visible ASCII is read as empty.
            &[("accept", b"image/png\xff")],
            &[("sec-fetch-dest", b"image\xff")],
        ];
        for pairs in not_loads {
            assert!(!image_load(&headers(pairs)), "{pairs:?}");
        }
    }

    /// M1-NAT-1: a sign-in or a sign-out that leaves a session's folder in v1/private says so,
    /// and one that moves every folder out says that.
    #[cfg(unix)]
    #[test]
    fn a_sign_in_or_out_that_leaves_a_session_s_folder_says_so() {
        const SESSION: &str = "0123456789abcdef0123456789abcdef";
        const OTHER: &str = "fedcba9876543210fedcba9876543210";
        let dir = tempfile::tempdir().unwrap();
        let held = dir
            .path()
            .join(store::FOLDER)
            .join("v1/private")
            .join(SESSION);
        std::fs::create_dir_all(&held).unwrap();
        std::fs::write(held.join(format!("{}.img", "a".repeat(40))), b"x").unwrap();
        let Some(refusing) = store::tests::refuse_changes(&held) else {
            eprintln!("skipped: no folder here refuses changes to this account");
            return;
        };
        let images = Images::with_limits(
            "1.0.0",
            Limits {
                retry_delays: [Duration::ZERO; 3],
                ..Limits::default()
            },
        );
        let cache = || {
            let dir = dir.path().to_path_buf();
            move || Some(dir)
        };
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        assert!(
            !runtime.block_on(images.signed_in(Some(OTHER.into()), cache())),
            "sign-in left a folder and said it moved them all"
        );
        assert!(
            !runtime.block_on(images.signed_out(cache())),
            "sign-out left a folder and said it moved them all"
        );
        assert!(held.is_dir());
        drop(refusing);
        assert!(runtime.block_on(images.signed_out(cache())));
        assert!(!held.exists());
    }

    #[test]
    fn a_member_s_picture_is_kept_only_for_the_session_whose_token_fetched_it() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(Some(dir.path().to_path_buf()), Limits::default());
        let session = "0123456789abcdef0123456789abcdef";
        let ticket = store.ticket(session).unwrap();
        assert!(same_session(Some(&ticket), Some(session)));
        assert!(!same_session(
            Some(&ticket),
            Some("fedcba9876543210fedcba9876543210")
        ));
        // Images that belong to no session.
        assert!(same_session(None, None));
    }

    #[test]
    fn a_sign_in_s_or_out_s_note_gives_a_count_only() {
        assert_eq!(
            lifecycle_line("sign-out", Some(2)),
            "[images] sign-out: 2 session folder(s) of members' pictures could be neither moved nor deleted"
        );
        assert_eq!(
            lifecycle_line("sign-in", None),
            "[images] sign-in: the members' pictures could not be moved"
        );
    }

    #[test]
    fn a_note_names_the_source_and_the_status_only() {
        assert_eq!(
            describe(Source::Member, StatusCode::UNAUTHORIZED, "session refused"),
            "[images] member: 401 (session refused)"
        );
        assert_eq!(
            describe(Source::DataDragon, StatusCode::GATEWAY_TIMEOUT, "deadline"),
            "[images] ddragon: 504 (deadline)"
        );
    }

    #[test]
    fn only_community_dragon_s_answers_name_the_app_s_origin() {
        let entry = Entry {
            kind: check::Kind::Png,
            fetched_at: 1,
            body: check::samples::png(),
        };
        let id = || "00000000-0000-4000-8000-000000000001".to_owned();
        for target in [
            Target::DataDragon {
                segments: vec![],
                versioned: true,
            },
            Target::Member {
                picture: Picture::Avatar,
                id: id(),
                version: "1".into(),
            },
            Target::Branding {
                asset: "logo",
                version: "1".into(),
            },
            Target::Public {
                picture: Picture::Avatar,
                id: id(),
                version: "1".into(),
            },
        ] {
            let response = image(&target, &entry);
            assert!(
                response
                    .headers()
                    .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                    .is_none(),
                "{target:?}"
            );
        }
        let crest = image(&Target::CommunityDragon { path: "x" }, &entry);
        assert_eq!(
            crest.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            APP_ORIGIN
        );
        // The origin the app's pages are served from: https://tauri.localhost by WebView2 with
        // useHttpsScheme, tauri://localhost by the other web views.
        if cfg!(windows) {
            assert_eq!(APP_ORIGIN, "https://tauri.localhost");
        } else {
            assert_eq!(APP_ORIGIN, "tauri://localhost");
        }
    }

    #[test]
    fn only_the_branding_logo_and_the_ranked_crests_may_be_svg() {
        let branding = |asset| Target::Branding {
            asset,
            version: "1".into(),
        };
        assert!(branding("logo").svg_allowed());
        assert!(branding("logo-static").svg_allowed());
        for asset in [
            "background",
            "background-static",
            "appBackground",
            "appBackground-static",
        ] {
            assert!(!branding(asset).svg_allowed(), "{asset}");
        }
        let member = Target::Member {
            picture: Picture::Avatar,
            id: "00000000-0000-4000-8000-000000000001".into(),
            version: "1".into(),
        };
        assert!(!member.svg_allowed());
        assert!(!Target::DataDragon {
            segments: vec!["cdn".into(), "x.svg".into()],
            versioned: false
        }
        .svg_allowed());
        // The crests are SVG files; the position icons are PNG.
        let crest = "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/iron.svg";
        let icon = "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-top.png";
        assert!(Target::CommunityDragon { path: crest }.svg_allowed());
        assert!(!Target::CommunityDragon { path: icon }.svg_allowed());
    }

    #[test]
    fn server_pictures_are_versioned_and_so_is_data_dragon_s_cdn_version_path() {
        let ddragon = |versioned| Target::DataDragon {
            segments: vec![],
            versioned,
        };
        assert!(ddragon(true).versioned());
        assert!(!ddragon(false).versioned());
        assert!(!Target::CommunityDragon { path: "x" }.versioned());
        assert!(Target::Branding {
            asset: "logo",
            version: "1".into()
        }
        .versioned());
        assert!(Target::Public {
            picture: Picture::CardBanner,
            id: "00000000-0000-4000-8000-000000000001".into(),
            version: "1".into(),
        }
        .versioned());
    }
}
