//! The server client against a local mock server: the session token goes to the credential store
//! and out only as a bearer header to the build's own server, never back to the web view; nothing
//! is sent for a refused request; redirects are not followed; a 401 forgets the token, and the
//! minimum version's 426 does not; every request names the app's version in its User-Agent.

use std::sync::{Arc, Mutex};

use keyring_core::CredentialStore;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use uniiverse_desktop::error::Error;
use uniiverse_desktop::secure::TokenStore;
use uniiverse_desktop::server::{parse_origin, ServerClient};

#[derive(Debug, Clone)]
struct Recorded {
    method: String,
    path: String,
    authorization: Option<String>,
    user_agent: Option<String>,
    body: String,
}

struct Mock {
    origin: String,
    requests: Arc<Mutex<Vec<Recorded>>>,
}

/// A canned response: status, extra headers, body.
type Canned = (u16, Vec<(&'static str, String)>, String);

/// A server that answers each connection with the next canned response.
async fn mock(responses: Vec<Canned>) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let recorded = requests.clone();
    tokio::spawn(async move {
        for (status, headers, body) in responses {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 4096];
            let head_end = loop {
                let n = socket.read(&mut chunk).await.unwrap();
                if n == 0 {
                    break None;
                }
                buffer.extend_from_slice(&chunk[..n]);
                if let Some(i) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
                    break Some(i + 4);
                }
            };
            let Some(head_end) = head_end else { continue };
            let head = String::from_utf8_lossy(&buffer[..head_end]).to_string();
            let header = |name: &str| {
                head.lines().find_map(|l| {
                    l.split_once(':')
                        .filter(|(k, _)| k.eq_ignore_ascii_case(name))
                        .map(|(_, v)| v.trim().to_owned())
                })
            };
            let length: usize = header("content-length")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            while buffer.len() < head_end + length {
                let n = socket.read(&mut chunk).await.unwrap();
                if n == 0 {
                    break;
                }
                buffer.extend_from_slice(&chunk[..n]);
            }
            let mut first = head.lines().next().unwrap_or_default().split(' ');
            recorded.lock().unwrap().push(Recorded {
                method: first.next().unwrap_or_default().to_owned(),
                path: first.next().unwrap_or_default().to_owned(),
                authorization: header("authorization"),
                user_agent: header("user-agent"),
                body: String::from_utf8_lossy(&buffer[head_end..]).to_string(),
            });
            let mut response = format!(
                "HTTP/1.1 {status} X\r\nConnection: close\r\nContent-Type: application/json\r\n"
            );
            let mut has_length = false;
            for (name, value) in &headers {
                has_length |= name.eq_ignore_ascii_case("content-length");
                response.push_str(&format!("{name}: {value}\r\n"));
            }
            if !has_length {
                response.push_str(&format!("Content-Length: {}\r\n", body.len()));
            }
            response.push_str("\r\n");
            response.push_str(&body);
            let _ = socket.write_all(response.as_bytes()).await;
            let _ = socket.shutdown().await;
        }
    });
    Mock { origin, requests }
}

fn store() -> Arc<CredentialStore> {
    keyring_core::mock::Store::new().unwrap()
}

/// The version the clients here are made with. It is not the package's own, so a client that put
/// a version of its own in its User-Agent (a constant, or Cargo's) is caught.
const VERSION: &str = "9.8.7-test.1";

fn client_with_version(origin: &str, store: &Arc<CredentialStore>, version: &str) -> ServerClient {
    ServerClient::new(
        parse_origin(origin).unwrap(),
        TokenStore::new(store.clone(), "127.0.0.1"),
        version,
    )
    .unwrap()
}

fn client(origin: &str, store: &Arc<CredentialStore>) -> ServerClient {
    client_with_version(origin, store, VERSION)
}

const TOKEN: &str = "test-token-never-in-the-web-view";

