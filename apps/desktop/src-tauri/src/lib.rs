//! The UNIIVERSE desktop shell (docs/2.0/decisions/0002-desktop-shell.md): a native window around
//! the desktop client (apps/desktop, the web app's own pages on a local database), the session's
//! credential, the requests to the server, the images from other hosts (`images`, one URI scheme
//! in front of a disk cache), and updates. Narrow by design: the web view reaches only the
//! commands in `commands`, each granted by name in capabilities/main.json, and the image scheme,
//! which answers the main window's image requests alone.

// The native check's clock offset (src/clock_steps.rs; kickoff answer 5.3): only in the native
// check's own builds, with the cut switch's feature, and in the tests.
#[cfg(any(test, feature = "native-check-cuts"))]
pub mod clock_steps;
pub mod commands;
pub mod connection;
pub mod error;
pub mod images;
pub mod instance;
mod links;
mod opener;
pub mod protection;
pub mod secure;
pub mod server;
pub mod session;
pub mod updates;
pub mod web_folder;
pub mod webview_env;
mod window;
mod window_state;

use tauri::http::Request;
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder, Window, WindowEvent};

/// The server this build talks to, fixed when it is built (`UNIIVERSE_SERVER_ORIGIN`); a local
/// development server when unset.
pub const SERVER_ORIGIN: &str = match option_env!("UNIIVERSE_SERVER_ORIGIN") {
    Some(origin) => origin,
    None => "http://127.0.0.1:3000",
};

/// The native side's state (src/commands.rs): the server client for this build's server, and the
/// session record, kept with the running build's identifier and the server's authority.
fn shell(identifier: &str, version: &str) -> commands::Shell {
    let origin = server::parse_origin(SERVER_ORIGIN);
    let server = origin
        .clone()
        .and_then(|origin| server::ServerClient::new(origin, version, server::Timeouts::default()));
    // The session is the running build's own with this server: the test shell's is never the
    // release shell's, and a server on another port of the same host has its own.
    let sessions = origin.and_then(|origin| {
        let authority = secure::authority(&origin);
        session::Sessions::start(secure::platform_session_store(identifier, &authority)?)
    });
    commands::Shell::new(server, sessions, commands::Clock::system())
}

/// The app's setup: the window first (src/window.rs: the instance lock, then the main window),
/// then the session's work that waits for it, in the background: the pending end and the start's
/// end check (src/commands.rs). In the native check's own builds, the clock offset's reader too
/// (src/clock_steps.rs), after the window, so that a second launch, which exits there, never
/// starts it.
fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    window::setup(app)?;
    #[cfg(feature = "native-check-cuts")]
    clock_steps::start_from_environment(&app.state::<commands::Shell>().connection);
    commands::after_window(app.handle());
    Ok(())
}

/// The windows' events: the main window's size and position are saved as it moves, resizes and
/// closes (src/window_state.rs), and its regaining focus may start an end check (src/commands.rs).
fn window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    window_state::on_window_event(window, event);
    commands::on_window_event(window, event);
}

/// The image scheme's handler: each request is answered on Tauri's async runtime by
/// `images::Images::serve`, behind a guard that answers an empty 500 if nothing else does (a
/// request whose responder is dropped unanswered would never finish), and the image is kept on
/// disk after its answer.
fn image_request<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    let label = context.webview_label().to_owned();
    let guard = images::ResponderGuard::new(Box::new(move |response| responder.respond(response)));
    tauri::async_runtime::spawn(async move {
        let images = app.state::<images::Images>();
        let shell = app.state::<commands::Shell>();
        let paths = app.clone();
        let cache_dir = move || paths.path().app_cache_dir().ok();
        // Members' pictures through the live session alone, in a process that holds the instance
        // lock (P8D-08), and only where the window uses that session (`PictureGate::live_token`:
        // none for a record its status blocks, RV-D-A1).
        let held = app.try_state::<instance::InstanceLock>().is_some();
        let upstream = shell.upstream(held);
        let (response, pending) = images.serve(upstream, &label, &request, cache_dir).await;
        guard.respond(response);
        // A member's picture goes to the disk only where the drive's protection lets it (8ab).
        let gate: &dyn server::PictureGate = &*shell;
        pending.keep(Some(gate), held).await;
    });
}

pub fn run() {
    server::install_crypto_provider();
    let context = tauri::generate_context!();
    // The app's version has one source, apps/desktop/package.json: tauri.conf.json's version
    // points to it, and Cargo.toml's is a mirror that tests/config.rs holds equal. The server's
    // requests and the image sources' User-Agent name it (K11).
    let version = context.package_info().version.to_string();
    // The running build's identifier: tauri.conf.json's, or the test shell's own
    // (tauri.test.conf.json). Its session's credentials are named after it and the server's
    // authority (src/secure.rs), as its data folder, instance lock and window class are named
    // after it.
    let identifier = context.config().identifier.clone();
    let mut builder = tauri::Builder::default();
    if updates::configured(context.config()) {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    builder
        .setup(setup)
        .on_window_event(window_event)
        .manage(shell(&identifier, &version))
        // Images from other hosts, through one scheme in front of a disk cache (src/images). Tauri
        // attaches it to every web view; `serve` answers the main window alone.
        .manage(images::Images::new(&version))
        .register_asynchronous_uri_scheme_protocol(images::SCHEME, image_request)
        .invoke_handler(tauri::generate_handler![
            commands::session_status,
            commands::sign_in,
            commands::sign_out,
            commands::server_request,
            commands::update_check,
            commands::update_install,
            commands::connection_state,
        ])
        .build(context)
        .expect("error while running the UNIIVERSE desktop app")
        // At exit: the last deletion of WebView2's crash reports, where they are deleted (Memory,
        // or Disk once its copy may not stay; src/webview_env.rs).
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                webview_env::at_exit(app);
            }
        });
}
