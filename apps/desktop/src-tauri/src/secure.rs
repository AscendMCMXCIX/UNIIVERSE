//! The desktop session's credentials in the operating system's credential store (Windows Credential
//! Manager), never in a file the app writes and never in the web view: only this crate reads them,
//! to attach the session's token to requests to the UNIIVERSE server
//! (docs/2.0/decisions/0006-desktop-auth.md).
//!
//! A credential holds bytes. Each build keeps two with each server (src/session.rs): the session
//! record, and the pending end (the tokens of sessions the app left while they were still live,
//! until the server has ended them). Both are named after the running build's identifier and the
//! server's authority, so the release shell (app.uniiverse.desktop) and the test shell
//! (app.uniiverse.desktop.test), and two servers on one host, never share one, as the builds keep
//! their own data folders, instance locks and window classes (src/instance.rs). On Windows a
//! credential's target is `<user>.<service>`: `desktop-session:<identifier>@<host[:port]>.UNIIVERSE`
//! and `desktop-session-end:<identifier>@<host[:port]>.UNIIVERSE`, kept with Local persistence.
//!
//! Before phase 8 each build kept a bare token under the service of its identifier
//! (`desktop-session@<host>.<identifier>` on Windows). No release was made, so no installed app
//! holds one: there is nothing to migrate.

use std::collections::HashMap;
use std::sync::Arc;

use keyring_core::{CredentialStore, Entry};
use url::Url;

use crate::error::{Error, Result};

/// The service of each of the app's credentials.
pub const SERVICE: &str = "UNIIVERSE";

/// Options a platform store takes when a credential is written.
type Modifiers = &'static [(&'static str, &'static str)];

/// The server's authority as the credentials name it: its host, and its port only when the origin
/// names one other than its scheme's default (`Url::port`). So a development server on :3000 and
/// the local-server check on :3299 are two servers.
pub fn authority(origin: &Url) -> String {
    let host = origin.host_str().unwrap_or_default();
    match origin.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_owned(),
    }
}

/// The user of the session record's credential.
pub fn record_user(identifier: &str, authority: &str) -> String {
    format!("desktop-session:{identifier}@{authority}")
}

/// The user of the pending end's credential.
pub fn pending_user(identifier: &str, authority: &str) -> String {
    format!("desktop-session-end:{identifier}@{authority}")
}

/// One credential of the app's, as bytes (set_secret: set_password would store UTF-16 on Windows
/// and halve the room, which is 2,560 bytes there).
pub struct Credential {
    store: Arc<CredentialStore>,
    user: String,
    modifiers: Modifiers,
}

impl Credential {
    fn entry(&self) -> Result<Entry> {
        let entry = if self.modifiers.is_empty() {
            Entry::new_in_store(&self.store, SERVICE, &self.user)
        } else {
            let modifiers: HashMap<&str, &str> = self.modifiers.iter().copied().collect();
            Entry::new_in_store_with_modifiers(&self.store, SERVICE, &self.user, &modifiers)
        };
        entry.map_err(|e| Error::CredentialStore(e.to_string()))
    }

    /// The stored bytes, or None when there is no such credential.
    pub fn get(&self) -> Result<Option<Vec<u8>>> {
        match self.entry()?.get_secret() {
            Ok(bytes) => Ok(Some(bytes)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(e) => Err(Error::CredentialStore(e.to_string())),
        }
    }

    pub fn set(&self, bytes: &[u8]) -> Result<()> {
        self.entry()?
            .set_secret(bytes)
            .map_err(|e| Error::CredentialStore(e.to_string()))
    }

    /// Deletes the credential; deleting one that is not there is no error.
    pub fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(e) => Err(Error::CredentialStore(e.to_string())),
        }
    }

    /// How the platform keeps the stored credential (on Windows: `Local`), if it says.
    pub fn persistence(&self) -> Result<Option<String>> {
        match self.entry()?.get_attributes() {
            Ok(attributes) => Ok(attributes.get("persistence").cloned()),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(e) => Err(Error::CredentialStore(e.to_string())),
        }
    }
}

/// The session's two credentials, of one build with one server (src/session.rs reads and writes
/// them, on one thread).
pub struct SessionStore {
    pub record: Credential,
    pub pending: Credential,
}

impl SessionStore {
    /// The credentials of the build with `identifier` for the server at `authority`, in `store`.
    pub fn new(store: Arc<CredentialStore>, identifier: &str, authority: &str) -> Self {
        Self::with_modifiers(store, identifier, authority, &[])
    }

