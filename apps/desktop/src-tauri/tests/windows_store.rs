//! The session's credentials in the platform's store, for real: Windows Credential Manager on a
//! Windows machine or runner, where `cargo test` runs them all; and the kernel's keyring on Linux,
//! which needs a session keyring, so there they are ignored unless asked for:
//! `keyctl session - cargo test --test windows_store -- --include-ignored`. W7's target names, the
//! Local persistence and the store's own size limit are Windows only. Made-up hosts and tokens,
//! under names unique to each run, deleted when each test ends, a failed one included.
//!
//! On the Windows runner all eleven passed against the real Credential Manager in Desktop run
//! 48900248620 (11 Dec 2026, at 84bd68e: `cargo test --locked` with MSVC and Rust 1.100.1,
//! Defender's real-time protection off): W1 to W9 and phase 7's two, among them W7's exact target
//! names (`desktop-session:<identifier>@<host>:<port>.UNIIVERSE` and its `desktop-session-end:`
//! twin, both Local) and the Windows halves of W1 (Local) and W2 (2,560 bytes stored, 2,561
//! refused). src/session.rs's 32 units, the clock rules among them, passed in the same run. W5 took
//! its present form after that run (RV-N2-1: each 401 now races the sign-in that replaces its token,
//! where it used to come after it). In that form, with RV-N2-4's pending end, it passed on Linux's
//! keyring, and with all eleven against the real Credential Manager in Desktop run 50469843791 (19
//! Dec 2026, at 0098258: `cargo test --locked` with MSVC and Rust 1.100.1). W10 (RV-D-B1: a newer
//! app's pending end is kept as it is) came after those runs; it passed on Linux's keyring.

#![cfg(any(windows, target_os = "linux"))]

use std::sync::Arc;

use serde_json::json;
use uniiverse_desktop::error::Error;
use uniiverse_desktop::secure::{platform_session_store, SessionStore};
use uniiverse_desktop::session::{
    decode, encode, Decoded, Facts, Found, Keep, Live, Moved, Record, Sessions, Taken, Token,
    MAX_RECORD_BYTES, PENDING_VERSION,
};

/// The release shell's identifier (tauri.conf.json).
const RELEASE_SHELL: &str = "app.uniiverse.desktop";
/// The test shell's (tauri.test.conf.json).
const TEST_SHELL: &str = "app.uniiverse.desktop.test";
const USER: &str = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";
const HOUR: i64 = 3_600_000;
/// A device time (1 Dec 2026, in milliseconds since the epoch).
const T0: i64 = 1_796_083_200_000;

/// A host no other test or run uses.
fn unique_host(label: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .subsec_nanos();
    format!("{label}-{}-{nanos}.invalid", std::process::id())
}

