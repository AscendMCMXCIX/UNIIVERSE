//! The commands the web view may call, each granted by name in capabilities/main.json. Nothing
//! else of the native side is reachable from it: no file system, shell, process, HTTP or updater
//! plugin permissions are granted.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_updater::Update;

use crate::error::{Error, Result};
use crate::server::{Reply, ServerClient};
use crate::updates::{self, UpdateInfo};
use crate::window_state;

/// The native side's state: the server client (None when this build's server address or the
/// credential store is unusable, with the reason) and an update found but not yet installed.
pub struct Shell {
    pub server: std::result::Result<ServerClient, String>,
    pub pending_update: Mutex<Option<Update>>,
}

impl Shell {
    fn server(&self) -> Result<&ServerClient> {
        self.server
            .as_ref()
            .map_err(|reason| Error::Origin(reason.clone()))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStatus {
    pub signed_in: bool,
    pub server: String,
    pub updates: bool,
}

#[tauri::command]
pub fn session_status(app: AppHandle, shell: State<'_, Shell>) -> Result<SessionStatus> {
    let server = shell.server()?;
    Ok(SessionStatus {
        signed_in: server.signed_in()?,
        server: server.origin().origin().ascii_serialization(),
        updates: updates::configured(app.config()),
    })
}

#[tauri::command]
pub async fn sign_in(shell: State<'_, Shell>, username: String, password: String) -> Result<Reply> {
    shell.server()?.sign_in(&username, &password).await
}

#[tauri::command]
pub async fn sign_out(shell: State<'_, Shell>) -> Result<()> {
    shell.server()?.sign_out().await
}

#[tauri::command]
pub async fn server_request(
    shell: State<'_, Shell>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Reply> {
    shell.server()?.request(&method, &path, body).await
}

#[tauri::command]
pub async fn update_check(app: AppHandle, shell: State<'_, Shell>) -> Result<Option<UpdateInfo>> {
    let server = shell.server()?;
    let token = server.token_for_updates()?;
    let update = updates::check(&app, server, token).await?;
    let info = update.as_ref().map(updates::info);
    *shell
        .pending_update
        .lock()
        .map_err(|_| Error::Update("state unavailable".into()))? = update;
    Ok(info)
}

#[tauri::command]
pub async fn update_install(app: AppHandle, shell: State<'_, Shell>) -> Result<()> {
    let update = shell
        .pending_update
        .lock()
        .map_err(|_| Error::Update("state unavailable".into()))?
        .take()
        .ok_or_else(|| Error::Update("no update to install; check first".into()))?;
    // The window's size and position first: on Windows the installer starts and the process exits
    // inside download_and_install, with no window event or exit handler after it.
    window_state::save_now(&app);
    // Downloads, verifies the signature against the build's public key, then runs the installer.
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| Error::Update(e.to_string()))?;
    app.restart();
}
