// Private local media adapter. Public and guest routes never accept a filesystem path.
use super::*;
use axum::{Json, extract::Path as Param, routing::post};
use rusqlite::{Connection, params};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::RwLock,
};
use tower::ServiceExt;
use tower_http::services::ServeFile;

type Error = StatusCode;
const MISS: Error = StatusCode::NOT_FOUND;
const FAIL: Error = StatusCode::INTERNAL_SERVER_ERROR;
#[derive(Clone)]
struct Film {
    path: PathBuf,
    stamp: String,
    token: String,
    data: Value,
    poster: Option<PathBuf>,
    back: Option<PathBuf>,
    subs: Vec<PathBuf>,
}
pub struct Library {
    root: PathBuf,
    cache: PathBuf,
    db: std::sync::Mutex<Connection>,
    key: String,
    films: RwLock<HashMap<String, Film>>,
    worker: Semaphore,
    scan_lock: std::sync::Mutex<()>,
}
type Lib = Arc<Library>;
fn regular(p: &Path) -> bool {
    p.symlink_metadata().is_ok_and(|m| m.is_file()) && p.canonicalize().is_ok_and(|x| x == p)
}
fn walk(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 32 {
        return;
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if e.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if let Ok(kind) = e.file_type() {
                if kind.is_dir() {
                    walk(&p, out, depth + 1)
                } else if kind.is_file()
                    && matches!(
                        extension(&p).as_str(),
                        "mp4" | "m4v" | "webm" | "mkv" | "mov" | "avi" | "ogv" | "ts" | "mpeg"
                    )
                {
                    out.push(p)
                }
            }
        }
    }
}
fn extension(p: &Path) -> String {
    p.extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase()
}
fn label(path: &Path) -> (String, String) {
    let stem = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .replace(['.', '_'], " ");
    let mut words = Vec::new();
    let mut year = String::new();
    for w in stem.split_whitespace() {
        let v = w.trim_matches(['(', ')', '[', ']']);
        if !words.is_empty() && v.parse::<u16>().is_ok_and(|n| (1888..=2100).contains(&n)) {
            year = v.into();
            break;
        }
        if !words.is_empty()
            && matches!(
                v.to_lowercase().as_str(),
                "1080p" | "720p" | "2160p" | "bluray" | "webrip" | "web-dl" | "x264" | "x265"
            )
        {
            break;
        }
        words.push(w);
    }
    (words.join(" "), year)
}
fn database(cache: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(cache.join("library.sqlite"))?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS movies(path BLOB PRIMARY KEY,id TEXT UNIQUE,stamp TEXT,data TEXT);
 CREATE TABLE IF NOT EXISTS personal(profile TEXT,id TEXT,saved INTEGER DEFAULT 0,progress TEXT,PRIMARY KEY(profile,id));")?;
    Ok(db)
}
impl Library {
    fn scan(&self) -> Result<(), Error> {
        let _guard = self.scan_lock.lock().unwrap();
        let mut paths = vec![];
        walk(&self.root, &mut paths, 0);
        let mut replacement = HashMap::new();
        let mut captions: HashMap<PathBuf, Vec<PathBuf>> = HashMap::new();
        for path in paths {
            if path.starts_with(&self.cache) || !regular(&path) {
                continue;
            }
            let Ok(stat) = path.metadata() else { continue };
            let key = path.as_os_str().as_encoded_bytes();
            let stamp = format!(
                "{}-{}",
                stat.len(),
                stat.modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|t| t.as_nanos())
                    .unwrap_or_default()
            );
            let db = self.db.lock().unwrap();
            let row = db
                .query_row(
                    "SELECT id,stamp,data FROM movies WHERE path=?1",
                    [key],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                        ))
                    },
                )
                .ok();
            let (id, old, raw) = row.unwrap_or_else(|| (random_id(), String::new(), String::new()));
            let mut data = if old == stamp {
                serde_json::from_str(&raw).unwrap_or(Value::Null)
            } else {
                Value::Null
            };
            if data.is_null() {
                let (title, year) = label(&path);
                data = json!({"id":id,"title":title,"year":year,"genres":[],"cast":[],"directors":[],"overview":"","duration":0,"minutes":0,"format":extension(&path),"added":stat.modified().ok().and_then(|t|t.duration_since(UNIX_EPOCH).ok()).map(|t|t.as_secs())});
                db.execute(
                    "INSERT OR REPLACE INTO movies VALUES(?,?,?,?)",
                    params![key, id, stamp, data.to_string()],
                )
                .map_err(|_| FAIL)?;
            }
            drop(db);
            let token = self
                .films
                .read()
                .unwrap()
                .get(&id)
                .filter(|f| f.stamp == stamp)
                .map(|f| f.token.clone())
                .unwrap_or_else(random_id);
            let stem = path.file_stem().unwrap().to_string_lossy();
            let parent = path.parent().unwrap();
            let image = |names: Vec<String>| {
                names
                    .into_iter()
                    .flat_map(|n| {
                        ["jpg", "jpeg", "webp", "png"].map(|ext| parent.join(format!("{n}.{ext}")))
                    })
                    .find(|p| regular(p))
            };
            let poster = image(vec![
                format!("{stem}-poster"),
                stem.to_string(),
                "poster".into(),
            ]);
            let back = image(vec![
                format!("{stem}-fanart"),
                format!("{stem}-backdrop"),
                "fanart".into(),
                "backdrop".into(),
            ]);
            let files = captions.entry(parent.to_path_buf()).or_insert_with(|| {
                fs::read_dir(parent)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| matches!(extension(p).as_str(), "srt" | "vtt") && regular(p))
                    .collect()
            });
            let prefix = format!("{stem}.");
            let mut subs: Vec<_> = files
                .iter()
                .filter(|p| {
                    p.file_name()
                        .unwrap()
                        .to_string_lossy()
                        .starts_with(&prefix)
                })
                .cloned()
                .collect();
            subs.sort();
            replacement.insert(
                id,
                Film {
                    path,
                    stamp,
                    token,
                    data,
                    poster,
                    back,
                    subs,
                },
            );
        }
        *self.films.write().unwrap() = replacement;
        Ok(())
    }
    fn enrich(&self) {
        let jobs: Vec<_> = self.films.read().unwrap().clone().into_iter().collect();
        for (id, f) in jobs {
            let mut data = f.data.clone();
            if data["probe"].is_null() || data["probe"] == json!([]) {
                let info = probe(&f.path);
                let duration = info["format"]["duration"]
                    .as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(0.);
                data["duration"] = json!(duration);
                data["minutes"] = json!((duration / 60.).round());
                data["probe"] = info["streams"].clone();
                if data["probe"].is_null() || data["probe"] == json!([]) {
                    data["probe"] = json!([])
                }
            }
            let frame = self.cache.join(format!("{id}-{}.jpg", f.stamp));
            if f.back.is_none() && !regular(&frame) && data["still"].is_null() {
                let seek = (data["duration"].as_f64().unwrap_or(0.) * 0.15).min(300.);
                let tmp = frame.with_extension("tmp.jpg");
                if ffmpeg()
                    .args(["-ss", &seek.to_string(), "-i"])
                    .arg(&f.path)
                    .args(["-frames:v", "1", "-vf", "scale=960:-2", "-q:v", "4"])
                    .arg(&tmp)
                    .status()
                    .is_ok_and(|s| s.success())
                {
                    let _ = fs::rename(tmp, &frame);
                }
                if regular(&frame) {
                    data["still"] = json!(true);
                }
            }
            if env::var("TMDB_TOKEN").is_ok() && data["lookup"].is_null() {
                metadata(&mut data, &self.cache, &id, &f.stamp);
            }
            if data != f.data {
                let _ = self.db.lock().unwrap().execute(
                    "UPDATE movies SET data=? WHERE id=? AND stamp=?",
                    params![data.to_string(), id, f.stamp],
                );
                if let Some(item) = self
                    .films
                    .write()
                    .unwrap()
                    .get_mut(&id)
                    .filter(|item| item.stamp == f.stamp)
                {
                    item.data = data
                }
            }
        }
    }
    fn item(&self, token: &str) -> Result<Film, Error> {
        let film = self
            .films
            .read()
            .unwrap()
            .values()
            .find(|f| f.token == token)
            .cloned()
            .ok_or(MISS)?;
        if !regular(&film.path) {
            return Err(MISS);
        }
        Ok(film)
    }
    fn authorized(&self, d: &Value) -> Result<(), Error> {
        if d["admin"].as_str() != Some(&self.key) {
            return Err(StatusCode::FORBIDDEN);
        }
        Ok(())
    }
    fn cache_file(&self, f: &Film, suffix: &str) -> PathBuf {
        self.cache.join(format!(
            "{}-{}{}",
            f.data["id"].as_str().unwrap(),
            f.stamp,
            suffix
        ))
    }
    fn image(&self, f: &Film, poster: bool) -> Option<PathBuf> {
        let a = if poster { &f.poster } else { &f.back };
        a.clone().filter(|p| regular(p)).or_else(|| {
            [if poster { "-poster.jpg" } else { "-back.jpg" }, ".jpg"]
                .into_iter()
                .map(|s| self.cache_file(f, s))
                .find(|p| regular(p))
        })
    }
}
pub fn install(
    router: Router<Arc<App>>,
    origin: &str,
    dir: PathBuf,
) -> Result<Router<Arc<App>>, Box<dyn std::error::Error>> {
    let root = dir.canonicalize()?;
    if !root.is_dir() {
        return Err("Select a Movies directory".into());
    }
    let cache = env::var_os("AFTERHOURS_DATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env::var_os("HOME").unwrap_or_else(|| ".".into()))
                .join(".local/share/afterhours")
        });
    fs::create_dir_all(&cache)?;
    let cache = cache.canonicalize()?;
    if root.starts_with(&cache) {
        return Err("Select a movie folder outside AfterHours data".into());
    }
    let db = database(&cache)?;
    let lib = Arc::new(Library {
        root,
        cache,
        db: std::sync::Mutex::new(db),
        key: random_id(),
        films: RwLock::default(),
        worker: Semaphore::new(1),
        scan_lock: std::sync::Mutex::new(()),
    });
    lib.scan().map_err(|_| "Cannot index movies")?;
    println!(
        "Private owner link (laptop only): {origin}/#owner={}",
        lib.key
    );
    let scan = lib.clone();
    std::thread::spawn(move || {
        loop {
            scan.enrich();
            std::thread::sleep(std::time::Duration::from_secs(20));
            let _ = scan.scan();
        }
    });
    let local = Router::new()
        .route(
            "/tmdb.svg",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/svg+xml")],
                    include_str!("../web/tmdb.svg"),
                )
            }),
        )
        .route("/catalog", post(catalog))
        .route("/solo", post(solo))
        .route("/personal", post(personal))
        .route("/prepare", post(prepare))
        .route("/art/{token}/{action}", get(asset))
        .route("/art/{token}/Solo/{*part}", get(track))
        .with_state(lib);
    Ok(router.merge(local))
}
fn profile(d: &Value) -> &str {
    d["profile"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 80)
        .unwrap_or("Stark")
}
async fn personal(State(l): State<Lib>, Json(d): Json<Value>) -> Result<Json<Value>, Error> {
    l.authorized(&d)?;
    let db = l.db.lock().unwrap();
    let p = profile(&d);
    if let Some(id) = d["id"].as_str() {
        if !l.films.read().unwrap().contains_key(id) {
            return Err(MISS);
        }
        if let Some(saved) = d["saved"].as_bool() {
            db.execute("INSERT INTO personal(profile,id,saved) VALUES(?,?,?) ON CONFLICT(profile,id) DO UPDATE SET saved=excluded.saved",params![p,id,saved]).map_err(|_|FAIL)?;
        } else if d["progress"].is_object() {
            db.execute("INSERT INTO personal(profile,id,progress) VALUES(?,?,?) ON CONFLICT(profile,id) DO UPDATE SET progress=excluded.progress",params![p,id,d["progress"].to_string()]).map_err(|_|FAIL)?;
        }
        return Ok(Json(json!({})));
    }
    let mut saved = vec![];
    let mut history = json!({});
    let mut names = vec![p.to_string()];
    let mut stmt = db
        .prepare("SELECT profile,id,saved,progress FROM personal")
        .map_err(|_| FAIL)?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, bool>(2)?,
                r.get::<_, Option<String>>(3)?,
            ))
        })
        .map_err(|_| FAIL)?;
    for (name, id, keep, pos) in rows.flatten() {
        if !names.contains(&name) {
            names.push(name.clone())
        }
        if name == p {
            if keep {
                saved.push(id.clone())
            }
            if let Some(pos) = pos {
                history[id] = serde_json::from_str(&pos).unwrap_or(Value::Null)
            }
        }
    }
    Ok(Json(
        json!({"history":history,"saved":saved,"profiles":names}),
    ))
}
async fn catalog(State(l): State<Lib>, Json(d): Json<Value>) -> Result<Json<Value>, Error> {
    l.authorized(&d)?;
    if d["refresh"] == true {
        let s = l.clone();
        tokio::task::spawn_blocking(move || s.scan())
            .await
            .map_err(|_| FAIL)??
    }
    let mut films = vec![];
    for f in l.films.read().unwrap().values() {
        let mut v = f.data.clone();
        v.as_object_mut().unwrap().remove("probe");
        for (key, poster) in [("poster", true), ("backdrop", false)] {
            if l.image(f, poster).is_some() {
                v[key] = json!(format!("/art/{}/{}", f.token, key))
            }
        }
        v["prepared"] = json!(regular(&l.cache_file(f, ".mp4")));
        films.push(v)
    }
    films.sort_by_key(|v| std::cmp::Reverse((v["added"].as_u64(), v["id"].to_string())));
    Ok(Json(json!(films)))
}
async fn solo(State(l): State<Lib>, Json(d): Json<Value>) -> Result<Json<Value>, Error> {
    l.authorized(&d)?;
    let films = l.films.read().unwrap();
    let f = films.get(d["item"].as_str().ok_or(MISS)?).ok_or(MISS)?;
    Ok(Json(json!({"src":format!("/art/{}/Solo",f.token)})))
}
async fn asset(
    State(l): State<Lib>,
    Param((token, action)): Param<(String, String)>,
    req: Request,
) -> Result<Response, Error> {
    let f = l.item(&token)?;
    let path = match action.as_str() {
        "Solo" => {
            let mp4 = l.cache_file(&f, ".mp4");
            if regular(&mp4) { mp4 } else { f.path }
        }
        "poster" | "backdrop" => l.image(&f, action == "poster").ok_or(MISS)?,
        _ => return Err(MISS),
    };
    let mut response = ServeFile::new(path)
        .oneshot(req)
        .await
        .unwrap()
        .into_response();
    if response
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|v| v == "video/x-m4v")
    {
        response
            .headers_mut()
            .insert(header::CONTENT_TYPE, HeaderValue::from_static("video/mp4"));
    }
    Ok(response)
}
fn ffmpeg() -> Command {
    let mut c = Command::new("ffmpeg");
    c.args([
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-protocol_whitelist",
        "file,pipe",
        "-threads",
        "2",
    ])
    .stderr(Stdio::null());
    c
}
fn probe(path: &Path) -> Value {
    Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_entries",
            "format=duration:stream=index,codec_type,codec_name:stream_tags=language,title",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .ok()
        .and_then(|o| serde_json::from_slice(&o.stdout).ok())
        .unwrap_or(Value::Null)
}
async fn prepare(State(l): State<Lib>, Json(d): Json<Value>) -> Result<Json<Value>, Error> {
    l.authorized(&d)?;
    let f = l
        .films
        .read()
        .unwrap()
        .get(d["item"].as_str().ok_or(MISS)?)
        .cloned()
        .ok_or(MISS)?;
    let _slot = l
        .worker
        .try_acquire()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    let target = l.cache_file(&f, ".mp4");
    if !regular(&f.path) {
        return Err(MISS);
    }
    tokio::task::spawn_blocking(move || {
        let tmp = target.with_extension("part.mp4");
        let ok = ffmpeg()
            .arg("-i")
            .arg(&f.path)
            .args([
                "-map",
                "0:v:0",
                "-map",
                "0:a:0?",
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-preset",
                "veryfast",
                "-crf",
                "22",
                "-pix_fmt",
                "yuv420p",
                "-vf",
                "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                "-c:a",
                "aac",
                "-movflags",
                "+faststart",
            ])
            .arg(&tmp)
            .status()
            .is_ok_and(|s| s.success());
        if !ok {
            let _ = fs::remove_file(tmp);
            return Err(FAIL);
        }
        fs::rename(tmp, target).map_err(|_| FAIL)
    })
    .await
    .map_err(|_| FAIL)??;
    Ok(Json(json!({"ok":true})))
}
fn tracks(f: &Film) -> Value {
    let mut data = json!({"Audio":[],"Subtitle":[]});
    if let Some(list) = f.data["probe"].as_array() {
        for stream in list {
            let kind = match stream["codec_type"].as_str() {
                Some("audio") => "Audio",
                Some("subtitle") => "Subtitle",
                _ => continue,
            };
            let idx = &stream["index"];
            let lang = stream["tags"]["language"].as_str().unwrap_or("und");
            let title = stream["tags"]["title"].as_str().unwrap_or(lang);
            let codec = stream["codec_name"].as_str().unwrap_or("");
            let usable = kind == "Audio"
                || matches!(
                    codec,
                    "ass" | "ssa" | "subrip" | "webvtt" | "mov_text" | "text"
                );
            data[kind].as_array_mut().unwrap().push(json!({"index":idx,"lang":lang,"title":format!("{title} · {codec} ({idx})"),"usable":usable}));
        }
    }
    for (i, p) in f.subs.iter().enumerate().take(100) {
        data["Subtitle"].as_array_mut().unwrap().push(json!({"index":900000+i,"title":p.file_name().unwrap().to_string_lossy(),"usable":true,"lang":"und"}))
    }
    data
}
fn content(mime: &'static str, body: Vec<u8>) -> Response {
    ([(header::CONTENT_TYPE, mime)], body).into_response()
}
async fn track(
    State(l): State<Lib>,
    Param((token, part)): Param<(String, String)>,
) -> Result<Response, Error> {
    let f = l.item(&token)?;
    let data = tracks(&f);
    if part == "tracks" {
        return Ok(Json(data).into_response());
    }
    let fields: Vec<_> = part.split('/').collect();
    let index = fields
        .get(1)
        .ok_or(MISS)?
        .trim_end_matches(".vtt")
        .parse::<usize>()
        .map_err(|_| MISS)?;
    let valid = |k: &str| {
        data[k]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["index"] == index && s["usable"] == true)
    };
    let mut cmd = ffmpeg();
    let mime = match fields.as_slice() {
        ["captions", s] if s.ends_with(".vtt") && valid("Subtitle") => {
            if index >= 900000 {
                let p = f.subs.get(index - 900000).ok_or(MISS)?;
                if !regular(p) {
                    return Err(MISS);
                }
                cmd.arg("-i").arg(p);
            } else {
                cmd.arg("-i")
                    .arg(&f.path)
                    .arg("-map")
                    .arg(format!("0:{index}"));
            }
            cmd.args(["-f", "webvtt", "pipe:1"]);
            "text/vtt"
        }
        ["audio", _, sid, part] if sid.len() == 32 && valid("Audio") => {
            let duration = f.data["duration"].as_f64().unwrap_or(0.);
            if !(0.01..=86400.).contains(&duration) {
                return Err(MISS);
            }
            if *part == "main.m3u8" {
                let mut playlist = String::from(
                    "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MEDIA-SEQUENCE:0\n",
                );
                for i in 0..(duration / 6.).ceil() as usize {
                    playlist.push_str(&format!(
                        "#EXTINF:{:.4},\n{i}.ts\n",
                        (duration - (i * 6) as f64).min(6.)
                    ))
                }
                playlist.push_str("#EXT-X-ENDLIST\n");
                return Ok(content(
                    "application/vnd.apple.mpegurl",
                    playlist.into_bytes(),
                ));
            }
            let n = part
                .strip_suffix(".ts")
                .ok_or(MISS)?
                .parse::<u32>()
                .map_err(|_| MISS)?;
            if n as f64 * 6. >= duration {
                return Err(MISS);
            }
            let time = (n * 6).to_string();
            cmd.args(["-ss", &time, "-i"]).arg(&f.path).args([
                "-t",
                "6",
                "-map",
                "0:v:0",
                "-map",
                &format!("0:{index}"),
                "-c:v",
                "libx264",
                "-threads",
                "2",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-crf",
                "24",
                "-c:a",
                "aac",
                "-ac",
                "2",
                "-output_ts_offset",
                &time,
                "-f",
                "mpegts",
                "pipe:1",
            ]);
            "video/mp2t"
        }
        _ => return Err(MISS),
    };
    let _slot = l.worker.acquire().await.map_err(|_| FAIL)?;
    let out = tokio::task::spawn_blocking(move || cmd.output())
        .await
        .map_err(|_| FAIL)?
        .map_err(|_| FAIL)?;
    if !out.status.success() || out.stdout.len() > 32 * 1024 * 1024 {
        return Err(FAIL);
    }
    Ok(content(mime, out.stdout))
}

