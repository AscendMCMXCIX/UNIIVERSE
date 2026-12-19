//! Application updates (docs/2.0/decisions/0008-updates-and-signing.md).
//!
//! The updater plugin is registered only in a build whose configuration is safe (`safe_config`):
//! it carries the update signing key (`plugins.updater.pubkey`), requires every signature to name
//! the version it was signed for (`requireSignedVersion`), and turns on none of the plugin's
//! `dangerous…` transport options. A development build has no key, and so no updater; a release
//! configuration that leaves out `requireSignedVersion` gets no updater either, rather than one
//! that a tampered answer could send back to an older signed release.
//!
//! The check runs here, never from the web view: it asks the build's own server, with the live
//! session's token, so only signed-in members see an update. An update found is kept only while
//! the session it was checked with lasts (src/commands.rs, the generation), and its download
//! carries the token only to the server's own origin, and only while a session is live
//! (`rewrite_authorization`). Every downloaded installer is verified against the public key
//! before anything runs it.

use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION};
use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

use crate::error::{Error, Result};
use crate::server::ServerClient;
use crate::session::Token;

#[derive(Debug, Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    pub notes: Option<String>,
    pub date: Option<String>,
}

/// Whether this build's updater configuration is safe to run (and so has the updater plugin).
pub fn configured(config: &tauri::Config) -> bool {
    safe_config(config.plugins.0.get("updater"))
}

/// The plugin's configuration: a signing key, signed versions required, no `dangerous…` option on.
pub fn safe_config(updater: Option<&serde_json::Value>) -> bool {
    let Some(updater) = updater.and_then(|u| u.as_object()) else {
        return false;
    };
    let key = updater
        .get("pubkey")
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty());
    let signed_versions =
        updater.get("requireSignedVersion") == Some(&serde_json::Value::Bool(true));
    let dangerous = updater.iter().any(|(name, value)| {
        name.starts_with("dangerous") && value != &serde_json::Value::Bool(false)
    });
    key && signed_versions && !dangerous
}

/// The update endpoint on the build's server: `/api/desktop/update/{target}/{arch}/{version}`.
fn endpoint(server: &ServerClient) -> Result<url::Url> {
    server
        .origin()
        .join("/api/desktop/update/{{target}}/{{arch}}/{{current_version}}")
        .map_err(|e| Error::Update(e.to_string()))
}

/// The bearer header of `token`, marked sensitive so no debug output shows it.
fn bearer(token: &Token) -> Option<HeaderValue> {
    let mut value = HeaderValue::from_str(&format!("Bearer {}", token.secret())).ok()?;
    value.set_sensitive(true);
    Some(value)
}

/// The headers an update's download is sent with, before an install (P8D-06): the Authorization
/// the check sent goes, and the live session's token, `live`, is put back only when the download
/// is on the server's own origin. The first part of D3-a's rule (ADR 0019): the shell sends the
/// token only to the UNIIVERSE server's exact origin. Phase 16 adds the redirect endpoint.
pub fn rewrite_authorization(
    headers: &mut HeaderMap,
    download_url: &Url,
    server_origin: &Url,
    live: Option<&Token>,
) {
    headers.remove(AUTHORIZATION);
    if download_url.origin() != server_origin.origin() {
        return;
    }
    if let Some(value) = live.and_then(bearer) {
        headers.insert(AUTHORIZATION, value);
    }
}

pub async fn check<R: Runtime>(
    app: &AppHandle<R>,
    server: &ServerClient,
    token: Option<&Token>,
) -> Result<Option<Update>> {
    if !configured(app.config()) {
        return Err(Error::Update(
            "this build has no safe update configuration (signing key, signed versions)".into(),
        ));
    }
    let mut builder = app
        .updater_builder()
        .endpoints(vec![endpoint(server)?])
        .map_err(|e| Error::Update(e.to_string()))?;
    if let Some(value) = token.and_then(bearer) {
        builder = builder
            .header(AUTHORIZATION, value)
            .map_err(|e| Error::Update(e.to_string()))?;
    }
    builder
        .build()
        .map_err(|e| Error::Update(e.to_string()))?
        .check()
        .await
        .map_err(|e| Error::Update(e.to_string()))
}

