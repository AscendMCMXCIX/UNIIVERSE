//! The disk cache, in `image-cache/` under the app's cache folder: on Windows
//! %LOCALAPPDATA%\app.uniiverse.desktop\image-cache, beside WebView2's own folder; on Linux
//! $XDG_CACHE_HOME/app.uniiverse.desktop/image-cache. Nothing outside `image-cache/` is ever
//! read, written or deleted, and no link is followed inside it.
//!
//! Layout:
//!   - v1/public/<key>.img: Data Dragon's images and the team's branding;
//!   - v1/private/<session key>/<key>.img: members' pictures, one folder per session, named after
//!     a hash of its token (computed in server.rs from 7q, so the token never leaves it);
//!   - tmp/: entries being written; trash/: folders being deleted.
//!
//! An entry is a 25-byte header ("UNIIMG01", the type's byte, fetched_at and the body's length,
//! both u64 little-endian) and the body. A damaged entry is a miss, and is deleted. Public lineup
//! pictures are never written. When the folder cannot be created or written, images pass through
//! and nothing is kept.

use std::fs::{self, FileType, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError, TryLockError};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use ring::digest::{Context, SHA256};
use url::Url;

use super::check::{self, Kind};
use super::{Limits, Partition, Source, Target};

/// The store's folder inside the app's cache folder.
pub const FOLDER: &str = "image-cache";
const LAYOUT: &str = "v1";
const PUBLIC: &str = "public";
const PRIVATE: &str = "private";
const TMP: &str = "tmp";
const TRASH: &str = "trash";
const EXTENSION: &str = ".img";

/// An entry's first bytes.
pub const MAGIC: &[u8; 8] = b"UNIIMG01";
/// An entry's header length: the magic, the type's byte, fetched_at and the body's length.
pub const HEADER: usize = 25;
/// An entry's key: this many hexadecimal characters of a SHA-256.
pub const KEY_CHARS: usize = 40;
/// A session's folder name: this many hexadecimal characters of a SHA-256.
pub const SESSION_CHARS: usize = 32;
/// A hit on an entry last used longer ago marks it used now, so eviction follows use.
const TOUCH_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

/// A number for each temporary name this process makes, so no two collide.
static COUNTER: AtomicU64 = AtomicU64::new(0);

fn next() -> u64 {
    COUNTER.fetch_add(1, Ordering::Relaxed)
}

/// The first `chars` hexadecimal characters of SHA-256 over `parts`, joined by NUL bytes. An
/// entry's key is digest_hex([source name, upstream address], 40); a session's folder is
/// digest_hex(["uniiverse-image-session", token], 32).
pub fn digest_hex(parts: &[&[u8]], chars: usize) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut context = Context::new(&SHA256);
    for (i, part) in parts.iter().enumerate() {
        if i > 0 {
            context.update(&[0]);
        }
        context.update(part);
    }
    let mut hex = String::with_capacity(64);
    for byte in context.finish().as_ref() {
        hex.push(char::from(HEX[usize::from(byte >> 4)]));
        hex.push(char::from(HEX[usize::from(byte & 0x0f)]));
    }
    hex.truncate(chars);
    hex
}

fn is_hex(value: &str, chars: usize) -> bool {
    value.len() == chars
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// An entry's name on disk.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Key(String);

impl Key {
    /// The key of the image fetched from `upstream` for `source`: it differs by source, origin,
    /// path and query.
    pub fn of(source: Source, upstream: &Url) -> Key {
        Key(digest_hex(
            &[source.name().as_bytes(), upstream.as_str().as_bytes()],
            KEY_CHARS,
        ))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    fn file_name(&self) -> String {
        format!("{}{EXTENSION}", self.0)
    }
}

/// An image as kept on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub kind: Kind,
    /// When it was fetched, in seconds since 1970.
    pub fetched_at: u64,
    pub body: Vec<u8>,
}

impl Entry {
    pub fn header(&self) -> [u8; HEADER] {
        let mut header = [0; HEADER];
        header[..8].copy_from_slice(MAGIC);
        header[8] = self.kind.byte();
        header[9..17].copy_from_slice(&self.fetched_at.to_le_bytes());
        header[17..].copy_from_slice(&(self.body.len() as u64).to_le_bytes());
        header
    }

    /// The entry in a file's bytes, if its header is sound and its length is the body's.
    pub fn decode(bytes: &[u8]) -> Option<Entry> {
        let header = bytes.get(..HEADER)?;
        if &header[..8] != MAGIC {
            return None;
        }
        let kind = Kind::from_byte(header[8])?;
        let fetched_at = u64::from_le_bytes(header[9..17].try_into().ok()?);
        let length = u64::from_le_bytes(header[17..].try_into().ok()?);
        let body = &bytes[HEADER..];
        (body.len() as u64 == length).then(|| Entry {
            kind,
            fetched_at,
            body: body.to_vec(),
        })
    }

    /// Whether the entry may be answered without fetching again: a versioned one always; an
    /// unversioned one until `refresh_age` after it was fetched (one dated in the future is
    /// fetched again).
    pub fn fresh(&self, target: &Target, now: u64, limits: &Limits) -> bool {
        target.versioned()
            || (self.fetched_at <= now && now - self.fetched_at < limits.refresh_age.as_secs())
    }

    fn file_len(&self) -> u64 {
        (HEADER + self.body.len()) as u64
    }
}

/// What a member picture's fetch noted as it began: the session it is for, and the partition's
/// generation then.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ticket {
    session: String,
    generation: u64,
}

impl Ticket {
    pub fn session(&self) -> &str {
        &self.session
    }
}

/// Whether a sign-in, a sign-out or a refusal of its session came since `ticket` was taken.
fn outdated(partition: &Partition, ticket: &Ticket) -> bool {
    partition.generation != ticket.generation
        || partition.refused.as_deref() == Some(ticket.session.as_str())
}