#[tokio::test]
async fn signs_in_keeps_the_token_from_the_web_view_and_sends_it_only_as_a_bearer() {
    let server = mock(vec![
        (
            200,
            vec![],
            format!(r#"{{"token":"{TOKEN}","session":{{"displayName":"Demo"}}}}"#),
        ),
        (200, vec![], r#"{"ok":true}"#.into()),
    ])
    .await;
    let store = store();
    let client = client(&server.origin, &store);
    assert!(!client.signed_in().unwrap());

    let reply = client.sign_in("demo", "a password").await.unwrap();
    assert_eq!(reply.status, 200);
    assert!(reply.body.get("token").is_none());
    assert_eq!(reply.body["session"]["displayName"], "Demo");
    assert!(!serde_json::to_string(&reply).unwrap().contains(TOKEN));
    assert_eq!(
        TokenStore::new(store.clone(), "127.0.0.1")
            .get()
            .unwrap()
            .as_deref(),
        Some(TOKEN)
    );

    let reply = client
        .request("GET", "/api/desktop/sync/pull?cursor=1.0", None)
        .await
        .unwrap();
    assert_eq!(reply.status, 200);
    assert!(!serde_json::to_string(&reply).unwrap().contains(TOKEN));

    let requests = server.requests.lock().unwrap().clone();
    assert_eq!(requests.len(), 2);
    assert_eq!(
        (requests[0].method.as_str(), requests[0].path.as_str()),
        ("POST", "/api/desktop/session")
    );
    assert_eq!(requests[0].authorization, None);
    let sent: serde_json::Value = serde_json::from_str(&requests[0].body).unwrap();
    assert_eq!(
        sent,
        serde_json::json!({ "username": "demo", "password": "a password" })
    );
    assert_eq!(
        (requests[1].method.as_str(), requests[1].path.as_str()),
        ("GET", "/api/desktop/sync/pull?cursor=1.0")
    );
    assert_eq!(
        requests[1].authorization.as_deref(),
        Some(format!("Bearer {TOKEN}").as_str())
    );
}

#[tokio::test]
async fn every_request_names_the_version_it_was_made_with() {
    // Sign-in, a request with the session and sign-out: each carries UNIIVERSE-Desktop/<version>,
    // with the version the shell passed in (its package version, from package.json).
    let server = mock(vec![
        (200, vec![], format!(r#"{{"token":"{TOKEN}"}}"#)),
        (200, vec![], "{}".into()),
        (200, vec![], "{}".into()),
    ])
    .await;
    let store = store();
    let client = client(&server.origin, &store);
    client.sign_in("demo", "a password").await.unwrap();
    client
        .request("GET", "/api/desktop/sync/pull", None)
        .await
        .unwrap();
    client.sign_out().await.unwrap();
    let agents: Vec<Option<String>> = server
        .requests
        .lock()
        .unwrap()
        .iter()
        .map(|r| r.user_agent.clone())
        .collect();
    assert_eq!(
        agents,
        vec![Some(format!("UNIIVERSE-Desktop/{VERSION}")); 3]
    );

    // Another version, another agent: no constant can pass both.
    let server = mock(vec![(200, vec![], "{}".into())]).await;
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client_with_version(&server.origin, &store, "2.1.0");
    client
        .request("GET", "/api/desktop/sync/pull", None)
        .await
        .unwrap();
    let requests = server.requests.lock().unwrap().clone();
    assert_eq!(
        requests[0].user_agent.as_deref(),
        Some("UNIIVERSE-Desktop/2.1.0")
    );
}

#[tokio::test]
async fn a_refused_sign_in_stores_nothing_and_passes_the_reason_on() {
    let server = mock(vec![
        (
            401,
            vec![],
            r#"{"error":"Wrong username or password."}"#.into(),
        ),
        (200, vec![], "{}".into()),
    ])
    .await;
    let store = store();
    let client = client(&server.origin, &store);
    let reply = client.sign_in("demo", "wrong").await.unwrap();
    assert_eq!(reply.status, 401);
    assert_eq!(reply.body["error"], "Wrong username or password.");
    assert!(!client.signed_in().unwrap());
    // A 200 without a token is not a session either.
    assert!(matches!(
        client.sign_in("demo", "pw").await,
        Err(Error::BadResponse)
    ));
    assert!(!client.signed_in().unwrap());
}

#[tokio::test]
async fn sends_nothing_for_a_refused_request() {
    let server = mock(vec![]).await;
    let store = store();
    let client = client(&server.origin, &store);
    assert!(matches!(
        client.request("GET", "/api/desktop/sync/pull", None).await,
        Err(Error::SignedOut)
    ));
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    assert!(matches!(
        client.request("GET", "/api/admin/users", None).await,
        Err(Error::Path(_))
    ));
    assert!(matches!(
        client
            .request("GET", "https://evil.example/api/desktop/x", None)
            .await,
        Err(Error::Path(_))
    ));
    assert!(matches!(
        client
            .request("DELETE", "/api/desktop/sync/pull", None)
            .await,
        Err(Error::Method(_))
    ));
    assert!(server.requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn forgets_the_token_when_the_server_ends_the_session() {
    let server = mock(vec![(401, vec![], r#"{"error":"Signed out."}"#.into())]).await;
    let store = store();
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client(&server.origin, &store);
    let reply = client
        .request(
            "POST",
            "/api/desktop/sync/pull",
            Some(serde_json::json!({ "cursor": "1.0" })),
        )
        .await
        .unwrap();
    assert_eq!(reply.status, 401);
    assert!(!client.signed_in().unwrap());
}

#[tokio::test]
async fn hands_on_the_minimum_version_s_answer_unchanged_and_keeps_the_session() {
    // The server's minimum desktop version (src/proxy.ts) answers 426 {"ok":false,"error":"outdated"}.
    // The page reads that answer (src/platform/server-actions.ts), so it passes as it came, and,
    // unlike a 401, it ends no session: the next request still carries the token.
    let server = mock(vec![
        (
            426,
            vec![("Cache-Control", "no-store".into())],
            r#"{"ok":false,"error":"outdated"}"#.into(),
        ),
        (200, vec![], r#"{"ok":true}"#.into()),
    ])
    .await;
    let store = store();
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client(&server.origin, &store);
    let reply = client
        .request(
            "POST",
            "/api/desktop/actions/run",
            Some(serde_json::json!({ "action": "saveLineupAction", "args": [] })),
        )
        .await
        .unwrap();
    assert_eq!(reply.status, 426);
    assert_eq!(
        reply.body,
        serde_json::json!({ "ok": false, "error": "outdated" })
    );
    assert!(client.signed_in().unwrap(), "a 426 ends no session");

    let reply = client
        .request("GET", "/api/desktop/sync/pull", None)
        .await
        .unwrap();
    assert_eq!(reply.status, 200);
    let requests = server.requests.lock().unwrap().clone();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[1].path, "/api/desktop/sync/pull");
    for request in &requests {
        assert_eq!(
            request.authorization.as_deref(),
            Some(format!("Bearer {TOKEN}").as_str())
        );
    }
}

#[tokio::test]
async fn follows_no_redirect() {
    let elsewhere = mock(vec![(200, vec![], "{}".into())]).await;
    let server = mock(vec![(
        302,
        vec![(
            "Location",
            format!("{}/api/desktop/sync/pull", elsewhere.origin),
        )],
        String::new(),
    )])
    .await;
    let store = store();
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client(&server.origin, &store);
    let reply = client
        .request("GET", "/api/desktop/sync/pull", None)
        .await
        .unwrap();
    assert_eq!(reply.status, 302);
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
    let store = store();
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client(&server.origin, &store);
    assert!(matches!(
        client.request("GET", "/api/desktop/sync/pull", None).await,
        Err(Error::TooLarge(_))
    ));
}

#[tokio::test]
async fn signs_out_locally_even_when_the_server_fails() {
    let server = mock(vec![(500, vec![], "<html>proxy error</html>".into())]).await;
    let store = store();
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client(&server.origin, &store);
    client.sign_out().await.unwrap();
    assert!(!client.signed_in().unwrap());
    let requests = server.requests.lock().unwrap().clone();
    assert_eq!(requests.len(), 1);
    assert_eq!(
        (requests[0].method.as_str(), requests[0].path.as_str()),
        ("POST", "/api/desktop/session/end")
    );
    assert_eq!(
        requests[0].authorization.as_deref(),
        Some(format!("Bearer {TOKEN}").as_str())
    );
}

#[tokio::test]
async fn nothing_is_sent_when_no_connection_can_be_made() {
    // A port that was just free: nothing listens there now.
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let store = store();
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client(&origin, &store);
    let error = client
        .request(
            "POST",
            "/api/desktop/actions/run",
            Some(serde_json::json!({})),
        )
        .await
        .unwrap_err();
    assert!(matches!(error, Error::Unreachable), "{error:?}");
    assert_eq!(serde_json::to_value(&error).unwrap()["kind"], "unreachable");
    assert!(
        client.signed_in().unwrap(),
        "an unreachable server ends no session"
    );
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
    let store = store();
    TokenStore::new(store.clone(), "127.0.0.1")
        .set(TOKEN)
        .unwrap();
    let client = client(&origin, &store);
    let error = client
        .request(
            "POST",
            "/api/desktop/actions/run",
            Some(serde_json::json!({ "action": "saveLineupAction", "args": [] })),
        )
        .await
        .unwrap_err();
    assert!(matches!(error, Error::NoAnswer), "{error:?}");
    assert_eq!(serde_json::to_value(&error).unwrap()["kind"], "noAnswer");
    let request = String::from_utf8_lossy(&received.lock().unwrap()).to_string();
    assert!(
        request.starts_with("POST /api/desktop/actions/run "),
        "the server received the call"
    );
    assert!(client.signed_in().unwrap(), "a lost answer ends no session");
}
