//! One WebView2 data folder per member session (D4 under ADR 0019 and ADR 0021, with ADR 0006's
//! rule that another member's sign-in deletes the copy first): the state file that names the
//! folder in use and whose it is, the start's decision (`plan_start`), and the sweep that removes
//! every other folder.
//!
//! In the app's local data folder (on Windows %LOCALAPPDATA%\<identifier>):
//!   - `web-folder.json` (and `web-folder.json.tmp` while it is written): which folder is in use,
//!     for which server, whose it is, whether a Disk start has used it, and a notice;
//!   - `webview\<16 hexadecimal characters>\`: the only WebView2 data folder (WebView2 adds its
//!     `EBWebView\` inside), one for each member session. Deleting a whole folder is the only way to
//!     remove everything WebView2 keeps: the copy, IndexedDB, local and session storage, cookies,
//!     History, `Web Data` and LevelDB logs not yet compacted.
//!
//! Rules this module keeps (the folders record, phase 8):
//!   - **F1.** A folder has at most one owner in its whole life. The owner is set once: when a
//!     memory start creates the folder for the member it continues, or when a sign-in claims a
//!     fresh folder. Any other change of owner, to none included, makes a new folder. So a folder
//!     with no owner has never held a member's session.
//!   - **F2.** The window uses only the folder in use; the sweep removes every other one.
//!   - **F3.** The state file is written only by the start, before the window exists, and under the
//!     identity lock; each writer reads it first. A newer build's file is never replaced.
//!
//! Only the owner's tag is stored, a hash of the account's id: never the id, a name or a token.
//! Nothing here prints a path, an id or a tag: the sweep's note gives counts only. Nothing here is
//! callable from the page.

use std::ffi::OsStr;
use std::fs::{self, File, FileType, OpenOptions};
use std::io::{self, Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use ring::digest::{Context, SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Deserializer, Serialize};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tokio::sync::Notify;

use crate::commands::{self, Host, Shell};
use crate::images::Images;
use crate::protection;

/// The state file's name in the app's local data folder.
pub const STATE_FILE: &str = "web-folder.json";
/// Where the state is written before it replaces the file, in the same folder.
pub const TEMPORARY_FILE: &str = "web-folder.json.tmp";
/// The folder that holds the web folders, in the app's local data folder.
pub const WEB_ROOT: &str = "webview";
/// The state file's format. Any change to the file, or to `ALLOWED`, raises it, so that an older
/// build never takes a newer build's entries for strays. Format 1 has not shipped.
pub const FORMAT: u32 = 1;
/// The largest state file read. A larger one is damaged, so a later format must stay within it
/// for this build to read it as newer.
pub const MAX_BYTES: usize = 1024;
/// Every top-level entry the app writes in its local data folder: the instance lock, the window's
/// state, this module's state and web folders, and the image cache (on Windows the app's cache
/// folder is its local data folder). The sweep removes every other entry. Adding one raises
/// `FORMAT`; `app_folder_writers_pinned` holds the writers to it.
pub const ALLOWED: [&str; 7] = [
    "instance.lock",
    "window-state.json",
    "window-state.json.tmp",
    "web-folder.json",
    "web-folder.json.tmp",
    "webview",
    "image-cache",
];
/// The waits before each new attempt to read the state file after any error, NotFound included,
/// as `window_state::read` waits: 37 ms at most. The retries guard against programs outside the
/// app: on Windows, Defender, the search indexer or a backup tool can hold a file just written
/// for a moment (as at a start right after a sign-out's restart), and a transient refusal must
/// never read as a missing file, which would condemn or sweep the folder in use. A refusal that
/// outlasts them reads as unreadable, which no row acts on (row 11; RV-F2-2). No writer of the
/// file runs beside a start that holds the instance lock (local-protection F3): the start writes
/// before the window exists; the sign-in's commit, the sign-out and an ended account's removal
/// write under the identity lock; all of them run in the instance lock's holder, and a restart's
/// new process takes the lock, and reads the file, only once the old one has exited (`instance`).
/// A start without the instance lock acts on nothing it reads (row 1).
const READ_RETRY_DELAYS: [Duration; 4] = [
    Duration::from_millis(2),
    Duration::from_millis(5),
    Duration::from_millis(10),
    Duration::from_millis(20),
];
/// The sweep's waits before each new pass while something is left: 0.5, 1, 2, 4 and 8 s, then
/// every 15 s for 2 minutes. The previous process's browser processes may still be exiting, and
/// Defender may hold a file for a moment. Whatever is left then goes at the next start.
pub const SWEEP_RETRIES: [Duration; 13] = [
    Duration::from_millis(500),
    Duration::from_secs(1),
    Duration::from_secs(2),
    Duration::from_secs(4),
    Duration::from_secs(8),
    Duration::from_secs(15),
    Duration::from_secs(15),
    Duration::from_secs(15),
    Duration::from_secs(15),
    Duration::from_secs(15),
    Duration::from_secs(15),
    Duration::from_secs(15),
    Duration::from_secs(15),
];
/// The sweep's thread.
pub const SWEEP_THREAD: &str = "web-folder-sweep";
/// How many folder ids `new_folder_id` draws before it gives up.
const DRAWS: usize = 8;
/// The fixed label of the owner's tag.
const OWNER_LABEL: &[u8] = b"uniiverse-device-owner";

/// A web folder's name: 8 random bytes, as 16 lowercase hexadecimal characters.
#[derive(Clone, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct FolderId(String);

/// Whose a web folder is: the first 16 bytes of SHA-256 over a fixed label, a zero byte and the
/// account's id, as 32 lowercase hexadecimal characters.
#[derive(Clone, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct OwnerTag(String);

fn is_lower_hex(value: &str, chars: usize) -> bool {
    value.len() == chars
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn lower_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        hex.push(char::from(HEX[usize::from(byte >> 4)]));
        hex.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    hex
}

impl FolderId {
    fn from_bytes(bytes: [u8; 8]) -> Self {
        Self(lower_hex(&bytes))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for FolderId {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        if is_lower_hex(&value, 16) {
            Ok(Self(value))
        } else {
            Err("not 16 lowercase hexadecimal characters")
        }
    }
}

impl From<FolderId> for String {
    fn from(id: FolderId) -> Self {
        id.0
    }
}

impl OwnerTag {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for OwnerTag {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        if is_lower_hex(&value, 32) {
            Ok(Self(value))
        } else {
            Err("not 32 lowercase hexadecimal characters")
        }
    }
}

impl From<OwnerTag> for String {
    fn from(tag: OwnerTag) -> Self {
        tag.0
    }
}

/// A notice the start screen shows once, until a sign-in claims the folder. Its one value: an
/// earlier session's data was removed from this PC because the server said its account had ended.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Notice {
    AccountEnded,
}

/// The state file's contents. Every field must be present, `owner` and `notice` as null when
/// there is none, and no other field is allowed.
#[derive(Clone, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct State {
    /// Always `FORMAT`.
    pub format: u32,
    /// The server's origin, as this build has it: a folder made for another server is not used.
    pub origin: String,
    /// The folder in use, under `webview\`.
    pub folder: FolderId,
    /// Whose it is; none for a folder that has never held a member's session (F1).
    #[serde(deserialize_with = "present")]
    pub owner: Option<OwnerTag>,
    /// True once a Disk start has made or kept the folder: member data may then be on the disk in
    /// it. False when a Memory start made it.
    pub disk: bool,
    /// Only on a folder with no owner.
    #[serde(deserialize_with = "present")]
    pub notice: Option<Notice>,
}

/// A field that must be present, as null when it holds nothing.
fn present<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

impl State {
    /// Whether this build writes, and reads, such a state.
    fn valid(&self) -> bool {
        self.format == FORMAT
            && !self.origin.is_empty()
            && !(self.owner.is_some() && self.notice.is_some())
    }
}

/// What the state file says.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Read {
    /// No file.
    Missing,
    /// A file this build cannot read: not a regular file, over `MAX_BYTES`, or not a valid state.
    Damaged,
    /// A file that could not be read: an error other than NotFound, after the retries (another
    /// program holding it with no read sharing, or with a byte-range lock; access refused). It may
    /// hold a member's claim, so no row acts on it (row 11): the next start reads it again
    /// (RV-F2-2).
    Unreadable,
    /// A later build's file, with the folder it names if this build can read its name. It is
    /// never written over, and nothing it names is deleted.
    Newer {
        folder: Option<FolderId>,
    },
    Ok(State),
}

/// The state file in `app_folder`. Only a regular file is read, never a link, a pipe or a device,
/// and only up to `MAX_BYTES`. A read failing with any error but `InvalidData`, NotFound included,
/// is tried again (`READ_RETRY_DELAYS`); then the last attempt's error decides: NotFound reads as
/// missing, any other as unreadable.
pub fn read(app_folder: &Path) -> Read {
    read_with(&app_folder.join(STATE_FILE), read_bytes)
}

/// `read`'s work on the file at `path`, with `attempt` as its step that reads the file (tests make
/// it fail, tests/commands.rs's start among them). A file that is not a regular one
/// (`InvalidData`) is final; any other error, NotFound included, is tried again after each of
/// `READ_RETRY_DELAYS`, and the last one decides.
pub fn read_with(path: &Path, mut attempt: impl FnMut(&Path) -> io::Result<Vec<u8>>) -> Read {
    let mut delays = READ_RETRY_DELAYS.iter();
    loop {
        match attempt(path) {
            Ok(bytes) => return parse(&bytes),
            Err(error) if error.kind() == io::ErrorKind::InvalidData => return Read::Damaged,
            Err(error) => match delays.next() {
                Some(delay) => thread::sleep(*delay),
                None if error.kind() == io::ErrorKind::NotFound => return Read::Missing,
                None => return Read::Unreadable,
            },
        }
    }
}

/// One attempt at reading the file at `path`: at most one byte more than `MAX_BYTES` of it, so
/// that `parse` refuses a larger file, or `InvalidData`, unopened, if the entry is not a regular
/// file (a link included: it is never followed).
fn read_bytes(path: &Path) -> io::Result<Vec<u8>> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "not a regular file",
        ));
    }
    let mut bytes = Vec::new();
    File::open(path)?
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The state in `bytes`: a later `format` reads as newer, with the folder it names if that is a
/// folder's name; `FORMAT` must be a valid state with every field and no other; anything else is
/// damaged.
fn parse(bytes: &[u8]) -> Read {
    if bytes.len() > MAX_BYTES {
        return Read::Damaged;
    }
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return Read::Damaged;
    };
    match value.get("format").and_then(serde_json::Value::as_u64) {
        Some(format) if format > u64::from(FORMAT) => Read::Newer {
            folder: value
                .get("folder")
                .and_then(serde_json::Value::as_str)
                .and_then(|folder| FolderId::try_from(folder.to_owned()).ok()),
        },
        Some(format) if format == u64::from(FORMAT) => {
            match serde_json::from_slice::<State>(bytes) {
                Ok(state) if state.valid() => Read::Ok(state),
                _ => Read::Damaged,
            }
        }
        _ => Read::Damaged,
    }
}

/// Writes `state` to `app_folder`'s state file atomically: a temporary file made anew in the same
/// folder (whatever was in its place removed, a link as itself), flushed to the disk, then renamed
/// over the file, so that a reader never finds half a state and a link in the file's place is
/// replaced, never written through. The temporary file is removed if the write fails. Refused,
/// with the file left as it was: a state this build does not write (`InvalidInput`), and a newer
/// build's file in its place (`AlreadyExists`), which is never replaced.
pub fn write(app_folder: &Path, state: &State) -> io::Result<()> {
    let bytes = serde_json::to_vec(state).map_err(io::Error::other)?;
    if !state.valid() || bytes.len() > MAX_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "not a state this build writes",
        ));
    }
    if matches!(read(app_folder), Read::Newer { .. }) {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "a newer build's state is in place",
        ));
    }
    let temporary = app_folder.join(TEMPORARY_FILE);
    let written = (|| {
        fs::create_dir_all(app_folder)?;
        match fs::symlink_metadata(&temporary) {
            Ok(metadata) => remove(&temporary, metadata.file_type())?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, app_folder.join(STATE_FILE))
    })();
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

/// The owner's tag for the account `user_id`: the first 16 bytes of SHA-256 over
/// "uniiverse-device-owner", a zero byte and the id, as desktop-session's `ownerTag` derives it.
pub fn owner_tag(user_id: &str) -> OwnerTag {
    let mut context = Context::new(&SHA256);
    context.update(OWNER_LABEL);
    context.update(&[0]);
    context.update(user_id.as_bytes());
    OwnerTag(lower_hex(&context.finish().as_ref()[..16]))
}

/// A new folder's id: 8 random bytes, drawn again while a folder of that name exists.
pub fn new_folder_id(app_folder: &Path) -> io::Result<FolderId> {
    let random = SystemRandom::new();
    new_folder_id_with(app_folder, || {
        let mut bytes = [0u8; 8];
        random
            .fill(&mut bytes)
            .map(|()| bytes)
            .map_err(|_| io::Error::other("no random bytes"))
    })
}

/// `new_folder_id`'s work, with the draw given (tests draw names already taken). A name is free
/// when nothing is at its path, a link whose target is missing included; it gives up after `DRAWS`
/// draws, or at an error other than NotFound.
fn new_folder_id_with(
    app_folder: &Path,
    mut draw: impl FnMut() -> io::Result<[u8; 8]>,
) -> io::Result<FolderId> {
    for _ in 0..DRAWS {
        let id = FolderId::from_bytes(draw()?);
        match fs::symlink_metadata(folder_path(app_folder, &id)) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(id),
            Err(error) => return Err(error),
            Ok(_) => {}
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "no free folder name",
    ))
}

/// A web folder's path: `<app folder>\webview\<id>`.
pub fn folder_path(app_folder: &Path, id: &FolderId) -> PathBuf {
    app_folder.join(WEB_ROOT).join(id.as_str())
}

/// What the credential record says, once it has been loaded at the start (expiry, the clock
/// rules and D4's age limit applied).
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Holder {
    /// The credential store could not be read.
    StoreError,
    /// A later build's record.
    Newer,
    /// No record.
    None,
    /// A member's record, live or ended (hidden), with the tag of its account.
    Member { tag: OwnerTag, live: bool },
}

/// Where member data may go in this process, decided before the start's plan: on the disk where
/// the drive's protection is confirmed (Disk), otherwise in memory only (Memory). The status names
/// it as the copy's mode, "disk" or "memory".
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Disk,
    Memory,
}

/// Why a folder was condemned or reset.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Why {
    OtherMember,
    NoRecord,
    Missing,
    Damaged,
    OtherOrigin,
}

/// What the start decided about the member's session, by row.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Outcome {
    /// Row 1: no instance lock, so another instance may run: nothing written or deleted.
    Unlocked,
    /// Row 2: a later build's state: nothing written or deleted.
    Newer,
    /// Rows 3 and 5: the state was missing, damaged or another server's.
    Reset(Why),
    /// Rows 4 and 8: the folder's owner continues (row 4 with a record that cannot be read).
    Kept,
    /// Row 6: signed out, in a folder with no owner.
    Fresh,
    /// Row 7: a sign-out cut between its two writes, finished.
    SignOutFinished,
    /// Rows 9 and 10: the owner's record is gone, or is another member's.
    Condemned(Why),
    /// Row 11: the state file could not be read: nothing written or deleted, and the start falls
    /// back to Tauri's default folder.
    Unreadable,
}

/// The start's plan, carried out in this order: write `state` when `write` is set; end the record
/// when `end_record` is set; take the members' pictures out when `pictures_out` is set; start the
/// sweep, keeping `folder`, when `sweep` is set; then build the window on `folder`.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Plan {
    /// The row that matched (1 to 11).
    pub row: u8,
    /// The state in force once the start has run; none when there is no state of this build for
    /// this server (row 1 without one, row 2).
    pub state: Option<State>,
    /// The window's folder; none for Tauri's default.
    pub folder: Option<FolderId>,
    /// Write `state` first.
    pub write: bool,
    /// End the credential record (a live token goes to the pending end).
    pub end_record: bool,
    /// Take the members' pictures out (`Images::signed_out`).
    pub pictures_out: bool,
    /// Remove every other folder, and every top-level entry not in `ALLOWED`.
    pub sweep: bool,
    /// A Memory start condemned a folder with an owner that a Disk start had used.
    pub removed: bool,
    pub outcome: Outcome,
}