/// What became of a write.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Written {
    Stored,
    /// Public lineup pictures (and CommunityDragon's files) are never kept.
    NotKept,
    /// A member picture with no ticket, or whose session was signed out of, replaced by another
    /// sign-in or refused since its fetch began.
    Dropped,
    /// The store has no usable folder.
    PassThrough,
    /// The disk refused.
    Failed,
}

/// A file found by eviction.
struct Found {
    path: PathBuf,
    used: SystemTime,
    len: u64,
}

pub struct Store {
    /// The `image-cache` folder; None when it could not be created or written.
    root: Option<PathBuf>,
    limits: Limits,
    /// One lock for a member picture's write and for the moves into trash: a write either lands
    /// before a sign-in or sign-out moves its folder, or is dropped.
    partition: Mutex<Partition>,
    /// The bytes of the entries on disk, counted at first use and kept up to date.
    total: Mutex<u64>,
    /// Held while an eviction runs, so only one does.
    evicting: Mutex<()>,
}

impl Store {
    /// Opens the store in `cache_dir`'s `image-cache` folder, running the first-use scan: the
    /// folders are made, tmp and trash emptied, every name the store does not use removed, the
    /// folder's writability tried, and the total counted (and evicted down if it is over the cap).
    /// A missing or relative `cache_dir`, or a folder that cannot be made or written: the store
    /// passes images through.
    pub fn open(cache_dir: Option<PathBuf>, limits: Limits) -> Store {
        let prepared = cache_dir
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(FOLDER))
            .and_then(|root| prepare(&root).ok().map(|total| (root, total)));
        let (root, total) = match prepared {
            Some((root, total)) => (Some(root), total),
            None => (None, 0),
        };
        let store = Store {
            root,
            limits,
            partition: Mutex::default(),
            total: Mutex::new(total),
            evicting: Mutex::new(()),
        };
        store.evict_if_needed();
        store
    }

    /// False when the store passes images through.
    pub fn usable(&self) -> bool {
        self.root.is_some()
    }

    fn partition(&self) -> MutexGuard<'_, Partition> {
        self.partition
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn total(&self) -> MutexGuard<'_, u64> {
        self.total.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A member picture's fetch notes the partition as it begins. None when the session was
    /// refused, or `session` is not a session key: the request goes no further.
    pub fn ticket(&self, session: &str) -> Option<Ticket> {
        if !is_hex(session, SESSION_CHARS) {
            return None;
        }
        let partition = self.partition();
        (partition.refused.as_deref() != Some(session)).then(|| Ticket {
            session: session.to_owned(),
            generation: partition.generation,
        })
    }

    /// The server answered a picture of `session` with 401: no more requests for that session,
    /// and its folder is not served. The token is not touched.
    pub fn refuse(&self, session: &str) {
        self.partition().refused = Some(session.to_owned());
    }

    /// After a sign-in: a new generation, nothing refused, and every other session's folder moved
    /// into trash (emptied by `empty_trash`, in the background).
    pub fn signed_in(&self, session: &str) {
        let mut partition = self.partition();
        partition.generation += 1;
        partition.refused = None;
        self.trash_others(session);
    }

    /// After a sign-out: a new generation, nothing refused, and every session's folder moved into
    /// trash.
    pub fn signed_out(&self) {
        let mut partition = self.partition();
        partition.generation += 1;
        partition.refused = None;
        self.trash_all();
    }

    fn trash_others(&self, keep: &str) {
        self.trash(Some(keep));
    }

    fn trash_all(&self) {
        self.trash(None);
    }

    /// Moves the private folders, but `keep`, into trash; one that cannot be moved is deleted
    /// where it is. Called with the partition's lock held.
    fn trash(&self, keep: Option<&str>) {
        let Some(root) = &self.root else { return };
        let Ok(folders) = fs::read_dir(root.join(LAYOUT).join(PRIVATE)) else {
            return;
        };
        let mut moved = 0;
        for folder in folders.flatten() {
            let name = folder.file_name();
            if keep.is_some_and(|keep| name == keep) {
                continue;
            }
            let path = folder.path();
            let len = size(&path);
            let to = root
                .join(TRASH)
                .join(format!("{}.{}", name.to_string_lossy(), next()));
            let gone = fs::rename(&path, &to).is_ok()
                || folder
                    .file_type()
                    .is_ok_and(|kind| remove(&path, kind).is_ok());
            if gone {
                moved += len;
            }
        }
        self.subtract(moved);
    }

    /// Deletes what is in trash.
    pub fn empty_trash(&self) {
        if let Some(root) = &self.root {
            let _ = retain(&root.join(TRASH), |_, _| false);
        }
    }

    /// The folder `target`'s entries are kept in, with `ticket` for a member's picture. None when
    /// the target is never kept, the store passes through, or the picture has no ticket.
    fn folder(&self, target: &Target, ticket: Option<&Ticket>) -> Option<PathBuf> {
        let layout = self.root.as_ref()?.join(LAYOUT);
        match target.source() {
            Source::DataDragon | Source::Branding => Some(layout.join(PUBLIC)),
            Source::Member => Some(layout.join(PRIVATE).join(&ticket?.session)),
            Source::Public | Source::CommunityDragon => None,
        }
    }

    /// The entry for `target` at `key`, if one is on disk and sound. A member's picture is read
    /// only from its ticket's session folder, and not at all once that session is refused.
    pub fn read(&self, target: &Target, key: &Key, ticket: Option<&Ticket>) -> Option<Entry> {
        if let Some(ticket) = ticket.filter(|_| target.source() == Source::Member) {
            if self.partition().refused.as_deref() == Some(ticket.session.as_str()) {
                return None;
            }
        }
        let path = self.folder(target, ticket)?.join(key.file_name());
        let entry = self.read_entry(&path, target.svg_allowed())?;
        touch(&path);
        Some(entry)
    }

    /// A sound entry at `path`. A damaged one (not a file, too long, a bad header, a length that
    /// is not the body's, a body that is not its type's image) is deleted; one the disk will not
    /// read now is only a miss.
    fn read_entry(&self, path: &Path, svg: bool) -> Option<Entry> {
        let meta = fs::symlink_metadata(path).ok()?;
        let entry = if meta.is_file() && meta.len() <= (HEADER + check::MAX_CAP) as u64 {
            let bytes = fs::read(path).ok()?;
            Entry::decode(&bytes).filter(|entry| check::sniff(&entry.body, svg) == Some(entry.kind))
        } else {
            None
        };
        if entry.is_none() && remove(path, meta.file_type()).is_ok() && meta.is_file() {
            self.subtract(meta.len());
        }
        entry
    }

    /// Keeps `entry` for `target` at `key`: written whole in tmp/, then renamed into place, with
    /// the retries in `Limits` when the rename is refused. A member's picture is kept only in its
    /// ticket's session folder, and only if no sign-in, sign-out or refusal came since the ticket.
    pub fn write(
        &self,
        target: &Target,
        key: &Key,
        entry: &Entry,
        ticket: Option<&Ticket>,
    ) -> Written {
        let private = match target.source() {
            Source::Public | Source::CommunityDragon => return Written::NotKept,
            Source::Member => match ticket {
                Some(ticket) => Some(ticket),
                None => return Written::Dropped,
            },
            Source::DataDragon | Source::Branding => None,
        };
        let Some(root) = &self.root else {
            // Nothing is kept either way, but the partition's answer comes first, so a write from
            // an earlier session reads as dropped whether or not the folder can be used.
            return match private {
                Some(ticket) if outdated(&self.partition(), ticket) => Written::Dropped,
                _ => Written::PassThrough,
            };
        };
        let part = root
            .join(TMP)
            .join(format!("{}.{}.part", key.as_str(), next()));
        if write_new(&part, entry).is_err() {
            let _ = fs::remove_file(&part);
            return Written::Failed;
        }
        let layout = root.join(LAYOUT);
        let file = key.file_name();
        let mut delays = self.limits.retry_delays.iter();
        loop {
            let placed = match private {
                None => place(&part, &layout.join(PUBLIC), &file),
                Some(ticket) => {
                    let partition = self.partition();
                    if outdated(&partition, ticket) {
                        drop(partition);
                        let _ = fs::remove_file(&part);
                        return Written::Dropped;
                    }
                    place(&part, &layout.join(PRIVATE).join(&ticket.session), &file)
                }
            };
            match placed {
                Ok(replaced) => {
                    self.add(entry.file_len(), replaced);
                    self.evict_if_needed();
                    return Written::Stored;
                }
                Err(_) => match delays.next() {
                    Some(delay) => thread::sleep(*delay),
                    None => {
                        let _ = fs::remove_file(&part);
                        return Written::Failed;
                    }
                },
            }
        }
    }

    fn add(&self, len: u64, replaced: u64) {
        let mut total = self.total();
        *total = total.saturating_add(len).saturating_sub(replaced);
    }

    fn subtract(&self, len: u64) {
        let mut total = self.total();
        *total = total.saturating_sub(len);
    }

    fn evict_if_needed(&self) {
        let over = *self.total() > self.limits.cap;
        if over {
            self.evict();
        }
    }

    /// Above the cap, deletes the least recently used entries (by modification time, which a hit
    /// renews) until the total is at most the target.
    fn evict(&self) {
        let Some(root) = &self.root else { return };
        let _evicting = match self.evicting.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
            Err(TryLockError::WouldBlock) => return,
        };
        let mut found = entries(root);
        let mut total: u64 = found.iter().map(|f| f.len).sum();
        if total > self.limits.cap {
            found.sort_by_key(|f| f.used);
            for file in &found {
                if total <= self.limits.target {
                    break;
                }
                if fs::remove_file(&file.path).is_ok() {
                    total -= file.len;
                }
            }
        }
        *self.total() = total;
    }
}

