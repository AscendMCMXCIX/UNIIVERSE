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
use std::thread::{self, JoinHandle};
use std::time::Duration;

use ring::digest::{Context, SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Deserializer, Serialize};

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
/// as `window_state::read` waits: 37 ms at most. On Windows Defender or the search indexer can hold
/// a file just written, as at a start right after a sign-out's restart. And the file can be read
/// while a write replaces it: by a process that runs without the identity lock (`instance` lets
/// one through when the lock cannot be taken) beside the instance that writes, by the native
/// check, and by a restart's new process while the old one still writes. On Windows a rename
/// over the file can leave its name with no file for a moment (window_state's race test met
/// NotFound in about 1 read in 40 while another thread renamed), and a NotFound that passes must
/// never read as a first start, which would condemn or sweep the folder in use.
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
    /// A file this build cannot read: not a regular file, over `MAX_BYTES`, not a valid state, or
    /// unreadable after the retries.
    Damaged,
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
/// missing, any other as damaged.
pub fn read(app_folder: &Path) -> Read {
    read_with(&app_folder.join(STATE_FILE), read_bytes)
}

/// `read`'s work on the file at `path`, with `attempt` as its step that reads the file (tests make
/// it fail). A file that is not a regular one (`InvalidData`) is final; any other error, NotFound
/// included, is tried again after each of `READ_RETRY_DELAYS`, and the last one decides.
fn read_with(path: &Path, mut attempt: impl FnMut(&Path) -> io::Result<Vec<u8>>) -> Read {
    let mut delays = READ_RETRY_DELAYS.iter();
    loop {
        match attempt(path) {
            Ok(bytes) => return parse(&bytes),
            Err(error) if error.kind() == io::ErrorKind::InvalidData => return Read::Damaged,
            Err(error) => match delays.next() {
                Some(delay) => thread::sleep(*delay),
                None if error.kind() == io::ErrorKind::NotFound => return Read::Missing,
                None => return Read::Damaged,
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
/// the drive's protection is confirmed (Disk), otherwise in memory only (Memory).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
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
}

/// The start's plan, carried out in this order: write `state` when `write` is set; end the record
/// when `end_record` is set; take the members' pictures out when `pictures_out` is set; start the
/// sweep, keeping `folder`, when `sweep` is set; then build the window on `folder`.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Plan {
    /// The row that matched (1 to 10).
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

/// The start's decision (pure): the first matching row of ten wins. `locked` is whether this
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
    // Rows 1 and 2: nothing written, ended, taken out or deleted.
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
        assert_eq!(raced, Read::Ok(state(None, true, None)), "found at the last attempt");
        assert_eq!(attempts, READ_RETRY_DELAYS.len() + 1);
        let mut attempts = 0;
        let refused = read_with(&path, |_| {
            attempts += 1;
            Err(refusal())
        });
        assert_eq!(refused, Read::Damaged);
        assert_eq!(attempts, READ_RETRY_DELAYS.len() + 1, "bounded");
        // No file at every attempt: missing, after the same bounded waits.
        let mut attempts = 0;
        let started = Instant::now();
        let missing = read_with(&path, |_| {
            attempts += 1;
            Err(not_found())
        });
        assert_eq!(missing, Read::Missing);
        assert_eq!(attempts, READ_RETRY_DELAYS.len() + 1, "NotFound is tried again");
        assert!(started.elapsed() >= READ_RETRY_DELAYS.iter().sum::<Duration>());
        // The last attempt's error decides: refusals, then no file, is missing; the reverse is
        // damaged.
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
        assert_eq!(last_refused, Read::Damaged);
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
    /// its file: read once, the state would be damaged.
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
                    // Rows 2 to 10, with the lock.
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
        let every_row: BTreeSet<(u8, bool)> = (1..=10)
            .flat_map(|row| [(row, true), (row, false)])
            .collect();
        assert_eq!(seen, every_row, "rows 1 to 10, in both modes");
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
