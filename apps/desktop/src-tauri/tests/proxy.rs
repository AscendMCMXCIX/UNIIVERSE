//! The server client (src/server.rs) and proxies (desktop-session §3.5; PLAN-phase8.md 8l). It
//! takes the system's proxy, as reqwest's system-proxy feature reads it: the environment's
//! ALL_PROXY, HTTP_PROXY, HTTPS_PROXY and NO_PROXY (either case) everywhere, and on Windows the
//! current user's Internet Settings where the environment names none (tests/proxy_windows.rs). So:
//!   - an https origin goes through HTTPS_PROXY: the proxy sees a CONNECT to the server's host and
//!     port that names the app's version, and no credential, the bearer and the password staying
//!     inside the tunnel. The proxy refuses the tunnel here, so nothing reaches a server, and each
//!     request is "not sent" (`Unreachable`);
//!   - a loopback origin (development, the native check's synthetic server) never goes through a
//!     proxy, http or https, by address or by `localhost`, even with ALL_PROXY, HTTP_PROXY and
//!     HTTPS_PROXY all set and no NO_PROXY: a proxy cannot reach this PC's own loopback, and
//!     hyper-util exempts none.
//!
//! In a binary of its own, because the environment is the whole process's: each test takes
//! `ENVIRONMENT` before it changes it, and sets every variable a proxy is read from (CGI's
//! REQUEST_METHOD included, which turns them all off) before it builds a client.
//!
//! Both passed in Desktop run 50478826253's `cargo test --locked` on Windows (19 Dec 2026, at
//! 213bb59, with MSVC and Rust 1.100.1), as on Linux.

mod common;

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use common::{serve, Answer};
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use uniiverse_desktop::error::Error;
use uniiverse_desktop::server::{parse_origin, ServerClient, Timeouts};
use uniiverse_desktop::session::Token;

/// Held while a test sets the environment and sends.
static ENVIRONMENT: Mutex<()> = Mutex::const_new(());

/// Every variable hyper-util reads a proxy, or the absence of one, from (on Windows a variable's
/// name has no case, so each pair is one variable there).
const VARIABLES: [&str; 9] = [
    "ALL_PROXY",
    "all_proxy",
    "HTTP_PROXY",
    "http_proxy",
    "HTTPS_PROXY",
    "https_proxy",
    "NO_PROXY",
    "no_proxy",
    "REQUEST_METHOD",
];

/// The environment with only `proxies` set, of all the variables a proxy is read from.
fn environment(proxies: &[(&str, &str)]) {
    for name in VARIABLES {
        std::env::remove_var(name);
    }
    for (name, value) in proxies {
        std::env::set_var(name, value);
    }
}

/// Not the package's own version, so a User-Agent that named another is caught.
const VERSION: &str = "9.8.7-proxy.1";
const AGENT: &str = "UNIIVERSE-Desktop/9.8.7-proxy.1";
const TOKEN: &str = "test-token-never-past-the-proxy-00000000000";
const PASSWORD: &str = "a synthetic password";

fn token() -> Token {
    Token::parse(TOKEN).unwrap()
}

/// A client with limits short enough that a request sent the wrong way ends the test quickly.
fn client(origin: &str) -> ServerClient {
    let short = Duration::from_secs(5);
    let timeouts = Timeouts {
        connect: short,
        sign_in: short,
        end: short,
        refresh: short,
        action: short,
        image: short,
        branding: short,
    };
    ServerClient::new(parse_origin(origin).unwrap(), VERSION, timeouts).unwrap()
}

/// A listener on `address` that counts its connections and closes each at once: where a request
/// that goes straight to its server lands, whatever it sends. None when this machine cannot listen
/// there (an IPv6 address without IPv6).
async fn direct(address: &str) -> Option<(u16, Arc<AtomicUsize>)> {
    let listener = TcpListener::bind(address).await.ok()?;
    let port = listener.local_addr().unwrap().port();
    let count = Arc::new(AtomicUsize::new(0));
    let counted = count.clone();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            counted.fetch_add(1, Ordering::SeqCst);
            drop(socket);
        }
    });
    Some((port, count))
}

fn port(origin: &str) -> u16 {
    origin.rsplit(':').next().unwrap().parse().unwrap()
}

