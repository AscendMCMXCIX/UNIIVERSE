use serde::ser::{Serialize, SerializeStruct, Serializer};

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
    /// No connection could be made, so nothing of the request was sent.
    #[error("the server could not be reached")]
    Unreachable,
    /// The request may have reached the server, but no complete answer came back (a timeout, a
    /// connection lost on the way): what the server did is not known.
    #[error("the server did not answer")]
    NoAnswer,
    #[error("the server's answer was not understood")]
    BadResponse,
    #[error("the server's answer is larger than {0} bytes")]
    TooLarge(usize),
    #[error("update: {0}")]
    Update(String),
}

impl Error {
    /// A stable name the web view branches on; the message is for people and may change.
    pub fn kind(&self) -> &'static str {
        match self {
            Error::Origin(_) => "origin",
            Error::Path(_) => "path",
            Error::Method(_) => "method",
            Error::SignedOut => "signedOut",
            Error::CredentialStore(_) => "credentialStore",
            Error::Unreachable => "unreachable",
            Error::NoAnswer => "noAnswer",
            Error::BadResponse => "badResponse",
            Error::TooLarge(_) => "tooLarge",
            Error::Update(_) => "update",
        }
    }
}

/// The web view receives `{ "kind": ..., "message": ... }` (apps/desktop/src/platform/native.ts).
impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        let mut error = serializer.serialize_struct("Error", 2)?;
        error.serialize_field("kind", self.kind())?;
        error.serialize_field("message", &self.to_string())?;
        error.end()
    }
}

pub type Result<T> = std::result::Result<T, Error>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reaches_the_web_view_as_a_kind_and_a_message() {
        let cases = [
            (Error::Origin("x".into()), "origin"),
            (Error::Path("/api/x".into()), "path"),
            (Error::Method("DELETE".into()), "method"),
            (Error::SignedOut, "signedOut"),
            (Error::CredentialStore("locked".into()), "credentialStore"),
            (Error::Unreachable, "unreachable"),
            (Error::NoAnswer, "noAnswer"),
            (Error::BadResponse, "badResponse"),
            (Error::TooLarge(16), "tooLarge"),
            (Error::Update("no key".into()), "update"),
        ];
        for (error, kind) in cases {
            let value = serde_json::to_value(&error).unwrap();
            assert_eq!(
                value,
                serde_json::json!({ "kind": kind, "message": error.to_string() })
            );
        }
    }
}
