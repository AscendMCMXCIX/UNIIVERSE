//! The network side of the image sources: the client for the two image hosts that are not the
//! server (Data Dragon, and CommunityDragon once D9 lifts its refusal), the capped body read, and
//! the guards that keep a page of images from flooding a source or waiting on one that is down:
//!   - a breaker per source: three failures in a row (no connection, no answer in time, a 5xx)
//!     close the source to the network for `Limits::breaker_interval`;
//!   - a memory of misses (404s and refused answers) for `Limits::miss_age`, at most 1,000;
//!   - one fetch at a time per image and partition (single flight): a second request for the same
//!     image waits for the first, then reads the disk again;
//!   - permits per source: 6 for Data Dragon, 6 for CommunityDragon, 4 for the server.
//!
//! The server's own image routes are fetched by server.rs (`ServerClient::fetch_member_image` and
//! `fetch_public_image`), the only module that holds the session's token.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use reqwest::redirect::Policy;
use tokio::sync::{OwnedMutexGuard, OwnedSemaphorePermit, Semaphore};

use super::store::Key;
use super::Source;

/// How long the Data Dragon client waits for a connection.
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// How long it waits for a whole answer, from connecting to the body's last byte.
pub const TIMEOUT: Duration = Duration::from_secs(30);
/// Failures in a row that open a source's breaker.
pub const BREAKER_FAILURES: u32 = 3;
/// The most misses remembered at once.
pub const MAX_MISSES: usize = 1_000;
/// Requests in flight at once, per source.
pub const DATA_DRAGON_PERMITS: usize = 6;
pub const COMMUNITY_DRAGON_PERMITS: usize = 6;
/// Shared by the server's three sources: members' pictures, branding and public pictures.
pub const SERVER_PERMITS: usize = 4;

/// The client for Data Dragon and CommunityDragon: never a credential, a cookie or a referrer (this
/// reqwest is built without its cookie store, and no header is added but the user agent), no
/// redirect followed, https only in a build (`https_only` is false only for tests' local servers).
/// None if the client cannot be built: their images are then answered 503.
pub fn third_party_client(user_agent: &str, https_only: bool) -> Option<reqwest::Client> {
    crate::server::install_crypto_provider();
    reqwest::Client::builder()
        .https_only(https_only)
        .redirect(Policy::none())
        .referer(false)
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(TIMEOUT)
        .user_agent(user_agent)
        .build()
        .ok()
}

/// Why a request brought back no answer, or no whole answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// No connection could be made (refused, unreachable, the name not found, TLS refused).
    Connect,
    /// No answer, or no whole answer, in the time allowed.
    Timeout,
    /// Anything else on the way: the connection cut, an answer that is not HTTP.
    Broken,
}

impl Failure {
    pub fn of(error: &reqwest::Error) -> Failure {
        if error.is_timeout() {
            Failure::Timeout
        } else if error.is_connect() {
            Failure::Connect
        } else {
            Failure::Broken
        }
    }
}

/// What a fetch brought back: an answer, its body still to read, or no answer.
#[derive(Debug)]
pub enum Sent {
    Answer(reqwest::Response),
    Failed(Failure),
}

impl From<reqwest::Result<reqwest::Response>> for Sent {
    fn from(result: reqwest::Result<reqwest::Response>) -> Sent {
        match result {
            Ok(response) => Sent::Answer(response),
            Err(error) => Sent::Failed(Failure::of(&error)),
        }
    }
}

/// Why a body was not read whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReadError {
    /// Larger than the cap, declared or as it arrived: the rest is not read.
    TooLarge,
    /// Cut off, or too slow.
    Failed(Failure),
}

