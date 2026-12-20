//! The desktop session as the shell keeps it between starts (docs/2.0/decisions/0006-desktop-auth.md):
//! a record in the operating system's credential store (src/secure.rs), and the pending end, the
//! tokens the shell let go of while the server may still hold their sessions, kept until the server
//! has ended them.
//!
//! **The record** is JSON of at most `MAX_RECORD_BYTES`, in one of two states. Live: the token, the
//! member's id, the device times of the sign-in, of the expiry and of the last status, the hidden
//! copy's retention in days, the server's snapshot of the session (left out when it does not fit)
//! and the server's facts about itself (`FACT_FIELDS`). Ended: no snapshot, no facts and no member
//! text, only the times, the retention and, after an expiry, a clock rule or any 401 but
//! `account-ended`, the last token: for the end check (GET /api/desktop/session, whose answer tells
//! the PC when the account has ended), and for the server's end once a sign-out or a sign-in lets
//! the record go, because the device's clock alone may have ended the session. Times are
//! milliseconds on the device's clock.
//!
//! **The clock** (`on_status`): a session ends at its expiry, which a refresh never moves later, or
//! as soon as the clock reads more than `CLOCK_TOLERANCE_MS` before what the record has seen. An
//! ended record is deleted once it has been hidden for the hidden bound, the smaller of its
//! retention and `HIDDEN_COPY_MAX_DAYS` (D4 #4: ADR 0019, D4 addition 6, as ADR 0022, decision 5,
//! bounds it), and moving the clock back never lengthens that time. `load` deletes it at the start,
//! before the window exists, and the start then condemns the member's web folder (row 10,
//! src/web_folder.rs).
//!
//! **One thread** (`Sessions`): each read, comparison and write of the two credentials is one job
//! on the `credentials` thread, so a 401 for an older token cannot end a newer session, and no lock
//! is held across a request.
//!
//! The token is never serialised towards the page, logged or shown: `Token` has no `Serialize` and
//! no `Display`, its `Debug` prints `Token(..)`, and the views (`Found`) carry none.
//!
//! **The snapshot on the disk** (`keep_snapshot`, encryption-gate.md §2.2; PLAN-phase8.md 8ab): a
//! sign-in and an update store the snapshot only while the shell's rule (`Sessions::keep_snapshot_when`)
//! allows it, asked on the credentials thread at each such write. Otherwise the record holds
//! `snapshot: null` and the snapshot stays in this process's memory, where `load` shows it for its
//! own session; `strip_snapshot` moves a stored one there. Nothing of it is written to the disk.

use std::ops::RangeInclusive;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::{mpsc, Arc, Mutex, OnceLock, PoisonError};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::oneshot;

use crate::error::{Error, Result};
use crate::secure::SessionStore;

/// The record's format. A record with a higher one was written by a newer app, and is kept.
pub const RECORD_VERSION: u64 = 1;
/// The pending end's format. A list with a higher one was written by a newer app, and is kept as it
/// is (RV-D-B1): this build reads no token from it, and never writes over it or deletes it.
pub const PENDING_VERSION: u64 = 1;
/// The most bytes a record, or the pending end, takes in the store. Windows refuses a credential
/// of more than 2,560 (CRED_MAX_CREDENTIAL_BLOB_SIZE).
pub const MAX_RECORD_BYTES: usize = 2_400;
/// The server's promise for its largest session snapshot, in bytes of JSON: a record with the
/// largest token, the largest facts and a snapshot this size fits in `MAX_RECORD_BYTES`.
pub const SNAPSHOT_BUDGET_BYTES: usize = 1_300;
/// How far the device's clock may step back (an NTP correction) before a live session ends.
pub const CLOCK_TOLERANCE_MS: i64 = 300_000;
/// The longest session a server's answer may grant: 24 hours (ADR 0019, D1), with the tolerance.
pub const MAX_LIFETIME_MS: i64 = 24 * 3_600_000 + CLOCK_TOLERANCE_MS;
/// How far the clock moves before a status writes the time it saw.
pub const LAST_SEEN_STEP_MS: i64 = 300_000;
/// A day, the retention's unit.
pub const DAY_MS: i64 = 86_400_000;
/// The hidden copy's retention when the server sends none: the change log's, 30 days
/// (`CHANGE_LOG_RETENTION_DAYS` in src/sync/protocol.ts, which `retention_default_matches_protocol`
/// requires equal).
pub const DEFAULT_RETENTION_DAYS: u32 = 30;
/// The retentions a record keeps. Any other value the server sends leaves the stored one.
pub const RETENTION_DAYS: RangeInclusive<u32> = 1..=365;
/// The longest a hidden copy lasts, in days, whatever the server sends (ADR 0022, decision 5;
/// PLAN-phase8.md K4): `HIDDEN_COPY_MAX_DAYS` in src/sync/protocol.ts, which
/// `hidden_max_matches_protocol` requires equal. More than 30 days returns to the owner.
pub const HIDDEN_COPY_MAX_DAYS: u32 = 30;
/// The server's ENDED_SESSION_KEEP_MS (src/server/auth/sessions.ts): with the owner's "P8-R: a
/// week", how long of hidden time an ended record keeps its token.
pub const ENDED_CHECK_MS: i64 = 7 * DAY_MS;
/// How long of hidden time an ended record keeps its last token: as long as the record itself
/// (None), the recommendation built until the owner answers P8-R, the question of how far the
/// server's `account-ended` answer reaches; `Some(ENDED_CHECK_MS)` with "P8-R: a week".
pub const ENDED_TOKEN_KEEP_MS: Option<i64> = None;
/// The end check (PLAN-phase8.md K3) after sign-ins that did not succeed: at most one a minute.
pub const END_CHECK_REFUSAL_GAP_MS: i64 = 60_000;
/// The end check when the window regains focus: at most one an hour.
pub const END_CHECK_FOCUS_GAP_MS: i64 = 3_600_000;
/// The most tokens the pending end holds.
pub const MAX_PENDING: usize = 4;
/// A token's length in characters, all of them from `[A-Za-z0-9._~+/=-]`: at least the proxy's 40
/// (src/proxy.ts), and at most 512, which the record's budget allows.
pub const TOKEN_CHARS: RangeInclusive<usize> = 40..=512;
/// The server's facts the record keeps (src/server/desktop/server-facts.ts), each only in its shape.
pub const FACT_FIELDS: [&str; 4] = [
    "riotConfigured",
    "publicRiotData",
    "timeZone",
    "defaultRiotPlatform",
];
/// The longest time zone kept, as the page's ZONE_MAX (apps/desktop/src/platform/server-facts.ts).
const TIME_ZONE_MAX_CHARS: usize = 64;
const PLATFORM_MAX_CHARS: usize = 16;

/// A session token. It has no `Serialize` and no `Display`, and its `Debug` shows nothing of it.
#[derive(Clone, PartialEq, Eq)]
pub struct Token(String);

impl Token {
    /// The token, if `text` is one: `TOKEN_CHARS` characters of `[A-Za-z0-9._~+/=-]`.
    pub fn parse(text: &str) -> Option<Token> {
        let allowed = |c: u8| c.is_ascii_alphanumeric() || b"._~+/=-".contains(&c);
        (TOKEN_CHARS.contains(&text.len()) && text.bytes().all(allowed))
            .then(|| Token(text.to_owned()))
    }

    /// The token itself, for the credential store and the server's requests alone.
    pub(crate) fn secret(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Token {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Token(..)")
    }
}

/// The server's facts about itself that the record keeps (`FACT_FIELDS`), each only if it has its
/// shape; the page applies its own stricter rules to them afterwards (readServerFacts).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub riot_configured: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_riot_data: Option<bool>,
    /// At most 64 characters of `[A-Za-z0-9_+/:-]` or U+2212 (the page's ZONE takes that minus).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_zone: Option<String>,
    /// At most 16 characters of `[A-Za-z0-9]`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_riot_platform: Option<String>,
}

fn time_zone_kept(zone: &str) -> bool {
    let allowed = |c: char| c.is_ascii_alphanumeric() || "_+/:-\u{2212}".contains(c);
    !zone.is_empty() && zone.chars().count() <= TIME_ZONE_MAX_CHARS && zone.chars().all(allowed)
}

fn platform_kept(platform: &str) -> bool {
    !platform.is_empty()
        && platform.len() <= PLATFORM_MAX_CHARS
        && platform.bytes().all(|c| c.is_ascii_alphanumeric())
}

impl Facts {
    /// The same facts, less any text out of its shape.
    fn kept(self) -> Facts {
        Facts {
            time_zone: self.time_zone.filter(|zone| time_zone_kept(zone)),
            default_riot_platform: self.default_riot_platform.filter(|p| platform_kept(p)),
            ..self
        }
    }
}

/// The facts of the server's `facts` object: an unknown field is dropped, and so is a known one of
/// the wrong shape. Never a reason to refuse an answer.
pub fn reduce_facts(raw: Option<&Value>) -> Facts {
    let Some(Value::Object(fields)) = raw else {
        return Facts::default();
    };
    let text = |name: &str| fields.get(name).and_then(Value::as_str).map(str::to_owned);
    Facts {
        riot_configured: fields.get("riotConfigured").and_then(Value::as_bool),
        public_riot_data: fields.get("publicRiotData").and_then(Value::as_bool),
        time_zone: text("timeZone"),
        default_riot_platform: text("defaultRiotPlatform"),
    }
    .kept()
}

/// The hidden copy's retention in the server's `facts` (`changeLogRetentionDays`): a whole number
/// of days in `RETENTION_DAYS`, otherwise None (a sign-in then keeps `DEFAULT_RETENTION_DAYS`, and a
/// refresh the stored value).
pub fn retention_days(facts: Option<&Value>) -> Option<u32> {
    let days = facts?.get("changeLogRetentionDays")?.as_u64()?;
    u32::try_from(days)
        .ok()
        .filter(|days| RETENTION_DAYS.contains(days))
}