/// Deletes the credentials of each build and server it names when it is dropped, so a test that
/// fails leaves nothing behind either.
struct Cleanup(Vec<(&'static str, String)>);

impl Drop for Cleanup {
    fn drop(&mut self) {
        for (identifier, authority) in &self.0 {
            if let Ok(store) = platform_session_store(identifier, authority) {
                let _ = store.record.delete();
                let _ = store.pending.delete();
            }
        }
    }
}

fn store(identifier: &str, authority: &str) -> SessionStore {
    platform_session_store(identifier, authority).unwrap()
}

fn sessions(identifier: &str, authority: &str) -> Sessions {
    Sessions::start(store(identifier, authority)).unwrap()
}

fn token(n: usize) -> Token {
    Token::parse(&format!("d1.synthetic-{n:0>40}")).unwrap()
}

fn live(token: Token) -> Live {
    Live::new(
        token,
        USER,
        T0,
        T0 + 24 * HOUR,
        30,
        Some(json!({ "userId": USER })),
        Facts::default(),
    )
    .unwrap()
}

/// A live session whose record is exactly `bytes` long, with non-ASCII text in its snapshot.
fn live_of(bytes: usize) -> Live {
    let make = |pad: usize| {
        let snapshot =
            json!({ "userId": USER, "displayName": format!("Zoë 名前 ✓{}", "x".repeat(pad)) });
        Live::new(
            token(1),
            USER,
            T0,
            T0 + 24 * HOUR,
            30,
            Some(snapshot),
            Facts::default(),
        )
        .unwrap()
    };
    let base = encode(&Record::Live(make(0))).unwrap().len();
    make(bytes - base)
}

/// UTF-16LE, as phase 7's set_password stored text on Windows.
fn utf16(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

#[test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
fn the_session_token_is_kept_on_this_computer_and_removed_on_sign_out() {
    // Phase 7's test, on the session record's credential since 8k retired the bare token store.
    let host = format!("check-{}.invalid", std::process::id());
    let record = || platform_session_store(RELEASE_SHELL, &host).unwrap().record;
    let first = record();
    assert_eq!(first.get().unwrap(), None);

    first.set(b"synthetic-session-record").unwrap();
    let again = record();
    assert_eq!(
        again.get().unwrap().as_deref(),
        Some(&b"synthetic-session-record"[..])
    );
    #[cfg(windows)]
    assert_eq!(again.persistence().unwrap().as_deref(), Some("Local"));

    first.delete().unwrap();
    assert_eq!(again.get().unwrap(), None);
    first.delete().unwrap();
}

#[test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
fn each_build_keeps_its_own_session_token() {
    // The release shell and the test shell on one computer, against one server, as in the Desktop
    // workflow's Windows job: two entries, so neither starts signed in with the other's session
    // nor signs the other out.
    let host = format!("check-{}-builds.invalid", std::process::id());
    let release = platform_session_store(RELEASE_SHELL, &host).unwrap().record;
    let test_shell = platform_session_store(TEST_SHELL, &host).unwrap().record;
    assert_eq!(release.get().unwrap(), None);
    assert_eq!(test_shell.get().unwrap(), None);

    release.set(b"the release shell's record").unwrap();
    assert_eq!(test_shell.get().unwrap(), None);
    test_shell.set(b"the test shell's record").unwrap();
    test_shell.delete().unwrap();
    assert_eq!(test_shell.get().unwrap(), None);
    assert_eq!(
        release.get().unwrap().as_deref(),
        Some(&b"the release shell's record"[..])
    );

    release.delete().unwrap();
    assert_eq!(release.get().unwrap(), None);
}

#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w1_a_record_of_2400_bytes_round_trips_through_a_new_handle() {
    let authority = unique_host("w1");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let session = live_of(MAX_RECORD_BYTES);
    let first = sessions(RELEASE_SHELL, &authority);
    assert_eq!(
        first.replace(session.clone(), T0).await.unwrap(),
        Moved::Nothing
    );
    drop(first);

    // A new handle reads the same bytes: all 2,400 of them, the snapshot kept.
    let raw = store(RELEASE_SHELL, &authority)
        .record
        .get()
        .unwrap()
        .unwrap();
    assert_eq!(raw.len(), MAX_RECORD_BYTES);
    assert_eq!(decode(&raw), Decoded::Record(Record::Live(session.clone())));
    let again = sessions(RELEASE_SHELL, &authority);
    let Found::Live(view) = again.load(T0).await.unwrap().found else {
        panic!("the session was not read back live");
    };
    assert_eq!(view.snapshot, session.snapshot);
    assert_eq!(
        again.live_token(T0).await.unwrap(),
        Some((token(1), USER.to_owned()))
    );

    // Kept on this computer only, never roaming with a profile.
    #[cfg(windows)]
    {
        let credentials = store(RELEASE_SHELL, &authority);
        assert_eq!(
            credentials.record.persistence().unwrap().as_deref(),
            Some("Local")
        );
    }
}

#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w2_a_record_over_2400_bytes_is_refused_before_the_store() {
    let authority = unique_host("w2");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let over = live_of(MAX_RECORD_BYTES + 1);
    match encode(&Record::Live(over.clone())) {
        Err(Error::CredentialStore(message)) => assert!(message.contains("2401 bytes")),
        other => panic!("2,401 bytes were not refused: {:?}", other.map(|b| b.len())),
    }
    // A sign-in whose record would not fit keeps the session, without its snapshot.
    let sessions = sessions(RELEASE_SHELL, &authority);
    sessions.replace(over, T0).await.unwrap();
    let Found::Live(view) = sessions.load(T0).await.unwrap().found else {
        panic!("the session was not stored");
    };
    assert_eq!(view.snapshot, None);

    // The store's own limit, which MAX_RECORD_BYTES stays under: 2,560 bytes.
    #[cfg(windows)]
    {
        let credentials = store(RELEASE_SHELL, &authority);
        credentials.record.set(&[b'x'; 2_560]).unwrap();
        assert!(matches!(
            credentials.record.set(&[b'x'; 2_561]),
            Err(Error::CredentialStore(_))
        ));
        assert_eq!(
            credentials.record.get().unwrap().map(|b| b.len()),
            Some(2_560)
        );
    }
}

#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w3_utf16_under_the_new_name_is_garbage_and_deleted() {
    let authority = unique_host("w3");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let credentials = store(RELEASE_SHELL, &authority);
    let sessions = sessions(RELEASE_SHELL, &authority);
    let record = String::from_utf8(encode(&Record::Live(live(token(3)))).unwrap()).unwrap();
    for blob in [
        utf16("d1.synthetic-token-from-phase-7-0000000000000"),
        utf16(&record),
    ] {
        credentials.record.set(&blob).unwrap();
        let loaded = sessions.load(T0).await.unwrap();
        assert_eq!((loaded.found, loaded.unsaved), (Found::None, false));
        assert_eq!(credentials.record.get().unwrap(), None);
    }
}

