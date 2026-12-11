//! One instance of the app (docs/2.0/decisions/0016-window-and-shell.md). The first instance holds
//! a lock file in the app's local data folder for as long as it runs; the operating system releases
//! the lock when the process ends, however it ends. A second launch finds the lock held and hands
//! over: on Windows it brings the first instance's window forward, found by the window's class, and
//! exits. Meanwhile it keeps retrying the lock, since the first instance may be on its way out (a
//! quick reopen, an update's relaunch); if it gets the lock, it carries on as the first instance.
//!
//! The window's class and the lock's folder both follow the running build's identifier, so a build
//! with another identifier (the test shell) is another app here: neither takes the other's lock or
//! brings the other's window forward. Nothing passes between the two processes, and nothing here
//! is callable from the page.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::Path;
use std::time::{Duration, Instant};

use tauri::Config;

/// The lock file's name in the app's local data folder. It is never deleted: an empty file, locked
/// while an instance runs.
pub const LOCK_FILE: &str = "instance.lock";

/// The class of the app's window, which a second launch finds it by: the running build's
/// identifier. The shell gives its window this class when it builds it (src/window.rs). Tauri also
/// names the app's local data folder after the identifier, so a build with another identifier has
/// its own class and its own lock. Tauri's default class, "Tauri Window", is shared by every Tauri
/// app.
pub fn window_class(config: &Config) -> &str {
    &config.identifier
}

/// The lock, held for the life of the process: the shell keeps it in Tauri's managed state, and
/// the operating system releases it when the process ends.
#[derive(Debug)]
pub struct InstanceLock {
    /// Never read: the lock lasts as long as this handle is open.
    _file: File,
}

/// What the lock says about the app's other instances.
#[derive(Debug)]
pub enum Acquired {
    /// None runs: this process holds the lock, and is the first instance.
    First(InstanceLock),
    /// Another instance holds the lock: this process is a second launch. The file is kept, for
    /// `defer` to retry the lock with.
    Running(File),
    /// The lock cannot be had: no folder for it, or a file system without locks. The app starts
    /// anyway; two instances are then possible, and the second one's local database fails to
    /// open, with its reason.
    Unavailable,
}

/// Takes the lock in `folder`, made if it is missing, unless another instance holds it. The lock is
/// `File::try_lock`: LockFileEx on Windows, flock elsewhere. Both refuse a second handle in the
/// same process as they refuse another process, which lets the tests play both instances.
pub fn acquire(folder: &Path) -> Acquired {
    let file = std::fs::create_dir_all(folder).and_then(|()| {
        OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(folder.join(LOCK_FILE))
    });
    let Ok(file) = file else {
        return Acquired::Unavailable;
    };
    match file.try_lock() {
        Ok(()) => Acquired::First(InstanceLock { _file: file }),
        Err(TryLockError::WouldBlock) => Acquired::Running(file),
        Err(TryLockError::Error(_)) => Acquired::Unavailable,
    }
}

/// How a second launch waits for the first instance: how often it looks, and for how long at most.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wait {
    pub poll: Duration,
    pub deadline: Duration,
}

impl Wait {
    /// The shell's: every 100 ms, for 5 s. That covers a first instance on its way out, and one
    /// whose window is still hidden while its first page loads (window.rs shows it after
    /// `window::FALLBACK` at the latest).
    pub const SHELL: Self = Self {
        poll: Duration::from_millis(100),
        deadline: Duration::from_secs(5),
    };
}

/// Time as `defer` sees it: the system's in the shell, a simulated one in the tests.
pub trait Clock {
    fn now(&self) -> Instant;
    fn sleep(&self, duration: Duration);
}

/// The system's clock.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Instant {
        Instant::now()
    }

    fn sleep(&self, duration: Duration) {
        std::thread::sleep(duration);
    }
}

