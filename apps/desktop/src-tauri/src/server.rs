//! Requests from the desktop to the UNIIVERSE server (docs/2.0/decisions/0006-desktop-auth.md).
//!
//! The web view never holds the session token and never talks to the server itself (its content
//! security policy allows no remote connections). It asks this module, which:
//!   - sends only to the one server this build was made for (https, or a loopback address in
//!     development), fixed at build time and never settable from the web view;
//!   - sends only to the server's desktop endpoints (`/api/desktop/...`), GET or POST, and, for the
//!     image scheme (src/images), two kinds of GET without any credential: the team's branding
//!     (`/api/branding/...`) and public lineup pictures (`/api/public/...`);
//!   - attaches the token from the operating system's credential store, and forgets it when the
//!     server says the session is over (401). A member picture's 401 is the exception: the token is
//!     left alone (an image can race a newer sign-in), and the image scheme stops asking for that
//!     session's pictures instead;
//!   - names a session to the image scheme only by a hash of its token (`image_session`), so the
//!     token never leaves this module;
//!   - follows no redirects and accepts answers up to a size limit;
//!   - tells "nothing was sent" (no connection) apart from "sent, but no answer came back" (the
//!     server may have acted), so the web view never takes an unanswered change for an unsent one.

use std::time::Duration;

use reqwest::{redirect::Policy, Method};
use serde::Serialize;
use serde_json::{json, Value};
use url::{Host, Url};

use crate::error::{Error, Result};
use crate::images::fetch::Sent;
use crate::images::store::{digest_hex, SESSION_CHARS};
use crate::images::Target;
use crate::secure::TokenStore;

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
/// How long a request may take, from connecting to the end of the answer.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);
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