/// The start's decision (pure): the first matching row of eleven wins. `locked` is whether this
/// process holds the instance lock, `read` what the state file says, `origin` this build's server,
/// `holder` the credential record, `mode` where member data may go, and `fresh` a new folder's id
/// (`new_folder_id`), used when the plan makes a new folder.
///
/// | # | State file | Record | Disk | Memory |
/// |---|---|---|---|---|
/// | 1 | (no instance lock) | any | the state's folder if it reads Ok, else Tauri's default; nothing written or deleted | the same |
/// | 2 | newer | any | the folder it names; nothing written or deleted | the same |
/// | 3 | missing, damaged, another server's | unreadable, newer | new folder, no owner; sweep | the same, pictures out |
/// | 4 | this server's | unreadable, newer | keep; sweep | new folder, the same owner; sweep; pictures out |
/// | 5 | missing, damaged, another server's | none, member | new folder, no owner; end the record; sweep; pictures out | the same |
/// | 6 | no owner | none | keep; sweep | new folder, no owner; sweep; pictures out |
/// | 7 | no owner | member | end the record; keep; sweep; pictures out | end the record; new folder, no owner; sweep; pictures out |
/// | 8 | owner T | member T | keep; sweep | new folder, owner T; sweep; pictures out |
/// | 9 | owner T | another member | new folder, no owner; end the record; sweep; pictures out | the same |
/// | 10 | owner T | none | new folder, no owner; sweep; pictures out | the same |
/// | 11 | unreadable: an error other than NotFound, after the retries | any | Tauri's default folder; nothing written, ended, taken out or deleted; the folder check unknown | the same |
///
/// A kept folder is marked `disk` (written if it was not). A notice carries over to a Memory
/// start's new folder for the same owner. A Memory start that condemns a folder with an owner and
/// `disk` set reports `removed`.
pub fn plan_start(
    locked: bool,
    read: Read,
    origin: &str,
    holder: Holder,
    mode: Mode,
    fresh: FolderId,
) -> Plan {
    let in_disk = mode == Mode::Disk;
    // Rows 1, 2 and 11: nothing written, ended, taken out or deleted.
    let untouched = |row, state, folder, outcome| Plan {
        row,
        state,
        folder,
        write: false,
        end_record: false,
        pictures_out: false,
        sweep: false,
        removed: false,
        outcome,
    };
    // Rows 3 to 10: the window's folder is the state's, and every other folder goes.
    let swept = |row, state: State, write, end_record, pictures_out, removed, outcome| Plan {
        row,
        folder: Some(state.folder.clone()),
        state: Some(state),
        write,
        end_record,
        pictures_out,
        sweep: true,
        removed,
        outcome,
    };
    // A new folder for this server, marked as this start's mode marks it.
    let new_state = |owner: Option<OwnerTag>, notice: Option<Notice>| State {
        format: FORMAT,
        origin: origin.to_owned(),
        folder: fresh.clone(),
        owner,
        disk: in_disk,
        notice,
    };
    // A Memory start condemns the old folder at every row from 3: reported when a member's
    // session used it in Disk mode.
    let removed = |old: &State| !in_disk && old.owner.is_some() && old.disk;

    if !locked {
        return match read {
            Read::Ok(state) => {
                let folder = Some(state.folder.clone());
                let state = (state.origin == origin).then_some(state);
                untouched(1, state, folder, Outcome::Unlocked)
            }
            _ => untouched(1, None, None, Outcome::Unlocked),
        };
    }
    let unreadable = matches!(holder, Holder::StoreError | Holder::Newer);
    let (why, old) = match read {
        Read::Newer { folder } => return untouched(2, None, folder, Outcome::Newer),
        // Row 11: a file that cannot be read may hold a member's claim, and a live record beside
        // it: nothing acts on it, and the next start reads it again (RV-F2-2).
        Read::Unreadable => return untouched(11, None, None, Outcome::Unreadable),
        Read::Missing => (Why::Missing, None),
        Read::Damaged => (Why::Damaged, None),
        Read::Ok(state) if state.origin != origin => (Why::OtherOrigin, Some(state)),
        Read::Ok(state) => {
            let (row, condemned) = match (&state.owner, &holder) {
                (_, Holder::StoreError | Holder::Newer) => (4, None),
                (None, Holder::None) => (6, None),
                (None, Holder::Member { .. }) => (7, None),
                (Some(owner), Holder::Member { tag, .. }) if tag == owner => (8, None),
                (Some(_), Holder::Member { .. }) => (9, Some(Why::OtherMember)),
                (Some(_), Holder::None) => (10, Some(Why::NoRecord)),
            };
            let end_record = row == 7 || row == 9;
            let removed = removed(&state);
            if let Some(why) = condemned {
                let condemned = new_state(None, None);
                return swept(
                    row,
                    condemned,
                    true,
                    end_record,
                    true,
                    removed,
                    Outcome::Condemned(why),
                );
            }
            let outcome = match row {
                6 => Outcome::Fresh,
                7 => Outcome::SignOutFinished,
                _ => Outcome::Kept,
            };
            return match mode {
                // The folder is kept, marked as used in Disk mode: written only to mark it.
                Mode::Disk => {
                    let write = !state.disk;
                    let kept = State {
                        disk: true,
                        ..state
                    };
                    swept(row, kept, write, end_record, row == 7, false, outcome)
                }
                // A new folder for the same owner, if any, with its notice.
                Mode::Memory => {
                    let renewed = new_state(state.owner, state.notice);
                    swept(row, renewed, true, end_record, true, removed, outcome)
                }
            };
        }
    };
    // Rows 3 and 5: a new folder with no owner; the record ended in 5, where it can be read.
    let row = if unreadable { 3 } else { 5 };
    let end_record = matches!(holder, Holder::Member { .. });
    let removed = old.as_ref().is_some_and(removed);
    swept(
        row,
        new_state(None, None),
        true,
        end_record,
        row == 5 || !in_disk,
        removed,
        Outcome::Reset(why),
    )
}

/// What item 6's second resolution gives when it does not confirm the chosen folder's volume
/// (`plan_on_web_folder`): the reading that said so, with the steady time it began, boxed (a
/// reading is large); none where nothing could read it.
pub type Refused = Option<Box<(protection::Reading, Duration)>>;

/// The start's plan and mode once the chosen folder is resolved again, just before the builder
/// (encryption-gate.md §2.1, item 6; PLAN-phase8.md 8ab): in Disk, a plan that sweeps (rows 3 to
/// 10) and whose folder does not lie on a confirmed volume is made again in Memory with the same
/// new id: a fresh folder, and a sweep. `plan` makes the plan for a mode; `resolve` reads the
/// folder's volume, asked only then, and says why when it does not confirm it, which comes back
/// with a start it sent to Memory (RV-E-B2). Rows 1 and 2 write nothing and use no session; a
/// Memory start never goes to Disk.
pub fn plan_on_web_folder<E>(
    mode: Mode,
    plan: impl Fn(Mode) -> Plan,
    resolve: impl FnOnce(&FolderId) -> Result<(), E>,
) -> (Plan, Mode, Option<E>) {
    let first = plan(mode);
    match (&first.folder, mode) {
        (Some(folder), Mode::Disk) if first.sweep => match resolve(folder) {
            Ok(()) => (first, mode, None),
            Err(why) => (plan(Mode::Memory), Mode::Memory, Some(why)),
        },
        _ => (first, mode, None),
    }
}

/// What a sweep did: counts only, never a name or a path.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Swept {
    /// The entries removed.
    pub removed: usize,
    /// The entries left after the last pass.
    pub left: usize,
}

/// Removes, from `app_folder`, every top-level entry not in `ALLOWED`, and every entry of
/// `webview\` but the folder `keep`; tries again on `SWEEP_RETRIES` while something is left.
pub fn sweep(app_folder: &Path, keep: &FolderId) -> Swept {
    sweep_with(app_folder, keep, &SWEEP_RETRIES, thread::sleep, remove)
}

/// `sweep`'s work, with the waits between passes (`sleep`) and the removal of one entry (`remove`)
/// given: tests record the waits and make removals fail.
///
/// The folder is reached by its canonical path (on Windows a verbatim one, so that each name is
/// taken as it is listed, a trailing dot or a device's name included). Names come only from
/// `read_dir`, and are compared without regard to ASCII case (on Windows another case names the
/// same entry), which can only keep more. Each entry's type is read without following it
/// (`symlink_metadata`): a link, a junction included, is removed itself, never followed; a real
/// folder is removed whole (`remove_dir_all`, which does not follow the links inside it either).
/// `webview` is entered only if it is a real folder. The top level is swept only if the app's
/// folder is itself a real folder: one that is a link, a junction or a mounted volume may lead to
/// a folder the app does not own (a drive's root, say), whose other entries are not the app's.
/// An entry already gone counts as neither removed nor left; one that cannot be listed or removed
/// counts as left.
pub fn sweep_with(
    app_folder: &Path,
    keep: &FolderId,
    retries: &[Duration],
    mut sleep: impl FnMut(Duration),
    mut remove: impl FnMut(&Path, FileType) -> io::Result<()>,
) -> Swept {
    let root = match fs::canonicalize(app_folder) {
        Ok(root) => root,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Swept::default(),
        Err(_) => app_folder.to_path_buf(),
    };
    let top_level = fs::symlink_metadata(app_folder).is_ok_and(|metadata| metadata.is_dir());
    let mut removed = 0;
    let mut waits = retries.iter();
    loop {
        let pass = sweep_pass(&root, top_level, keep, &mut remove);
        removed += pass.removed;
        if pass.left == 0 {
            return Swept { removed, left: 0 };
        }
        match waits.next() {
            Some(wait) => sleep(*wait),
            None => {
                return Swept {
                    removed,
                    left: pass.left,
                }
            }
        }
    }
}

/// One pass of the sweep over `root`, the app's folder, its top level included when `top_level`
/// is set.
fn sweep_pass(
    root: &Path,
    top_level: bool,
    keep: &FolderId,
    remove: &mut impl FnMut(&Path, FileType) -> io::Result<()>,
) -> Swept {
    let mut swept = Swept::default();
    if top_level {
        clear(
            root,
            |name| ALLOWED.iter().any(|allowed| same_name(name, allowed)),
            remove,
            &mut swept,
        );
    }
    let web_root = root.join(WEB_ROOT);
    if fs::symlink_metadata(&web_root).is_ok_and(|metadata| metadata.is_dir()) {
        clear(
            &web_root,
            |name| same_name(name, keep.as_str()),
            remove,
            &mut swept,
        );
    }
    swept
}

/// Removes every entry of `folder` whose name `kept` refuses, counting into `swept`.
fn clear(
    folder: &Path,
    kept: impl Fn(&OsStr) -> bool,
    remove: &mut impl FnMut(&Path, FileType) -> io::Result<()>,
    swept: &mut Swept,
) {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return,
        Err(_) => {
            swept.left += 1;
            return;
        }
    };
    for entry in entries {
        let Ok(entry) = entry else {
            swept.left += 1;
            continue;
        };
        let name = entry.file_name();
        if kept(&name) {
            continue;
        }
        let path = folder.join(&name);
        let removal =
            fs::symlink_metadata(&path).and_then(|metadata| remove(&path, metadata.file_type()));
        match removal {
            Ok(()) => swept.removed += 1,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => swept.left += 1,
        }
    }
}

/// Whether a listed name is `expected`, without regard to ASCII case. A name that is not Unicode
/// is no name the app writes.
fn same_name(name: &OsStr, expected: &str) -> bool {
    name.to_str()
        .is_some_and(|name| name.eq_ignore_ascii_case(expected))
}

/// Removes everything under `folder`, by the sweep's rules (`clear`, `remove`): the folder is
/// entered only if it is a real folder, never through a link or a junction (one is counted as
/// left); a link inside is removed itself, never followed. The folder itself stays. Counts only.
/// For WebView2's crash reports in Memory (src/webview_env.rs, `delete_reports`).
pub fn delete_under(folder: &Path) -> Swept {
    let mut swept = Swept::default();
    match fs::symlink_metadata(folder) {
        Ok(metadata) if metadata.is_dir() => {
            clear(
                folder,
                |_| false,
                &mut |path, kind| remove(path, kind),
                &mut swept,
            );
        }
        Ok(_) => swept.left += 1,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(_) => swept.left += 1,
    }
    swept
}

/// Removes the entry at `path`, of type `kind` as read without following it: a real folder whole,
/// a link to a folder or a junction as itself (on Windows), anything else as a file.
fn remove(path: &Path, kind: FileType) -> io::Result<()> {
    if kind.is_dir() {
        fs::remove_dir_all(path)
    } else if is_folder_link(kind) {
        fs::remove_dir(path)
    } else {
        fs::remove_file(path)
    }
}

/// On Windows a link to a folder, or a junction, is removed as a folder: the link itself.
#[cfg(windows)]
fn is_folder_link(kind: FileType) -> bool {
    use std::os::windows::fs::FileTypeExt;
    kind.is_symlink_dir()
}

/// Elsewhere every link is removed as a file: the link itself.
#[cfg(not(windows))]
fn is_folder_link(_: FileType) -> bool {
    false
}

/// Runs `sweep` on its own thread, `web-folder-sweep`; in development builds it notes the counts.
pub fn spawn_sweep(app_folder: PathBuf, keep: FolderId) -> io::Result<JoinHandle<Swept>> {
    thread::Builder::new()
        .name(SWEEP_THREAD.to_owned())
        .spawn(move || {
            let swept = sweep(&app_folder, &keep);
            if cfg!(debug_assertions) {
                eprintln!("{}", sweep_line(swept));
            }
            swept
        })
}

/// The sweep's note: counts only, never a name or a path.
pub fn sweep_line(swept: Swept) -> String {
    format!(
        "[web folder] sweep: {} removed, {} left",
        swept.removed, swept.left
    )
}

// --- The start (8o): the window's folder made ready, then the plan carried out in its order ------

/// The waits before each new attempt at the start's state write, when it fails with an error
/// other than a refusal of the state or of what is in place: on Windows Defender or the search
/// indexer can hold the temporary file or the state file for a moment. 310 ms at most (chosen
/// here; the designs give no figure); then the start falls back (`carry_out`).
const START_WRITE_RETRY_DELAYS: [Duration; 3] = [
    Duration::from_millis(10),
    Duration::from_millis(50),
    Duration::from_millis(250),
];

/// Makes the window's folder ready before the window is built: `webview` a real folder (a link, a
/// junction or a file in its place is removed as itself, never followed, as the sweep removes one,
/// and nothing in its target is touched), then the folder `id` in it when nothing is at its path.
/// A folder already there must be a real folder: a link, a junction or a file in its place is
/// refused (`InvalidData`) and left as it is, never followed, so that the start falls back.
pub fn prepare(app_folder: &Path, id: &FolderId) -> io::Result<()> {
    let web_root = app_folder.join(WEB_ROOT);
    match fs::symlink_metadata(&web_root) {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(metadata) => {
            remove(&web_root, metadata.file_type())?;
            fs::create_dir(&web_root)?;
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            fs::create_dir_all(app_folder)?;
            fs::create_dir(&web_root)?;
        }
        Err(error) => return Err(error),
    }
    let folder = web_root.join(id.as_str());
    match fs::symlink_metadata(&folder) {
        Ok(metadata) if metadata.is_dir() => Ok(()),
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "the web folder is not a real folder",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => fs::create_dir(&folder),
        Err(error) => Err(error),
    }
}

/// The start's state write: `write`, tried again after each of `START_WRITE_RETRY_DELAYS`, unless
/// it was refused for the state (`InvalidInput`) or for a newer build's file in place
/// (`AlreadyExists`).
pub fn write_at_start(app_folder: &Path, state: &State) -> io::Result<()> {
    retry_write(
        || write(app_folder, state),
        &START_WRITE_RETRY_DELAYS,
        thread::sleep,
    )
}

/// `write_at_start`'s retries, with the write and the waits given (tests make the write fail).
fn retry_write(
    mut attempt: impl FnMut() -> io::Result<()>,
    delays: &[Duration],
    mut sleep: impl FnMut(Duration),
) -> io::Result<()> {
    let mut delays = delays.iter();
    loop {
        match attempt() {
            Ok(()) => return Ok(()),
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::InvalidInput | io::ErrorKind::AlreadyExists
                ) =>
            {
                return Err(error)
            }
            Err(error) => match delays.next() {
                Some(delay) => sleep(*delay),
                None => return Err(error),
            },
        }
    }
}

