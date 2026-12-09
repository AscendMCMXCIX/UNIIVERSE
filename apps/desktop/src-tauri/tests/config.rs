//! The shell's configuration stays narrow: one capability for the main window granting the app's
//! own six commands and nothing else, a content security policy that lets the web view reach no
//! remote server, no asset protocol, no global Tauri object, the https scheme on Windows
//! (fixed for good: changing it later would move the web view's storage, the local database
//! included, to another origin), and no updater configuration that does not require signed versions.

use serde_json::Value;

fn read(path: &str) -> Value {
    let full = format!("{}/{path}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("{full}: {e}")))
        .unwrap()
}

const COMMANDS: [&str; 6] = [
    "allow-session-status",
    "allow-sign-in",
    "allow-sign-out",
    "allow-server-request",
    "allow-update-check",
    "allow-update-install",
];

#[test]
fn one_capability_grants_the_app_s_commands_and_nothing_else() {
    let dir = format!("{}/capabilities", env!("CARGO_MANIFEST_DIR"));
    let files: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(files, vec!["main.json".to_owned()]);
    let capability = read("capabilities/main.json");
    assert_eq!(capability["windows"], serde_json::json!(["main"]));
    let mut granted: Vec<&str> = capability["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            p.as_str()
                .expect("permissions are plain identifiers, no scopes")
        })
        .collect();
    granted.sort_unstable();
    let mut expected = COMMANDS.to_vec();
    expected.sort_unstable();
    assert_eq!(granted, expected);
    assert!(
        capability.get("remote").is_none(),
        "no remote origin may use the commands"
    );
}

#[test]
fn the_web_view_reaches_no_remote_server_and_runs_no_injected_script() {
    let config = read("tauri.conf.json");
    let app = &config["app"];
    assert_eq!(app["withGlobalTauri"], false);
    assert_eq!(app["security"]["capabilities"], serde_json::json!(["main"]));
    assert_eq!(app["security"]["assetProtocol"]["enable"], false);
    let csp = app["security"]["csp"].as_object().unwrap();
    let directive = |name: &str| {
        csp.get(name)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    for source in directive("connect-src").split_whitespace() {
        assert!(
            ["'self'", "ipc:", "http://ipc.localhost"].contains(&source),
            "connect-src {source}"
        );
    }
    // Scripts: the app's own only. 'wasm-unsafe-eval' lets the database's WebAssembly compile; it
    // does not allow eval or inline scripts.
    for name in ["script-src", "default-src"] {
        for source in directive(name).split_whitespace() {
            assert!(
                ["'self'", "'wasm-unsafe-eval'"].contains(&source),
                "{name} {source}"
            );
        }
    }
    assert_eq!(directive("object-src"), "'none'");
    assert_eq!(directive("frame-src"), "'none'");
    assert!(
        config.get("plugins").is_none(),
        "no plugin configuration in the base build (the updater's key comes with release builds)"
    );
}

#[test]
fn the_main_window_uses_the_https_scheme() {
    let config = read("tauri.conf.json");
    let windows = config["app"]["windows"].as_array().unwrap();
    assert_eq!(windows.len(), 1);
    assert_eq!(windows[0]["label"], "main");
    assert_eq!(windows[0]["useHttpsScheme"], true);
}

#[test]
fn every_granted_command_is_one_the_app_registers() {
    let build =
        std::fs::read_to_string(format!("{}/build.rs", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let lib =
        std::fs::read_to_string(format!("{}/src/lib.rs", env!("CARGO_MANIFEST_DIR"))).unwrap();
    for permission in COMMANDS {
        let command = permission.trim_start_matches("allow-").replace('-', "_");
        assert!(
            build.contains(&format!("\"{command}\"")),
            "build.rs lists {command}"
        );
        assert!(
            lib.contains(&format!("commands::{command},")),
            "lib.rs registers {command}"
        );
    }
}

#[test]
fn an_updater_configuration_if_any_requires_signed_versions() {
    // A development configuration has no updater. One with an update key must also require
    // signatures to name their version, and turn on no `dangerous…` option (src/updates.rs).
    let config = read("tauri.conf.json");
    if let Some(updater) = config.get("plugins").and_then(|p| p.get("updater")) {
        assert!(
            uniiverse_desktop::updates::safe_config(Some(updater)),
            "plugins.updater needs pubkey, requireSignedVersion: true and no dangerous option"
        );
    }
}