/// A UUID's text: 8-4-4-4-12 hexadecimal digits.
pub fn is_uuid(text: &str) -> bool {
    text.len() == 36
        && text.bytes().enumerate().all(|(n, c)| match n {
            8 | 13 | 18 | 23 => c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// The device's expiry for a session the server granted until `server_expires` at `server_now`:
/// the device's own time at the answer, plus the lifetime the server granted, so that no constant
/// offset between the two clocks can move it. The lifetime must be above zero and at most
/// `MAX_LIFETIME_MS`; otherwise the answer is not understood.
pub fn device_expiry(device_now: i64, server_now: i64, server_expires: i64) -> Result<i64> {
    let lifetime = server_expires
        .checked_sub(server_now)
        .filter(|lifetime| (1..=MAX_LIFETIME_MS).contains(lifetime))
        .ok_or(Error::BadResponse)?;
    device_now.checked_add(lifetime).ok_or(Error::BadResponse)
}

/// A live session.
#[derive(Clone, Debug, PartialEq)]
pub struct Live {
    token: Token,
    user_id: String,
    signed_in_at: i64,
    last_seen: i64,
    /// The device time the session ends at; a refresh only ever moves it earlier.
    pub expires_at: i64,
    pub retention_days: u32,
    /// The server's snapshot of the session, a JSON object, or None when it did not fit.
    pub snapshot: Option<Value>,
    pub facts: Facts,
}

impl Live {
    /// A session signed in at `signed_in_at` (device time) for the member `user_id`, a UUID, until
    /// `expires_at`, at most `MAX_LIFETIME_MS` later; a retention in `RETENTION_DAYS`; and a
    /// snapshot that is a JSON object, if any. Facts out of their shape are left out.
    pub fn new(
        token: Token,
        user_id: &str,
        signed_in_at: i64,
        expires_at: i64,
        retention_days: u32,
        snapshot: Option<Value>,
        facts: Facts,
    ) -> Result<Live> {
        let lifetime = expires_at.checked_sub(signed_in_at);
        let valid = is_uuid(user_id)
            && lifetime.is_some_and(|lifetime| (1..=MAX_LIFETIME_MS).contains(&lifetime))
            && RETENTION_DAYS.contains(&retention_days)
            && matches!(snapshot, None | Some(Value::Object(_)));
        if !valid {
            return Err(Error::BadResponse);
        }
        Ok(Live {
            token,
            user_id: user_id.to_owned(),
            signed_in_at,
            last_seen: signed_in_at,
            expires_at,
            retention_days,
            snapshot,
            facts: facts.kept(),
        })
    }

    pub fn token(&self) -> &Token {
        &self.token
    }

    pub fn user_id(&self) -> &str {
        &self.user_id
    }

    pub fn signed_in_at(&self) -> i64 {
        self.signed_in_at
    }

    pub fn last_seen(&self) -> i64 {
        self.last_seen
    }

    /// Ended at `now`, keeping the token only if `keep` says so.
    fn end(self, now: i64, keep: Keep) -> Ended {
        Ended {
            user_id: self.user_id,
            signed_in_at: self.signed_in_at,
            ended_at: now,
            last_seen: self.last_seen.max(now),
            retention_days: self.retention_days,
            token: (keep == Keep::Token).then_some(self.token),
        }
    }
}

/// An ended session: hidden, with no snapshot, no facts and no member text.
#[derive(Clone, Debug, PartialEq)]
pub struct Ended {
    user_id: String,
    signed_in_at: i64,
    ended_at: i64,
    last_seen: i64,
    retention_days: u32,
    /// The last token: for the end check, and for the pending end once a sign-out or a sign-in
    /// lets the record go.
    token: Option<Token>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Record {
    Live(Live),
    Ended(Ended),
}

/// What a credential's bytes hold.
#[derive(Clone, Debug, PartialEq)]
pub enum Decoded {
    Record(Record),
    /// A record of a later format: a newer app's, kept as it is.
    Newer,
    /// Anything else this app did not write, a phase 7 token or UTF-16 text among them.
    Garbage,
}

/// The record's JSON as it is read; `decode` checks the values.
#[derive(Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum Stored {
    #[serde(rename_all = "camelCase")]
    Live {
        token: String,
        user_id: String,
        signed_in_at: i64,
        expires_at: i64,
        last_seen: i64,
        retention_days: u32,
        snapshot: Option<Value>,
        #[serde(default)]
        facts: Value,
    },
    #[serde(rename_all = "camelCase")]
    Ended {
        user_id: String,
        signed_in_at: i64,
        ended_at: i64,
        last_seen: i64,
        retention_days: u32,
        #[serde(default)]
        token: Option<String>,
    },
}

impl Stored {
    fn record(self) -> Option<Record> {
        match self {
            Stored::Live {
                token,
                user_id,
                signed_in_at,
                expires_at,
                last_seen,
                retention_days,
                snapshot,
                facts,
            } => {
                let mut live = Live::new(
                    Token::parse(&token)?,
                    &user_id,
                    signed_in_at,
                    expires_at,
                    retention_days,
                    snapshot,
                    reduce_facts(Some(&facts)),
                )
                .ok()?;
                live.last_seen = last_seen;
                Some(Record::Live(live))
            }
            Stored::Ended {
                user_id,
                signed_in_at,
                ended_at,
                last_seen,
                retention_days,
                token,
            } => {
                let token = match token {
                    Some(token) => Some(Token::parse(&token)?),
                    None => None,
                };
                let valid = is_uuid(&user_id)
                    && ended_at <= last_seen
                    && RETENTION_DAYS.contains(&retention_days);
                valid.then_some(Record::Ended(Ended {
                    user_id,
                    signed_in_at,
                    ended_at,
                    last_seen,
                    retention_days,
                    token,
                }))
            }
        }
    }
}

/// The record a credential's bytes hold. A format above `RECORD_VERSION` is Newer; anything else
/// that is not a record this app writes, with every value in its bounds, is Garbage. Unknown
/// fields, and facts out of their shape, are no reason.
pub fn decode(bytes: &[u8]) -> Decoded {
    let Ok(Value::Object(mut fields)) = serde_json::from_slice::<Value>(bytes) else {
        return Decoded::Garbage;
    };
    match fields.remove("v").as_ref().and_then(Value::as_u64) {
        Some(RECORD_VERSION) => {}
        Some(version) if version > RECORD_VERSION => return Decoded::Newer,
        _ => return Decoded::Garbage,
    }
    serde_json::from_value::<Stored>(Value::Object(fields))
        .ok()
        .and_then(Stored::record)
        .map_or(Decoded::Garbage, Decoded::Record)
}

fn live_value(live: &Live) -> Value {
    json!({
        "v": RECORD_VERSION,
        "state": "live",
        "token": live.token.secret(),
        "userId": live.user_id,
        "signedInAt": live.signed_in_at,
        "expiresAt": live.expires_at,
        "lastSeen": live.last_seen,
        "retentionDays": live.retention_days,
        "snapshot": live.snapshot,
        "facts": live.facts,
    })
}

fn ended_value(ended: &Ended) -> Value {
    let mut value = json!({
        "v": RECORD_VERSION,
        "state": "ended",
        "userId": ended.user_id,
        "signedInAt": ended.signed_in_at,
        "endedAt": ended.ended_at,
        "lastSeen": ended.last_seen,
        "retentionDays": ended.retention_days,
    });
    if let Some(token) = &ended.token {
        value["token"] = json!(token.secret());
    }
    value
}

/// The record's JSON, as `encode` writes it.
fn wire_value(record: &Record) -> Value {
    match record {
        Record::Live(live) => live_value(live),
        Record::Ended(ended) => ended_value(ended),
    }
}

/// The bytes of `value`, if they fit in `MAX_RECORD_BYTES`.
fn bytes_of(value: &Value) -> Result<Vec<u8>> {
    let bytes = serde_json::to_vec(value).map_err(|e| Error::CredentialStore(e.to_string()))?;
    if bytes.len() > MAX_RECORD_BYTES {
        return Err(Error::CredentialStore(format!(
            "the session record would be {} bytes, more than {MAX_RECORD_BYTES}",
            bytes.len()
        )));
    }
    Ok(bytes)
}

/// The record's bytes for the store: never more than `MAX_RECORD_BYTES` (`fit` makes a live record
/// fit).
pub fn encode(record: &Record) -> Result<Vec<u8>> {
    bytes_of(&wire_value(record))
}

/// The session, without its snapshot if the record would not fit with it. A start without a stored
/// snapshot refreshes before it shows anything.
pub fn fit(mut live: Live) -> Live {
    if live.snapshot.is_some() && bytes_of(&live_value(&live)).is_err() {
        live.snapshot = None;
    }
    live
}

fn fitted(record: Record) -> Record {
    match record {
        Record::Live(live) => Record::Live(fit(live)),
        ended => ended,
    }
}

/// The hidden bound (D4 #4; ADR 0022, decision 5; PLAN-phase8.md K4): how long of hidden time an
/// ended record with `retention_days` lasts, the smaller of its retention and `HIDDEN_COPY_MAX_DAYS`,
/// in milliseconds.
pub fn hidden_bound_ms(retention_days: u32) -> i64 {
    i64::from(retention_days.min(HIDDEN_COPY_MAX_DAYS)) * DAY_MS
}

/// What a status did to a record.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Change {
    /// It moved the record out of live.
    pub left_live: bool,
    /// The record is to be written again (or deleted).
    pub changed: bool,
}

/// The device clock's rules for a stored record at `now`; pure. A live record ends at its expiry
/// (ended then, seen now), or when the clock reads more than `CLOCK_TOLERANCE_MS` before its
/// sign-in or its last status (ended now: failing closed, the copy stays, hidden); either keeps
/// the token. An ended record whose clock moved back keeps the time it was seen hidden, and goes
/// once that time reaches the hidden bound, the smaller of its retention and `HIDDEN_COPY_MAX_DAYS`
/// (None: deleted; `hidden_bound_ms`). The last-seen time moves in steps of `LAST_SEEN_STEP_MS`.
pub fn on_status(record: Record, now: i64) -> (Option<Record>, Change) {
    settle(record, now, ENDED_TOKEN_KEEP_MS)
}

/// `on_status`, with how long of hidden time an ended record keeps its token.
fn settle(record: Record, now: i64, token_keep: Option<i64>) -> (Option<Record>, Change) {
    let mut change = Change::default();
    let mut ended = match record {
        Record::Live(mut live) => {
            let behind = |time: i64| now < time.saturating_sub(CLOCK_TOLERANCE_MS);
            let ended_at = if now >= live.expires_at {
                live.expires_at
            } else if behind(live.signed_in_at) || behind(live.last_seen) {
                now
            } else {
                if now.saturating_sub(live.last_seen) >= LAST_SEEN_STEP_MS {
                    live.last_seen = now;
                    change.changed = true;
                }
                return (Some(Record::Live(live)), change);
            };
            change = Change {
                left_live: true,
                changed: true,
            };
            Ended {
                user_id: live.user_id,
                signed_in_at: live.signed_in_at,
                ended_at,
                last_seen: now,
                retention_days: live.retention_days,
                token: Some(live.token),
            }
        }
        Record::Ended(ended) => ended,
    };
    if now < ended.last_seen.saturating_sub(CLOCK_TOLERANCE_MS) {
        // The clock moved back: keep the time observed hidden, and nothing is deleted for it.
        ended.ended_at = ended
            .ended_at
            .saturating_sub(ended.last_seen.saturating_sub(now));
        ended.last_seen = now;
        change.changed = true;
    }
    let hidden = now.saturating_sub(ended.ended_at);
    if hidden >= hidden_bound_ms(ended.retention_days) {
        change.changed = true;
        return (None, change);
    }
    if token_keep.is_some_and(|keep| hidden >= keep) && ended.token.is_some() {
        ended.token = None;
        change.changed = true;
    }
    if now.saturating_sub(ended.last_seen) >= LAST_SEEN_STEP_MS {
        ended.last_seen = now;
        change.changed = true;
    }
    (Some(Record::Ended(ended)), change)
}

/// A live session as the commands may show it: no token.
#[derive(Clone, Debug, PartialEq)]
pub struct LiveView {
    pub user_id: String,
    pub signed_in_at: i64,
    pub expires_at: i64,
    pub retention_days: u32,
    pub snapshot: Option<Value>,
    pub facts: Facts,
}

/// An ended session as the commands may show it: no token.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EndedView {
    pub user_id: String,
    pub signed_in_at: i64,
    pub ended_at: i64,
    pub retention_days: u32,
}

/// What the store holds, as the commands may show it.
#[derive(Clone, Debug, PartialEq)]
pub enum Found {
    None,
    Live(LiveView),
    Ended(EndedView),
    /// A newer app's record, kept.
    Newer,
}

fn view(record: Option<&Record>) -> Found {
    match record {
        None => Found::None,
        Some(Record::Live(live)) => Found::Live(LiveView {
            user_id: live.user_id.clone(),
            signed_in_at: live.signed_in_at,
            expires_at: live.expires_at,
            retention_days: live.retention_days,
            snapshot: live.snapshot.clone(),
            facts: live.facts.clone(),
        }),
        Some(Record::Ended(ended)) => Found::Ended(EndedView {
            user_id: ended.user_id.clone(),
            signed_in_at: ended.signed_in_at,
            ended_at: ended.ended_at,
            retention_days: ended.retention_days,
        }),
    }
}

/// What `load` found and did.
#[derive(Clone, Debug, PartialEq)]
pub struct Loaded {
    pub found: Found,
    /// This call moved the stored record out of live.
    pub left_live: bool,
    /// A change the clock made, or garbage's deletion, could not be written; the next load tries
    /// again, and every reader applies the clock meanwhile.
    pub unsaved: bool,
}

/// What a 401 leaves in the ended record.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Keep {
    /// The token, for the end check: any 401 but `account-ended`.
    Token,
    /// Nothing: a refresh's 200 for another account.
    Nothing,
}

/// What became of the token of a record the store let go of: a live record's, or the one an ended
/// record kept, whatever its age (`held_until`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Moved {
    /// There was no token to move: nothing was stored; the record was an ended one that kept none,
    /// or one the hidden bound (D4 #4) deletes, its token with it; it was a newer app's or garbage
    /// (or, at a sign-in, could not be read); or the sign-in stored the same token again.
    Nothing,
    /// It is in the pending end, for the server to end.
    Pending,
    /// The pending end could not keep it: the list was full of items that expire later, the store
    /// refused its read or its write, or the list is a newer app's, kept as it is
    /// (`PENDING_VERSION`). Its session, if the server still holds it, lives on to its own end there.
    Dropped,
}

/// What `take_to_pending` found and moved.
#[derive(Clone, Debug, PartialEq)]
pub struct Taken {
    pub found: Found,
    pub moved: Moved,
}

/// The stored record, decoded; None when there is none.
fn read(store: &SessionStore) -> Result<Option<Decoded>> {
    Ok(store.record.get()?.map(|bytes| decode(&bytes)))
}

/// The stored record as the clock leaves it at `now` (nothing is written); a newer record and
/// garbage read as none.
fn settled(store: &SessionStore, now: i64) -> Result<Option<Record>> {
    Ok(match read(store)? {
        Some(Decoded::Record(record)) => on_status(record, now).0,
        _ => None,
    })
}

fn save(store: &SessionStore, record: Option<&Record>) -> Result<()> {
    match record {
        Some(record) => store.record.set(&encode(record)?),
        None => store.record.delete(),
    }
}

fn load(store: &SessionStore, now: i64, memory: &Memory) -> Result<Loaded> {
    let mut loaded = Loaded {
        found: Found::None,
        left_live: false,
        unsaved: false,
    };
    match read(store)? {
        None => {}
        Some(Decoded::Newer) => loaded.found = Found::Newer,
        // Fails closed: the page then sees no session, and wipes.
        Some(Decoded::Garbage) => loaded.unsaved = store.record.delete().is_err(),
        Some(Decoded::Record(record)) => {
            let (record, change) = on_status(record, now);
            let record = record.map(fitted);
            loaded.found = memory.shown(view(record.as_ref()));
            loaded.left_live = change.left_live;
            loaded.unsaved = change.changed && save(store, record.as_ref()).is_err();
        }
    }
    Ok(loaded)
}

/// The token `record` holds while the server may still hold its session, and until when. A live
/// record's, to its expiry. The one an ended record kept, whatever its age (RV-N2-R1): an expiry or
/// a clock rule on the device's clock alone may have ended it, after a clock stepped forward too,
/// which the device cannot tell from time that really passed. The record no longer says when the
/// server ends it, so it is kept as a sign-in's token of unknown expiry is (commands.rs): until
/// `MAX_LIFETIME_MS` after the later of its sign-in and `now`. A 401's ended record is not told
/// apart from those; the server answers its end with a 200 or a 401, and the item goes. None for a
/// record that holds no token.
fn held_until(record: &Record, now: i64) -> Option<(Token, i64)> {
    match record {
        Record::Live(live) => {
            (live.expires_at > now).then(|| (live.token.clone(), live.expires_at))
        }
        Record::Ended(ended) => {
            let until = ended.signed_in_at.max(now).saturating_add(MAX_LIFETIME_MS);
            ended.token.clone().map(|token| (token, until))
        }
    }
}

fn replace(store: &SessionStore, live: Live, now: i64, memory: &Memory) -> Result<Moved> {
    // The previous record's token, if another (`held_until`): a record that cannot be read does
    // not stop a sign-in.
    let previous = match settled(store, now) {
        Ok(Some(record)) => held_until(&record, now).filter(|(token, _)| *token != live.token),
        _ => None,
    };
    store
        .record
        .set(&encode(&Record::Live(memory.split(live)))?)?;
    Ok(match previous {
        None => Moved::Nothing,
        Some((token, until)) => moved(push_pending(store, token, until, now)),
    })
}

fn moved(pushed: Result<bool>) -> Moved {
    match pushed {
        Ok(true) => Moved::Pending,
        _ => Moved::Dropped,
    }
}

fn forget_if(store: &SessionStore, sent: &Token, now: i64, keep: Keep) -> Result<bool> {
    let next = match settled(store, now)? {
        Some(Record::Live(live)) if live.token == *sent => Record::Ended(live.end(now, keep)),
        Some(Record::Ended(mut ended))
            if keep == Keep::Nothing && ended.token.as_ref() == Some(sent) =>
        {
            ended.token = None;
            Record::Ended(ended)
        }
        _ => return Ok(false),
    };
    save(store, Some(&next))?;
    Ok(true)
}

fn update_if(
    store: &SessionStore,
    sent: &Token,
    now: i64,
    f: impl FnOnce(&mut Live),
    memory: &Memory,
) -> Result<bool> {
    let Some(Record::Live(stored)) = settled(store, now)? else {
        return Ok(false);
    };
    if stored.token != *sent {
        return Ok(false);
    }
    let mut next = stored.clone();
    // The session as `f` sees it: its snapshot in memory, when the record holds none.
    if next.snapshot.is_none() {
        next.snapshot = memory.held(&next);
    }
    f(&mut next);
    // What a refresh may not change: the session's identity, its times but an earlier expiry,
    // and anything out of its bounds.
    next.token = stored.token;
    next.user_id = stored.user_id;
    next.signed_in_at = stored.signed_in_at;
    next.last_seen = stored.last_seen;
    next.expires_at = next
        .expires_at
        .min(stored.expires_at)
        .max(stored.signed_in_at.saturating_add(1));
    if !RETENTION_DAYS.contains(&next.retention_days) {
        next.retention_days = stored.retention_days;
    }
    if !matches!(next.snapshot, None | Some(Value::Object(_))) {
        next.snapshot = None;
    }
    next.facts = next.facts.kept();
    save(store, Some(&Record::Live(memory.split(next))))?;
    Ok(true)
}