/// The first-use scan; the total of the entries on disk.
fn prepare(root: &Path) -> io::Result<u64> {
    // A link in image-cache's place could lead the scan's deletions anywhere: it is not used.
    if fs::symlink_metadata(root).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(io::Error::other("image-cache is a link"));
    }
    fs::create_dir_all(root)?;
    retain(root, |name, kind| {
        kind.is_dir() && [LAYOUT, TMP, TRASH].contains(&name)
    })?;
    let layout = root.join(LAYOUT);
    for dir in [&layout, &root.join(TMP), &root.join(TRASH)] {
        real_dir(dir)?;
    }
    retain(&root.join(TMP), |_, _| false)?;
    retain(&root.join(TRASH), |_, _| false)?;
    retain(&layout, |name, kind| {
        kind.is_dir() && [PUBLIC, PRIVATE].contains(&name)
    })?;
    let public = layout.join(PUBLIC);
    let private = layout.join(PRIVATE);
    real_dir(&public)?;
    real_dir(&private)?;
    retain(&public, is_entry)?;
    retain(&private, |name, kind| {
        kind.is_dir() && is_hex(name, SESSION_CHARS)
    })?;
    for session in fs::read_dir(&private)?.flatten() {
        retain(&session.path(), is_entry)?;
    }
    // Writable: a file can be made in tmp/.
    let probe = root.join(TMP).join(format!("probe.{}.part", next()));
    let written = write_bytes(&probe, MAGIC);
    let _ = fs::remove_file(&probe);
    written?;
    Ok(entries(root).iter().map(|f| f.len).sum())
}