#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w4_two_builds_and_two_ports_on_one_host_keep_four_credentials() {
    let host = unique_host("w4");
    let names: Vec<(&'static str, String)> = [RELEASE_SHELL, TEST_SHELL]
        .into_iter()
        .flat_map(|identifier| [3000, 3299].map(|port| (identifier, format!("{host}:{port}"))))
        .collect();
    let _cleanup = Cleanup(names.clone());
    let all: Vec<Sessions> = names
        .iter()
        .map(|(identifier, authority)| sessions(identifier, authority))
        .collect();
    for (n, sessions) in all.iter().enumerate() {
        sessions.replace(live(token(40 + n)), T0).await.unwrap();
    }
    for (n, sessions) in all.iter().enumerate() {
        for m in 0..all.len() {
            assert_eq!(sessions.holds(&token(40 + m)).await.unwrap(), n == m);
        }
    }
    // Deleting one leaves the other three.
    assert!(matches!(all[1].take().await.unwrap(), Found::Live(_)));
    assert_eq!(all[1].load(T0).await.unwrap().found, Found::None);
    for n in [0, 2, 3] {
        assert!(all[n].holds(&token(40 + n)).await.unwrap(), "{n}");
    }
}

/// One round of P3's race: a 401 for `held`, the token the task stored, sent at the same moment as
/// the sign-in that replaces it with `next`. The 401's job is queued first (the biased join polls it
/// first, and each call queues its job when first polled), so unless another sign-in came between,
/// it finds `held` stored and ends that session; the sign-in's job then stores `next`. Whether the
/// 401 ended a session.
async fn race(sessions: &Sessions, held: &Token, next: &Token) -> bool {
    let (forgot, replaced) = tokio::join!(
        biased;
        sessions.forget_if(held, T0, Keep::Token),
        sessions.replace(live(next.clone()), T0),
    );
    replaced.unwrap();
    forgot.unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w5_401s_racing_replacements_never_end_a_newer_session() {
    // P3 on the real store. 32 tasks, each 200 times gets a 401 for its stored token at the same
    // moment as the sign-in that replaces it: after each round that token is held no more, and the
    // last sign-in survives. Then one task alone, where every 401 finds its token stored: the newer
    // session is live after each round. A forget_if whose read and write were two jobs would write
    // the ended session over the newer one (RV-N2-1).
    let authority = unique_host("w5");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let shared = Arc::new(sessions(RELEASE_SHELL, &authority));
    let tasks: Vec<_> = (0..32)
        .map(|task| {
            let sessions = shared.clone();
            tokio::spawn(async move {
                sessions
                    .replace(live(token(task * 1000)), T0)
                    .await
                    .unwrap();
                for round in 0..200 {
                    let held = token(task * 1000 + round);
                    race(&sessions, &held, &token(task * 1000 + round + 1)).await;
                    assert!(
                        !sessions.holds(&held).await.unwrap(),
                        "task {task}, round {round}"
                    );
                }
            })
        })
        .collect();
    for task in tasks {
        task.await.unwrap();
    }
    let (last, _) = shared
        .live_token(T0)
        .await
        .unwrap()
        .expect("a live session");
    assert!((0..32).any(|task| last == token(task * 1000 + 200)));

    // One task alone.
    shared.replace(live(token(40_000)), T0).await.unwrap();
    for round in 0..200 {
        let next = token(40_000 + round + 1);
        assert!(
            race(&shared, &token(40_000 + round), &next).await,
            "round {round}"
        );
        assert_eq!(
            shared.live_token(T0).await.unwrap(),
            Some((next, USER.to_owned())),
            "round {round}"
        );
    }
}

#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w6_deleting_nothing_is_no_error() {
    let authority = unique_host("w6");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let credentials = store(RELEASE_SHELL, &authority);
    for _ in 0..2 {
        credentials.record.delete().unwrap();
        credentials.pending.delete().unwrap();
    }
    let sessions = sessions(RELEASE_SHELL, &authority);
    assert_eq!(sessions.take().await.unwrap(), Found::None);
    assert_eq!(
        sessions.take_to_pending(T0).await.unwrap(),
        Taken {
            found: Found::None,
            moved: Moved::Nothing
        }
    );
    // And a record taken twice: the second finds nothing.
    sessions.replace(live(token(6)), T0).await.unwrap();
    assert!(matches!(sessions.take().await.unwrap(), Found::Live(_)));
    assert_eq!(sessions.take().await.unwrap(), Found::None);
}

