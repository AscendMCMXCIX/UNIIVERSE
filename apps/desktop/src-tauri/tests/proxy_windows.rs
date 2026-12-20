//! Windows' own proxy settings and the server client (src/server.rs; desktop-session §3.5,
//! PLAN-phase8.md 8l). Where the environment names no proxy, the server client takes the one the
//! current user's Internet Settings name (HKCU\Software\Microsoft\Windows\CurrentVersion\Internet
//! Settings: ProxyEnable, ProxyServer and ProxyOverride), which reqwest's system-proxy feature
//! (declared in Cargo.toml) reads through hyper-util each time a client is built. So:
//!   - a static proxy ("127.0.0.1:<port>", turned on) routes an https origin through a CONNECT to
//!     it, which names the server's address and the app's version and carries no credential, and
//!     nothing reaches the server itself; a loopback origin still goes straight to its server;
//!   - a per-protocol value ("http=…;https=…"), which does not parse as a proxy's address, leaves
//!     the request direct: it reaches the server itself, and the proxy the value names sees
//!     nothing. Neither PAC (AutoConfigURL) nor WPAD (AutoDetect) is read at all (PLAN.md §8,
//!     phases 16 and 18).
//!
//! The https origin is this PC's own IPv4 address on its default route, not a loopback one, so the
//! proxy rules apply to it and a request sent straight there is seen arriving.
//!
//! They change the current user's proxy settings for a moment, so they are ignored unless asked
//! for, and refuse to run without UNIIVERSE_REGISTRY_PROXY_TEST=1, which the Desktop workflow's
//! Windows job sets for its one step that runs them (`cargo test --locked --test proxy_windows --
//! --ignored`). Each test saves the three values first and puts them back as it ends, whether it
//! passed or not (`Saved`'s Drop); the workflow's next step puts back what that step saved before
//! them, whatever happened. Nothing here prints a value of the settings or an address.
//!
//! Both passed on the Windows runner in Desktop run 50478826253 (19 Dec 2026, at 213bb59, with
//! MSVC and Rust 1.100.1), and the step after them found the three values as they were before.

#![cfg(windows)]

mod common;

use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use common::{serve, Answer, Recorded};
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use uniiverse_desktop::error::Error;
use uniiverse_desktop::server::{parse_origin, ServerClient, Timeouts};
use uniiverse_desktop::session::Token;
use windows_registry::{Key, Value, CURRENT_USER};

/// Held while a test changes the settings and the environment, and sends.
static SETTINGS: Mutex<()> = Mutex::const_new(());

const INTERNET_SETTINGS: &str = r"Software\Microsoft\Windows\CurrentVersion\Internet Settings";
/// The values hyper-util reads (its matcher's `win::with_system`), which the tests change.
const NAMES: [&str; 3] = ["ProxyEnable", "ProxyServer", "ProxyOverride"];
/// The environment's variables: a proxy any of them named would be taken before the settings'.
/// Windows' variable names have no case.
const VARIABLES: [&str; 5] = [
    "ALL_PROXY",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "REQUEST_METHOD",
];

const VERSION: &str = "9.8.7-proxy.1";
const AGENT: &str = "UNIIVERSE-Desktop/9.8.7-proxy.1";
const TOKEN: &str = "test-token-never-past-the-proxy-00000000000";
const PASSWORD: &str = "a synthetic password";

/// Only with UNIIVERSE_REGISTRY_PROXY_TEST=1: the tests change the current user's proxy settings.
fn consent() {
    assert_eq!(
        std::env::var("UNIIVERSE_REGISTRY_PROXY_TEST").as_deref(),
        Ok("1"),
        "this test changes the current user's proxy settings for a moment: it runs only with \
         UNIIVERSE_REGISTRY_PROXY_TEST=1 (the Desktop workflow's Windows step)"
    );
}

/// The three values as they are (None: absent), in `NAMES`' order.
fn read(key: &Key) -> windows_registry::Result<Vec<(&'static str, Option<Value>)>> {
    let present: Vec<(String, Value)> = key.values()?.collect();
    Ok(NAMES
        .iter()
        .map(|name| {
            let value = present
                .iter()
                .find(|(found, _)| found.eq_ignore_ascii_case(name))
                .map(|(_, value)| value.clone());
            (*name, value)
        })
        .collect())
}

/// The three values as they were, put back when this is dropped, passed or failed.
struct Saved {
    key: Key,
    values: Vec<(&'static str, Option<Value>)>,
}

impl Saved {
    fn take() -> Saved {
        let key = CURRENT_USER
            .create(INTERNET_SETTINGS)
            .expect("the current user's Internet Settings open for writing");
        let values = read(&key).expect("the Internet Settings' values can be read");
        Saved { key, values }
    }

