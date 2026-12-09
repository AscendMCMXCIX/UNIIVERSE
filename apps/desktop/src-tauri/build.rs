fn main() {
    // Every command the app defines needs an explicit grant in capabilities/ (an app manifest makes
    // Tauri generate a permission per command instead of allowing them all to every window).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "session_status",
            "sign_in",
            "sign_out",
            "server_request",
            "update_check",
            "update_install",
        ]),
    ))
    .expect("failed to run tauri-build");
}
