//! The desktop session's token in the operating system's credential store (Windows Credential
//! Manager), never in a file the app writes and never in the web view: only this crate reads it,
//! to attach it to requests to the UNIIVERSE server (docs/2.0/decisions/0006-desktop-auth.md).

use std::collections::HashMap;
use std::sync::Arc;

use keyring_core::{CredentialStore, Entry};

use crate::error::{Error, Result};

/// Options a platform store takes when a token is written.
type Modifiers = &'static [(&'static str, &'static str)];

/// One build's session token with one server. Its entry's service is the running build's
/// identifier and its user names the server's host, so a development server's and production's
/// never mix, and neither do two builds': the release shell and the test shell
/// (app.uniiverse.desktop.test) keep their own sessions, as they keep their own data folders,
/// instance locks and window classes (src/instance.rs), on a machine that runs both against one
/// server. On Windows the entry's target is `desktop-session@<host>.<identifier>`.
///
/// Before this, every build stored its token under the service "UNIIVERSE". No release has been
/// made, so no installed app holds a token there: there is nothing to migrate.
pub struct TokenStore {
    store: Arc<CredentialStore>,
    service: String,
    user: String,
    modifiers: Modifiers,
}

impl TokenStore {
    /// The token of the build with `identifier` for the server at `host`.
    pub fn new(store: Arc<CredentialStore>, identifier: &str, host: &str) -> Self {
        Self::with_modifiers(store, identifier, host, &[])
    }

    fn with_modifiers(
        store: Arc<CredentialStore>,
        identifier: &str,
        host: &str,
        modifiers: Modifiers,
    ) -> Self {
        Self {
            store,
            service: identifier.to_owned(),
            user: format!("desktop-session@{host}"),
            modifiers,
        }
    }

    fn entry(&self) -> Result<Entry> {
        let entry = if self.modifiers.is_empty() {
            Entry::new_in_store(&self.store, &self.service, &self.user)
        } else {
            let modifiers: HashMap<&str, &str> = self.modifiers.iter().copied().collect();
            Entry::new_in_store_with_modifiers(&self.store, &self.service, &self.user, &modifiers)
        };
        entry.map_err(|e| Error::CredentialStore(e.to_string()))
    }

    /// How the platform keeps the stored token (on Windows: `Local`), if it says.
    pub fn persistence(&self) -> Result<Option<String>> {
        match self.entry()?.get_attributes() {
            Ok(attributes) => Ok(attributes.get("persistence").cloned()),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(e) => Err(Error::CredentialStore(e.to_string())),
        }
    }

    pub fn get(&self) -> Result<Option<String>> {
        match self.entry()?.get_password() {
            Ok(token) => Ok(Some(token)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(e) => Err(Error::CredentialStore(e.to_string())),
        }
    }

    pub fn set(&self, token: &str) -> Result<()> {
        self.entry()?
            .set_password(token)
            .map_err(|e| Error::CredentialStore(e.to_string()))
    }

    pub fn delete(&self) -> Result<()> {
        match self.entry()?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(e) => Err(Error::CredentialStore(e.to_string())),
        }
    }
}

/// The platform's credential store, set up for the session token of the build with `identifier`
/// with the server at `host`.
pub fn platform_token_store(identifier: &str, host: &str) -> Result<TokenStore> {
    #[cfg(windows)]
    {
        let store: Arc<CredentialStore> = windows_native_keyring_store::Store::new()
            .map_err(|e| Error::CredentialStore(e.to_string()))?;
        // Local: kept across restarts, on this computer only. The store's default, Enterprise,
        // roams with a domain user's roaming profile and would carry one device's session to others.
        Ok(TokenStore::with_modifiers(
            store,
            identifier,
            host,
            &[("persistence", "Local")],
        ))
    }
    #[cfg(target_os = "linux")]
    {
        // Development builds only: the kernel keyring, which a desktop login session provides.
        let store: Arc<CredentialStore> = linux_keyutils_keyring_store::Store::new()
            .map_err(|e| Error::CredentialStore(e.to_string()))?;
        Ok(TokenStore::new(store, identifier, host))
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (identifier, host);
        Err(Error::CredentialStore(
            "no credential store on this platform".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RELEASE_SHELL: &str = "app.uniiverse.desktop";
    const TEST_SHELL: &str = "app.uniiverse.desktop.test";

    /// The service and user a token store's entry is made from.
    fn entry_of(tokens: &TokenStore) -> (String, String) {
        tokens.entry().unwrap().get_specifiers().unwrap()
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

        // The entries: the build's identifier as the service, the server's host in the user. On
        // Windows the target is `desktop-session@127.0.0.1.app.uniiverse.desktop[.test]`.
        let user = "desktop-session@127.0.0.1".to_owned();
        assert_eq!(entry_of(&release), (RELEASE_SHELL.to_owned(), user.clone()));
        assert_eq!(entry_of(&test_shell), (TEST_SHELL.to_owned(), user));

        // One build's sessions with two servers stay apart too.
        let elsewhere = TokenStore::new(store, RELEASE_SHELL, "uniiverse.example");
        assert_eq!(elsewhere.get().unwrap(), None);
    }
}
