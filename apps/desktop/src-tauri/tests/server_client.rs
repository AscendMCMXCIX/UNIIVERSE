//! The server client (src/server.rs) against a local mock server. It only sends: the session's
//! token is given to it for each request and goes out only as a bearer header to the build's own
//! server; a sign-in carries none; nothing is sent for a request page script may not make;
//! redirects are not followed; answers come back as they came, within the size limit; every
//! request names the app's version in its User-Agent. What the answers do to the session (a 401,
//! the minimum version's 426, a sign-out the server fails) is the commands' (tests/commands.rs).

mod common;

use std::sync::{Arc, Mutex};

use common::mock;
use serde_json::json;
use tokio::io::AsyncReadExt;
use tokio::net::TcpListener;
use uniiverse_desktop::error::Error;
use uniiverse_desktop::server::{parse_origin, ServerClient, Timeouts};
use uniiverse_desktop::session::Token;

/// The version the clients here are made with. It is not the package's own, so a client that put
/// a version of its own in its User-Agent (a constant, or Cargo's) is caught.
const VERSION: &str = "9.8.7-test.1";

fn client_with_version(origin: &str, version: &str) -> ServerClient {
    ServerClient::new(parse_origin(origin).unwrap(), version, Timeouts::default()).unwrap()
}

fn client(origin: &str) -> ServerClient {
    client_with_version(origin, VERSION)
}

const TOKEN: &str = "test-token-never-in-the-web-view-0000000000";

fn token() -> Token {
    Token::parse(TOKEN).unwrap()
}

fn bearer() -> Option<String> {
    Some(format!("Bearer {TOKEN}"))
}

/// The action call, the one request page script may make (K6).
async fn action(
    client: &ServerClient,
    body: serde_json::Value,
) -> Result<(u16, serde_json::Value), Error> {
    let call = client.page_call("POST", "/api/desktop/actions/run")?;
    let answer = client.request(&call, Some(body), &token()).await?;
    Ok((answer.status, answer.body))
}