/// Moves a live record's stored snapshot into memory (`Memory::held`), leaving `snapshot: null`
/// on the disk. Whether it stripped one.
fn strip_snapshot(store: &SessionStore, now: i64, memory: &Memory) -> Result<bool> {
    let Some(Record::Live(mut live)) = settled(store, now)? else {
        return Ok(false);
    };
    let Some(snapshot) = live.snapshot.take() else {
        return Ok(false);
    };
    memory.hold(&live, Some(snapshot));
    save(store, Some(&Record::Live(live)))?;
    Ok(true)
}

/// Whether the record may keep the session's snapshot on the disk now (`keep_snapshot`,
/// encryption-gate.md §2.2), asked on the credentials thread at each write that would store one.
pub type KeepRule = Arc<dyn Fn() -> bool + Send + Sync>;

/// The snapshot the record did not keep, for the live session it belongs to.
struct Held {
    user_id: String,
    signed_in_at: i64,
    snapshot: Value,
}

/// What the shell keeps in memory beside the record: the rule for the snapshot on the disk (unset:
/// always kept), and the snapshot it did not keep.
#[derive(Default)]
struct Memory {
    keep: OnceLock<KeepRule>,
    held: Mutex<Option<Held>>,
}

impl Memory {
    fn keeps(&self) -> bool {
        self.keep.get().is_none_or(|rule| rule())
    }

    fn slot(&self) -> std::sync::MutexGuard<'_, Option<Held>> {
        self.held.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The snapshot held for `live`'s session, if any.
    fn held(&self, live: &Live) -> Option<Value> {
        self.slot()
            .as_ref()
            .filter(|held| held.user_id == live.user_id && held.signed_in_at == live.signed_in_at)
            .map(|held| held.snapshot.clone())
    }

    /// Holds `snapshot` for `live`'s session, in place of any other; none holds nothing.
    fn hold(&self, live: &Live, snapshot: Option<Value>) {
        *self.slot() = snapshot.map(|snapshot| Held {
            user_id: live.user_id.clone(),
            signed_in_at: live.signed_in_at,
            snapshot,
        });
    }

    /// Nothing held: the record left live.
    fn forget(&self) {
        *self.slot() = None;
    }

    /// `live` as a write stores it: fitted (a snapshot too large for the record is kept nowhere);
    /// its snapshot on the disk when the rule allows it, otherwise held here and stored as null.
    fn split(&self, live: Live) -> Live {
        let mut live = fit(live);
        if self.keeps() {
            self.forget();
        } else {
            let snapshot = live.snapshot.take();
            self.hold(&live, snapshot);
        }
        live
    }

    /// A live view with the snapshot held for its session, when the record holds none.
    fn shown(&self, found: Found) -> Found {
        match found {
            Found::Live(mut view) if view.snapshot.is_none() => {
                view.snapshot = self
                    .slot()
                    .as_ref()
                    .filter(|held| {
                        held.user_id == view.user_id && held.signed_in_at == view.signed_in_at
                    })
                    .map(|held| held.snapshot.clone());
                Found::Live(view)
            }
            other => other,
        }
    }
}

fn take(store: &SessionStore) -> Result<Found> {
    // An unreadable record is not deleted.
    let Some(stored) = read(store)? else {
        return Ok(Found::None);
    };
    store.record.delete()?;
    Ok(match stored {
        Decoded::Record(record) => view(Some(&record)),
        Decoded::Newer => Found::Newer,
        Decoded::Garbage => Found::None,
    })
}

fn take_if(store: &SessionStore, sent: &Token) -> Result<bool> {
    // As stored, as `holds` reads it: an expiry or a clock rule keeps the token anyway.
    let holds = match read(store)? {
        Some(Decoded::Record(Record::Live(live))) => live.token == *sent,
        Some(Decoded::Record(Record::Ended(ended))) => ended.token.as_ref() == Some(sent),
        _ => false,
    };
    if holds {
        store.record.delete()?;
    }
    Ok(holds)
}

fn take_to_pending(store: &SessionStore, now: i64) -> Result<Taken> {
    // An unreadable record is not deleted, and nothing is moved.
    let Some(stored) = read(store)? else {
        return Ok(Taken {
            found: Found::None,
            moved: Moved::Nothing,
        });
    };
    let taken = match stored {
        Decoded::Record(record) => {
            let (record, _) = on_status(record, now);
            // A live token, or the one an ended record kept: the device's clock alone may have
            // ended its session, which the server then still holds (`held_until`).
            let moved = match record.as_ref().and_then(|record| held_until(record, now)) {
                Some((token, until)) => moved(push_pending(store, token, until, now)),
                None => Moved::Nothing,
            };
            Taken {
                found: view(record.as_ref()),
                moved,
            }
        }
        Decoded::Newer => Taken {
            found: Found::Newer,
            moved: Moved::Nothing,
        },
        Decoded::Garbage => Taken {
            found: Found::None,
            moved: Moved::Nothing,
        },
    };
    // Deleted even when the token could not be moved: a credential left live after a sign-out
    // would still be sent.
    store.record.delete()?;
    Ok(taken)
}

/// One token of the pending end.
struct Pending {
    token: Token,
    expires_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredPending {
    token: String,
    expires_at: i64,
}

#[derive(Deserialize)]
struct StoredList {
    items: Vec<StoredPending>,
}

/// The pending end as this build reads it.
enum PendingList {
    /// This format's items, and whether its bytes are to be rewritten.
    Items(Vec<Pending>, bool),
    /// A newer app's list (`PENDING_VERSION`), kept as it is: none of its tokens can be read
    /// here, and nothing is written over it or deleted (RV-D-B1), as a newer record is kept.
    Newer,
}

/// The pending end as stored. A format above `PENDING_VERSION` is a newer app's, by its version
/// alone, as `decode` reads the record's. Anything else that is not this format's list (garbage,
/// a format below this one's, a list this format does not parse) reads as no item, its bytes to
/// be rewritten.
fn read_pending(store: &SessionStore) -> Result<PendingList> {
    let Some(bytes) = store.pending.get()? else {
        return Ok(PendingList::Items(Vec::new(), false));
    };
    let value = serde_json::from_slice::<Value>(&bytes).ok();
    match value.as_ref().and_then(|value| value.get("v")?.as_u64()) {
        Some(PENDING_VERSION) => {}
        Some(version) if version > PENDING_VERSION => return Ok(PendingList::Newer),
        _ => return Ok(PendingList::Items(Vec::new(), true)),
    }
    let Some(list) = value.and_then(|value| serde_json::from_value::<StoredList>(value).ok())
    else {
        return Ok(PendingList::Items(Vec::new(), true));
    };
    let stored = list.items.len();
    let items: Vec<Pending> = list
        .items
        .into_iter()
        .filter_map(|item| {
            Token::parse(&item.token).map(|token| Pending {
                token,
                expires_at: item.expires_at,
            })
        })
        .collect();
    let dirty = items.len() != stored;
    Ok(PendingList::Items(items, dirty))
}

/// Writes the pending end; with no item, it deletes the credential.
fn write_pending(store: &SessionStore, items: &[Pending]) -> Result<()> {
    if items.is_empty() {
        return store.pending.delete();
    }
    let items: Vec<Value> = items
        .iter()
        .map(|item| json!({ "token": item.token.secret(), "expiresAt": item.expires_at }))
        .collect();
    store
        .pending
        .set(&bytes_of(&json!({ "v": PENDING_VERSION, "items": items }))?)
}

/// The pending end's items that have not expired at `now`, and whether its bytes are to be
/// rewritten, an expired item dropped included; a newer app's list as it is.
fn live_pending(store: &SessionStore, now: i64) -> Result<PendingList> {
    Ok(match read_pending(store)? {
        PendingList::Items(mut items, dirty) => {
            let stored = items.len();
            items.retain(|item| item.expires_at > now);
            let dropped = items.len() != stored;
            PendingList::Items(items, dirty || dropped)
        }
        PendingList::Newer => PendingList::Newer,
    })
}

fn pending(store: &SessionStore, now: i64) -> Result<Vec<Token>> {
    // A newer app's list: no token this build can send, and nothing written.
    let PendingList::Items(items, dirty) = live_pending(store, now)? else {
        return Ok(Vec::new());
    };
    if dirty {
        // Best effort: the next reader drops the same items.
        let _ = write_pending(store, &items);
    }
    Ok(items.into_iter().map(|item| item.token).collect())
}

/// Adds a live token to the pending end, once; an expired one is not added. When the list is full,
/// the item that expires soonest goes, which may be the new one. A newer app's list is kept as it
/// is, and the token is not added. Whether the token is in the list.
fn push_pending(store: &SessionStore, token: Token, expires_at: i64, now: i64) -> Result<bool> {
    let PendingList::Items(mut items, dirty) = live_pending(store, now)? else {
        return Ok(false);
    };
    if items.iter().any(|item| item.token == token) {
        if dirty {
            write_pending(store, &items)?;
        }
        return Ok(true);
    }
    if expires_at <= now {
        if dirty {
            write_pending(store, &items)?;
        }
        return Ok(false);
    }
    items.push(Pending {
        token: token.clone(),
        expires_at,
    });
    if items.len() > MAX_PENDING {
        let soonest = (0..items.len()).min_by_key(|&n| items[n].expires_at);
        if let Some(soonest) = soonest {
            items.remove(soonest);
        }
    }
    write_pending(store, &items)?;
    Ok(items.iter().any(|item| item.token == token))
}

/// Removes `sent` from the pending end (the server answered its end 200 or 401). A newer app's
/// list holds nothing this build sent, as `pending` reads no token from it: it is kept as it is.
fn drop_pending(store: &SessionStore, sent: &Token) -> Result<bool> {
    let PendingList::Items(mut items, dirty) = read_pending(store)? else {
        return Ok(false);
    };
    let stored = items.len();
    items.retain(|item| item.token != *sent);
    let found = items.len() != stored;
    if found || dirty {
        write_pending(store, &items)?;
    }
    Ok(found)
}

type Job = Box<dyn FnOnce(&SessionStore) + Send>;

/// The session's two credentials, owned by one thread (`credentials`): each operation is one job,
/// so its read, comparison and write cannot interleave with another's.
pub struct Sessions {
    jobs: mpsc::Sender<Job>,
    memory: Arc<Memory>,
}

fn stopped() -> Error {
    Error::CredentialStore("the credential thread has stopped".into())
}

impl Sessions {
    /// Starts the `credentials` thread with `store`.
    pub fn start(store: SessionStore) -> Result<Sessions> {
        let (jobs, queue) = mpsc::channel::<Job>();
        std::thread::Builder::new()
            .name("credentials".into())
            .spawn(move || {
                for job in queue {
                    job(&store);
                }
            })
            .map_err(|e| Error::CredentialStore(e.to_string()))?;
        Ok(Sessions {
            jobs,
            memory: Arc::default(),
        })
    }

    /// The rule for the snapshot on the disk (`keep_snapshot`; the shell sets it once, at its
    /// start): asked at every sign-in's and update's write. The first rule set stays.
    pub fn keep_snapshot_when(&self, rule: KeepRule) -> bool {
        self.memory.keep.set(rule).is_ok()
    }

    /// Moves the live record's stored snapshot into memory, leaving `snapshot: null` on the disk:
    /// a start that may not keep it, and a reading that refuses (encryption-gate.md §2.2, §2.5).
    /// Queued on the credentials thread without waiting, so a caller without a runtime can ask;
    /// any later operation sees it done.
    pub fn strip_snapshot(&self, now: i64) {
        let memory = Arc::clone(&self.memory);
        let job: Job = Box::new(move |store| {
            let _ = catch_unwind(AssertUnwindSafe(|| strip_snapshot(store, now, &memory)));
        });
        // A stopped thread writes nothing: there is nothing to strip.
        let _ = self.jobs.send(job);
    }

    /// Runs `job` on the credentials thread. A job that panics fails alone; the thread goes on.
    async fn run<T, F>(&self, job: F) -> Result<T>
    where
        T: Send + 'static,
        F: FnOnce(&SessionStore) -> Result<T> + Send + 'static,
    {
        let (reply, answer) = oneshot::channel();
        let job: Job = Box::new(move |store| {
            let result = catch_unwind(AssertUnwindSafe(|| job(store)))
                .unwrap_or_else(|_| Err(Error::CredentialStore("a credential job failed".into())));
            // The caller may have stopped waiting; then nobody needs the answer.
            let _ = reply.send(result);
        });
        self.jobs.send(job).map_err(|_| stopped())?;
        answer.await.map_err(|_| stopped())?
    }

    /// What the store holds at `now`, after the clock's rules, which it writes when they changed
    /// the record (best effort: `unsaved`). Garbage is deleted and reads as none; a newer record is
    /// kept. A store that cannot be read is an error, and nothing is deleted.
    pub async fn load(&self, now: i64) -> Result<Loaded> {
        let memory = Arc::clone(&self.memory);
        self.run(move |store| load(store, now, &memory)).await
    }

    /// The token and the member's id, while the session is live at `now`.
    pub async fn live_token(&self, now: i64) -> Result<Option<(Token, String)>> {
        self.run(move |store| {
            Ok(match settled(store, now)? {
                Some(Record::Live(live)) => Some((live.token, live.user_id)),
                _ => None,
            })
        })
        .await
    }

    /// The ended record's token at `now`, for the end check, the one request it goes to while the
    /// record lasts; a sign-out or a sign-in moves it to the pending end (`held_until`).
    pub async fn ended_token(&self, now: i64) -> Result<Option<Token>> {
        self.run(move |store| {
            Ok(match settled(store, now)? {
                Some(Record::Ended(ended)) => ended.token,
                _ => None,
            })
        })
        .await
    }

    /// Whether the stored record, live or ended, holds `sent`, as it is stored (no clock: an
    /// expiry or a clock rule keeps the token anyway).
    pub async fn holds(&self, sent: &Token) -> Result<bool> {
        let sent = sent.clone();
        self.run(move |store| {
            Ok(match read(store)? {
                Some(Decoded::Record(Record::Live(live))) => live.token == sent,
                Some(Decoded::Record(Record::Ended(ended))) => ended.token == Some(sent),
                _ => false,
            })
        })
        .await
    }

    /// A sign-in: stores `live` (without its snapshot if it does not fit), in place of whatever was
    /// stored. The previous record's token, if another, goes to the pending end while the server
    /// may still hold its session: a live record's, or the one an ended record kept, whatever its
    /// age (`held_until`); `Moved::Dropped` where the pending end cannot keep it.
    pub async fn replace(&self, live: Live, now: i64) -> Result<Moved> {
        let memory = Arc::clone(&self.memory);
        self.run(move |store| replace(store, live, now, &memory))
            .await
    }

    /// A 401 for `sent`: a live record with that token ends at `now`, keeping the token or not as
    /// `keep` says; with `Keep::Nothing`, an ended record with that token drops it. Whether it
    /// changed the record: a 401 for an older token changes nothing.
    pub async fn forget_if(&self, sent: &Token, now: i64, keep: Keep) -> Result<bool> {
        let sent = sent.clone();
        let memory = Arc::clone(&self.memory);
        self.run(move |store| {
            let changed = forget_if(store, &sent, now, keep)?;
            if changed {
                memory.forget();
            }
            Ok(changed)
        })
        .await
    }

