//! The native check's clock offset (kickoff answer 5.3, added after 9ab's wiring; PLAN-phase9.md
//! 9ab): a test hook of ADR 0031's kind, compiled only into the native check's own builds with the
//! `native-check-cuts` feature, as the cut switch is (src/commands.rs, `CUT_VARIABLE`), and into
//! the tests. The harness (scripts/native-check-clock.mjs) moves the connection state's clocks
//! (src/connection.rs, `Connection::offset_to`) while the app runs, through a file only it writes,
//! named by `CLOCK_VARIABLE` in the process's environment: no command, no capability, nothing the
//! page can reach. Without the variable nothing of it runs: no thread, and the offset stays 0.
//!
//! - **The file** holds one line, `<step> <offset in ms>`: a step counter, and the total offset
//!   since the process started, never a difference, so that reading the same line twice changes
//!   nothing. A step not above the last one applied, a malformed line, an offset below the one in
//!   force, and a missing or unreadable file change nothing either.
//! - **The thread** reads it every `READ_EVERY`. On a new step it moves both clocks to the new
//!   total, which makes every waiting call set its grace timer again at once, then writes the
//!   step's number to the acknowledgement file beside it (`<file>.ack`) through a temporary file
//!   and a rename, so that the harness never reads half of one. An acknowledgement that could not
//!   be written is written at the next reading.
//! - **The harness** writes each step the same way, waits for its acknowledgement, and only then
//!   moves the page's clock by the same amount.
//!
//! It prints nothing. The release scan's check (k) finds neither `CLOCK_VARIABLE` nor
//! `CLOCK_THREAD` in a release shell (apps/desktop/build/release-scan.mjs, `HOOK_MARKERS`).

use std::ffi::OsString;
use std::fs;
use std::io::Read as _;
use std::path::{Path, PathBuf};
#[cfg(feature = "native-check-cuts")]
use std::sync::Arc;
use std::sync::Weak;
use std::thread::JoinHandle;
use std::time::Duration;

use crate::connection::Connection;

/// The variable that names the step file in the process's environment.
pub const CLOCK_VARIABLE: &str = "UNIIVERSE_CLOCK_STEPS";
/// The reading thread's name.
pub const CLOCK_THREAD: &str = "uniiverse-clock-steps";
/// How often the thread reads the step file.
pub const READ_EVERY: Duration = Duration::from_millis(100);
/// The acknowledgement file: the step file's name with this added.
pub const ACK_SUFFIX: &str = ".ack";
/// The acknowledgement's temporary file, renamed onto it.
const ACK_TEMPORARY_SUFFIX: &str = ".ack.tmp";
/// The most of the step file read: a line of two `u64`s and its ending is 43 bytes.
const LINE_AT_MOST: u64 = 64;

/// The step and the total offset in milliseconds that `bytes` names: ASCII digits, one space, ASCII
/// digits, then nothing but one line ending ("\n" or "\r\n") at most. Anything else names none.
pub fn parse_step(bytes: &[u8]) -> Option<(u64, u64)> {
    let line = match bytes.strip_suffix(b"\n") {
        Some(line) => line.strip_suffix(b"\r").unwrap_or(line),
        None => bytes,
    };
    let space = line.iter().position(|&byte| byte == b' ')?;
    let (step, offset) = (&line[..space], &line[space + 1..]);
    Some((number(step)?, number(offset)?))
}

/// ASCII digits read as a `u64`; none for anything else, or more than a `u64` holds.
fn number(digits: &[u8]) -> Option<u64> {
    if digits.is_empty() || !digits.iter().all(u8::is_ascii_digit) {
        return None;
    }
    std::str::from_utf8(digits).ok()?.parse().ok()
}

/// What one reading of the step file did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reading {
    /// A new step: both clocks moved to its total.
    Applied(u64),
    /// No file there, or none that could be read.
    Unreadable,
    /// No step line.
    Malformed,
    /// A step not above the last one applied.
    NotNewer,
    /// An offset below the one in force.
    Backwards,
}