pub fn info(update: &Update) -> UpdateInfo {
    UpdateInfo {
        version: update.version.clone(),
        current: update.current_version.clone(),
        notes: update.body.clone(),
        date: update.date.map(|d| d.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::{rewrite_authorization, safe_config};
    use crate::session::Token;
    use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, USER_AGENT};
    use serde_json::json;
    use url::Url;

    #[test]
    fn s14_an_install_sends_the_live_token_to_the_server_s_own_origin_alone() {
        // RC14's install half (P8D-06): whatever bearer the check sent is dropped; the live
        // session's token goes back only to a download on the server's exact origin.
        let origin = Url::parse("https://uniiverse.example").unwrap();
        let old = Token::parse(&format!("d1.{}", "o".repeat(43))).unwrap();
        let live = Token::parse(&format!("d1.{}", "l".repeat(43))).unwrap();
        let headers = || {
            let mut headers = HeaderMap::new();
            headers.insert(
                AUTHORIZATION,
                HeaderValue::from_str(&format!("Bearer {}", old.secret())).unwrap(),
            );
            headers.insert(
                USER_AGENT,
                HeaderValue::from_static("UNIIVERSE-Desktop/1.0.0"),
            );
            headers
        };
        let bearer = |headers: &HeaderMap| {
            headers
                .get(AUTHORIZATION)
                .map(|value| value.to_str().unwrap().to_owned())
        };

        let mut same = headers();
        let download = Url::parse("https://uniiverse.example/api/desktop/download/1").unwrap();
        rewrite_authorization(&mut same, &download, &origin, Some(&live));
        assert_eq!(bearer(&same), Some(format!("Bearer {}", live.secret())));
        assert!(same.get(AUTHORIZATION).unwrap().is_sensitive());
        assert_eq!(same.get(USER_AGENT).unwrap(), "UNIIVERSE-Desktop/1.0.0");

        // Signed out since the check: no bearer at all.
        let mut ended = headers();
        rewrite_authorization(&mut ended, &download, &origin, None);
        assert_eq!(bearer(&ended), None);

        // Another origin, another scheme or another port: no bearer, even while live.
        for elsewhere in [
            "https://downloads.example/uniiverse.msi",
            "http://uniiverse.example/api/desktop/download/1",
            "https://uniiverse.example:8443/api/desktop/download/1",
            "https://uniiverse.example.evil.example/x",
        ] {
            let mut other = headers();
            rewrite_authorization(
                &mut other,
                &Url::parse(elsewhere).unwrap(),
                &origin,
                Some(&live),
            );
            assert_eq!(bearer(&other), None, "{elsewhere}");
        }
    }

    #[test]
    fn the_updater_runs_only_with_a_key_and_signed_versions() {
        assert!(!safe_config(None), "no configuration");
        assert!(!safe_config(Some(&json!({}))), "no key");
        assert!(
            !safe_config(Some(&json!({ "pubkey": " " }))),
            "an empty key"
        );
        assert!(
            !safe_config(Some(&json!({ "pubkey": "KEY" }))),
            "signed versions not required: a tampered answer could downgrade"
        );
        assert!(!safe_config(Some(
            &json!({ "pubkey": "KEY", "requireSignedVersion": "true" })
        )));
        assert!(safe_config(Some(
            &json!({ "pubkey": "KEY", "requireSignedVersion": true })
        )));
    }

    #[test]
    fn no_dangerous_transport_option_is_accepted() {
        for option in [
            "dangerousInsecureTransportProtocol",
            "dangerousAcceptInvalidCerts",
            "dangerousAcceptInvalidHostnames",
            "dangerousSomethingNew",
        ] {
            let config = json!({ "pubkey": "KEY", "requireSignedVersion": true, option: true });
            assert!(!safe_config(Some(&config)), "{option}");
            let off = json!({ "pubkey": "KEY", "requireSignedVersion": true, option: false });
            assert!(safe_config(Some(&off)), "{option} off");
        }
    }
}