    /// A refresh's 200 for `sent`, for the same member: `f` updates the live record's snapshot,
    /// facts, retention and expiry. The expiry only ever moves earlier, a retention out of bounds
    /// keeps the stored one, and a snapshot that is not an object or does not fit is left out.
    pub async fn update_if(
        &self,
        sent: &Token,
        now: i64,
        f: impl FnOnce(&mut Live) + Send + 'static,
    ) -> Result<bool> {
        let sent = sent.clone();
        let memory = Arc::clone(&self.memory);
        self.run(move |store| update_if(store, &sent, now, f, &memory))
            .await
    }

    /// Deletes whatever is stored, a newer record and garbage too (a removal: the server holds no
    /// session to end). A store that cannot be read is an error, and nothing is deleted.
    pub async fn take(&self) -> Result<Found> {
        let memory = Arc::clone(&self.memory);
        self.run(move |store| {
            let found = take(store)?;
            memory.forget();
            Ok(found)
        })
        .await
    }

    /// The removal for an `account-ended` answer to `sent` (PLAN-phase8.md K3): the record is
    /// deleted only while it holds `sent`, live or ended, in one job, so a newer sign-in's record
    /// is never deleted. Nothing goes to the pending end: the server holds no session to end.
    /// Whether it deleted the record.
    pub async fn take_if(&self, sent: &Token) -> Result<bool> {
        let sent = sent.clone();
        let memory = Arc::clone(&self.memory);
        self.run(move |store| {
            let taken = take_if(store, &sent)?;
            if taken {
                memory.forget();
            }
            Ok(taken)
        })
        .await
    }

    /// A sign-out: the record's token goes to the pending end while the server may still hold its
    /// session, a live record's or the one an ended record kept, whatever its age (`held_until`;
    /// `Moved::Dropped` where the pending end cannot keep it); then the record is deleted, whatever
    /// it holds. A store that cannot be read is an error, and nothing is moved or deleted.
    pub async fn take_to_pending(&self, now: i64) -> Result<Taken> {
        let memory = Arc::clone(&self.memory);
        self.run(move |store| {
            let taken = take_to_pending(store, now)?;
            memory.forget();
            Ok(taken)
        })
        .await
    }

    /// The pending end's tokens at `now`; expired ones are dropped. A newer app's list gives none,
    /// and is kept as it is (`PENDING_VERSION`).
    pub async fn pending(&self, now: i64) -> Result<Vec<Token>> {
        self.run(move |store| pending(store, now)).await
    }

    /// Adds a token that is still live to the pending end (at most `MAX_PENDING`, once each), never
    /// to a newer app's list, which is kept as it is. Whether it is in the list.
    pub async fn push_pending(&self, token: Token, expires_at: i64, now: i64) -> Result<bool> {
        self.run(move |store| push_pending(store, token, expires_at, now))
            .await
    }

    /// Removes `sent` from the pending end, once the server has answered its end 200 or 401. A
    /// newer app's list is kept as it is.
    pub async fn drop_pending(&self, sent: &Token) -> Result<bool> {
        let sent = sent.clone();
        self.run(move |store| drop_pending(store, &sent)).await
    }
}

#[cfg(test)]
mod tests {
    use std::any::Any;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use keyring_core::api::{CredentialApi, CredentialStoreApi};
    use keyring_core::{CredentialStore, Entry};
    use serde_json::json;

    use super::*;
    use crate::secure::SessionStore;

    const IDENTIFIER: &str = "app.uniiverse.desktop.test";
    const AUTHORITY: &str = "127.0.0.1:3000";
    const USER: &str = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";
    const HOUR: i64 = 3_600_000;
    /// A device time (1 Dec 2026, in milliseconds since the epoch).
    const T0: i64 = 1_796_083_200_000;

    /// A synthetic token, one per number.
    fn token(n: usize) -> Token {
        Token::parse(&format!("d1.synthetic-{n:0>40}")).unwrap()
    }

    /// A live session signed in at `at`, for 24 hours, with a small snapshot.
    fn live(token: Token, at: i64) -> Live {
        Live::new(
            token,
            USER,
            at,
            at + 24 * HOUR,
            DEFAULT_RETENTION_DAYS,
            Some(json!({ "userId": USER, "displayName": "Demo" })),
            Facts::default(),
        )
        .unwrap()
    }

    fn ended(ended_at: i64, last_seen: i64, retention_days: u32, token: Option<Token>) -> Ended {
        Ended {
            user_id: USER.into(),
            signed_in_at: ended_at - 24 * HOUR,
            ended_at,
            last_seen,
            retention_days,
            token,
        }
    }

    fn live_of(record: Option<Record>) -> Live {
        match record {
            Some(Record::Live(live)) => live,
            other => panic!("not live: {other:?}"),
        }
    }

    fn ended_of(record: Option<Record>) -> Ended {
        match record {
            Some(Record::Ended(ended)) => ended,
            other => panic!("not ended: {other:?}"),
        }
    }

    /// UTF-16LE, as phase 7's set_password stored a token on Windows.
    fn utf16(text: &str) -> Vec<u8> {
        text.encode_utf16().flat_map(u16::to_le_bytes).collect()
    }

    /// What a store refuses, by credential: its writes, deletes or reads.
    #[derive(Default)]
    struct Refusals {
        record_reads: AtomicBool,
        record_writes: AtomicBool,
        record_deletes: AtomicBool,
        pending_writes: AtomicBool,
    }

    /// The mock store, refusing what `Refusals` says, every time until told otherwise (the mock's
    /// own injected error answers the next call only, which is always a read here).
    struct RefusingStore {
        inner: Arc<CredentialStore>,
        refusals: Arc<Refusals>,
    }

    struct RefusingCredential {
        inner: Entry,
        pending: bool,
        refusals: Arc<Refusals>,
    }

    fn refused() -> keyring_core::Error {
        keyring_core::Error::Invalid("test".into(), "refused".into())
    }

    impl CredentialStoreApi for RefusingStore {
        fn vendor(&self) -> String {
            "a refusing store, for tests".into()
        }
        fn id(&self) -> String {
            "refusing".into()
        }
        fn build(
            &self,
            service: &str,
            user: &str,
            modifiers: Option<&HashMap<&str, &str>>,
        ) -> keyring_core::Result<Entry> {
            Ok(Entry::new_with_credential(Arc::new(RefusingCredential {
                inner: self.inner.build(service, user, modifiers)?,
                pending: user.starts_with("desktop-session-end:"),
                refusals: self.refusals.clone(),
            })))
        }
        fn as_any(&self) -> &dyn Any {
            self
        }
    }

    impl CredentialApi for RefusingCredential {
        fn set_secret(&self, secret: &[u8]) -> keyring_core::Result<()> {
            let refuse = if self.pending {
                &self.refusals.pending_writes
            } else {
                &self.refusals.record_writes
            };
            if refuse.load(Ordering::SeqCst) {
                return Err(refused());
            }
            self.inner.set_secret(secret)
        }
        fn get_secret(&self) -> keyring_core::Result<Vec<u8>> {
            if !self.pending && self.refusals.record_reads.load(Ordering::SeqCst) {
                return Err(refused());
            }
            self.inner.get_secret()
        }
        fn delete_credential(&self) -> keyring_core::Result<()> {
            if !self.pending && self.refusals.record_deletes.load(Ordering::SeqCst) {
                return Err(refused());
            }
            self.inner.delete_credential()
        }
        fn get_credential(&self) -> keyring_core::Result<Option<Arc<keyring_core::Credential>>> {
            Ok(None)
        }
        fn get_specifiers(&self) -> Option<(String, String)> {
            self.inner.get_specifiers()
        }
        fn as_any(&self) -> &dyn Any {
            self
        }
    }

    /// Sessions on a store that refuses what its `Refusals` say, and the store itself, so a test
    /// can read the credentials as they are.
    fn refusing() -> (Sessions, SessionStore, Arc<Refusals>) {
        let refusals = Arc::new(Refusals::default());
        let store: Arc<CredentialStore> = Arc::new(RefusingStore {
            inner: keyring_core::mock::Store::new().unwrap(),
            refusals: refusals.clone(),
        });
        let sessions = Sessions::start(SessionStore::new(store.clone(), IDENTIFIER, AUTHORITY));
        (
            sessions.unwrap(),
            SessionStore::new(store, IDENTIFIER, AUTHORITY),
            refusals,
        )
    }

    /// Sessions on the mock store, and the store's credentials as they are.
    fn sessions() -> (Sessions, SessionStore) {
        let (sessions, credentials, _) = refusing();
        (sessions, credentials)
    }

    async fn live_view(sessions: &Sessions, now: i64) -> LiveView {
        match sessions.load(now).await.unwrap().found {
            Found::Live(view) => view,
            other => panic!("not live: {other:?}"),
        }
    }

    // ---- C1-C10: the device clock, and what the store holds -------------------------------------

    #[test]
    fn c1_a_session_ends_at_its_expiry_and_its_ended_record_keeps_the_token() {
        let session = live(token(1), T0);
        let expires = session.expires_at;
        let (still, change) = on_status(Record::Live(session.clone()), expires - 1);
        assert!(!change.left_live);
        assert_eq!(live_of(still).token, token(1));

        let (after, change) = on_status(Record::Live(session), expires);
        assert_eq!(
            change,
            Change {
                left_live: true,
                changed: true
            }
        );
        let after = ended_of(after);
        assert_eq!((after.ended_at, after.last_seen), (expires, expires));
        assert_eq!((after.user_id.as_str(), after.signed_in_at), (USER, T0));
        // Kept for the end check (PLAN-phase8.md K3), and for the server's end once a sign-out or a
        // sign-in lets the record go (RV-N2-4).
        assert_eq!(after.token, Some(token(1)));
    }

    #[test]
    fn c2_a_clock_moved_back_ends_a_live_record_and_keeps_the_token() {
        let mut session = live(token(2), T0);
        session.last_seen = T0 + 2 * HOUR;
        // Back by the tolerance exactly: still live, and lastSeen is never moved back.
        let edge = T0 + 2 * HOUR - CLOCK_TOLERANCE_MS;
        let (kept, change) = on_status(Record::Live(session.clone()), edge);
        assert_eq!(change, Change::default());
        assert_eq!(live_of(kept).last_seen, T0 + 2 * HOUR);

        // Further back: ended now, failing closed; the copy stays, hidden.
        let now = edge - 1;
        let (after, change) = on_status(Record::Live(session), now);
        assert_eq!(
            change,
            Change {
                left_live: true,
                changed: true
            }
        );
        let after = ended_of(after);
        assert_eq!((after.ended_at, after.last_seen), (now, now));
        assert_eq!(after.token, Some(token(2)));

        // Before the sign-in itself, by more than the tolerance.
        let (before, change) = on_status(
            Record::Live(live(token(3), T0)),
            T0 - CLOCK_TOLERANCE_MS - 1,
        );
        assert!(change.left_live);
        assert_eq!(ended_of(before).token, Some(token(3)));
    }

    #[test]
    fn c3_a_clock_moved_back_keeps_the_time_an_ended_record_was_hidden() {
        // Hidden for nine days (seen until day ten), then the clock goes back ten days.
        let record = ended(T0 + 24 * HOUR, T0 + 10 * 24 * HOUR, 30, Some(token(4)));
        let (after, change) = on_status(Record::Ended(record), T0);
        assert_eq!(
            change,
            Change {
                left_live: false,
                changed: true
            }
        );
        let after = ended_of(after);
        assert_eq!(after.last_seen, T0);
        assert_eq!(after.last_seen - after.ended_at, 9 * DAY_MS);
        assert_eq!(after.token, Some(token(4)));

        // So the record goes after 21 more days hidden, whatever the clock said.
        let bound = T0 + 21 * DAY_MS;
        assert!(on_status(Record::Ended(after.clone()), bound - 1)
            .0
            .is_some());
        assert!(on_status(Record::Ended(after), bound).0.is_none());
    }

    #[test]
    fn c4_an_ended_record_goes_at_the_hidden_bound() {
        // Its retention, up to `HIDDEN_COPY_MAX_DAYS`: a longer retention still ends the hidden copy
        // at 30 days (ADR 0022, decision 5; PLAN-phase8.md K4, 8q).
        for (days, bound_days) in [
            (1u32, 1u32),
            (7, 7),
            (29, 29),
            (30, 30),
            (31, 30),
            (365, 30),
        ] {
            let record = ended(T0, T0, days, Some(token(5)));
            let bound = T0 + i64::from(bound_days) * DAY_MS;
            assert!(
                on_status(Record::Ended(record.clone()), bound - 1)
                    .0
                    .is_some(),
                "{days}"
            );
            let (gone, change) = on_status(Record::Ended(record), bound);
            assert!(gone.is_none(), "{days}");
            assert_eq!(
                change,
                Change {
                    left_live: false,
                    changed: true
                }
            );
        }
    }

    #[test]
    fn c5_sixty_days_closed_after_its_expiry_leave_no_record() {
        let (gone, change) = on_status(
            Record::Live(live(token(6), T0)),
            T0 + 24 * HOUR + 60 * DAY_MS,
        );
        assert!(gone.is_none());
        assert_eq!(
            change,
            Change {
                left_live: true,
                changed: true
            }
        );
    }

    #[test]
    fn c6_the_device_expiry_is_the_server_s_lifetime_from_the_device_s_own_time() {
        // A constant offset between the clocks cannot move it: here the device is 3 hours behind.
        let server_now = T0 + 3 * HOUR;
        assert_eq!(
            device_expiry(T0, server_now, server_now + 24 * HOUR).unwrap(),
            T0 + 24 * HOUR
        );
        // The cap: 24 hours and the tolerance (D1), no more.
        assert_eq!(
            device_expiry(T0, server_now, server_now + MAX_LIFETIME_MS).unwrap(),
            T0 + MAX_LIFETIME_MS
        );
        assert!(matches!(
            device_expiry(T0, server_now, server_now + MAX_LIFETIME_MS + 1),
            Err(Error::BadResponse)
        ));
        // The minimum: a lifetime above zero.
        assert_eq!(
            device_expiry(T0, server_now, server_now + 1).unwrap(),
            T0 + 1
        );
        for expires in [server_now, server_now - 1] {
            assert!(matches!(
                device_expiry(T0, server_now, expires),
                Err(Error::BadResponse)
            ));
        }
        // No overflow, either way.
        assert!(device_expiry(i64::MAX, 0, 1).is_err());
        assert!(device_expiry(T0, i64::MIN, i64::MAX).is_err());
    }

    #[tokio::test]
    async fn c7_a_refresh_never_extends_the_session() {
        let (sessions, _) = sessions();
        let session = live(token(7), T0);
        let expires = session.expires_at;
        sessions.replace(session, T0).await.unwrap();
        let later = T0 + HOUR;
        assert!(sessions
            .update_if(&token(7), later, move |live| live.expires_at =
                expires + HOUR)
            .await
            .unwrap());
        assert_eq!(live_view(&sessions, later).await.expires_at, expires);
        assert!(sessions
            .update_if(&token(7), later, move |live| live.expires_at =
                expires - HOUR)
            .await
            .unwrap());
        assert_eq!(live_view(&sessions, later).await.expires_at, expires - HOUR);
    }