    fn with_modifiers(
        store: Arc<CredentialStore>,
        identifier: &str,
        authority: &str,
        modifiers: Modifiers,
    ) -> Self {
        Self {
            record: Credential {
                store: store.clone(),
                user: record_user(identifier, authority),
                modifiers,
            },
            pending: Credential {
                store,
                user: pending_user(identifier, authority),
                modifiers,
            },
        }
    }
}

/// The session token, kept bare in the session record's credential: phase 7's store, which the
/// commands use until they keep the session record (PLAN-phase8.md 8k). The session record reads
/// what it keeps as garbage, and deletes it.
pub struct TokenStore {
    credential: Credential,
}

impl TokenStore {
    /// The token of the build with `identifier` for the server at `authority`.
    pub fn new(store: Arc<CredentialStore>, identifier: &str, authority: &str) -> Self {
        Self {
            credential: SessionStore::new(store, identifier, authority).record,
        }
    }

    /// How the platform keeps the stored token (on Windows: `Local`), if it says.
    pub fn persistence(&self) -> Result<Option<String>> {
        self.credential.persistence()
    }

    pub fn get(&self) -> Result<Option<String>> {
        match self.credential.get()? {
            Some(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| Error::CredentialStore("the stored session is not a token".into())),
            None => Ok(None),
        }
    }

    pub fn set(&self, token: &str) -> Result<()> {
        self.credential.set(token.as_bytes())
    }

    pub fn delete(&self) -> Result<()> {
        self.credential.delete()
    }
}

/// The platform's credential store, and the options its credentials are written with.
fn platform_store() -> Result<(Arc<CredentialStore>, Modifiers)> {
    #[cfg(windows)]
    {
        let store: Arc<CredentialStore> = windows_native_keyring_store::Store::new()
            .map_err(|e| Error::CredentialStore(e.to_string()))?;
        // Local: kept across restarts, on this computer only. The store's default, Enterprise,
        // roams with a domain user's roaming profile and would carry one device's session to others.
        Ok((store, &[("persistence", "Local")]))
    }
    #[cfg(target_os = "linux")]
    {
        // Development builds only: the kernel keyring, which a desktop login session provides.
        let store: Arc<CredentialStore> = linux_keyutils_keyring_store::Store::new()
            .map_err(|e| Error::CredentialStore(e.to_string()))?;
        Ok((store, &[]))
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        Err(Error::CredentialStore(
            "no credential store on this platform".into(),
        ))
    }
}

/// The session's credentials in the platform's store, for the build with `identifier` and the
/// server at `authority`.
pub fn platform_session_store(identifier: &str, authority: &str) -> Result<SessionStore> {
    let (store, modifiers) = platform_store()?;
    Ok(SessionStore::with_modifiers(
        store, identifier, authority, modifiers,
    ))
}