/// What the start's steps do, in `carry_out`'s order: the app's (src/window.rs), or a test's,
/// which records them.
pub trait StartSteps {
    /// Makes the folder `id` ready (`prepare`).
    fn prepare(&mut self, id: &FolderId) -> io::Result<()>;
    /// Writes the state file (`write_at_start`).
    fn write(&mut self, state: &State) -> io::Result<()>;
    /// Gives the state, written or kept, to the commands (`Shell::settle`): from here on an
    /// identity change (8p) writes its folder's state, the early check's included.
    fn settle(&mut self, state: &State);
    /// Sends the early check (K6; ADR 0022, decision 1): the start keeps a live record.
    fn early_check(&mut self);
    /// Ends the credential record (`Sessions::take_to_pending`); whether it was ended.
    fn end_record(&mut self) -> bool;
    /// Takes the members' pictures out (`Images::signed_out`).
    fn pictures_out(&mut self);
    /// Starts the sweep on its own thread, keeping the folder `keep` (`spawn_sweep`).
    fn sweep(&mut self, keep: &FolderId);
}

/// What the start did, for the window and the commands.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Started {
    /// The window's folder; none for Tauri's default.
    pub folder: Option<FolderId>,
    /// The start fell back to Tauri's default folder: the folder or the state could not be made
    /// ready or written, or the state file could not be read (row 11). Nothing was ended, taken out
    /// or swept, and the folder check is unknown.
    pub fell_back: bool,
    /// The plan ended the record (rows 5, 7 and 9) and the record could not be ended: the record's
    /// member does not own the folder in use, so the folder check is unknown, and no end check runs
    /// in this process (K3).
    pub end_failed: bool,
    /// The state file is a later build's (row 2): the status answers `newer`.
    pub newer: bool,
    /// The early check was sent.
    pub early_check: bool,
}

impl Started {
    /// A start that falls back to Tauri's default folder, having done nothing.
    pub fn fallback() -> Started {
        Started {
            folder: None,
            fell_back: true,
            end_failed: false,
            newer: false,
            early_check: false,
        }
    }

    /// Whether the folder check must be unknown whatever WebView2 reports.
    pub fn unchecked(&self) -> bool {
        self.fell_back || self.end_failed
    }
}

/// Carries out `plan` (`plan_start`) in its fixed order, so that every prefix of it is safe
/// (local-protection §3.2, §3.5): the folder made ready and the state written; the state given
/// to the commands, before anything can answer (8p); the early check, when the start keeps a live
/// record (`live`, row 8); the record ended; the members' pictures taken out; the sweep started;
/// then the caller builds the window on `Started::folder`.
///
/// Rows 1 and 2 write, end, take out and delete nothing; row 11 neither, and falls back to Tauri's
/// default folder, the folder check unknown. From row 3 to 10, a folder or a state that cannot be
/// made ready or written falls back the same way with nothing else done: nothing given to the
/// commands, no record ended, no pictures taken out, no sweep, no early check.
pub fn carry_out(plan: &Plan, live: bool, steps: &mut impl StartSteps) -> Started {
    let mut started = Started {
        folder: plan.folder.clone(),
        fell_back: false,
        end_failed: false,
        newer: plan.outcome == Outcome::Newer,
        early_check: false,
    };
    if plan.outcome == Outcome::Unreadable {
        return Started::fallback();
    }
    if !plan.sweep {
        return started;
    }
    let (Some(state), Some(folder)) = (&plan.state, &plan.folder) else {
        return Started::fallback();
    };
    let ready = steps.prepare(folder).and_then(|()| {
        if plan.write {
            steps.write(state)
        } else {
            Ok(())
        }
    });
    if ready.is_err() {
        return Started::fallback();
    }
    steps.settle(state);
    if live && plan.row == 8 {
        steps.early_check();
        started.early_check = true;
    }
    if plan.end_record && !steps.end_record() {
        started.end_failed = true;
    }
    if plan.pictures_out {
        steps.pictures_out();
    }
    steps.sweep(folder);
    started
}

/// The start's note: the row, what it decided, and what went wrong; never a path, an id or a tag.
pub fn start_line(plan: &Plan, started: &Started) -> String {
    let why = |why: Why| match why {
        Why::OtherMember => "another member",
        Why::NoRecord => "no record",
        Why::Missing => "missing",
        Why::Damaged => "damaged",
        Why::OtherOrigin => "another server's",
    };
    let outcome = match plan.outcome {
        Outcome::Unlocked => "unlocked".to_owned(),
        Outcome::Newer => "newer".to_owned(),
        Outcome::Reset(cause) => format!("reset ({})", why(cause)),
        Outcome::Kept => "kept".to_owned(),
        Outcome::Fresh => "fresh".to_owned(),
        Outcome::SignOutFinished => "sign-out finished".to_owned(),
        Outcome::Condemned(cause) => format!("condemned ({})", why(cause)),
        Outcome::Unreadable => "unreadable".to_owned(),
    };
    let mut line = format!("[web folder] start: row {}, {outcome}", plan.row);
    for (flag, text) in [
        (plan.removed, "a folder used in Disk mode removed"),
        (started.early_check, "early check sent"),
        (started.end_failed, "the record could not be ended"),
        (started.fell_back, "fell back to the default folder"),
    ] {
        if flag {
            line.push_str("; ");
            line.push_str(text);
        }
    }
    line
}

/// Writes one of the start's or the folder check's notes to the development console: debug builds
/// only, fixed text and booleans (`start_line`, `check_line`).
pub fn note(line: &str) {
    if cfg!(debug_assertions) {
        eprintln!("{line}");
    }
}

// --- The folder check (8o; local-protection §3.3) -----------------------------------------------

/// Which folder WebView2 uses, as the folder check found it after the window was built.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum FolderState {
    /// The folder the start chose.
    Own,
    /// Another folder: an environment variable or a policy replaced it, or the chosen folder is
    /// itself a link or a junction.
    Elsewhere,
    /// Not known: an interface or a call failed, a path did not resolve, the start fell back or
    /// could not end the record, or no result came in time.
    Unknown,
}

impl FolderState {
    pub const fn name(self) -> &'static str {
        match self {
            FolderState::Own => "own",
            FolderState::Elsewhere => "elsewhere",
            FolderState::Unknown => "unknown",
        }
    }
}

/// The folder check's comparison: `used`, the folder WebView2 reports, against `chosen`, the
/// start's, each by its canonical path (`std::fs::canonicalize`; on Windows that settles letter
/// case, the `\\?\` prefix, a trailing separator, short names and links). `chosen` must itself be a
/// real folder: one that is a link or a junction is elsewhere. Unknown when either does not
/// resolve.
pub fn compare_folders(chosen: &Path, used: &Path) -> FolderState {
    let real = fs::symlink_metadata(chosen).is_ok_and(|metadata| metadata.is_dir());
    match (fs::canonicalize(chosen), fs::canonicalize(used)) {
        (Ok(chosen), Ok(used)) if real && chosen == used => FolderState::Own,
        (Ok(_), Ok(_)) => FolderState::Elsewhere,
        _ => FolderState::Unknown,
    }
}

/// Whether `path` lies inside `folder`, each resolved as far as it exists (the crash reports'
/// folder may not exist yet): for the folder check's note only.
pub fn lies_inside(path: &Path, folder: &Path) -> Option<bool> {
    let folder = fs::canonicalize(folder).ok()?;
    let mut existing = path.to_path_buf();
    let mut rest = Vec::new();
    let resolved = loop {
        if let Ok(resolved) = fs::canonicalize(&existing) {
            break resolved;
        }
        rest.push(existing.file_name()?.to_owned());
        existing = existing.parent()?.to_path_buf();
    };
    let full = rest
        .iter()
        .rev()
        .fold(resolved, |path, name| path.join(name));
    Some(full.starts_with(&folder) && full != folder)
}

/// The folder check's note: its result, and whether WebView2's crash reports lie inside the folder
/// (`FailureReportFolderPath`; "unknown" when that could not be read). Never a path.
pub fn check_line(state: FolderState, crash_reports_inside: Option<bool>) -> String {
    format!(
        "[web folder] folder check: {}; crash reports inside the folder: {}",
        state.name(),
        crash_reports_inside.map_or("unknown", |inside| if inside { "yes" } else { "no" })
    )
}

/// The folder check's result, set once after the window is built (or by the start when it falls
/// back), and waited for by `sign_in` and `session_status` (src/commands.rs).
#[derive(Debug, Default)]
pub struct FolderCheck {
    state: OnceLock<FolderState>,
    set: Notify,
}

impl FolderCheck {
    /// Sets the result: the first one set stays. Whether this call set it.
    pub fn set(&self, state: FolderState) -> bool {
        let first = self.state.set(state).is_ok();
        if first {
            self.set.notify_waiters();
        }
        first
    }

    /// The result, if set.
    pub fn get(&self) -> Option<FolderState> {
        self.state.get().copied()
    }

    /// The result, waiting for it at most `limit`: unknown if none came by then.
    pub async fn wait(&self, limit: Duration) -> FolderState {
        let notified = self.set.notified();
        let mut notified = std::pin::pin!(notified);
        // Registered before the result is read, so that a result set in between still wakes it.
        notified.as_mut().enable();
        if let Some(state) = self.get() {
            return state;
        }
        let _ = tokio::time::timeout(limit, notified).await;
        self.get().unwrap_or(FolderState::Unknown)
    }
}

// --- The start and the folder check in the app (src/window.rs calls them) ----------------------

/// The app's side of the start's steps, for the server `origin`.
struct AppSteps<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    app_folder: &'a Path,
    origin: &'a str,
}

impl<R: Runtime> StartSteps for AppSteps<'_, R> {
    fn prepare(&mut self, id: &FolderId) -> io::Result<()> {
        prepare(self.app_folder, id)
    }

    fn write(&mut self, state: &State) -> io::Result<()> {
        write_at_start(self.app_folder, state)
    }

    fn settle(&mut self, state: &State) {
        self.app
            .state::<Shell>()
            .settle(self.app_folder, self.origin, state);
    }

    fn early_check(&mut self) {
        commands::start_early_check(self.app);
    }

    fn end_record(&mut self) -> bool {
        tauri::async_runtime::block_on(commands::start_end_record(self.app))
    }

    fn pictures_out(&mut self) {
        let images = self.app.state::<Images>();
        tauri::async_runtime::block_on(images.signed_out(self.app.cache_dir()));
    }

    fn sweep(&mut self, keep: &FolderId) {
        // A sweep that cannot start leaves the other folders to the next start's.
        let _ = spawn_sweep(self.app_folder.to_path_buf(), keep.clone());
    }
}

/// The start (local-protection §3.2; encryption-gate.md §2.4; PLAN-phase8.md 8o), in setup between
/// the instance lock and the builder, on the main thread (`block_on` for the credential thread's
/// and the images' work). `app_folder` is the app's local data folder, and `locked` whether this
/// process holds the instance lock.
///
/// The drive's protection reading starts first (fveapi loaded and checked, then both readers'
/// threads), beside the record's read (`Sessions::load`, in a process that holds the lock). The
/// mode is decided once fveapi has answered, or its limits passed: Disk only if the reading
/// confirms. In Disk, the plan's folder is resolved again (item 6, `plan_on_web_folder`): one that
/// does not lie on a confirmed volume sends the start to Memory, planned again. The mode is then set
/// for the process, before anything is carried out (`settle_mode`). Then the plan (`plan_start`) is
/// carried out in its order (`carry_out`), the early check among its steps, and the window is built
/// on `Started::folder`. The full reading completes on its own thread and becomes the status's
/// latest.
///
/// What the start found and did goes to the commands: a settled folder (rows 3 to 10) is the one
/// identity changes write the state of (8p), from the moment its state is written or kept
/// (`Shell::settle`); then, once the start is done (`Shell::after_start`), a start that falls back,
/// or that could not end the record, sets the folder check to unknown before the window exists, so
/// that no session runs in a folder its member does not own, and a later build's state file makes
/// the status answer `newer`.
pub fn start<R: Runtime>(app: &AppHandle<R>, app_folder: Option<&Path>, locked: bool) -> Started {
    let shell = app.state::<Shell>();
    // The start's readings began now: their freshness counts from here (RV-G2-A3).
    let began = shell.steady();
    let reading = begin_reading(app, app_folder);
    let holder = if locked {
        tauri::async_runtime::block_on(commands::start_holder(app))
    } else {
        // Row 1: the record is not read without the lock (P8D-08).
        Holder::None
    };
    let (mode, readings) = first_mode(reading);
    let origin = shell
        .server
        .as_ref()
        .ok()
        .map(|server| server.origin().origin().ascii_serialization());
    let (Some(app_folder), Some(origin)) = (app_folder, origin) else {
        settle_mode(app, mode, readings, None, began, locked);
        shell.data_folder.set(FolderState::Unknown);
        note("[web folder] start: no app folder or no server; fell back to the default folder");
        return Started::fallback();
    };
    let live = matches!(holder, Holder::Member { live: true, .. });
    // A new folder's name, drawn now; a placeholder stands in when none could be drawn, and a
    // plan that would use it falls back.
    let fresh = new_folder_id(app_folder);
    let placeholder = FolderId::from_bytes([0; 8]);
    let new_id = fresh.as_ref().map_or(placeholder.clone(), Clone::clone);
    let found = read(app_folder);
    // Item 6 (encryption-gate.md §2.1): in Disk, the chosen folder is resolved again before the
    // builder. A placeholder is not resolved: its plan falls back to Tauri's default folder. The
    // reading that sends the start to Memory goes to the status with the start's (RV-E-B2).
    let (plan, mode, refused) = plan_on_web_folder(
        mode,
        |mode| {
            plan_start(
                locked,
                found.clone(),
                &origin,
                holder.clone(),
                mode,
                new_id.clone(),
            )
        },
        |id| {
            if *id == placeholder {
                Ok(())
            } else {
                resolve_web_folder(&shell, &folder_path(app_folder, id))
            }
        },
    );
    let refused = refused.flatten().map(|refused| *refused);
    settle_mode(app, mode, readings, refused, began, locked);
    let started = if fresh.is_err() && plan.sweep && plan.folder.as_ref() == Some(&placeholder) {
        Started::fallback()
    } else {
        carry_out(
            &plan,
            live,
            &mut AppSteps {
                app,
                app_folder,
                origin: &origin,
            },
        )
    };
    // The status's `removed` (encryption-gate.md §3.1, §5.3): this start condemned a folder a
    // member's session had used in Disk mode, and swept it.
    if plan.removed && !started.fell_back {
        shell.protection.mark_removed();
    }
    // The readings before writes, in Disk: the gate list with the window's folder (item 6).
    let used = started
        .folder
        .as_ref()
        .map(|id| folder_path(app_folder, id));
    renew_readings(app, app_folder, used);
    shell.after_start(&started);
    note(&start_line(&plan, &started));
    started
}

/// The start's protection reading over the gate list's places (items 1 to 5), and the profile's
/// folders for the full reading. Windows only: elsewhere there is no reader.
#[cfg(windows)]
fn begin_reading<R: Runtime>(
    app: &AppHandle<R>,
    app_folder: Option<&Path>,
) -> Option<protection::Pending> {
    let app_folder = app_folder?.to_path_buf();
    // On Windows the app's cache folder is its local data folder; the image cache is item 3.
    let cache = app.cache_dir()().unwrap_or_else(|| app_folder.clone());
    let places = protection::places(app_folder, cache, None, None);
    Some(reader().start(request_for(&places)))
}

#[cfg(not(windows))]
fn begin_reading<R: Runtime>(_: &AppHandle<R>, _: Option<&Path>) -> Option<protection::Pending> {
    None
}

/// The process's reader (Windows): one, so that its cap on threads holds across the start's
/// readings and the readings before writes.
#[cfg(windows)]
fn reader() -> &'static protection::Protection<protection::Windows> {
    static READER: OnceLock<protection::Protection<protection::Windows>> = OnceLock::new();
    READER.get_or_init(|| protection::Protection::new(protection::Windows::new()))
}

/// What a reading reads (encryption-gate.md §2.1–§2.3): the gate list built from `places`, in its
/// order; the profile's folders; the residual places, by the executable's name.
#[cfg(windows)]
fn request_for(places: &protection::Places) -> protection::Request {
    protection::Request {
        gate: protection::gate_paths(places)
            .into_iter()
            .map(|(_, path)| path)
            .collect(),
        profile: protection::profile_paths(),
        residual: protection::residual_places(
            &crate::webview_env::executable_name().unwrap_or_default(),
        ),
    }
}

/// Item 6's second resolution (encryption-gate.md §2.1): the chosen folder on a confirmed volume,
/// or the reading that did not confirm it, with the steady time it began (`volume_reading`), for
/// the status (`settle_readings`).
#[cfg(windows)]
pub fn resolve_web_folder(shell: &Shell, folder: &Path) -> Result<(), Refused> {
    let began = shell.steady();
    let reading = volume_reading(protection::Item::WebFolder, folder);
    if reading.decision.confirmed {
        Ok(())
    } else {
        Err(Some(Box::new((reading, began))))
    }
}