#[cfg(windows)]
#[tokio::test]
async fn w7_the_target_names_are_the_build_s_and_the_server_s() {
    use std::collections::HashMap;

    use keyring_core::{CredentialStore, Entry};

    // A credential's attributes, read by its exact target name, if there is one by that name.
    fn by_target(target: &str) -> Option<HashMap<String, String>> {
        let store: Arc<CredentialStore> = windows_native_keyring_store::Store::new().unwrap();
        let modifiers = HashMap::from([("target", target)]);
        let entry =
            Entry::new_in_store_with_modifiers(&store, "unused", "unused", &modifiers).unwrap();
        match entry.get_attributes() {
            Ok(attributes) => Some(attributes),
            Err(keyring_core::Error::NoEntry) => None,
            Err(e) => panic!("the store refused: {e}"),
        }
    }

    let authority = format!("{}:3299", unique_host("w7"));
    let _cleanup = Cleanup(vec![(TEST_SHELL, authority.clone())]);
    let record = format!("desktop-session:{TEST_SHELL}@{authority}.UNIIVERSE");
    let pending = format!("desktop-session-end:{TEST_SHELL}@{authority}.UNIIVERSE");
    assert_eq!(by_target(&record), None);

    let sessions = sessions(TEST_SHELL, &authority);
    sessions.replace(live(token(70)), T0).await.unwrap();
    sessions
        .push_pending(token(71), T0 + HOUR, T0)
        .await
        .unwrap();
    for target in [&record, &pending] {
        let attributes = by_target(target).expect("no credential by that exact name");
        assert_eq!(&attributes["target_name"], target);
        assert_eq!(attributes["persistence"], "Local");
    }

    sessions.take().await.unwrap();
    assert!(sessions.drop_pending(&token(71)).await.unwrap());
    assert_eq!(by_target(&record), None);
    assert_eq!(by_target(&pending), None);
}

#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w8_the_pending_end_keeps_four_tokens_across_handles() {
    let authority = unique_host("w8");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let first = sessions(RELEASE_SHELL, &authority);
    for (n, hours) in [(80, 2), (81, 3), (82, 4), (83, 5)] {
        assert!(first
            .push_pending(token(n), T0 + hours * HOUR, T0)
            .await
            .unwrap());
    }
    drop(first);

    let again = sessions(RELEASE_SHELL, &authority);
    assert_eq!(
        again.pending(T0).await.unwrap(),
        vec![token(80), token(81), token(82), token(83)]
    );
    // A fifth: the one that expires soonest goes.
    assert!(again
        .push_pending(token(84), T0 + 9 * HOUR, T0)
        .await
        .unwrap());
    assert_eq!(
        again.pending(T0).await.unwrap(),
        vec![token(81), token(82), token(83), token(84)]
    );
    // Expired ones are dropped, and stay dropped for the next handle.
    assert_eq!(
        again.pending(T0 + 3 * HOUR).await.unwrap(),
        vec![token(82), token(83), token(84)]
    );
    drop(again);
    let raw = store(RELEASE_SHELL, &authority)
        .pending
        .get()
        .unwrap()
        .unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&raw).unwrap()["items"]
            .as_array()
            .map(Vec::len),
        Some(3)
    );
}

