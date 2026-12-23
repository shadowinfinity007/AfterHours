//! AfterHours online. Serve a fixed UI and broker connections. Movie bytes come only from consenting host browsers.
mod library;
mod party;
mod remote;

use axum::{
    Router,
    extract::{Request, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::get,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha1::Sha1;
use std::{
    env,
    net::Ipv4Addr,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{
    net::TcpListener,
    sync::{Mutex, Semaphore},
};

struct App {
    origin: String,
    remote: remote::Entry,
    guest_limit: Arc<Semaphore>,
    host_key: Option<String>,
    rooms: Mutex<party::Rooms>,
    limit: Arc<Semaphore>,
    turn: Option<(Vec<String>, String)>,
    stun: Option<String>,
    relay: bool,
    calls: bool,
}

fn random_id() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("System randomness");
    bytes.iter().map(|n| format!("{n:02x}")).collect()
}

// Short-lived TURN REST credentials for a coturn deployment. Never send the shared secret.
fn ice(app: &App, peer: &str) -> Value {
    let mut servers = Vec::new();
    if let Some(stun) = &app.stun {
        servers.push(json!({"urls":stun}));
    }
    if let Some((urls, secret)) = &app.turn {
        let expires = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 6 * 3600;
        let username = format!("{expires}:{peer}");
        let mut mac = Hmac::<Sha1>::new_from_slice(secret.as_bytes()).expect("HMAC key");
        mac.update(username.as_bytes());
        let credential = STANDARD.encode(mac.finalize().into_bytes());
        servers.push(json!({"urls":urls,"username":username,"credential":credential}));
    }
    json!(servers)
}

async fn socket(State(app): State<Arc<App>>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let origin = headers.get(header::ORIGIN).and_then(|s| s.to_str().ok());
    // Optional local dashboard, never a wildcard origin.
    if origin != Some(app.origin.as_str())
        && !(matches!(
            origin,
            Some("http://127.0.0.1:8772" | "http://127.0.0.1:8787")
        ) && (app.origin.starts_with("http://")
            || env::var("ALLOW_LOCAL_DASHBOARD").as_deref() == Ok("1")))
    {
        eprintln!(
            "WebSocket rejected: origin mismatch; expected {}, received {:?}",
            app.origin,
            headers.get(header::ORIGIN)
        );
        return (StatusCode::FORBIDDEN, "WebSocket origin mismatch").into_response();
    }
    let Ok(permit) = app.limit.clone().try_acquire_owned() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    ws.max_message_size(262176)
        .max_frame_size(262176)
        .on_upgrade(move |ws| async move {
            let _slot = permit;
            party::session(ws, app, false).await
        })
}

async fn protect(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        "permissions-policy",
        HeaderValue::from_static("microphone=(self), camera=(self), geolocation=()"),
    );
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:* wss:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"));
    res
}

async fn home(State(app): State<Arc<App>>) -> Html<String> {
    let html = include_str!("../web/index.html").replace(
        "data-relay=\"0\"",
        if app.relay {
            "data-relay=\"1\""
        } else {
            "data-relay=\"0\""
        },
    );
    let mut html = html;
    if env::args_os().nth(1).is_some() {
        let mut extra = String::from("data-native=1");
        if env::var("AFTERHOURS_ONLINE").as_deref() == Ok("1") {
            extra.push_str(" data-tunnel=1")
        }
        if let Ok(url) = env::var("ROOM_SERVER") {
            extra.push_str(&format!(" data-server=\"{}\"", url.trim_end_matches('/')));
        }
        html = html.replace("data-calls=", &format!("{extra} data-calls="));
    }
    Html(html.replace(
        "data-calls=\"0\"",
        if app.calls {
            "data-calls=\"1\""
        } else {
            "data-calls=\"0\""
        },
    ))
}

fn script(s: &'static str) -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        s,
    )
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port: u16 = env::var("PORT").unwrap_or_else(|_| "8787".into()).parse()?;
    let public = env::var("PUBLIC_ORIGIN").ok();
    let (addr, origin) = if let Some(public) = public {
        let origin = public.trim_end_matches('/').to_owned();
        let parsed = origin.parse::<axum::http::Uri>()?;
        if parsed.scheme_str() != Some("https")
            || parsed.host().is_none()
            || parsed.path() != "/"
            || parsed.query().is_some()
            || origin.contains('@')
        {
            return Err("PUBLIC_ORIGIN must be the exact HTTPS site origin".into());
        }
        let address = if env::var("BIND_ALL").as_deref() == Ok("1") {
            Ipv4Addr::UNSPECIFIED
        } else {
            Ipv4Addr::LOCALHOST
        };
        (address, origin)
    } else {
        (Ipv4Addr::LOCALHOST, format!("http://127.0.0.1:{port}"))
    };
    let local = origin.starts_with("http://");
    let online = env::var("AFTERHOURS_ONLINE").as_deref() == Ok("1");
    if online && (!local || env::var_os("ROOM_SERVER").is_some() || env::args_os().nth(1).is_none())
    {
        return Err("Use online mode with a local Movies folder and no other broker.".into());
    }
    let turn = match (env::var("TURN_URLS"), env::var("TURN_SECRET")) {
        (Ok(raw), Ok(secret)) => {
            let urls: Vec<String> = raw.split(',').map(|s| s.trim().to_string()).collect();
            if secret.len() < 24
                || urls
                    .iter()
                    .any(|s| !s.starts_with("turn:") && !s.starts_with("turns:"))
            {
                return Err("Check TURN_URLS and TURN_SECRET".into());
            }
            Some((urls, secret))
        }
        (Err(_), Err(_)) => None,
        _ => return Err("Set both TURN_URLS and TURN_SECRET".into()),
    };
    let stun = env::var("STUN_URL")
        .ok()
        .or_else(|| (!local || online).then(|| "stun:stun.l.google.com:19302".into()));
    if stun.as_ref().is_some_and(|s| !s.starts_with("stun:")) {
        return Err("Invalid STUN_URL".into());
    }
    let host_key =
        if local {
            None
        } else {
            Some(env::var("HOST_KEY").ok().filter(|s| s.len() >= 24).ok_or(
                "Set a private random HOST_KEY of at least 24 characters for hosted rooms",
            )?)
        };
    let app = Arc::new(App {
        host_key,
        guest_limit: Arc::new(Semaphore::new(24)),
        remote: remote::Entry {
            probe: random_id(),
            ..Default::default()
        },
        origin: origin.clone(),
        rooms: Mutex::default(),
        limit: Arc::new(Semaphore::new(128)),
        turn,
        stun,
        calls: local || env::var("ENABLE_CALL_RELAY").as_deref() == Ok("1"),
        relay: local || env::var("ENABLE_FILE_RELAY").as_deref() == Ok("1"),
    });
    let mut router = Router::new()
        .route(
            "/dashboard.js",
            get(|| async { script(include_str!("../web/dashboard.js")) }),
        )
        .route(
            "/mic.js",
            get(|| async { script(include_str!("../web/mic.js")) }),
        )
        .route(
            "/tracks.js",
            get(|| async { script(include_str!("../web/tracks.js")) }),
        )
        .route(
            "/hls.light.min.js",
            get(|| async { script(include_str!("../web/hls.light.min.js")) }),
        )
        .route(
            "/online.js",
            get(|| async { script(include_str!("../web/online.js")) }),
        )
        .route("/watch/{key}/{*suffix}", get(party::relay::track))
        .route("/watch/{key}", get(party::relay::video))
        .route(
            "/icons.js",
            get(|| async { script(include_str!("../web/icons.js")) }),
        )
        .route(
            "/calls.js",
            get(|| async { script(include_str!("../web/calls.js")) }),
        )
        .route(
            "/app.js",
            get(|| async { script(include_str!("../web/app.js")) }),
        );
    let assets = router.clone();
    router=router
        .route("/", get(home))
        .route("/index.html", get(home))
        .route("/health", get(|| async { "ok" }))
        .route("/connection-info", get(|State(app): State<Arc<App>>| async move {
            axum::Json(json!({"version": env!("CARGO_PKG_VERSION"), "origin": app.origin, "relay": app.relay,"calls":app.calls, "turn": app.turn.is_some()}))
        }))
        .route("/Movies/Room-test.webm", get(|| async { ([(header::CONTENT_TYPE,"video/webm")],include_bytes!("../web/Movies/Room-test.webm").as_slice()) }))
        .route("/ws", get(socket));
    // Only embed the eight public images. No filesystem access at request time.
    let artwork: [(&str, &'static [u8]); 8] = [
        ("/hero.jpg", include_bytes!("../web/art/hero.jpg")),
        ("/0.jpg", include_bytes!("../web/art/0.jpg")),
        ("/1.jpg", include_bytes!("../web/art/1.jpg")),
        ("/2.jpg", include_bytes!("../web/art/2.jpg")),
        ("/3.jpg", include_bytes!("../web/art/3.jpg")),
        ("/4.jpg", include_bytes!("../web/art/4.jpg")),
        ("/5.jpg", include_bytes!("../web/art/5.jpg")),
        ("/6.jpg", include_bytes!("../web/art/6.jpg")),
    ];
    for (path, data) in artwork {
        router = router.route(
            path,
            get(move || async move { ([(header::CONTENT_TYPE, "image/jpeg")], data) }),
        );
    }
    let mut args = env::args_os().skip(1);
    if let Some(flag) = args.next() {
        if flag != "--movies" || !local {
            return Err("Use --movies DIRECTORY on a local server only".into());
        }
        let dir = args.next().ok_or("Specify your Movies directory")?;
        if args.next().is_some() {
            return Err("Quote the directory path".into());
        }
        if let Ok(url) = env::var("ROOM_SERVER") {
            let host = url
                .trim_end_matches('/')
                .strip_prefix("https://")
                .ok_or("ROOM_SERVER must be HTTPS")?;
            if host.is_empty()
                || !host
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b".-:".contains(&c))
            {
                return Err("Use a plain HTTPS origin".into());
            }
        }
        router = library::install(router, &origin, dir.into())?;
    }
    let listener = TcpListener::bind((addr, port)).await?;
    let _tunnel = if online {
        router = router.route("/guest-status", get(remote::status));
        Some(remote::start(app.clone(), assets).await?)
    } else {
        None
    };
    if local && env::args_os().nth(1).is_some() {
        println!("Open the private owner link above. Share only an invite from inside a room.");
    } else if local {
        println!("Local test only. Open on this laptop:\n{origin}/");
    } else {
        println!("Ready behind an HTTPS proxy for {origin}. Room creation requires the host key.");
    }
    if app.turn.is_none() {
        println!("WebRTC has no TURN relay configured.")
    }
    println!("AfterHours {}", env!("CARGO_PKG_VERSION"));
    println!("Ctrl+C stops all rooms.");
    let server = axum::serve(
        listener,
        router.with_state(app).layer(middleware::from_fn(protect)),
    );
    tokio::select! {
        result=async{server.await}=>result?,
        _=tokio::signal::ctrl_c()=>{}
    }
    Ok(())
}