/// Whether `path`'s volume is confirmed, as a start's reading decides it (`volume_reading`):
/// item 7's, the crash-report folder outside the web folder in Disk (src/webview_env.rs).
#[cfg(windows)]
pub fn volume_confirmed(item: protection::Item, path: &Path) -> bool {
    volume_reading(item, path).decision.confirmed
}

/// `path`'s volume read as a start's reading reads it (fveapi within its limit, the shell's veto
/// within 250 ms more): item 6's second resolution, and item 7's. The process's one reader.
#[cfg(windows)]
fn volume_reading(item: protection::Item, path: &Path) -> protection::Reading {
    let list = vec![(item, path.to_path_buf())];
    let reading = reader().start(protection::Request::gate(list)).mode();
    protection::note(&reading);
    reading
}

/// No reader: never Disk, so never asked.
#[cfg(not(windows))]
pub fn resolve_web_folder(_: &Shell, _: &Path) -> Result<(), Refused> {
    Err(None)
}

/// The places the readings before writes read (8ab), once the start has chosen the window's
/// folder: window.rs adds the crash-report folder when it lies outside that folder (item 7).
#[cfg(windows)]
static READ_PLACES: OnceLock<std::sync::Mutex<protection::Places>> = OnceLock::new();

/// The readings before writes (encryption-gate.md §2.4): a full reading of the gate list with the
/// window's folder (item 6), the profile's folders and the residual places, `Limits::LATER`.
#[cfg(windows)]
fn renew_readings<R: Runtime>(app: &AppHandle<R>, app_folder: &Path, web_folder: Option<PathBuf>) {
    let cache = app.cache_dir()().unwrap_or_else(|| app_folder.to_path_buf());
    let places = protection::places(app_folder.to_path_buf(), cache, web_folder, None);
    let places = READ_PLACES.get_or_init(|| std::sync::Mutex::new(places));
    app.state::<Shell>()
        .protection
        .set_renewer(std::sync::Arc::new(move || {
            let request = request_for(&places.lock().unwrap_or_else(|e| e.into_inner()));
            reader().read(request)
        }));
}

#[cfg(not(windows))]
fn renew_readings<R: Runtime>(_: &AppHandle<R>, _: &Path, _: Option<PathBuf>) {}

/// Item 7 joins the gate list of the readings before writes (encryption-gate.md §3.4): WebView2's
/// crash-report folder, judged outside the web folder in Disk.
#[cfg(windows)]
pub fn gate_crash_reports(folder: PathBuf) {
    if let Some(places) = READ_PLACES.get() {
        places
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .crash_reports = Some(folder);
    }
}

/// The start reading's mode (K17): Disk only if it confirms within its limits (fveapi at most
/// 2 s, the shell at most 250 ms more); Memory otherwise, and with no reader. With the reading and
/// what completes it.
fn first_mode(
    reading: Option<protection::Pending>,
) -> (Mode, Option<(protection::Reading, protection::Pending)>) {
    let Some(mut pending) = reading else {
        return (Mode::Memory, None);
    };
    let first = pending.mode();
    protection::note(&first);
    let mode = if first.decision.confirmed {
        Mode::Disk
    } else {
        Mode::Memory
    };
    (mode, Some((first, pending)))
}

/// Sets the process's mode, once and before anything of the plan is carried out, then records the
/// start's readings (`settle_readings`), which began at the steady time `began`: the first now,
/// with item 6's after it when it sent the start to Memory (`refused`); the full one, completed on
/// its own thread, then replaces the first as the status's latest, unless item 6's began after it.
/// The record's stored snapshot is stripped (encryption-gate.md §2.2): in Memory now; in Disk once
/// the full reading is in, unless it lets the snapshot stay on the disk (`keep_snapshot`), and at
/// once if that reading cannot come.
fn settle_mode<R: Runtime>(
    app: &AppHandle<R>,
    mode: Mode,
    readings: Option<(protection::Reading, protection::Pending)>,
    refused: Option<(protection::Reading, Duration)>,
    began: Duration,
    locked: bool,
) {
    let shell = app.state::<Shell>();
    let (first, pending) = readings.unzip();
    settle_readings(&shell, mode, first, refused, began, locked);
    let Some(pending) = pending else {
        return;
    };
    let app = app.clone();
    let completed = thread::Builder::new()
        .name("protection-start".to_owned())
        .spawn(move || {
            let full = pending.complete();
            protection::note(&full);
            let shell = app.state::<Shell>();
            shell.record_reading(full, began, locked);
            if !shell.keeps_snapshot() {
                shell.strip_snapshot(locked);
            }
        });
    // Without its thread the full reading never comes; the first stays the latest.
    if completed.is_err() {
        shell.strip_snapshot(locked);
    }
}

/// The start's mode and readings, as the status gives them (encryption-gate.md §3.11), before
/// anything of the plan is carried out: the mode set once; in Memory, the record's stored snapshot
/// stripped (§2.2); the start's first reading, which began at the steady time `began`; then item
/// 6's, which began later, when it sent the start to Memory (`refused`).
///
/// Item 6's reading is then the latest (RV-E-B2): the status's `reason` and `drive` say why the
/// copy is in memory, as when the first reading did not confirm, and the page's panel and its
/// `removed` text name that drive (§5.3); the start's full reading, which began before it, does not
/// replace it unless it refuses. It read one folder, not the start's places: kept as a reading that
/// is not full, it never serves a write nor sets `changed`, and the residual places stay the start's
/// full reading's (§2.3).
pub fn settle_readings(
    shell: &Shell,
    mode: Mode,
    first: Option<protection::Reading>,
    refused: Option<(protection::Reading, Duration)>,
    began: Duration,
    locked: bool,
) {
    shell.protection.set_mode(mode);
    if mode == Mode::Memory {
        shell.strip_snapshot(locked);
    }
    if let Some(first) = first {
        shell.record_reading(first, began, locked);
    }
    if let Some((reading, at)) = refused {
        let one_folder = protection::Reading {
            full: false,
            ..reading
        };
        shell.record_reading(one_folder, at, locked);
    }
}

/// The folder check (local-protection §3.3), after `build()`: on Windows, the folder the window's
/// WebView2 environment reports (`ICoreWebView2Environment7::UserDataFolder`) against `chosen`, the
/// start's (`compare_folders`); unknown when the start chose none (Tauri's default), or an
/// interface or a call failed. Elsewhere, own: WebKitGTK uses the folder it is given. The result
/// goes to `check` (the start's unknown, if set, stays), and the note says whether WebView2's
/// crash reports (`ICoreWebView2Environment11::FailureReportFolderPath`) lie inside the folder.
pub fn check_data_folder<R: Runtime>(
    window: &WebviewWindow<R>,
    chosen: Option<&Path>,
    check: &FolderCheck,
) -> FolderState {
    #[cfg(windows)]
    let (found, crash_reports_inside) = {
        let (used, reports) = webview2::folders(window);
        let found = match (chosen, &used) {
            (Some(chosen), Some(used)) => compare_folders(chosen, used),
            _ => FolderState::Unknown,
        };
        let inside = match (chosen, &reports) {
            (Some(chosen), Some(reports)) => lies_inside(reports, chosen),
            _ => None,
        };
        (found, inside)
    };
    #[cfg(not(windows))]
    let (found, crash_reports_inside) = {
        let _ = (window, chosen);
        (FolderState::Own, None)
    };
    check.set(found);
    let state = check.get().unwrap_or(found);
    note(&check_line(state, crash_reports_inside));
    state
}

/// WebView2's own report of its folders (Windows).
#[cfg(windows)]
pub(crate) mod webview2 {
    use std::path::PathBuf;
    use std::sync::mpsc;