/// A second launch's wait for the first instance, from the file `acquire` found locked. Each poll
/// first retries the lock: if the first instance has gone, the lock is returned, and this process
/// carries on as the first instance. Otherwise it asks `bring_to_front` to bring the first
/// instance's window forward. Once that has happened, or once the deadline has passed, it returns
/// None, and the process is to exit.
pub fn defer(
    file: File,
    wait: Wait,
    mut bring_to_front: impl FnMut() -> bool,
    clock: &impl Clock,
) -> Option<InstanceLock> {
    let start = clock.now();
    loop {
        // Any failure here, the lock being held or an error after it was found held, means
        // another instance still runs: keep waiting, never start beside it.
        if file.try_lock().is_ok() {
            return Some(InstanceLock { _file: file });
        }
        if bring_to_front() || clock.now().saturating_duration_since(start) >= wait.deadline {
            return None;
        }
        clock.sleep(wait.poll);
    }
}

/// What a launch does about the app's other instances.
#[derive(Debug)]
pub enum Launch {
    /// Carry on as the app's one instance, holding the lock for the life of the process; or with
    /// no lock, when none can be had.
    Continue(Option<InstanceLock>),
    /// Exit at once: another instance runs, and its window has been brought forward, or waited
    /// for until the deadline.
    Exit,
}

/// The shell's first step (src/window.rs, before it builds the window): the lock in `folder`, the
/// app's local data folder (None when the system cannot say where that is, which leaves the lock
/// unavailable), and, if another instance holds it, `defer` with `bring_to_front`.
pub fn launch(
    folder: Option<&Path>,
    wait: Wait,
    bring_to_front: impl FnMut() -> bool,
    clock: &impl Clock,
) -> Launch {
    match folder.map_or(Acquired::Unavailable, acquire) {
        Acquired::First(lock) => Launch::Continue(Some(lock)),
        Acquired::Running(file) => match defer(file, wait, bring_to_front, clock) {
            Some(lock) => Launch::Continue(Some(lock)),
            None => Launch::Exit,
        },
        Acquired::Unavailable => Launch::Continue(None),
    }
}

/// What bringing the first instance's window forward takes, from what can be seen of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Forward {
    /// Hidden: its first page is still loading. Nothing is done; the next poll looks again.
    NotYet,
    /// Shown: it is brought to the foreground.
    Raise,
    /// Minimised: it is restored, then brought to the foreground.
    RestoreAndRaise,
}

/// The rule `bring_to_front` follows on Windows, where `visible` and `minimised` come from
/// IsWindowVisible and IsIconic (a minimised window is still a visible one).
pub fn forward(visible: bool, minimised: bool) -> Forward {
    match (visible, minimised) {
        (false, _) => Forward::NotYet,
        (true, false) => Forward::Raise,
        (true, true) => Forward::RestoreAndRaise,
    }
}

/// Brings the first instance's window forward if it has one to show, and says whether it has. The
/// window is looked for by the class `window_class` gives for this build's own configuration, and
/// by nothing wider: no other app's window, nor a build with another identifier, is ever touched.
///
/// On Windows: `FindWindowW` with the class, which finds hidden windows too; then `forward`'s rule.
/// A hidden window is left alone, to be looked at again at the next poll. A minimised one is
/// restored with `ShowWindowAsync`, which a frozen first instance cannot hang, and which brings
/// back maximised a window minimised from maximised. Then `SetForegroundWindow`; nothing else takes
/// the focus, so Windows' foreground rules decide between the focus and a flashing taskbar button.
/// Elsewhere there is no window to look for: false, so a second launch waits out its deadline,
/// retrying the lock, and exits.
pub fn bring_to_front(config: &Config) -> bool {
    system::bring_to_front(window_class(config))
}

