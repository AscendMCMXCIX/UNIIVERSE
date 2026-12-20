//! A local HTTP server for the integration tests (tests/server_client.rs, tests/images.rs). It
//! answers each connection, one at a time, with the next answer of its list, and records what
//! each request carried: the method, the path and query, every header and the body. Once its list
//! is spent it still accepts and records every request, and answers it 500, so a test can see a
//! request that should not have been sent. `serve_each` answers every connection at once instead,
//! each with the same answer, so a test sees each request as it arrives however many are waiting.

#![allow(dead_code)]

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;

/// What a request carried.
#[derive(Debug, Clone)]
pub struct Recorded {
    pub method: String,
    /// The path and query, as sent.
    pub path: String,
    pub authorization: Option<String>,
    pub user_agent: Option<String>,
    /// Every header line, its name in lower case, in the order sent.
    pub headers: Vec<(String, String)>,
    pub body: String,
    /// When the request's head had reached the server.
    pub arrived: Instant,
}

impl Recorded {
    /// The value of the header `name` (any case), if the request sent it.
    pub fn header(&self, name: &str) -> Option<&str> {
        let name = name.to_ascii_lowercase();
        self.headers
            .iter()
            .find(|(sent, _)| *sent == name)
            .map(|(_, value)| value.as_str())
    }
}

pub struct Mock {
    pub origin: String,
    pub requests: Arc<Mutex<Vec<Recorded>>>,
    connections: Arc<AtomicUsize>,
}

impl Mock {
    pub fn recorded(&self) -> Vec<Recorded> {
        self.requests.lock().unwrap().clone()
    }

    /// Connections accepted so far, whether or not a request came on them.
    pub fn connections(&self) -> usize {
        self.connections.load(Ordering::SeqCst)
    }
}

/// A canned response, as tests/server_client.rs writes them: status, extra headers, body. Sent as
/// JSON.
pub type Canned = (u16, Vec<(&'static str, String)>, String);

/// An answer with any status, headers and bytes.
#[derive(Debug, Clone)]
pub struct Answer {
    pub status: u16,
    /// Sent first, unless None.
    pub content_type: Option<String>,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    /// No Content-Length: the body ends when the connection closes.
    pub close_delimited: bool,
    /// Waits this long before answering.
    pub delay: Duration,
    /// Waits for a permit of this gate before answering: the test lets it go.
    pub gate: Option<Arc<Semaphore>>,
}

impl Answer {
    pub fn new(status: u16, content_type: &str, body: impl Into<Vec<u8>>) -> Answer {
        Answer {
            status,
            content_type: Some(content_type.to_owned()),
            headers: Vec::new(),
            body: body.into(),
            close_delimited: false,
            delay: Duration::ZERO,
            gate: None,
        }
    }

    /// An answer with no Content-Type.
    pub fn untyped(status: u16, body: impl Into<Vec<u8>>) -> Answer {
        Answer {
            content_type: None,
            ..Answer::new(status, "", body)
        }
    }

    pub fn header(mut self, name: &str, value: &str) -> Answer {
        self.headers.push((name.to_owned(), value.to_owned()));
        self
    }

    pub fn close_delimited(mut self) -> Answer {
        self.close_delimited = true;
        self
    }

    pub fn delayed(mut self, delay: Duration) -> Answer {
        self.delay = delay;
        self
    }

    pub fn gated(mut self, gate: Arc<Semaphore>) -> Answer {
        self.gate = Some(gate);
        self
    }
}

impl From<Canned> for Answer {
    fn from((status, headers, body): Canned) -> Answer {
        Answer {
            headers: headers
                .into_iter()
                .map(|(name, value)| (name.to_owned(), value))
                .collect(),
            ..Answer::new(status, "application/json", body)
        }
    }
}

/// A server that answers each connection with the next canned response.
pub async fn mock(responses: Vec<Canned>) -> Mock {
    serve(responses.into_iter().map(Answer::from).collect()).await
}

/// A server that answers each connection with the next answer, then 500 to any more.
pub async fn serve(answers: Vec<Answer>) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let connections = Arc::new(AtomicUsize::new(0));
    let (recorded, accepted) = (requests.clone(), connections.clone());
    tokio::spawn(async move {
        let mut answers = answers.into_iter();
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            accepted.fetch_add(1, Ordering::SeqCst);
            if !receive(&mut socket, &recorded).await {
                continue;
            }
            let answer = answers
                .next()
                .unwrap_or_else(|| Answer::untyped(500, Vec::new()));
            respond(&mut socket, &answer).await;
        }
    });
    Mock {
        origin,
        requests,
        connections,
    }
}

