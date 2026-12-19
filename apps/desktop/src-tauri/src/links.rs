//! Where the web view may go (docs/2.0/decisions/0016-window-and-shell.md). The app's own pages
//! stay in the window, public https addresses open in the system browser, and everything else is
//! refused: the website's server routes on the app's own origin (`/api` and below), other schemes,
//! http, local and unqualified names, IP addresses. The window's navigation and new-window handlers
//! (src/window.rs) ask `Policy`; nothing here is callable from the page.
//!
//! The app's origins are compared by scheme, host and port: the url crate gives a custom scheme
//! such as `tauri:` an opaque origin, so its `Origin` type cannot compare them.
//!
//! No address or host is ever logged: OP.GG addresses carry Riot IDs, and the repository's logs are
//! public. A development build prints the decision and the scheme's class only (`describe`).

use std::collections::VecDeque;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use tauri::utils::config::WindowConfig;
use tauri::webview::NewWindowResponse;
use tauri::{Config, Runtime};
use url::{Host, Url};

/// Where the app's own documents come from in this build: the origins its pages are served from,
/// and whether its own srcdoc frames reach the navigation handler.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppOrigins {
    origins: Vec<Origin>,
    /// WebKitGTK asks the navigation handler about frames as well as the window, with nothing to
    /// tell them apart, so a frame the app writes itself (`about:srcdoc`, Card Studio's previews)
    /// is the app's there. WebView2 asks only about the window's own navigations, so on Windows
    /// `about:srcdoc` stays refused: there it could only be the window's, and leave it empty.
    srcdoc_frames: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Origin {
    scheme: String,
    host: String,
    port: Option<u16>,
}

impl Origin {
    fn of(url: &Url) -> Option<Self> {
        Some(Self {
            scheme: url.scheme().to_owned(),
            host: url.host_str()?.to_owned(),
            port: url.port_or_known_default(),
        })
    }
}

impl AppOrigins {
    /// The app protocol's origin, as Tauri serves the bundled pages: `https://tauri.localhost` on
    /// Windows with the https scheme (`http://` without it), `tauri://localhost` elsewhere (as
    /// tauri's own `protocol::origin`, which is not public). In a development build (`cfg(dev)`:
    /// tauri without its custom-protocol feature, as `tauri dev` and `cargo test` build it), also
    /// the development server's origin, `build.devUrl`. Outside Windows, also the app's srcdoc
    /// frames.
    pub fn for_app(config: &Config, window: &WindowConfig) -> Self {
        let protocol = if cfg!(windows) {
            let scheme = if window.use_https_scheme {
                "https"
            } else {
                "http"
            };
            format!("{scheme}://tauri.localhost")
        } else {
            "tauri://localhost".to_owned()
        };
        let protocol = Url::parse(&protocol).expect("the app protocol's origin is a valid URL");
        let dev_server = if cfg!(dev) {
            config.build.dev_url.as_ref()
        } else {
            None
        };
        let origins = Self::from_urls(std::iter::once(&protocol).chain(dev_server));
        if cfg!(windows) {
            origins
        } else {
            origins.with_srcdoc_frames()
        }
    }

    /// The origins of these URLs (a URL without a host has none), without srcdoc frames.
    pub fn from_urls<'a>(urls: impl IntoIterator<Item = &'a Url>) -> Self {
        Self {
            origins: urls.into_iter().filter_map(Origin::of).collect(),
            srcdoc_frames: false,
        }
    }

    /// The same origins, for a web view that asks the navigation handler about its frames too.
    pub fn with_srcdoc_frames(self) -> Self {
        Self {
            srcdoc_frames: true,
            ..self
        }
    }

    /// Whether the URL is on one of the app's origins: the same scheme, host and port, with no
    /// username or password. Any path, query or fragment.
    pub fn contains(&self, url: &Url) -> bool {
        url.username().is_empty()
            && url.password().is_none()
            && Origin::of(url).is_some_and(|origin| self.origins.contains(&origin))
    }
}

/// What the shell does with an address the page asks to go to, or to open in a new window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// One of the app's own pages: the web view goes there.
    App,
    /// A public https address: it opens in the system browser, and the page stays where it is.
    External,
    /// Anything else: nothing happens.
    Refuse,
}

/// The longest address the shell opens, in bytes as serialised. The web's own rule allows 300 for a
/// stored resource; links the pages build, such as OP.GG's multi-search, are longer.
pub const MAX_EXTERNAL_URL: usize = 2048;

/// The kind of an address, against the build's own origins.
///
/// - **App:** on one of the app's origins (any path but the website's server routes, any query or
///   fragment, no credentials); a `blob:` address the app made itself (the erasure records'
///   export); and, where the web view asks about frames too (not Windows: see `AppOrigins`),
///   `about:srcdoc`, the document of a frame the app writes itself (Card Studio's previews), which
///   refusing would leave empty.
/// - **External:** the web's rule for a resource's address (`checkResourceUrl` in
///   src/domain/resource-entry.ts) on the parsed address: https; no username, password or port; a
///   domain name, not an IP address, with a dot, and not `localhost`, `*.localhost`, `*.local` or
///   `*.internal` once trailing dots are dropped; at most [`MAX_EXTERNAL_URL`] bytes.
/// - **Refuse:** everything else. The app's own origin at `/api` and below, the website's server
///   routes (`is_server_route`); `mailto:`, `tel:`, `file:` (a file dropped on the page too),
///   `data:`, `javascript:`, `about:blank` and every other `about:` address, another origin's
///   `blob:`, `ws:`, `ftp:` and every other scheme; every http address; https to an IP address, a
///   port, a local or single-label name, or with credentials.
pub fn classify(url: &Url, origins: &AppOrigins) -> Kind {
    let srcdoc_frame = origins.srcdoc_frames && url.as_str() == "about:srcdoc";
    let own_page = origins.contains(url) && !is_server_route(url);
    if own_page || is_app_blob(url, origins) || srcdoc_frame {
        Kind::App
    } else if is_public_https(url) {
        Kind::External
    } else {
        Kind::Refuse
    }
}