#[cfg(windows)]
mod system {
    use super::Forward;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        FindWindowW, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindowAsync, SW_RESTORE,
    };

    /// The top-level window of this class on this desktop, shown or hidden, if there is one.
    pub fn find(class: &str) -> Option<HWND> {
        let class: Vec<u16> = class.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: the class name is NUL-terminated UTF-16 that outlives the call; a null window
        // name matches any window of the class.
        let window = unsafe { FindWindowW(class.as_ptr(), std::ptr::null()) };
        (!window.is_null()).then_some(window)
    }

    pub fn bring_to_front(class: &str) -> bool {
        let Some(window) = find(class) else {
            return false;
        };
        // SAFETY: each call takes the window's handle alone. A window that has gone since it was
        // found makes them fail, which changes nothing.
        let (visible, minimised) = unsafe { (IsWindowVisible(window) != 0, IsIconic(window) != 0) };
        match super::forward(visible, minimised) {
            Forward::NotYet => false,
            Forward::Raise => {
                // SAFETY: as above.
                unsafe { SetForegroundWindow(window) };
                true
            }
            Forward::RestoreAndRaise => {
                // SAFETY: as above.
                unsafe {
                    ShowWindowAsync(window, SW_RESTORE);
                    SetForegroundWindow(window);
                }
                true
            }
        }
    }
}

#[cfg(not(windows))]
mod system {
    pub fn bring_to_front(_class: &str) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::path::PathBuf;

    /// A folder of the test's own in the system's temporary folder, removed when dropped (declare
    /// it before the locks in it, so that it is dropped after them).
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "uniiverse-instance-test-{}-{name}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A clock that moves only when `defer` sleeps: the tests take no time, and see every poll.
    struct Simulated {
        start: Instant,
        now: Cell<Instant>,
        sleeps: RefCell<Vec<Duration>>,
    }

    impl Simulated {
        fn new() -> Self {
            let start = Instant::now();
            Self {
                start,
                now: Cell::new(start),
                sleeps: RefCell::new(Vec::new()),
            }
        }

        fn elapsed(&self) -> Duration {
            self.now.get() - self.start
        }
    }

    impl Clock for Simulated {
        fn now(&self) -> Instant {
            self.now.get()
        }

        fn sleep(&self, duration: Duration) {
            self.now.set(self.now.get() + duration);
            self.sleeps.borrow_mut().push(duration);
        }
    }

    fn first(acquired: Acquired) -> InstanceLock {
        match acquired {
            Acquired::First(lock) => lock,
            other => panic!("expected the first instance, found {other:?}"),
        }
    }

    fn running(acquired: Acquired) -> File {
        match acquired {
            Acquired::Running(file) => file,
            other => panic!("expected another instance to be running, found {other:?}"),
        }
    }

    #[test]
    fn a_second_acquire_finds_the_first_instance_running() {
        let scratch = Scratch::new("second");
        let lock = first(acquire(&scratch.0));
        assert!(scratch.0.join(LOCK_FILE).is_file());
        let _second = running(acquire(&scratch.0));
        let _third = running(acquire(&scratch.0));
        drop(lock);
    }

    #[test]
    fn the_folder_is_made_if_it_is_missing() {
        let scratch = Scratch::new("folder");
        let folder = scratch.0.join("local").join("app.uniiverse.desktop");
        let lock = first(acquire(&folder));
        assert!(folder.join(LOCK_FILE).is_file());
        drop(lock);
    }

    #[test]
    fn the_lock_is_free_once_its_holder_lets_go_and_the_file_stays() {
        let scratch = Scratch::new("free");
        drop(first(acquire(&scratch.0)));
        assert!(
            scratch.0.join(LOCK_FILE).is_file(),
            "the file is never deleted"
        );
        let again = first(acquire(&scratch.0));
        drop(again);
    }

    #[test]
    fn a_file_where_the_folder_should_be_leaves_the_lock_unavailable() {
        let scratch = Scratch::new("unavailable");
        let blocked = scratch.0.join("data");
        std::fs::write(&blocked, b"not a folder").unwrap();
        for folder in [blocked.clone(), blocked.join("app.uniiverse.desktop")] {
            assert!(
                matches!(acquire(&folder), Acquired::Unavailable),
                "{}",
                folder.display()
            );
        }
    }