#[tokio::test]
async fn signs_in_with_no_credential_and_sends_the_token_only_as_a_bearer() {
    let server = mock(vec![
        (
            200,
            vec![],
            format!(r#"{{"ok":true,"token":"{TOKEN}","session":{{"label":"Demo"}}}}"#),
        ),
        (200, vec![], r#"{"ok":true}"#.into()),
    ])
    .await;
    let client = client(&server.origin);

    // The sign-in's answer as it came, its token included, for the commands to take out; its
    // Debug shows the status alone.
    let answer = client.sign_in("demo", "a password").await.unwrap();
    assert_eq!(answer.status, 200);
    assert_eq!(answer.body["token"], TOKEN);
    assert!(!format!("{answer:?}").contains(TOKEN));

    let (status, _) = action(&client, json!({ "action": "a", "args": [] }))
        .await
        .unwrap();
    assert_eq!(status, 200);

    let requests = server.requests.lock().unwrap().clone();
    assert_eq!(requests.len(), 2);
    assert_eq!(
        (requests[0].method.as_str(), requests[0].path.as_str()),
        ("POST", "/api/desktop/session")
    );
    assert_eq!(requests[0].authorization, None);
    assert!(requests[0].header("cookie").is_none());
    let sent: serde_json::Value = serde_json::from_str(&requests[0].body).unwrap();
    assert_eq!(
        sent,
        json!({ "username": "demo", "password": "a password" })
    );
    assert_eq!(
        (requests[1].method.as_str(), requests[1].path.as_str()),
        ("POST", "/api/desktop/actions/run")
    );
    assert_eq!(requests[1].authorization, bearer());
}

#[tokio::test]
async fn every_request_names_the_version_it_was_made_with() {
    // Sign-in, the session check, the action call and the end: each carries
    // UNIIVERSE-Desktop/<version>, with the version the shell passed in (its package version, from
    // package.json).
    let server = mock(vec![
        (200, vec![], "{}".into()),
        (200, vec![], "{}".into()),
        (200, vec![], "{}".into()),
        (200, vec![], "{}".into()),
    ])
    .await;
    let client = client(&server.origin);
    client.sign_in("demo", "a password").await.unwrap();
    client.session(&token()).await.unwrap();
    action(&client, json!({})).await.unwrap();
    client.sign_out(&token()).await.unwrap();
    let agents: Vec<Option<String>> = server
        .requests
        .lock()
        .unwrap()
        .iter()
        .map(|r| r.user_agent.clone())
        .collect();
    assert_eq!(
        agents,
        vec![Some(format!("UNIIVERSE-Desktop/{VERSION}")); 4]
    );

    // Another version, another agent: no constant can pass both.
    let server = mock(vec![(200, vec![], "{}".into())]).await;
    let client = client_with_version(&server.origin, "2.1.0");
    action(&client, json!({})).await.unwrap();
    let requests = server.requests.lock().unwrap().clone();
    assert_eq!(
        requests[0].user_agent.as_deref(),
        Some("UNIIVERSE-Desktop/2.1.0")
    );
}

#[tokio::test]
async fn a_refused_sign_in_comes_back_as_it_came() {
    let server = mock(vec![(
        401,
        vec![],
        r#"{"ok":false,"error":"credentials","message":"Wrong username or password."}"#.into(),
    )])
    .await;
    let client = client(&server.origin);
    let answer = client.sign_in("demo", "wrong").await.unwrap();
    assert_eq!(answer.status, 401);
    assert_eq!(answer.body["error"], "credentials");
    assert_eq!(answer.body["message"], "Wrong username or password.");
}

#[tokio::test]
async fn sends_nothing_for_a_request_page_script_may_not_make() {
    let server = mock(vec![]).await;
    let client = client(&server.origin);
    // Phase 9's three sync routes are allowed (server.md 3.5), each as POST to its exact path.
    for (method, path) in [
        ("GET", "/api/admin/users"),
        ("POST", "https://evil.example/api/desktop/actions/run"),
        ("POST", "/api/desktop/sync/pull?x=1"),
        ("POST", "/api/desktop/sync/other"),
        ("POST", "https://evil.example/api/desktop/sync/pull"),
        ("POST", "/api/desktop/actions/run?x=1"),
    ] {
        assert!(
            matches!(client.page_call(method, path), Err(Error::Path(_))),
            "{method} {path}"
        );
    }
    for (method, path) in [
        ("DELETE", "/api/desktop/actions/run"),
        ("GET", "/api/desktop/actions/run"),
        ("GET", "/api/desktop/sync/pull"),
        ("DELETE", "/api/desktop/sync/start"),
    ] {
        assert!(
            matches!(client.page_call(method, path), Err(Error::Method(_))),
            "{method} {path}"
        );
    }
    assert_eq!(server.connections(), 0);
}

#[tokio::test]
async fn hands_on_a_401_and_the_minimum_version_s_answer_unchanged() {
    // The server's minimum desktop version (src/proxy.ts) answers 426 {"ok":false,"error":"outdated"},
    // and a session it ended 401. The page reads those answers (src/platform/server-actions.ts),
    // so they pass as they came; what each does to the session is the commands' (RC2, RC18).
    let server = mock(vec![
        (
            426,
            vec![("Cache-Control", "no-store".into())],
            r#"{"ok":false,"error":"outdated"}"#.into(),
        ),
        (401, vec![], r#"{"ok":false,"error":"signed-out"}"#.into()),
    ])
    .await;
    let client = client(&server.origin);
    let body = json!({ "action": "saveLineupAction", "args": [] });
    assert_eq!(
        action(&client, body.clone()).await.unwrap(),
        (426, json!({ "ok": false, "error": "outdated" }))
    );
    assert_eq!(
        action(&client, body).await.unwrap(),
        (401, json!({ "ok": false, "error": "signed-out" }))
    );
    for request in server.requests.lock().unwrap().iter() {
        assert_eq!(request.authorization, bearer());
    }
}

#[tokio::test]
async fn follows_no_redirect() {
    let elsewhere = mock(vec![(200, vec![], "{}".into())]).await;
    let server = mock(vec![(
        307,
        vec![(
            "Location",
            format!("{}/api/desktop/actions/run", elsewhere.origin),
        )],
        String::new(),
    )])
    .await;
    let client = client(&server.origin);
    let (status, _) = action(&client, json!({})).await.unwrap();
    assert_eq!(status, 307);
    assert!(elsewhere.requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn refuses_an_answer_over_the_size_limit() {
    let server = mock(vec![(
        200,
        vec![("Content-Length", "20000000".into())],
        "{}".into(),
    )])
    .await;
    let client = client(&server.origin);
    assert!(matches!(
        action(&client, json!({})).await,
        Err(Error::TooLarge(_))
    ));
}

#[tokio::test]
async fn the_end_goes_with_its_token_whatever_the_server_answers() {
    let server = mock(vec![(500, vec![], "<html>proxy error</html>".into())]).await;
    let client = client(&server.origin);
    assert_eq!(client.sign_out(&token()).await.unwrap(), 500);
    let requests = server.requests.lock().unwrap().clone();
    assert_eq!(requests.len(), 1);
    assert_eq!(
        (requests[0].method.as_str(), requests[0].path.as_str()),
        ("POST", "/api/desktop/session/end")
    );
    assert_eq!(requests[0].authorization, bearer());
}

#[tokio::test]
async fn nothing_is_sent_when_no_connection_can_be_made() {
    // A port that was just free: nothing listens there now.
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let client = client(&origin);
    let error = action(&client, json!({})).await.unwrap_err();
    assert!(matches!(error, Error::Unreachable(None)), "{error:?}");
    assert_eq!(serde_json::to_value(&error).unwrap()["kind"], "unreachable");
    let error = client.sign_out(&token()).await.unwrap_err();
    assert!(matches!(error, Error::Unreachable(None)), "{error:?}");
}

#[tokio::test]
async fn a_request_that_reached_the_server_without_an_answer_is_not_called_unsent() {
    // The server reads the whole request, then closes the connection without answering.
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let received = Arc::new(Mutex::new(Vec::<u8>::new()));
    let seen = received.clone();
    tokio::spawn(async move {
        let Ok((mut socket, _)) = listener.accept().await else {
            return;
        };
        let mut chunk = [0u8; 4096];
        loop {
            let n = socket.read(&mut chunk).await.unwrap_or(0);
            if n == 0 {
                break;
            }
            seen.lock().unwrap().extend_from_slice(&chunk[..n]);
            let text = String::from_utf8_lossy(&seen.lock().unwrap()).to_string();
            if text.contains("\r\n\r\n") && text.ends_with('}') {
                break;
            }
        }
        drop(socket);
    });
    let client = client(&origin);
    let error = action(&client, json!({ "action": "saveLineupAction", "args": [] }))
        .await
        .unwrap_err();
    assert!(matches!(error, Error::NoAnswer), "{error:?}");
    assert_eq!(serde_json::to_value(&error).unwrap()["kind"], "noAnswer");
    let request = String::from_utf8_lossy(&received.lock().unwrap()).to_string();
    assert!(
        request.starts_with("POST /api/desktop/actions/run "),
        "the server received the call"
    );
}