    #[test]
    fn c8_last_seen_moves_in_five_minute_steps() {
        let session = live(token(8), T0);
        let (same, change) = on_status(Record::Live(session.clone()), T0 + LAST_SEEN_STEP_MS - 1);
        assert_eq!(change, Change::default());
        assert_eq!(live_of(same).last_seen, T0);
        let (moved, change) = on_status(Record::Live(session), T0 + LAST_SEEN_STEP_MS);
        assert_eq!(
            change,
            Change {
                left_live: false,
                changed: true
            }
        );
        assert_eq!(live_of(moved).last_seen, T0 + LAST_SEEN_STEP_MS);

        let record = ended(T0, T0, 30, None);
        let (same, change) = on_status(Record::Ended(record.clone()), T0 + LAST_SEEN_STEP_MS - 1);
        assert_eq!(change, Change::default());
        assert_eq!(ended_of(same).last_seen, T0);
        let (moved, change) = on_status(Record::Ended(record), T0 + LAST_SEEN_STEP_MS);
        assert!(change.changed && !change.left_live);
        assert_eq!(ended_of(moved).last_seen, T0 + LAST_SEEN_STEP_MS);
    }

    #[tokio::test]
    async fn c9_a_record_from_a_newer_app_is_kept() {
        let (sessions, credentials) = sessions();
        let newer = br#"{"v":2,"state":"something later"}"#;
        credentials.record.set(newer).unwrap();
        let loaded = sessions.load(T0).await.unwrap();
        assert_eq!(
            loaded,
            Loaded {
                found: Found::Newer,
                left_live: false,
                unsaved: false
            }
        );
        assert_eq!(
            credentials.record.get().unwrap().as_deref(),
            Some(&newer[..])
        );
        assert_eq!(sessions.live_token(T0).await.unwrap(), None);
        assert_eq!(sessions.ended_token(T0).await.unwrap(), None);
        // A sign-out deletes it.
        assert_eq!(sessions.take().await.unwrap(), Found::Newer);
        assert_eq!(credentials.record.get().unwrap(), None);
        // So does a sign-in, by replacing it.
        credentials.record.set(newer).unwrap();
        assert_eq!(
            sessions.replace(live(token(9), T0), T0).await.unwrap(),
            Moved::Nothing
        );
        assert!(sessions.holds(&token(9)).await.unwrap());
    }

    #[tokio::test]
    async fn take_if_deletes_only_a_record_that_holds_the_token_sent() {
        // K3's removal: an `account-ended` answer to an older token never deletes a newer
        // sign-in's record, and nothing goes to the pending end.
        let (sessions, credentials) = sessions();
        sessions.replace(live(token(1), T0), T0).await.unwrap();
        assert!(!sessions.take_if(&token(2)).await.unwrap());
        assert!(credentials.record.get().unwrap().is_some());
        assert!(sessions.take_if(&token(1)).await.unwrap());
        assert_eq!(credentials.record.get().unwrap(), None);
        assert!(sessions.pending(T0).await.unwrap().is_empty());
        // Nothing stored: nothing to delete.
        assert!(!sessions.take_if(&token(1)).await.unwrap());

        // An ended record that kept its token, as stored: the clock does not hide it.
        let kept = Record::Ended(ended(T0, T0, DEFAULT_RETENTION_DAYS, Some(token(3))));
        credentials.record.set(&encode(&kept).unwrap()).unwrap();
        assert!(!sessions.take_if(&token(1)).await.unwrap());
        assert!(sessions.take_if(&token(3)).await.unwrap());
        assert_eq!(credentials.record.get().unwrap(), None);

        // An ended record with no token, a newer record and garbage hold no token: all are kept.
        let bare = Record::Ended(ended(T0, T0, DEFAULT_RETENTION_DAYS, None));
        credentials.record.set(&encode(&bare).unwrap()).unwrap();
        assert!(!sessions.take_if(&token(3)).await.unwrap());
        assert!(credentials.record.get().unwrap().is_some());
        for kept in [&b"{\"v\":2,\"state\":\"live\"}"[..], b"garbage"] {
            credentials.record.set(kept).unwrap();
            assert!(!sessions.take_if(&token(3)).await.unwrap());
            assert_eq!(credentials.record.get().unwrap().as_deref(), Some(kept));
        }
    }

    #[tokio::test]
    async fn c10_garbage_is_deleted() {
        let (sessions, credentials) = sessions();
        let session =
            String::from_utf8(encode(&Record::Live(live(token(10), T0))).unwrap()).unwrap();
        for garbage in [
            b"not json".to_vec(),
            Vec::new(),
            // A bare token, as phase 7's store kept it: UTF-16 on Windows, and UTF-8 bytes from
            // this step's own token store.
            utf16("d1.synthetic-token-from-phase-7-0000000000000"),
            b"d1.synthetic-token-from-phase-8j-000000000000".to_vec(),
            // A record in the wrong encoding.
            utf16(&session),
            br#"{"v":1,"state":"live"}"#.to_vec(),
        ] {
            credentials.record.set(&garbage).unwrap();
            assert_eq!(
                sessions.load(T0).await.unwrap(),
                Loaded {
                    found: Found::None,
                    left_live: false,
                    unsaved: false
                }
            );
            assert_eq!(credentials.record.get().unwrap(), None);
        }
    }

    // ---- The ended record's token (PLAN-phase8.md K3) -------------------------------------------

    #[tokio::test]
    async fn ended_token_kept() {
        let (sessions, _) = sessions();

        // An expiry keeps the token until the record goes; moving the clock back cannot extend that.
        let session = live(token(20), T0);
        let expires = session.expires_at;
        sessions.replace(session, T0).await.unwrap();
        let loaded = sessions.load(expires).await.unwrap();
        assert!(loaded.left_live);
        assert!(matches!(loaded.found, Found::Ended(_)));
        assert_eq!(sessions.live_token(expires).await.unwrap(), None);
        assert_eq!(
            sessions.ended_token(expires).await.unwrap(),
            Some(token(20))
        );
        let later = expires + 29 * DAY_MS;
        sessions.load(later).await.unwrap();
        assert_eq!(sessions.ended_token(later).await.unwrap(), Some(token(20)));
        let back = later - 7 * DAY_MS;
        sessions.load(back).await.unwrap();
        assert_eq!(
            sessions.ended_token(back + DAY_MS - 1).await.unwrap(),
            Some(token(20))
        );
        // D4 #4: the record goes with its token at 30 days hidden.
        assert_eq!(
            sessions.load(back + DAY_MS).await.unwrap().found,
            Found::None
        );
        assert_eq!(sessions.ended_token(back + DAY_MS).await.unwrap(), None);
        assert!(!sessions.holds(&token(20)).await.unwrap());

        // A clock end keeps it.
        sessions.replace(live(token(21), T0), T0).await.unwrap();
        let rolled_back = T0 - CLOCK_TOLERANCE_MS - 1;
        assert!(sessions.load(rolled_back).await.unwrap().left_live);
        assert_eq!(
            sessions.ended_token(rolled_back).await.unwrap(),
            Some(token(21))
        );

        // A 401 `signed-out`, or any 401 but `account-ended`, keeps it.
        sessions.replace(live(token(22), T0), T0).await.unwrap();
        assert!(sessions
            .forget_if(&token(22), T0 + HOUR, Keep::Token)
            .await
            .unwrap());
        assert_eq!(sessions.live_token(T0 + HOUR).await.unwrap(), None);
        assert_eq!(
            sessions.ended_token(T0 + HOUR).await.unwrap(),
            Some(token(22))
        );
        assert!(sessions.holds(&token(22)).await.unwrap());

        // A refresh's 200 for another account keeps none.
        sessions.replace(live(token(23), T0), T0).await.unwrap();
        assert!(sessions
            .forget_if(&token(23), T0 + HOUR, Keep::Nothing)
            .await
            .unwrap());
        assert!(matches!(
            sessions.load(T0 + HOUR).await.unwrap().found,
            Found::Ended(_)
        ));
        assert_eq!(sessions.ended_token(T0 + HOUR).await.unwrap(), None);
        assert!(!sessions.holds(&token(23)).await.unwrap());

        // `account-ended` takes the record (`take`, never the pending end), and the token with it.
        // The pending end holds the tokens 21's and 22's ended records kept, which the sign-ins
        // after them moved there (RV-N2-4); `take` adds none.
        sessions.replace(live(token(24), T0), T0).await.unwrap();
        sessions
            .forget_if(&token(24), T0 + HOUR, Keep::Token)
            .await
            .unwrap();
        let moved = vec![token(21), token(22)];
        assert_eq!(sessions.pending(T0 + HOUR).await.unwrap(), moved);
        assert!(matches!(sessions.take().await.unwrap(), Found::Ended(_)));
        assert_eq!(sessions.ended_token(T0 + HOUR).await.unwrap(), None);
        assert_eq!(sessions.pending(T0 + HOUR).await.unwrap(), moved);
    }

    #[test]
    fn with_p8r_a_week_the_token_goes_after_seven_days_hidden() {
        // As built, P8-R's recommendation (PLAN-phase8.md §6): kept as long as the record.
        assert_eq!(ENDED_TOKEN_KEEP_MS, None);
        let record = ended(T0, T0, 30, Some(token(30)));
        let (kept, _) = on_status(Record::Ended(record.clone()), T0 + 29 * DAY_MS);
        assert_eq!(ended_of(kept).token, Some(token(30)));
        // With the owner's "P8-R: a week": dropped once ENDED_CHECK_MS of hidden time has passed,
        // and the record itself stays.
        assert_eq!(ENDED_CHECK_MS, 7 * DAY_MS);
        let week = Some(ENDED_CHECK_MS);
        let (before, _) = settle(Record::Ended(record.clone()), T0 + ENDED_CHECK_MS - 1, week);
        assert_eq!(ended_of(before).token, Some(token(30)));
        let (after, change) = settle(Record::Ended(record), T0 + ENDED_CHECK_MS, week);
        assert!(change.changed);
        let after = ended_of(after);
        assert_eq!((after.token, after.ended_at), (None, T0));
    }

    // ---- The record's bytes ---------------------------------------------------------------------

    fn full_facts() -> Facts {
        Facts {
            riot_configured: Some(true),
            public_riot_data: Some(false),
            time_zone: Some("Australia/Sydney".into()),
            default_riot_platform: Some("oc1".into()),
        }
    }

    #[test]
    fn a_record_round_trips_through_its_bytes() {
        let full = Live::new(
            token(31),
            USER,
            T0,
            T0 + 24 * HOUR,
            365,
            Some(json!({ "userId": USER, "displayName": "Zoë 名前", "roles": ["member"] })),
            full_facts(),
        )
        .unwrap();
        let mut bare = live(token(32), T0);
        bare.snapshot = None;
        bare.facts = Facts::default();
        for record in [
            Record::Live(full),
            Record::Live(bare),
            Record::Ended(ended(T0, T0 + HOUR, 1, Some(token(33)))),
            Record::Ended(ended(T0, T0, 30, None)),
        ] {
            let bytes = encode(&record).unwrap();
            assert_eq!(decode(&bytes), Decoded::Record(record));
        }
    }

