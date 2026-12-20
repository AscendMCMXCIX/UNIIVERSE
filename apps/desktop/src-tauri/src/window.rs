//! The main window (docs/2.0/decisions/0016-window-and-shell.md). The shell builds it in setup
//! (`create: false` in tauri.conf.json) rather than letting Tauri build it from the configuration
//! first, so that its handlers are in place before its first navigation: the navigation policy
//! (src/links.rs), which keeps the web view on the app's own pages and opens public https addresses
//! in the system browser, and the new-window handler, which never opens a window. On Windows the
//! shell also answers the web view's requests for documents off the app's own pages itself, since
//! WebView2 may send a refused navigation's request while it waits for the policy's answer. It
//! starts hidden, on the theme's background, and is shown once: when the first document from the
//! app's own origin has loaded, or after five seconds, whichever comes first.
//!
//! Before any of that, the app keeps to one instance (src/instance.rs): a second launch hands over
//! to the first and exits, having built nothing. Then the start chooses the web view's data folder
//! and carries out its plan (src/web_folder.rs), the shell makes WebView2's environment on it
//! (src/webview_env.rs), and once the window is built the folder check reads which folder WebView2
//! uses, Save As and Print are turned off, and the crash reports' deletion is set (in Memory from
//! then on, in Disk once its copy may not stay), with, in Memory, the InPrivate check. Once built,
//! and still hidden, the window is placed where it was last left (src/window_state.rs), and its
//! size and position are recorded from its first show on.
//!
//! The connection state (src/connection.rs; client.md 3.8) hears of the window from here: each page
//! of the app's own that finishes loading, the window shown, and on Windows, through a subclass of
//! the window, the Windows session's lock and the PC's sleep (`follow_message`). Its minimising and
//! its activation come with the app's window events (src/commands.rs, `on_window_event`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{App, Manager, Runtime, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use crate::commands::Shell;
use crate::connection::Connection;
use crate::instance::{self, Launch, SystemClock, Wait};
use crate::links::{AppOrigins, Policy};
use crate::opener;
#[cfg(windows)]
use crate::web_folder::Mode;
use crate::window_state::{self, Recorder, Sizes};
use crate::{web_folder, webview_env};

/// The one window's label, as in tauri.conf.json and capabilities/main.json.
pub const MAIN: &str = "main";

/// When the window is shown if no page load has shown it, so that a page that never finishes
/// loading still leaves a window to see rather than an app running without one.
pub const FALLBACK: Duration = Duration::from_secs(5);

