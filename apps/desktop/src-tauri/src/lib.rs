//! The UNIIVERSE desktop shell (docs/2.0/decisions/0002-desktop-shell.md): a native window around
//! the desktop client (apps/desktop, the web app's own pages on a local database), the session's
//! credential, the requests to the server, the images from other hosts (`images`, one URI scheme
//! in front of a disk cache), and updates. Narrow by design: the web view reaches only the
//! commands in `commands`, each granted by name in capabilities/main.json, and the image scheme,
//! which answers the main window's image requests alone.

mod commands;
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
mod window;
mod window_state;

use std::sync::Mutex;

use tauri::http::Request;
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

/// The server this build talks to, fixed when it is built (`UNIIVERSE_SERVER_ORIGIN`); a local
/// development server when unset.
pub const SERVER_ORIGIN: &str = match option_env!("UNIIVERSE_SERVER_ORIGIN") {
    Some(origin) => origin,
    None => "http://127.0.0.1:3000",
};

fn server_client(
    identifier: &str,
    version: &str,
) -> std::result::Result<server::ServerClient, String> {
    let origin = server::parse_origin(SERVER_ORIGIN).map_err(|e| e.to_string())?;
    // The session is the running build's own with this server: the test shell's is never the
    // release shell's, and a server on another port of the same host has its own.
    let authority = secure::authority(&origin);
    let tokens = secure::platform_token_store(identifier, &authority).map_err(|e| e.to_string())?;
    server::ServerClient::new(origin, tokens, version).map_err(|e| e.to_string())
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
        let (response, pending) = images
            .serve(shell.server.as_ref().ok(), &label, &request, cache_dir)
            .await;
        guard.respond(response);
        pending.keep().await;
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
        .setup(window::setup)
        // The main window's size and position are saved as it moves, resizes and closes
        // (src/window_state.rs).
        .on_window_event(window_state::on_window_event)
        .manage(commands::Shell {
            server: server_client(&identifier, &version),
            pending_update: Mutex::new(None),
        })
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
        ])
        .run(context)
        .expect("error while running the UNIIVERSE desktop app");
}