/// The website's server routes: `/api` and every path under `/api/` (the web's src/app/api, its
/// sign-out's POST to /api/auth/logout among them), read from the parsed path, with its dot
/// segments resolved. The bundle holds none of them, and Tauri answers a path it does not hold with
/// index.html, so going to one on the app's origin would load the app there: a script's
/// `location.href`, or a sign-out form's POST that escaped the page's handler (desktop-session
/// §3.6). `/apix` is a page like any other.
fn is_server_route(url: &Url) -> bool {
    let path = url.path();
    path == "/api" || path.starts_with("/api/")
}

/// A `blob:` address whose inner address is on one of the app's origins. A blob address is opaque
/// to the url crate: the inner address is its path.
fn is_app_blob(url: &Url, origins: &AppOrigins) -> bool {
    url.scheme() == "blob" && Url::parse(url.path()).is_ok_and(|inner| origins.contains(&inner))
}

fn is_public_https(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        // The url crate leaves out the scheme's own port, 443.
        && url.port().is_none()
        && matches!(url.host(), Some(Host::Domain(name)) if is_public_name(name))
        && url.as_str().len() <= MAX_EXTERNAL_URL
}

/// A public host name (the url crate gives domain names lower-cased, international ones as
/// punycode). Trailing dots name the same host (`localhost.` is `localhost`), so they are dropped
/// first: stricter than the web's rule, which takes `localhost.` for a public name.
fn is_public_name(name: &str) -> bool {
    let name = name.trim_end_matches('.');
    name.contains('.')
        && name != "localhost"
        && ![".localhost", ".local", ".internal"]
            .iter()
            .any(|local| name.ends_with(local))
}

/// How often the shell opens addresses in the system browser, whatever the page asks: the same
/// address at most once a second, and at most five addresses in ten seconds. A request over either
/// limit is dropped, and does not count.
#[derive(Debug, Default)]
pub struct Throttle(Mutex<VecDeque<(Instant, String)>>);

impl Throttle {
    /// How long the same address is not opened again.
    pub const SAME_URL: Duration = Duration::from_secs(1);
    /// The window the overall limit counts over.
    pub const WINDOW: Duration = Duration::from_secs(10);
    /// How many addresses open in one window at most.
    pub const MOST_IN_WINDOW: usize = 5;

    /// Whether the address may open at `now`. If so, it counts against the limits from then on.
    pub fn allow(&self, now: Instant, url: &str) -> bool {
        let mut opened = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        opened.retain(|(at, _)| now.saturating_duration_since(*at) < Self::WINDOW);
        let again = opened
            .iter()
            .any(|(at, seen)| seen == url && now.saturating_duration_since(*at) < Self::SAME_URL);
        if again || opened.len() >= Self::MOST_IN_WINDOW {
            return false;
        }
        opened.push_back((now, url.to_owned()));
        true
    }
}

/// The window's navigation and new-window handlers, over the build's origins, with the throttle and
/// the opener that external addresses go to (src/opener.rs; a recorder in the tests).
pub struct Policy {
    origins: AppOrigins,
    throttle: Throttle,
    open: Box<dyn Fn(&Url) + Send + Sync>,
}

impl Policy {
    pub fn new(origins: AppOrigins, open: impl Fn(&Url) + Send + Sync + 'static) -> Self {
        Self {
            origins,
            throttle: Throttle::default(),
            open: Box::new(open),
        }
    }

    /// Whether the web view may go to the address: WebView2's NavigationStarting for the main
    /// frame, WebKitGTK's navigation policy decisions (frames included). An external address opens
    /// in the system browser instead, and the page stays where it is.
    pub fn navigation(&self, url: &Url) -> bool {
        let kind = classify(url, &self.origins);
        let opened = kind == Kind::External && self.open(url);
        note("navigation", kind, opened, url);
        kind == Kind::App
    }

    /// The answer to a request for a new window (WebView2's NewWindowRequested, WebKitGTK's
    /// create): never a window. An external address opens in the system browser instead; the
    /// app's own links that ask for a new window are kept in the one window by its router.
    pub fn new_window<R: Runtime>(&self, url: &Url) -> NewWindowResponse<R> {
        let kind = classify(url, &self.origins);
        let opened = kind == Kind::External && self.open(url);
        note("new window", kind, opened, url);
        NewWindowResponse::Deny
    }

    /// Hands the address to the opener unless the throttle drops it; whether it was handed over.
    fn open(&self, url: &Url) -> bool {
        let allowed = self.throttle.allow(Instant::now(), url.as_str());
        if allowed {
            (self.open)(url);
        }
        allowed
    }
}

/// A development build's note of a decision that kept the page where it was.
fn note(request: &'static str, kind: Kind, opened: bool, url: &Url) {
    if cfg!(debug_assertions) && kind != Kind::App {
        eprintln!("{}", describe(request, kind, opened, url));
    }
}

