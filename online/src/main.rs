//! AfterHours online. Serve a fixed UI and broker connections. Movie bytes come only from consenting source browsers.
mod party;
mod accounts;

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
    accounts: Option<accounts::Accounts>,
    origin: String,
    rooms: Mutex<party::Rooms>,
    limit: Arc<Semaphore>,
    turn: Option<(Vec<String>, String)>,
    stun: Option<String>,
    relay: bool,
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
    if headers.get(header::ORIGIN).and_then(|s| s.to_str().ok()) != Some(&app.origin) {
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
            party::session(ws, app).await
        })
}

async fn protect(State(app): State<Arc<App>>, req: Request, next: Next) -> Response {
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
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_str(&format!("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data: https://*.giphy.com https://*.googleusercontent.com; connect-src 'self' https://api.giphy.com {} ws://127.0.0.1:* wss:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",app.accounts.as_ref().map_or("",accounts::Accounts::origin))).unwrap());
    res
}

async fn home(State(app): State<Arc<App>>, uri: axum::http::Uri) -> Html<String> {
    let html = include_str!("../web/index.html").replace(
        "data-relay=\"0\"",
        if app.relay {
            "data-relay=\"1\""
        } else {
            "data-relay=\"0\""
        },
    );
    // Use the configured public origin. Room codes stay in the browser fragment.
    let page = if uri.path() == "/invite" { "/invite" } else { "/" };
    Html(html.replace("__PAGE__", page).replace("__SITE__", &app.origin))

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
        .or_else(|| (!local).then(|| "stun:stun.l.google.com:19302".into()));
    if stun.as_ref().is_some_and(|s| !s.starts_with("stun:")) {
        return Err("Invalid STUN_URL".into());
    }
    let app = Arc::new(App {
        accounts: accounts::Accounts::load()?,
        origin: origin.clone(),
        rooms: Mutex::default(),
        limit: Arc::new(Semaphore::new(128)),
        turn,
        stun,
        relay: local || env::var("ENABLE_FILE_RELAY").as_deref() == Ok("1"),
    });
    let mut router = Router::new()
        .route("/", get(home))
        .route("/index.html", get(home))
        .route("/invite", get(home))
        .route("/afterhours.svg", get(|| async {
            ([(header::CONTENT_TYPE, "image/svg+xml")], include_str!("../web/art/afterhours.svg"))
        }))
        .route("/interface.css", get(|| async {
            ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], include_str!("../web/interface.css"))
        }))
        .route("/giphy.png", get(|| async { ([(header::CONTENT_TYPE,"image/png")],include_bytes!("../web/art/giphy.png").as_slice()) }))
        .route("/gifs.js", get(|| async { script(include_str!("../web/gifs.js")) }))
        .route("/gif-config", get(|| async {
            // GIPHY requires client-side API access. This is a public browser key.
            let key = env::var("GIPHY_API_KEY").unwrap_or_default();
            axum::Json(json!({"key":key.trim()}))
        }))
        .route("/account-config",get(accounts::config))
        .route("/ongoing",get(accounts::dashboard))
        .route("/controls.js",get(|| async {script(include_str!("../web/controls.js"))}))
        .route("/account.js",get(|| async {script(include_str!("../web/account.js"))}))
        .route("/auth-sdk.js",get(|| async {script(include_str!("../web/auth-sdk.js"))}))
        .route("/health", get(|| async { "ok" }))
        .route("/connection-info", get(|State(app): State<Arc<App>>| async move {
            axum::Json(json!({"version": env!("CARGO_PKG_VERSION"), "origin": app.origin, "relay": app.relay, "turn": app.turn.is_some()}))
        }))
        .route("/ws", get(socket))
        .route("/watch/{key}", get(party::relay::video))
        .route(
            "/icons.js",
            get(|| async { script(include_str!("../web/icons.js")) }),
        )
        .route("/calls.js", get(|| async { script(include_str!("../web/calls.js")) }))
        .route(
            "/app.js",
            get(|| async { script(include_str!("../web/app.js")) }),
        );
    // Only embed public artwork. No filesystem access at request time.
    let artwork: [(&str, &'static [u8]); 9] = [
        ("/invite-v1.jpg", include_bytes!("../web/art/invite-v1.jpg")),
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
    router = router.route("/8.svg", get(|| async { ([(header::CONTENT_TYPE, "image/svg+xml")], include_str!("../web/art/8.svg")) })).route("/backgrounds.js", get(|| async { script(include_str!("../web/backgrounds.js")) }));
    let listener = TcpListener::bind((addr, port)).await?;
    if local {
        println!("Local test only. Open on this laptop:\n{origin}/");
    } else {
        println!("Ready behind an HTTPS proxy for {origin}. Account configuration loaded.");
    }
    if app.turn.is_none() {
        println!("WebRTC has no TURN relay configured.")
    }
    println!("AfterHours {}", env!("CARGO_PKG_VERSION"));
    println!("Ctrl+C stops all rooms.");
    axum::serve(
        listener,
        router.with_state(app.clone()).layer(middleware::from_fn_with_state(app.clone(),protect)),
    )
    .await?;
    Ok(())
}