    /// The settings a test needs: the proxy turned on, `server` as its value, and no exceptions.
    fn proxy(&self, server: &str) {
        self.key.set_u32("ProxyEnable", 1).unwrap();
        self.key.set_string("ProxyServer", server).unwrap();
        let _ = self.key.remove_value("ProxyOverride");
    }
}

impl Drop for Saved {
    fn drop(&mut self) {
        for (name, value) in &self.values {
            // A value that was absent and is absent again cannot be removed twice: no matter.
            let _ = match value {
                Some(value) => self.key.set_value(name, value),
                None => self.key.remove_value(name),
            };
        }
        if !matches!(read(&self.key), Ok(now) if now == self.values) {
            eprintln!(
                "The proxy settings were not all put back; the workflow's next step puts them back."
            );
        }
    }
}

/// The environment with no proxy variable, so the settings are what the client reads.
fn no_proxy_variables() {
    for name in VARIABLES {
        std::env::remove_var(name);
    }
}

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

/// This PC's own IPv4 address on its default route: not a loopback address, so the proxy rules
/// apply to it, and a listener on it is reached straight from here. A UDP socket's connect sends
/// nothing; it only picks the route, and so the address, toward 192.0.2.1 (TEST-NET-1).
fn own_address() -> Ipv4Addr {
    let socket = UdpSocket::bind("0.0.0.0:0").unwrap();
    socket
        .connect("192.0.2.1:9")
        .expect("this PC has a route out");
    match socket.local_addr().unwrap().ip() {
        IpAddr::V4(ip) if !ip.is_loopback() && !ip.is_unspecified() => ip,
        _ => panic!("this PC has no IPv4 address of its own on its default route"),
    }
}

/// A listener on `ip` that counts its connections and closes each at once: where a request sent
/// straight to that address lands.
async fn direct(ip: Ipv4Addr) -> (u16, Arc<AtomicUsize>) {
    let listener = TcpListener::bind((ip, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let count = Arc::new(AtomicUsize::new(0));
    let counted = count.clone();
    tokio::spawn(async move {
        while let Ok((socket, _)) = listener.accept().await {
            counted.fetch_add(1, Ordering::SeqCst);
            drop(socket);
        }
    });
    (port, count)
}

/// What the proxy saw of these tests' own requests (any other program that took the settings in
/// that moment is left out): each one naming `target`.
fn of(seen: &[Recorded], target: &str) -> Vec<Recorded> {
    seen.iter()
        .filter(|request| format!("{request:?}").contains(target))
        .cloned()
        .collect()
}

#[tokio::test]
#[ignore = "changes the current user's proxy settings: the Desktop workflow's Windows step runs it"]
async fn a_static_proxy_in_windows_settings_routes_https_and_never_loopback() {
    consent();
    let _held = SETTINGS.lock().await;
    no_proxy_variables();
    // The proxy: it records each request and refuses it (500), so no tunnel is ever made.
    let proxy = serve(Vec::new()).await;
    let ip = own_address();
    let (at, reached) = direct(ip).await;
    let target = format!("{ip}:{at}");
    let server = serve(vec![Answer::new(200, "application/json", r#"{"ok":true}"#)]).await;

    let saved = Saved::take();
    saved.proxy(proxy.origin.trim_start_matches("http://"));
    // Built now, so each client reads the settings as the test set them.
    let remote = client(&format!("https://{target}"));
    let sign_in = remote.sign_in("demo", PASSWORD).await.unwrap_err();
    let check = remote
        .session(&Token::parse(TOKEN).unwrap())
        .await
        .unwrap_err();
    let loopback = client(&server.origin).sign_in("demo", PASSWORD).await;
    drop(saved);

    // The https origin's requests went to the proxy, and were refused there: not sent.
    assert!(matches!(sign_in, Error::Unreachable(None)), "{sign_in:?}");
    assert!(matches!(check, Error::Unreachable(None)), "{check:?}");
    assert_eq!(
        reached.load(Ordering::SeqCst),
        0,
        "a request went past the proxy"
    );
    let seen = of(&proxy.recorded(), &target);
    assert_eq!(seen.len(), 2);
    for request in &seen {
        assert_eq!(
            (request.method.as_str(), request.path.as_str()),
            ("CONNECT", target.as_str())
        );
        assert_eq!(request.user_agent.as_deref(), Some(AGENT));
        assert_eq!(request.authorization, None);
        assert_eq!(request.header("proxy-authorization"), None);
        assert!(request.body.is_empty());
    }
    assert!(proxy
        .recorded()
        .iter()
        .all(|request| !format!("{request:?}").contains(TOKEN)
            && !format!("{request:?}").contains(PASSWORD)));
    // The loopback origin's went straight to its server.
    assert_eq!(loopback.unwrap().status, 200);
    assert_eq!(server.recorded().len(), 1);
    assert!(of(
        &proxy.recorded(),
        server.origin.trim_start_matches("http://")
    )
    .is_empty());
}

#[tokio::test]
#[ignore = "changes the current user's proxy settings: the Desktop workflow's Windows step runs it"]
async fn a_per_protocol_proxy_value_in_windows_settings_goes_direct() {
    consent();
    let _held = SETTINGS.lock().await;
    no_proxy_variables();
    let proxy = serve(Vec::new()).await;
    let address = proxy.origin.trim_start_matches("http://").to_owned();
    let ip = own_address();
    let (at, reached) = direct(ip).await;
    let target = format!("{ip}:{at}");

    let saved = Saved::take();
    saved.proxy(&format!("http={address};https={address}"));
    let sent = client(&format!("https://{target}"))
        .sign_in("demo", PASSWORD)
        .await;
    drop(saved);

    // Straight to the address: the listener there closed the connection, so the request failed;
    // the proxy the value names saw nothing of it.
    assert!(sent.is_err());
    assert_eq!(
        reached.load(Ordering::SeqCst),
        1,
        "the request did not go direct"
    );
    assert!(of(&proxy.recorded(), &target).is_empty());
}