/// What the note says: the request, the decision and the address's scheme class, from a fixed
/// list. Never the address, its host or anything else of it.
fn describe(request: &'static str, kind: Kind, opened: bool, url: &Url) -> String {
    let decision = match (kind, opened) {
        (Kind::App, _) => "the app's own page",
        (Kind::External, true) => "opened in the system browser",
        (Kind::External, false) => "dropped by the throttle",
        (Kind::Refuse, _) => "refused",
    };
    let class = match url.scheme() {
        "https" => "https",
        "http" => "http",
        "tauri" => "tauri",
        "blob" => "blob",
        "about" => "about",
        "data" => "data",
        "file" => "file",
        "javascript" => "javascript",
        "mailto" => "mailto",
        _ => "another scheme",
    };
    format!("[shell] {request}: {decision} ({class})")
}

/// Whether the shell answers a request for a document itself, so that it never leaves the
/// computer: a request for the window's next document, or a frame's, for anything but the app's own
/// pages (`Kind::App`), or for an address that does not parse.
///
/// Refusing the navigation is not enough on Windows: WebView2 may send a navigation's GET request
/// while NavigationStarting is still being answered (for performance, its documentation of `Cancel`
/// says), so a navigation the policy refuses can still reach its address. Windows run 48666020174's
/// native check saw it: the page stayed for each of 13 refused addresses, and the one served by the
/// check's own server still received its request. So on Windows the shell answers these requests
/// with an empty 403 of its own (`webview2`); the navigation itself is still decided by
/// `Policy::navigation`, which refuses it or opens it in the system browser. WebKitGTK decides before
/// it sends anything, so on Linux the policy alone keeps the request in.
///
/// The website's server routes on the app's own origin (`/api` and below), which `classify`
/// refuses, are answered too. Their requests stay on the computer whatever the answer: wry hands
/// every request on the app's origin to Tauri's own handler as well (its filter covers every
/// resource context), which answers from the bundle on another thread and sets its answer after
/// this one (tauri 2.13.0 `protocol/tauri.rs`, wry 0.58.2 `webview2/mod.rs`). Which answer WebView2
/// keeps for such a request is not shown by any run; the page stays where it is through
/// `Policy::navigation`. The native check's N8 saw it stay on Windows for each of its three such
/// addresses, with no request to the check's server (Desktop run 50485461289, WebView2
/// 158.0.4370.61).
#[cfg(any(windows, test))]
pub fn answers_document_request(uri: &str, origins: &AppOrigins) -> bool {
    !Url::parse(uri).is_ok_and(|url| classify(&url, origins) == Kind::App)
}

/// The WebView2 side of `answers_document_request`, for the main window (src/window.rs).
#[cfg(windows)]
pub mod webview2 {
    use std::sync::mpsc;