#[tokio::test]
async fn an_https_origin_goes_through_https_proxy_which_sees_a_connect_and_no_credential() {
    let _held = ENVIRONMENT.lock().await;
    // A proxy that records each request and refuses it (500): no tunnel is ever made.
    let proxy = serve(Vec::new()).await;
    environment(&[("HTTPS_PROXY", &proxy.origin)]);
    let client = client("https://uniiverse.example");

    // The sign-in (a password), the session check and the end (a bearer): none reached a server.
    let sign_in = client.sign_in("demo", PASSWORD).await.unwrap_err();
    assert!(matches!(sign_in, Error::Unreachable(None)), "{sign_in:?}");
    let check = client.session(&token()).await.unwrap_err();
    assert!(matches!(check, Error::Unreachable(None)), "{check:?}");
    let end = client.sign_out(&token()).await.unwrap_err();
    assert!(matches!(end, Error::Unreachable(None)), "{end:?}");

    let seen = proxy.recorded();
    assert_eq!(seen.len(), 3);
    for request in &seen {
        assert_eq!(
            (request.method.as_str(), request.path.as_str()),
            ("CONNECT", "uniiverse.example:443")
        );
        assert_eq!(request.header("host"), Some("uniiverse.example:443"));
        assert_eq!(request.user_agent.as_deref(), Some(AGENT));
        assert_eq!(request.authorization, None);
        assert_eq!(request.header("proxy-authorization"), None);
        assert_eq!(request.header("cookie"), None);
        assert!(request.body.is_empty());
        // The token and the password stay inside the tunnel: nothing the proxy saw carries them.
        let all = format!("{request:?}");
        assert!(!all.contains(TOKEN) && !all.contains(PASSWORD));
    }
}

#[tokio::test]
async fn a_loopback_origin_is_never_proxied_even_with_all_http_and_https_set() {
    let _held = ENVIRONMENT.lock().await;
    // The proxy any request sent through one would reach; it records each and answers 500.
    let proxy = serve(Vec::new()).await;
    environment(&[
        ("ALL_PROXY", &proxy.origin),
        ("HTTP_PROXY", &proxy.origin),
        ("HTTPS_PROXY", &proxy.origin),
    ]);

    // http, by address and by name: the server itself answers, and the request is in origin form.
    let ok = || Answer::new(200, "application/json", r#"{"ok":true}"#);
    let server = serve(vec![ok(), ok()]).await;
    let at = port(&server.origin);
    for origin in [
        format!("http://127.0.0.1:{at}"),
        format!("http://localhost:{at}"),
    ] {
        let answer = client(&origin).sign_in("demo", PASSWORD).await.unwrap();
        assert_eq!(answer.status, 200, "{origin}");
    }
    let sent = server.recorded();
    assert_eq!(sent.len(), 2);
    for request in &sent {
        assert_eq!(
            (request.method.as_str(), request.path.as_str()),
            ("POST", "/api/desktop/session")
        );
    }

    // https, by address and by name: the TLS handshake goes straight to the address.
    let (at, reached) = direct("127.0.0.1:0").await.unwrap();
    for origin in [
        format!("https://127.0.0.1:{at}"),
        format!("https://localhost:{at}"),
    ] {
        let refused = client(&origin).sign_in("demo", PASSWORD).await;
        assert!(refused.is_err(), "{origin}");
    }
    assert_eq!(reached.load(Ordering::SeqCst), 2);

    // IPv6's loopback: straight there where this machine has IPv6; where it has none, the request
    // fails as unsent, and still never reaches the proxy.
    match direct("[::1]:0").await {
        Some((at, reached)) => {
            for origin in [format!("http://[::1]:{at}"), format!("https://[::1]:{at}")] {
                assert!(client(&origin).sign_in("demo", PASSWORD).await.is_err());
            }
            assert_eq!(reached.load(Ordering::SeqCst), 2);
        }
        None => {
            for origin in ["http://[::1]:9", "https://[::1]:9"] {
                let unsent = client(origin).sign_in("demo", PASSWORD).await.unwrap_err();
                assert!(
                    matches!(unsent, Error::Unreachable(None)),
                    "{origin}: {unsent:?}"
                );
            }
        }
    }

    assert_eq!(
        proxy.connections(),
        0,
        "a loopback request reached the proxy"
    );
}
