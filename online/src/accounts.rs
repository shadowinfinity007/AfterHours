use crate::*;
use axum::Json;

pub struct Accounts {
    url: String,
    key: String,
    client: reqwest::Client,
}
impl Accounts {
    pub fn load() -> Result<Option<Self>, String> {
        let url = env::var("SUPABASE_URL");
        let key = env::var("SUPABASE_PUBLISHABLE_KEY");
        if url.is_err() && key.is_err() && env::var("PUBLIC_ORIGIN").is_err() {
            return Ok(None);
        }
        let url = url
            .map_err(|_| "Set SUPABASE_URL")?
            .trim_end_matches('/')
            .to_owned();
        let key = key.map_err(|_| "Set SUPABASE_PUBLISHABLE_KEY")?;
        let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid Supabase URL")?;
        let production = parsed.scheme() == "https"
            && parsed
                .host_str()
                .is_some_and(|h| h.ends_with(".supabase.co"));
        let fixture = cfg!(debug_assertions)
            && parsed.host_str() == Some("127.0.0.1")
            && env::var("PUBLIC_ORIGIN").is_err();
        if !(production || fixture)
            || parsed.origin().ascii_serialization() != url
            || !key.starts_with("sb_publishable_")
        {
            return Err("Use a Supabase project HTTPS origin and sb_publishable_ key".into());
        }
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(7))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Some(Self { url, key, client }))
    }
    pub fn origin(&self) -> &str {
        &self.url
    }
    pub async fn user(&self, token: &str) -> Result<String, StatusCode> {
        if token.is_empty() || token.len() > 8192 {
            return Err(StatusCode::UNAUTHORIZED);
        }
        let res = self
            .client
            .get(format!("{}/auth/v1/user", self.url))
            .header("apikey", &self.key)
            .bearer_auth(token)
            .send()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        if !res.status().is_success() {
            return Err(if res.status().is_client_error() {
                StatusCode::UNAUTHORIZED
            } else {
                StatusCode::BAD_GATEWAY
            });
        }
        let v = res
            .json::<Value>()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        if v["is_anonymous"] == true || !v["email_confirmed_at"].is_string() {
            return Err(StatusCode::UNAUTHORIZED);
        }
        v["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .ok_or(StatusCode::UNAUTHORIZED)
    }
}
pub async fn config(State(app): State<Arc<App>>) -> Json<Value> {
    Json(match &app.accounts {
        Some(a) => json!({"url":a.url,"key":a.key}),
        None => Value::Null,
    })
}
pub async fn dashboard(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
) -> Result<Json<Value>, StatusCode> {
    let auth = app.accounts.as_ref().ok_or(StatusCode::NOT_FOUND)?;
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .unwrap_or("");
    let uid = auth.user(token).await?;
    let rooms = app.rooms.lock().await;
    Ok(Json(party::ongoing(&rooms, &uid)))
}
