//! Each guest has a separate short-lived URL, valid only while joined.
//! Read the requested slice from the host's browser on demand, with backpressure.
use super::*;
use axum::{
    body::{Body, Bytes},
    extract::{Path, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::Response,
};
use tokio::sync::oneshot;
const BLOCK: u64 = 256 * 1024;
pub(super) struct Relay {
    pub(super) tracks: bool,
    pub(super) resources: HashMap<String, mpsc::Sender<Bytes>>,
    pub(super) source: Option<String>,
    pub(super) offer: Option<String>,
    pub(super) size: u64,
    pub(super) mime: &'static str,
    pub(super) keys: HashMap<String, String>,
    pub(super) pending: HashMap<String, (usize, oneshot::Sender<Bytes>)>,
}
impl Relay {
    pub(super) fn new(hello: &Value) -> Result<Self, &'static str> {
        let size = hello["size"]
            .as_u64()
            .filter(|s| *s > 0 && *s <= 100 * 1024 * 1024 * 1024)
            .ok_or("Choose a video up to 100 GiB.")?;
        let mime = match hello["mime"].as_str() {
            Some("video/mp4") => "video/mp4",
            Some("video/webm") => "video/webm",
            _ => return Err("Use an MP4 or WebM in server mode."),
        };
        Ok(Self {
            tracks: hello["tracks"] == true,
            resources: HashMap::new(),
            source: None,
            offer: None,
            size,
            mime,
            keys: HashMap::new(),
            pending: HashMap::new(),
        })
    }
    pub(super) fn grant(&mut self, id: &str) -> String {
        let key = random_id();
        self.keys.insert(key.clone(), id.to_owned());
        format!("/watch/{key}")
    }
    pub(super) fn revoke(&mut self, id: &str) {
        self.keys.retain(|_, v| v != id)
    }
    pub(super) fn accept(&mut self, b: Bytes) {
        if let Some(raw) = b.get(..32)
            && let Ok(tag) = std::str::from_utf8(raw)
            && let Some((len, tx)) = self.pending.remove(tag)
            && b.len() == len + 32
        {
            let _ = tx.send(b.slice(32..));
        }
    }
}

fn range(value: &str, size: u64) -> Option<(u64, u64)> {
    let (a, b) = value.strip_prefix("bytes=")?.split_once('-')?;
    if a.is_empty() {
        let amount = b.parse::<u64>().ok()?;
        return (amount > 0).then_some((size.saturating_sub(amount), size - 1));
    }
    let first = a.parse::<u64>().ok()?;
    let last = if b.is_empty() {
        size - 1
    } else {
        b.parse::<u64>().ok()?.min(size - 1)
    };
    (first <= last).then_some((first, last))
}

async fn part(app: &App, room: &str, key: &str, offset: u64, len: u64) -> Option<Bytes> {
    let (tx, rx) = oneshot::channel();
    {
        let mut rooms = app.rooms.lock().await;
        let r = rooms.get_mut(room)?;
        let relay = r.relay.as_mut()?;
        if !relay.keys.contains_key(key) {
            return None;
        }
        relay.pending.retain(|_, (_, tx)| !tx.is_closed());
        if relay.pending.len() >= 12 {
            return None;
        }
        let tag = random_id();
        let request = json!({"kind":"read","offset":offset,"length":len,"tag":tag});
        r.people
            .get(relay.source.as_ref().unwrap_or(&r.host))?
            .try_send(request.to_string())
            .ok()?;
        relay.pending.insert(tag, (len as usize, tx));
    }
    timeout(Duration::from_secs(25), rx).await.ok()?.ok()
}

pub async fn video(
    State(app): State<Arc<App>>,
    Path(key): Path<String>,
    headers: HeaderMap,
    method: Method,
) -> Result<Response, StatusCode> {
    let (code, size, mime) = {
        let rooms = app.rooms.lock().await;
        rooms
            .iter()
            .find_map(|(code, room)| {
                let f = room.relay.as_ref()?;
                f.keys
                    .contains_key(&key)
                    .then(|| (code.clone(), f.size, f.mime))
            })
            .ok_or(StatusCode::NOT_FOUND)?
    };
    let mut res = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes");
    let (first, last) = if let Some(h) = headers.get(header::RANGE) {
        let Some((a, b)) = h.to_str().ok().and_then(|s| range(s, size)) else {
            return Ok(res
                .status(416)
                .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .body(Body::empty())
                .unwrap());
        };
        res = res
            .status(206)
            .header(header::CONTENT_RANGE, format!("bytes {a}-{b}/{size}"));
        (a, b)
    } else {
        (0, size - 1)
    };
    res = res.header(header::CONTENT_LENGTH, last - first + 1);
    if method == Method::HEAD {
        return Ok(res.body(Body::empty()).unwrap());
    }
    let stream = futures_util::stream::try_unfold(
        (app, code, key, first),
        move |(app, code, key, at)| async move {
            if at > last {
                return Ok::<_, std::io::Error>(None);
            }
            let len = (last - at + 1).min(BLOCK);
            let bytes = part(&app, &code, &key, at, len)
                .await
                .ok_or_else(|| std::io::Error::other("Host unavailable"))?;
            Ok(Some((bytes, (app, code, key, at + len))))
        },
    );
    Ok(res.body(Body::from_stream(stream)).unwrap())
}

