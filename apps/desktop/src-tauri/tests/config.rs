//! The shell's configuration stays narrow: one capability for the main window granting the app's
//! own seven commands and nothing else, a content security policy that lets the web view's commands
//! through Tauri's IPC protocol and reach no remote server, and load no image from another host but
//! through the shell's image scheme, no
//! asset protocol, no global Tauri object, the https scheme on Windows
//! (fixed for good: changing it later would move the web view's storage, the local database
//! included, to another origin), and no updater configuration that does not require signed versions.
//! The main window is the shell's to build and show (docs/2.0/decisions/0016-window-and-shell.md),
//! its navigation goes through the shell's policy, its native title stays the product's name, its
//! web view's general autofill is off (D4 #2), and release builds have no developer tools. The app
//! keeps to one instance, a second launch looks for
//! the app's own window alone, by a class that is the running build's identifier, and only a process
//! that holds the instance lock reads or writes the session. The window is
//! placed while hidden, where it was last left, its size and position are recorded from its first
//! show on, and they are saved before an update's installer starts. The shell prints no address.
//! The server client's reqwest declares the system proxy itself.

use serde_json::Value;

fn read(path: &str) -> Value {
    let full = format!("{}/{path}", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("{full}: {e}")))
        .unwrap()
}

fn text(path: &str) -> String {
    let full = format!("{}/{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&full).unwrap_or_else(|e| panic!("{full}: {e}"))
}

/// Every Rust source file under src/, with its path, however deep.
fn sources() -> Vec<(String, String)> {
    fn walk(dir: &std::path::Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let source = std::fs::read_to_string(&path).unwrap();
                out.push((path.display().to_string(), source));
            }
        }
    }
    let mut out = Vec::new();
    walk(
        &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut out,
    );
    assert!(out.len() > 1, "the sources were found");
    out
}

