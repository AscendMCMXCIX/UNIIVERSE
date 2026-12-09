//! Images from other hosts, for the web view, through one URI scheme in front of a disk cache
//! (the images decision record, ADR 0014).
//!
//! The web view loads no image from another host itself. The desktop's image seam (7r) rewrites
//! the addresses of Data Dragon's images and of the server's image routes onto this scheme, and
//! the shell answers them from its cache, or fetches them:
//!   - `route` parses a request's address against a fixed allowlist, decoding each segment once,
//!     into a `Target`, and rebuilds the upstream address from the parsed parts on a fixed origin;
//!   - `check` accepts an upstream answer only if it is a 200 declared as an image, within its
//!     source's cap, whose bytes sniff as PNG, JPEG, GIF or WebP (SVG only for the branding logo);
//!   - `store` keeps answers on disk in `image-cache/` under the app's cache folder, and nowhere
//!     else, with members' pictures in a folder named after a hash of the session's token.
//!
//! This step (7p) builds the module and tests it alone: no network, no scheme registration, no
//! command and no capability. 7q adds the fetches, `Images::serve`, the scheme's registration in
//! lib.rs and the sign-in and sign-out hooks in commands.rs.

pub mod check;
pub mod route;
pub mod store;

use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::Duration;

use tauri::http::{header, HeaderValue, Response, StatusCode};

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

    /// Whether an SVG answer is accepted: only for the branding logo and its still frame, by the
    /// server's own rule (src/server/branding/upload.ts allows only logos to be SVG, and a still
    /// frame the server does not hold is answered with its logo).
    pub fn svg_allowed(&self) -> bool {
        matches!(
            self,
            Target::Branding {
                asset: "logo" | "logo-static",
                ..
            }
        )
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
    /// How long a source stays closed after three failures in a row (7q's breaker).
    pub breaker_interval: Duration,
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
        }
    }
}

/// The image scheme's state, kept by the app (7q: `.manage(Images::new(version))`).
pub struct Images {
    user_agent: String,
    limits: Limits,
    store: OnceLock<Store>,
}

impl Images {
    /// `version` is the app's own, from its package information (K11), as the server client's
    /// is: 7q's Data Dragon client sends it in its User-Agent. No disk work: the store opens at
    /// its first use.
    pub fn new(version: &str) -> Self {
        Self::with_limits(version, Limits::default())
    }

    pub fn with_limits(version: &str, limits: Limits) -> Self {
        Images {
            user_agent: format!("UNIIVERSE-Desktop/{version}"),
            limits,
            store: OnceLock::new(),
        }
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

    #[test]
    fn only_the_branding_logo_may_be_svg() {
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