#[test]
fn ranges() {
    assert_eq!(range("bytes=0-1", 30), Some((0, 1)));
    assert_eq!(range("bytes=2-", 30), Some((2, 29)));
    assert_eq!(range("bytes=-5", 30), Some((25, 29)));
    assert_eq!(range("bytes=31-", 30), None);
    assert_eq!(range("bytes=2-1", 30), None);
}

// Each track request uses the current viewer's scoped movie grant. Only the
// host can answer it. A volunteer supplies the movie bytes, never the library.
fn track_type(path: &str) -> Option<&'static str> {
    let digits =
        |s: &str, n: usize| !s.is_empty() && s.len() <= n && s.bytes().all(|b| b.is_ascii_digit());
    match path.split('/').collect::<Vec<_>>().as_slice() {
        ["tracks"] => Some("application/json"),
        ["captions", name] if digits(name.strip_suffix(".vtt")?, 6) => Some("text/vtt"),
        ["audio", idx, sid, name]
            if digits(idx, 6) && sid.len() == 32 && sid.bytes().all(|b| b.is_ascii_hexdigit()) =>
        {
            if *name == "main.m3u8" {
                Some("application/vnd.apple.mpegurl")
            } else if digits(name.strip_suffix(".ts")?, 7) {
                Some("video/mp2t")
            } else {
                None
            }
        }
        _ => None,
    }
}

pub async fn track(
    State(app): State<Arc<App>>,
    Path((key, suffix)): Path<(String, String)>,
) -> Result<Response, StatusCode> {
    let kind = track_type(&suffix).ok_or(StatusCode::NOT_FOUND)?;
    let tag = random_id();
    let (tx, mut rx) = mpsc::channel::<Bytes>(8);
    let host = {
        let mut rooms = app.rooms.lock().await;
        let r = rooms
            .values_mut()
            .find(|room| {
                room.relay
                    .as_ref()
                    .is_some_and(|f| f.tracks && f.keys.contains_key(&key))
            })
            .ok_or(StatusCode::NOT_FOUND)?;
        let relay = r.relay.as_mut().unwrap();
        relay.resources.retain(|_, tx| !tx.is_closed());
        if relay.resources.len() >= 6 {
            return Err(StatusCode::TOO_MANY_REQUESTS);
        }
        relay.resources.insert(tag.clone(), tx);
        r.people[&r.host].clone()
    };
    host.try_send(json!({"kind":"track","tag":tag,"suffix":suffix}).to_string())
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let first = timeout(Duration::from_secs(50), rx.recv())
        .await
        .ok()
        .flatten()
        .filter(|b| !b.is_empty())
        .ok_or(StatusCode::BAD_GATEWAY)?;
    let stream = futures_util::stream::try_unfold(
        (Some(first), rx, 0usize),
        move |(first, mut rx, total)| {
            let host = host.clone();
            let tag = tag.clone();
            async move {
                let b = match first {
                    Some(b) => b,
                    None => {
                        host_read(&host, &tag)?;
                        timeout(Duration::from_secs(12), rx.recv())
                            .await
                            .ok()
                            .flatten()
                            .ok_or_else(|| std::io::Error::other("Track unavailable"))?
                    }
                };
                if b.is_empty() {
                    return Ok::<_, std::io::Error>(None);
                }
                let len = total + b.len();
                if len > 32 * 1024 * 1024 {
                    return Err(std::io::Error::other("Track too large"));
                }
                Ok(Some((b, (None, rx, len))))
            }
        },
    );
    Ok(Response::builder()
        .header(header::CONTENT_TYPE, kind)
        .body(Body::from_stream(stream))
        .unwrap())
}
fn host_read(host: &Tx, tag: &str) -> Result<(), std::io::Error> {
    host.try_send(json!({"kind":"track_next","tag":tag}).to_string())
        .map_err(|_| std::io::Error::other("Host unavailable"))
}

#[test]
fn track_routes() {
    assert_eq!(track_type("captions/3.vtt"), Some("text/vtt"));
    assert_eq!(
        track_type("audio/2/0123456789abcdef0123456789abcdef/main.m3u8"),
        Some("application/vnd.apple.mpegurl")
    );
    assert!(track_type("captions/other.vtt").is_none());
    assert!(track_type("audio/4/abc/1.ts").is_none());
}