/// The step file's reader: the last step applied, and the acknowledgement still to write.
pub struct Steps {
    file: PathBuf,
    ack: PathBuf,
    ack_temporary: PathBuf,
    last: u64,
    unacknowledged: Option<u64>,
}

impl Steps {
    pub fn new(file: PathBuf) -> Steps {
        let ack = with_suffix(&file, ACK_SUFFIX);
        let ack_temporary = with_suffix(&file, ACK_TEMPORARY_SUFFIX);
        Steps {
            file,
            ack,
            ack_temporary,
            last: 0,
            unacknowledged: None,
        }
    }

    /// Reads the step file once: a new step moves `connection`'s clocks to its total. Then the
    /// last step applied is acknowledged, if it is not yet.
    pub fn read(&mut self, connection: &Connection) -> Reading {
        let reading = self.apply(connection);
        if let Some(step) = self.unacknowledged {
            if acknowledge(&self.ack, &self.ack_temporary, step).is_ok() {
                self.unacknowledged = None;
            }
        }
        reading
    }

    fn apply(&mut self, connection: &Connection) -> Reading {
        let Some(bytes) = read_head(&self.file) else {
            return Reading::Unreadable;
        };
        let Some((step, total_ms)) = parse_step(&bytes) else {
            return Reading::Malformed;
        };
        if step <= self.last {
            return Reading::NotNewer;
        }
        if !connection.offset_to(total_ms) {
            return Reading::Backwards;
        }
        self.last = step;
        self.unacknowledged = Some(step);
        Reading::Applied(step)
    }
}

/// The step file's first bytes, one more than a line may hold; none when it cannot be read.
fn read_head(file: &Path) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    fs::File::open(file)
        .ok()?
        .take(LINE_AT_MOST + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    Some(bytes)
}

/// Writes `step` to the acknowledgement file: to its temporary file, then renamed onto it.
fn acknowledge(ack: &Path, temporary: &Path, step: u64) -> std::io::Result<()> {
    fs::write(temporary, format!("{step}\n"))?;
    fs::rename(temporary, ack)
}