    #[test]
    fn defer_takes_the_lock_at_the_poll_after_the_first_instance_exits() {
        let scratch = Scratch::new("exits");
        let mut holder = Some(first(acquire(&scratch.0)));
        let file = running(acquire(&scratch.0));
        let clock = Simulated::new();
        let mut asked = 0;
        // The first instance exits while the second waits: its window was not there to bring
        // forward, and by the next poll its lock is free.
        let lock = defer(
            file,
            Wait::SHELL,
            || {
                asked += 1;
                drop(holder.take());
                false
            },
            &clock,
        );
        let lock = lock.expect("the second launch carries on as the first instance");
        assert_eq!(asked, 1);
        assert_eq!(*clock.sleeps.borrow(), [Wait::SHELL.poll]);
        // It holds the lock now: a third launch finds it running.
        let _third = running(acquire(&scratch.0));
        drop(lock);
    }

    #[test]
    fn defer_takes_a_free_lock_before_anything_is_brought_forward() {
        let scratch = Scratch::new("free-first");
        let holder = first(acquire(&scratch.0));
        let file = running(acquire(&scratch.0));
        drop(holder);
        let clock = Simulated::new();
        let mut asked = 0;
        let lock = defer(
            file,
            Wait::SHELL,
            || {
                asked += 1;
                true
            },
            &clock,
        );
        assert!(lock.is_some(), "the lock was free at the first poll");
        assert_eq!(
            asked, 0,
            "an exiting first instance's window is not brought forward"
        );
        assert!(clock.sleeps.borrow().is_empty());
    }

    #[test]
    fn defer_stops_once_the_first_window_comes_forward() {
        let scratch = Scratch::new("forward");
        let holder = first(acquire(&scratch.0));
        let file = running(acquire(&scratch.0));
        let clock = Simulated::new();
        let mut asked = 0;
        // Hidden at the first two polls (the first page still loading), shown at the third.
        let lock = defer(
            file,
            Wait::SHELL,
            || {
                asked += 1;
                asked == 3
            },
            &clock,
        );
        assert!(lock.is_none(), "the second launch is to exit");
        assert_eq!(asked, 3);
        assert_eq!(clock.elapsed(), Wait::SHELL.poll * 2);
        drop(holder);
    }

    #[test]
    fn defer_gives_up_at_the_deadline_when_nothing_comes_forward() {
        let scratch = Scratch::new("deadline");
        let holder = first(acquire(&scratch.0));
        let file = running(acquire(&scratch.0));
        let clock = Simulated::new();
        let mut asked = 0;
        let lock = defer(
            file,
            Wait::SHELL,
            || {
                asked += 1;
                false
            },
            &clock,
        );
        assert!(lock.is_none(), "the second launch is to exit");
        // A poll every 100 ms from 0 to 5 s, each retrying the lock first, then the deadline.
        assert_eq!(asked, 51);
        assert_eq!(clock.elapsed(), Wait::SHELL.deadline);
        assert!(clock.sleeps.borrow().iter().all(|&d| d == Wait::SHELL.poll));
        // The first instance kept its lock throughout.
        let _still = running(acquire(&scratch.0));
        drop(holder);
    }

    #[test]
    fn the_system_clock_waits_out_a_short_deadline() {
        let scratch = Scratch::new("system-clock");
        let holder = first(acquire(&scratch.0));
        let file = running(acquire(&scratch.0));
        let wait = Wait {
            poll: Duration::from_millis(5),
            deadline: Duration::from_millis(60),
        };
        let started = Instant::now();
        assert!(defer(file, wait, || false, &SystemClock).is_none());
        assert!(started.elapsed() >= wait.deadline);
        drop(holder);
    }

    #[test]
    fn the_first_launch_continues_with_the_lock() {
        let scratch = Scratch::new("launch-first");
        let clock = Simulated::new();
        let mut asked = 0;
        let launched = launch(
            Some(&scratch.0),
            Wait::SHELL,
            || {
                asked += 1;
                true
            },
            &clock,
        );
        let Launch::Continue(Some(lock)) = launched else {
            panic!("expected the first launch to continue with the lock, found {launched:?}");
        };
        assert_eq!(
            asked, 0,
            "nothing is looked for when no other instance runs"
        );
        assert!(clock.sleeps.borrow().is_empty());
        // The lock is held: the next launch finds this one running.
        let _next = running(acquire(&scratch.0));
        drop(lock);
    }