    #[test]
    fn the_bytes_are_the_documented_json() {
        let bytes = encode(&Record::Ended(ended(T0, T0 + 1, 30, None))).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&bytes).unwrap(),
            json!({ "v": 1, "state": "ended", "userId": USER, "signedInAt": T0 - 24 * HOUR,
                    "endedAt": T0, "lastSeen": T0 + 1, "retentionDays": 30 })
        );
        let mut session = live(token(34), T0);
        session.snapshot = None;
        session.facts = Facts {
            riot_configured: Some(true),
            ..Facts::default()
        };
        let bytes = encode(&Record::Live(session)).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&bytes).unwrap(),
            json!({ "v": 1, "state": "live", "token": token(34).0, "userId": USER, "signedInAt": T0,
                    "expiresAt": T0 + 24 * HOUR, "lastSeen": T0, "retentionDays": 30,
                    "snapshot": null, "facts": { "riotConfigured": true } })
        );
    }

    #[test]
    fn what_this_app_did_not_write_is_garbage_and_a_later_version_is_newer() {
        let good = || {
            serde_json::from_slice::<Value>(&encode(&Record::Live(live(token(35), T0))).unwrap())
                .unwrap()
        };
        let with = |field: &str, value: Value| {
            let mut record = good();
            record[field] = value;
            serde_json::to_vec(&record).unwrap()
        };
        let without = |field: &str| {
            let mut record = good();
            record.as_object_mut().unwrap().remove(field);
            serde_json::to_vec(&record).unwrap()
        };
        let mut late = serde_json::from_slice::<Value>(
            &encode(&Record::Ended(ended(T0, T0, 30, None))).unwrap(),
        )
        .unwrap();
        late["endedAt"] = json!(T0 + 1);
        for bad in [
            with("token", json!("too-short")),
            with("token", json!(format!("d1.{}", "a".repeat(510)))),
            with("token", json!(format!("d1.{} x", "a".repeat(40)))),
            with("userId", json!("not-a-uuid")),
            with("userId", json!(USER.replace('-', "_"))),
            with("expiresAt", json!(T0)),
            with("expiresAt", json!(T0 + MAX_LIFETIME_MS + 1)),
            with("retentionDays", json!(0)),
            with("retentionDays", json!(366)),
            with("snapshot", json!("text")),
            with("state", json!("other")),
            with("v", json!(0)),
            with("v", json!("1")),
            with("v", json!(1.5)),
            without("token"),
            without("v"),
            without("userId"),
            without("lastSeen"),
            // An ended record seen hidden from after its last sighting: it would outlast its bound.
            serde_json::to_vec(&late).unwrap(),
            b"[]".to_vec(),
            b"null".to_vec(),
            b"{}".to_vec(),
            br#"{"v":1"#.to_vec(),
        ] {
            assert_eq!(
                decode(&bad),
                Decoded::Garbage,
                "{}",
                String::from_utf8_lossy(&bad)
            );
        }
        assert_eq!(decode(&with("v", json!(2))), Decoded::Newer);
        assert_eq!(decode(br#"{"v":7}"#), Decoded::Newer);

        // Unknown fields, unknown facts and facts of the wrong shape are never a reason (P8D-01).
        let Decoded::Record(Record::Live(read)) = decode(&with("later", json!({ "x": 1 }))) else {
            panic!("an unknown field was refused");
        };
        assert_eq!(read.token, token(35));
        let Decoded::Record(Record::Live(read)) = decode(&with(
            "facts",
            json!({ "riotConfigured": "yes", "timeZone": "UTC", "newFact": 1 }),
        )) else {
            panic!("unknown facts were refused");
        };
        assert_eq!(
            read.facts,
            Facts {
                time_zone: Some("UTC".into()),
                ..Facts::default()
            }
        );
    }

    /// A snapshot whose JSON is exactly `bytes` long, with non-ASCII text in it.
    fn snapshot_of(bytes: usize) -> Value {
        let make = |pad: usize| json!({ "userId": USER, "displayName": format!("Zoë 名前{}", "x".repeat(pad)) });
        let base = serde_json::to_vec(&make(0)).unwrap().len();
        let snapshot = make(bytes - base);
        assert_eq!(serde_json::to_vec(&snapshot).unwrap().len(), bytes);
        snapshot
    }

    /// A live record whose bytes are exactly `bytes` long.
    fn record_of(bytes: usize) -> Record {
        let with = |snapshot: usize| {
            Record::Live(
                Live::new(
                    token(36),
                    USER,
                    T0,
                    T0 + 24 * HOUR,
                    30,
                    Some(snapshot_of(snapshot)),
                    Facts::default(),
                )
                .unwrap(),
            )
        };
        let small = serde_json::to_vec(&wire_value(&with(100))).unwrap().len();
        let record = with(100 + bytes - small);
        assert_eq!(
            serde_json::to_vec(&wire_value(&record)).unwrap().len(),
            bytes
        );
        record
    }

    #[test]
    fn a_record_is_at_most_2400_bytes() {
        assert_eq!(
            encode(&record_of(MAX_RECORD_BYTES)).unwrap().len(),
            MAX_RECORD_BYTES
        );
        assert!(matches!(
            encode(&record_of(MAX_RECORD_BYTES + 1)),
            Err(Error::CredentialStore(_))
        ));
    }

    #[test]
    fn the_largest_record_with_the_server_s_snapshot_budget_fits() {
        // The largest token, the largest facts the shell keeps, the widest numbers, and a snapshot
        // of SNAPSHOT_BUDGET_BYTES, the server's promise for its largest Session (PLAN-phase8.md K16).
        let largest = Token::parse(&"A".repeat(512)).unwrap();
        let facts = Facts {
            riot_configured: Some(false),
            public_riot_data: Some(false),
            time_zone: Some("\u{2212}".repeat(64)),
            default_riot_platform: Some("X".repeat(16)),
        };
        assert_eq!(
            reduce_facts(Some(&serde_json::to_value(&facts).unwrap())),
            facts
        );
        let at = -9_223_372_036_854_775_807;
        let session = Live::new(
            largest,
            USER,
            at,
            at + MAX_LIFETIME_MS,
            365,
            Some(snapshot_of(SNAPSHOT_BUDGET_BYTES)),
            facts,
        )
        .unwrap();
        let bytes = encode(&Record::Live(session.clone())).unwrap();
        assert!(bytes.len() <= MAX_RECORD_BYTES, "{} bytes", bytes.len());
        assert!(fit(session).snapshot.is_some());
    }

    #[test]
    fn a_snapshot_that_does_not_fit_is_left_out_and_the_session_kept() {
        let Record::Live(exact) = record_of(MAX_RECORD_BYTES) else {
            unreachable!()
        };
        assert_eq!(fit(exact.clone()), exact);
        let Record::Live(over) = record_of(MAX_RECORD_BYTES + 1) else {
            unreachable!()
        };
        let fitted = fit(over.clone());
        assert_eq!(fitted.snapshot, None);
        assert_eq!(
            (fitted.token.clone(), fitted.expires_at),
            (over.token, over.expires_at)
        );
        assert!(encode(&Record::Live(fitted)).is_ok());
    }

    #[test]
    fn a_token_is_40_to_512_of_its_characters_and_never_shown() {
        assert!(Token::parse(&"a".repeat(39)).is_none());
        assert!(Token::parse(&"a".repeat(40)).is_some());
        assert!(Token::parse(&"a".repeat(512)).is_some());
        assert!(Token::parse(&"a".repeat(513)).is_none());
        assert!(Token::parse(&format!("AZaz09._~+/=-{}", "a".repeat(30))).is_some());
        for bad in [' ', '"', '\\', ':', '%', '{', '\n', '\0', 'é'] {
            assert!(
                Token::parse(&format!("{}{bad}", "a".repeat(45))).is_none(),
                "{bad:?}"
            );
        }
        let secret = format!("d1.{}", "s".repeat(60));
        let token = Token::parse(&secret).unwrap();
        assert_eq!(format!("{token:?}"), "Token(..)");
        let session = live(token.clone(), T0);
        let gone = ended(T0, T0, 30, Some(token));
        for shown in [
            format!("{session:?}"),
            format!("{gone:?}"),
            format!("{:?}", view(Some(&Record::Live(session.clone())))),
            format!("{:?}", view(Some(&Record::Ended(gone.clone())))),
        ] {
            assert!(!shown.contains(&secret), "{shown}");
        }
    }

    #[test]
    fn a_live_record_is_made_only_from_what_it_can_store() {
        let ok =
            |user: &str, signed_in_at: i64, expires_at: i64, days: u32, snapshot: Option<Value>| {
                Live::new(
                    token(37),
                    user,
                    signed_in_at,
                    expires_at,
                    days,
                    snapshot,
                    Facts::default(),
                )
                .is_ok()
            };
        assert!(ok(USER, T0, T0 + 1, 1, None));
        assert!(ok(USER, T0, T0 + MAX_LIFETIME_MS, 365, Some(json!({}))));
        assert!(!ok("someone", T0, T0 + HOUR, 30, None));
        assert!(!ok(USER, T0, T0, 30, None));
        assert!(!ok(USER, T0, T0 + MAX_LIFETIME_MS + 1, 30, None));
        assert!(!ok(USER, T0, T0 + HOUR, 0, None));
        assert!(!ok(USER, T0, T0 + HOUR, 366, None));
        assert!(!ok(USER, T0, T0 + HOUR, 30, Some(json!([1]))));
        let session = live(token(37), T0);
        assert_eq!(
            (session.user_id(), session.signed_in_at(), session.last_seen),
            (USER, T0, T0)
        );
    }

    // ---- The facts and the retention (PLAN-phase8.md K4) ----------------------------------------

    #[test]
    fn only_the_four_page_facts_are_kept_each_in_its_shape() {
        let raw = json!({
            "riotConfigured": true, "publicRiotData": false,
            "timeZone": "America/Argentina/Buenos_Aires", "defaultRiotPlatform": "EUW1",
            "changeLogRetentionDays": 30, "somethingNew": { "a": 1 }
        });
        let facts = reduce_facts(Some(&raw));
        assert_eq!(
            facts,
            Facts {
                riot_configured: Some(true),
                public_riot_data: Some(false),
                time_zone: Some("America/Argentina/Buenos_Aires".into()),
                default_riot_platform: Some("EUW1".into()),
            }
        );
        let fields = serde_json::to_value(&facts).unwrap();
        let mut fields: Vec<&str> = fields
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        fields.sort_unstable();
        let mut expected = FACT_FIELDS.to_vec();
        expected.sort_unstable();
        assert_eq!(fields, expected);

        let zone = |value: Value| reduce_facts(Some(&json!({ "timeZone": value }))).time_zone;
        for kept in [
            "UTC",
            "Etc/GMT+10",
            "America/Port-au-Prince",
            "+05:30",
            "-0300",
            "\u{2212}03:00",
        ] {
            assert_eq!(zone(json!(kept)).as_deref(), Some(kept), "{kept}");
        }
        assert_eq!(zone(json!("Z".repeat(64))).map(|z| z.len()), Some(64));
        for dropped in [
            json!("Z".repeat(65)),
            json!("Zone With Spaces"),
            json!(""),
            json!("Europe/Paris\n"),
            json!(7),
        ] {
            assert_eq!(zone(dropped.clone()), None, "{dropped}");
        }
        let platform = |value: Value| {
            reduce_facts(Some(&json!({ "defaultRiotPlatform": value }))).default_riot_platform
        };
        assert_eq!(platform(json!("oc1")).as_deref(), Some("oc1"));
        assert_eq!(platform(json!("x".repeat(16))).map(|p| p.len()), Some(16));
        for dropped in [json!("x".repeat(17)), json!("na-1"), json!(""), json!(true)] {
            assert_eq!(platform(dropped.clone()), None, "{dropped}");
        }
        let switches = reduce_facts(Some(
            &json!({ "riotConfigured": "true", "publicRiotData": 1 }),
        ));
        assert_eq!(switches, Facts::default());
        for raw in [
            None,
            Some(json!(null)),
            Some(json!([true])),
            Some(json!("facts")),
        ] {
            assert_eq!(reduce_facts(raw.as_ref()), Facts::default());
        }
    }

    #[test]
    fn the_fact_fields_are_the_server_s() {
        // The fields of the server's facts (src/server/desktop/server-facts.ts, DesktopServerFacts)
        // are FACT_FIELDS, the page's, then the change log's retention, which the shell reads apart
        // (retention_days; PLAN-phase8.md K4): no more and no fewer, so a new fact reaches the page
        // only when the shell is taught its shape.
        let source = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../src/server/desktop/server-facts.ts"
        ))
        .unwrap();
        let start = source
            .find("export interface DesktopServerFacts {")
            .unwrap();
        let body = &source[start..start + source[start..].find("\n}").unwrap()];
        let fields: Vec<&str> = body
            .lines()
            .skip(1)
            .map(str::trim)
            .filter(|line| !line.starts_with('/') && !line.starts_with('*') && line.ends_with(';'))
            .filter_map(|line| line.split_once(':').map(|(name, _)| name.trim()))
            .collect();
        let mut expected = FACT_FIELDS.to_vec();
        expected.push("changeLogRetentionDays");
        assert_eq!(fields, expected);
    }

    #[test]
    fn the_retention_is_a_whole_number_of_days_from_1_to_365_in_the_facts() {
        let of = |value: Value| retention_days(Some(&json!({ "changeLogRetentionDays": value })));
        for days in [1u32, 30, 365] {
            assert_eq!(of(json!(days)), Some(days));
        }
        for bad in [
            json!(0),
            json!(366),
            json!(-1),
            json!(30.5),
            json!(30.0),
            json!("30"),
            json!(null),
            json!(u64::MAX),
        ] {
            assert_eq!(of(bad.clone()), None, "{bad}");
        }
        assert_eq!(retention_days(Some(&json!({}))), None);
        assert_eq!(retention_days(Some(&json!([30]))), None);
        assert_eq!(retention_days(None), None);
        // Without one, a sign-in keeps the protocol's (K4).
        assert_eq!(DEFAULT_RETENTION_DAYS, 30);
    }

    /// The days of `export const <name> = <days>;`, once, in the protocol's own file
    /// (src/sync/protocol.ts), which the server's facts and the sync read.
    fn protocol_days(name: &str) -> u32 {
        let source = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../src/sync/protocol.ts"
        ))
        .unwrap();
        let declaration = format!("export const {name} = ");
        let mut values = source
            .lines()
            .filter_map(|line| line.strip_prefix(declaration.as_str()));
        let value = values.next().unwrap_or_else(|| panic!("no {name}"));
        assert_eq!(values.next(), None, "{name} once");
        value.strip_suffix(';').unwrap().parse().unwrap()
    }

    #[test]
    fn retention_default_matches_protocol() {
        // K4: a sign-in whose facts carry no retention keeps the change log's own.
        assert_eq!(
            DEFAULT_RETENTION_DAYS,
            protocol_days("CHANGE_LOG_RETENTION_DAYS")
        );
    }

    #[test]
    fn hidden_max_matches_protocol() {
        // K4's twin: the hidden bound is the protocol's (ADR 0022, decision 5).
        assert_eq!(HIDDEN_COPY_MAX_DAYS, protocol_days("HIDDEN_COPY_MAX_DAYS"));
        assert!(RETENTION_DAYS.contains(&HIDDEN_COPY_MAX_DAYS));
    }

    // ---- The credential thread ------------------------------------------------------------------

    #[tokio::test]
    async fn a_refresh_changes_only_what_a_refresh_may() {
        let (sessions, _) = sessions();
        sessions.replace(live(token(38), T0), T0).await.unwrap();
        let later = T0 + HOUR;
        assert!(sessions
            .update_if(&token(38), later, |live| {
                live.snapshot = Some(json!({ "userId": USER, "displayName": "Renamed" }));
                live.facts = full_facts();
                live.retention_days = 7;
            })
            .await
            .unwrap());
        let view = live_view(&sessions, later).await;
        assert_eq!(
            view.snapshot,
            Some(json!({ "userId": USER, "displayName": "Renamed" }))
        );
        assert_eq!((view.facts, view.retention_days), (full_facts(), 7));
        // A retention outside 1-365 keeps the stored one; a snapshot that is not an object, or does
        // not fit, is left out.
        assert!(sessions
            .update_if(&token(38), later, |live| {
                live.retention_days = 0;
                live.snapshot = Some(json!("text"));
            })
            .await
            .unwrap());
        let view = live_view(&sessions, later).await;
        assert_eq!((view.retention_days, view.snapshot), (7, None));
        assert!(sessions
            .update_if(&token(38), later, |live| live.snapshot =
                Some(snapshot_of(MAX_RECORD_BYTES)))
            .await
            .unwrap());
        assert_eq!(live_view(&sessions, later).await.snapshot, None);
        // Another token, or a session already ended, is not refreshed.
        assert!(!sessions.update_if(&token(39), later, |_| {}).await.unwrap());
        sessions
            .forget_if(&token(38), later, Keep::Token)
            .await
            .unwrap();
        assert!(!sessions.update_if(&token(38), later, |_| {}).await.unwrap());
    }

    #[tokio::test]
    async fn a_401_ends_only_the_session_it_was_sent_for() {
        let (sessions, _) = sessions();
        sessions.replace(live(token(40), T0), T0).await.unwrap();
        // A late 401 for an older token changes nothing.
        assert!(!sessions
            .forget_if(&token(41), T0 + HOUR, Keep::Token)
            .await
            .unwrap());
        assert!(!sessions
            .forget_if(&token(41), T0 + HOUR, Keep::Nothing)
            .await
            .unwrap());
        assert_eq!(
            sessions.live_token(T0 + HOUR).await.unwrap(),
            Some((token(40), USER.to_owned()))
        );
        assert!(sessions
            .forget_if(&token(40), T0 + HOUR, Keep::Token)
            .await
            .unwrap());
        let Found::Ended(view) = sessions.load(T0 + HOUR).await.unwrap().found else {
            panic!("not ended");
        };
        assert_eq!(
            view,
            EndedView {
                user_id: USER.into(),
                signed_in_at: T0,
                ended_at: T0 + HOUR,
                retention_days: 30
            }
        );
        // Once ended, a 401 ends nothing more; only another account's 200 drops the token.
        assert!(!sessions
            .forget_if(&token(40), T0 + HOUR, Keep::Token)
            .await
            .unwrap());
        assert!(sessions
            .forget_if(&token(40), T0 + HOUR, Keep::Nothing)
            .await
            .unwrap());
        assert_eq!(sessions.ended_token(T0 + HOUR).await.unwrap(), None);
    }

    #[tokio::test]
    async fn a_sign_in_moves_the_previous_session_s_token_to_the_pending_end() {
        let (sessions, _, refusals) = refusing();
        assert_eq!(
            sessions.replace(live(token(42), T0), T0).await.unwrap(),
            Moved::Nothing
        );
        assert_eq!(
            sessions
                .replace(live(token(43), T0 + HOUR), T0 + HOUR)
                .await
                .unwrap(),
            Moved::Pending
        );
        assert_eq!(sessions.pending(T0 + HOUR).await.unwrap(), vec![token(42)]);
        assert!(sessions.holds(&token(43)).await.unwrap());
        assert!(!sessions.holds(&token(42)).await.unwrap());
        // The same token again ends nothing.
        assert_eq!(
            sessions
                .replace(live(token(43), T0 + HOUR), T0 + 2 * HOUR)
                .await
                .unwrap(),
            Moved::Nothing
        );
        // The token an ended record kept is moved too (RV-N2-4): the device's clock alone may have
        // ended its session. The server answers a 401-ended one's end with a 401, and it goes.
        sessions
            .forget_if(&token(43), T0 + 2 * HOUR, Keep::Token)
            .await
            .unwrap();
        assert_eq!(
            sessions
                .replace(live(token(44), T0 + 3 * HOUR), T0 + 3 * HOUR)
                .await
                .unwrap(),
            Moved::Pending
        );
        assert_eq!(
            sessions.pending(T0 + 3 * HOUR).await.unwrap(),
            vec![token(42), token(43)]
        );
        // A pending end that cannot be written loses that token; the sign-in stands.
        refusals.pending_writes.store(true, Ordering::SeqCst);
        assert_eq!(
            sessions
                .replace(live(token(45), T0 + 3 * HOUR), T0 + 3 * HOUR)
                .await
                .unwrap(),
            Moved::Dropped
        );
        assert!(sessions.holds(&token(45)).await.unwrap());
        refusals.pending_writes.store(false, Ordering::SeqCst);
        assert_eq!(
            sessions.pending(T0 + 3 * HOUR).await.unwrap(),
            vec![token(42), token(43)]
        );
        // A record that cannot be written: an error, and nothing changed.
        refusals.record_writes.store(true, Ordering::SeqCst);
        assert!(matches!(
            sessions
                .replace(live(token(46), T0 + 3 * HOUR), T0 + 3 * HOUR)
                .await,
            Err(Error::CredentialStore(_))
        ));
        assert!(sessions.holds(&token(45)).await.unwrap());
        assert_eq!(
            sessions.pending(T0 + 3 * HOUR).await.unwrap(),
            vec![token(42), token(43)]
        );
    }

    #[tokio::test]
    async fn a_sign_out_moves_the_record_s_token_to_the_pending_end_and_deletes_the_record() {
        let (sessions, credentials, refusals) = refusing();
        sessions.replace(live(token(50), T0), T0).await.unwrap();
        let taken = sessions.take_to_pending(T0 + HOUR).await.unwrap();
        assert!(matches!(taken.found, Found::Live(_)));
        assert_eq!(taken.moved, Moved::Pending);
        assert_eq!(credentials.record.get().unwrap(), None);
        assert_eq!(sessions.pending(T0 + HOUR).await.unwrap(), vec![token(50)]);

        // The token an ended record kept is moved too (RV-N2-4), whatever its age (RV-N2-R1). The
        // server answers a 401-ended one's end with a 401, and it goes.
        sessions.replace(live(token(51), T0), T0).await.unwrap();
        sessions
            .forget_if(&token(51), T0 + HOUR, Keep::Token)
            .await
            .unwrap();
        let taken = sessions.take_to_pending(T0 + HOUR).await.unwrap();
        assert!(matches!(taken.found, Found::Ended(_)));
        assert_eq!(taken.moved, Moved::Pending);
        // 25 hours after its sign-in too: a clock stepped forward reads the same, and the server may
        // still hold the session. Token 50's item has passed its expiry by then, and goes.
        sessions.replace(live(token(52), T0), T0).await.unwrap();
        let taken = sessions.take_to_pending(T0 + 25 * HOUR).await.unwrap();
        assert!(matches!(taken.found, Found::Ended(_)));
        assert_eq!(taken.moved, Moved::Pending);
        assert_eq!(
            sessions.pending(T0 + 25 * HOUR).await.unwrap(),
            vec![token(51), token(52)]
        );

        // A newer record and garbage go too; with nothing stored, nothing happens.
        credentials.record.set(br#"{"v":9}"#).unwrap();
        assert_eq!(
            sessions.take_to_pending(T0).await.unwrap().found,
            Found::Newer
        );
        credentials.record.set(b"garbage").unwrap();
        assert_eq!(
            sessions.take_to_pending(T0).await.unwrap().found,
            Found::None
        );
        assert_eq!(credentials.record.get().unwrap(), None);
        assert_eq!(
            sessions.take_to_pending(T0).await.unwrap(),
            Taken {
                found: Found::None,
                moved: Moved::Nothing
            }
        );

        // A pending end that cannot be written loses the token, and the record goes all the same:
        // a credential left live after a sign-out would still be sent.
        sessions.replace(live(token(53), T0), T0).await.unwrap();
        refusals.pending_writes.store(true, Ordering::SeqCst);
        assert_eq!(
            sessions.take_to_pending(T0).await.unwrap().moved,
            Moved::Dropped
        );
        assert_eq!(credentials.record.get().unwrap(), None);
        refusals.pending_writes.store(false, Ordering::SeqCst);

        // A record that cannot be deleted: an error, the token already in the pending end, and once
        // only after the next start's retry (start row 7).
        sessions.replace(live(token(54), T0), T0).await.unwrap();
        refusals.record_deletes.store(true, Ordering::SeqCst);
        assert!(matches!(
            sessions.take_to_pending(T0).await,
            Err(Error::CredentialStore(_))
        ));
        assert!(sessions.holds(&token(54)).await.unwrap());
        refusals.record_deletes.store(false, Ordering::SeqCst);
        assert_eq!(
            sessions.take_to_pending(T0).await.unwrap().moved,
            Moved::Pending
        );
        assert_eq!(
            sessions.pending(T0).await.unwrap(),
            vec![token(51), token(52), token(54)]
        );

        // A record that cannot be read is not deleted (I4), and neither is anything moved.
        sessions.replace(live(token(55), T0), T0).await.unwrap();
        refusals.record_reads.store(true, Ordering::SeqCst);
        assert!(sessions.take_to_pending(T0).await.is_err());
        assert!(sessions.take().await.is_err());
        assert!(sessions.load(T0).await.is_err());
        refusals.record_reads.store(false, Ordering::SeqCst);
        assert!(sessions.holds(&token(55)).await.unwrap());
        assert_eq!(
            sessions.pending(T0).await.unwrap(),
            vec![token(51), token(52), token(54)]
        );
    }

    #[tokio::test]
    async fn a_sign_out_or_a_sign_in_ends_at_the_server_a_session_the_clock_ended() {
        // RV-N2-4. The device's clock alone can end a session the server still holds: a clock moved
        // back more than the tolerance, or one that has run past the device's expiry, a clock
        // stepped forward included (RV-N2-R1). A sign-out, or a sign-in in its place, has the server
        // end it all the same: the token the ended record kept goes to the pending end, kept until
        // the longest lifetime after the later of its sign-in and the move.
        let back = T0 - 10 * 60_000;
        let bound = T0 + MAX_LIFETIME_MS;
        {
            // A sign-out after the clock moved back: the sign-in is the later, and bounds the item.
            let (sessions, _) = sessions();
            sessions.replace(live(token(60), T0), T0).await.unwrap();
            let taken = sessions.take_to_pending(back).await.unwrap();
            assert!(matches!(taken.found, Found::Ended(_)));
            assert_eq!(taken.moved, Moved::Pending);
            assert_eq!(sessions.pending(back).await.unwrap(), vec![token(60)]);
            assert_eq!(sessions.pending(bound - 1).await.unwrap(), vec![token(60)]);
            assert_eq!(sessions.pending(bound).await.unwrap(), Vec::<Token>::new());
        }
        {
            // A sign-in after the clock moved back.
            let (sessions, _) = sessions();
            sessions.replace(live(token(61), T0), T0).await.unwrap();
            assert_eq!(
                sessions.replace(live(token(62), back), back).await.unwrap(),
                Moved::Pending
            );
            assert_eq!(sessions.pending(back).await.unwrap(), vec![token(61)]);
            assert!(sessions.holds(&token(62)).await.unwrap());
        }
        {
            // A sign-out after the device's expiry; and at its sign-in plus the longest lifetime, a
            // sign-out or a sign-in in its place the same (RV-N2-R1): a clock stepped forward that
            // far reads as time that really passed. Each item is kept for the longest lifetime from
            // its move.
            let (sessions, _) = sessions();
            sessions.replace(live(token(63), T0), T0).await.unwrap();
            let expired = T0 + 24 * HOUR + 60_000;
            let taken = sessions.take_to_pending(expired).await.unwrap();
            assert_eq!(taken.moved, Moved::Pending);
            assert_eq!(sessions.pending(expired).await.unwrap(), vec![token(63)]);
            sessions.replace(live(token(64), T0), T0).await.unwrap();
            assert_eq!(
                sessions.take_to_pending(bound).await.unwrap().moved,
                Moved::Pending
            );
            sessions.replace(live(token(65), T0), T0).await.unwrap();
            assert_eq!(
                sessions
                    .replace(live(token(66), bound), bound)
                    .await
                    .unwrap(),
                Moved::Pending
            );
            let all = vec![token(63), token(64), token(65)];
            assert_eq!(sessions.pending(bound).await.unwrap(), all);
            let first = expired + MAX_LIFETIME_MS;
            assert_eq!(sessions.pending(first - 1).await.unwrap(), all);
            let rest = vec![token(64), token(65)];
            assert_eq!(sessions.pending(first).await.unwrap(), rest);
            let last = bound + MAX_LIFETIME_MS;
            assert_eq!(sessions.pending(last - 1).await.unwrap(), rest);
            assert_eq!(sessions.pending(last).await.unwrap(), Vec::<Token>::new());
        }
        {
            // A refresh's 200 for another account kept no token: there is nothing to move.
            let (sessions, _) = sessions();
            sessions.replace(live(token(67), T0), T0).await.unwrap();
            sessions
                .forget_if(&token(67), T0 + HOUR, Keep::Nothing)
                .await
                .unwrap();
            let taken = sessions.take_to_pending(T0 + HOUR).await.unwrap();
            assert!(matches!(taken.found, Found::Ended(_)));
            assert_eq!(taken.moved, Moved::Nothing);
            assert_eq!(
                sessions.pending(T0 + HOUR).await.unwrap(),
                Vec::<Token>::new()
            );
        }
    }

    #[tokio::test]
    async fn a_kept_token_goes_to_the_pending_end_whatever_its_age() {
        // RV-N2-R1. Two days after its sign-in by the device's clock, a record has ended by its
        // expiry and kept its token. The clock may have stepped forward (a slow clock that time
        // sync corrected), and the device cannot tell that from two days that really passed: the
        // server may still hold the session. A sign-out, or a sign-in in its place, moves the
        // token to the pending end all the same, kept for the longest lifetime from the move.
        let later = T0 + 48 * HOUR;
        let (sessions, _) = sessions();
        sessions.replace(live(token(64), T0), T0).await.unwrap();
        let taken = sessions.take_to_pending(later).await.unwrap();
        assert!(matches!(taken.found, Found::Ended(_)));
        assert_eq!(taken.moved, Moved::Pending);
        assert_eq!(sessions.pending(later).await.unwrap(), vec![token(64)]);
        sessions.replace(live(token(65), T0), T0).await.unwrap();
        assert_eq!(
            sessions
                .replace(live(token(66), later), later)
                .await
                .unwrap(),
            Moved::Pending
        );
        assert!(sessions.holds(&token(66)).await.unwrap());
        let until = later + MAX_LIFETIME_MS;
        assert_eq!(
            sessions.pending(until - 1).await.unwrap(),
            vec![token(64), token(65)]
        );
        assert_eq!(sessions.pending(until).await.unwrap(), Vec::<Token>::new());
    }

    #[tokio::test]
    async fn a_status_whose_change_cannot_be_saved_still_answers_what_the_clock_says() {
        let (sessions, credentials, refusals) = refusing();
        sessions.replace(live(token(56), T0), T0).await.unwrap();
        let expired = T0 + 25 * HOUR;
        refusals.record_writes.store(true, Ordering::SeqCst);
        let loaded = sessions.load(expired).await.unwrap();
        assert!(matches!(loaded.found, Found::Ended(_)));
        assert!(loaded.left_live && loaded.unsaved);
        // Every reader applies the clock: an expired token is never handed out.
        assert_eq!(sessions.live_token(expired).await.unwrap(), None);
        assert_eq!(
            sessions.ended_token(expired).await.unwrap(),
            Some(token(56))
        );
        refusals.record_writes.store(false, Ordering::SeqCst);
        let loaded = sessions.load(expired).await.unwrap();
        assert!(loaded.left_live && !loaded.unsaved);
        assert!(!sessions.load(expired).await.unwrap().left_live);

        // Garbage that cannot be deleted reads as none, and goes at the next load that can.
        credentials.record.set(b"garbage").unwrap();
        refusals.record_deletes.store(true, Ordering::SeqCst);
        let loaded = sessions.load(T0).await.unwrap();
        assert_eq!((loaded.found, loaded.unsaved), (Found::None, true));
        assert!(credentials.record.get().unwrap().is_some());
        refusals.record_deletes.store(false, Ordering::SeqCst);
        assert!(!sessions.load(T0).await.unwrap().unsaved);
        assert_eq!(credentials.record.get().unwrap(), None);
    }

    #[tokio::test]
    async fn the_pending_end_keeps_four_live_tokens_once_each() {
        let (sessions, credentials) = sessions();
        for (n, hours) in [(60, 2), (61, 3), (62, 4), (63, 5)] {
            sessions
                .push_pending(token(n), T0 + hours * HOUR, T0)
                .await
                .unwrap();
        }
        // The same token again changes nothing.
        sessions
            .push_pending(token(60), T0 + 10 * HOUR, T0)
            .await
            .unwrap();
        assert_eq!(
            sessions.pending(T0).await.unwrap(),
            vec![token(60), token(61), token(62), token(63)]
        );
        // A fifth: the item that expires soonest goes, even when it is the new one.
        sessions
            .push_pending(token(64), T0 + 9 * HOUR, T0)
            .await
            .unwrap();
        sessions
            .push_pending(token(65), T0 + HOUR, T0)
            .await
            .unwrap();
        assert_eq!(
            sessions.pending(T0).await.unwrap(),
            vec![token(61), token(62), token(63), token(64)]
        );
        // Expired items are dropped when the list is read, and an expired token is never added.
        sessions
            .push_pending(token(66), T0 + 3 * HOUR, T0 + 3 * HOUR)
            .await
            .unwrap();
        assert_eq!(
            sessions.pending(T0 + 3 * HOUR).await.unwrap(),
            vec![token(62), token(63), token(64)]
        );
        // A 200 or a 401 ends an item, once.
        assert!(sessions.drop_pending(&token(63)).await.unwrap());
        assert!(!sessions.drop_pending(&token(63)).await.unwrap());
        assert!(sessions.drop_pending(&token(62)).await.unwrap());
        assert!(sessions.drop_pending(&token(64)).await.unwrap());
        // With no item left, there is no credential either.
        assert_eq!(credentials.pending.get().unwrap(), None);
        // Garbage in the pending end is no list, and neither is a list in a format below this
        // one's, or one with this format's version that does not parse as its list, or whose
        // version is no number: dropped when read, replaced when written.
        let not_lists: [&[u8]; 5] = [
            b"garbage",
            br#"{"v":0,"items":[]}"#,
            br#"{"v":1,"items":"none"}"#,
            br#"{"v":1}"#,
            br#"{"v":"2","items":[]}"#,
        ];
        for bytes in not_lists {
            credentials.pending.set(bytes).unwrap();
            assert_eq!(sessions.pending(T0).await.unwrap(), Vec::<Token>::new());
            assert_eq!(credentials.pending.get().unwrap(), None);
            credentials.pending.set(bytes).unwrap();
            assert!(sessions
                .push_pending(token(67), T0 + HOUR, T0)
                .await
                .unwrap());
            assert_eq!(sessions.pending(T0).await.unwrap(), vec![token(67)]);
            assert!(sessions.drop_pending(&token(67)).await.unwrap());
        }
        // A list in a format above this one's is a newer app's, kept as it is (RV-D-B1, and
        // `a_newer_app_s_pending_end_is_kept_as_it_is`).
        let newer = br#"{"v":2,"items":[]}"#;
        credentials.pending.set(newer).unwrap();
        assert!(!sessions
            .push_pending(token(67), T0 + HOUR, T0)
            .await
            .unwrap());
        assert_eq!(sessions.pending(T0).await.unwrap(), Vec::<Token>::new());
        // Compared without printing the bytes, which may hold a token.
        assert!(
            credentials.pending.get().unwrap().as_deref() == Some(&newer[..]),
            "the newer list was not kept"
        );
        // The record is another credential, untouched by all of it.
        assert_eq!(credentials.record.get().unwrap(), None);
    }

    /// RV-D-B1: a pending end in a format above `PENDING_VERSION` was written by a newer app that
    /// shares its credential: a later build, before this one was installed again, or the test
    /// shell at a later commit. This build cannot read its tokens, and keeps its bytes as they are
    /// on every path that reads or writes the pending end: the start's sender, a sign-out, a
    /// sign-in over a stored session, a token added on its own (K12) and a send's answer. The
    /// version alone says whose it is, as `decode` reads the record's, so a newer list need not
    /// parse as this one. A token this build lets go of meanwhile is dropped, as by a full list.
    #[tokio::test]
    async fn a_newer_app_s_pending_end_is_kept_as_it_is() {
        let newer_lists = [
            format!(
                r#"{{"v":{},"items":[{{"token":"{}","expiresAt":{}}}]}}"#,
                PENDING_VERSION + 1,
                token(90).secret(),
                T0 + HOUR
            ),
            format!(
                r#"{{"v":{},"ends":"a later build's own"}}"#,
                PENDING_VERSION + 7
            ),
        ];
        for (form, newer) in newer_lists.iter().enumerate() {
            let newer = newer.as_bytes();
            let kept = |credentials: &SessionStore| {
                credentials.pending.get().unwrap().as_deref() == Some(newer)
            };
            // Each case on a fresh store: whether it answered as it should, and whether the bytes
            // were kept.
            let mut outcomes = Vec::new();

            // The start's sender (`send_pending_ends`): no token to send, and nothing written.
            let (start, credentials) = sessions();
            credentials.pending.set(newer).unwrap();
            let sent = start.pending(T0).await.unwrap();
            outcomes.push(("start", sent.is_empty(), kept(&credentials)));

            // A sign-out: the record goes, and its token is dropped.
            let (sign_out, credentials) = sessions();
            sign_out.replace(live(token(91), T0), T0).await.unwrap();
            credentials.pending.set(newer).unwrap();
            let taken = sign_out.take_to_pending(T0 + HOUR / 2).await.unwrap();
            let answered = matches!(taken.found, Found::Live(_))
                && taken.moved == Moved::Dropped
                && credentials.record.get().unwrap().is_none();
            outcomes.push(("sign-out", answered, kept(&credentials)));

            // A sign-in over a stored session: the new record stands, and the previous token is
            // dropped.
            let (sign_in, credentials) = sessions();
            sign_in.replace(live(token(92), T0), T0).await.unwrap();
            credentials.pending.set(newer).unwrap();
            let moved = sign_in
                .replace(live(token(93), T0 + 1), T0 + 1)
                .await
                .unwrap();
            let answered = moved == Moved::Dropped && sign_in.holds(&token(93)).await.unwrap();
            outcomes.push(("sign-in", answered, kept(&credentials)));

            // A token added on its own (K12: an answer not understood, or a sign-in's commit that
            // cannot keep its record).
            let (added, credentials) = sessions();
            credentials.pending.set(newer).unwrap();
            let pushed = added.push_pending(token(94), T0 + HOUR, T0).await.unwrap();
            outcomes.push(("token added", !pushed, kept(&credentials)));

            // A send's 200 or 401: this build sent nothing from a list it cannot read, so nothing
            // goes from it, the token the newer list names included.
            let (answer, credentials) = sessions();
            credentials.pending.set(newer).unwrap();
            let other = answer.drop_pending(&token(95)).await.unwrap();
            let named = answer.drop_pending(&token(90)).await.unwrap();
            outcomes.push(("send's answer", !other && !named, kept(&credentials)));

            let wrong: Vec<String> = outcomes
                .iter()
                .filter(|(_, answered, kept)| !(*answered && *kept))
                .map(|(case, answered, kept)| format!("{case}: answered {answered}, kept {kept}"))
                .collect();
            assert!(wrong.is_empty(), "newer list {form}: {wrong:?}");
        }
    }

    #[tokio::test]
    async fn the_largest_pending_end_fits() {
        let (sessions, credentials) = sessions();
        for n in 0..MAX_PENDING {
            let largest = Token::parse(&format!("{n}{}", "A".repeat(511))).unwrap();
            sessions
                .push_pending(largest, i64::MAX - n as i64, T0)
                .await
                .unwrap();
        }
        assert_eq!(sessions.pending(T0).await.unwrap().len(), MAX_PENDING);
        assert!(credentials.pending.get().unwrap().unwrap().len() <= MAX_RECORD_BYTES);
    }

    /// One round of P3's race (W5): a 401 for `held`, the token the task stored, sent at the same
    /// moment as the sign-in that replaces it with `next`. The 401's job is queued first (the biased
    /// join polls it first, and each call queues its job when first polled), so unless another
    /// sign-in came between, it finds `held` stored and ends that session; the sign-in's job then
    /// stores `next`. Whether the 401 ended a session.
    async fn race(sessions: &Sessions, held: &Token, next: &Token) -> bool {
        let (forgot, replaced) = tokio::join!(
            biased;
            sessions.forget_if(held, T0, Keep::Token),
            sessions.replace(live(next.clone(), T0), T0),
        );
        replaced.unwrap();
        forgot.unwrap()
    }

    #[tokio::test]
    async fn replacements_racing_401s_leave_the_last_replacement() {
        // W5's race, on the mock store (tests/windows_store.rs runs it on the platform's): 32 tasks,
        // each 200 times gets a 401 for its stored token at the same moment as the sign-in that
        // replaces it. After each round that token is held no more, and the last sign-in survives.
        let (sessions, _) = sessions();
        let sessions = Arc::new(sessions);
        let tasks: Vec<_> = (0..32)
            .map(|task| {
                let sessions = sessions.clone();
                tokio::spawn(async move {
                    sessions
                        .replace(live(token(task * 1000), T0), T0)
                        .await
                        .unwrap();
                    for round in 0..200 {
                        let held = token(task * 1000 + round);
                        race(&sessions, &held, &token(task * 1000 + round + 1)).await;
                        assert!(
                            !sessions.holds(&held).await.unwrap(),
                            "task {task}, round {round}"
                        );
                    }
                })
            })
            .collect();
        for task in tasks {
            task.await.unwrap();
        }
        let (last, _) = sessions
            .live_token(T0)
            .await
            .unwrap()
            .expect("a live session");
        assert!((0..32).any(|task| last == token(task * 1000 + 200)));
    }

    #[tokio::test]
    async fn forget_if_racing_a_replace_never_ends_the_newer_session() {
        // P3, one task alone. Each round holds the credential thread until the 401's job and the
        // sign-in's are both queued, in that order: the 401 finds its token stored and ends that
        // session, and the sign-in then leaves the newer one live. A forget_if whose read and write
        // were two jobs would write the ended session over the newer one (RV-N2-1).
        let (sessions, _) = sessions();
        sessions.replace(live(token(70_000), T0), T0).await.unwrap();
        for round in 0..200 {
            let held = token(70_000 + round);
            let next = token(70_000 + round + 1);
            let (release, released) = std::sync::mpsc::channel::<()>();
            let (waited, forgot, replaced, ()) = tokio::join!(
                biased;
                sessions.run(move |_| {
                    let _ = released.recv();
                    Ok(())
                }),
                sessions.forget_if(&held, T0, Keep::Token),
                sessions.replace(live(next.clone(), T0), T0),
                async { release.send(()).unwrap() },
            );
            waited.unwrap();
            assert!(forgot.unwrap(), "round {round}: the 401 found its token");
            replaced.unwrap();
            assert_eq!(
                sessions.live_token(T0).await.unwrap(),
                Some((next, USER.to_owned())),
                "round {round}"
            );
        }
    }

    #[tokio::test]
    async fn take_if_racing_a_replace_never_deletes_the_newer_session() {
        // RV-N2-R2. K3's removal, raced as forget_if is above: each round holds the credential
        // thread until the removal's job and the sign-in's are both queued, in that order. The
        // removal finds its token stored and deletes that record; the sign-in then stores the newer
        // one, which stays. A take_if made of `holds` and then `take`, two jobs, would delete the
        // newer session's record (RC18: only while it holds the token sent).
        let (sessions, _) = sessions();
        sessions.replace(live(token(71_000), T0), T0).await.unwrap();
        for round in 0..200 {
            let held = token(71_000 + round);
            let next = token(71_000 + round + 1);
            let (release, released) = std::sync::mpsc::channel::<()>();
            let (waited, took, replaced, ()) = tokio::join!(
                biased;
                sessions.run(move |_| {
                    let _ = released.recv();
                    Ok(())
                }),
                sessions.take_if(&held),
                sessions.replace(live(next.clone(), T0), T0),
                async { release.send(()).unwrap() },
            );
            waited.unwrap();
            assert!(took.unwrap(), "round {round}: the removal found its token");
            replaced.unwrap();
            assert_eq!(
                sessions.live_token(T0).await.unwrap(),
                Some((next, USER.to_owned())),
                "round {round}"
            );
        }
    }

    #[tokio::test]
    async fn update_if_racing_a_replace_never_overwrites_the_newer_session() {
        // RV-N2-R2. A refresh's 200 for the stored token, raced as forget_if is above: the refresh
        // finds its token stored and updates that record; the sign-in then stores the newer one,
        // with its own snapshot, which stays. An update_if that read the record and applied `f` in
        // one job and saved it in another would write the older session over the newer one (K6:
        // applied to the record only while it still holds that token).
        let (sessions, _) = sessions();
        sessions.replace(live(token(72_000), T0), T0).await.unwrap();
        for round in 0..200 {
            let held = token(72_000 + round);
            let next = token(72_000 + round + 1);
            let (release, released) = std::sync::mpsc::channel::<()>();
            let (waited, updated, replaced, ()) = tokio::join!(
                biased;
                sessions.run(move |_| {
                    let _ = released.recv();
                    Ok(())
                }),
                sessions.update_if(&held, T0, |live| {
                    live.snapshot = Some(json!({ "label": "Late" }));
                }),
                sessions.replace(live(next.clone(), T0), T0),
                async { release.send(()).unwrap() },
            );
            waited.unwrap();
            assert!(
                updated.unwrap(),
                "round {round}: the refresh found its token"
            );
            replaced.unwrap();
            let older = sessions.holds(&held).await.unwrap();
            assert_eq!(
                sessions.live_token(T0).await.unwrap(),
                Some((next.clone(), USER.to_owned())),
                "round {round}: the older token stored: {older}"
            );
            assert_eq!(
                live_view(&sessions, T0).await.snapshot,
                live(next, T0).snapshot,
                "round {round}"
            );
        }
    }

    #[tokio::test]
    async fn a_job_waits_for_the_one_before_it() {
        // One job at a time: a job queued while another runs starts only once that one has
        // finished, so no two jobs' reads and writes interleave (RV-N2-1).
        let (sessions, _) = sessions();
        let sessions = Arc::new(sessions);
        let (entered, has_entered) = std::sync::mpsc::channel::<()>();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let first = tokio::spawn({
            let sessions = sessions.clone();
            async move {
                sessions
                    .run(move |_| {
                        entered.send(()).unwrap();
                        // Holds the thread until the test lets it go, or gives up.
                        let _ = released.recv();
                        Ok(())
                    })
                    .await
            }
        });
        let mut waited = 0;
        while has_entered.try_recv().is_err() {
            assert!(waited < 500, "the first job never started");
            waited += 1;
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let started = Arc::new(AtomicBool::new(false));
        let second = tokio::spawn({
            let (sessions, started) = (sessions.clone(), started.clone());
            async move {
                sessions
                    .run(move |_| {
                        started.store(true, Ordering::SeqCst);
                        Ok(())
                    })
                    .await
            }
        });
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(
            !started.load(Ordering::SeqCst),
            "the second job ran while the first held the thread"
        );
        release.send(()).unwrap();
        first.await.unwrap().unwrap();
        second.await.unwrap().unwrap();
        assert!(started.load(Ordering::SeqCst));
    }

    #[tokio::test]
    async fn jobs_run_on_the_credentials_thread_which_outlives_a_failed_job() {
        let (sessions, _) = sessions();
        let name = sessions
            .run(|_| Ok(std::thread::current().name().map(str::to_owned)))
            .await
            .unwrap();
        assert_eq!(name.as_deref(), Some("credentials"));
        let panicked: Result<()> = sessions.run(|_| panic!("a job that fails")).await;
        assert!(matches!(panicked, Err(Error::CredentialStore(_))));
        assert_eq!(sessions.load(T0).await.unwrap().found, Found::None);
    }
}