/// A server that answers every connection at once, each on its own task as a real server does,
/// with `answer`: each request is recorded as it arrives, while others wait for their answers. A
/// gated answer takes one permit of its gate per connection.
pub async fn serve_each(answer: Answer) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let connections = Arc::new(AtomicUsize::new(0));
    let (recorded, accepted) = (requests.clone(), connections.clone());
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            accepted.fetch_add(1, Ordering::SeqCst);
            let (recorded, answer) = (recorded.clone(), answer.clone());
            tokio::spawn(async move {
                if receive(&mut socket, &recorded).await {
                    respond(&mut socket, &answer).await;
                }
            });
        }
    });
    Mock {
        origin,
        requests,
        connections,
    }
}

/// What `serve_fn` answers a request with, chosen by what the request carried.
pub type Route = Arc<dyn Fn(&Recorded) -> Answer + Send + Sync>;

/// A server that answers every connection at once, each on its own task, with what `route` gives
/// for the request it recorded: a test server for the session commands (tests/commands.rs), which
/// answers a sign-in, a session check, an end and an action call each in its own way, and can hold
/// one answer (a gated answer) while others go through.
pub async fn serve_fn(route: Route) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let connections = Arc::new(AtomicUsize::new(0));
    let (recorded, accepted) = (requests.clone(), connections.clone());
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            accepted.fetch_add(1, Ordering::SeqCst);
            let (recorded, route) = (recorded.clone(), route.clone());
            tokio::spawn(async move {
                if let Some(request) = read_request(&mut socket).await {
                    recorded.lock().unwrap().push(request.clone());
                    respond(&mut socket, &route(&request)).await;
                }
            });
        }
    });
    Mock {
        origin,
        requests,
        connections,
    }
}

/// Reads one request on `socket` and records it. False when the connection closed before the
/// request's head was whole: nothing is recorded, and nothing is answered.
async fn receive(socket: &mut TcpStream, recorded: &Mutex<Vec<Recorded>>) -> bool {
    match read_request(socket).await {
        Some(request) => {
            recorded.lock().unwrap().push(request);
            true
        }
        None => false,
    }
}

/// Reads one request on `socket`; None when the connection closed before the request's head was
/// whole.
async fn read_request(socket: &mut TcpStream) -> Option<Recorded> {
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    let head_end = loop {
        let n = socket.read(&mut chunk).await.unwrap_or(0);
        if n == 0 {
            break None;
        }
        buffer.extend_from_slice(&chunk[..n]);
        if let Some(i) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
            break Some(i + 4);
        }
    };
    let head_end = head_end?;
    let arrived = Instant::now();
    let head = String::from_utf8_lossy(&buffer[..head_end]).to_string();
    let headers: Vec<(String, String)> = head
        .lines()
        .skip(1)
        .filter_map(|line| {
            line.split_once(':')
                .map(|(name, value)| (name.trim().to_ascii_lowercase(), value.trim().to_owned()))
        })
        .collect();
    let header = |name: &str| {
        headers
            .iter()
            .find(|(sent, _)| sent == name)
            .map(|(_, value)| value.clone())
    };
    let length: usize = header("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    while buffer.len() < head_end + length {
        let n = socket.read(&mut chunk).await.unwrap_or(0);
        if n == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk[..n]);
    }
    let mut first = head.lines().next().unwrap_or_default().split(' ');
    Some(Recorded {
        method: first.next().unwrap_or_default().to_owned(),
        path: first.next().unwrap_or_default().to_owned(),
        authorization: header("authorization"),
        user_agent: header("user-agent"),
        headers: headers.clone(),
        body: String::from_utf8_lossy(&buffer[head_end..]).to_string(),
        arrived,
    })
}

/// Sends `answer` on `socket` once its gate lets it go and its delay has passed, then closes it.
async fn respond(socket: &mut TcpStream, answer: &Answer) {
    if let Some(gate) = &answer.gate {
        let _ = gate.acquire().await.map(|permit| permit.forget());
    }
    if !answer.delay.is_zero() {
        tokio::time::sleep(answer.delay).await;
    }
    let mut response = format!("HTTP/1.1 {} X\r\nConnection: close\r\n", answer.status);
    if let Some(content_type) = &answer.content_type {
        response.push_str(&format!("Content-Type: {content_type}\r\n"));
    }
    let mut has_length = false;
    for (name, value) in &answer.headers {
        has_length |= name.eq_ignore_ascii_case("content-length");
        response.push_str(&format!("{name}: {value}\r\n"));
    }
    if !has_length && !answer.close_delimited {
        response.push_str(&format!("Content-Length: {}\r\n", answer.body.len()));
    }
    response.push_str("\r\n");
    let mut bytes = response.into_bytes();
    bytes.extend_from_slice(&answer.body);
    let _ = socket.write_all(&bytes).await;
    let _ = socket.shutdown().await;
}