/// The answer's body, up to `cap` bytes: refused at once if its declared length is larger, and as
/// soon as the bytes that arrive pass the cap otherwise.
pub async fn read_capped(
    mut response: reqwest::Response,
    cap: usize,
) -> Result<Vec<u8>, ReadError> {
    let declared = response.content_length();
    if declared.is_some_and(|length| length > cap as u64) {
        return Err(ReadError::TooLarge);
    }
    let mut body = Vec::with_capacity(declared.map_or(0, |length| length as usize));
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| ReadError::Failed(Failure::of(&error)))?
    {
        if body.len() + chunk.len() > cap {
            return Err(ReadError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Debug, Default, Clone, Copy)]
struct Breaker {
    failures: u32,
    open_until: Option<Instant>,
}

/// A breaker per source. After `BREAKER_FAILURES` failures in a row the source is closed to the
/// network for the interval; after it, requests go out again, and one more failure closes it
/// again at once, while an answer resets it.
#[derive(Debug)]
pub struct Breakers {
    interval: Duration,
    states: Mutex<HashMap<Source, Breaker>>,
}

impl Breakers {
    pub fn new(interval: Duration) -> Breakers {
        Breakers {
            interval,
            states: Mutex::default(),
        }
    }

    /// Whether a request to `source` may go out at `now`.
    pub fn allows(&self, source: Source, now: Instant) -> bool {
        lock(&self.states)
            .get(&source)
            .and_then(|breaker| breaker.open_until)
            .is_none_or(|until| now >= until)
    }

    /// A failure: no connection, no answer in time, or a 5xx.
    pub fn failed(&self, source: Source, now: Instant) {
        let mut states = lock(&self.states);
        let breaker = states.entry(source).or_default();
        breaker.failures = breaker.failures.saturating_add(1);
        if breaker.failures >= BREAKER_FAILURES {
            breaker.open_until = Some(now + self.interval);
        }
    }

    /// An answer that is not a failure: the count starts again.
    pub fn answered(&self, source: Source) {
        lock(&self.states).remove(&source);
    }
}

/// Where a fetch belongs: a member's picture to the session it was fetched for, every other image
/// to no session. Single flight and the miss memory are kept per slot, so one session's answer is
/// never another's.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Slot {
    pub session: Option<String>,
    pub key: Key,
}

/// The 404s and refused answers of the last `age`, with the status each was answered: the same
/// request is answered that status again without going out. At most `MAX_MISSES`: the expired are
/// dropped first, then the oldest.
#[derive(Debug)]
pub struct Misses {
    age: Duration,
    seen: Mutex<HashMap<Slot, (Instant, u16)>>,
}

impl Misses {
    pub fn new(age: Duration) -> Misses {
        Misses {
            age,
            seen: Mutex::default(),
        }
    }

    /// The status remembered for `slot` at `now`, if its miss is younger than the age.
    pub fn remembered(&self, slot: &Slot, now: Instant) -> Option<u16> {
        let mut seen = lock(&self.seen);
        match seen.get(slot) {
            Some(&(at, status)) if now.saturating_duration_since(at) < self.age => Some(status),
            Some(_) => {
                seen.remove(slot);
                None
            }
            None => None,
        }
    }

    pub fn remember(&self, slot: Slot, status: u16, now: Instant) {
        let mut seen = lock(&self.seen);
        if seen.len() >= MAX_MISSES && !seen.contains_key(&slot) {
            let age = self.age;
            seen.retain(|_, &mut (at, _)| now.saturating_duration_since(at) < age);
            if seen.len() >= MAX_MISSES {
                if let Some(oldest) = seen
                    .iter()
                    .min_by_key(|(_, &(at, _))| at)
                    .map(|(slot, _)| slot.clone())
                {
                    seen.remove(&oldest);
                }
            }
        }
        seen.insert(slot, (now, status));
    }