/// The session key of `token`: 32 hexadecimal characters of SHA-256("uniiverse-image-session",
/// NUL, token). Computed here, so the token never leaves this module.
fn session_key(token: &str) -> String {
    digest_hex(&[IMAGE_SESSION, token.as_bytes()], SESSION_CHARS)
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
fn public_image(origin: &Url, target: &Target) -> Result<(Url, Duration)> {
    let (prefix, timeout) = match target {
        Target::Branding { .. } => ("/api/branding/", BRANDING_TIMEOUT),
        Target::Public { .. } => ("/api/public/", IMAGE_TIMEOUT),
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

/// The time limit for a request to this path.
pub fn timeout_for(path: &str) -> Duration {
    if path.starts_with(ACTIONS) {
        ACTION_TIMEOUT
    } else {
        REQUEST_TIMEOUT
    }
}

/// A failed send: before a connection was made nothing was sent; after, the server may have acted.
fn send_error(error: reqwest::Error) -> Error {
    if error.is_connect() {
        Error::Unreachable
    } else {
        Error::NoAnswer
    }
}

/// The server this build talks to: https, or http on a loopback address for development. An origin
/// only: no path, query, fragment or credentials.
pub fn parse_origin(value: &str) -> Result<Url> {
    let url = Url::parse(value).map_err(|_| Error::Origin(value.into()))?;
    let loopback = match url.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    };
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

/// A server answer as the web view receives it.
#[derive(Debug, Serialize)]
pub struct Reply {
    pub status: u16,
    pub body: Value,
}

pub struct ServerClient {
    origin: Url,
    http: reqwest::Client,
    tokens: TokenStore,
}

impl ServerClient {
    /// A client for the build's server. `version` is the app's own version, which every request
    /// names in its User-Agent (`UNIIVERSE-Desktop/<version>`): the shell passes its package
    /// version, read from apps/desktop/package.json through tauri.conf.json, so the server sees the
    /// version the build was made from.
    pub fn new(origin: Url, tokens: TokenStore, version: &str) -> Result<Self> {
        install_crypto_provider();
        let http = reqwest::Client::builder()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .timeout(REQUEST_TIMEOUT)
            .https_only(origin.scheme() == "https")
            .user_agent(format!("UNIIVERSE-Desktop/{version}"))
            .build()
            .map_err(|_| Error::Unreachable)?;
        Ok(Self {
            origin,
            http,
            tokens,
        })
    }

    pub fn origin(&self) -> &Url {
        &self.origin
    }

    pub fn signed_in(&self) -> Result<bool> {
        Ok(self.tokens.get()?.is_some())
    }

    /// The token, for the update check alone (sent to this same server's update endpoint).
    pub(crate) fn token_for_updates(&self) -> Result<Option<String>> {
        self.tokens.get()
    }

    /// The session key of the stored token (`session_key`), or None when signed out: the image
    /// scheme keeps and serves a session's member pictures under it.
    pub(crate) fn image_session(&self) -> Result<Option<String>> {
        Ok(self.tokens.get()?.map(|token| session_key(&token)))
    }

    /// A member's picture through the server's bearer route (`/api/desktop/images/...?v=`, through
    /// `endpoint`), with the stored token, and the session key of the token it sent. The token is
    /// never deleted here, whatever the answer: an image can race a newer sign-in, so a 401 only
    /// stops the image scheme asking for that session's pictures.
    pub(crate) async fn fetch_member_image(&self, target: &Target) -> Result<(String, Sent)> {
        let Target::Member { .. } = target else {
            return Err(Error::Path("not a member's picture".into()));
        };
        let upstream = target
            .upstream(&self.origin)
            .ok_or_else(|| Error::Path("not a member's picture".into()))?;
        let url = endpoint(&self.origin, &path_and_query(&upstream))?;
        let token = self.tokens.get()?.ok_or(Error::SignedOut)?;
        let session = session_key(&token);
        let sent = self
            .http
            .get(url)
            .timeout(IMAGE_TIMEOUT)
            .bearer_auth(token)
            .send()
            .await;
        Ok((session, Sent::from(sent)))
    }

    /// The team's branding or a public lineup's picture through its public route, with no token
    /// and no other credential (this client keeps no cookies), as the web's own pages fetch them.
    pub(crate) async fn fetch_public_image(&self, target: &Target) -> Result<Sent> {
        let (url, timeout) = public_image(&self.origin, target)?;
        Ok(Sent::from(self.http.get(url).timeout(timeout).send().await))
    }

    /// Signs in with a username and password: the server's answer goes back to the web view
    /// without the token, which goes to the credential store.
    pub async fn sign_in(&self, username: &str, password: &str) -> Result<Reply> {
        let url = endpoint(&self.origin, "/api/desktop/session")?;
        let response = self
            .http
            .post(url)
            .json(&json!({ "username": username, "password": password }))
            .send()
            .await
            .map_err(send_error)?;
        let status = response.status().as_u16();
        let mut body = read_body(response).await?;
        if status == 200 {
            let token = body
                .get("token")
                .and_then(Value::as_str)
                .filter(|t| !t.is_empty())
                .ok_or(Error::BadResponse)?
                .to_owned();
            self.tokens.set(&token)?;
        }
        if let Some(fields) = body.as_object_mut() {
            fields.remove("token");
        }
        Ok(Reply { status, body })
    }

    /// Ends the session on the server when it can be reached, and forgets the token either way.
    pub async fn sign_out(&self) -> Result<()> {
        if let Some(token) = self.tokens.get()? {
            if let Ok(url) = endpoint(&self.origin, "/api/desktop/session/end") {
                let _ = self.http.post(url).bearer_auth(token).send().await;
            }
        }
        self.tokens.delete()
    }

    /// A request to a desktop endpoint with the stored session.
    pub async fn request(&self, method: &str, path: &str, body: Option<Value>) -> Result<Reply> {
        let method = match method {
            "GET" => Method::GET,
            "POST" => Method::POST,
            other => return Err(Error::Method(other.chars().take(20).collect())),
        };
        let url = endpoint(&self.origin, path)?;
        let token = self.tokens.get()?.ok_or(Error::SignedOut)?;
        let mut request = self
            .http
            .request(method, url)
            .timeout(timeout_for(path))
            .bearer_auth(token);
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.map_err(send_error)?;
        let status = response.status().as_u16();
        if status == 401 {
            // The server ended or refused the session: the token is no use any more.
            self.tokens.delete()?;
        }
        Ok(Reply {
            status,
            body: read_body(response).await?,
        })
    }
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
        let (url, timeout) =
            public_image(&origin, &target("server/api/branding/logo?v=3")).unwrap();
        assert_eq!(
            url.as_str(),
            "https://uniiverse.example/api/branding/logo?v=3"
        );
        assert_eq!(timeout, BRANDING_TIMEOUT);
        let lineup = target(&format!("server/api/public/card-banners/{UUID}?v=4"));
        let (url, timeout) = public_image(&origin, &lineup).unwrap();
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
            assert!(public_image(&origin, &target(&other)).is_err(), "{other}");
        }
        // A target built by hand is checked again: the version must be digits.
        let forged = Target::Branding {
            asset: "logo",
            version: "1&x=2".into(),
        };
        assert!(public_image(&origin, &forged).is_err());
        let empty = Target::Public {
            picture: crate::images::Picture::Avatar,
            id: UUID.into(),
            version: String::new(),
        };
        assert!(public_image(&origin, &empty).is_err());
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
        assert_eq!(timeout_for("/api/desktop/actions/run"), ACTION_TIMEOUT);
        assert!(ACTION_TIMEOUT > Duration::from_secs(300));
        for other in [
            "/api/desktop/session",
            "/api/desktop/sync/pull?cursor=1.0",
            "/api/desktop/actionsrun",
            "/api/desktop/action/run",
        ] {
            assert_eq!(timeout_for(other), REQUEST_TIMEOUT, "{other}");
        }
    }
}