// Optional title search. Keep the read token out of arguments, files and browser requests.
fn lookup(path: &str, query: &[String]) -> Option<Value> {
    let key = env::var("TMDB_TOKEN").ok()?;
    if key.trim().is_empty() || key.contains(['\r', '\n']) {
        return None;
    }
    let mut c = Command::new("curl");
    c.args(["-q", "-fsS", "--max-time", "8", "-H", "@-", "-G"]);
    for q in query {
        c.arg("--data-urlencode").arg(q);
    }
    let mut child = c
        .arg(format!("https://api.themoviedb.org/3/{path}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    writeln!(child.stdin.take()?, "Authorization: Bearer {key}").ok()?;
    let o = child.wait_with_output().ok()?;
    serde_json::from_slice(&o.stdout).ok()
}
fn metadata(data: &mut Value, cache: &Path, id: &str, stamp: &str) {
    let title = data["title"].as_str().unwrap_or("");
    let year = data["year"].as_str().unwrap_or("");
    let mut query = vec![format!("query={title}")];
    if !year.is_empty() {
        query.push(format!("year={year}"))
    }
    let Some(results) = lookup("search/movie", &query) else {
        return;
    };
    let mut matches = results["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|x| {
            x["title"]
                .as_str()
                .is_some_and(|t| t.eq_ignore_ascii_case(title))
                && (year.is_empty()
                    || x["release_date"]
                        .as_str()
                        .is_some_and(|s| s.starts_with(year)))
        });
    let Some(movie) = matches.next().and_then(|m| m["id"].as_u64()) else {
        data["lookup"] = json!(false);
        return;
    };
    if matches.next().is_some() {
        data["lookup"] = json!(false);
        return;
    }
    let Some(info) = lookup(
        &format!("movie/{movie}"),
        &["append_to_response=credits".into()],
    ) else {
        return;
    };
    if info["id"] != movie {
        return;
    }
    data["lookup"] = json!(movie);
    data["overview"] = info["overview"].clone();
    data["score"] = info["vote_average"].clone();
    data["year"] = json!(
        info["release_date"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(4)
            .collect::<String>()
    );
    for (key, items) in [
        ("genres", &info["genres"]),
        ("cast", &info["credits"]["cast"]),
        ("directors", &info["credits"]["crew"]),
    ] {
        data[key] = Value::Array(
            items
                .as_array()
                .into_iter()
                .flatten()
                .filter(|m| key != "directors" || m["job"] == "Director")
                .take(8)
                .map(|m| m["name"].clone())
                .collect(),
        );
    }
    for (field, size, kind) in [
        ("poster_path", "w500", "poster"),
        ("backdrop_path", "w1280", "back"),
    ] {
        if let Some(p) = info[field].as_str().filter(|p| {
            p.len() > 5
                && p.starts_with('/')
                && p.ends_with(".jpg")
                && p[1..p.len() - 4].bytes().all(|b| b.is_ascii_alphanumeric())
        }) {
            let out = cache.join(format!("{id}-{stamp}-{kind}.jpg"));
            let tmp = out.with_extension("tmp");
            if Command::new("curl")
                .args(["-q", "-fsS", "--max-time", "10", "-o"])
                .arg(&tmp)
                .arg(format!("https://image.tmdb.org/t/p/{size}{p}"))
                .status()
                .is_ok_and(|s| s.success())
            {
                let _ = fs::rename(tmp, out);
            }
        }
    }
}