/// Keeps the app to one instance, then builds the main window, hidden, and arranges for it to be
/// shown (`Builder::setup`, which runs on the main thread once the event loop has started).
pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let config = app.config();
    // One instance, first of all. The lock goes in the app's local data folder, where Tauri also
    // keeps the web view's data; both are named after the build's identifier.
    let folder = app.path().app_local_data_dir().ok();
    match instance::launch(
        folder.as_deref(),
        Wait::SHELL,
        || instance::bring_to_front(config),
        &SystemClock,
    ) {
        // Held for the life of the process; the operating system releases it at exit.
        Launch::Continue(Some(lock)) => {
            app.manage(lock);
        }
        Launch::Continue(None) => {}
        // Another instance runs: nothing has been built, and there is nothing to report.
        Launch::Exit => std::process::exit(0),
    }
    // The web folder (src/web_folder.rs; PLAN-phase8.md 8o): the drive's protection read and the
    // mode decided, then the start's plan carried out (the state, the record's end, the members'
    // pictures, the sweep), all before the window exists. The window is built on the folder the
    // start chose, or on Tauri's default when it chose none.
    let locked = app.try_state::<instance::InstanceLock>().is_some();
    let started = web_folder::start(app.handle(), folder.as_deref(), locked);
    let data_dir = started
        .folder
        .as_ref()
        .zip(folder.as_deref())
        .map(|(id, app_folder)| web_folder::folder_path(app_folder, id));
    // The mode the start set for the process: Memory unless the drive's protection confirmed (K17).
    #[cfg(windows)]
    let mode = app.state::<Shell>().protection.mode();
    // The folder WebView2 runs on: the start's, or, where it chose none, Tauri's default, the app's
    // local data folder (tauri's manager/webview.rs sets it where none is given).
    #[cfg(windows)]
    let web_view_folder = data_dir.clone().or_else(|| folder.clone());
    // The web view's guards (src/webview_env.rs): the attempts stopped and the crash reports'
    // deletion (in Memory from the window on, in Disk once its copy may not stay), whose last run
    // is at exit (src/lib.rs).
    let guards = Arc::new(webview_env::Guards::default());
    app.manage(Arc::clone(&guards));
    let window_config = config
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN)
        .ok_or("tauri.conf.json has no main window")?;
    let origins = AppOrigins::for_app(config, window_config);
    #[cfg(windows)]
    let document_origins = origins.clone();
    let navigation = Arc::new(Policy::new(origins.clone(), opener::open));
    let new_window = Arc::clone(&navigation);
    let shown = Arc::new(ShowOnce::default());
    let first_load = Arc::clone(&shown);
    // The connection state counts the app's own pages that finished loading (client.md 3.8).
    let loads = Arc::clone(&app.state::<Shell>().connection);
    // The window's size and position, saved in the same folder (src/window_state.rs).
    let (recorder, changes) = Recorder::new(folder);
    let recorder = Arc::new(recorder);
    let first_show = Arc::clone(&recorder);
    let mut builder = WebviewWindowBuilder::from_config(app.handle(), window_config)?;
    if let Some(dir) = data_dir.clone() {
        // tauri's webview_window.rs:1089: the web context's key and WebView2's user data folder.
        builder = builder.data_directory(dir);
    }
    // WebView2's environment, made by the shell on the same folder (src/webview_env.rs;
    // encryption-gate.md §3.2): WebView2's policies read first, the window's arguments, custom crash
    // reporting, and the crash-report folder judged before the window (§3.4). wry then makes no
    // environment of its own, and `data_directory` stays as the web context's key. In Memory the
    // web view runs InPrivate.
    #[cfg(windows)]
    let reports = {
        let prepared = webview_env::win::prepare(
            mode,
            web_view_folder.as_deref(),
            window_config,
            &app.state::<Shell>().protection.check,
        )?;
        builder = builder
            .with_environment(prepared.environment)
            .incognito(mode == Mode::Memory);
        prepared.reports
    };
    let window = builder
        // The class a second launch finds the window by (src/instance.rs): the running build's
        // identifier, so that a build with another identifier (the test shell) and this one never
        // bring each other's window forward. Windows only; elsewhere it changes nothing.
        .window_classname(instance::window_class(config))
        // Developer tools in debug builds only. Release builds are built without tauri's devtools
        // feature, which leaves them out whatever is asked here; this keeps them out even if that
        // feature were turned on.
        .devtools(cfg!(debug_assertions))
        // Both handlers are in place before the web view's first navigation (wry attaches them
        // before it navigates). The new-window handler replaces the one from_config takes from the
        // configuration, and answers every request with no window.
        .on_navigation(move |url| navigation.navigation(url))
        .on_new_window(move |url, _features| new_window.new_window(&url))
        .on_page_load(move |window, page| {
            if should_show(page.event(), page.url(), &origins) {
                loads.page_loaded();
                if first_load.fire() {
                    show(&window, &first_show);
                }
            }
        })
        .build()?;
    // On Windows, the Windows session's lock and the PC's sleep, for the connection state: a
    // subclass of the window, made on the thread that owns it (this one), until it is destroyed.
    #[cfg(windows)]
    if let Ok(handle) = window.hwnd() {
        subclass::install(handle.0, Arc::clone(&app.state::<Shell>().connection));
    }
    // The folder check (local-protection §3.3): which folder WebView2 actually uses. Until it is
    // `Own`, a sign-in is refused and a record is blocked (src/commands.rs).
    web_folder::check_data_folder(
        &window,
        data_dir.as_deref(),
        &app.state::<Shell>().data_folder,
    );
    // On Windows the shell answers the web view's requests for documents off the app's own pages
    // itself, so that a navigation the policy refuses never reaches its address while WebView2 waits
    // for the navigation handler's answer (src/links.rs, `answers_document_request`). Before the page
    // has run anything: its first document is still loading, and runs only once setup returns.
    #[cfg(windows)]
    crate::links::webview2::answer_document_requests(&window, document_origins)?;
    // Save As and Print off on every PC, and the crash reports' deletion: in Memory from now on, in
    // Disk from the reading that sets `changed` or a failed process the write gate does not answer
    // Disk for (the hook it sets on the protection state; RV-G2-C1). In Memory, the InPrivate check
    // (src/webview_env.rs; §3.2, §3.4, §3.10). Until the check has its result, a sign-in and the
    // status wait for it (src/commands.rs). Elsewhere than Windows nothing more is checked.
    #[cfg(windows)]
    webview_env::win::attach_guards(&window, mode, &guards, reports)?;
    #[cfg(not(windows))]
    app.state::<Shell>().protection.check.set(Ok(()));
    // Placed while hidden, with its frame measured on the built window: where it was last left, or
    // centred. From its first show on, its changes are saved once quiet, at close and before an
    // update (the app's window events, in src/lib.rs, and update_install).
    let main = window.as_ref().window();
    window_state::restore(&main, &recorder, Sizes::of(window_config));
    window_state::spawn_writer(main, Arc::clone(&recorder), changes);
    app.manage(Arc::clone(&recorder));
    // The fallback. Window calls from another thread are sent to the main thread's event loop.
    std::thread::spawn(move || {
        std::thread::sleep(FALLBACK);
        if shown.fire() {
            show(&window, &recorder);
        }
    });
    Ok(())
}

