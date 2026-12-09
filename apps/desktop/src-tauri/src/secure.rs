//! The desktop session's token in the operating system's credential store (Windows Credential
//! Manager), never in a file the app writes and never in the web view: only this crate reads it,
//! to attach it to requests to the UNIIVERSE server (docs/2.0/decisions/0006-desktop-auth.md).

use std::collections::HashMap;
use std::sync::Arc;

use keyring_core::{CredentialStore, Entry};

use crate::error::{Error, Result};

const SERVICE: &str = "UNIIVERSE";

/// Options a platform store takes when a token is written.
type Modifiers = &'static [(&'static str, &'static str)];

/// One server's session token, stored under the server's host so a development server's and
/// production's never mix.
pub struct TokenStore {
    store: Arc<CredentialStore>,
    user: String,
    modifiers: Modifiers,
}

impl TokenStore {
    pub fn new(store: Arc<CredentialStore>, host: &str) -> Self {
        Self::with_modifiers(store, host, &[])
    }

    fn with_modifiers(store: Arc<CredentialStore>, host: &str, modifiers: Modifiers) -> Self {
        Self {
            store,
            user: format!("desktop-session@{host}"),
            modifiers,
        }
    }

    fn entry(&self) -> Result<Entry> {
        let entry = if self.modifiers.is_empty() {
            Entry::new_in_store(&self.store, SERVICE, &self.user)
        } else {
            let modifiers: HashMap<&str, &str> = self.modifiers.iter().copied().collect();
            Entry::new_in_store_with_modifiers(&self.store, SERVICE, &self.user, &modifiers)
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

/// The platform's credential store, set up for the session token of the server at `host`.
pub fn platform_token_store(host: &str) -> Result<TokenStore> {
    #[cfg(windows)]
    {
        let store: Arc<CredentialStore> = windows_native_keyring_store::Store::new()
            .map_err(|e| Error::CredentialStore(e.to_string()))?;
        // Local: kept across restarts, on this computer only. The store's default, Enterprise,
        // roams with a domain user's roaming profile and would carry one device's session to others.
        Ok(TokenStore::with_modifiers(
            store,
            host,
            &[("persistence", "Local")],
        ))
    }
    #[cfg(target_os = "linux")]
    {
        // Development builds only: the kernel keyring, which a desktop login session provides.
        let store: Arc<CredentialStore> = linux_keyutils_keyring_store::Store::new()
            .map_err(|e| Error::CredentialStore(e.to_string()))?;
        Ok(TokenStore::new(store, host))
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = host;
        Err(Error::CredentialStore(
            "no credential store on this platform".into(),
        ))
    }
}