    use tauri::{Runtime, WebviewWindow};
    use webview2_com::take_pwstr;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment, ICoreWebView2Environment11, ICoreWebView2Environment7,
    };
    use windows_core::{Interface, PWSTR};

    /// The folders the window's WebView2 environment reports: its user data folder, and its crash
    /// reports' folder; each none where its interface or its call failed. Called in setup, on the
    /// main thread, where Tauri runs `with_webview` before it returns.
    pub fn folders<R: Runtime>(window: &WebviewWindow<R>) -> (Option<PathBuf>, Option<PathBuf>) {
        let (sent, asked) = mpsc::channel();
        let called = window.with_webview(move |webview| {
            let environment = webview.environment();
            let _ = sent.send((user_data_folder(&environment), crash_reports(&environment)));
        });
        if called.is_err() {
            return (None, None);
        }
        asked.try_recv().unwrap_or((None, None))
    }

    fn user_data_folder(environment: &ICoreWebView2Environment) -> Option<PathBuf> {
        let environment = environment.cast::<ICoreWebView2Environment7>().ok()?;
        let mut folder = PWSTR::null();
        // SAFETY: a COM call on the web view's thread, on the environment Tauri hands over, which is
        // alive while it runs; it writes a string WebView2 allocates, which `path` takes and frees.
        unsafe { environment.UserDataFolder(&mut folder) }.ok()?;
        path(folder)
    }

    /// The crash reports' folder an environment reports (`ICoreWebView2Environment11`); none
    /// where the interface or the call failed. Also judged before the window (src/webview_env.rs).
    pub(crate) fn crash_reports(environment: &ICoreWebView2Environment) -> Option<PathBuf> {
        let environment = environment.cast::<ICoreWebView2Environment11>().ok()?;
        let mut folder = PWSTR::null();
        // SAFETY: as in `user_data_folder`.
        unsafe { environment.FailureReportFolderPath(&mut folder) }.ok()?;
        path(folder)
    }

    /// The path in a string WebView2 allocated, freed here (`take_pwstr`); none if there is none.
    /// A name that is not valid UTF-16 is read lossily, so that it never matches the chosen folder.
    fn path(text: PWSTR) -> Option<PathBuf> {
        if text.is_null() {
            return None;
        }
        let text = take_pwstr(text);
        (!text.is_empty()).then(|| PathBuf::from(text))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};
    use std::time::Instant;

    const ORIGIN: &str = "https://uniiverse.example";
    const USER_A: &str = "00000000-0000-4000-8000-000000000001";
    const USER_B: &str = "00000000-0000-4000-8000-000000000002";

    fn id(digit: char) -> FolderId {
        FolderId::try_from(digit.to_string().repeat(16)).unwrap()
    }

    fn state(owner: Option<OwnerTag>, disk: bool, notice: Option<Notice>) -> State {
        State {
            format: FORMAT,
            origin: ORIGIN.to_owned(),
            folder: id('a'),
            owner,
            disk,
            notice,
        }
    }

    /// The names in `dir`, sorted.
    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn write_raw(app: &Path, bytes: &[u8]) {
        fs::create_dir_all(app).unwrap();
        fs::write(app.join(STATE_FILE), bytes).unwrap();
    }

    fn json_of(state: &State) -> serde_json::Value {
        serde_json::to_value(state).unwrap()
    }

    /// A link at `link` to the folder `target`.
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_dir(target, link).unwrap();
    }

    /// A link at `link` to the file `target`.
    fn link_file(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_file(target, link).unwrap();
    }

    /// A junction at `link` to the folder `target`, made as a member's tools would make one
    /// (`mklink /J`). It reads as a link.
    #[cfg(windows)]
    fn junction(target: &Path, link: &Path) {
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap();
        assert!(made.status.success(), "mklink /J");
        assert!(fs::symlink_metadata(link).unwrap().file_type().is_symlink());
    }

    // ---- the owner's tag and the folder's id ----

    #[test]
    fn owner_tag_vector() {
        // SHA-256("uniiverse-device-owner" || 0x00 || id), its first 16 bytes in lowercase hex.
        assert_eq!(
            owner_tag(USER_A).as_str(),
            "ebf09fba9407307b69578979c07202f4"
        );
        assert_eq!(
            owner_tag(USER_B).as_str(),
            "6e6ea2d25dbcae335224da357802fe03"
        );
        assert_eq!(owner_tag("").as_str(), "cb727a5dcbbdfe2835643ea006fca3c9");
    }

    #[test]
    fn new_folder_id_is_16_lowercase_hex_characters_of_a_free_name() {
        let dir = tempfile::tempdir().unwrap();
        let first = new_folder_id(dir.path()).unwrap();
        let second = new_folder_id(dir.path()).unwrap();
        for drawn in [&first, &second] {
            assert!(is_lower_hex(drawn.as_str(), 16));
            assert!(fs::symlink_metadata(folder_path(dir.path(), drawn)).is_err());
        }
        assert_ne!(first, second, "8 random bytes each");
    }

    #[test]
    fn new_folder_id_draws_again_while_the_name_is_taken() {
        let dir = tempfile::tempdir().unwrap();
        let web = dir.path().join(WEB_ROOT);
        fs::create_dir_all(web.join("0101010101010101")).unwrap();
        fs::write(web.join("0202020202020202"), b"a file").unwrap();
        // A link whose target is missing still takes the name.
        link_dir(&dir.path().join("missing"), &web.join("0303030303030303"));
        let mut draws = [[1u8; 8], [2; 8], [3; 8], [4; 8]].into_iter();
        let drawn = new_folder_id_with(dir.path(), || Ok(draws.next().unwrap())).unwrap();
        assert_eq!(drawn.as_str(), "0404040404040404");
        let taken = new_folder_id_with(dir.path(), || Ok([1u8; 8]));
        assert!(taken.is_err(), "it gives up after {DRAWS} draws");
    }

    // ---- the state file ----

    #[test]
    fn state_written_is_read_back_and_leaves_no_temporary_file() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        for written in [
            state(None, false, None),
            state(Some(owner_tag(USER_A)), true, None),
            state(None, true, Some(Notice::AccountEnded)),
        ] {
            write(&app, &written).unwrap();
            assert_eq!(read(&app), Read::Ok(written));
            assert_eq!(names(&app), [STATE_FILE]);
            assert!(fs::metadata(app.join(STATE_FILE)).unwrap().len() <= MAX_BYTES as u64);
        }
    }

    #[test]
    fn state_missing_reads_missing() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read(dir.path()), Read::Missing);
        assert_eq!(read(&dir.path().join("no-folder")), Read::Missing);
    }

    #[test]
    fn state_damaged_in_every_way_reads_damaged() {
        let good = json_of(&state(Some(owner_tag(USER_A)), true, None));
        let with = |field: &str, value: serde_json::Value| {
            let mut changed = good.clone();
            changed[field] = value;
            changed.to_string()
        };
        let without = |field: &str| {
            let mut changed = good.clone();
            changed.as_object_mut().unwrap().remove(field);
            changed.to_string()
        };
        let mut damaged = vec![
            String::new(),
            "not json".to_owned(),
            "[]".to_owned(),
            "{}".to_owned(),
            "null".to_owned(),
            with("extra", serde_json::json!(1)),
            with("format", serde_json::json!(0)),
            with("format", serde_json::json!("1")),
            with("format", serde_json::json!(1.5)),
            with("format", serde_json::json!(-1)),
            with("origin", serde_json::json!("")),
            with("origin", serde_json::json!(5)),
            with("folder", serde_json::json!("AAAAAAAAAAAAAAAA")),
            with("folder", serde_json::json!("aaaaaaaaaaaaaaa")),
            with("folder", serde_json::json!("aaaaaaaaaaaaaaaaa")),
            with("folder", serde_json::json!("gggggggggggggggg")),
            with("folder", serde_json::json!(null)),
            with(
                "owner",
                serde_json::json!("EBF09FBA9407307B69578979C07202F4"),
            ),
            with("owner", serde_json::json!("ebf09fba")),
            with("owner", serde_json::json!(USER_A)),
            with("disk", serde_json::json!("true")),
            with("disk", serde_json::json!(null)),
            // A notice beside an owner, and a notice of any other value.
            with("notice", serde_json::json!("accountEnded")),
            with("notice", serde_json::json!("accountRefused")),
            with("notice", serde_json::json!("")),
            with("notice", serde_json::json!(true)),
            // A field given twice.
            good.to_string().replacen('{', "{\"disk\":true,", 1),
        ];
        for field in ["format", "origin", "folder", "owner", "disk", "notice"] {
            damaged.push(without(field));
        }
        let dir = tempfile::tempdir().unwrap();
        for (i, text) in damaged.iter().enumerate() {
            write_raw(dir.path(), text.as_bytes());
            assert_eq!(read(dir.path()), Read::Damaged, "case {i}");
        }
        // The notice on a folder with no owner is read.
        let mut ended = good.clone();
        ended["owner"] = serde_json::Value::Null;
        ended["notice"] = serde_json::json!("accountEnded");
        write_raw(dir.path(), ended.to_string().as_bytes());
        assert!(matches!(read(dir.path()), Read::Ok(_)));
    }

    #[test]
    fn state_over_1_kib_reads_damaged_and_1_kib_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let text = json_of(&state(None, true, None)).to_string();
        let padded = |len: usize| format!("{text}{}", " ".repeat(len - text.len()));
        write_raw(dir.path(), padded(MAX_BYTES).as_bytes());
        assert!(matches!(read(dir.path()), Read::Ok(_)));
        write_raw(dir.path(), padded(MAX_BYTES + 1).as_bytes());
        assert_eq!(read(dir.path()), Read::Damaged);
    }

    #[test]
    fn state_that_is_no_regular_file_reads_damaged() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        fs::create_dir_all(app.join(STATE_FILE)).unwrap();
        assert_eq!(read(&app), Read::Damaged, "a folder in its place");
        fs::remove_dir(app.join(STATE_FILE)).unwrap();
        let elsewhere = dir.path().join("elsewhere.json");
        fs::write(
            &elsewhere,
            json_of(&state(None, true, None)).to_string().as_bytes(),
        )
        .unwrap();
        link_file(&elsewhere, &app.join(STATE_FILE));
        assert_eq!(read(&app), Read::Damaged, "a link in its place");
    }

    #[test]
    fn state_of_a_later_format_reads_newer() {
        let dir = tempfile::tempdir().unwrap();
        let cases = [
            (
                r#"{"format":2,"folder":"0123456789abcdef","more":[1,2,3]}"#,
                Some("0123456789abcdef"),
            ),
            (r#"{"format":2,"folder":"NOT-AN-ID"}"#, None),
            (r#"{"format":2,"folder":5}"#, None),
            (r#"{"format":7}"#, None),
        ];
        for (text, folder) in cases {
            write_raw(dir.path(), text.as_bytes());
            assert_eq!(
                read(dir.path()),
                Read::Newer {
                    folder: folder.map(|f| FolderId::try_from(f.to_owned()).unwrap())
                },
                "{text}"
            );
        }
    }

    #[test]
    fn state_read_tries_again_after_any_error_not_found_included() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), &state(None, true, None)).unwrap();
        let path = dir.path().join(STATE_FILE);
        let refusal = || io::Error::from(io::ErrorKind::PermissionDenied);
        let not_found = || io::Error::from(io::ErrorKind::NotFound);
        let mut attempts = 0;
        let found = read_with(&path, |path| {
            attempts += 1;
            if attempts < 3 {
                Err(refusal())
            } else {
                read_bytes(path)
            }
        });
        assert_eq!(found, Read::Ok(state(None, true, None)));
        assert_eq!(attempts, 3);
        // A rename replacing the file can leave its name with no file for a moment (as
        // window_state's race test met on Windows): a transient NotFound is no first start.
        let mut attempts = 0;
        let raced = read_with(&path, |path| {
            attempts += 1;
            if attempts < READ_RETRY_DELAYS.len() + 1 {
                Err(not_found())
            } else {
                read_bytes(path)
            }
        });
        assert_eq!(
            raced,
            Read::Ok(state(None, true, None)),
            "found at the last attempt"
        );
        assert_eq!(attempts, READ_RETRY_DELAYS.len() + 1);
        // A refusal at every attempt: unreadable, never damaged (RV-F2-2), after the same waits.
        let mut attempts = 0;
        let refused = read_with(&path, |_| {
            attempts += 1;
            Err(refusal())
        });
        assert_eq!(refused, Read::Unreadable);
        assert_eq!(attempts, READ_RETRY_DELAYS.len() + 1, "bounded");
        // No file at every attempt: missing, after the same bounded waits.
        let mut attempts = 0;
        let started = Instant::now();
        let missing = read_with(&path, |_| {
            attempts += 1;
            Err(not_found())
        });
        assert_eq!(missing, Read::Missing);
        assert_eq!(
            attempts,
            READ_RETRY_DELAYS.len() + 1,
            "NotFound is tried again"
        );
        assert!(started.elapsed() >= READ_RETRY_DELAYS.iter().sum::<Duration>());
        // The last attempt's error decides: refusals, then no file, is missing; the reverse is
        // unreadable.
        let mut attempts = 0;
        let last_missing = read_with(&path, |_| {
            attempts += 1;
            Err(if attempts <= READ_RETRY_DELAYS.len() {
                refusal()
            } else {
                not_found()
            })
        });
        assert_eq!(last_missing, Read::Missing);
        let mut attempts = 0;
        let last_refused = read_with(&path, |_| {
            attempts += 1;
            Err(if attempts <= READ_RETRY_DELAYS.len() {
                not_found()
            } else {
                refusal()
            })
        });
        assert_eq!(last_refused, Read::Unreadable);
        // A file that is not a regular one is final: never tried again.
        let mut attempts = 0;
        let not_regular = read_with(&path, |_| {
            attempts += 1;
            Err(io::Error::from(io::ErrorKind::InvalidData))
        });
        assert_eq!(not_regular, Read::Damaged);
        assert_eq!(attempts, 1, "InvalidData is final");
    }

    /// The file held as Defender or the search indexer can hold a file just written, sharing
    /// nothing, and let go about 10 ms later while the read waits, as window_state's own test holds
    /// its file: read once, the state would be unreadable.
    #[cfg(windows)]
    #[test]
    fn state_held_without_sharing_for_a_moment_is_read() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), &state(None, true, None)).unwrap();
        let path = dir.path().join(STATE_FILE);
        let held = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        assert!(fs::symlink_metadata(&path).unwrap().is_file());
        assert_eq!(
            read_bytes(&path).unwrap_err().raw_os_error(),
            Some(windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION as i32),
            "the open is refused while it is held"
        );
        let letting_go = thread::spawn(move || {
            thread::sleep(Duration::from_millis(10));
            drop(held);
        });
        let found = read(dir.path());
        letting_go.join().unwrap();
        assert_eq!(found, Read::Ok(state(None, true, None)));
    }

    /// RV-F2-2: a state file the start cannot read is not a damaged one. Another program can hold
    /// it with no read sharing, or with a byte-range lock, for longer than the read's retries: here
    /// every attempt is refused while the file holds member A's claim and A's record is live. No
    /// row may act on that, in either mode: nothing written, no record ended, no pictures taken
    /// out, nothing swept; the file is left as it was.
    #[test]
    fn an_unreadable_state_is_not_damaged_and_no_row_acts_on_it() {
        let dir = tempfile::tempdir().unwrap();
        let claimed = state(Some(owner_tag(USER_A)), true, None);
        write(dir.path(), &claimed).unwrap();
        let path = dir.path().join(STATE_FILE);
        let mut attempts = 0;
        let found = read_with(&path, |_| {
            attempts += 1;
            Err(io::Error::from(io::ErrorKind::PermissionDenied))
        });
        assert_eq!(
            attempts,
            READ_RETRY_DELAYS.len() + 1,
            "tried again, bounded"
        );
        let a_live = Holder::Member {
            tag: owner_tag(USER_A),
            live: true,
        };
        let acts: Vec<String> = [Mode::Disk, Mode::Memory]
            .into_iter()
            .map(|mode| {
                let plan = plan_start(true, found.clone(), ORIGIN, a_live.clone(), mode, id('f'));
                (mode, plan)
            })
            .filter(|(_, plan)| plan.write || plan.end_record || plan.pictures_out || plan.sweep)
            .map(|(mode, plan)| {
                format!(
                    "{mode:?}: row {}: write {}, end the record {}, pictures out {}, sweep {}",
                    plan.row, plan.write, plan.end_record, plan.pictures_out, plan.sweep
                )
            })
            .collect();
        assert!(
            found != Read::Damaged && acts.is_empty(),
            "read as {found:?}; {acts:#?}"
        );
        assert_eq!(found, Read::Unreadable);
        for mode in [Mode::Disk, Mode::Memory] {
            let plan = plan_start(true, found.clone(), ORIGIN, a_live.clone(), mode, id('f'));
            assert_eq!(
                (plan.row, plan.outcome, plan.state, plan.folder),
                (11, Outcome::Unreadable, None, None),
                "{mode:?}"
            );
        }
        assert_eq!(read(dir.path()), Read::Ok(claimed), "the file as it was");
    }

    #[test]
    fn state_write_refuses_what_this_build_does_not_write() {
        let dir = tempfile::tempdir().unwrap();
        let mut later = state(None, true, None);
        later.format = 2;
        let mut nowhere = state(None, true, None);
        nowhere.origin = String::new();
        let both = state(Some(owner_tag(USER_A)), true, Some(Notice::AccountEnded));
        for refused in [later, nowhere, both] {
            let error = write(dir.path(), &refused).unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
        }
        assert_eq!(names(dir.path()), Vec::<String>::new(), "nothing written");
    }

    #[test]
    fn state_write_replaces_links_never_their_targets() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        fs::create_dir_all(&app).unwrap();
        let target = dir.path().join("target.txt");
        let temporary_target = dir.path().join("temporary-target.txt");
        fs::write(&target, b"keep").unwrap();
        fs::write(&temporary_target, b"keep").unwrap();
        link_file(&target, &app.join(STATE_FILE));
        link_file(&temporary_target, &app.join(TEMPORARY_FILE));
        let written = state(Some(owner_tag(USER_A)), true, None);
        write(&app, &written).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"keep");
        assert_eq!(fs::read(&temporary_target).unwrap(), b"keep");
        assert!(fs::symlink_metadata(app.join(STATE_FILE))
            .unwrap()
            .is_file());
        assert_eq!(read(&app), Read::Ok(written));
        assert_eq!(names(&app), [STATE_FILE]);
    }

    #[test]
    fn state_holds_tag_only() {
        let owned = state(Some(owner_tag(USER_A)), true, None);
        let value = json_of(&owned);
        let keys: BTreeSet<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(
            keys,
            BTreeSet::from(["disk", "folder", "format", "notice", "origin", "owner"])
        );
        assert_eq!(value["format"], 1);
        assert_eq!(value["origin"], ORIGIN);
        assert!(is_lower_hex(value["folder"].as_str().unwrap(), 16));
        assert!(is_lower_hex(value["owner"].as_str().unwrap(), 32));
        assert_eq!(value["disk"], true);
        assert_eq!(value["notice"], serde_json::Value::Null);
        // The account's id is not in the file, in any form.
        let text = serde_json::to_string(&owned).unwrap();
        assert!(!text.contains(USER_A));
        assert!(!text.contains(&USER_A.replace('-', "")));
        // The notice's one value, on a folder with no owner.
        let ended = state(None, true, Some(Notice::AccountEnded));
        assert_eq!(json_of(&ended)["notice"], "accountEnded");
        assert_eq!(json_of(&ended)["owner"], serde_json::Value::Null);
    }

    // ---- the start's decision ----

    /// The record as the start may find it: unreadable, a later build's, none, or a member's
    /// (A or B), live or ended.
    fn holders() -> Vec<(&'static str, Holder)> {
        let member = |user: &str, live: bool| Holder::Member {
            tag: owner_tag(user),
            live,
        };
        vec![
            ("store error", Holder::StoreError),
            ("newer record", Holder::Newer),
            ("no record", Holder::None),
            ("A live", member(USER_A, true)),
            ("A ended", member(USER_A, false)),
            ("B live", member(USER_B, true)),
            ("B ended", member(USER_B, false)),
        ]
    }

    /// The state file as the start may find it.
    fn reads() -> Vec<(&'static str, Read)> {
        let a = || Some(owner_tag(USER_A));
        let mut other_origin = state(a(), true, None);
        other_origin.origin = "https://other.example".to_owned();
        vec![
            ("missing", Read::Missing),
            ("damaged", Read::Damaged),
            ("unreadable", Read::Unreadable),
            (
                "newer",
                Read::Newer {
                    folder: Some(id('b')),
                },
            ),
            ("newer, no folder", Read::Newer { folder: None }),
            ("another server's", Read::Ok(other_origin)),
            ("no owner", Read::Ok(state(None, false, None))),
            ("no owner, disk", Read::Ok(state(None, true, None))),
            (
                "no owner, notice",
                Read::Ok(state(None, false, Some(Notice::AccountEnded))),
            ),
            (
                "no owner, disk, notice",
                Read::Ok(state(None, true, Some(Notice::AccountEnded))),
            ),
            ("owner A", Read::Ok(state(a(), false, None))),
            ("owner A, disk", Read::Ok(state(a(), true, None))),
        ]
    }

    /// The row each state and record select, holders in `holders()`'s order.
    fn expected_rows(read: &str) -> [u8; 7] {
        match read {
            "missing" | "damaged" | "another server's" => [3, 3, 5, 5, 5, 5, 5],
            "newer" | "newer, no folder" => [2; 7],
            "unreadable" => [11; 7],
            "no owner" | "no owner, disk" | "no owner, notice" | "no owner, disk, notice" => {
                [4, 4, 6, 7, 7, 7, 7]
            }
            "owner A" | "owner A, disk" => [4, 4, 10, 8, 8, 9, 9],
            other => panic!("no rows for {other}"),
        }
    }

    /// Where the window's folder comes from.
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum Folder {
        /// The state's own folder.
        Kept,
        /// The new id given to the plan.
        New,
    }

    /// One row's effects in one mode: the folder, whether its owner and notice carry over
    /// (otherwise none), whether the state is written (`None`: only if the kept state was not yet
    /// marked `disk`), the record ended (`None`: only if there is one), the pictures taken out.
    /// Every row from 3 sweeps.
    struct Effects {
        folder: Folder,
        owner_kept: bool,
        notice_kept: bool,
        write: Option<bool>,
        end_record: Option<bool>,
        pictures_out: bool,
    }

    const fn effects(
        folder: Folder,
        owner_kept: bool,
        notice_kept: bool,
        write: Option<bool>,
        end_record: Option<bool>,
        pictures_out: bool,
    ) -> Effects {
        Effects {
            folder,
            owner_kept,
            notice_kept,
            write,
            end_record,
            pictures_out,
        }
    }

    /// Rows 3 to 10, Disk then Memory.
    fn row_effects(row: u8, mode: Mode) -> Effects {
        use Folder::{Kept, New};
        let disk = mode == Mode::Disk;
        match (row, disk) {
            (3, true) => effects(New, false, false, Some(true), Some(false), false),
            (3, false) => effects(New, false, false, Some(true), Some(false), true),
            (4, true) => effects(Kept, true, true, None, Some(false), false),
            (4, false) => effects(New, true, true, Some(true), Some(false), true),
            (5, _) => effects(New, false, false, Some(true), None, true),
            (6, true) => effects(Kept, true, true, None, Some(false), false),
            (6, false) => effects(New, true, true, Some(true), Some(false), true),
            (7, true) => effects(Kept, true, true, None, Some(true), true),
            (7, false) => effects(New, true, true, Some(true), Some(true), true),
            (8, true) => effects(Kept, true, true, None, Some(false), false),
            (8, false) => effects(New, true, true, Some(true), Some(false), true),
            (9, _) => effects(New, false, false, Some(true), Some(true), true),
            (10, _) => effects(New, false, false, Some(true), Some(false), true),
            other => panic!("no effects for {other:?}"),
        }
    }

    #[test]
    fn plan_start_table() {
        let fresh = id('f');
        let mut seen = BTreeSet::new();
        for mode in [Mode::Disk, Mode::Memory] {
            for (read_name, read) in reads() {
                let rows = expected_rows(read_name);
                for ((holder_name, holder), row) in holders().into_iter().zip(rows) {
                    let case = format!("{read_name} / {holder_name} / {mode:?}");
                    // Row 1, without the instance lock: the window uses the state's folder if it
                    // reads Ok, otherwise Tauri's default; the state in force is only this
                    // server's; nothing written, ended, taken out or deleted.
                    let unlocked = plan_start(
                        false,
                        read.clone(),
                        ORIGIN,
                        holder.clone(),
                        mode,
                        fresh.clone(),
                    );
                    let (state, folder) = match &read {
                        Read::Ok(state) => (
                            (state.origin == ORIGIN).then(|| state.clone()),
                            Some(state.folder.clone()),
                        ),
                        _ => (None, None),
                    };
                    let untouched = Plan {
                        row: 1,
                        state,
                        folder,
                        write: false,
                        end_record: false,
                        pictures_out: false,
                        sweep: false,
                        removed: false,
                        outcome: Outcome::Unlocked,
                    };
                    assert_eq!(unlocked, untouched, "{case}, unlocked");
                    seen.insert((1, mode == Mode::Disk));
                    // Rows 2 to 11, with the lock.
                    let plan = plan_start(
                        true,
                        read.clone(),
                        ORIGIN,
                        holder.clone(),
                        mode,
                        fresh.clone(),
                    );
                    assert_eq!(plan.row, row, "{case}");
                    seen.insert((row, mode == Mode::Disk));
                    let read_state = match &read {
                        Read::Ok(state) => Some(state.clone()),
                        _ => None,
                    };
                    if row == 2 {
                        let named = match &read {
                            Read::Newer { folder } => folder.clone(),
                            _ => unreachable!(),
                        };
                        let untouched = Plan {
                            row: 2,
                            state: None,
                            folder: named,
                            write: false,
                            end_record: false,
                            pictures_out: false,
                            sweep: false,
                            removed: false,
                            outcome: Outcome::Newer,
                        };
                        assert_eq!(plan, untouched, "{case}");
                        continue;
                    }
                    if row == 11 {
                        // Unreadable: nothing written, ended, taken out or deleted, and no folder
                        // of its own (RV-F2-2).
                        let untouched = Plan {
                            row: 11,
                            state: None,
                            folder: None,
                            write: false,
                            end_record: false,
                            pictures_out: false,
                            sweep: false,
                            removed: false,
                            outcome: Outcome::Unreadable,
                        };
                        assert_eq!(plan, untouched, "{case}");
                        continue;
                    }
                    let effects = row_effects(row, mode);
                    let old = read_state.as_ref();
                    let folder = match effects.folder {
                        Folder::Kept => old.unwrap().folder.clone(),
                        Folder::New => fresh.clone(),
                    };
                    let owner = if effects.owner_kept {
                        old.and_then(|s| s.owner.clone())
                    } else {
                        None
                    };
                    let notice = if effects.notice_kept {
                        old.and_then(|s| s.notice)
                    } else {
                        None
                    };
                    let expected_state = State {
                        format: FORMAT,
                        origin: ORIGIN.to_owned(),
                        folder: folder.clone(),
                        owner,
                        disk: mode == Mode::Disk,
                        notice,
                    };
                    let write = effects
                        .write
                        .unwrap_or_else(|| !old.is_some_and(|s| s.disk));
                    let end_record = effects
                        .end_record
                        .unwrap_or(matches!(holder, Holder::Member { .. }));
                    let removed =
                        mode == Mode::Memory && old.is_some_and(|s| s.owner.is_some() && s.disk);
                    let outcome = match row {
                        3 | 5 => Outcome::Reset(match read_name {
                            "missing" => Why::Missing,
                            "damaged" => Why::Damaged,
                            _ => Why::OtherOrigin,
                        }),
                        4 | 8 => Outcome::Kept,
                        6 => Outcome::Fresh,
                        7 => Outcome::SignOutFinished,
                        9 => Outcome::Condemned(Why::OtherMember),
                        10 => Outcome::Condemned(Why::NoRecord),
                        _ => unreachable!(),
                    };
                    let expected = Plan {
                        row,
                        state: Some(expected_state),
                        folder: Some(folder),
                        write,
                        end_record,
                        pictures_out: effects.pictures_out,
                        sweep: true,
                        removed,
                        outcome,
                    };
                    assert_eq!(plan, expected, "{case}");
                    assert!(plan.state.as_ref().unwrap().valid(), "{case}");
                }
            }
        }
        let every_row: BTreeSet<(u8, bool)> = (1..=11)
            .flat_map(|row| [(row, true), (row, false)])
            .collect();
        assert_eq!(seen, every_row, "rows 1 to 11, in both modes");
    }

    /// 8n's table, the Memory column (encryption-gate.md §3.1; PLAN-phase8.md 8ab): with the lock,
    /// rows 3 to 10 give a fresh folder, every one sweeps and takes the members' pictures out; rows
    /// 4 and 8 keep the owner tag and the notice carries over; `removed` is set only for a folder
    /// with an owner that a Disk start marked; the new state is never marked `disk`.
    #[test]
    fn plan_start_memory_rows() {
        let fresh = id('f');
        let mut rows = BTreeSet::new();
        for (read_name, read) in reads() {
            for (holder_name, holder) in holders() {
                let case = format!("{read_name} / {holder_name}");
                let plan = plan_start(
                    true,
                    read.clone(),
                    ORIGIN,
                    holder.clone(),
                    Mode::Memory,
                    fresh.clone(),
                );
                if plan.row < 3 || plan.row == 11 {
                    assert!(!plan.sweep && !plan.write && !plan.removed, "{case}");
                    continue;
                }
                rows.insert(plan.row);
                let old = match &read {
                    Read::Ok(state) => Some(state.clone()),
                    _ => None,
                };
                let state = plan.state.clone().unwrap();
                assert_eq!(plan.folder, Some(fresh.clone()), "{case}: a fresh folder");
                assert_eq!(state.folder, fresh, "{case}");
                assert!(!state.disk, "{case}: never marked disk");
                assert!(plan.write && plan.sweep && plan.pictures_out, "{case}");
                if matches!(plan.row, 4 | 8) {
                    let old = old.as_ref().unwrap();
                    assert_eq!(state.owner, old.owner, "{case}: the owner tag kept");
                    assert_eq!(state.notice, old.notice, "{case}: the notice carried over");
                }
                if matches!(plan.row, 3 | 5 | 9 | 10) {
                    assert_eq!((state.owner, state.notice), (None, None), "{case}");
                }
                let owned_disk = old
                    .as_ref()
                    .is_some_and(|old| old.owner.is_some() && old.disk);
                assert_eq!(plan.removed, owned_disk, "{case}: removed");
            }
        }
        assert_eq!(rows, (3..=10).collect(), "rows 3 to 10");
        // In Disk, `removed` is never set.
        for (_, read) in reads() {
            for (_, holder) in holders() {
                let plan = plan_start(
                    true,
                    read.clone(),
                    ORIGIN,
                    holder,
                    Mode::Disk,
                    fresh.clone(),
                );
                assert!(!plan.removed);
            }
        }
    }

    /// Item 6's second resolution (encryption-gate.md §2.1; PLAN-phase8.md 8ab): just before the
    /// builder, a Disk plan's folder that does not lie on a confirmed volume sends the start to
    /// Memory, planned again with the same new id: a fresh folder, and a sweep, and what the
    /// resolution gave comes back with it, for the status (RV-E-B2). A confirmed one keeps the
    /// Disk plan, and gives nothing back. Rows 1 and 2, and a Memory start, are not resolved again.
    #[test]
    fn replan_on_web_folder() {
        let fresh = id('f');
        let mut rows = BTreeSet::new();
        for (read_name, read) in reads() {
            for (holder_name, holder) in holders() {
                for locked in [true, false] {
                    let case = format!("{read_name} / {holder_name} / locked {locked}");
                    let plan = |mode| {
                        plan_start(
                            locked,
                            read.clone(),
                            ORIGIN,
                            holder.clone(),
                            mode,
                            fresh.clone(),
                        )
                    };
                    let disk = plan(Mode::Disk);
                    let mut asked = Vec::new();
                    let confirmed = plan_on_web_folder(Mode::Disk, plan, |folder| {
                        asked.push(folder.clone());
                        Ok::<(), &str>(())
                    });
                    assert_eq!(confirmed, (disk.clone(), Mode::Disk, None), "{case}");
                    let unconfirmed = plan_on_web_folder(Mode::Disk, plan, |_| Err("off on D:"));
                    if disk.sweep {
                        // Resolved once, the folder the Disk plan chose.
                        assert_eq!(asked, vec![disk.folder.clone().unwrap()], "{case}");
                        rows.insert(disk.row);
                        let memory = plan(Mode::Memory);
                        assert_eq!(
                            unconfirmed,
                            (memory.clone(), Mode::Memory, Some("off on D:")),
                            "{case}: Memory, with what the resolution gave"
                        );
                        assert_eq!(memory.folder, Some(fresh.clone()), "{case}: fresh");
                        assert!(memory.sweep && memory.pictures_out, "{case}: swept");
                        assert!(!memory.state.unwrap().disk, "{case}");
                    } else {
                        assert!(
                            asked.is_empty(),
                            "{case}: rows 1, 2 and 11 are not resolved"
                        );
                        assert_eq!(unconfirmed, (disk, Mode::Disk, None), "{case}");
                    }
                    // A Memory start is never resolved again, and never goes to Disk.
                    let memory = plan_on_web_folder(Mode::Memory, plan, |_| -> Result<(), &str> {
                        panic!("{case}: a Memory start is not resolved again")
                    });
                    assert_eq!(memory, (plan(Mode::Memory), Mode::Memory, None), "{case}");
                }
            }
        }
        assert_eq!(rows, (3..=10).collect(), "rows 3 to 10 are resolved again");
        // A kept folder (row 8) on a volume that is not confirmed: a fresh one, the old one swept.
        let a = owner_tag(USER_A);
        let member_a = Holder::Member {
            tag: a.clone(),
            live: true,
        };
        let kept = Read::Ok(state(Some(a), true, None));
        let plan = |mode| {
            plan_start(
                true,
                kept.clone(),
                ORIGIN,
                member_a.clone(),
                mode,
                fresh.clone(),
            )
        };
        assert_eq!(plan(Mode::Disk).folder, Some(id('a')));
        let (again, mode, refused) = plan_on_web_folder(Mode::Disk, plan, |folder| {
            if *folder == id('a') {
                Err(())
            } else {
                Ok(())
            }
        });
        assert_eq!((mode, refused), (Mode::Memory, Some(())));
        assert_eq!((again.row, again.folder), (8, Some(fresh)));
        assert!(again.sweep && again.removed);
    }

    #[test]
    fn plan_start_examples() {
        let a = owner_tag(USER_A);
        let member_a = Holder::Member {
            tag: a.clone(),
            live: true,
        };
        // A member's folder, kept by a Disk start: written once, to mark it used in Disk mode.
        let memory_made = state(Some(a.clone()), false, None);
        let plan = plan_start(
            true,
            Read::Ok(memory_made.clone()),
            ORIGIN,
            member_a.clone(),
            Mode::Disk,
            id('f'),
        );
        assert_eq!(plan.folder, Some(id('a')));
        assert!(plan.write);
        assert_eq!(plan.state.as_ref().map(|s| s.disk), Some(true));
        assert!(!plan.pictures_out && !plan.end_record && plan.sweep);
        // The same folder after that: nothing to write.
        let disk_used = state(Some(a.clone()), true, None);
        let plan = plan_start(
            true,
            Read::Ok(disk_used.clone()),
            ORIGIN,
            member_a.clone(),
            Mode::Disk,
            id('f'),
        );
        assert!(!plan.write);
        assert_eq!(plan.state, Some(disk_used.clone()));
        // A Memory start: a new folder for the same member, the Disk folder removed and reported.
        let plan = plan_start(
            true,
            Read::Ok(disk_used),
            ORIGIN,
            member_a,
            Mode::Memory,
            id('f'),
        );
        assert_eq!(plan.folder, Some(id('f')));
        assert_eq!(plan.state.as_ref().unwrap().owner, Some(a));
        assert!(!plan.state.as_ref().unwrap().disk);
        assert!(plan.write && plan.sweep && plan.pictures_out && plan.removed);
        assert!(!plan.end_record);
        // An ended account's notice carries over to a Memory start's new folder.
        let ended = state(None, true, Some(Notice::AccountEnded));
        let plan = plan_start(
            true,
            Read::Ok(ended),
            ORIGIN,
            Holder::None,
            Mode::Memory,
            id('f'),
        );
        assert_eq!(
            plan.state.as_ref().unwrap().notice,
            Some(Notice::AccountEnded)
        );
        assert!(
            !plan.removed,
            "a folder with no owner held no member's session"
        );
    }

    // ---- the sweep ----

    #[test]
    fn sweep_schedule() {
        let seconds: Vec<f64> = SWEEP_RETRIES.iter().map(Duration::as_secs_f64).collect();
        let mut expected = vec![0.5, 1.0, 2.0, 4.0, 8.0];
        expected.extend([15.0; 8]);
        assert_eq!(seconds, expected);
        let fifteens: Duration = SWEEP_RETRIES[5..].iter().sum();
        assert_eq!(
            fifteens,
            Duration::from_secs(120),
            "every 15 s for 2 minutes"
        );
    }

    #[test]
    fn sweep_removes_strays_and_other_folders_and_keeps_the_app_s_own() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let keep = id('a');
        let current = folder_path(app, &keep);
        fs::create_dir_all(current.join("EBWebView/Default")).unwrap();
        fs::write(current.join("EBWebView/Default/in-use"), b"x").unwrap();
        // The app's own entries, with what they hold.
        for file in [
            "instance.lock",
            "window-state.json",
            "window-state.json.tmp",
            "web-folder.json",
            "web-folder.json.tmp",
        ] {
            fs::write(app.join(file), b"x").unwrap();
        }
        fs::create_dir_all(app.join("image-cache/v1/public")).unwrap();
        fs::write(app.join("image-cache/v1/public/kept.img"), b"x").unwrap();
        // Strays: phase 7's top-level WebView2 folder, another file and folder, other web
        // folders (one a member's old folder, full) and a file among them.
        fs::create_dir_all(app.join("EBWebView/Default/Local Storage")).unwrap();
        fs::write(app.join("EBWebView/Default/Local Storage/old"), b"x").unwrap();
        fs::write(app.join("stray.txt"), b"x").unwrap();
        fs::create_dir_all(app.join("logs")).unwrap();
        for old in ['b', 'c'] {
            let folder = folder_path(app, &id(old));
            fs::create_dir_all(folder.join("EBWebView/Default/IndexedDB")).unwrap();
            fs::write(folder.join("EBWebView/Default/IndexedDB/data"), b"x").unwrap();
        }
        fs::write(app.join(WEB_ROOT).join("stray.txt"), b"x").unwrap();
        let swept = sweep(app, &keep);
        assert_eq!(
            swept,
            Swept {
                removed: 6,
                left: 0
            }
        );
        assert_eq!(names(app), {
            let mut allowed = ALLOWED.map(str::to_owned).to_vec();
            allowed.sort();
            allowed
        });
        assert_eq!(names(&app.join(WEB_ROOT)), [keep.as_str()]);
        assert_eq!(
            fs::read(current.join("EBWebView/Default/in-use")).unwrap(),
            b"x"
        );
        assert_eq!(
            fs::read(app.join("image-cache/v1/public/kept.img")).unwrap(),
            b"x"
        );
        // Nothing left: a second sweep removes nothing.
        assert_eq!(sweep(app, &keep), Swept::default());
    }

    #[test]
    fn sweep_links_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        // The sentinel, outside the app's folder: a folder with a file, and a file.
        let outside = dir.path().join("outside");
        fs::create_dir_all(outside.join("folder")).unwrap();
        fs::write(outside.join("folder/sentinel.txt"), b"keep").unwrap();
        fs::write(outside.join("sentinel.txt"), b"keep").unwrap();
        let keep = id('a');
        fs::create_dir_all(folder_path(&app, &keep)).unwrap();
        let old = folder_path(&app, &id('b'));
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("data"), b"x").unwrap();
        // Links to the sentinel: inside an old folder, in an old folder's place, and among the
        // top-level strays, to the folder and to the file.
        link_dir(&outside.join("folder"), &old.join("link"));
        link_dir(&outside.join("folder"), &folder_path(&app, &id('c')));
        link_dir(&outside.join("folder"), &app.join("EBWebView"));
        link_file(&outside.join("sentinel.txt"), &app.join("stray.txt"));
        link_file(&outside.join("sentinel.txt"), &old.join("file-link"));
        #[allow(unused_mut)]
        let mut expected = Swept {
            removed: 4,
            left: 0,
        };
        // Junctions, as `mklink /J` makes them: inside an old folder, in an old folder's place,
        // and among the top-level strays.
        #[cfg(windows)]
        {
            junction(&outside.join("folder"), &old.join("junction"));
            junction(&outside.join("folder"), &folder_path(&app, &id('d')));
            junction(&outside.join("folder"), &app.join("stray-junction"));
            expected.removed += 2;
        }
        assert_eq!(sweep(&app, &keep), expected);
        assert_eq!(names(&outside), ["folder", "sentinel.txt"]);
        assert_eq!(names(&outside.join("folder")), ["sentinel.txt"]);
        assert_eq!(
            fs::read(outside.join("folder/sentinel.txt")).unwrap(),
            b"keep"
        );
        assert_eq!(fs::read(outside.join("sentinel.txt")).unwrap(), b"keep");
        assert_eq!(names(&app), [WEB_ROOT]);
        assert_eq!(names(&app.join(WEB_ROOT)), [keep.as_str()]);
    }

    #[test]
    fn sweep_does_not_go_into_a_link_in_webview_s_place() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        fs::create_dir_all(&app).unwrap();
        let outside = dir.path().join("outside");
        fs::create_dir_all(outside.join("bbbbbbbbbbbbbbbb")).unwrap();
        fs::write(outside.join("bbbbbbbbbbbbbbbb/sentinel.txt"), b"keep").unwrap();
        link_dir(&outside, &app.join(WEB_ROOT));
        assert_eq!(sweep(&app, &id('a')), Swept::default());
        assert_eq!(names(&outside), ["bbbbbbbbbbbbbbbb"]);
        assert_eq!(
            fs::read(outside.join("bbbbbbbbbbbbbbbb/sentinel.txt")).unwrap(),
            b"keep"
        );
        assert!(fs::symlink_metadata(app.join(WEB_ROOT))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn sweep_leaves_the_top_level_of_an_app_folder_that_is_a_link() {
        // The app's folder that is itself a link, a junction or a mounted volume may lead to a
        // folder the app does not own, a drive's root say: its other entries are left, and only
        // webview\ is swept.
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        let keep = id('a');
        fs::create_dir_all(folder_path(&real, &keep)).unwrap();
        fs::write(real.join("not-the-app-s.txt"), b"keep").unwrap();
        fs::create_dir_all(real.join("not-the-app-s")).unwrap();
        #[allow(unused_mut)]
        let mut links = vec![dir.path().join("link")];
        link_dir(&real, &links[0]);
        #[cfg(windows)]
        {
            links.push(dir.path().join("junction"));
            junction(&real, &links[1]);
        }
        for app in links {
            fs::create_dir_all(folder_path(&real, &id('b'))).unwrap();
            assert_eq!(
                sweep(&app, &keep),
                Swept {
                    removed: 1,
                    left: 0
                }
            );
            assert_eq!(
                names(&real),
                ["not-the-app-s", "not-the-app-s.txt", WEB_ROOT]
            );
            assert_eq!(names(&real.join(WEB_ROOT)), [keep.as_str()]);
        }
        // The same folder reached as itself is swept whole.
        assert_eq!(
            sweep(&real, &keep),
            Swept {
                removed: 2,
                left: 0
            }
        );
        assert_eq!(names(&real), [WEB_ROOT]);
    }

    #[test]
    fn sweep_compares_names_without_case() {
        // On Windows a name in another case is the same entry: it is never taken for a stray.
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        fs::write(app.join("INSTANCE.LOCK"), b"x").unwrap();
        fs::create_dir_all(app.join("Image-Cache")).unwrap();
        let web = app.join(WEB_ROOT);
        fs::create_dir_all(web.join("AAAAAAAAAAAAAAAA")).unwrap();
        fs::write(web.join("AAAAAAAAAAAAAAAA/in-use"), b"x").unwrap();
        fs::create_dir_all(web.join("bbbbbbbbbbbbbbbb")).unwrap();
        assert_eq!(
            sweep(app, &id('a')),
            Swept {
                removed: 1,
                left: 0
            }
        );
        assert_eq!(names(app), ["INSTANCE.LOCK", "Image-Cache", WEB_ROOT]);
        assert_eq!(names(&web), ["AAAAAAAAAAAAAAAA"]);
    }

    #[test]
    fn sweep_tries_again_on_its_schedule_while_something_is_left() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let keep = id('a');
        fs::create_dir_all(folder_path(app, &keep)).unwrap();
        fs::create_dir_all(folder_path(app, &id('b'))).unwrap();
        // Refused twice, as a file still held by an exiting browser process, then removed.
        let mut waits = Vec::new();
        let mut attempts = 0;
        let swept = sweep_with(
            app,
            &keep,
            &SWEEP_RETRIES,
            |wait| waits.push(wait),
            |path, kind| {
                attempts += 1;
                if attempts <= 2 {
                    Err(io::Error::from(io::ErrorKind::PermissionDenied))
                } else {
                    remove(path, kind)
                }
            },
        );
        assert_eq!(
            swept,
            Swept {
                removed: 1,
                left: 0
            }
        );
        assert_eq!(waits, SWEEP_RETRIES[..2]);
        // Refused every time: the whole schedule, then the count of what is left.
        fs::create_dir_all(folder_path(app, &id('c'))).unwrap();
        let mut waits = Vec::new();
        let swept = sweep_with(
            app,
            &keep,
            &SWEEP_RETRIES,
            |wait| waits.push(wait),
            |_, _| Err(io::Error::from(io::ErrorKind::PermissionDenied)),
        );
        assert_eq!(
            swept,
            Swept {
                removed: 0,
                left: 1
            }
        );
        assert_eq!(waits, SWEEP_RETRIES);
        assert!(folder_path(app, &id('c')).is_dir());
    }

    /// A file held, as WebView2's exiting browser processes or Defender hold one, and let go after
    /// 1 s: the sweep removes its folder at the retry after it, on its real schedule. On Windows the
    /// file is held open sharing nothing, so that Windows refuses its deletion.
    #[cfg(windows)]
    #[test]
    fn sweep_held_file_released_after_1s() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let keep = id('a');
        fs::create_dir_all(folder_path(app, &keep)).unwrap();
        let old = folder_path(app, &id('b'));
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("held"), b"x").unwrap();
        let held = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(old.join("held"))
            .unwrap();
        assert!(fs::remove_dir_all(&old).is_err(), "Windows refuses it");
        let started = Instant::now();
        let letting_go = thread::spawn(move || {
            thread::sleep(Duration::from_secs(1));
            drop(held);
        });
        let swept = sweep(app, &keep);
        let took = started.elapsed();
        letting_go.join().unwrap();
        assert_eq!(
            swept,
            Swept {
                removed: 1,
                left: 0
            }
        );
        assert!(!old.exists());
        assert!(took >= Duration::from_secs(1), "it waited for the file");
        assert!(took < Duration::from_secs(10), "removed at the next retry");
    }

    /// The same on a system where an open file can be deleted: the removal refused for 1 s.
    #[cfg(not(windows))]
    #[test]
    fn sweep_held_file_released_after_1s() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let keep = id('a');
        fs::create_dir_all(folder_path(app, &keep)).unwrap();
        let old = folder_path(app, &id('b'));
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("held"), b"x").unwrap();
        let started = Instant::now();
        let swept = sweep_with(app, &keep, &SWEEP_RETRIES, thread::sleep, |path, kind| {
            if started.elapsed() < Duration::from_secs(1) {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            } else {
                remove(path, kind)
            }
        });
        let took = started.elapsed();
        assert_eq!(
            swept,
            Swept {
                removed: 1,
                left: 0
            }
        );
        assert!(!old.exists());
        assert!(took >= Duration::from_secs(1), "it waited for the file");
        assert!(took < Duration::from_secs(10), "removed at the next retry");
    }

    #[test]
    fn sweep_runs_on_its_own_thread_and_notes_counts_only() {
        let dir = tempfile::tempdir().unwrap();
        let keep = id('a');
        fs::create_dir_all(folder_path(dir.path(), &keep)).unwrap();
        fs::create_dir_all(folder_path(dir.path(), &id('b'))).unwrap();
        let handle = spawn_sweep(dir.path().to_path_buf(), keep).unwrap();
        assert_eq!(handle.thread().name(), Some(SWEEP_THREAD));
        assert_eq!(
            handle.join().unwrap(),
            Swept {
                removed: 1,
                left: 0
            }
        );
        assert_eq!(
            sweep_line(Swept {
                removed: 2,
                left: 1
            }),
            "[web folder] sweep: 2 removed, 1 left"
        );
    }

    // ---- a newer build's state, and the app's writers ----

    #[test]
    fn newer_state_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path();
        let newer = br#"{"format":2,"origin":"https://uniiverse.example","folder":"0123456789abcdef","owner":null,"disk":true,"notice":null,"more":{"a":1}}"#;
        write_raw(app, newer);
        for folder in ["0123456789abcdef", "fedcba9876543210"] {
            let path = app.join(WEB_ROOT).join(folder);
            fs::create_dir_all(&path).unwrap();
            fs::write(path.join("data"), b"x").unwrap();
        }
        fs::write(app.join("newer-build-file"), b"x").unwrap();
        let before = names(app);
        let read_now = read(app);
        assert_eq!(
            read_now,
            Read::Newer {
                folder: Some(FolderId::try_from("0123456789abcdef".to_owned()).unwrap())
            }
        );
        for mode in [Mode::Disk, Mode::Memory] {
            for (_, holder) in holders() {
                let plan = plan_start(true, read_now.clone(), ORIGIN, holder, mode, id('f'));
                assert_eq!(plan.outcome, Outcome::Newer);
                assert!(!plan.write && !plan.sweep && !plan.end_record && !plan.pictures_out);
                // Carried out as the start carries out any plan.
                if let (true, Some(state)) = (plan.write, &plan.state) {
                    write(app, state).unwrap();
                }
                if let (true, Some(folder)) = (plan.sweep, &plan.folder) {
                    sweep(app, folder);
                }
            }
        }
        // A writer that did not read first is refused too.
        let refused = write(app, &state(None, true, None)).unwrap_err();
        assert_ne!(refused.kind(), io::ErrorKind::InvalidInput);
        assert_eq!(fs::read(app.join(STATE_FILE)).unwrap(), newer);
        assert_eq!(names(app), before);
        assert_eq!(
            names(&app.join(WEB_ROOT)),
            ["0123456789abcdef", "fedcba9876543210"]
        );
    }

    // ---- the start (8o) ----

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum Step {
        Prepare,
        Write,
        Settle,
        EarlyCheck,
        EndRecord,
        PicturesOut,
        Sweep,
    }

    /// The start's steps as a test sees them: recorded in order, with the folder and the state
    /// they were given; `fail` makes a step fail.
    #[derive(Default)]
    struct Recorded {
        steps: Vec<Step>,
        prepared: Option<FolderId>,
        written: Option<State>,
        settled: Option<State>,
        kept: Option<FolderId>,
        fail: Vec<Step>,
    }

    impl StartSteps for Recorded {
        fn prepare(&mut self, id: &FolderId) -> io::Result<()> {
            self.steps.push(Step::Prepare);
            self.prepared = Some(id.clone());
            if self.fail.contains(&Step::Prepare) {
                return Err(io::Error::from(io::ErrorKind::PermissionDenied));
            }
            Ok(())
        }
        fn write(&mut self, state: &State) -> io::Result<()> {
            self.steps.push(Step::Write);
            self.written = Some(state.clone());
            if self.fail.contains(&Step::Write) {
                return Err(io::Error::from(io::ErrorKind::PermissionDenied));
            }
            Ok(())
        }
        fn settle(&mut self, state: &State) {
            self.steps.push(Step::Settle);
            self.settled = Some(state.clone());
        }
        fn early_check(&mut self) {
            self.steps.push(Step::EarlyCheck);
        }
        fn end_record(&mut self) -> bool {
            self.steps.push(Step::EndRecord);
            !self.fail.contains(&Step::EndRecord)
        }
        fn pictures_out(&mut self) {
            self.steps.push(Step::PicturesOut);
        }
        fn sweep(&mut self, keep: &FolderId) {
            self.steps.push(Step::Sweep);
            self.kept = Some(keep.clone());
        }
    }

    const ORDER: [Step; 7] = [
        Step::Prepare,
        Step::Write,
        Step::Settle,
        Step::EarlyCheck,
        Step::EndRecord,
        Step::PicturesOut,
        Step::Sweep,
    ];

    #[test]
    fn start_order_by_row() {
        let mut rows_seen = BTreeSet::new();
        for locked in [true, false] {
            for (read_name, read) in reads() {
                for (holder_name, holder) in holders() {
                    for mode in [Mode::Disk, Mode::Memory] {
                        let case = format!("{read_name}, {holder_name}, {mode:?}, locked {locked}");
                        let live = matches!(holder, Holder::Member { live: true, .. });
                        let plan =
                            plan_start(locked, read.clone(), ORIGIN, holder.clone(), mode, id('f'));
                        let mut effects = Recorded::default();
                        let started = carry_out(&plan, live, &mut effects);
                        rows_seen.insert(plan.row);
                        // Every step in the fixed order, each at most once.
                        let positions: Vec<usize> = effects
                            .steps
                            .iter()
                            .map(|step| ORDER.iter().position(|s| s == step).unwrap())
                            .collect();
                        assert!(
                            positions.windows(2).all(|w| w[0] < w[1]),
                            "{case}: {:?}",
                            effects.steps
                        );
                        let did = |step: Step| effects.steps.contains(&step);
                        if plan.row == 11 {
                            // Unreadable: nothing done, and the start falls back (RV-F2-2).
                            assert_eq!(started, Started::fallback(), "{case}");
                            assert!(effects.steps.is_empty(), "{case}: {:?}", effects.steps);
                            continue;
                        }
                        assert_eq!(started.folder, plan.folder, "{case}");
                        assert!(!started.fell_back && !started.end_failed, "{case}");
                        assert_eq!(started.newer, plan.row == 2, "{case}");
                        if plan.row <= 2 {
                            // Nothing written, ended, taken out or deleted.
                            assert!(effects.steps.is_empty(), "{case}: {:?}", effects.steps);
                            continue;
                        }
                        assert!(did(Step::Prepare), "{case}");
                        assert_eq!(effects.prepared, plan.folder, "{case}");
                        assert_eq!(did(Step::Write), plan.write, "{case}");
                        if plan.write {
                            assert_eq!(effects.written, plan.state, "{case}");
                        }
                        // The commands have the state, written or kept, before anything can
                        // answer: the early check's answer can change the identity (8p).
                        assert!(did(Step::Settle), "{case}");
                        assert_eq!(effects.settled, plan.state, "{case}");
                        assert_eq!(did(Step::EarlyCheck), live && plan.row == 8, "{case}");
                        assert_eq!(started.early_check, did(Step::EarlyCheck), "{case}");
                        assert_eq!(did(Step::EndRecord), plan.end_record, "{case}");
                        assert_eq!(did(Step::PicturesOut), plan.pictures_out, "{case}");
                        assert!(did(Step::Sweep), "{case}");
                        assert_eq!(effects.kept, plan.folder, "{case}");
                        // The early check never goes out for a record this start ends.
                        assert!(!(did(Step::EarlyCheck) && did(Step::EndRecord)), "{case}");
                    }
                }
            }
        }
        assert_eq!(rows_seen, (1..=11).collect(), "rows 1 to 11");
    }

    #[test]
    fn start_falls_back_with_nothing_done() {
        let a = owner_tag(USER_A);
        let member_b = Holder::Member {
            tag: owner_tag(USER_B),
            live: true,
        };
        // Row 9 in Disk mode: a write, an end, the pictures out and a sweep, if all goes well.
        let plan = plan_start(
            true,
            Read::Ok(state(Some(a), true, None)),
            ORIGIN,
            member_b,
            Mode::Disk,
            id('f'),
        );
        assert_eq!(plan.row, 9);
        for (failing, steps) in [
            (Step::Prepare, vec![Step::Prepare]),
            (Step::Write, vec![Step::Prepare, Step::Write]),
        ] {
            let mut effects = Recorded {
                fail: vec![failing],
                ..Recorded::default()
            };
            let started = carry_out(&plan, true, &mut effects);
            assert_eq!(effects.steps, steps, "{failing:?}");
            assert_eq!(started, Started::fallback());
            assert!(started.folder.is_none() && started.unchecked());
        }
        // A kept folder (row 8 in Disk mode, nothing to write) that cannot be made ready.
        let member_a = Holder::Member {
            tag: owner_tag(USER_A),
            live: true,
        };
        let kept = plan_start(
            true,
            Read::Ok(state(Some(owner_tag(USER_A)), true, None)),
            ORIGIN,
            member_a,
            Mode::Disk,
            id('f'),
        );
        assert_eq!((kept.row, kept.write), (8, false));
        let mut effects = Recorded {
            fail: vec![Step::Prepare],
            ..Recorded::default()
        };
        assert_eq!(carry_out(&kept, true, &mut effects), Started::fallback());
        assert_eq!(
            effects.steps,
            [Step::Prepare],
            "no settling, no early check either"
        );
    }

    #[test]
    fn start_reports_a_record_it_could_not_end() {
        for (read, holder, row) in [
            (
                Read::Missing,
                Holder::Member {
                    tag: owner_tag(USER_A),
                    live: true,
                },
                5,
            ),
            (
                Read::Ok(state(None, true, None)),
                Holder::Member {
                    tag: owner_tag(USER_A),
                    live: false,
                },
                7,
            ),
            (
                Read::Ok(state(Some(owner_tag(USER_A)), true, None)),
                Holder::Member {
                    tag: owner_tag(USER_B),
                    live: true,
                },
                9,
            ),
        ] {
            let plan = plan_start(true, read, ORIGIN, holder, Mode::Disk, id('f'));
            assert_eq!(plan.row, row);
            let mut effects = Recorded {
                fail: vec![Step::EndRecord],
                ..Recorded::default()
            };
            let started = carry_out(&plan, true, &mut effects);
            assert!(started.end_failed && started.unchecked(), "row {row}");
            assert!(!started.fell_back, "row {row}");
            // The rest goes on: the pictures out and the sweep.
            assert!(
                effects
                    .steps
                    .ends_with(&[Step::EndRecord, Step::PicturesOut, Step::Sweep]),
                "row {row}: {:?}",
                effects.steps
            );
            assert_eq!(started.folder, plan.folder);
        }
    }

    #[test]
    fn start_write_tries_again_then_gives_up() {
        let mut waits = Vec::new();
        let mut attempts = 0;
        let written = retry_write(
            || {
                attempts += 1;
                if attempts < 3 {
                    Err(io::Error::from(io::ErrorKind::PermissionDenied))
                } else {
                    Ok(())
                }
            },
            &START_WRITE_RETRY_DELAYS,
            |wait| waits.push(wait),
        );
        assert!(written.is_ok());
        assert_eq!(waits, START_WRITE_RETRY_DELAYS[..2]);
        let mut waits = Vec::new();
        let mut attempts = 0;
        let failed = retry_write(
            || {
                attempts += 1;
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            },
            &START_WRITE_RETRY_DELAYS,
            |wait| waits.push(wait),
        );
        assert_eq!(failed.unwrap_err().kind(), io::ErrorKind::PermissionDenied);
        assert_eq!(attempts, START_WRITE_RETRY_DELAYS.len() + 1);
        assert_eq!(waits, START_WRITE_RETRY_DELAYS);
        assert!(START_WRITE_RETRY_DELAYS.iter().sum::<Duration>() <= Duration::from_millis(310));
        // A refusal of the state or of what is in place is final.
        for kind in [io::ErrorKind::AlreadyExists, io::ErrorKind::InvalidInput] {
            let mut attempts = 0;
            let refused = retry_write(
                || {
                    attempts += 1;
                    Err(io::Error::from(kind))
                },
                &START_WRITE_RETRY_DELAYS,
                |_| panic!("no wait"),
            );
            assert_eq!(refused.unwrap_err().kind(), kind);
            assert_eq!(attempts, 1);
        }
        // The real write: a newer build's state is refused at once, and left as it was.
        let dir = tempfile::tempdir().unwrap();
        let newer = br#"{"format":2,"folder":"bbbbbbbbbbbbbbbb"}"#;
        write_raw(dir.path(), newer);
        let refused = write_at_start(dir.path(), &state(None, true, None));
        assert_eq!(refused.unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(dir.path().join(STATE_FILE)).unwrap(), newer);
        let fresh = tempfile::tempdir().unwrap();
        write_at_start(fresh.path(), &state(None, true, None)).unwrap();
        assert_eq!(read(fresh.path()), Read::Ok(state(None, true, None)));
    }

    #[test]
    fn prepare_makes_webview_a_real_folder_and_never_follows_a_link() {
        // Nothing there yet: `webview` and the folder are made.
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        fs::create_dir(&app).unwrap();
        prepare(&app, &id('a')).unwrap();
        assert!(fs::symlink_metadata(folder_path(&app, &id('a')))
            .unwrap()
            .is_dir());
        // A kept folder's contents stay.
        fs::write(folder_path(&app, &id('a')).join("kept"), b"x").unwrap();
        prepare(&app, &id('a')).unwrap();
        assert!(folder_path(&app, &id('a')).join("kept").exists());
        // `webview` a link to a folder elsewhere: the link goes, never its target.
        let elsewhere = dir.path().join("elsewhere");
        fs::create_dir_all(elsewhere.join("aaaaaaaaaaaaaaaa")).unwrap();
        fs::write(elsewhere.join("aaaaaaaaaaaaaaaa").join("theirs"), b"x").unwrap();
        let linked = dir.path().join("linked");
        fs::create_dir(&linked).unwrap();
        link_dir(&elsewhere, &linked.join(WEB_ROOT));
        prepare(&linked, &id('a')).unwrap();
        let web_root = fs::symlink_metadata(linked.join(WEB_ROOT)).unwrap();
        assert!(web_root.is_dir() && !web_root.file_type().is_symlink());
        assert!(folder_path(&linked, &id('a')).is_dir());
        assert!(!folder_path(&linked, &id('a')).join("theirs").exists());
        assert!(
            elsewhere.join("aaaaaaaaaaaaaaaa").join("theirs").exists(),
            "the target is never touched"
        );
        // `webview` a file: replaced by a folder.
        let filed = dir.path().join("filed");
        fs::create_dir(&filed).unwrap();
        fs::write(filed.join(WEB_ROOT), b"a file").unwrap();
        prepare(&filed, &id('a')).unwrap();
        assert!(folder_path(&filed, &id('a')).is_dir());
        // The folder itself a link or a file: refused, and left as it is.
        let kept_link = dir.path().join("kept-link");
        fs::create_dir_all(kept_link.join(WEB_ROOT)).unwrap();
        link_dir(&elsewhere, &folder_path(&kept_link, &id('a')));
        let refused = prepare(&kept_link, &id('a')).unwrap_err();
        assert_eq!(refused.kind(), io::ErrorKind::InvalidData);
        assert!(fs::symlink_metadata(folder_path(&kept_link, &id('a')))
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(elsewhere.join("aaaaaaaaaaaaaaaa").join("theirs").exists());
        let kept_file = dir.path().join("kept-file");
        fs::create_dir_all(kept_file.join(WEB_ROOT)).unwrap();
        fs::write(folder_path(&kept_file, &id('a')), b"a file").unwrap();
        assert_eq!(
            prepare(&kept_file, &id('a')).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert!(folder_path(&kept_file, &id('a')).is_file());
    }

    #[cfg(windows)]
    #[test]
    fn prepare_removes_a_junction_in_webview_s_place_as_itself() {
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = dir.path().join("elsewhere");
        fs::create_dir_all(elsewhere.join("aaaaaaaaaaaaaaaa")).unwrap();
        fs::write(elsewhere.join("aaaaaaaaaaaaaaaa").join("theirs"), b"x").unwrap();
        let app = dir.path().join("app");
        fs::create_dir(&app).unwrap();
        junction(&elsewhere, &app.join(WEB_ROOT));
        prepare(&app, &id('a')).unwrap();
        let web_root = fs::symlink_metadata(app.join(WEB_ROOT)).unwrap();
        assert!(web_root.is_dir() && !web_root.file_type().is_symlink());
        assert!(elsewhere.join("aaaaaaaaaaaaaaaa").join("theirs").exists());
        // A junction in the folder's place is refused and kept.
        let kept = dir.path().join("kept");
        fs::create_dir_all(kept.join(WEB_ROOT)).unwrap();
        junction(&elsewhere, &folder_path(&kept, &id('a')));
        assert_eq!(
            prepare(&kept, &id('a')).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert!(fs::symlink_metadata(folder_path(&kept, &id('a')))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn data_folder_compare() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        prepare(&app, &id('a')).unwrap();
        prepare(&app, &id('b')).unwrap();
        let chosen = folder_path(&app, &id('a'));
        let text = chosen.to_string_lossy().into_owned();
        // The same folder, written another way.
        assert_eq!(compare_folders(&chosen, &chosen), FolderState::Own);
        let separator = std::path::MAIN_SEPARATOR;
        assert_eq!(
            compare_folders(&chosen, Path::new(&format!("{text}{separator}"))),
            FolderState::Own,
            "a trailing separator"
        );
        let roundabout = app
            .join(WEB_ROOT)
            .join(id('b').as_str())
            .join("..")
            .join(id('a').as_str());
        assert_eq!(compare_folders(&chosen, &roundabout), FolderState::Own);
        // Another folder.
        assert_eq!(
            compare_folders(&chosen, &folder_path(&app, &id('b'))),
            FolderState::Elsewhere
        );
        assert_eq!(compare_folders(&chosen, dir.path()), FolderState::Elsewhere);
        // A path that does not resolve.
        assert_eq!(
            compare_folders(&chosen, &app.join("missing")),
            FolderState::Unknown
        );
        assert_eq!(
            compare_folders(&app.join("missing"), &chosen),
            FolderState::Unknown
        );
        // The chosen folder a link, even to the folder WebView2 uses: elsewhere.
        let linked = app.join(WEB_ROOT).join("cccccccccccccccc");
        link_dir(&chosen, &linked);
        assert_eq!(compare_folders(&linked, &chosen), FolderState::Elsewhere);
        assert_eq!(compare_folders(&linked, &linked), FolderState::Elsewhere);
        // WebView2 given a path through a link that leads to the chosen folder: its own.
        assert_eq!(compare_folders(&chosen, &linked), FolderState::Own);
        #[cfg(windows)]
        {
            // Letter case, and the verbatim prefix.
            assert_eq!(
                compare_folders(&chosen, Path::new(&text.to_uppercase())),
                FolderState::Own,
                "upper case"
            );
            assert_eq!(
                compare_folders(&chosen, Path::new(&text.to_lowercase())),
                FolderState::Own,
                "lower case"
            );
            let verbatim = fs::canonicalize(&chosen).unwrap();
            assert!(verbatim.to_string_lossy().starts_with(r"\\?\"));
            assert_eq!(
                compare_folders(&chosen, &verbatim),
                FolderState::Own,
                r"\\?\"
            );
            assert_eq!(
                compare_folders(&verbatim, &chosen),
                FolderState::Own,
                r"\\?\ chosen"
            );
            let slashes = text.replace('\\', "/");
            assert_eq!(
                compare_folders(&chosen, Path::new(&slashes)),
                FolderState::Own,
                "forward slashes"
            );
            // A junction in the chosen folder's place.
            let joined = app.join(WEB_ROOT).join("dddddddddddddddd");
            junction(&chosen, &joined);
            assert_eq!(compare_folders(&joined, &chosen), FolderState::Elsewhere);
        }
    }

    #[test]
    fn crash_reports_inside_the_folder_or_not() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("folder");
        fs::create_dir(&folder).unwrap();
        let reports = folder.join("EBWebView").join("Crashpad").join("reports");
        assert_eq!(lies_inside(&reports, &folder), Some(true), "not made yet");
        fs::create_dir_all(&reports).unwrap();
        assert_eq!(lies_inside(&reports, &folder), Some(true));
        assert_eq!(
            lies_inside(&dir.path().join("other").join("reports"), &folder),
            Some(false)
        );
        assert_eq!(
            lies_inside(&folder, &folder),
            Some(false),
            "the folder itself"
        );
        assert_eq!(lies_inside(&reports, &dir.path().join("missing")), None);
    }

    #[test]
    fn start_and_check_notes_hold_no_path() {
        let dir = tempfile::tempdir().unwrap();
        let plan = plan_start(
            true,
            Read::Ok(state(Some(owner_tag(USER_A)), true, None)),
            ORIGIN,
            Holder::Member {
                tag: owner_tag(USER_B),
                live: true,
            },
            Mode::Memory,
            id('f'),
        );
        let mut effects = Recorded {
            fail: vec![Step::EndRecord],
            ..Recorded::default()
        };
        let started = carry_out(&plan, true, &mut effects);
        let line = start_line(&plan, &started);
        assert_eq!(
            line,
            "[web folder] start: row 9, condemned (another member); a folder used in Disk mode \
             removed; the record could not be ended"
        );
        let fallback = start_line(&plan, &Started::fallback());
        assert!(
            fallback.ends_with("fell back to the default folder"),
            "{fallback}"
        );
        // Row 11 (RV-F2-2): the start falls back, having done nothing.
        let unread = plan_start(
            true,
            Read::Unreadable,
            ORIGIN,
            Holder::None,
            Mode::Disk,
            id('f'),
        );
        let unread_started = carry_out(&unread, false, &mut Recorded::default());
        let unread = start_line(&unread, &unread_started);
        assert_eq!(
            unread,
            "[web folder] start: row 11, unreadable; fell back to the default folder"
        );
        assert_eq!(
            check_line(FolderState::Elsewhere, Some(true)),
            "[web folder] folder check: elsewhere; crash reports inside the folder: yes"
        );
        assert_eq!(
            check_line(FolderState::Unknown, None),
            "[web folder] folder check: unknown; crash reports inside the folder: unknown"
        );
        for line in [
            line,
            fallback,
            unread,
            check_line(FolderState::Own, Some(false)),
        ] {
            for secret in [
                ORIGIN,
                id('a').as_str(),
                id('f').as_str(),
                owner_tag(USER_A).as_str(),
                USER_A,
                &dir.path().to_string_lossy(),
            ] {
                assert!(!line.contains(secret), "{line}");
            }
            assert!(!line.contains('/') && !line.contains('\\'), "{line}");
        }
    }

    #[tokio::test]
    async fn folder_check_waits_for_its_result() {
        // None in time: unknown, after the limit.
        let check = FolderCheck::default();
        let started = Instant::now();
        assert_eq!(
            check.wait(Duration::from_millis(50)).await,
            FolderState::Unknown
        );
        assert!(started.elapsed() >= Duration::from_millis(50));
        assert_eq!(check.get(), None, "a wait sets nothing");
        // Set while it waits: the waiter wakes at once.
        let check = std::sync::Arc::new(FolderCheck::default());
        let setter = {
            let check = check.clone();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(20)).await;
                check.set(FolderState::Elsewhere)
            })
        };
        let started = Instant::now();
        assert_eq!(
            check.wait(Duration::from_secs(5)).await,
            FolderState::Elsewhere
        );
        assert!(started.elapsed() < Duration::from_secs(4));
        assert!(setter.await.unwrap());
        // The first result stays.
        assert!(!check.set(FolderState::Own));
        assert_eq!(check.wait(Duration::ZERO).await, FolderState::Elsewhere);
        let own = FolderCheck::default();
        assert!(own.set(FolderState::Own));
        assert_eq!(own.wait(Duration::ZERO).await, FolderState::Own);
    }

    #[test]
    fn app_folder_writers_pinned() {
        // The list itself: a change to it raises FORMAT, so it is pinned here.
        assert_eq!(FORMAT, 1);
        assert_eq!(
            ALLOWED,
            [
                "instance.lock",
                "window-state.json",
                "window-state.json.tmp",
                "web-folder.json",
                "web-folder.json.tmp",
                "webview",
                "image-cache",
            ]
        );
        // Every call in src/ that resolves a folder inside the app's local data folder on
        // Windows: the local data folder itself, the cache folder (dirs' cache folder there is the
        // local data folder) and the log folder (<local data folder>\logs). Comment lines aside.
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut calls: BTreeMap<(String, &str), usize> = BTreeMap::new();
        let mut stack = vec![src.clone()];
        while let Some(dir) = stack.pop() {
            for entry in fs::read_dir(&dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    stack.push(path);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    let file = path
                        .strip_prefix(&src)
                        .unwrap()
                        .to_string_lossy()
                        .replace('\\', "/");
                    let source = fs::read_to_string(&path).unwrap();
                    for line in source.lines() {
                        if line.trim_start().starts_with("//") {
                            continue;
                        }
                        for accessor in ["app_local_data_dir", "app_cache_dir", "app_log_dir"] {
                            let count = line.matches(&format!(".{accessor}()")).count();
                            if count > 0 {
                                *calls.entry((file.clone(), accessor)).or_default() += count;
                            }
                        }
                    }
                }
            }
        }
        // Each call, and the writers its folder is handed to. A new call fails here until the
        // names its writers put at the folder's top level are in ALLOWED.
        let pinned: BTreeMap<(String, &str), usize> = [
            // The image scheme's and the sign-in commands' cache folder: the image store.
            (("commands.rs", "app_cache_dir"), 1),
            (("lib.rs", "app_cache_dir"), 1),
            // window::setup's folder: the instance lock, the window's state and the web folders.
            (("window.rs", "app_local_data_dir"), 1),
        ]
        .into_iter()
        .map(|((file, accessor), count)| ((file.to_owned(), accessor), count))
        .collect();
        assert_eq!(calls, pinned);
        let written = [
            crate::instance::LOCK_FILE,
            crate::window_state::STATE_FILE,
            crate::window_state::TEMPORARY_FILE,
            STATE_FILE,
            TEMPORARY_FILE,
            WEB_ROOT,
            crate::images::store::FOLDER,
        ];
        assert_eq!(written, ALLOWED, "each writer's name, and nothing else");
    }
}
