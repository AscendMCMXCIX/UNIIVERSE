//! The memory partition (encryption-gate.md §3.6; PLAN-phase8.md 8ab): members' pictures kept in
//! the shell's memory rather than on the disk, in a Memory process, in a Disk process after
//! `changed`, and whenever the reading before a picture's write fails. Least recently used first
//! out, within `MEMORY_PARTITION_BYTES` of bodies; emptied at each change of the partition's
//! generation (a sign-in, a sign-out), so a picture fetched for one session is never served to
//! another. Nothing here touches the disk.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use super::store::{Entry, Key};

/// The most bytes of pictures the partition keeps: 32 MiB.
pub const MEMORY_PARTITION_BYTES: usize = 32 * 1024 * 1024;

/// Members' pictures in memory, by the session they were fetched for and their key.
#[derive(Debug)]
pub struct MemoryPartition {
    cap: usize,
    inner: Mutex<Inner>,
}

#[derive(Debug, Default)]
struct Inner {
    generation: u64,
    bytes: usize,
    /// Each use takes the next tick: the smallest is the least recently used.
    tick: u64,
    entries: HashMap<(String, Key), (u64, Entry)>,
}

impl Default for MemoryPartition {
    fn default() -> Self {
        Self::with_cap(MEMORY_PARTITION_BYTES)
    }
}

impl MemoryPartition {
    /// A partition that keeps at most `cap` bytes of bodies.
    pub fn with_cap(cap: usize) -> Self {
        MemoryPartition {
            cap,
            inner: Mutex::default(),
        }
    }

    fn inner(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The generation now: a picture whose fetch began under another is not kept.
    pub fn generation(&self) -> u64 {
        self.inner().generation
    }

    /// The picture kept for `session` under `key`, marked as just used.
    pub fn get(&self, session: &str, key: &Key) -> Option<Entry> {
        let mut inner = self.inner();
        inner.tick += 1;
        let tick = inner.tick;
        let (used, entry) = inner.entries.get_mut(&(session.to_owned(), key.clone()))?;
        *used = tick;
        Some(entry.clone())
    }

    /// Keeps `entry` for `session` under `key`, if the generation is still `generation`: the
    /// least recently used pictures go first until it fits. A picture larger than the whole
    /// partition is not kept. Whether it was kept.
    pub fn put(&self, generation: u64, session: &str, key: Key, entry: Entry) -> bool {
        let size = entry.body.len();
        let mut inner = self.inner();
        if inner.generation != generation || size > self.cap {
            return false;
        }
        inner.tick += 1;
        let tick = inner.tick;
        if let Some((_, old)) = inner.entries.remove(&(session.to_owned(), key.clone())) {
            inner.bytes -= old.body.len();
        }
        while inner.bytes + size > self.cap {
            let Some(oldest) = inner
                .entries
                .iter()
                .min_by_key(|(_, (used, _))| *used)
                .map(|(slot, _)| slot.clone())
            else {
                break;
            };
            if let Some((_, gone)) = inner.entries.remove(&oldest) {
                inner.bytes -= gone.body.len();
            }
        }
        inner.bytes += size;
        inner
            .entries
            .insert((session.to_owned(), key), (tick, entry));
        true
    }

    /// A sign-in or a sign-out: a new generation, and nothing kept.
    pub fn clear(&self) {
        let mut inner = self.inner();
        inner.generation = inner.generation.wrapping_add(1);
        inner.entries.clear();
        inner.bytes = 0;
    }

    /// The bytes of bodies kept.
    pub fn bytes(&self) -> usize {
        self.inner().bytes
    }

    /// How many pictures are kept.
    pub fn len(&self) -> usize {
        self.inner().entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::images::check::Kind;
    use crate::images::Source;

    const MIB: usize = 1024 * 1024;

    fn key(n: usize) -> Key {
        let url = url::Url::parse(&format!("https://server.example/api/avatars/{n}")).unwrap();
        Key::of(Source::Member, &url)
    }

    fn entry(bytes: usize) -> Entry {
        Entry {
            kind: Kind::Webp,
            fetched_at: 1,
            body: vec![7; bytes],
        }
    }

    #[test]
    fn memory_partition_bound() {
        assert_eq!(MEMORY_PARTITION_BYTES, 32 * MIB);
        let partition = MemoryPartition::default();
        let generation = partition.generation();
        // Six pictures of 5 MiB fit in 32 MiB; the seventh sends the least recently used out.
        for n in 0..6 {
            assert!(partition.put(generation, "a", key(n), entry(5 * MIB)));
        }
        assert_eq!((partition.len(), partition.bytes()), (6, 30 * MIB));
        // Picture 0 used again: 1 is now the least recently used.
        assert!(partition.get("a", &key(0)).is_some());
        assert!(partition.put(generation, "a", key(6), entry(5 * MIB)));
        assert_eq!((partition.len(), partition.bytes()), (6, 30 * MIB));
        assert!(
            partition.get("a", &key(1)).is_none(),
            "the least recently used went first"
        );
        assert!(partition.get("a", &key(0)).is_some());
        assert!(partition.get("a", &key(6)).is_some());
        // The bound holds whatever comes: never more than 32 MiB.
        for n in 7..40 {
            assert!(partition.put(generation, "a", key(n), entry(3 * MIB + n)));
            assert!(partition.bytes() <= MEMORY_PARTITION_BYTES);
        }
        // A picture larger than the partition is not kept, and nothing goes for it.
        let before = partition.len();
        assert!(!partition.put(generation, "a", key(99), entry(32 * MIB + 1)));
        assert_eq!(partition.len(), before);
        // The same key again replaces, counted once.
        let partition = MemoryPartition::default();
        assert!(partition.put(generation, "a", key(1), entry(MIB)));
        assert!(partition.put(generation, "a", key(1), entry(2 * MIB)));
        assert_eq!((partition.len(), partition.bytes()), (1, 2 * MIB));
        // Pictures belong to their session: another session's key finds nothing.
        assert!(partition.get("b", &key(1)).is_none());
        // A generation change empties it, and a fetch begun before keeps nothing.
        partition.clear();
        assert_eq!((partition.len(), partition.bytes()), (0, 0));
        assert!(partition.get("a", &key(1)).is_none());
        assert!(
            !partition.put(generation, "a", key(2), entry(MIB)),
            "an older generation"
        );
        assert!(partition.put(partition.generation(), "a", key(2), entry(MIB)));
    }
}