/// Lets exactly one of the two paths that may show the window, the first page load and the
/// fallback, show it. A later load (a reload, a navigation) changes nothing, so a window the member
/// has minimised stays minimised.
#[derive(Debug, Default)]
pub struct ShowOnce(AtomicBool);

impl ShowOnce {
    /// True for the first call only, whichever thread makes it.
    pub fn fire(&self) -> bool {
        !self.0.swap(true, Ordering::AcqRel)
    }
}

/// Whether a page load shows the window: a document from the app's own origin has finished
/// loading (WebView2's NavigationCompleted, WebKitGTK's load-changed Finished). By then its HTML,
/// its stylesheet and its module scripts are in, so index.html's first frame is drawn on the
/// theme's background. A load that fails also finishes, so an error shows rather than no window.
pub fn should_show(event: PageLoadEvent, url: &Url, origins: &AppOrigins) -> bool {
    event == PageLoadEvent::Finished && origins.contains(url)
}

/// Shows the window, and nothing more: no call to take the focus. On Windows, tao's focus call can
/// send a synthetic Alt key press to win the foreground (over a full-screen game, say); Windows' own
/// rules decide between giving the new window the focus and flashing its taskbar button. Recording
/// its size and position starts here, so that the show's own changes (a maximised window maximises
/// as it is shown) are recorded, and the placement before it is not taken for the member's.
fn show<R: Runtime>(window: &WebviewWindow<R>, recorder: &Recorder) {
    recorder.start();
    // A window that is already gone cannot be shown, and there is nothing else to do. Shown, it is
    // in sight for the connection state, unless it is minimised or the session locked.
    if window.show().is_ok() {
        window.state::<Shell>().connection.hidden(false);
    }
}

/// The numbers of the Windows messages the connection state follows, and of their events
/// (WinUser.h; the Windows tests hold them equal to windows-sys's). Only Windows sends them; the
/// tests read them everywhere.
#[cfg_attr(not(windows), allow(dead_code))]
pub mod messages {
    /// Sent to a window registered with `WTSRegisterSessionNotification`.
    pub const WM_WTSSESSION_CHANGE: u32 = 0x02B1;
    pub const WTS_SESSION_LOCK: usize = 0x7;
    pub const WTS_SESSION_UNLOCK: usize = 0x8;
    /// Sent to every top-level window.
    pub const WM_POWERBROADCAST: u32 = 0x0218;
    pub const PBT_APMSUSPEND: usize = 0x4;
    /// Sent at every resume from sleep, whatever woke the PC.
    pub const PBT_APMRESUMEAUTOMATIC: usize = 0x12;
}