    #[test]
    fn a_second_launch_exits_once_the_first_window_comes_forward() {
        let scratch = Scratch::new("launch-forward");
        let holder = first(acquire(&scratch.0));
        let clock = Simulated::new();
        let launched = launch(Some(&scratch.0), Wait::SHELL, || true, &clock);
        assert!(matches!(launched, Launch::Exit), "{launched:?}");
        assert!(
            clock.sleeps.borrow().is_empty(),
            "it exits at the first poll"
        );
        drop(holder);
    }

    #[test]
    fn a_second_launch_exits_at_the_deadline_when_no_window_comes_forward() {
        let scratch = Scratch::new("launch-deadline");
        let holder = first(acquire(&scratch.0));
        let clock = Simulated::new();
        let launched = launch(Some(&scratch.0), Wait::SHELL, || false, &clock);
        assert!(matches!(launched, Launch::Exit), "{launched:?}");
        assert_eq!(clock.elapsed(), Wait::SHELL.deadline);
        // The first instance still holds its lock.
        let _still = running(acquire(&scratch.0));
        drop(holder);
    }

    #[test]
    fn a_second_launch_continues_as_the_first_when_the_first_exits_meanwhile() {
        let scratch = Scratch::new("launch-exits");
        let mut holder = Some(first(acquire(&scratch.0)));
        let clock = Simulated::new();
        let launched = launch(
            Some(&scratch.0),
            Wait::SHELL,
            || {
                drop(holder.take());
                false
            },
            &clock,
        );
        let Launch::Continue(Some(lock)) = launched else {
            panic!("expected the second launch to continue with the lock, found {launched:?}");
        };
        assert_eq!(*clock.sleeps.borrow(), [Wait::SHELL.poll]);
        drop(lock);
    }

    #[test]
    fn without_a_lock_the_launch_continues_alone() {
        let scratch = Scratch::new("launch-unavailable");
        let blocked = scratch.0.join("data");
        std::fs::write(&blocked, b"not a folder").unwrap();
        let clock = Simulated::new();
        for folder in [None, Some(blocked.as_path())] {
            let mut asked = 0;
            let launched = launch(
                folder,
                Wait::SHELL,
                || {
                    asked += 1;
                    true
                },
                &clock,
            );
            assert!(
                matches!(launched, Launch::Continue(None)),
                "{folder:?}: {launched:?}"
            );
            assert_eq!(asked, 0);
        }
        assert!(clock.sleeps.borrow().is_empty());
    }

    #[test]
    fn a_hidden_first_window_is_left_for_the_next_poll_and_a_minimised_one_restored() {
        assert_eq!(forward(false, false), Forward::NotYet);
        assert_eq!(forward(false, true), Forward::NotYet);
        assert_eq!(forward(true, false), Forward::Raise);
        assert_eq!(forward(true, true), Forward::RestoreAndRaise);
    }

    #[test]
    fn the_wait_is_no_shorter_than_the_first_window_can_stay_hidden() {
        // A first window whose page is slow is shown by window.rs's fallback; a second launch made
        // as the first started waits about as long, so it can still bring that window forward.
        assert!(Wait::SHELL.deadline >= crate::window::FALLBACK);
        assert!(Wait::SHELL.poll < Wait::SHELL.deadline);
    }

    fn config(identifier: &str) -> Config {
        Config {
            identifier: identifier.to_owned(),
            ..Config::default()
        }
    }

    #[test]
    fn the_window_s_class_is_the_running_identifier() {
        assert_eq!(
            window_class(&config("app.uniiverse.desktop")),
            "app.uniiverse.desktop"
        );
        assert_eq!(
            window_class(&config("app.uniiverse.desktop.test")),
            "app.uniiverse.desktop.test"
        );
    }

    #[cfg(not(windows))]
    #[test]
    fn there_is_no_window_to_bring_forward_outside_windows() {
        assert!(!bring_to_front(&config("app.uniiverse.desktop")));
        assert!(!bring_to_front(&config("app.uniiverse.desktop.unit-test")));
    }
}