#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w9_the_record_and_the_pending_end_are_two_credentials() {
    let authority = unique_host("w9");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let credentials = store(RELEASE_SHELL, &authority);
    let sessions = sessions(RELEASE_SHELL, &authority);
    sessions.replace(live(token(90)), T0).await.unwrap();
    sessions
        .push_pending(token(91), T0 + HOUR, T0)
        .await
        .unwrap();

    // Deleting the record leaves the pending end.
    assert!(matches!(sessions.take().await.unwrap(), Found::Live(_)));
    assert_eq!(credentials.record.get().unwrap(), None);
    assert_eq!(sessions.pending(T0).await.unwrap(), vec![token(91)]);

    // Emptying the pending end deletes its credential and leaves the record.
    sessions.replace(live(token(92)), T0).await.unwrap();
    assert!(sessions.drop_pending(&token(91)).await.unwrap());
    assert_eq!(credentials.pending.get().unwrap(), None);
    assert!(sessions.holds(&token(92)).await.unwrap());
    assert!(credentials.record.get().unwrap().is_some());
}

/// W10 (RV-D-B1): a pending end in a format above this build's was written by a newer app that
/// shares its credential: a later build, before this one was installed again, or the test shell at
/// a later commit. Through new handles, every path of this build that reads or writes the pending
/// end keeps its bytes as they are, and drops this build's own tokens meanwhile; once the newer app
/// has sent its list and its credential is gone, the pending end is this build's again.
#[tokio::test]
#[cfg_attr(not(windows), ignore = "needs a session keyring (keyctl session -)")]
async fn w10_a_newer_app_s_pending_end_is_kept_as_it_is() {
    let authority = unique_host("w10");
    let _cleanup = Cleanup(vec![(RELEASE_SHELL, authority.clone())]);
    let newer = format!(
        r#"{{"v":{},"items":[{{"token":"d1.synthetic-{:0>40}","expiresAt":{}}}]}}"#,
        PENDING_VERSION + 1,
        100,
        T0 + HOUR
    )
    .into_bytes();
    // Compared without printing the bytes, which hold a token.
    let kept = || store(RELEASE_SHELL, &authority).pending.get().unwrap() == Some(newer.clone());
    store(RELEASE_SHELL, &authority)
        .pending
        .set(&newer)
        .unwrap();

    // The start's sender: no token to send, and nothing written.
    let first = sessions(RELEASE_SHELL, &authority);
    assert_eq!(first.pending(T0).await.unwrap(), Vec::<Token>::new());
    drop(first);
    assert!(kept(), "the start's sender did not keep the newer list");

    // A sign-in over a stored session, a sign-out, a token added on its own and a send's answer:
    // this build's tokens are dropped, and the newer list stays as it is.
    let again = sessions(RELEASE_SHELL, &authority);
    assert_eq!(
        again.replace(live(token(101)), T0).await.unwrap(),
        Moved::Nothing
    );
    assert_eq!(
        again.replace(live(token(102)), T0).await.unwrap(),
        Moved::Dropped
    );
    let taken = again.take_to_pending(T0 + HOUR).await.unwrap();
    assert!(matches!(taken.found, Found::Live(_)));
    assert_eq!(taken.moved, Moved::Dropped);
    assert!(!again.push_pending(token(103), T0 + HOUR, T0).await.unwrap());
    assert!(!again.drop_pending(&token(100)).await.unwrap());
    drop(again);
    assert!(
        kept(),
        "a sign-in, a sign-out or a send did not keep the newer list"
    );
    assert!(
        store(RELEASE_SHELL, &authority)
            .record
            .get()
            .unwrap()
            .is_none(),
        "the sign-out left a record"
    );

    // Once the newer app has sent its list, its credential gone, the pending end is this build's.
    store(RELEASE_SHELL, &authority).pending.delete().unwrap();
    let after = sessions(RELEASE_SHELL, &authority);
    assert!(after.push_pending(token(104), T0 + HOUR, T0).await.unwrap());
    assert_eq!(after.pending(T0).await.unwrap(), vec![token(104)]);
}