/// Tells the connection state what a window message says of the window's visibility (client.md
/// 3.8): the Windows session locked or unlocked, the PC suspending or resuming. Any other message,
/// or another event of these two, says nothing. Whether it said something.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn follow_message(connection: &Connection, message: u32, wparam: usize) -> bool {
    use messages::*;
    match (message, wparam) {
        (WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK) => connection.session_locked(true),
        (WM_WTSSESSION_CHANGE, WTS_SESSION_UNLOCK) => connection.session_locked(false),
        (WM_POWERBROADCAST, PBT_APMSUSPEND) => connection.suspended(true),
        (WM_POWERBROADCAST, PBT_APMRESUMEAUTOMATIC) => connection.suspended(false),
        _ => return false,
    }
    true
}

/// The window's subclass on Windows (comctl32's `SetWindowSubclass`, as tao and wry subclass the
/// window too): it gives `follow_message` every message the window receives, and passes each on
/// unchanged. It registers the window for the session's lock and unlock, and unregisters it as the
/// window is destroyed. Phase 12 reuses it to hide the web view (client.md 3.8).
#[cfg(windows)]
pub mod subclass {
    use std::sync::Arc;

    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::RemoteDesktop::{
        WTSRegisterSessionNotification, WTSUnRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
    };
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{WM_DESTROY, WM_NCDESTROY};

    use crate::connection::Connection;

    /// The subclass's id on the window. A subclass is known by its procedure and its id together,
    /// so tao's and wry's own are apart from it.
    const ID: usize = 1;

    /// A development build's note when the window could not be registered for the session's lock.
    const UNREGISTERED: &str =
        "the window does not follow the Windows session's lock; it counts as unlocked";

    /// Installs the subclass on `window`, which must belong to the calling thread, holding
    /// `connection` until the window is destroyed. The window is registered for the session's lock
    /// and unlock, and tried once more if that fails; if it fails again, the session counts as
    /// unlocked, and a development build says so. Whether the subclass is installed.
    pub fn install(window: HWND, connection: Arc<Connection>) -> bool {
        let data = Arc::into_raw(connection);
        // SAFETY: `window` is a window of this thread, and `follow` has the procedure's signature.
        // The reference `data` holds is let go at WM_NCDESTROY, the window's last message, or below
        // if the subclass is not installed.
        let installed = unsafe { SetWindowSubclass(window, Some(follow), ID, data as usize) } != 0;
        if !installed {
            // SAFETY: `data` came from `Arc::into_raw` above, and nothing else holds it.
            drop(unsafe { Arc::from_raw(data) });
        }
        // SAFETY: registering takes the window's handle alone.
        let registered = installed
            && unsafe {
                WTSRegisterSessionNotification(window, NOTIFY_FOR_THIS_SESSION) != 0
                    || WTSRegisterSessionNotification(window, NOTIFY_FOR_THIS_SESSION) != 0
            };
        if !registered && cfg!(debug_assertions) {
            eprintln!("{UNREGISTERED}");
        }
        installed
    }