    use tauri::{Runtime, WebviewWindow};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Controller, ICoreWebView2Environment,
        ICoreWebView2WebResourceRequestedEventArgs, COREWEBVIEW2_WEB_RESOURCE_CONTEXT,
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
    };
    use webview2_com::{take_pwstr, WebResourceRequestedEventHandler};
    use windows_core::{HSTRING, PWSTR};

    use super::{answers_document_request, AppOrigins};

    /// The status of the shell's own answer, with no body.
    const FORBIDDEN: i32 = 403;

    /// Has the window's web view raise WebResourceRequested for every request in the document
    /// context, whatever its address, and answers those `answers_document_request` names with the
    /// shell's own empty 403, so that they never reach the network. A request in any other context
    /// (the app's scripts, styles and images, the IPC) is left to the handlers already there: Tauri's
    /// custom protocols, and the network under the page's policy. Called in setup, on the main
    /// thread, before the page has run anything; Tauri runs the attaching there before `with_webview`
    /// returns. A web view that could not be asked fails the start: it would let these requests out.
    pub fn answer_document_requests<R: Runtime>(
        window: &WebviewWindow<R>,
        origins: AppOrigins,
    ) -> Result<(), String> {
        let (sent, attached) = mpsc::channel();
        window
            .with_webview(move |webview| {
                let outcome = attach(&webview.controller(), &webview.environment(), origins);
                let _ = sent.send(outcome.map_err(|error| error.to_string()));
            })
            .map_err(|error| error.to_string())?;
        attached.try_recv().unwrap_or_else(|_| {
            Err("the web view was not asked about its document requests in setup".to_owned())
        })
    }

    fn attach(
        controller: &ICoreWebView2Controller,
        environment: &ICoreWebView2Environment,
        origins: AppOrigins,
    ) -> windows_core::Result<()> {
        let environment = environment.clone();
        let handler =
            WebResourceRequestedEventHandler::create(Box::new(move |_, args| match args {
                Some(args) => answer(&args, &environment, &origins),
                None => Ok(()),
            }));
        // SAFETY: COM calls on the web view's own thread (the main thread, where Tauri runs
        // `with_webview`), on the controller Tauri hands over, which is alive while it runs; the
        // filter string outlives its call, and the token is a local the call writes.
        unsafe {
            let webview = controller.CoreWebView2()?;
            webview.AddWebResourceRequestedFilter(
                &HSTRING::from("*"),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
            )?;
            let mut token = 0;
            webview.add_WebResourceRequested(&handler, &mut token)
        }
    }

    /// One WebResourceRequested: a document request `answers_document_request` names gets the
    /// shell's 403; anything else is left as it is.
    fn answer(
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        environment: &ICoreWebView2Environment,
        origins: &AppOrigins,
    ) -> windows_core::Result<()> {
        // SAFETY: COM calls on the web view's thread, inside the event, with the arguments WebView2
        // passes to it; the address WebView2 allocates is taken (and freed) by take_pwstr, and the
        // strings passed in outlive their call.
        unsafe {
            let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
            args.ResourceContext(&mut context)?;
            if context != COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT {
                return Ok(());
            }
            let mut uri = PWSTR::null();
            args.Request()?.Uri(&mut uri)?;
            if !answers_document_request(&take_pwstr(uri), origins) {
                return Ok(());
            }
            let response = environment.CreateWebResourceResponse(
                None,
                FORBIDDEN,
                &HSTRING::from("Forbidden"),
                &HSTRING::new(),
            )?;
            args.SetResponse(&response)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap_or_else(|e| panic!("{s}: {e}"))
    }

    fn origins(list: &[&str]) -> AppOrigins {
        let urls: Vec<Url> = list.iter().map(|s| url(s)).collect();
        AppOrigins::from_urls(&urls)
    }

    /// The three origin sets a build can have.
    fn windows() -> AppOrigins {
        origins(&["https://tauri.localhost"])
    }
    fn linux() -> AppOrigins {
        origins(&["tauri://localhost"]).with_srcdoc_frames()
    }
    fn development() -> AppOrigins {
        origins(&["tauri://localhost", "http://localhost:5173"]).with_srcdoc_frames()
    }

    /// This build's own origins, from tauri.conf.json's main window (`for_app`).
    fn this_build() -> AppOrigins {
        let config: Config = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = config
            .app
            .windows
            .iter()
            .find(|w| w.label == "main")
            .unwrap();
        AppOrigins::for_app(&config, window)
    }

    /// A policy whose opener records what it is handed.
    fn recording(origins: AppOrigins) -> (Policy, Arc<Mutex<Vec<String>>>) {
        let opened = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&opened);
        let policy = Policy::new(origins, move |url: &Url| {
            log.lock().unwrap().push(url.as_str().to_owned());
        });
        (policy, opened)
    }

    #[test]
    fn the_app_s_origin_holds_any_path_query_and_fragment() {
        let windows = windows();
        for inside in [
            "https://tauri.localhost/",
            "https://tauri.localhost/team?tab=overview#roster",
            "https://tauri.localhost:443/index.html",
            "https://TAURI.localhost/",
        ] {
            assert!(windows.contains(&url(inside)), "{inside}");
        }
        let linux = linux();
        assert!(linux.contains(&url("tauri://localhost/")));
        assert!(linux.contains(&url("tauri://localhost/players?sort=name")));
    }

    #[test]
    fn another_scheme_host_port_or_credentials_is_not_the_app_s() {
        let windows = windows();
        for outside in [
            "http://tauri.localhost/",
            "https://tauri.localhost:8443/",
            "https://tauri.localhost.example.com/",
            "https://evil.example/tauri.localhost",
            "https://user:secret@tauri.localhost/",
            "https://user@tauri.localhost/",
            // A password with no username: the url crate gives an empty username.
            "https://:secret@tauri.localhost/",
            "tauri://localhost/",
            "about:blank",
            "data:text/html,x",
        ] {
            assert!(!windows.contains(&url(outside)), "{outside}");
        }
        let linux = linux();
        for outside in [
            "https://tauri.localhost/",
            "tauri://localhost:1/",
            "tauri://example.com/",
            "tauri://user:secret@localhost/",
            "tauri://user@localhost/",
            "tauri://:secret@localhost/",
            "about:blank",
        ] {
            assert!(!linux.contains(&url(outside)), "{outside}");
        }
    }

    #[test]
    fn a_development_build_also_holds_the_development_server() {
        let dev = development();
        assert!(dev.contains(&url("http://localhost:5173/team")));
        assert!(!dev.contains(&url("http://localhost:5174/")));
        assert!(!dev.contains(&url("http://127.0.0.1:5173/")));
        assert!(!dev.contains(&url("http://user@localhost:5173/")));
        assert!(!dev.contains(&url("http://:secret@localhost:5173/")));
    }

    #[test]
    fn the_build_s_own_origins_come_from_its_configuration() {
        let app = this_build();
        let protocol = if cfg!(windows) {
            "https://tauri.localhost/"
        } else {
            "tauri://localhost/"
        };
        assert!(app.contains(&url(protocol)));
        assert!(!app.contains(&url("http://tauri.localhost/")));
        // Unit tests build tauri without its custom-protocol feature, as a development build.
        assert_eq!(
            app.contains(&url("http://localhost:5173/")),
            cfg!(dev),
            "the development server's origin, in development builds only"
        );
        assert_eq!(
            classify(&url("about:srcdoc"), &app) == Kind::App,
            !cfg!(windows),
            "the app's srcdoc frames, outside Windows only"
        );
    }

    #[test]
    fn the_build_s_own_origin_refuses_a_password_and_every_scheme_but_blob_around_it() {
        // The password and other-scheme rows of the tables, against this build's own origins
        // (`for_app`): Windows' https://tauri.localhost when built for Windows, tauri://localhost
        // elsewhere.
        let app = this_build();
        let page = if cfg!(windows) {
            "https://tauri.localhost/x"
        } else {
            "tauri://localhost/x"
        };
        assert_eq!(classify(&url(page), &app), Kind::App);
        let with_password = page.replacen("://", "://:secret@", 1);
        assert_eq!(classify(&url(&with_password), &app), Kind::Refuse);
        // The development server's origin, which unit tests build in (cfg(dev)).
        let development = url("http://:secret@localhost:5173/x");
        assert_eq!(classify(&development, &app), Kind::Refuse);
        assert_eq!(classify(&url(&format!("blob:{page}")), &app), Kind::App);
        for scheme in ["javascript", "data", "view-source"] {
            let inside = format!("{scheme}:{page}");
            assert_eq!(classify(&url(&inside), &app), Kind::Refuse, "{inside}");
        }
    }

    #[test]
    fn the_app_s_pages_stay_with_their_query_and_fragment_in_every_build() {
        let cases = [
            (windows(), "https://tauri.localhost/"),
            (windows(), "https://tauri.localhost/team?tab=roster#lineup"),
            (linux(), "tauri://localhost/"),
            (linux(), "tauri://localhost/players/42?from=search#peek"),
            (development(), "tauri://localhost/leaderboards"),
            (development(), "http://localhost:5173/team?as=member#top"),
        ];
        for (origins, page) in cases {
            assert_eq!(classify(&url(page), &origins), Kind::App, "{page}");
        }
    }

    /// The website's server routes, `/api` and every path under `/api/`, on each build's own
    /// origins (phase 8's backstop, desktop-session §3.6): the bundle holds none of them, and Tauri
    /// answers a path it does not hold with index.html, so going to one would load the app there.
    /// Refused whatever the query or fragment, never handed to the opener, and no window. A page
    /// whose name only starts the same way, or holds `api` further in, is the app's like any other.
    #[test]
    fn the_app_s_origin_refuses_the_website_s_server_routes() {
        let cases = [
            (windows(), "https://tauri.localhost"),
            (linux(), "tauri://localhost"),
            (development(), "tauri://localhost"),
            (development(), "http://localhost:5173"),
        ];
        for (origins, base) in cases {
            let (policy, opened) = recording(origins.clone());
            for route in [
                "/api",
                "/api/",
                "/api/auth/logout",
                "/api/desktop/session",
                "/api?next=/team",
                "/api#top",
                "/api/auth/logout?x=1#y",
                // Read as parsed: dot segments are resolved first.
                "/team/../api/auth/logout",
                "/./api/x",
            ] {
                let address = url(&format!("{base}{route}"));
                assert!(origins.contains(&address), "{address}: on the app's origin");
                assert_eq!(classify(&address, &origins), Kind::Refuse, "{address}");
                assert!(!policy.navigation(&address), "{address}");
                assert!(matches!(
                    policy.new_window::<tauri::Wry>(&address),
                    NewWindowResponse::Deny
                ));
            }
            assert!(opened.lock().unwrap().is_empty(), "nothing opened");
            for page in ["/apix", "/apix/y", "/api-docs", "/team/api", "/team/api/x"] {
                let address = url(&format!("{base}{page}"));
                assert_eq!(classify(&address, &origins), Kind::App, "{address}");
                assert!(policy.navigation(&address), "{address}");
            }
        }
    }

    #[test]
    fn a_server_route_on_another_origin_keeps_that_origin_s_verdict() {
        // The rule is the app's own origin's: elsewhere `/api` is a path like any other.
        for origins in [windows(), linux(), development()] {
            assert_eq!(
                classify(&url("https://example.com/api/auth/logout"), &origins),
                Kind::External
            );
            for address in [
                "http://127.0.0.1:3000/api/auth/logout",
                "https://localhost/api/x",
                "http://localhost:5174/api/x",
                "https://imagecache.localhost/api/x",
            ] {
                assert_eq!(classify(&url(address), &origins), Kind::Refuse, "{address}");
            }
        }
        // Each build's own origin is another build's foreign one: refused there as before.
        assert_eq!(
            classify(&url("tauri://localhost/apix"), &windows()),
            Kind::Refuse
        );
        assert_eq!(
            classify(&url("https://tauri.localhost/apix"), &linux()),
            Kind::Refuse
        );
    }

    #[test]
    fn the_app_s_own_blob_addresses_stay_and_others_are_refused() {
        let id = "0f8fad5b-d9cb-469f-a165-70867728950e";
        let windows = windows();
        let linux = linux();
        assert_eq!(
            classify(
                &url(&format!("blob:https://tauri.localhost/{id}")),
                &windows
            ),
            Kind::App
        );
        assert_eq!(
            classify(&url(&format!("blob:tauri://localhost/{id}")), &linux),
            Kind::App
        );
        for foreign in [
            format!("blob:https://example.com/{id}"),
            format!("blob:null/{id}"),
            format!("blob:tauri://localhost/{id}"),
            format!("blob:http://tauri.localhost/{id}"),
            format!("blob:https://user@tauri.localhost/{id}"),
            format!("blob:https://:secret@tauri.localhost/{id}"),
            format!("blob:blob:https://tauri.localhost/{id}"),
            "blob:".to_owned(),
        ] {
            assert_eq!(
                classify(&url(&foreign), &windows),
                Kind::Refuse,
                "{foreign}"
            );
        }
        assert_eq!(
            classify(&url(&format!("blob:https://tauri.localhost/{id}")), &linux),
            Kind::Refuse
        );
    }

    #[test]
    fn only_a_blob_address_is_the_app_s_by_the_address_inside_it() {
        // The url crate gives every opaque address its inner text as its path, a blob's and a
        // script's alike: only blob: is read for the app's address inside it.
        let cases = [
            (windows(), "https://tauri.localhost/x"),
            (linux(), "tauri://localhost/x"),
            (development(), "tauri://localhost/x"),
            (development(), "http://localhost:5173/x"),
        ];
        for (origins, page) in cases {
            assert_eq!(classify(&url(&format!("blob:{page}")), &origins), Kind::App);
            for inside in [
                format!("javascript:{page}%0Aalert(1)"),
                format!("data:{page}"),
                format!("about:{page}"),
                format!("view-source:{page}"),
                format!("filesystem:{page}"),
            ] {
                let inside = url(&inside);
                let inner = url(inside.path());
                assert!(origins.contains(&inner), "{inside}: the app's own address");
                assert_eq!(classify(&inside, &origins), Kind::Refuse, "{inside}");
            }
        }
    }

    #[test]
    fn a_frame_the_app_writes_itself_stays_where_frames_reach_the_handler() {
        // Card Studio's previews: WebKitGTK asks about frames as well as the window; WebView2 asks
        // only about the window, which about:srcdoc would leave empty.
        for origins in [linux(), development()] {
            assert_eq!(classify(&url("about:srcdoc"), &origins), Kind::App);
        }
        assert_eq!(classify(&url("about:srcdoc"), &windows()), Kind::Refuse);
        for origins in [windows(), linux(), development()] {
            assert_eq!(classify(&url("about:blank"), &origins), Kind::Refuse);
            assert_eq!(classify(&url("about:srcdoc#part"), &origins), Kind::Refuse);
        }
    }

    #[test]
    fn public_https_addresses_open_in_every_build() {
        for origins in [windows(), linux(), development()] {
            for public in [
                "https://op.gg/lol/champions/ahri/build",
                "https://www.op.gg/multisearch/euw?summoners=a%2Cb",
                "https://wiki.leagueoflegends.com/en-us/",
                "https://example.com:443/the-default-port-is-left-out",
                "https://OP.GG/",
                "https://example.com./",
            ] {
                assert_eq!(classify(&url(public), &origins), Kind::External, "{public}");
            }
        }
    }

    #[test]
    fn tauri_localhost_is_the_app_on_windows_and_refused_elsewhere() {
        let page = url("https://tauri.localhost/x");
        assert_eq!(classify(&page, &windows()), Kind::App);
        assert_eq!(classify(&page, &linux()), Kind::Refuse);
        assert_eq!(classify(&page, &development()), Kind::Refuse);
    }

    #[test]
    fn the_image_scheme_and_tauri_s_ipc_are_refused_in_both_their_forms() {
        // Tauri serves every registered scheme to the web view and counts its pages as the app's
        // for IPC, so the window never goes to one: the image scheme and the IPC address, each as
        // Windows (https://<scheme>.localhost) and as Linux (<scheme>://localhost) addresses it.
        let addresses = [
            "imagecache://localhost/a/image.png",
            "https://imagecache.localhost/a/image.png",
            "http://imagecache.localhost/a/image.png",
            "ipc://localhost/session_status",
            "https://ipc.localhost/session_status",
            "http://ipc.localhost/session_status",
        ];
        for origins in [windows(), linux(), development()] {
            let (policy, opened) = recording(origins.clone());
            for address in addresses {
                let address = url(address);
                assert_eq!(classify(&address, &origins), Kind::Refuse, "{address}");
                assert!(!policy.navigation(&address), "{address}");
                assert!(matches!(
                    policy.new_window::<tauri::Wry>(&address),
                    NewWindowResponse::Deny
                ));
            }
            assert!(opened.lock().unwrap().is_empty(), "nothing opened");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        let refused = [
            // Other schemes.
            "mailto:someone@example.com",
            "tel:+15555550100",
            "file:///etc/hostname",
            "file:///C:/Windows/win.ini",
            "data:text/plain,x",
            "data:text/html;base64,PGgxPng8L2gxPg==",
            "javascript:alert(1)",
            "about:blank",
            "about:srcdoc#part",
            "about:srcdoc?x",
            "about:config",
            "ws://example.com/socket",
            "wss://example.com/socket",
            "ftp://example.com/file",
            "ms-settings:display",
            "steam://run/1",
            // Every http address, the development server and the IPC host included.
            "http://example.com/",
            "http://127.0.0.1:3000/",
            "http://tauri.localhost/",
            "http://ipc.localhost/",
            // https to an IP address, with a port or with credentials.
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://0x7f.1/",
            "https://2130706433/",
            "https://93.184.215.14/",
            "https://example.com:8443/",
            "https://user:pass@example.com/",
            "https://user@example.com/",
            "https://:secret@example.com/",
            // Local and single-label names, trailing dots dropped.
            "https://localhost/",
            "https://localhost./",
            "https://localhost../",
            "https://x.localhost/",
            "https://printer.local/",
            "https://printer.local./",
            "https://db.internal/",
            "https://intranet/",
            "https://intranet./",
        ];
        for origins in [windows(), linux(), development()] {
            for address in refused {
                assert_eq!(classify(&url(address), &origins), Kind::Refuse, "{address}");
            }
        }
        // The development server is the app's only in a development build.
        assert_eq!(
            classify(&url("http://localhost:5173/"), &windows()),
            Kind::Refuse
        );
        assert_eq!(
            classify(&url("http://localhost:5173/"), &development()),
            Kind::App
        );
    }

    #[test]
    fn a_password_with_no_username_is_refused_and_never_opened() {
        // The url crate gives https://:secret@host/ an empty username and the password: the shell
        // checks both, for an external address and for each build's own origins.
        let addresses = [
            "https://:secret@example.com/",
            "https://:secret@tauri.localhost/",
            "tauri://:secret@localhost/",
            "http://:secret@localhost:5173/",
        ]
        .map(url);
        for address in &addresses {
            assert_eq!(
                (address.username(), address.password()),
                ("", Some("secret"))
            );
        }
        for origins in [windows(), linux(), development()] {
            let (policy, opened) = recording(origins.clone());
            for address in &addresses {
                assert_eq!(classify(address, &origins), Kind::Refuse, "{address}");
                assert!(!policy.navigation(address), "{address}");
                assert!(matches!(
                    policy.new_window::<tauri::Wry>(address),
                    NewWindowResponse::Deny
                ));
            }
            assert!(opened.lock().unwrap().is_empty(), "nothing opened");
        }
    }

    #[test]
    fn an_address_opens_up_to_2048_bytes() {
        let at = |length: usize| {
            let base = "https://example.com/";
            url(&format!("{base}{}", "a".repeat(length - base.len())))
        };
        assert_eq!(at(MAX_EXTERNAL_URL).as_str().len(), 2048);
        assert_eq!(classify(&at(MAX_EXTERNAL_URL), &windows()), Kind::External);
        assert_eq!(at(MAX_EXTERNAL_URL + 1).as_str().len(), 2049);
        assert_eq!(
            classify(&at(MAX_EXTERNAL_URL + 1), &windows()),
            Kind::Refuse
        );
    }

    #[test]
    fn an_international_name_opens_as_punycode() {
        let (policy, opened) = recording(windows());
        let address = url("https://bücher.example/straße?q=ü");
        assert_eq!(classify(&address, &windows()), Kind::External);
        assert!(!policy.navigation(&address));
        let opened = opened.lock().unwrap();
        assert_eq!(opened.len(), 1);
        assert!(
            opened[0].starts_with("https://xn--bcher-kva.example/"),
            "{}",
            opened[0]
        );
        assert!(opened[0].is_ascii(), "{}", opened[0]);
    }

    #[test]
    fn a_navigation_stays_opens_or_is_refused() {
        let (policy, opened) = recording(windows());
        assert!(policy.navigation(&url("https://tauri.localhost/team")));
        assert!(!policy.navigation(&url("http://127.0.0.1:3000/")));
        assert!(!policy.navigation(&url("file:///etc/hostname")));
        assert!(opened.lock().unwrap().is_empty(), "nothing opened yet");
        assert!(!policy.navigation(&url("https://op.gg/lol/champions")));
        assert_eq!(
            *opened.lock().unwrap(),
            vec!["https://op.gg/lol/champions".to_owned()]
        );
    }

    /// The rule behind the shell's own answer to WebView2's document requests (Windows run
    /// 48666020174: a refused navigation's request still reached the check's server): every request
    /// for a document but the app's own pages is answered by the shell, the ones the navigation
    /// handler opens in the system browser included; nothing of the app's own is.
    #[test]
    fn the_shell_answers_every_document_request_but_the_app_s_own() {
        let id = "0f8fad5b-d9cb-469f-a165-70867728950e";
        let build = windows();
        for own in [
            "https://tauri.localhost/".to_owned(),
            "https://tauri.localhost/team?tab=2#roster".to_owned(),
            format!("blob:https://tauri.localhost/{id}"),
        ] {
            assert!(
                !answers_document_request(&own, &build),
                "{own}: the app's own, left to Tauri"
            );
        }
        for refused in [
            // As the native check asks for them, the check's own server among them.
            "http://127.0.0.1:3000/native-check-6",
            "https://127.0.0.1/",
            "https://localhost./",
            "http://native-check-6.example.invalid/",
            "https://ipc.localhost/native-check-6",
            "https://imagecache.localhost/native-check-6.png",
            "http://tauri.localhost/",
            "https://tauri.localhost:8443/",
            "https://user@tauri.localhost/",
            // Opened in the system browser by the navigation handler, never fetched here.
            "https://op.gg/lol/champions",
            "not an address",
            "",
        ] {
            assert!(
                answers_document_request(refused, &build),
                "{refused}: answered by the shell"
            );
        }
        // The development server's pages are the app's in a development build, and stay its own.
        assert!(!answers_document_request(
            "http://localhost:5173/team",
            &development()
        ));
    }

    /// The website's server routes on the app's origin are not its pages (`classify` refuses them),
    /// so on Windows the shell answers their document requests itself too; a page whose name only
    /// starts the same way is left to Tauri like any other.
    #[test]
    fn the_shell_answers_a_document_request_for_the_app_s_server_routes() {
        let build = windows();
        for route in [
            "https://tauri.localhost/api",
            "https://tauri.localhost/api/",
            "https://tauri.localhost/api/auth/logout",
            "https://tauri.localhost/api/desktop/session?x=1#y",
            "https://tauri.localhost:443/api/auth/logout",
        ] {
            assert!(
                answers_document_request(route, &build),
                "{route}: answered by the shell"
            );
        }
        for page in [
            "https://tauri.localhost/apix",
            "https://tauri.localhost/team/api/x",
        ] {
            assert!(
                !answers_document_request(page, &build),
                "{page}: the app's own, left to Tauri"
            );
        }
        let development = development();
        assert!(answers_document_request(
            "http://localhost:5173/api/auth/logout",
            &development
        ));
        assert!(!answers_document_request(
            "http://localhost:5173/apix",
            &development
        ));
    }

    #[test]
    fn a_new_window_is_always_denied() {
        let (policy, opened) = recording(windows());
        let id = "0f8fad5b-d9cb-469f-a165-70867728950e";
        for address in [
            "https://tauri.localhost/leaderboards".to_owned(),
            format!("blob:https://tauri.localhost/{id}"),
            "https://op.gg/lol/champions".to_owned(),
            "about:blank".to_owned(),
            "mailto:someone@example.com".to_owned(),
            "http://127.0.0.1:3000/".to_owned(),
        ] {
            let response = policy.new_window::<tauri::Wry>(&url(&address));
            assert!(
                matches!(response, NewWindowResponse::Deny),
                "{address}: no window"
            );
        }
        // Only the external address went to the opener.
        assert_eq!(
            *opened.lock().unwrap(),
            vec!["https://op.gg/lol/champions".to_owned()]
        );
    }

    #[test]
    fn the_throttle_drops_the_same_address_within_a_second() {
        let throttle = Throttle::default();
        let start = Instant::now();
        let ms = |n: u64| start + Duration::from_millis(n);
        assert!(throttle.allow(ms(0), "https://a.example/"));
        assert!(!throttle.allow(ms(100), "https://a.example/"));
        assert!(!throttle.allow(ms(999), "https://a.example/"));
        assert!(
            throttle.allow(ms(100), "https://b.example/"),
            "another address"
        );
        assert!(
            throttle.allow(ms(1000), "https://a.example/"),
            "a second on"
        );
    }

    #[test]
    fn the_throttle_opens_five_addresses_in_ten_seconds() {
        let throttle = Throttle::default();
        let start = Instant::now();
        let ms = |n: u64| start + Duration::from_millis(n);
        for i in 0..5 {
            assert!(
                throttle.allow(ms(i * 100), &format!("https://{i}.example/")),
                "open {i}"
            );
        }
        assert!(!throttle.allow(ms(500), "https://5.example/"), "the sixth");
        assert!(
            !throttle.allow(ms(9999), "https://6.example/"),
            "still within the window"
        );
        // The first open leaves the window ten seconds after it, and makes room for one.
        assert!(throttle.allow(ms(10_000), "https://7.example/"));
        assert!(!throttle.allow(ms(10_050), "https://8.example/"));
        // Dropped requests did not count: once every open is older than the window, five again.
        for i in 0..5 {
            assert!(throttle.allow(ms(30_000 + i), &format!("https://9{i}.example/")));
        }
    }

    #[test]
    fn a_throttled_navigation_stays_and_opens_nothing() {
        let (policy, opened) = recording(windows());
        let address = url("https://op.gg/lol/champions");
        assert!(!policy.navigation(&address));
        assert!(!policy.navigation(&address));
        assert!(matches!(
            policy.new_window::<tauri::Wry>(&address),
            NewWindowResponse::Deny
        ));
        assert_eq!(opened.lock().unwrap().len(), 1, "opened once");
    }

    #[test]
    fn the_note_never_holds_the_address() {
        let address = url("https://op.gg/lol/summoners/euw/Someone-EUW1?region=euw#games");
        for kind in [Kind::App, Kind::External, Kind::Refuse] {
            for opened in [true, false] {
                let line = describe("navigation", kind, opened, &address);
                assert!(line.starts_with("[shell] navigation: "), "{line}");
                assert!(line.ends_with(" (https)"), "{line}");
                for part in ["op.gg", "summoners", "Someone", "EUW1", "region", "games"] {
                    assert!(!line.contains(part), "{line} holds {part}");
                }
            }
        }
        let custom = describe("new window", Kind::Refuse, false, &url("someone-at-host:x"));
        assert_eq!(custom, "[shell] new window: refused (another scheme)");
    }

    /// The rows the shell shares with the desktop's own test of the web's rule
    /// (apps/desktop/src/platform/external-links.test.ts).
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        app_origins: Vec<String>,
        rows: Vec<Row>,
    }

    #[derive(serde::Deserialize)]
    struct Row {
        url: String,
        shell: String,
    }

    fn verdict(kind: Kind) -> &'static str {
        match kind {
            Kind::App => "app",
            Kind::External => "open",
            Kind::Refuse => "refuse",
        }
    }

    /// The fixture's rows that are the Linux build's own: its app origin, and its srcdoc frames.
    const LINUX_APP_ROWS: [&str; 2] = ["tauri://localhost/", "about:srcdoc"];

    #[test]
    fn every_shared_row_has_the_shell_s_verdict() {
        let fixture: Fixture =
            serde_json::from_str(include_str!("../tests/fixtures/external-links.json")).unwrap();
        let app: Vec<Url> = fixture.app_origins.iter().map(|o| url(o)).collect();
        let origins = AppOrigins::from_urls(&app);
        assert!(fixture.rows.len() >= 40, "the shared rows were read");
        for row in &fixture.rows {
            let shown: String = row.url.chars().take(80).collect();
            assert_eq!(
                verdict(classify(&url(&row.url), &origins)),
                row.shell,
                "{shown}"
            );
        }
        // The Linux build gives every row the same verdict, except that the two builds' own
        // addresses swap: the Windows build's are local names there, and Linux's own are its app.
        let linux = linux();
        for name in LINUX_APP_ROWS {
            assert!(fixture.rows.iter().any(|row| row.url == name), "{name}");
        }
        for row in &fixture.rows {
            let expected = if LINUX_APP_ROWS.contains(&row.url.as_str()) {
                "app"
            } else if row.shell == "app" {
                "refuse"
            } else {
                row.shell.as_str()
            };
            let shown: String = row.url.chars().take(80).collect();
            assert_eq!(
                verdict(classify(&url(&row.url), &linux)),
                expected,
                "{shown} (Linux)"
            );
        }
    }
}
