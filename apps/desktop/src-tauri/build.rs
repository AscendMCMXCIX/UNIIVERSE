fn main() {
    // The app's version is read from ../package.json (tauri.conf.json's "version" points there),
    // but tauri-build watches only the configuration files and TAURI_CONFIG: without this line a
    // version bump in package.json alone would leave the previous version compiled in.
    println!("cargo:rerun-if-changed=../package.json");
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
            "connection_state",
        ]),
    ))
    .expect("failed to run tauri-build");
}