const COMMANDS: [&str; 7] = [
    "allow-session-status",
    "allow-sign-in",
    "allow-sign-out",
    "allow-server-request",
    "allow-update-check",
    "allow-update-install",
    // Phase 9's connection state (src/connection.rs; client.md 3.8): its own command, with its
    // own permission (PLAN-phase9.md 9ab).
    "allow-connection-state",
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

/// The IPC sources connect-src must hold: every native command travels by Tauri's custom protocol,
/// ipc://localhost on Linux and http://ipc.localhost from WebView2, whose https form (the main window
/// uses the https scheme) the http source lets through too (CSP 3; Desktop run 48451022675). Without
/// them Tauri falls back to postMessage for good. build/policy.mjs (CONNECT_SRC) holds the same rule.
const CONNECT_SRC_REQUIRED: [&str; 2] = ["ipc:", "http://ipc.localhost"];
/// All connect-src may hold: the IPC sources and the app's own origin, so that the page's fetch()
/// reaches no server the native side does not mediate.
const CONNECT_SRC_ALLOWED: [&str; 3] = ["'self'", "ipc:", "http://ipc.localhost"];

/// What breaks the connect-src rule: each IPC source the directive lacks (all of them when there is
/// none, and default-src would rule), then each source beyond the allowed ones.
fn connect_src_problems(sources: Option<&str>) -> Vec<String> {
    let sources: Vec<&str> = sources.unwrap_or_default().split_whitespace().collect();
    let lacks = CONNECT_SRC_REQUIRED
        .iter()
        .filter(|source| !sources.contains(source))
        .map(|source| format!("connect-src lacks {source}"));
    let holds = sources
        .iter()
        .filter(|source| !CONNECT_SRC_ALLOWED.contains(source))
        .map(|source| format!("connect-src holds {source}"));
    lacks.chain(holds).collect()
}

#[test]
fn the_connect_src_rule_requires_the_ipc_sources_and_allows_nothing_else() {
    let both_lacking = vec![
        "connect-src lacks ipc:".to_owned(),
        "connect-src lacks http://ipc.localhost".to_owned(),
    ];
    // No connect-src at all: default-src would rule, which lets no IPC request through.
    assert_eq!(connect_src_problems(None), both_lacking);
    // The app's own origin alone.
    assert_eq!(connect_src_problems(Some("'self'")), both_lacking);
    assert_eq!(
        connect_src_problems(Some("'self' ipc:")),
        vec!["connect-src lacks http://ipc.localhost".to_owned()]
    );
    assert_eq!(
        connect_src_problems(Some("'self' http://ipc.localhost")),
        vec!["connect-src lacks ipc:".to_owned()]
    );
    assert_eq!(
        connect_src_problems(Some(
            "'self' ipc: http://ipc.localhost https://ipc.localhost https://example.com"
        )),
        vec![
            "connect-src holds https://ipc.localhost".to_owned(),
            "connect-src holds https://example.com".to_owned(),
        ]
    );
    // 'self' is allowed, not required.
    assert!(connect_src_problems(Some("ipc:  http://ipc.localhost")).is_empty());
    assert!(connect_src_problems(Some("'self' ipc: http://ipc.localhost")).is_empty());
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
    assert_eq!(
        connect_src_problems(csp.get("connect-src").and_then(Value::as_str)),
        Vec::<String>::new()
    );
    // Images: the app's own, data and blob URLs, and the image scheme in both its forms
    // (imagecache://localhost on Linux, https://imagecache.localhost from WebView2 with
    // useHttpsScheme); no remote host, Data Dragon's included: the shell fetches them (src/images).
    assert_eq!(
        directive("img-src"),
        "'self' data: blob: imagecache: https://imagecache.localhost"
    );
    // fetch() cannot read the image scheme: connect-src names neither form.
    assert!(!directive("connect-src").contains("imagecache"));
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
fn the_main_window_turns_general_autofill_off() {
    // D4 #2 (desktop-session §3.6): WebView2's general autofill ("Suggestions") keeps what is typed
    // into a page's forms in the web view's profile (its Web Data). It is off on the main window,
    // where Tauri's default is on. The shell builds the window from this configuration
    // (WebviewWindowBuilder::from_config), which wry turns into ICoreWebView2Settings4's
    // IsGeneralAutofillEnabled, and nothing in the shell sets it again. Password autosave stays at
    // WebView2's default, off: neither Tauri nor wry has a setter for it, and nothing in the shell
    // names it. Its Windows evidence comes with sign-out (8p): LM17's Web Data check, and the
    // calibration run with autofill on, which must fail it.
    let config = read("tauri.conf.json");
    let window = &config["app"]["windows"][0];
    assert_eq!(window["label"], "main");
    assert_eq!(window["generalAutofillEnabled"], false);
    // Read under that name by Tauri's own parser, whose default is on.
    let parse = |value: Value| -> tauri::utils::config::WindowConfig {
        serde_json::from_value(value)
            .unwrap_or_else(|e| panic!("Tauri's parser refuses the window: {e}"))
    };
    assert!(!parse(window.clone()).general_autofill_enabled);
    assert!(
        parse(serde_json::json!({ "label": "main" })).general_autofill_enabled,
        "Tauri's default is on, so the key is what turns it off"
    );
    // Built from the configuration, and set nowhere else.
    let built = text("src/window.rs");
    assert!(built.contains("WebviewWindowBuilder::from_config(app.handle(), window_config)?"));
    for (path, source) in sources() {
        for setting in [
            "general_autofill_enabled",
            "GeneralAutofill",
            "PasswordAutosave",
        ] {
            assert!(!source.contains(setting), "{path} names {setting}");
        }
    }
}

#[test]
fn the_main_window_is_built_by_the_shell_hidden_on_the_theme_s_background() {
    let config = read("tauri.conf.json");
    let window = &config["app"]["windows"][0];
    assert_eq!(window["label"], "main");
    // Built in the shell's setup with its handlers (src/window.rs), not by Tauri before it, and
    // shown by the shell once the first page has loaded.
    assert_eq!(window["create"], false);
    assert_eq!(window["visible"], false);
    // The theme's background (src/platform/shell-config.test.ts holds it equal to the web's) under
    // a dark native title bar, which is kept: no frameless window, so Windows' snap layouts and the
    // system's accessibility stay.
    assert_eq!(window["backgroundColor"], "#0a0b12");
    assert_eq!(window["theme"], "Dark");
    assert_ne!(window["decorations"], false);
    // No class in the configuration: the shell gives the window the running build's identifier as
    // its class (the_window_s_class_is_the_running_identifier_given_by_the_shell). A class here
    // would be overridden, and would name the release build's class in a build with another
    // identifier (the test shell), whose configuration is this one merged with its own keys.
    assert!(
        window.get("windowClassname").is_none(),
        "the window's class comes from the shell, not the configuration"
    );
    assert_eq!(window["title"], "UNIIVERSE");
    assert_eq!(window["width"], 1440);
    assert_eq!(window["height"], 900);
    assert_eq!(window["minWidth"], 768);
    assert_eq!(window["minHeight"], 520);
    assert_eq!(window["center"], true);
    assert_eq!(window["preventOverflow"], true);
    assert!(
        window.get("devtools").is_none(),
        "no devtools setting in the configuration"
    );
    assert_eq!(window["useHttpsScheme"], true);
}

#[test]
fn the_shell_builds_the_window_in_its_setup() {
    // The window first; the session's background work (the pending end, the start's end check)
    // starts after it (src/commands.rs, `after_window`).
    let lib = text("src/lib.rs");
    assert!(lib.contains(".setup(setup)"));
    assert_eq!(lib.matches(".setup(").count(), 1);
    let setup = &lib[position(&lib, "fn setup(app: &mut tauri::App)")..];
    let window = position(setup, "window::setup(app)?;");
    let after = position(setup, "commands::after_window(app.handle());");
    assert!(window < after);
}

/// Where `needle` is in `haystack`, or a failure naming what the source should hold.
fn position(haystack: &str, needle: &str) -> usize {
    haystack
        .find(needle)
        .unwrap_or_else(|| panic!("the source holds {needle}"))
}

#[test]
fn the_window_s_class_is_the_running_identifier_given_by_the_shell() {
    // A second launch finds the first instance's window by its class (src/instance.rs). The class
    // is the identifier of the build that runs, so a build with another identifier, as the test
    // shell's, has a class of its own: neither brings the other's window forward. Tauri's default
    // class, "Tauri Window", is shared by every Tauri app.
    let config = read("tauri.conf.json");
    let identifier = config["identifier"].as_str().unwrap();
    assert_eq!(identifier, "app.uniiverse.desktop");
    let running = |identifier: &str| tauri::Config {
        identifier: identifier.to_owned(),
        ..Default::default()
    };
    let class = uniiverse_desktop::instance::window_class;
    assert_eq!(class(&running(identifier)), identifier);
    // The test shell's own identifier (tauri.test.conf.json, which scripts/build-shells.mjs merges).
    let test_shell = read("tauri.test.conf.json")["identifier"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(class(&running(&test_shell)), test_shell);
    assert_ne!(class(&running(&test_shell)), class(&running(identifier)));
    // window.rs gives the window that class, from the running app's configuration, once
    // from_config has applied the configuration (which names no class) and before the window is
    // built; and it looks for the first instance's window with the same configuration.
    let window = text("src/window.rs");
    let configured = position(&window, "let config = app.config();");
    let built = position(
        &window,
        "WebviewWindowBuilder::from_config(app.handle(), window_config)?",
    );
    let classed = position(&window, ".window_classname(instance::window_class(config))");
    let finished = built + position(&window[built..], ".build()?;");
    assert!(configured < built && built < classed && classed < finished);
    assert_eq!(window.matches(".window_classname(").count(), 1);
    assert!(window.contains("|| instance::bring_to_front(config),"));
}

#[test]
fn a_second_launch_hands_over_before_anything_is_built() {
    // The one-instance step comes first in setup: a second launch exits there, having built no
    // window and no web view. The first instance keeps its lock in Tauri's managed state.
    let window = text("src/window.rs");
    let folder = position(
        &window,
        "let folder = app.path().app_local_data_dir().ok();",
    );
    let launch = position(&window, "match instance::launch(");
    let built = position(&window, "WebviewWindowBuilder::from_config(");
    assert!(folder < launch && launch < built);
    let decided = &window[launch..built];
    for arm in [
        "folder.as_deref(),",
        "Wait::SHELL,",
        "&SystemClock,",
        "Launch::Continue(Some(lock)) => {\n            app.manage(lock);",
        "Launch::Continue(None) => {}",
        "Launch::Exit => std::process::exit(0),",
    ] {
        assert!(
            decided.contains(arm),
            "window.rs's one-instance step holds {arm}"
        );
    }
}

#[test]
fn only_the_app_s_own_window_is_ever_brought_forward() {
    // The Win32 calls that find a window and bring it forward are in src/instance.rs alone, and its
    // public bring_to_front looks only for the class window_class gives the app's own configuration
    // (its Windows unit tests make hidden windows of classes of their own). Nothing takes the focus
    // with tao's focus call, which can send a synthetic Alt key press to win the foreground.
    let instance = text("src/instance.rs");
    assert!(instance.contains(
        "pub fn bring_to_front(config: &Config) -> bool {\n    system::bring_to_front(window_class(config))\n}"
    ));
    for (path, source) in sources() {
        for call in [
            "FindWindow",
            "EnumWindows",
            "SetForegroundWindow",
            "ShowWindowAsync",
            "BringWindowToTop",
            "SwitchToThisWindow",
            "AllowSetForegroundWindow",
        ] {
            assert!(
                !source.contains(call) || path.ends_with("instance.rs"),
                "{path} calls {call}"
            );
        }
        assert!(!source.contains("set_focus"), "{path} calls set_focus");
    }
}

#[test]
fn the_window_s_navigation_and_new_windows_go_through_the_shell_s_policy() {
    // The handlers src/links.rs decides for (its tests hold the decisions; the native check holds
    // them in the running shell).
    let window = text("src/window.rs");
    assert!(window.contains(".on_navigation(move |url| navigation.navigation(url))"));
    assert!(window.contains(".on_new_window(move |url, _features| new_window.new_window(&url))"));
    assert!(window.contains("Policy::new(origins.clone(), opener::open)"));
}

#[test]
fn the_window_is_placed_while_hidden_and_recorded_from_its_first_show() {
    // src/window_state.rs places the built window while it is hidden: after build, and before the
    // fallback's thread starts. (A page load is handled once setup has returned; if one showed the
    // window first, recording would still start from the placement.) Its recorder is in the app's
    // state for the window events and the update's save.
    let window = text("src/window.rs");
    let built = position(&window, ".build()?;");
    let placed = position(
        &window,
        "window_state::restore(&main, &recorder, Sizes::of(window_config));",
    );
    let writer = position(
        &window,
        "window_state::spawn_writer(main, Arc::clone(&recorder), changes);",
    );
    let managed = position(&window, "app.manage(Arc::clone(&recorder));");
    let fallback = position(&window, "std::thread::spawn(move || {");
    assert!(built < placed && placed < writer && writer < managed && managed < fallback);
    assert!(window.contains("let (recorder, changes) = Recorder::new(folder);"));
    // Both paths that show the window start the recording, before showing it, so that the show's
    // own changes are recorded and the placement is not taken for the member's.
    assert!(window.contains(
        "fn show<R: Runtime>(window: &WebviewWindow<R>, recorder: &Recorder) {\n    recorder.start();\n"
    ));
    assert!(window.contains("show(&window, &first_show);"));
    assert!(window.contains("show(&window, &recorder);"));
    assert_eq!(window.matches("show(&window").count(), 2);
}

#[test]
fn the_window_s_size_and_position_are_recorded_from_the_main_window_s_events() {
    let lib = text("src/lib.rs");
    assert!(lib.contains(".on_window_event(window_event)"));
    let events = &lib[position(
        &lib,
        "fn window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {",
    )..];
    let events = &events[..position(events, "\n}\n")];
    assert!(events.contains("window_state::on_window_event(window, event);"));
    let state = text("src/window_state.rs");
    let handler = position(
        &state,
        "pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {",
    );
    let handler = &state[handler..];
    let handler = &handler[..position(handler, "\n}\n")];
    for arm in [
        "if window.label() != MAIN {\n        return;\n    }",
        "WindowEvent::Moved(_)\n        | WindowEvent::Resized(_)\n        | WindowEvent::ScaleFactorChanged { .. } => recorder.changed(),",
        "WindowEvent::CloseRequested { .. } => {\n            if let Some(snapshot) = snapshot(window) {\n                recorder.record(&snapshot);\n            }\n            let _ = recorder.save();\n        }",
        "WindowEvent::Destroyed => {\n            let _ = recorder.save();\n        }",
    ] {
        assert!(handler.contains(arm), "on_window_event holds {arm}");
    }
}

#[test]
fn the_connection_state_hears_of_the_window() {
    // client.md 3.8: the app's own pages that finished loading, counted in the page-load hook that
    // shows the window; the window shown, and hidden by an identity change's restart; on Windows,
    // the subclass, installed once the window is built; and the main window's activation and
    // resizes, from the app's window events (lib.rs calls commands::on_window_event).
    let window = text("src/window.rs");
    let load = &window[position(&window, ".on_page_load(move |window, page| {")..];
    let load = &load[..position(load, ".build()?;")];
    let finished = position(load, "if should_show(page.event(), page.url(), &origins) {");
    let counted = position(load, "loads.page_loaded();");
    let shown = position(load, "if first_load.fire() {");
    assert!(finished < counted && counted < shown);
    assert!(window.contains(
        "    if window.show().is_ok() {\n        window.state::<Shell>().connection.hidden(false);\n    }"
    ));
    let built = position(&window, ".build()?;");
    let installed = position(
        &window,
        "subclass::install(handle.0, Arc::clone(&app.state::<Shell>().connection));",
    );
    assert!(built < installed);
    let setup = &window[position(&window, "pub fn setup(app: &mut App)")..];
    let setup = &setup[..position(setup, "\n}\n")];
    assert_eq!(setup.matches("subclass::install(").count(), 1);
    let commands = text("src/commands.rs");
    let restart = &commands[position(&commands, "    fn restart(&self) {\n")..];
    let restart = &restart[..position(restart, "\n    }\n")];
    let hidden = position(restart, "let _ = window.hide();");
    let told = position(restart, "self.shell().connection.hidden(true);");
    assert!(hidden < told);
    let events = &commands[position(
        &commands,
        "pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {",
    )..];
    let events = &events[..position(events, "\n}\n")];
    for arm in [
        "if window.label() != crate::window::MAIN {\n        return;\n    }",
        "WindowEvent::Focused(true) => {\n            app.shell().connection.activated();\n            start_end_check(app, Trigger::Focus);\n        }",
        "WindowEvent::Resized(_) => {\n            if let Ok(minimised) = window.is_minimized() {\n                app.shell().connection.minimised(minimised);\n            }\n        }",
    ] {
        assert!(events.contains(arm), "on_window_event holds {arm}");
    }
    let lib = text("src/lib.rs");
    let handler = &lib[position(
        &lib,
        "fn window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {",
    )..];
    assert!(
        handler[..position(handler, "\n}\n")].contains("commands::on_window_event(window, event);")
    );
}

#[test]
fn the_window_s_size_and_position_are_saved_before_an_update_installs() {
    // On Windows the updater starts the installer and exits the process inside
    // download_and_install: no window event or exit handler runs after it.
    let commands = text("src/commands.rs");
    let install = position(&commands, "pub async fn update_install(");
    let install = &commands[install..];
    let saved = position(install, "window_state::save_now(&app);");
    let downloaded = position(install, ".download_and_install(");
    assert!(saved < downloaded, "the save comes before the installer");
    // An identity change's restart (8p, K2) saves it as well, before the window hides and the
    // process restarts; nothing else saves it from the commands.
    let restart = position(&commands, "    fn restart(&self) {\n");
    let restart = &commands[restart..];
    let restart = &restart[..position(restart, "\n    }\n")];
    let saved = position(restart, "window_state::save_now(self);");
    let hidden = position(restart, "let _ = window.hide();");
    let restarted = position(restart, "app.request_restart();");
    assert!(saved < hidden && hidden < restarted);
    assert_eq!(commands.matches("window_state::save_now(").count(), 2);
}

/// Every print in the shell: the file under src/, the line, and why it holds no address. A print
/// that is not here fails the_shell_prints_no_address until it is listed with its reason.
const PRINTS: [(&str, &str, &str); 14] = [
    (
        "protection.rs",
        "eprintln!(\"{}\", describe(reading));",
        "the protection reader's note in development builds: classes, counts, drive letters and \
         fveapi's flags in hex, never a path beyond a drive letter or a volume GUID (K17, \
         encryption-gate.md section 1.10; src/protection.rs, describe, and its test \
         read_through_both_readers)",
    ),
    (
        "links.rs",
        "eprintln!(\"{}\", describe(request, kind, opened, url));",
        "the navigation policy's note in development builds: the decision and the scheme's class \
         only (src/links.rs, describe, and its test the_note_never_holds_the_address)",
    ),
    (
        "images/mod.rs",
        "eprintln!(\"{}\", describe(source, status, why));",
        "the image scheme's note in development builds: the source's name, a status and a fixed \
         reason, never an address, an id or a token (src/images/mod.rs, describe, and its test \
         a_note_names_the_source_and_the_status_only)",
    ),
    (
        "images/mod.rs",
        "eprintln!(\"{}\", lifecycle_line(step, left));",
        "a sign-in's or a sign-out's note in development builds when the members' pictures could \
         not be moved, or session folders stayed: fixed text and a count, never a folder's name, \
         a path or a token (src/images/mod.rs, lifecycle_line, and its test \
         a_sign_in_s_or_out_s_note_gives_a_count_only)",
    ),
    (
        "images/mod.rs",
        "eprintln!(\"skipped: no folder here refuses changes to this account\");",
        "a unit test's fixed note that this account could not make a folder refuse changes",
    ),
    (
        "images/store.rs",
        "eprintln!(\"skipped: no folder here refuses removals to this account\");",
        "a unit test's fixed note that this account could not make a folder refuse removals",
    ),
    (
        "images/store.rs",
        "eprintln!(\"skipped: no folder here refuses removals to this account\");",
        "the same note in a second unit test",
    ),
    (
        "images/store.rs",
        "eprintln!(\"skipped: no folder here refuses new files to this account\");",
        "a unit test's fixed note that this account could not make a folder refuse new files",
    ),
    (
        "images/store.rs",
        "eprintln!(\"skipped: no folder here refuses new files to this account\");",
        "the same note in a second unit test",
    ),
    (
        "images/store.rs",
        "eprintln!(\"skipped: no folder here refuses changes to this account\");",
        "a unit test's fixed note that this account could not make a folder refuse changes",
    ),
    (
        "images/store.rs",
        "eprintln!(\"skipped: no folder here refuses changes to this account\");",
        "the same note in a second unit test",
    ),
    (
        "web_folder.rs",
        "eprintln!(\"{line}\");",
        "the start's and the folder check's notes in development builds: the row, fixed words and \
         booleans, never a path, a folder's name, an owner's tag or an id (src/web_folder.rs, \
         note, start_line and check_line, and their test start_and_check_notes_hold_no_path)",
    ),
    (
        "web_folder.rs",
        "eprintln!(\"{}\", sweep_line(swept));",
        "the sweep's note in development builds: counts only, never a path or a folder's name \
         (src/web_folder.rs, sweep_line, and its test \
         sweep_runs_on_its_own_thread_and_notes_counts_only)",
    ),
    (
        "window.rs",
        "eprintln!(\"{UNREGISTERED}\");",
        "the window subclass's note in development builds on Windows when the window could not be \
         registered for the session's lock (client.md 3.8): its fixed text, UNREGISTERED, alone",
    ),
];

#[test]
fn the_shell_prints_no_address() {
    // OP.GG addresses carry Riot IDs, and the repository's logs are public: every print is listed
    // in PRINTS with the reason it holds no address.
    let src = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut prints = Vec::new();
    for (path, source) in sources() {
        let file = std::path::Path::new(&path)
            .strip_prefix(&src)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        for line in source.lines() {
            let code = line.trim();
            if code.starts_with("//") {
                continue;
            }
            let printing = [
                "print!(",
                "println!(",
                "dbg!(",
                "log::",
                "tracing::",
                "io::stdout",
                "io::stderr",
            ]
            .iter()
            .any(|call| code.contains(call));
            if printing {
                prints.push((file.clone(), code.to_owned()));
            }
        }
    }
    prints.sort();
    let mut listed: Vec<(String, String)> = PRINTS
        .iter()
        .map(|(file, code, _reason)| ((*file).to_owned(), (*code).to_owned()))
        .collect();
    listed.sort();
    assert_eq!(prints, listed);
}

#[test]
fn the_image_scheme_is_registered_with_the_app_s_version_and_the_release_origins() {
    let lib = text("src/lib.rs");
    let run = &lib[position(&lib, "pub fn run()")..];
    // K11: the version the image sources name is the app's own, from its package information.
    let version = position(
        run,
        "let version = context.package_info().version.to_string();",
    );
    let managed = position(run, ".manage(images::Images::new(&version))");
    assert!(version < managed);
    assert!(
        run.contains(".register_asynchronous_uri_scheme_protocol(images::SCHEME, image_request)")
    );
    assert_eq!(
        lib.matches("register_asynchronous_uri_scheme_protocol")
            .count(),
        1
    );
    assert_eq!(lib.matches("register_uri_scheme_protocol").count(), 0);
    // Each request is answered behind the guard, and the image kept after its answer.
    let handler = &lib[position(&lib, "fn image_request")..position(&lib, "pub fn run()")];
    let guarded = position(handler, "images::ResponderGuard::new(");
    // Members' pictures with the live session alone, in a process that holds the instance lock.
    let held = position(
        handler,
        "let held = app.try_state::<instance::InstanceLock>().is_some();",
    );
    let upstream = position(handler, "let upstream = shell.upstream(held);");
    let served = position(handler, ".serve(upstream, &label, &request, cache_dir)");
    assert!(guarded < held && held < upstream && upstream < served);
    let answered = position(handler, "guard.respond(response);");
    // A member's picture is kept on the disk only where the drive's protection lets it, asked of
    // the shell just before the write (8ab; encryption-gate.md §3.6).
    let gate = position(handler, "let gate: &dyn server::PictureGate = &*shell;");
    let kept = position(handler, "pending.keep(Some(gate), held).await;");
    assert!(guarded < served && served < answered && answered < gate && gate < kept);
    // No build path sets other origins for Data Dragon or CommunityDragon: only tests do.
    for (path, source) in sources() {
        let file = path.replace('\\', "/");
        let defining = file.ends_with("src/images/mod.rs") || file.ends_with("src/images/route.rs");
        if !defining {
            assert!(!source.contains("with_origins("), "{file}");
            assert!(!source.contains("Origins::new("), "{file}");
        }
    }
}

#[test]
fn the_shell_makes_webview2_s_environment_and_guards_the_window() {
    // 8ab (encryption-gate.md §2.4, §3.2): WebView2's overrides leave the process's environment in
    // main, once the DLL search is hardened and before anything else runs (src/webview_env.rs holds
    // which, and that WEBVIEW2_USER_DATA_FOLDER stays).
    let main = text("src/main.rs");
    let hardened = position(&main, "uniiverse_desktop::protection::harden_dll_search();");
    let removed = position(
        &main,
        "uniiverse_desktop::webview_env::remove_process_overrides();",
    );
    let run = position(&main, "uniiverse_desktop::run();");
    assert!(hardened < removed && removed < run);
    // The window, on Windows: the start first, then the policies, the environment and the crash
    // folder (prepare), then the builder with that environment and, in Memory, InPrivate; once
    // built, the folder check, then Save As and Print off and the InPrivate check (attach_guards).
    // Elsewhere nothing more blocks the protection check.
    let window = text("src/window.rs");
    let started = position(
        &window,
        "web_folder::start(app.handle(), folder.as_deref(), locked);",
    );
    let prepared = position(&window, "webview_env::win::prepare(");
    let environment = position(&window, ".with_environment(prepared.environment)");
    let incognito = position(&window, ".incognito(mode == Mode::Memory);");
    let built = position(&window, ".build()?;");
    let checked = position(&window, "web_folder::check_data_folder(");
    let guarded = position(
        &window,
        "webview_env::win::attach_guards(&window, mode, &guards, reports)?;",
    );
    assert!(started < prepared && prepared < environment && environment < incognito);
    assert!(incognito < built && built < checked && checked < guarded);
    assert_eq!(window.matches(".incognito(").count(), 1);
    assert!(window
        .contains("#[cfg(not(windows))]\n    app.state::<Shell>().protection.check.set(Ok(()));"));
    // At the app's exit, the crash reports' last deletion.
    let lib = text("src/lib.rs");
    assert!(lib.contains(
        "if let tauri::RunEvent::Exit = event {\n                webview_env::at_exit(app);\n            }"
    ));
}

#[test]
fn webview2_s_environment_is_made_in_the_main_thread_s_apartment() {
    // Run 50508150298: both shells exited with 101 at start on Windows. Setup makes WebView2's
    // environment before the window, when the main thread has not entered COM yet: tao enters it
    // only as it makes the window, and wry's `new_in_hwnd` enters it before an environment of its
    // own (wry-0.58.2 src/webview2/mod.rs:127). So `environment` enters the thread's
    // single-threaded apartment first, then makes the environment (`made_in`), which nothing else
    // calls; prepare makes it through `environment`. src/webview_env.rs's
    // `environment_needs_the_apartment` holds both on Windows, with WebView2 itself.
    let source = text("src/webview_env.rs");
    let code = &source[..position(&source, "#[cfg(test)]\nmod tests {")];
    let environment = &code[position(code, "pub(crate) fn environment(")..];
    let environment = &environment[..position(environment, "\n    }\n")];
    let entered = position(
        environment,
        "unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }",
    );
    let made = position(environment, "made_in(folder, arguments)");
    assert!(entered < made);
    assert_eq!(
        code.matches("made_in(").count(),
        2,
        "made_in's definition and environment's call"
    );
    let made_in = &code[position(code, "pub(crate) fn made_in(")..];
    assert!(made_in[..position(made_in, "\n    }\n")]
        .contains("CreateCoreWebView2EnvironmentWithOptions("));
    assert_eq!(
        code.matches("CreateCoreWebView2EnvironmentWithOptions(")
            .count(),
        1
    );
    let prepare = &code[position(code, "pub fn prepare(")..];
    assert!(prepare[..position(prepare, "\n    }\n")]
        .contains("let environment = environment(folder, &arguments)?;"));
}

#[test]
fn the_app_uses_the_session_only_while_it_holds_the_instance_lock() {
    // One writer for the session's credentials across processes (P8D-08). The commands ask their
    // host whether this process holds the instance lock (`Host::instance_held`). tests/commands.rs
    // (RC15) gives a test host's own answer, so the app's answer is pinned here: whether window.rs
    // put the lock in Tauri's managed state, which it does only once it holds it (RV-N2-3).
    let commands = text("src/commands.rs");
    assert!(commands.contains("\nuse crate::instance::InstanceLock;\n"));
    let app = &commands[position(&commands, "impl<R: Runtime> Host for AppHandle<R> {")..];
    let app = &app[..position(app, "\n}\n")];
    assert!(app.contains(
        "    fn instance_held(&self) -> bool {\n        self.try_state::<InstanceLock>().is_some()\n    }\n"
    ));
    // That is the one answer in commands.rs: the trait declares it without a body.
    assert_eq!(
        commands
            .matches("fn instance_held(&self) -> bool {")
            .count(),
        1
    );
    // window.rs manages the lock in one place, the arm where the launch holds it.
    let window = text("src/window.rs");
    assert_eq!(window.matches("manage(lock)").count(), 1);
    let held = position(&window, "Launch::Continue(Some(lock)) => {");
    let managed = position(&window, "app.manage(lock);");
    let unheld = position(&window, "Launch::Continue(None) => {}");
    assert!(held < managed && managed < unheld);
}

#[test]
fn a_sign_in_and_a_sign_out_move_the_members_pictures_and_never_fail_on_it() {
    let commands = text("src/commands.rs");
    // Every change of the session moves the pictures, whatever the move answers.
    let changed = &commands[position(&commands, "async fn session_changed<H: Host>(")..];
    let changed = &changed[..position(changed, "\n}\n")];
    assert!(changed.contains("Some(key) => images.signed_in(Some(key), host.cache_dir()).await,"));
    assert!(changed.contains("None => images.signed_out(host.cache_dir()).await,"));
    assert!(!changed.contains('?'));
    // After a sign-in the server accepted and the record took, and only then (8p: in the commit).
    let sign_in = &commands[position(&commands, "async fn sign_in_once<H: Host>(")..];
    let sign_in = &sign_in[..position(sign_in, "\n}\n")];
    let sent = position(
        sign_in,
        "let answer = server.sign_in(username, password).await?;",
    );
    let refused = position(sign_in, "if answer.status != 200 {");
    let committed = position(sign_in, "commit(host, sessions, live, epoch, now).await");
    assert!(sent < refused && refused < committed);
    let commit = &commands[position(&commands, "async fn commit<H: Host>(")..];
    let commit = &commit[..position(commit, "\n}\n")];
    let stored = position(commit, "let replaced = sessions.replace(live, now).await;");
    let took = position(commit, "Ok(moved) => {");
    let moved = position(
        commit,
        "session_changed(host, Some(image_session(&token))).await;",
    );
    assert!(stored < took && took < moved);
    assert_eq!(commit.matches("session_changed(").count(), 1);
    assert!(
        !commit[moved..].contains('?'),
        "the move never fails the sign-in"
    );
    // After a sign-out, or an ended account's removal, whatever the credential store answered:
    // nothing returns before the move. The trash is emptied by the next process (K2).
    for (name, record) in [
        (
            "pub async fn sign_out_now<H: Host>(",
            "let taken = sessions.take_to_pending(shell.clock.now()).await;",
        ),
        (
            "async fn end_account<H: Host>(",
            "let removed = matches!(sessions.take_if(sent).await, Ok(true));\n    host.reached(Step::Record);",
        ),
    ] {
        let change = &commands[position(&commands, name)..];
        let change = &change[..position(change, "\n}\n")];
        let taken = position(change, record);
        let moved = taken + position(&change[taken..], "session_changed(host, None).await;");
        assert!(!change[taken..moved].contains('?'), "{name}");
        assert!(!change[taken..moved].contains("return"), "{name}");
    }
}

#[test]
fn release_builds_have_no_developer_tools() {
    // Tauri leaves the web view's developer tools out of a release build unless its devtools
    // feature is on. The release scan is to hold it too, with `cargo tree -e features -i tauri
    // --target all` (docs/2.0/decisions/0016-window-and-shell.md).
    assert!(
        !text("Cargo.toml").contains("devtools"),
        "Cargo.toml names devtools: tauri's devtools feature must stay off"
    );
    for (path, source) in sources() {
        for call in ["open_devtools", ".devtools(true)"] {
            assert!(!source.contains(call), "{path} calls {call}");
        }
    }
}

#[test]
fn the_cut_switch_is_in_the_native_check_s_builds_alone() {
    // RV-F2-1: the switch that ends the process at an identity change's step (src/commands.rs,
    // `cut_step`) is compiled only with the native-check-cuts feature, which no default turns on:
    // only the WebDriver builds name it, through scripts/webdriver-build.mjs's webdriverArgs, which
    // build-shells.mjs --webdriver uses for both shells (scripts/webdriver-build.test.ts,
    // build-shells.test.ts), and D2's check package is packed from that release shell (RV-F2-R2).
    // Its one exit is the AppHandle's `reached`, under the feature.
    let manifest = text("Cargo.toml");
    let features = &manifest[position(&manifest, "\n[features]\n")..];
    let features = &features[1..];
    let features = &features[..features[1..]
        .find("\n[")
        .map_or(features.len(), |at| at + 1)];
    let named: Vec<&str> = features
        .lines()
        .skip(1)
        .filter(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'))
        .collect();
    assert_eq!(named, ["native-check-cuts = []"], "[features]: {features}");
    let exits: Vec<String> = sources()
        .into_iter()
        .filter(|(_, source)| source.contains("process::exit(CUT_EXIT_CODE)"))
        .map(|(path, _)| path)
        .collect();
    assert_eq!(exits.len(), 1, "{exits:?}");
    let commands = text("src/commands.rs");
    let exit = position(&commands, "process::exit(CUT_EXIT_CODE)");
    let reached = commands[..exit]
        .rfind("fn reached(&self, step: Step)")
        .unwrap();
    assert!(
        commands[..reached]
            .trim_end()
            .ends_with("#[cfg(feature = \"native-check-cuts\")]"),
        "the cut's `reached` is under the feature"
    );
}

/// Whether `needle`, in `source`, comes right after the attribute `cfg` (comments before it).
fn under(source: &str, needle: &str, cfg: &str) -> bool {
    source[..position(source, needle)].trim_end().ends_with(cfg)
}

#[test]
fn the_clock_offset_is_in_the_native_check_s_builds_alone() {
    // Kickoff answer 5.3 (PLAN-phase9.md 9ab): the native check's clock offset (src/clock_steps.rs)
    // is a test hook of ADR 0031's kind, as the cut switch is. Its module, the connection state's
    // offset and the reader's start are compiled only with the native-check-cuts feature, which the
    // WebDriver builds alone turn on (the_cut_switch_is_in_the_native_check_s_builds_alone), or in
    // the tests. It reads the environment once, for its own variable, and it is no command: the
    // page reaches nothing of it (one_capability_grants_the_app_s_commands_and_nothing_else).
    let features = "#[cfg(feature = \"native-check-cuts\")]";
    let features_or_tests = "#[cfg(any(test, feature = \"native-check-cuts\"))]";
    let lib = text("src/lib.rs");
    assert!(under(&lib, "pub mod clock_steps;", features_or_tests));
    assert!(under(
        &lib,
        "clock_steps::start_from_environment(",
        features
    ));
    assert_eq!(lib.matches("clock_steps::").count(), 1);
    // In the setup, after the window: a second launch exits in window::setup, before it.
    let setup = &lib[position(&lib, "fn setup(")..];
    assert!(
        position(setup, "window::setup(app)?;")
            < position(setup, "clock_steps::start_from_environment(")
    );
    let hook = text("src/clock_steps.rs");
    assert!(under(&hook, "pub fn start_from_environment(", features));
    assert!(
        !hook.contains("tauri::command"),
        "the clock offset is no command"
    );
    let connection = text("src/connection.rs");
    assert!(under(
        &connection,
        "offset_ms: AtomicU64,",
        features_or_tests
    ));
    assert!(under(&connection, "pub fn offset_to(", features_or_tests));
    // The release build's clocks are read without it.
    assert_eq!(connection.matches("fn now(&self) -> At {").count(), 2);
    assert!(under(
        &connection,
        "fn now(&self) -> At {",
        "#[cfg(not(any(test, feature = \"native-check-cuts\")))]"
    ));
    // The environment is read for the variable in one place, the start under the feature.
    let reads: Vec<(String, usize)> = sources()
        .into_iter()
        .map(|(path, source)| {
            let count = source.matches("env::var_os(CLOCK_VARIABLE)").count()
                + source.matches("env::var(CLOCK_VARIABLE)").count();
            (path, count)
        })
        .filter(|(_, count)| *count > 0)
        .collect();
    assert_eq!(reads.len(), 1, "{reads:?}");
    assert!(reads[0].0.ends_with("clock_steps.rs") && reads[0].1 == 1);
    let read = position(&hook, "env::var_os(CLOCK_VARIABLE)");
    assert!(position(&hook, "pub fn start_from_environment(") < read);
    assert!(read < position(&hook, "#[cfg(test)]"));
}

#[test]
fn the_server_client_names_the_system_proxy_itself() {
    // desktop-session §3.5 (PLAN-phase8.md, correction 2): Windows' own proxy settings reach the
    // server client through reqwest's system-proxy feature. The updater's default features turn it
    // on as well, but the shell declares it on reqwest itself, so the server client's proxy does not
    // rest on the updater's defaults (tests/proxy.rs and tests/proxy_windows.rs test what it does).
    let manifest = text("Cargo.toml");
    let dependencies = &manifest[position(&manifest, "\n[dependencies]\n")..];
    let dependencies = &dependencies[..position(&dependencies[1..], "\n[") + 1];
    let reqwest = dependencies
        .lines()
        .find(|line| line.starts_with("reqwest = "))
        .expect("reqwest is one of [dependencies]");
    let features = &reqwest[position(reqwest, "features = [")..];
    assert!(
        features.contains("\"system-proxy\""),
        "reqwest's features name system-proxy: {reqwest}"
    );
}

#[test]
fn the_native_title_stays_the_configured_one() {
    // The pages' titles change for assistive technology, inside the page; the native title bar and
    // the taskbar keep the product's name.
    for (path, source) in sources() {
        for call in ["on_document_title_changed", "set_title"] {
            assert!(!source.contains(call), "{path} calls {call}");
        }
    }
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

/// A JSON Merge Patch (RFC 7396), as `tauri build --config <file>` merges a file over
/// tauri.conf.json (tauri-codegen's get_config, json_patch::merge): an object merges key by key,
/// null removes a key, anything else replaces what was there.
fn merge_patch(target: &mut Value, patch: &Value) {
    let Value::Object(patch) = patch else {
        *target = patch.clone();
        return;
    };
    if !target.is_object() {
        *target = Value::Object(serde_json::Map::new());
    }
    let map = target.as_object_mut().unwrap();
    for (key, value) in patch {
        if value.is_null() {
            map.remove(key);
        } else {
            merge_patch(map.entry(key.clone()).or_insert(Value::Null), value);
        }
    }
}

/// Every leaf of a JSON object, as a dotted path to its value.
fn leaves(value: &Value, prefix: &str, out: &mut Vec<(String, Value)>) {
    match value {
        Value::Object(map) if !map.is_empty() => {
            for (key, value) in map {
                let path = if prefix.is_empty() {
                    key.clone()
                } else {
                    format!("{prefix}.{key}")
                };
                leaves(value, &path, out);
            }
        }
        _ => out.push((prefix.to_owned(), value.clone())),
    }
}

#[test]
fn the_merge_patch_is_rfc_7396() {
    let mut target = serde_json::json!({ "a": { "b": 1, "c": [1, 2] }, "d": "e", "f": 1 });
    merge_patch(
        &mut target,
        &serde_json::json!({ "a": { "c": [3], "g": { "h": true } }, "d": null, "i": 2 }),
    );
    assert_eq!(
        target,
        serde_json::json!({ "a": { "b": 1, "c": [3], "g": { "h": true } }, "f": 1, "i": 2 })
    );
}

#[test]
fn the_test_shell_overrides_five_keys_and_nothing_else() {
    // scripts/build-shells.mjs builds the test shell with this file merged over tauri.conf.json:
    // the test flavor's folder and build, an identifier of its own, a name of its own, no bundle.
    let test = read("tauri.test.conf.json");
    let mut found = Vec::new();
    leaves(&test, "", &mut found);
    found.sort_by(|a, b| a.0.cmp(&b.0));
    let expected: Vec<(String, Value)> = [
        ("build.beforeBuildCommand", Value::from("pnpm build:test")),
        ("build.frontendDist", Value::from("../dist-test")),
        ("bundle.active", Value::from(false)),
        ("identifier", Value::from("app.uniiverse.desktop.test")),
        ("productName", Value::from("UNIIVERSE Test")),
    ]
    .into_iter()
    .map(|(path, value)| (path.to_owned(), value))
    .collect();
    assert_eq!(found, expected);
    // No app key: the window, its security policy and its capabilities are the release shell's.
    assert!(
        test.get("app").is_none(),
        "the test shell changes nothing of the app"
    );
    assert!(test.get("$schema").is_none());

    let release = read("tauri.conf.json");
    let shipped = release["identifier"].as_str().unwrap();
    let identifier = test["identifier"].as_str().unwrap();
    assert!(identifier.ends_with(".test"), "{identifier}");
    assert_ne!(identifier, shipped);
    assert_eq!(identifier, format!("{shipped}.test"));

    // Merged as the CLI merges it, the configuration is one Tauri accepts, with the test shell's
    // identifier, name and folder, and the release shell's app section, unchanged.
    let mut merged = release.clone();
    merge_patch(&mut merged, &test);
    assert_eq!(merged["app"], release["app"]);
    assert_eq!(merged["bundle"]["active"], false);
    std::env::set_current_dir(env!("CARGO_MANIFEST_DIR")).unwrap();
    let parse = |config: &Value| -> tauri::utils::config::Config {
        serde_json::from_value(config.clone())
            .unwrap_or_else(|e| panic!("Tauri's parser refuses the configuration: {e}"))
    };
    let (test_shell, release_shell) = (parse(&merged), parse(&release));
    assert_eq!(test_shell.identifier, identifier);
    assert_eq!(test_shell.product_name.as_deref(), Some("UNIIVERSE Test"));
    assert!(!test_shell.bundle.active);
    assert_eq!(test_shell.version, release_shell.version);
    // Its own window class, so neither shell brings the other's window forward (K24).
    let class = uniiverse_desktop::instance::window_class;
    assert_eq!(class(&test_shell), identifier);
    assert_ne!(class(&test_shell), class(&release_shell));
}

#[test]
fn the_server_client_is_given_the_app_s_package_version() {
    // run() starts the event loop, so no test calls it: its wiring is held by text, as
    // every_granted_command_is_one_the_app_registers holds the command list. The User-Agent built
    // from the version is tested in tests/server_client.rs.
    let lib =
        std::fs::read_to_string(format!("{}/src/lib.rs", env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert!(lib.contains("let version = context.package_info().version.to_string();"));
    assert!(lib.contains(".manage(shell(&identifier, &version))"));
    let shell = &lib[position(&lib, "fn shell(identifier: &str, version: &str)")..];
    assert!(
        shell.contains("server::ServerClient::new(origin, version, server::Timeouts::default())")
    );
}

#[test]
fn the_session_is_stored_under_the_running_build_s_identifier() {
    // Each build keeps its own session (src/secure.rs): the release shell's identifier, or the test
    // shell's own from tauri.test.conf.json, names its credentials in the store, as it names its
    // data folder, lock and window class (K24), and so does the server's authority, its host and
    // any port its origin names. So the two shells never share a session on a machine that runs
    // both against one server, as the Desktop workflow's Windows job does, and neither do two
    // servers on one host. run() is held by text, as above; the names themselves are tested in
    // src/secure.rs and tests/windows_store.rs.
    let lib =
        std::fs::read_to_string(format!("{}/src/lib.rs", env!("CARGO_MANIFEST_DIR"))).unwrap();
    assert!(lib.contains("let identifier = context.config().identifier.clone();"));
    assert!(lib.contains(".manage(shell(&identifier, &version))"));
    assert!(lib.contains("let authority = secure::authority(&origin);"));
    assert!(lib.contains("secure::platform_session_store(identifier, &authority)"));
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