/// An entry's file: `<40 hexadecimal characters>.img`, a regular file.
fn is_entry(name: &str, kind: FileType) -> bool {
    kind.is_file()
        && name
            .strip_suffix(EXTENSION)
            .is_some_and(|key| is_hex(key, KEY_CHARS))
}

/// Removes everything in `dir` that `keep` refuses (a name that is not UTF-8 included), without
/// following links. Errors only when `dir` cannot be read; a name that will not go stays.
fn retain(dir: &Path, keep: impl Fn(&str, FileType) -> bool) -> io::Result<()> {
    for entry in fs::read_dir(dir)?.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let name = entry.file_name();
        if !name.to_str().is_some_and(|name| keep(name, kind)) {
            let _ = remove(&entry.path(), kind);
        }
    }
    Ok(())
}

/// `path` as a real folder: a file or a link in its place is removed first.
fn real_dir(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => Ok(()),
        Ok(meta) => {
            let _ = remove(path, meta.file_type());
            fs::create_dir(path)
        }
        Err(_) => fs::create_dir(path),
    }
}

/// Removes `path` without following it: a folder with what it holds, a file, or the link itself
/// (on Windows, a link to a folder goes with remove_dir).
fn remove(path: &Path, kind: FileType) -> io::Result<()> {
    if kind.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path).or_else(|_| fs::remove_dir(path))
    }
}

/// The bytes of the regular files in `path`, without following links.
fn size(path: &Path) -> u64 {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => meta.len(),
        Ok(meta) if meta.is_dir() => fs::read_dir(path)
            .map(|entries| entries.flatten().map(|e| size(&e.path())).sum())
            .unwrap_or(0),
        _ => 0,
    }
}

/// The entries on disk: the regular files in v1/public and in each session's folder.
fn entries(root: &Path) -> Vec<Found> {
    let layout = root.join(LAYOUT);
    let mut folders = vec![layout.join(PUBLIC)];
    if let Ok(sessions) = fs::read_dir(layout.join(PRIVATE)) {
        folders.extend(
            sessions
                .flatten()
                .filter(|e| e.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|e| e.path()),
        );
    }
    let mut found = Vec::new();
    for folder in folders {
        let Ok(files) = fs::read_dir(&folder) else {
            continue;
        };
        for file in files.flatten() {
            // A directory entry's metadata does not follow a link.
            let Ok(meta) = file.metadata() else { continue };
            if meta.is_file() {
                found.push(Found {
                    path: file.path(),
                    used: meta.modified().unwrap_or(UNIX_EPOCH),
                    len: meta.len(),
                });
            }
        }
    }
    found
}

fn write_bytes(path: &Path, bytes: &[u8]) -> io::Result<()> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?
        .write_all(bytes)
}

fn write_new(path: &Path, entry: &Entry) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(&entry.header())?;
    file.write_all(&entry.body)
}

/// Renames the finished `part` to `dir/file`; the length of the entry it replaced, if any.
fn place(part: &Path, dir: &Path, file: &str) -> io::Result<u64> {
    fs::create_dir_all(dir)?;
    let to = dir.join(file);
    let replaced = fs::symlink_metadata(&to)
        .map(|meta| if meta.is_file() { meta.len() } else { 0 })
        .unwrap_or(0);
    fs::rename(part, &to)?;
    Ok(replaced)
}

