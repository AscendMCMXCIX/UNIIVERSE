//! Application updates (docs/2.0/decisions/0008-updates-and-signing.md).
//!
//! The updater plugin is registered only in a build whose configuration is safe (`safe_config`):
//! it carries the update signing key (`plugins.updater.pubkey`), requires every signature to name
//! the version it was signed for (`requireSignedVersion`), and turns on none of the plugin's
//! `dangerous…` transport options. A development build has no key, and so no updater; a release
//! configuration that leaves out `requireSignedVersion` gets no updater either, rather than one
//! that a tampered answer could send back to an older signed release.
//!
//! The check runs here, never from the web view: it asks the build's own server, with the session
//! token, so only signed-in members see an update. Every downloaded installer is verified against
//! the public key before anything runs it.

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::error::{Error, Result};
use crate::server::ServerClient;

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

pub async fn check<R: Runtime>(
    app: &AppHandle<R>,
    server: &ServerClient,
    token: Option<String>,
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
    if let Some(token) = token {
        builder = builder
            .header("Authorization", format!("Bearer {token}"))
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
    use super::safe_config;
    use serde_json::json;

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