    /// The subclass's procedure: `data` is the connection state's reference that `install` made.
    unsafe extern "system" fn follow(
        window: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        id: usize,
        data: usize,
    ) -> LRESULT {
        // SAFETY: the reference lives until WM_NCDESTROY, below, and this is the only use of it
        // before then.
        let connection = unsafe { &*(data as *const Connection) };
        super::follow_message(connection, message, wparam);
        match message {
            // SAFETY: the window still exists while it handles WM_DESTROY.
            WM_DESTROY => unsafe {
                WTSUnRegisterSessionNotification(window);
            },
            // The window's last message: the subclass goes, and its reference with it, once.
            // SAFETY: this procedure and `id` are the subclass `install` made; `data` came from
            // `Arc::into_raw`, and nothing uses it after this.
            WM_NCDESTROY => unsafe {
                RemoveWindowSubclass(window, Some(follow), id);
                drop(Arc::from_raw(data as *const Connection));
            },
            _ => {}
        }
        // SAFETY: the window's next procedure, with the message as it came.
        unsafe { DefSubclassProc(window, message, wparam, lparam) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Clock;
    use crate::connection::{Connection, WakeKind};
    use std::sync::Barrier;

    #[test]
    fn the_window_is_shown_once_when_the_page_load_and_the_fallback_race() {
        for _ in 0..500 {
            let once = Arc::new(ShowOnce::default());
            let start = Arc::new(Barrier::new(2));
            let racers: Vec<_> = (0..2)
                .map(|_| {
                    let (once, start) = (Arc::clone(&once), Arc::clone(&start));
                    std::thread::spawn(move || {
                        start.wait();
                        once.fire()
                    })
                })
                .collect();
            let fired = racers
                .into_iter()
                .map(|racer| racer.join().unwrap())
                .filter(|&fired| fired)
                .count();
            assert_eq!(fired, 1);
            assert!(!once.fire(), "and never again afterwards");
        }
    }

    /// A connection state on a still clock: only the messages move it.
    fn still() -> Connection {
        let connection = Connection::new(Clock::new(|| 0, || Duration::ZERO), 0);
        connection.hidden(false);
        connection
    }

    #[test]
    fn the_session_s_lock_and_the_pc_s_sleep_take_the_window_out_of_sight() {
        use messages::*;
        let connection = still();
        let seen = |connection: &Connection| {
            let snapshot = connection.snapshot();
            (snapshot.visible, snapshot.wake.map(|wake| wake.kind))
        };
        assert_eq!(seen(&connection), (true, Some(WakeKind::Shown)));
        assert!(follow_message(
            &connection,
            WM_WTSSESSION_CHANGE,
            WTS_SESSION_LOCK
        ));
        assert_eq!(seen(&connection), (false, Some(WakeKind::Shown)));
        assert!(follow_message(
            &connection,
            WM_WTSSESSION_CHANGE,
            WTS_SESSION_UNLOCK
        ));
        assert_eq!(seen(&connection), (true, Some(WakeKind::Unlock)));
        assert!(follow_message(
            &connection,
            WM_POWERBROADCAST,
            PBT_APMSUSPEND
        ));
        assert_eq!(seen(&connection), (false, Some(WakeKind::Unlock)));
        assert!(follow_message(
            &connection,
            WM_POWERBROADCAST,
            PBT_APMRESUMEAUTOMATIC
        ));
        assert_eq!(seen(&connection), (true, Some(WakeKind::Resume)));
        // Any other message, or another event of these two, tells it nothing.
        let version = connection.snapshot().version;
        for (message, wparam) in [
            (WM_WTSSESSION_CHANGE, 0x1), // WTS_CONSOLE_CONNECT
            (WM_WTSSESSION_CHANGE, 0x5), // WTS_SESSION_LOGON
            (WM_POWERBROADCAST, 0x7),    // PBT_APMRESUMESUSPEND
            (WM_POWERBROADCAST, 0xA),    // PBT_APMPOWERSTATUSCHANGE
            (0x0005, 0x1),               // WM_SIZE, SIZE_MINIMIZED
            (0x0018, 0x0),               // WM_SHOWWINDOW, hidden
            (WM_POWERBROADCAST + 1, PBT_APMSUSPEND),
        ] {
            assert!(
                !follow_message(&connection, message, wparam),
                "{message:#x} {wparam:#x}"
            );
        }
        assert_eq!(connection.snapshot().version, version);
    }

    #[test]
    fn only_a_finished_load_from_the_app_s_origin_shows_the_window() {
        let url = |s: &str| Url::parse(s).unwrap();
        let app = [url("tauri://localhost")];
        let origins = AppOrigins::from_urls(&app);
        let page = url("tauri://localhost/");
        assert!(should_show(PageLoadEvent::Finished, &page, &origins));
        assert!(should_show(
            PageLoadEvent::Finished,
            &url("tauri://localhost/team?tab=roster"),
            &origins
        ));
        assert!(!should_show(PageLoadEvent::Started, &page, &origins));
        for other in [
            "https://example.com/",
            "https://tauri.localhost/",
            "about:blank",
        ] {
            assert!(
                !should_show(PageLoadEvent::Finished, &url(other), &origins),
                "{other}"
            );
        }
    }
}

/// The subclass on a window of the test's own: hidden, of a class named after the test process,
/// sent the messages directly (`SendMessageW` to a window of the same thread runs its procedure at
/// once). Nothing here locks the session, sleeps the PC or touches the app's window.
#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use crate::commands::Clock;
    use crate::connection::{Connection, WakeKind};
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, RegisterClassW, SendMessageW,
        UnregisterClassW, PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, PBT_APMSUSPEND,
        WM_POWERBROADCAST, WM_WTSSESSION_CHANGE, WNDCLASSW, WS_OVERLAPPEDWINDOW,
        WTS_CONSOLE_CONNECT, WTS_SESSION_LOCK, WTS_SESSION_UNLOCK,
    };

