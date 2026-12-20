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

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{App, Manager, Runtime, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use crate::commands::Shell;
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
            if should_show(page.event(), page.url(), &origins) && first_load.fire() {
                show(&window, &first_show);
            }
        })
        .build()?;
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
    // A window that is already gone cannot be shown, and there is nothing else to do.
    let _ = window.show();
}

#[cfg(test)]
mod tests {
    use super::*;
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