/// Marks an entry used now if it was last used over a day ago.
fn touch(path: &Path) {
    let stale = fs::symlink_metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|used| SystemTime::now().duration_since(used).ok())
        .is_some_and(|age| age > TOUCH_AFTER);
    if stale {
        if let Ok(file) = OpenOptions::new().write(true).open(path) {
            let _ = file.set_modified(SystemTime::now());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::images::check::samples;
    use crate::images::Picture;
    use std::fs::File;

    const SESSION: &str = "0123456789abcdef0123456789abcdef";
    const OTHER: &str = "fedcba9876543210fedcba9876543210";
    const UUID: &str = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";

    fn limits() -> Limits {
        Limits {
            retry_delays: [Duration::ZERO; 3],
            ..Limits::default()
        }
    }

    fn open(dir: &Path) -> Store {
        Store::open(Some(dir.to_path_buf()), limits())
    }

    fn root(dir: &Path) -> PathBuf {
        dir.join(FOLDER)
    }

    fn ddragon(file: &str) -> Target {
        Target::DataDragon {
            segments: ["cdn", "16.22.1", "img", "champion", file]
                .map(String::from)
                .to_vec(),
            versioned: true,
        }
    }

    fn member() -> Target {
        Target::Member {
            picture: Picture::Avatar,
            id: UUID.into(),
            version: "1".into(),
        }
    }

    fn server() -> Url {
        Url::parse("https://uniiverse.example/").unwrap()
    }

    fn key_of(target: &Target) -> Key {
        Key::of(target.source(), &target.upstream(&server()).unwrap())
    }

    fn png(fetched_at: u64) -> Entry {
        Entry {
            kind: Kind::Png,
            fetched_at,
            body: samples::png(),
        }
    }

    fn public_file(dir: &Path, key: &Key) -> PathBuf {
        root(dir).join("v1/public").join(key.file_name())
    }

    fn files_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }

    fn set_used(path: &Path, seconds_ago: u64) {
        let file = OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(seconds_ago))
            .unwrap();
    }

    #[test]
    fn the_header_round_trips_and_its_bytes_are_the_documented_ones() {
        let entry = Entry {
            kind: Kind::Webp,
            fetched_at: 1_765_000_000,
            body: samples::webp(),
        };
        let mut bytes = entry.header().to_vec();
        bytes.extend_from_slice(&entry.body);
        assert_eq!(Entry::decode(&bytes), Some(entry.clone()));
        let mut expected = b"UNIIMG01".to_vec();
        expected.push(4);
        expected.extend_from_slice(&1_765_000_000u64.to_le_bytes());
        expected.extend_from_slice(&(entry.body.len() as u64).to_le_bytes());
        assert_eq!(entry.header().to_vec(), expected);
        assert_eq!(HEADER, 25);
    }

    #[test]
    fn the_key_formulas_are_the_documented_ones() {
        // Pinned against `printf 'ddragon\0<address>' | sha256sum`, so the native check can seed
        // an entry by the formula.
        let address =
            Url::parse("https://ddragon.leagueoflegends.com/cdn/16.22.1/img/champion/Aatrox.png")
                .unwrap();
        assert_eq!(
            Key::of(Source::DataDragon, &address).as_str(),
            "77424ddda47fa1f9871147cb284386fd068fcedc"
        );
        assert_eq!(
            digest_hex(
                &[b"uniiverse-image-session", b"synthetic-session-token"],
                32
            ),
            "5505e0824db2a10ddb578a871a408b0a"
        );
    }

    #[test]
    fn keys_differ_by_source_origin_path_and_query() {
        let url = |s: &str| Url::parse(s).unwrap();
        let base = Key::of(
            Source::Branding,
            &url("https://a.example/api/branding/logo?v=1"),
        );
        for other in [
            Key::of(
                Source::Public,
                &url("https://a.example/api/branding/logo?v=1"),
            ),
            Key::of(
                Source::Branding,
                &url("https://b.example/api/branding/logo?v=1"),
            ),
            Key::of(
                Source::Branding,
                &url("http://a.example/api/branding/logo?v=1"),
            ),
            Key::of(
                Source::Branding,
                &url("https://a.example/api/branding/background?v=1"),
            ),
            Key::of(
                Source::Branding,
                &url("https://a.example/api/branding/logo?v=2"),
            ),
        ] {
            assert_ne!(base, other);
            assert_eq!(other.as_str().len(), KEY_CHARS);
            assert!(is_hex(other.as_str(), KEY_CHARS));
        }
        assert_eq!(
            base,
            Key::of(
                Source::Branding,
                &url("https://a.example/api/branding/logo?v=1")
            )
        );
    }

    #[test]
    fn an_entry_is_written_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let target = ddragon("Aatrox.png");
        let key = key_of(&target);
        assert_eq!(store.read(&target, &key, None), None);
        assert_eq!(store.write(&target, &key, &png(7), None), Written::Stored);
        assert_eq!(store.read(&target, &key, None), Some(png(7)));
        assert_eq!(
            fs::metadata(public_file(dir.path(), &key)).unwrap().len(),
            (HEADER + samples::png().len()) as u64
        );
    }

    #[test]
    fn a_damaged_or_short_entry_counts_as_a_miss_and_is_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let target = ddragon("Aatrox.png");
        let key = key_of(&target);
        let path = public_file(dir.path(), &key);
        let sound = {
            let mut bytes = png(1).header().to_vec();
            bytes.extend_from_slice(&samples::png());
            bytes
        };
        let damaged = |change: &dyn Fn(&mut Vec<u8>)| {
            let mut bytes = sound.clone();
            change(&mut bytes);
            bytes
        };
        let html = {
            let entry = Entry {
                kind: Kind::Png,
                fetched_at: 1,
                body: b"<!DOCTYPE html><html><script>alert(1)</script></html>".to_vec(),
            };
            let mut bytes = entry.header().to_vec();
            bytes.extend_from_slice(&entry.body);
            bytes
        };
        let cases: Vec<(&str, Vec<u8>)> = vec![
            ("another magic", damaged(&|b| b[7] = b'2')),
            ("an unknown type", damaged(&|b| b[8] = 9)),
            ("a body cut short", damaged(&|b| b.truncate(b.len() - 1))),
            ("a body too long", damaged(&|b| b.push(0))),
            (
                "a length too long",
                damaged(&|b| b[17] = b[17].wrapping_add(1)),
            ),
            ("a header cut short", sound[..HEADER - 1].to_vec()),
            ("an empty file", Vec::new()),
            (
                "a body of another type",
                damaged(&|b| b[8] = Kind::Jpeg.byte()),
            ),
            ("a body that is no image", html),
        ];
        for (name, bytes) in cases {
            fs::write(&path, bytes).unwrap();
            assert_eq!(store.read(&target, &key, None), None, "{name}");
            assert!(!path.exists(), "{name}: deleted");
        }
        // An SVG entry is sound only where SVG is allowed.
        let svg = Entry {
            kind: Kind::Svg,
            fetched_at: 1,
            body: samples::svg(),
        };
        let mut bytes = svg.header().to_vec();
        bytes.extend_from_slice(&svg.body);
        fs::write(&path, &bytes).unwrap();
        assert_eq!(store.read(&target, &key, None), None);
        assert!(!path.exists());
        let logo = Target::Branding {
            asset: "logo",
            version: "1".into(),
        };
        let logo_key = key_of(&logo);
        assert_eq!(store.write(&logo, &logo_key, &svg, None), Written::Stored);
        assert_eq!(store.read(&logo, &logo_key, None), Some(svg));
        // A folder in an entry's place is removed too.
        fs::create_dir(&path).unwrap();
        assert_eq!(store.read(&target, &key, None), None);
        assert!(!path.exists());
    }

    #[test]
    fn no_part_file_is_left_after_a_write_whatever_became_of_it() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let tmp = root(dir.path()).join("tmp");
        let target = ddragon("Aatrox.png");
        assert_eq!(
            store.write(&target, &key_of(&target), &png(1), None),
            Written::Stored
        );
        assert_eq!(files_in(&tmp), Vec::<String>::new());
        // Dropped: the partition moved on.
        let ticket = store.ticket(SESSION).unwrap();
        store.signed_out();
        assert_eq!(
            store.write(&member(), &key_of(&member()), &png(1), Some(&ticket)),
            Written::Dropped
        );
        assert_eq!(files_in(&tmp), Vec::<String>::new());
        // Failed: a file stands where the session's folder would be, every attempt.
        let ticket = store.ticket(SESSION).unwrap();
        fs::write(root(dir.path()).join("v1/private").join(SESSION), b"x").unwrap();
        assert_eq!(
            store.write(&member(), &key_of(&member()), &png(1), Some(&ticket)),
            Written::Failed
        );
        assert_eq!(files_in(&tmp), Vec::<String>::new());
    }

    #[test]
    fn eviction_goes_from_above_the_cap_to_the_target_oldest_first() {
        let dir = tempfile::tempdir().unwrap();
        let entry_len = (HEADER + samples::png().len()) as u64;
        let store = Store::open(
            Some(dir.path().to_path_buf()),
            Limits {
                cap: 5 * entry_len,
                target: 3 * entry_len,
                ..limits()
            },
        );
        let targets: Vec<Target> = (0..5)
            .map(|i| ddragon(&format!("Champion{i}.png")))
            .collect();
        for (i, target) in targets.iter().enumerate() {
            assert_eq!(
                store.write(target, &key_of(target), &png(1), None),
                Written::Stored
            );
            // Champion0 was used longest ago, Champion4 most recently.
            set_used(
                &public_file(dir.path(), &key_of(target)),
                1000 - 100 * i as u64,
            );
        }
        assert_eq!(*store.total(), 5 * entry_len, "at the cap, nothing goes");
        let newest = ddragon("Champion5.png");
        assert_eq!(
            store.write(&newest, &key_of(&newest), &png(1), None),
            Written::Stored
        );
        let kept: Vec<bool> = targets
            .iter()
            .chain([&newest])
            .map(|t| public_file(dir.path(), &key_of(t)).exists())
            .collect();
        assert_eq!(kept, [false, false, false, true, true, true]);
        assert_eq!(*store.total(), 3 * entry_len);
    }

    #[test]
    fn the_first_use_scan_counts_and_evicts_what_an_earlier_run_left() {
        let dir = tempfile::tempdir().unwrap();
        let entry_len = (HEADER + samples::png().len()) as u64;
        let first = open(dir.path());
        let targets: Vec<Target> = (0..4)
            .map(|i| ddragon(&format!("Champion{i}.png")))
            .collect();
        for (i, target) in targets.iter().enumerate() {
            first.write(target, &key_of(target), &png(1), None);
            set_used(
                &public_file(dir.path(), &key_of(target)),
                1000 - 100 * i as u64,
            );
        }
        drop(first);
        let again = Store::open(
            Some(dir.path().to_path_buf()),
            Limits {
                cap: 3 * entry_len,
                target: 2 * entry_len,
                ..limits()
            },
        );
        let kept: Vec<bool> = targets
            .iter()
            .map(|t| public_file(dir.path(), &key_of(t)).exists())
            .collect();
        assert_eq!(kept, [false, false, true, true]);
        assert_eq!(*again.total(), 2 * entry_len);
    }

    #[test]
    fn the_first_use_scan_empties_tmp_and_trash_and_removes_unknown_names_but_no_sibling() {
        let dir = tempfile::tempdir().unwrap();
        let cache = root(dir.path());
        let target = ddragon("Aatrox.png");
        let entry = public_file(dir.path(), &key_of(&target));
        let kept_session = cache.join("v1/private").join(SESSION);
        let session_entry = kept_session.join(key_of(&member()).file_name());
        let sibling = dir.path().join("EBWebView");
        for folder in [
            cache.join("v1/public"),
            kept_session.clone(),
            cache.join("v1/private/not-a-session"),
            cache.join("v1/private").join(SESSION.to_uppercase()),
            cache.join("v1/stray"),
            cache.join("tmp/nested"),
            cache.join("trash/old.1"),
            cache.join("v2/public"),
            sibling.clone(),
        ] {
            fs::create_dir_all(folder).unwrap();
        }
        let mut sound = png(1).header().to_vec();
        sound.extend_from_slice(&samples::png());
        fs::write(&entry, &sound).unwrap();
        fs::write(&session_entry, &sound).unwrap();
        for file in [
            cache.join("v1/public/notes.txt"),
            cache
                .join("v1/public")
                .join(format!("{}.img", "A".repeat(40))),
            kept_session.join("stray.part"),
            cache.join("v1/private/a-file"),
            cache.join("tmp/x.part"),
            cache.join("tmp/nested/y.part"),
            cache.join("trash/old.1/z.img"),
            cache.join("stray.txt"),
            cache.join("v1.img"),
            sibling.join("keep.txt"),
            dir.path().join("image-cache.txt"),
        ] {
            fs::write(file, b"x").unwrap();
        }
        let store = open(dir.path());
        assert!(store.usable());
        assert_eq!(files_in(&cache), ["tmp", "trash", "v1"]);
        assert_eq!(files_in(&cache.join("tmp")), Vec::<String>::new());
        assert_eq!(files_in(&cache.join("trash")), Vec::<String>::new());
        assert_eq!(files_in(&cache.join("v1")), ["private", "public"]);
        assert_eq!(files_in(&cache.join("v1/private")), [SESSION]);
        assert_eq!(
            files_in(&cache.join("v1/public")),
            [key_of(&target).file_name()]
        );
        assert_eq!(files_in(&kept_session), [key_of(&member()).file_name()]);
        // Nothing outside image-cache is touched.
        assert_eq!(fs::read(sibling.join("keep.txt")).unwrap(), b"x");
        assert!(dir.path().join("image-cache.txt").exists());
        assert_eq!(*store.total(), 2 * sound.len() as u64);
    }

    #[cfg(unix)]
    #[test]
    fn the_first_use_scan_follows_no_link() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let cache = root(dir.path());
        let outside = dir.path().join("outside");
        fs::create_dir_all(outside.join("folder")).unwrap();
        fs::write(outside.join("folder/keep.txt"), b"x").unwrap();
        fs::write(outside.join("keep.img"), b"x").unwrap();
        fs::create_dir_all(cache.join("v1/private")).unwrap();
        fs::create_dir_all(cache.join("v1/public")).unwrap();
        fs::create_dir_all(cache.join("tmp")).unwrap();
        // A link in trash's place, in image-cache, in tmp, in public and in private.
        symlink(outside.join("folder"), cache.join("trash")).unwrap();
        symlink(outside.join("folder"), cache.join("stray-link")).unwrap();
        symlink(outside.join("folder"), cache.join("tmp/link")).unwrap();
        symlink(
            outside.join("keep.img"),
            cache
                .join("v1/public")
                .join(format!("{}.img", "a".repeat(40))),
        )
        .unwrap();
        symlink(
            outside.join("folder"),
            cache.join("v1/private").join(SESSION),
        )
        .unwrap();
        let store = open(dir.path());
        assert!(store.usable());
        assert_eq!(fs::read(outside.join("folder/keep.txt")).unwrap(), b"x");
        assert_eq!(fs::read(outside.join("keep.img")).unwrap(), b"x");
        assert!(fs::symlink_metadata(cache.join("trash")).unwrap().is_dir());
        assert_eq!(files_in(&cache), ["tmp", "trash", "v1"]);
        assert_eq!(files_in(&cache.join("tmp")), Vec::<String>::new());
        assert_eq!(files_in(&cache.join("v1/public")), Vec::<String>::new());
        assert_eq!(files_in(&cache.join("v1/private")), Vec::<String>::new());
        // Signing out moves folders, never what a link points to.
        symlink(outside.join("folder"), cache.join("v1/private").join(OTHER)).unwrap();
        store.signed_out();
        store.empty_trash();
        assert_eq!(fs::read(outside.join("folder/keep.txt")).unwrap(), b"x");
        assert_eq!(files_in(&cache.join("v1/private")), Vec::<String>::new());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_image_cache_s_place_is_not_used() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = dir.path().join("elsewhere");
        fs::create_dir_all(&elsewhere).unwrap();
        fs::write(elsewhere.join("keep.txt"), b"x").unwrap();
        symlink(&elsewhere, root(dir.path())).unwrap();
        let store = open(dir.path());
        assert!(!store.usable());
        assert_eq!(files_in(&elsewhere), ["keep.txt"]);
    }

    #[test]
    fn trash_others_keeps_only_the_named_folder_and_trash_all_empties_private() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let private = root(dir.path()).join("v1/private");
        let third = "00000000000000000000000000000000";
        for session in [SESSION, OTHER, third] {
            let ticket = store.ticket(session).unwrap();
            assert_eq!(
                store.write(&member(), &key_of(&member()), &png(1), Some(&ticket)),
                Written::Stored
            );
        }
        let one = (HEADER + samples::png().len()) as u64;
        assert_eq!(*store.total(), 3 * one);
        store.trash_others(SESSION);
        assert_eq!(files_in(&private), [SESSION]);
        assert_eq!(files_in(&root(dir.path()).join("trash")).len(), 2);
        assert_eq!(*store.total(), one);
        store.empty_trash();
        assert_eq!(
            files_in(&root(dir.path()).join("trash")),
            Vec::<String>::new()
        );
        store.trash_all();
        assert_eq!(files_in(&private), Vec::<String>::new());
        assert_eq!(*store.total(), 0);
        store.empty_trash();
        assert_eq!(
            files_in(&root(dir.path()).join("trash")),
            Vec::<String>::new()
        );
    }

    #[test]
    fn signing_in_keeps_the_new_session_s_folder_and_signing_out_keeps_none() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let private = root(dir.path()).join("v1/private");
        for session in [SESSION, OTHER] {
            let ticket = store.ticket(session).unwrap();
            store.write(&member(), &key_of(&member()), &png(1), Some(&ticket));
        }
        store.signed_in(OTHER);
        assert_eq!(files_in(&private), [OTHER]);
        store.signed_out();
        assert_eq!(files_in(&private), Vec::<String>::new());
    }

    #[test]
    fn a_write_with_an_old_generation_or_for_a_refused_key_is_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let target = member();
        let key = key_of(&target);
        let in_session = |session: &str| {
            root(dir.path())
                .join("v1/private")
                .join(session)
                .join(key.file_name())
        };
        // The control: a ticket of the current generation is kept.
        let ticket = store.ticket(SESSION).unwrap();
        assert_eq!(
            store.write(&target, &key, &png(1), Some(&ticket)),
            Written::Stored
        );
        assert!(in_session(SESSION).exists());
        // A sign-out between the ticket and the write.
        let ticket = store.ticket(SESSION).unwrap();
        store.signed_out();
        assert_eq!(
            store.write(&target, &key, &png(2), Some(&ticket)),
            Written::Dropped
        );
        assert!(!in_session(SESSION).exists());
        // Another sign-in between the ticket and the write, even for the same session.
        let ticket = store.ticket(SESSION).unwrap();
        store.signed_in(SESSION);
        assert_eq!(
            store.write(&target, &key, &png(3), Some(&ticket)),
            Written::Dropped
        );
        assert!(!in_session(SESSION).exists());
        // A refusal between the ticket and the write.
        let ticket = store.ticket(OTHER).unwrap();
        store.refuse(OTHER);
        assert_eq!(
            store.write(&target, &key, &png(4), Some(&ticket)),
            Written::Dropped
        );
        assert!(!in_session(OTHER).exists());
        // No ticket at all.
        assert_eq!(store.write(&target, &key, &png(5), None), Written::Dropped);
    }

    #[test]
    fn a_refused_session_gets_no_ticket_and_its_folder_is_not_served() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let target = member();
        let key = key_of(&target);
        let ticket = store.ticket(SESSION).unwrap();
        assert_eq!(
            store.write(&target, &key, &png(1), Some(&ticket)),
            Written::Stored
        );
        assert_eq!(store.read(&target, &key, Some(&ticket)), Some(png(1)));
        store.refuse(SESSION);
        assert_eq!(store.ticket(SESSION), None);
        assert_eq!(store.read(&target, &key, Some(&ticket)), None);
        // Another session is not refused; a sign-in clears the refusal.
        assert!(store.ticket(OTHER).is_some());
        store.signed_in(SESSION);
        assert!(store.ticket(SESSION).is_some());
    }

    #[test]
    fn a_member_s_picture_is_kept_and_read_only_in_its_session_s_folder() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let target = member();
        let key = key_of(&target);
        let ticket = store.ticket(SESSION).unwrap();
        assert_eq!(
            store.write(&target, &key, &png(1), Some(&ticket)),
            Written::Stored
        );
        assert!(root(dir.path())
            .join("v1/private")
            .join(SESSION)
            .join(key.file_name())
            .exists());
        assert!(!public_file(dir.path(), &key).exists());
        // Another session's ticket finds nothing; no ticket reads nothing.
        let other = store.ticket(OTHER).unwrap();
        assert_eq!(store.read(&target, &key, Some(&other)), None);
        assert_eq!(store.read(&target, &key, None), None);
        // Only session keys get a ticket: never a path.
        for bad in [
            "",
            "..",
            "../public",
            &SESSION.to_uppercase(),
            &SESSION[1..],
            "0123456789abcdef0123456789abcdeg",
        ] {
            assert_eq!(store.ticket(bad), None, "{bad}");
        }
    }

    #[test]
    fn public_lineup_pictures_and_community_dragon_files_are_never_kept() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let lineup = Target::Public {
            picture: Picture::Avatar,
            id: UUID.into(),
            version: "1".into(),
        };
        let key = key_of(&lineup);
        let ticket = store.ticket(SESSION).unwrap();
        assert_eq!(
            store.write(&lineup, &key, &png(1), Some(&ticket)),
            Written::NotKept
        );
        assert_eq!(store.read(&lineup, &key, Some(&ticket)), None);
        let crest = Target::CommunityDragon { path: "x" };
        let crest_key = Key::of(Source::CommunityDragon, &server());
        assert_eq!(
            store.write(&crest, &crest_key, &png(1), None),
            Written::NotKept
        );
        assert_eq!(store.entries_on_disk(), 0);
    }

    #[test]
    fn an_unusable_folder_passes_images_through() {
        let dir = tempfile::tempdir().unwrap();
        // A file where the cache folder would be: image-cache cannot be made.
        let file = dir.path().join("not-a-folder");
        File::create(&file).unwrap();
        let target = ddragon("Aatrox.png");
        let key = key_of(&target);
        for store in [
            Store::open(Some(file.clone()), limits()),
            Store::open(Some(PathBuf::from("relative/cache")), limits()),
            Store::open(None, limits()),
        ] {
            assert!(!store.usable());
            assert_eq!(
                store.write(&target, &key, &png(1), None),
                Written::PassThrough
            );
            assert_eq!(store.read(&target, &key, None), None);
            // The partition still works, and moving nothing does not fail.
            let ticket = store.ticket(SESSION).unwrap();
            store.signed_in(SESSION);
            store.signed_out();
            store.empty_trash();
            assert_eq!(
                store.write(&member(), &key, &png(1), Some(&ticket)),
                Written::Dropped
            );
        }
        assert!(!PathBuf::from("relative").exists());
    }

    #[test]
    fn a_hit_on_an_entry_unused_for_a_day_marks_it_used() {
        let dir = tempfile::tempdir().unwrap();
        let store = open(dir.path());
        let target = ddragon("Aatrox.png");
        let key = key_of(&target);
        store.write(&target, &key, &png(1), None);
        let path = public_file(dir.path(), &key);
        let age = |path: &Path| {
            SystemTime::now()
                .duration_since(fs::metadata(path).unwrap().modified().unwrap())
                .unwrap_or_default()
        };
        set_used(&path, 3600);
        store.read(&target, &key, None).unwrap();
        assert!(
            age(&path) >= Duration::from_secs(3500),
            "used an hour ago: left alone"
        );
        set_used(&path, 2 * 24 * 3600);
        store.read(&target, &key, None).unwrap();
        assert!(
            age(&path) < Duration::from_secs(60),
            "used two days ago: marked now"
        );
    }

    #[test]
    fn versioned_entries_never_expire_and_unversioned_ones_after_the_refresh_age() {
        let limits = Limits::default();
        let week = limits.refresh_age.as_secs();
        let now = 2_000_000_000;
        let unversioned = Target::DataDragon {
            segments: vec![],
            versioned: false,
        };
        for target in [ddragon("Aatrox.png"), member()] {
            assert!(png(0).fresh(&target, now, &limits));
            assert!(png(now + 100).fresh(&target, now, &limits));
        }
        assert!(png(now).fresh(&unversioned, now, &limits));
        assert!(png(now - week + 1).fresh(&unversioned, now, &limits));
        assert!(!png(now - week).fresh(&unversioned, now, &limits));
        assert!(
            !png(now + 100).fresh(&unversioned, now, &limits),
            "dated in the future"
        );
    }

    impl Store {
        /// The number of entries on disk (for the tests).
        fn entries_on_disk(&self) -> usize {
            self.root.as_ref().map_or(0, |root| entries(root).len())
        }
    }
}