/// Phase 7's token store in the platform's store (`TokenStore`), for the build with `identifier`
/// and the server at `authority`.
pub fn platform_token_store(identifier: &str, authority: &str) -> Result<TokenStore> {
    Ok(TokenStore {
        credential: platform_session_store(identifier, authority)?.record,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const RELEASE_SHELL: &str = "app.uniiverse.desktop";
    const TEST_SHELL: &str = "app.uniiverse.desktop.test";

    /// The service and user a credential's entry is made from.
    fn entry_of(credential: &Credential) -> (String, String) {
        credential.entry().unwrap().get_specifiers().unwrap()
    }

    #[test]
    fn each_build_keeps_its_own_session_with_a_server() {
        // The release shell and the test shell on one machine, against one server, as in the
        // Desktop workflow's Windows job: two entries, so neither starts signed in with the other's
        // session nor signs the other out (K24).
        let store = keyring_core::mock::Store::new().unwrap();
        let release = TokenStore::new(store.clone(), RELEASE_SHELL, "127.0.0.1");
        let test_shell = TokenStore::new(store.clone(), TEST_SHELL, "127.0.0.1");
        release.set("synthetic-release-shell-token").unwrap();
        assert_eq!(test_shell.get().unwrap(), None);
        test_shell.set("synthetic-test-shell-token").unwrap();
        test_shell.delete().unwrap();
        assert_eq!(test_shell.get().unwrap(), None);
        assert_eq!(
            release.get().unwrap().as_deref(),
            Some("synthetic-release-shell-token")
        );

        // The entries: the service UNIIVERSE, the build's identifier and the server's authority in
        // the user. On Windows the target is
        // `desktop-session:app.uniiverse.desktop[.test]@127.0.0.1.UNIIVERSE`.
        assert_eq!(
            entry_of(&release.credential),
            (
                "UNIIVERSE".to_owned(),
                "desktop-session:app.uniiverse.desktop@127.0.0.1".to_owned()
            )
        );
        assert_eq!(
            entry_of(&test_shell.credential),
            (
                "UNIIVERSE".to_owned(),
                "desktop-session:app.uniiverse.desktop.test@127.0.0.1".to_owned()
            )
        );

        // One build's sessions with two servers stay apart too.
        let elsewhere = TokenStore::new(store, RELEASE_SHELL, "uniiverse.example");
        assert_eq!(elsewhere.get().unwrap(), None);
    }

    #[test]
    fn the_token_store_keeps_the_record_s_credential_as_bytes() {
        // Until the commands keep the session record (PLAN-phase8.md 8k), phase 7's token store
        // writes the bare token in the record's own credential, as UTF-8 bytes (no longer
        // set_password's UTF-16), so the session record reads it as garbage and deletes it.
        let store = keyring_core::mock::Store::new().unwrap();
        let tokens = TokenStore::new(store.clone(), RELEASE_SHELL, "127.0.0.1:3000");
        tokens.set("synthetic-session-token").unwrap();
        let sessions = SessionStore::new(store, RELEASE_SHELL, "127.0.0.1:3000");
        assert_eq!(
            sessions.record.get().unwrap().as_deref(),
            Some(&b"synthetic-session-token"[..])
        );
        assert_eq!(sessions.pending.get().unwrap(), None);
        // Bytes that are not UTF-8 are no token.
        sessions.record.set(&[0xff, 0xfe, 0x00]).unwrap();
        assert!(matches!(tokens.get(), Err(Error::CredentialStore(_))));
    }

    #[test]
    fn the_record_and_the_pending_end_are_two_credentials_named_by_build_and_server() {
        let store = keyring_core::mock::Store::new().unwrap();
        let sessions = SessionStore::new(store.clone(), TEST_SHELL, "127.0.0.1:3299");
        assert_eq!(
            entry_of(&sessions.record),
            (
                SERVICE.to_owned(),
                "desktop-session:app.uniiverse.desktop.test@127.0.0.1:3299".to_owned()
            )
        );
        assert_eq!(
            entry_of(&sessions.pending),
            (
                SERVICE.to_owned(),
                "desktop-session-end:app.uniiverse.desktop.test@127.0.0.1:3299".to_owned()
            )
        );
        assert_eq!(SERVICE, "UNIIVERSE");

        // Bytes in, the same bytes out, for each apart; a delete of nothing is no error.
        sessions
            .record
            .set("{\"v\":1,\"é\":\"名\"}".as_bytes())
            .unwrap();
        assert_eq!(sessions.pending.get().unwrap(), None);
        sessions.pending.set(b"pending").unwrap();
        sessions.record.delete().unwrap();
        sessions.record.delete().unwrap();
        assert_eq!(sessions.record.get().unwrap(), None);
        assert_eq!(
            sessions.pending.get().unwrap().as_deref(),
            Some(&b"pending"[..])
        );

        // Another port on the same host is another server, with credentials of its own.
        let other_port = SessionStore::new(store, TEST_SHELL, "127.0.0.1:3000");
        assert_eq!(other_port.pending.get().unwrap(), None);
    }

    #[test]
    fn a_server_s_authority_is_its_host_and_any_port_it_names() {
        let authority_of = |origin: &str| authority(&Url::parse(origin).unwrap());
        assert_eq!(
            authority_of("https://uniiverse.example"),
            "uniiverse.example"
        );
        // The scheme's default port is no port (Url::port), and a host is lower-cased.
        assert_eq!(
            authority_of("https://UNIIVERSE.example:443/"),
            "uniiverse.example"
        );
        assert_eq!(
            authority_of("https://uniiverse.example:8443"),
            "uniiverse.example:8443"
        );
        assert_eq!(authority_of("http://127.0.0.1:3000"), "127.0.0.1:3000");
        assert_eq!(authority_of("http://127.0.0.1"), "127.0.0.1");
        assert_eq!(authority_of("http://localhost:3299"), "localhost:3299");
        assert_eq!(authority_of("http://[::1]:3000"), "[::1]:3000");
        assert_eq!(
            record_user("app.uniiverse.desktop", "127.0.0.1:3000"),
            "desktop-session:app.uniiverse.desktop@127.0.0.1:3000"
        );
        assert_eq!(
            pending_user("app.uniiverse.desktop", "127.0.0.1:3000"),
            "desktop-session-end:app.uniiverse.desktop@127.0.0.1:3000"
        );
    }
}
