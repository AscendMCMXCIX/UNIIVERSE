//! Where the web view's own pages come from (docs/2.0/decisions/0016-window-and-shell.md): the
//! app's origins, compared by scheme, host and port. The url crate gives a custom scheme such as
//! `tauri:` an opaque origin, so its `Origin` type cannot compare them.

use tauri::utils::config::WindowConfig;
use tauri::Config;
use url::Url;

/// The origins the app's own pages are served from in this build.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppOrigins(Vec<Origin>);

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
    /// the development server's origin, `build.devUrl`.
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
        Self::from_urls(std::iter::once(&protocol).chain(dev_server))
    }

    /// The origins of these URLs (a URL without a host has none).
    pub fn from_urls<'a>(urls: impl IntoIterator<Item = &'a Url>) -> Self {
        Self(urls.into_iter().filter_map(Origin::of).collect())
    }

    /// Whether the URL is on one of the app's origins: the same scheme, host and port, with no
    /// username or password. Any path, query or fragment.
    pub fn contains(&self, url: &Url) -> bool {
        url.username().is_empty()
            && url.password().is_none()
            && Origin::of(url).is_some_and(|origin| self.0.contains(&origin))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn origins(list: &[&str]) -> AppOrigins {
        let urls: Vec<Url> = list.iter().map(|s| url(s)).collect();
        AppOrigins::from_urls(&urls)
    }

    #[test]
    fn the_app_s_origin_holds_any_path_query_and_fragment() {
        let windows = origins(&["https://tauri.localhost"]);
        for inside in [
            "https://tauri.localhost/",
            "https://tauri.localhost/team?tab=overview#roster",
            "https://tauri.localhost:443/index.html",
            "https://TAURI.localhost/",
        ] {
            assert!(windows.contains(&url(inside)), "{inside}");
        }
        let linux = origins(&["tauri://localhost"]);
        assert!(linux.contains(&url("tauri://localhost/")));
        assert!(linux.contains(&url("tauri://localhost/players?sort=name")));
    }

    #[test]
    fn another_scheme_host_port_or_credentials_is_not_the_app_s() {
        let windows = origins(&["https://tauri.localhost"]);
        for outside in [
            "http://tauri.localhost/",
            "https://tauri.localhost:8443/",
            "https://tauri.localhost.example.com/",
            "https://evil.example/tauri.localhost",
            "https://user:secret@tauri.localhost/",
            "https://user@tauri.localhost/",
            "tauri://localhost/",
            "about:blank",
            "data:text/html,x",
        ] {
            assert!(!windows.contains(&url(outside)), "{outside}");
        }
        let linux = origins(&["tauri://localhost"]);
        for outside in [
            "https://tauri.localhost/",
            "tauri://localhost:1/",
            "tauri://example.com/",
            "about:blank",
        ] {
            assert!(!linux.contains(&url(outside)), "{outside}");
        }
    }

    #[test]
    fn a_development_build_also_holds_the_development_server() {
        let dev = origins(&["tauri://localhost", "http://localhost:5173"]);
        assert!(dev.contains(&url("http://localhost:5173/team")));
        assert!(!dev.contains(&url("http://localhost:5174/")));
        assert!(!dev.contains(&url("http://127.0.0.1:5173/")));
    }

    #[test]
    fn the_build_s_own_origins_come_from_its_configuration() {
        let config: Config = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = config
            .app
            .windows
            .iter()
            .find(|w| w.label == "main")
            .unwrap();
        let app = AppOrigins::for_app(&config, window);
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
    }
}
