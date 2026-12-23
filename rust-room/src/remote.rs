use axum::Json;
// The SSH tunnel terminates at a dedicated loopback listener. It never
// forwards the owner's HTTP port, even during startup or reconnection.
use super::*;
use std::{
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::RwLock,
};

#[derive(Default)]
pub struct Entry {
    pub url: RwLock<String>,
    pub probe: String,
}
pub struct Tunnel(Child);
impl Drop for Tunnel {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn address(line: &str) -> Option<String> {
    // Ignore documentation URLs, ANSI control sequences and banner text.
    let text = line.to_ascii_lowercase();
    let named = text.contains("tunneled") || text.contains("tunnelled");
    text.split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '.' | '-'))
        .find(|s| {
            let known = [
                ".lhr.life",
                ".lhr.rocks",
                ".localhost.run",
                ".lhr.domains",
                ".lhr.fun",
            ]
            .iter()
            .any(|suffix| s.ends_with(suffix));
            (known || named && s.contains('.') && s.len() > 8 && !s.ends_with(".run"))
                && !matches!(
                    *s,
                    "admin.localhost.run" | "www.localhost.run" | "plan.localhost.run"
                )
                && s.len() <= 253
                && s.split('.').all(|x| {
                    !x.is_empty() && x.len() <= 63 && !x.starts_with('-') && !x.ends_with('-')
                })
                && s.ends_with(|c: char| c.is_ascii_alphabetic())
        })
        .map(|host| format!("https://{host}"))
}

pub fn launch(port: u16, app: Arc<App>) -> std::io::Result<Tunnel> {
    println!(
        "Opening guest tunnel. If SSH prompts, verify the ED25519 fingerprint before accepting.\nExpected SHA256:pG6qrBxubYfWa1Zadu/V0NUgjEDiBds/7e2xzte/QNM"
    );
    let mut child = Command::new("ssh")
        .args([
            "-F",
            "/dev/null",
            "-T",
            "-a",
            "-x",
            "-o",
            "IdentityAgent=none",
            "-o",
            "PubkeyAuthentication=no",
            "-o",
            "PasswordAuthentication=no",
            "-o",
            "KbdInteractiveAuthentication=no",
            "-o",
            "HostKeyAlgorithms=ssh-ed25519",
            "-o",
            "StrictHostKeyChecking=ask",
            "-o",
            "ExitOnForwardFailure=yes",
            "-o",
            "ConnectTimeout=15",
            "-o",
            "ServerAliveInterval=20",
            "-o",
            "ServerAliveCountMax=3",
            "-R",
            &format!("80:127.0.0.1:{port}"),
            "nokey@localhost.run",
        ])
        .env_remove("TMDB_TOKEN")
        .env_remove("HOST_KEY")
        .env_remove("TURN_SECRET")
        .stdout(Stdio::piped())
        .spawn()?;
    let output = child.stdout.take().unwrap();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if let Some(url) = address(&line) {
                let mut old = app.remote.url.write().unwrap();
                if *old != url {
                    *old = url;
                    println!("Guest address assigned. Check the connection in Watch together.");
                }
            }
        }
        app.remote.url.write().unwrap().clear();
        eprintln!("Guest tunnel closed. Stop with Ctrl+C and restart online mode to reconnect.");
    });
    Ok(Tunnel(child))
}

async fn guest_home() -> Html<String> {
    let html = include_str!("../web/index.html")
        .replace("data-relay=\"0\"", "data-guest=\"1\" data-relay=\"0\"");
    Html(html)
}
async fn join(State(app): State<Arc<App>>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let url = app.remote.url.read().unwrap().clone();
    let origin = headers.get(header::ORIGIN).and_then(|h| h.to_str().ok());
    if url.is_empty() || (origin != Some(url.as_str()) && origin != Some(&app.origin)) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(slot) = app.guest_limit.clone().try_acquire_owned() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    ws.max_message_size(262176)
        .max_frame_size(262176)
        .on_upgrade(move |socket| async move {
            let _slot = slot;
            party::session(socket, app, true).await
        })
}
pub async fn status(State(app): State<Arc<App>>) -> Json<Value> {
    let url = app.remote.url.read().unwrap().clone();
    Json(json!({"url":url,"probe":app.remote.probe}))
}
pub async fn start(
    app: Arc<App>,
    assets: Router<Arc<App>>,
) -> Result<Tunnel, Box<dyn std::error::Error>> {
    let guest = assets
        .route("/", get(guest_home))
        .route("/index.html", get(guest_home))
        .route("/ws", get(join))
        .with_state(app.clone())
        .layer(middleware::from_fn(protect));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let port = listener.local_addr()?.port();
    let tunnel = launch(port, app)?;
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, guest).await {
            eprintln!("Guest service stopped: {e}")
        }
    });
    Ok(tunnel)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tunnel_output() {
        assert_eq!(
            address("abc123.lhr.life tunneled with tls termination, https://abc123.lhr.life")
                .as_deref(),
            Some("https://abc123.lhr.life")
        );
        assert_eq!(address("https://admin.localhost.run/"), None);
        assert_eq!(address("https://localhost.run/docs/"), None);
        assert_eq!(address("127.0.0.1 tunneled"), None);
    }
}