    #[test]
    fn the_message_numbers_are_windows_own() {
        assert_eq!(messages::WM_WTSSESSION_CHANGE, WM_WTSSESSION_CHANGE);
        assert_eq!(messages::WTS_SESSION_LOCK, WTS_SESSION_LOCK as usize);
        assert_eq!(messages::WTS_SESSION_UNLOCK, WTS_SESSION_UNLOCK as usize);
        assert_eq!(messages::WM_POWERBROADCAST, WM_POWERBROADCAST);
        assert_eq!(messages::PBT_APMSUSPEND, PBT_APMSUSPEND as usize);
        assert_eq!(
            messages::PBT_APMRESUMEAUTOMATIC,
            PBT_APMRESUMEAUTOMATIC as usize
        );
    }

    /// A hidden window of a class of its own, destroyed with its class when dropped.
    struct TestWindow {
        class: Vec<u16>,
        window: HWND,
    }

    impl TestWindow {
        fn new(test: &str) -> Self {
            let name = format!(
                "app.uniiverse.desktop.unit-test.{}.{test}",
                std::process::id()
            );
            let class: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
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

        fn send(&self, message: u32, wparam: u32) {
            // SAFETY: the window is this test's own, made on this thread, and still exists.
            unsafe { SendMessageW(self.window, message, wparam as usize, 0) };
        }
    }

    impl Drop for TestWindow {
        fn drop(&mut self) {
            // SAFETY: the window and its class are this test's own, made on this thread.
            unsafe {
                DestroyWindow(self.window);
                UnregisterClassW(self.class.as_ptr(), GetModuleHandleW(std::ptr::null()));
            }
        }
    }

    #[test]
    fn the_subclass_follows_the_session_s_lock_and_the_pc_s_sleep_until_the_window_goes() {
        let connection = Arc::new(Connection::new(Clock::new(|| 0, || Duration::ZERO), 0));
        connection.hidden(false);
        let seen = || {
            let snapshot = connection.snapshot();
            (snapshot.visible, snapshot.wake.map(|wake| wake.kind))
        };
        let window = TestWindow::new("subclass");
        assert!(subclass::install(window.window, Arc::clone(&connection)));
        assert_eq!(Arc::strong_count(&connection), 2, "held by the subclass");
        window.send(WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK);
        assert_eq!(seen(), (false, Some(WakeKind::Shown)));
        window.send(WM_WTSSESSION_CHANGE, WTS_SESSION_UNLOCK);
        assert_eq!(seen(), (true, Some(WakeKind::Unlock)));
        window.send(WM_POWERBROADCAST, PBT_APMSUSPEND);
        assert_eq!(seen(), (false, Some(WakeKind::Unlock)));
        window.send(WM_POWERBROADCAST, PBT_APMRESUMEAUTOMATIC);
        assert_eq!(seen(), (true, Some(WakeKind::Resume)));
        let version = connection.snapshot().version;
        window.send(WM_POWERBROADCAST, PBT_APMRESUMESUSPEND);
        window.send(WM_WTSSESSION_CHANGE, WTS_CONSOLE_CONNECT);
        assert_eq!(connection.snapshot().version, version, "nothing else");
        // Destroyed: the subclass lets go of the state, and the window's messages reach it no more.
        drop(window);
        assert_eq!(Arc::strong_count(&connection), 1, "let go at WM_NCDESTROY");
    }
}