/// `file`'s name with `suffix` added.
fn with_suffix(file: &Path, suffix: &str) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Starts the reading thread for the step file `value` names (the variable's value). It reads every
/// `READ_EVERY` until `connection` is gone. None without a value, with an empty one, or when the
/// thread could not start.
pub fn start(value: Option<OsString>, connection: Weak<Connection>) -> Option<JoinHandle<()>> {
    let file = PathBuf::from(value.filter(|value| !value.is_empty())?);
    let mut steps = Steps::new(file);
    std::thread::Builder::new()
        .name(CLOCK_THREAD.to_owned())
        .spawn(move || {
            // The state is held only while the file is read: once the shell drops it, the thread
            // ends.
            while let Some(connection) = connection.upgrade() {
                steps.read(&connection);
                drop(connection);
                std::thread::sleep(READ_EVERY);
            }
        })
        .ok()
}

/// In the native check's builds: the reading thread for the step file `CLOCK_VARIABLE` names in the
/// process's environment, if it names one.
#[cfg(feature = "native-check-cuts")]
pub fn start_from_environment(connection: &Arc<Connection>) {
    // The thread runs as long as the process: its handle is not kept.
    let _ = start(std::env::var_os(CLOCK_VARIABLE), Arc::downgrade(connection));
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Instant;

    use super::*;
    use crate::commands::Clock;
    use crate::connection::Why;

    /// A device time (1 Dec 2026, in milliseconds since the epoch).
    const T0: i64 = 1_796_083_200_000;

    /// A connection state on clocks that stand still, with a pull applied: its age is then the
    /// offset alone.
    fn connection() -> Arc<Connection> {
        let connection = Arc::new(Connection::new(Clock::new(|| T0, || Duration::ZERO), 0));
        let stamp = connection.stamp(connection.generation());
        connection.applied(stamp).expect("a stamp just relayed");
        connection
    }

    /// The offset in force, read as the applied pull's age.
    fn offset(connection: &Connection) -> u64 {
        connection.snapshot().age_ms.expect("a pull is applied")
    }

    /// A step file in a folder of its own, with its reader.
    fn steps() -> (tempfile::TempDir, PathBuf, Steps) {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("steps");
        let steps = Steps::new(file.clone());
        (dir, file, steps)
    }

    fn ack(file: &Path) -> Option<String> {
        fs::read_to_string(with_suffix(file, ACK_SUFFIX)).ok()
    }

    #[test]
    fn a_step_line_is_two_numbers_and_one_line_ending_at_most() {
        assert_eq!(parse_step(b"1 600000\n"), Some((1, 600_000)));
        assert_eq!(parse_step(b"2 0"), Some((2, 0)));
        assert_eq!(parse_step(b"3 5\r\n"), Some((3, 5)));
        assert_eq!(
            parse_step(b"18446744073709551615 18446744073709551615\r\n"),
            Some((u64::MAX, u64::MAX))
        );
        for malformed in [
            &b""[..],
            b"\n",
            b"1",
            b"1\n",
            b"1 ",
            b" 1 5",
            b"1 5 ",
            b"1  5",
            b"1\t5",
            b"+1 5",
            b"1 -5",
            b"1 5.0",
            b"1 5\n\n",
            b"1 5\r",
            b"1 5\n2 6\n",
            b"1 1e3",
            b"a b",
            // More than a u64 holds.
            b"1 18446744073709551616",
            b"\xef\xbb\xbf1 5",
            b"\xff 5",
        ] {
            assert_eq!(parse_step(malformed), None, "{malformed:?}");
        }
    }

    #[test]
    fn a_new_step_is_applied_once_and_acknowledged() {
        let connection = connection();
        let (_dir, file, mut steps) = steps();
        fs::write(&file, "1 540000\n").unwrap();
        assert_eq!(steps.read(&connection), Reading::Applied(1));
        assert_eq!(offset(&connection), 540_000);
        assert_eq!(ack(&file).as_deref(), Some("1\n"));
        // The same line again changes nothing, and an acknowledgement taken away is not written
        // again for it.
        fs::remove_file(with_suffix(&file, ACK_SUFFIX)).unwrap();
        assert_eq!(steps.read(&connection), Reading::NotNewer);
        assert_eq!(offset(&connection), 540_000);
        assert_eq!(ack(&file), None);
        // The next step moves the clocks to its total, not by it: the grace is reached.
        fs::write(&file, "2 600000\n").unwrap();
        assert_eq!(steps.read(&connection), Reading::Applied(2));
        let state = connection.snapshot();
        assert_eq!(
            (state.age_ms, state.locked, state.why),
            (Some(600_000), true, Why::Grace)
        );
        assert_eq!(ack(&file).as_deref(), Some("2\n"));
        // A step may skip numbers; the same total again is taken, and changes nothing.
        fs::write(&file, "7 600000").unwrap();
        assert_eq!(steps.read(&connection), Reading::Applied(7));
        assert_eq!(offset(&connection), 600_000);
        assert_eq!(ack(&file).as_deref(), Some("7\n"));
        assert!(!with_suffix(&file, ACK_TEMPORARY_SUFFIX).exists());
    }

    #[test]
    fn what_names_no_new_step_changes_nothing() {
        let connection = connection();
        let (dir, file, mut steps) = steps();
        // A missing file.
        assert_eq!(steps.read(&connection), Reading::Unreadable);
        // A folder at its path: nothing to read.
        fs::create_dir(&file).unwrap();
        assert_eq!(steps.read(&connection), Reading::Unreadable);
        fs::remove_dir(&file).unwrap();
        // Malformed lines, and a file longer than any line.
        for malformed in ["", "1", "x 5\n", "1 5\n\n", "-1 5", "1 -5"] {
            fs::write(&file, malformed).unwrap();
            assert_eq!(steps.read(&connection), Reading::Malformed, "{malformed:?}");
        }
        fs::write(&file, format!("1 5\n{}", " ".repeat(100))).unwrap();
        assert_eq!(steps.read(&connection), Reading::Malformed);
        // Step 0 is never above the start.
        fs::write(&file, "0 5\n").unwrap();
        assert_eq!(steps.read(&connection), Reading::NotNewer);
        assert_eq!(offset(&connection), 0);
        assert_eq!(ack(&file), None);
        // After step 3 at 1 minute: a step not above it, or an offset below it, changes nothing.
        fs::write(&file, "3 60000\n").unwrap();
        assert_eq!(steps.read(&connection), Reading::Applied(3));
        for (line, reading) in [
            ("3 120000\n", Reading::NotNewer),
            ("2 120000\n", Reading::NotNewer),
            ("4 59999\n", Reading::Backwards),
        ] {
            fs::write(&file, line).unwrap();
            assert_eq!(steps.read(&connection), reading, "{line:?}");
            assert_eq!(offset(&connection), 60_000, "{line:?}");
            assert_eq!(ack(&file).as_deref(), Some("3\n"), "{line:?}");
        }
        // A step refused for its offset can still come with a total that is not below.
        fs::write(&file, "4 60001\n").unwrap();
        assert_eq!(steps.read(&connection), Reading::Applied(4));
        assert_eq!(offset(&connection), 60_001);
        // The file gone: nothing moves back.
        fs::remove_file(&file).unwrap();
        assert_eq!(steps.read(&connection), Reading::Unreadable);
        assert_eq!(offset(&connection), 60_001);
        drop(dir);
    }

    #[test]
    fn an_acknowledgement_that_could_not_be_written_is_written_at_the_next_reading() {
        let connection = connection();
        let (_dir, file, mut steps) = steps();
        // A folder where the acknowledgement goes: its rename fails.
        let ack_path = with_suffix(&file, ACK_SUFFIX);
        fs::create_dir(&ack_path).unwrap();
        fs::write(ack_path.join("held"), "").unwrap();
        fs::write(&file, "1 1000\n").unwrap();
        assert_eq!(steps.read(&connection), Reading::Applied(1));
        assert_eq!(offset(&connection), 1_000);
        assert!(ack_path.is_dir());
        // Applied once, acknowledged once the way is clear.
        fs::remove_dir_all(&ack_path).unwrap();
        assert_eq!(steps.read(&connection), Reading::NotNewer);
        assert_eq!(ack(&file).as_deref(), Some("1\n"));
        assert_eq!(offset(&connection), 1_000);
    }

    #[test]
    fn no_thread_starts_without_the_variable() {
        let connection = connection();
        assert!(start(None, Arc::downgrade(&connection)).is_none());
        assert!(start(Some(OsString::new()), Arc::downgrade(&connection)).is_none());
        assert_eq!(offset(&connection), 0);
        assert_eq!(
            (CLOCK_VARIABLE, CLOCK_THREAD),
            ("UNIIVERSE_CLOCK_STEPS", "uniiverse-clock-steps")
        );
        assert_eq!(READ_EVERY, Duration::from_millis(100));
    }

    #[test]
    fn the_thread_applies_a_step_written_while_it_runs_and_ends_with_the_state() {
        let connection = connection();
        let (_dir, file, _) = steps();
        let thread = start(
            Some(file.clone().into_os_string()),
            Arc::downgrade(&connection),
        )
        .expect("the thread starts");
        assert_eq!(thread.thread().name(), Some(CLOCK_THREAD));
        // Written as the harness writes it: a temporary file, then a rename, tried again while
        // Windows refuses it for a moment.
        let temporary = with_suffix(&file, ".tmp");
        fs::write(&temporary, "1 300000\n").unwrap();
        let renamed = (0..100).any(|_| {
            fs::rename(&temporary, &file).is_ok() || {
                std::thread::sleep(Duration::from_millis(10));
                false
            }
        });
        assert!(renamed, "the step file could not be renamed into place");
        let started = Instant::now();
        while ack(&file).as_deref() != Some("1\n") {
            assert!(
                started.elapsed() < Duration::from_secs(10),
                "no acknowledgement in 10 s"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(offset(&connection), 300_000);
        // The thread holds no strong reference while it waits: once the state is gone, it ends.
        drop(connection);
        let ended = Instant::now();
        while !thread.is_finished() {
            assert!(
                ended.elapsed() < Duration::from_secs(10),
                "the thread did not end"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        thread.join().unwrap();
    }
}
