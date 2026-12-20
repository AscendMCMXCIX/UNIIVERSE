use serde::ser::{Serialize, SerializeStruct, Serializer};

/// Errors the commands return to the web view. Their text never holds a token or a password. A
/// sign-in's outcome is kept with its attempt id (src/commands.rs), so an error is `Clone`.
#[derive(Clone, Debug, thiserror::Error)]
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
    /// No connection could be made, so nothing of the request was sent; with what more the shell
    /// knows of why, when it knows (`Detail`).
    #[error("the server could not be reached{}", Detail::note(.0))]
    Unreachable(Option<Detail>),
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
    /// A command's argument has not the shape it must have (a sign-in's attempt id that is not a
    /// UUID): nothing was sent.
    #[error("not a valid argument: {0}")]
    Invalid(String),
    /// A command's argument is longer than the shell takes (a sign-in's username or password):
    /// nothing was sent.
    #[error("the {0} is longer than {1} bytes")]
    TooLong(&'static str, usize),
    /// The web view does not use the data folder the start chose, or that could not be told (the
    /// folder check, src/web_folder.rs), or the live record's member does not own the window's
    /// folder (LP1): a sign-in or a page's request (`server_request`) is refused, and nothing was
    /// sent.
    #[error("the app's web data folder is not the one it chose")]
    DataFolder,
    /// A sign-out, or an ended account's removal, came while the sign-in was on its way: its
    /// session is not kept, and its token goes to the pending end (PLAN-phase8.md K12).
    #[error("the session changed while the sign-in was on its way")]
    SessionChanged,
    /// The web folder's state could not be read as this process left it, or written: the sign-in's
    /// session is not kept, and its token goes to the pending end (K12).
    #[error("the app's state on this PC could not be written")]
    Storage,
    /// The app is restarting for an identity change (K2), and sends nothing until it has.
    #[error("the app is restarting")]
    Restarting,
    /// The start's protection checks did not pass (encryption-gate.md §3.2, §3.4, §3.11):
    /// WebView2's policies, its crash-report folder, or in Memory the InPrivate check. A sign-in
    /// or a page's request (`server_request`) is refused, and nothing was sent.
    #[error("the app could not set up its web view to keep the team's data off the drive")]
    Protection,
    /// A copy-only route's answer, in a Disk process after a reading refused (`changed`,
    /// encryption-gate.md §2.5): nothing of it may reach the copy on the disk.
    #[error("the drive's protection changed since the app started")]
    ProtectionChanged,
    /// A copy-only route's answer, in a Disk process whose reading before the write failed
    /// (encryption-gate.md §2.5): held this time; the next write reads again.
    #[error("the drive's protection could not be read before the write")]
    ProtectionUnread,
    /// `connection_state`'s `applied` named no answer the relay stamped in this session, or one
    /// already spent or older than the last one applied (src/connection.rs, `NotRelayed`;
    /// client.md 3.8): nothing changed.
    #[error("the answer reported as applied is not one the shell relayed in this session")]
    NotRelayed,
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
            Error::Unreachable(_) => "unreachable",
            Error::NoAnswer => "noAnswer",
            Error::BadResponse => "badResponse",
            Error::TooLarge(_) => "tooLarge",
            Error::Update(_) => "update",
            Error::Invalid(_) => "invalid",
            Error::TooLong(..) => "tooLarge",
            Error::DataFolder => "dataFolder",
            Error::SessionChanged => "sessionChanged",
            Error::Storage => "storage",
            Error::Restarting => "restarting",
            Error::Protection => "protection",
            Error::ProtectionChanged => "protectionChanged",
            Error::ProtectionUnread => "protectionUnread",
            Error::NotRelayed => "notRelayed",
        }
    }

    /// What more the shell knows of the error, for the page to name a likely cause
    /// (`Unreachable`'s detail): none for any other.
    pub fn detail(&self) -> Option<Detail> {
        match self {
            Error::Unreachable(detail) => *detail,
            _ => None,
        }
    }
}

/// Why a connection could not be made, when the shell can tell (client.md 3.7).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Detail {
    /// The server's certificate was refused for its dates: expired, or not yet valid. A PC whose
    /// clock is wrong sees this for a certificate that is fine, so the page asks for this PC's date
    /// and time to be checked (ADR 0022's "No connection" case).
    CertificateDate,
}

impl Detail {
    /// The name the web view branches on.
    pub fn name(self) -> &'static str {
        match self {
            Detail::CertificateDate => "certificateDate",
        }
    }

    /// The end of `Unreachable`'s message: none without a detail.
    fn note(detail: &Option<Detail>) -> &'static str {
        match detail {
            Some(Detail::CertificateDate) => {
                ": its certificate is not valid at this PC's date and time"
            }
            None => "",
        }
    }
}

/// The web view receives `{ "kind": ..., "message": ... }` (apps/desktop/src/platform/native.ts),
/// and `detail` beside them when the shell knows one (`Error::detail`).
impl Serialize for Error {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        let detail = self.detail();
        let mut error = serializer.serialize_struct("Error", 2 + usize::from(detail.is_some()))?;
        error.serialize_field("kind", self.kind())?;
        error.serialize_field("message", &self.to_string())?;
        if let Some(detail) = detail {
            error.serialize_field("detail", detail.name())?;
        }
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
            (Error::Unreachable(None), "unreachable"),
            (Error::NoAnswer, "noAnswer"),
            (Error::BadResponse, "badResponse"),
            (Error::TooLarge(16), "tooLarge"),
            (Error::Update("no key".into()), "update"),
            (Error::Invalid("the attempt".into()), "invalid"),
            (Error::TooLong("password", 1_024), "tooLarge"),
            (Error::DataFolder, "dataFolder"),
            (Error::SessionChanged, "sessionChanged"),
            (Error::Storage, "storage"),
            (Error::Restarting, "restarting"),
            (Error::Protection, "protection"),
            (Error::ProtectionChanged, "protectionChanged"),
            (Error::ProtectionUnread, "protectionUnread"),
            (Error::NotRelayed, "notRelayed"),
        ];
        for (error, kind) in cases {
            let value = serde_json::to_value(&error).unwrap();
            assert_eq!(
                value,
                serde_json::json!({ "kind": kind, "message": error.to_string() })
            );
        }
        // A connection refused for the certificate's dates: the kind, a message that says so, and
        // the detail the page names the cause with (client.md 3.7).
        let dated = Error::Unreachable(Some(Detail::CertificateDate));
        assert_eq!(
            serde_json::to_value(&dated).unwrap(),
            serde_json::json!({
                "kind": "unreachable",
                "message": "the server could not be reached: its certificate is not valid at this PC's date and time",
                "detail": "certificateDate"
            })
        );
        assert_eq!(
            Error::Unreachable(None).to_string(),
            "the server could not be reached"
        );
        assert_eq!(Error::NoAnswer.detail(), None);
        // An argument's message names the argument and the limit, never its value.
        assert_eq!(
            Error::TooLong("password", 1_024).to_string(),
            "the password is longer than 1024 bytes"
        );
    }
}
