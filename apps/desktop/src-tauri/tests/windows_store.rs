//! Windows Credential Manager, for real (Windows only; runs on a Windows machine or runner): the
//! token is read back through a new handle, is kept with Local persistence (on this computer only,
//! never roaming with a profile), and is gone after delete; and each build keeps its own. Made-up
//! hosts and tokens.

#![cfg(windows)]

use uniiverse_desktop::secure::platform_token_store;

/// The release shell's identifier (tauri.conf.json).
const RELEASE_SHELL: &str = "app.uniiverse.desktop";
/// The test shell's (tauri.test.conf.json).
const TEST_SHELL: &str = "app.uniiverse.desktop.test";

#[test]
fn the_session_token_is_kept_on_this_computer_and_removed_on_sign_out() {
    let host = format!("check-{}.invalid", std::process::id());
    let tokens = platform_token_store(RELEASE_SHELL, &host).unwrap();
    assert_eq!(tokens.get().unwrap(), None);

    tokens.set("synthetic-session-token").unwrap();
    let again = platform_token_store(RELEASE_SHELL, &host).unwrap();
    assert_eq!(
        again.get().unwrap().as_deref(),
        Some("synthetic-session-token")
    );
    assert_eq!(again.persistence().unwrap().as_deref(), Some("Local"));

    tokens.delete().unwrap();
    assert_eq!(again.get().unwrap(), None);
    tokens.delete().unwrap();
}

#[test]
fn each_build_keeps_its_own_session_token() {
    // The release shell and the test shell on one computer, against one server, as in the Desktop
    // workflow's Windows job: two entries, so neither starts signed in with the other's session
    // nor signs the other out.
    let host = format!("check-{}-builds.invalid", std::process::id());
    let release = platform_token_store(RELEASE_SHELL, &host).unwrap();
    let test_shell = platform_token_store(TEST_SHELL, &host).unwrap();
    assert_eq!(release.get().unwrap(), None);
    assert_eq!(test_shell.get().unwrap(), None);

    release.set("synthetic-release-shell-token").unwrap();
    assert_eq!(test_shell.get().unwrap(), None);
    test_shell.set("synthetic-test-shell-token").unwrap();
    test_shell.delete().unwrap();
    assert_eq!(test_shell.get().unwrap(), None);
    assert_eq!(
        release.get().unwrap().as_deref(),
        Some("synthetic-release-shell-token")
    );

    release.delete().unwrap();
    assert_eq!(release.get().unwrap(), None);
}
