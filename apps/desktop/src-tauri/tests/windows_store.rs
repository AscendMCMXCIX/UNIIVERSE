//! Windows Credential Manager, for real (Windows only; runs on a Windows machine or runner): the
//! token is read back through a new handle, is kept with Local persistence (on this computer only,
//! never roaming with a profile), and is gone after delete. A made-up host and token.

#![cfg(windows)]

use uniiverse_desktop::secure::platform_token_store;

#[test]
fn the_session_token_is_kept_on_this_computer_and_removed_on_sign_out() {
    let host = format!("check-{}.invalid", std::process::id());
    let tokens = platform_token_store(&host).unwrap();
    assert_eq!(tokens.get().unwrap(), None);

    tokens.set("synthetic-session-token").unwrap();
    let again = platform_token_store(&host).unwrap();
    assert_eq!(
        again.get().unwrap().as_deref(),
        Some("synthetic-session-token")
    );
    assert_eq!(again.persistence().unwrap().as_deref(), Some("Local"));

    tokens.delete().unwrap();
    assert_eq!(again.get().unwrap(), None);
    tokens.delete().unwrap();
}
