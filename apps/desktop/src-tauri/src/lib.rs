//! The UNIIVERSE desktop shell (docs/2.0/decisions/0002-desktop-shell.md): a native window around
//! the desktop client (apps/desktop, the web app's own pages on a local database), the session's
//! credential, the requests to the server, and updates. Narrow by design: the web view reaches
//! only the commands in `commands`, each granted by name in capabilities/main.json.

mod commands;
pub mod error;
pub mod instance;
mod links;
mod opener;
pub mod secure;
pub mod server;
pub mod updates;
mod window;
mod window_state;

use std::sync::Mutex;

/// The server this build talks to, fixed when it is built (`UNIIVERSE_SERVER_ORIGIN`); a local
/// development server when unset.
pub const SERVER_ORIGIN: &str = match option_env!("UNIIVERSE_SERVER_ORIGIN") {
    Some(origin) => origin,
    None => "http://127.0.0.1:3000",
};

fn server_client(version: &str) -> std::result::Result<server::ServerClient, String> {
    let origin = server::parse_origin(SERVER_ORIGIN).map_err(|e| e.to_string())?;
    let host = origin.host_str().unwrap_or_default().to_owned();
    let tokens = secure::platform_token_store(&host).map_err(|e| e.to_string())?;
    server::ServerClient::new(origin, tokens, version).map_err(|e| e.to_string())
}

pub fn run() {
    server::install_crypto_provider();
    let context = tauri::generate_context!();
    // The app's version has one source, apps/desktop/package.json: tauri.conf.json's version
    // points to it, and Cargo.toml's is a mirror that tests/config.rs holds equal.
    let version = context.package_info().version.to_string();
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
            server: server_client(&version),
            pending_update: Mutex::new(None),
        })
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
