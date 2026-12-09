use serde::{Serialize, Serializer};

/// Errors the commands return to the web view. Their text never holds a token or a password.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("this build has no valid server address: {0}")]
    Origin(String),
    #[error("not a desktop endpoint: {0}")]
    Path(String),
    #[error("method not allowed: {0}")]
    Method(String),
    #[error("not signed in")]
    SignedOut,
    #[error("the credential store refused: {0}")]
    CredentialStore(String),
    #[error("the server could not be reached")]
    Unreachable,
    #[error("the server's answer was not understood")]
    BadResponse,
    #[error("the server's answer is larger than {0} bytes")]
    TooLarge(usize),
    #[error("update: {0}")]
    Update(String),
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