    pub fn len(&self) -> usize {
        lock(&self.seen).len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

type Locks = Arc<Mutex<HashMap<Slot, Arc<tokio::sync::Mutex<()>>>>>;

/// One fetch at a time per slot.
#[derive(Debug, Default)]
pub struct Flights {
    locks: Locks,
}

/// A slot held: no other request for it fetches until this is dropped. Dropping it lets the next
/// in, and forgets the slot when no one else holds or waits for it.
#[derive(Debug)]
pub struct InFlight {
    guard: Option<OwnedMutexGuard<()>>,
    slot: Slot,
    locks: Locks,
}

impl Flights {
    /// Holds `slot`, waiting while another request holds it. The flag says whether it waited: the
    /// other request may have kept the image meanwhile, so the disk is read again.
    pub async fn enter(&self, slot: Slot) -> (InFlight, bool) {
        let mutex = lock(&self.locks).entry(slot.clone()).or_default().clone();
        let (guard, waited) = match mutex.clone().try_lock_owned() {
            Ok(guard) => (guard, false),
            Err(_) => (mutex.lock_owned().await, true),
        };
        (
            InFlight {
                guard: Some(guard),
                slot,
                locks: self.locks.clone(),
            },
            waited,
        )
    }

    /// Slots held or waited for, for the tests.
    pub fn len(&self) -> usize {
        lock(&self.locks).len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        drop(self.guard.take());
        let mut locks = lock(&self.locks);
        if locks
            .get(&self.slot)
            .is_some_and(|mutex| Arc::strong_count(mutex) == 1)
        {
            locks.remove(&self.slot);
        }
    }
}

/// Requests in flight at once, per source: Data Dragon's and CommunityDragon's own, and one count
/// for the server's three sources.
#[derive(Debug)]
pub struct Permits {
    data_dragon: Arc<Semaphore>,
    community_dragon: Arc<Semaphore>,
    server: Arc<Semaphore>,
}

impl Default for Permits {
    fn default() -> Permits {
        Permits {
            data_dragon: Arc::new(Semaphore::new(DATA_DRAGON_PERMITS)),
            community_dragon: Arc::new(Semaphore::new(COMMUNITY_DRAGON_PERMITS)),
            server: Arc::new(Semaphore::new(SERVER_PERMITS)),
        }
    }
}

impl Permits {
    fn semaphore(&self, source: Source) -> &Arc<Semaphore> {
        match source {
            Source::DataDragon => &self.data_dragon,
            Source::CommunityDragon => &self.community_dragon,
            Source::Member | Source::Branding | Source::Public => &self.server,
        }
    }

    /// A permit for one request to `source`, waiting while all are taken. The semaphores are never
    /// closed, so this gives None only if one were.
    pub async fn acquire(&self, source: Source) -> Option<OwnedSemaphorePermit> {
        self.semaphore(source).clone().acquire_owned().await.ok()
    }

    /// Permits free now for `source`, for the tests.
    pub fn available(&self, source: Source) -> usize {
        self.semaphore(source).available_permits()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use url::Url;

    fn slot(session: Option<&str>, path: &str) -> Slot {
        let url = Url::parse(&format!("https://ddragon.leagueoflegends.com/{path}")).unwrap();
        Slot {
            session: session.map(String::from),
            key: Key::of(Source::DataDragon, &url),
        }
    }

    #[test]
    fn three_failures_in_a_row_open_a_breaker_for_its_interval() {
        let breakers = Breakers::new(Duration::from_secs(30));
        let start = Instant::now();
        assert!(breakers.allows(Source::DataDragon, start));
        breakers.failed(Source::DataDragon, start);
        breakers.failed(Source::DataDragon, start);
        assert!(breakers.allows(Source::DataDragon, start), "two failures");
        breakers.failed(Source::DataDragon, start);
        assert!(!breakers.allows(Source::DataDragon, start), "three");
        assert!(!breakers.allows(Source::DataDragon, start + Duration::from_secs(29)));
        // Each source has its own.
        assert!(breakers.allows(Source::Branding, start));
        // After the interval requests go out again; one more failure closes it at once.
        let later = start + Duration::from_secs(30);
        assert!(breakers.allows(Source::DataDragon, later));
        breakers.failed(Source::DataDragon, later);
        assert!(!breakers.allows(Source::DataDragon, later));
        // An answer resets it.
        let after = later + Duration::from_secs(30);
        breakers.answered(Source::DataDragon);
        assert!(breakers.allows(Source::DataDragon, after));
        breakers.failed(Source::DataDragon, after);
        breakers.failed(Source::DataDragon, after);
        assert!(breakers.allows(Source::DataDragon, after));
    }

    #[test]
    fn an_answer_between_failures_starts_the_count_again() {
        let breakers = Breakers::new(Duration::from_secs(30));
        let now = Instant::now();
        breakers.failed(Source::Member, now);
        breakers.failed(Source::Member, now);
        breakers.answered(Source::Member);
        breakers.failed(Source::Member, now);
        breakers.failed(Source::Member, now);
        assert!(breakers.allows(Source::Member, now));
    }

    #[test]
    fn a_miss_is_remembered_for_its_age_per_slot() {
        let misses = Misses::new(Duration::from_secs(600));
        let now = Instant::now();
        let art = slot(None, "cdn/img/champion/tiles/Aatrox_0.jpg");
        assert_eq!(misses.remembered(&art, now), None);
        misses.remember(art.clone(), 404, now);
        assert_eq!(misses.remembered(&art, now), Some(404));
        assert_eq!(
            misses.remembered(&art, now + Duration::from_secs(599)),
            Some(404)
        );
        assert_eq!(
            misses.remembered(&art, now + Duration::from_secs(600)),
            None
        );
        // Forgotten once expired.
        assert!(misses.is_empty());
        // One session's miss is not another's.
        let path = "cdn/img/champion/tiles/Ahri_0.jpg";
        misses.remember(slot(Some("a"), path), 404, now);
        assert_eq!(misses.remembered(&slot(Some("b"), path), now), None);
        assert_eq!(misses.remembered(&slot(None, path), now), None);
        assert_eq!(misses.remembered(&slot(Some("a"), path), now), Some(404));
    }

    #[test]
    fn at_most_a_thousand_misses_dropping_the_expired_then_the_oldest() {
        let misses = Misses::new(Duration::from_secs(600));
        let start = Instant::now();
        for i in 0..MAX_MISSES {
            misses.remember(
                slot(None, &format!("{i}.png")),
                404,
                start + Duration::from_millis(i as u64),
            );
        }
        assert_eq!(misses.len(), MAX_MISSES);
        // Full: the oldest goes.
        let now = start + Duration::from_secs(10);
        misses.remember(slot(None, "new.png"), 502, now);
        assert_eq!(misses.len(), MAX_MISSES);
        assert_eq!(misses.remembered(&slot(None, "0.png"), now), None);
        assert_eq!(misses.remembered(&slot(None, "1.png"), now), Some(404));
        assert_eq!(misses.remembered(&slot(None, "new.png"), now), Some(502));
        // Full again, once all but the newest have expired: the expired all go.
        let late = start + Duration::from_secs(605);
        misses.remember(slot(None, "late.png"), 404, late);
        assert_eq!(misses.len(), 2);
        // A slot already remembered is renewed, and drops nothing.
        misses.remember(slot(None, "late.png"), 502, late);
        assert_eq!(misses.len(), 2);
        assert_eq!(misses.remembered(&slot(None, "late.png"), late), Some(502));
    }

    #[tokio::test]
    async fn one_fetch_at_a_time_per_slot_and_the_slot_is_forgotten_after() {
        let flights = Flights::default();
        let art = slot(None, "a.png");
        let (first, waited) = flights.enter(art.clone()).await;
        assert!(!waited);
        // Another slot is not held up.
        let (other, waited) = flights.enter(slot(Some("s"), "a.png")).await;
        assert!(!waited);
        drop(other);
        // The same slot waits until the first lets go.
        let flights = Arc::new(flights);
        let waiting = tokio::spawn({
            let flights = flights.clone();
            let art = art.clone();
            async move {
                let (_held, waited) = flights.enter(art).await;
                waited
            }
        });
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(!waiting.is_finished());
        drop(first);
        assert!(waiting.await.unwrap(), "the second request waited");
        assert!(flights.is_empty(), "no slot is kept once no one holds it");
    }

    #[tokio::test]
    async fn permits_bound_each_source_and_the_server_s_three_share_theirs() {
        let permits = Permits::default();
        assert_eq!(permits.available(Source::DataDragon), 6);
        assert_eq!(permits.available(Source::CommunityDragon), 6);
        assert_eq!(permits.available(Source::Member), 4);
        let held = permits.acquire(Source::Member).await.unwrap();
        assert_eq!(permits.available(Source::Branding), 3);
        assert_eq!(permits.available(Source::Public), 3);
        assert_eq!(permits.available(Source::DataDragon), 6);
        drop(held);
        assert_eq!(permits.available(Source::Member), 4);
        let mut all = Vec::new();
        for _ in 0..6 {
            all.push(permits.acquire(Source::DataDragon).await.unwrap());
        }
        let blocked = tokio::time::timeout(
            Duration::from_millis(50),
            permits.acquire(Source::DataDragon),
        );
        assert!(blocked.await.is_err(), "the seventh waits");
    }

    #[tokio::test]
    async fn the_body_is_read_up_to_its_cap() {
        // A body that declares no length is counted as it arrives: tests/images.rs answers one
        // from a local server.
        use tauri::http;
        let answer = |body: &'static [u8]| reqwest::Response::from(http::Response::new(body));
        assert_eq!(
            read_capped(answer(b"12345"), 5).await,
            Ok(b"12345".to_vec())
        );
        assert_eq!(
            read_capped(answer(b"123456"), 5).await,
            Err(ReadError::TooLarge)
        );
        assert_eq!(read_capped(answer(b""), 0).await, Ok(Vec::new()));
        assert_eq!(read_capped(answer(b"1"), 0).await, Err(ReadError::TooLarge));
    }

    #[tokio::test]
    async fn a_build_s_client_refuses_anything_but_https_before_connecting() {
        let client = third_party_client("UNIIVERSE-Desktop/1.0.0", true).unwrap();
        // Nothing listens on port 9 here; the refusal comes before any connection is tried.
        let error = client
            .get("http://127.0.0.1:9/cdn/img/champion/tiles/Aatrox_0.jpg")
            .send()
            .await
            .unwrap_err();
        assert!(error.is_builder(), "{error:?}");
        assert!(!error.is_connect());
    }
}
