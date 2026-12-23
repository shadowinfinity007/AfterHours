//! Each guest has a separate short-lived URL, valid only while joined.
//! Read the requested slice from the active source's browser on demand, with backpressure.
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
    size: u64,
    mime: &'static str,
    keys: HashMap<String, String>,
    pending: HashMap<String, (usize, oneshot::Sender<Bytes>)>,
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
        r.people.get(r.movie.source.as_ref()?)?.try_send(request.to_string()).ok()?;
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
                .ok_or_else(|| std::io::Error::other("Source unavailable"))?;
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