/// The Win32 calls of `bring_to_front`, against windows these tests make themselves: hidden
/// top-level windows of classes of their own, named after the test process. Nothing here shows,
/// restores, raises or focuses a window, and no test looks for the app's own class, so a running
/// UNIIVERSE window is never touched and no test needs a person at the machine.
#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, IsWindowVisible, RegisterClassW,
        UnregisterClassW, WNDCLASSW, WS_OVERLAPPEDWINDOW,
    };

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// A class name no other window has: the test process's, and the test's.
    fn class(test: &str) -> String {
        format!(
            "app.uniiverse.desktop.unit-test.{}.{test}",
            std::process::id()
        )
    }

    fn config(identifier: &str) -> Config {
        Config {
            identifier: identifier.to_owned(),
            ..Config::default()
        }
    }

    /// A hidden top-level window of a class of its own, as the first instance's is until its first
    /// page loads. Destroyed, with its class, when dropped.
    struct HiddenWindow {
        class: Vec<u16>,
        window: HWND,
    }

    impl HiddenWindow {
        fn new(class: &str) -> Self {
            let class = wide(class);
            // SAFETY: the class name outlives the window and its class (both go in drop); the
            // window procedure is the system's default; the window has no parent, menu or data.
            unsafe {
                let module = GetModuleHandleW(std::ptr::null());
                let registration = WNDCLASSW {
                    lpfnWndProc: Some(DefWindowProcW),
                    hInstance: module,
                    lpszClassName: class.as_ptr(),
                    ..Default::default()
                };
                assert_ne!(RegisterClassW(&registration), 0, "the class is registered");
                // No WS_VISIBLE: the window is made hidden, and nothing here shows it.
                let window = CreateWindowExW(
                    0,
                    class.as_ptr(),
                    std::ptr::null(),
                    WS_OVERLAPPEDWINDOW,
                    0,
                    0,
                    320,
                    200,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    module,
                    std::ptr::null(),
                );
                assert!(!window.is_null(), "the window is made");
                Self { class, window }
            }
        }

        fn visible(&self) -> bool {
            // SAFETY: the window is this test's own, and still exists.
            unsafe { IsWindowVisible(self.window) != 0 }
        }
    }

    impl Drop for HiddenWindow {
        fn drop(&mut self) {
            // SAFETY: the window and its class are this test's own, made on this thread.
            unsafe {
                DestroyWindow(self.window);
                UnregisterClassW(self.class.as_ptr(), GetModuleHandleW(std::ptr::null()));
            }
        }
    }

    #[test]
    fn a_class_with_no_window_brings_nothing_forward() {
        let absent = class("absent");
        assert_eq!(system::find(&absent), None);
        assert!(!bring_to_front(&config(&absent)));
    }

    #[test]
    fn a_hidden_first_window_is_found_by_its_class_and_left_hidden() {
        let hidden = class("hidden");
        let window = HiddenWindow::new(&hidden);
        assert_eq!(system::find(&hidden), Some(window.window));
        // Still starting: not brought forward now, looked at again at the next poll.
        assert!(!bring_to_front(&config(&hidden)));
        assert!(!window.visible(), "and still hidden");
        drop(window);
        assert_eq!(
            system::find(&hidden),
            None,
            "a destroyed window is not found"
        );
    }

    #[test]
    fn a_build_with_another_identifier_is_another_class() {
        // The release shell's class and the test shell's (its identifier with ".test"): each
        // window is found by its own class alone, never by the other's.
        let release = class("release");
        let test = format!("{release}.test");
        let test_window = HiddenWindow::new(&test);
        assert_eq!(
            system::find(window_class(&config(&release))),
            None,
            "the release's class does not find the test shell's window"
        );
        let release_window = HiddenWindow::new(&release);
        assert_eq!(
            system::find(window_class(&config(&release))),
            Some(release_window.window)
        );
        assert_eq!(
            system::find(window_class(&config(&test))),
            Some(test_window.window)
        );
    }
}
