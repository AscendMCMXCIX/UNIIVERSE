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

// The version has one source, apps/desktop/package.json, and the icons are the files the build
// uses and no others (apps/desktop/README.md).

fn read_bytes(path: &str) -> Vec<u8> {
    let full = format!("{}/{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read(&full).unwrap_or_else(|e| panic!("{full}: {e}"))
}

#[test]
fn the_version_has_one_source_package_json() {
    let config = read("tauri.conf.json");
    assert_eq!(
        config["version"], "../package.json",
        "tauri.conf.json takes the version from apps/desktop/package.json"
    );
    let package = read("../package.json");
    let version = package["version"]
        .as_str()
        .expect("package.json has a version");
    // Tauri resolves the path from the configuration's folder: codegen sets the working directory
    // there before it parses the configuration, and cargo runs tauri-build's build script there.
    // Its parser reads the file and requires a semver version, which it writes back canonically.
    std::env::set_current_dir(env!("CARGO_MANIFEST_DIR")).unwrap();
    let parsed: tauri::utils::config::Config = serde_json::from_value(config)
        .unwrap_or_else(|e| panic!("Tauri's parser refuses tauri.conf.json: {e}"));
    assert_eq!(parsed.version.as_deref(), Some(version));
    assert_eq!(
        env!("CARGO_PKG_VERSION"),
        version,
        "Cargo.toml's version mirrors package.json's"
    );
}

#[test]
fn the_server_client_is_given_the_app_s_package_version() {
    // run() starts the event loop, so no test calls it: its wiring is held by text, as
    // every_granted_command_is_one_the_app_registers holds the command list. The User-Agent built
    // from the version is tested in tests/server_client.rs.
    let lib =
        std::fs::read_to_string(format!("{}/src/lib.rs", env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert!(lib.contains("let version = context.package_info().version.to_string();"));
    assert!(lib.contains("server: server_client(&version),"));
}

#[test]
fn a_version_bump_in_package_json_alone_rebuilds_the_app() {
    // tauri-build watches the configuration files and TAURI_CONFIG, not the file the version
    // points to.
    let build =
        std::fs::read_to_string(format!("{}/build.rs", env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert!(build.contains(r#"println!("cargo:rerun-if-changed=../package.json");"#));
}

/// A PNG's width, height, bit depth and colour type, from its IHDR chunk, which comes first.
fn png_header(bytes: &[u8]) -> Option<(u32, u32, u8, u8)> {
    if bytes.len() < 29
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || &bytes[8..16] != b"\0\0\0\x0dIHDR"
    {
        return None;
    }
    let be32 = |i: usize| u32::from_be_bytes(bytes[i..i + 4].try_into().unwrap());
    Some((be32(16), be32(20), bytes[24], bytes[25]))
}

/// RGBA with 8 bits a channel: what Tauri's icon loading takes (codegen panics on a PNG that is
/// not RGBA, and `tauri::image::Image` holds 4 bytes a pixel).
const RGBA8: (u8, u8) = (8, 6);

/// The size a PNG icon's name declares: `WxH.png`, or `WxH@Nx.png` for N times as many pixels.
fn declared_size(name: &str) -> (u32, u32) {
    let parse = || {
        let stem = name.strip_prefix("icons/")?.strip_suffix(".png")?;
        let (dimensions, scale) = match stem.split_once('@') {
            Some((dimensions, scale)) => (dimensions, scale.strip_suffix('x')?.parse().ok()?),
            None => (stem, 1),
        };
        let (width, height) = dimensions.split_once('x')?;
        Some((
            width.parse::<u32>().ok()? * scale,
            height.parse::<u32>().ok()? * scale,
        ))
    };
    parse().unwrap_or_else(|| panic!("{name}: a PNG icon is named WxH.png or WxH@Nx.png"))
}

/// The layers of an ICO file: the size its directory gives each (0 means 256), and the image's
/// own width, height and whether it is 32-bit (a PNG layer: RGBA, 8 bits a channel; a bitmap
/// layer: 32 bits a pixel, its height doubled for the mask).
fn ico_layers(bytes: &[u8]) -> Vec<(u32, u32, u32, bool)> {
    let le16 = |i: usize| u16::from_le_bytes(bytes[i..i + 2].try_into().unwrap());
    let le32 = |i: usize| u32::from_le_bytes(bytes[i..i + 4].try_into().unwrap());
    assert_eq!(
        (le16(0), le16(2)),
        (0, 1),
        "an icon file: reserved 0, type 1"
    );
    (0..usize::from(le16(4)))
        .map(|n| {
            let entry = 6 + 16 * n;
            let (width, height) = (u32::from(bytes[entry]), u32::from(bytes[entry + 1]));
            assert_eq!(width, height, "layer {n} is square");
            let size = if width == 0 { 256 } else { width };
            let (length, offset) = (le32(entry + 8) as usize, le32(entry + 12) as usize);
            let image = bytes
                .get(offset..offset + length)
                .unwrap_or_else(|| panic!("layer {n} lies inside the file"));
            if let Some((w, h, depth, colour)) = png_header(image) {
                (size, w, h, (depth, colour) == RGBA8)
            } else {
                assert!(image.len() >= 40, "layer {n} has a bitmap header");
                let i32_at = |i: usize| i32::from_le_bytes(image[i..i + 4].try_into().unwrap());
                let bits = u16::from_le_bytes(image[14..16].try_into().unwrap());
                (
                    size,
                    i32_at(4).unsigned_abs(),
                    i32_at(8).unsigned_abs() / 2,
                    bits == 32,
                )
            }
        })
        .collect()
}

fn bundle_icons(config: &Value) -> Vec<String> {
    config["bundle"]["icon"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i.as_str().unwrap().to_owned())
        .collect()
}

/// The files in icons/, as the configuration names them (`icons/<name>`); it holds no folder.
fn icon_files() -> std::collections::BTreeSet<String> {
    std::fs::read_dir(format!("{}/icons", env!("CARGO_MANIFEST_DIR")))
        .unwrap()
        .map(|e| {
            let e = e.unwrap();
            assert!(e.file_type().unwrap().is_file(), "{:?} is a file", e.path());
            format!("icons/{}", e.file_name().to_string_lossy())
        })
        .collect()
}

#[test]
fn every_bundle_icon_exists_and_each_png_is_rgba_at_its_declared_size() {
    let config = read("tauri.conf.json");
    let icons = bundle_icons(&config);
    assert!(!icons.is_empty());
    for icon in &icons {
        let bytes = read_bytes(icon);
        if icon.ends_with(".png") {
            let (width, height, depth, colour) =
                png_header(&bytes).unwrap_or_else(|| panic!("{icon} is a PNG"));
            assert_eq!((width, height), declared_size(icon), "{icon}");
            assert_eq!((depth, colour), RGBA8, "{icon} is RGBA, 8 bits a channel");
        }
    }
}

#[test]
fn icon_ico_is_the_only_ico_and_holds_the_windows_sizes() {
    // Windows takes the exe's icon, which is also the window's, from the first .ico in bundle.icon
    // (tauri-build), and the installer's from installerIcon.
    let config = read("tauri.conf.json");
    let icons = bundle_icons(&config);
    let icos: Vec<&String> = icons.iter().filter(|i| i.ends_with(".ico")).collect();
    assert_eq!(icos, ["icons/icon.ico"]);
    let present: Vec<String> = icon_files()
        .into_iter()
        .filter(|f| f.ends_with(".ico"))
        .collect();
    assert_eq!(present, ["icons/icon.ico"], "the only .ico in icons/");
    assert_eq!(
        config["bundle"]["windows"]["nsis"]["installerIcon"],
        "icons/icon.ico"
    );
    let mut sizes = Vec::new();
    for (size, width, height, rgba) in ico_layers(&read_bytes("icons/icon.ico")) {
        assert_eq!((width, height), (size, size), "the {size} px layer's image");
        assert!(rgba, "the {size} px layer is 32-bit");
        sizes.push(size);
    }
    sizes.sort_unstable();
    assert_eq!(sizes, [16, 24, 32, 48, 64, 256]);
}

#[test]
fn no_file_in_icons_goes_unreferenced() {
    // Regenerating the set (apps/desktop/README.md) writes many more files than the build uses:
    // only the referenced ones are kept.
    let config = read("tauri.conf.json");
    let mut referenced: std::collections::BTreeSet<String> =
        bundle_icons(&config).into_iter().collect();
    referenced.insert(
        config["bundle"]["windows"]["nsis"]["installerIcon"]
            .as_str()
            .unwrap()
            .to_owned(),
    );
    assert_eq!(icon_files(), referenced);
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
