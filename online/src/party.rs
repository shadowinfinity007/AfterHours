#[path = "controls.rs"]
mod controls;
#[path = "relay.rs"]
pub mod relay;
use crate::{App, ice, random_id};
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::{
    sync::mpsc,
    time::{interval, timeout},
};

const LIMIT: usize = 5;
const CHAT_LIMIT: usize = 50;
type Tx = mpsc::Sender<String>;
pub type Rooms = HashMap<String, Party>;
#[derive(Default)]
struct Member {
    name: String,
    ready: bool,
    call: Option<String>,
    mic: bool,
    camera: bool,
    grants: Vec<&'static str>,
    requesting: bool,
    last_request: Option<Instant>,
}

const CALL_LIMIT: usize = 4;
// Private rooms are ephemeral. Keep only a salted verifier, never the password.
#[derive(Clone)]
struct Password {
    salt: String,
    hash: [u8; 32],
}

impl Password {
    async fn check(input: &str, existing: Option<Self>) -> Result<Self, &'static str> {
        use ring::pbkdf2::{self, PBKDF2_HMAC_SHA256};
        use std::num::NonZeroU32;
        static WORK: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
        let permit = WORK.try_acquire().map_err(|_| "Server busy. Try again shortly.")?;
        let input = input.to_owned();
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let rounds = NonZeroU32::new(600_000).unwrap();
            if let Some(saved) = existing {
                pbkdf2::verify(PBKDF2_HMAC_SHA256, rounds, saved.salt.as_bytes(),
                    input.as_bytes(), &saved.hash).map_err(|_| "Incorrect room password.")?;
                Ok(saved)
            } else {
                let mut saved = Self { salt: random_id(), hash: [0; 32] };
                pbkdf2::derive(PBKDF2_HMAC_SHA256, rounds, saved.salt.as_bytes(),
                    input.as_bytes(), &mut saved.hash);
                Ok(saved)
            }
        }).await.map_err(|_| "Could not verify the room password.")?
    }
}

#[derive(Default)]
struct Privacy {
    password: Option<Password>,
    attempts: VecDeque<Instant>,
    // Keyed by the previous seat. Never publish a ticket to the roster.
    tickets: HashMap<String, (String, Instant, Option<String>)>,
}

pub struct Party {
    privacy: Privacy,
    accounts: HashMap<String, String>,
    host: String,
    people: HashMap<String, Tx>,
    history: VecDeque<Value>,
    members: HashMap<String, Member>,
    paused: bool,
    time: f64,
    rate: f64,
    relay: Option<relay::Relay>,
    movie: controls::Movie,
}
impl Party {
    fn send(&self, id: &str, msg: Value) {
        if let Some(tx) = self.people.get(id) {
            let _ = tx.try_send(msg.to_string());
        }
    }
    fn all(&self, msg: Value) {
        let text = msg.to_string();
        for tx in self.people.values() {
            let _ = tx.try_send(text.clone());
        }
    }
    fn count(&self) {
        self.all(json!({"kind":"count","n":self.people.len()}));
        self.roster();
    }
    fn roster(&self) {
        let mut members: Vec<_> = self.members.iter().collect();
        members.sort_by_key(|(id, _)| (*id != &self.host, (*id).clone()));
        let people: Vec<_> = members
            .into_iter()
            .map(|(id, m)| {
                json!({
                    "id":id,"name":m.name,"host":id==&self.host,"ready":m.ready,
                    "call":m.call,"mic":m.mic,"camera":m.camera,
                    "grants":m.grants,"requesting":m.requesting,
                    "sharing":self.movie.source.as_ref()==Some(id)
                })
            })
            .collect();
        self.all(json!({"kind":"members","people":people}));
    }
    fn handle_social(&mut self, id: &str, v: &Value) {
        if !self.members.contains_key(id) {
            return;
        }
        match v["kind"].as_str().unwrap_or("") {
            "viewer_ready" => {
                if let Some(value) = v["value"].as_bool() {
                    let m = self.members.get_mut(id).unwrap();
                    if m.ready != value {
                        m.ready = value;
                        self.roster();
                    }
                }
            }
            "reaction" => {
                if let Some(emoji) = v["emoji"].as_str() {
                    if ["😂", "❤️", "😮", "👏", "🔥"].contains(&emoji) {
                        self.all(
                            json!({"kind":"reaction","name":self.members[id].name,"emoji":emoji}),
                        );
                    }
                }
            }
            "call_join" => {
                if let Some(call) = &self.members[id].call {
                    self.send(id, json!({"kind":"call_joined","id":call}));
                    return;
                }
                if self.members.values().filter(|m| m.call.is_some()).count() >= CALL_LIMIT {
                    self.send(
                        id,
                        json!({"kind":"call_error","text":"The call is full (four participants)."}),
                    );
                    return;
                }
                let call = random_id();
                self.members.get_mut(id).unwrap().call = Some(call.clone());
                self.send(id, json!({"kind":"call_joined","id":call}));
                self.roster();
            }
            "call_leave" | "call_state" => {
                let m = self.members.get_mut(id).unwrap();
                if m.call.is_none() || v["id"].as_str() != m.call.as_deref() {
                    return;
                }
                if v["kind"] == "call_leave" {
                    m.call = None;
                    m.mic = false;
                    m.camera = false;
                } else {
                    let mic = v["mic"] == true;
                    let camera = v["camera"] == true;
                    if m.mic == mic && m.camera == camera {
                        return;
                    }
                    m.mic = mic;
                    m.camera = camera;
                }
                self.roster();
            }
            "call_signal" => {
                let Some(from) = self.members[id].call.as_deref() else {
                    return;
                };
                if v["id"].as_str() != Some(from) {
                    return;
                }
                let Some(to) = v["to"].as_str() else { return };
                if from == to {
                    return;
                }
                let Some((dest, _)) = self
                    .members
                    .iter()
                    .find(|(_, m)| m.call.as_deref() == Some(to))
                else {
                    return;
                };
                let payload = &v["payload"];
                let valid = match payload["type"].as_str() {
                    Some("offer") if from < to => {
                        payload["sdp"].as_str().is_some_and(|s| s.len() <= 24000)
                    }
                    Some("answer") if from > to => {
                        payload["sdp"].as_str().is_some_and(|s| s.len() <= 24000)
                    }
                    Some("candidate") => payload["candidate"].is_object(),
                    _ => false,
                };
                if valid {
                    self.send(
                        dest,
                        json!({"kind":"call_signal","from":from,"to":to,"payload":payload}),
                    );
                }
            }
            _ => {}
        }
    }
    fn handle(&mut self, id: &str, name: &str, v: &Value) {
        let owner = id == self.host;
        match v["kind"].as_str().unwrap_or("") {
            "chat" => {
                let item = if let Some(gif) = v.get("gif") {
                    let Some(id) = gif.as_str() else { return };
                    if id.is_empty() || id.len() > 64 || !id.bytes().all(|c| c.is_ascii_alphanumeric()) {
                        return;
                    }
                    json!({"kind":"chat","name":name,"gif":id,"host":owner})
                } else {
                    let Some(text) = v["text"].as_str() else { return };
                    let text = trim(text, 300);
                    if text.is_empty() { return; }
                    json!({"kind":"chat","name":name,"text":text,"host":owner})
                };
                if self.history.len() >= CHAT_LIMIT {
                    self.history.pop_front();
                }
                self.history.push_back(item.clone());
                self.all(item)
            }
            "permissions" if owner => self.set_permissions(v),
            "request_control" => self.request_control(id),
            "remove_guest" => self.remove_guest(id, v),
            "stop_sharing" => self.stop_sharing(id, v),
            "replace_movie" => {
                if let Err(text) = self.replace_movie(id, v) {
                    self.send(id, json!({"kind":"movie_error","text":text}));
                }
            }
            "control" => self.control(id, v),
            "tick" if owner => self.tick(v),
            "paused"
                if owner && self.movie.source.as_deref() == Some(id) && self.current_movie(v) =>
            {
                if let Some(p) = v["value"].as_bool() {
                    self.paused = p;
                    self.time = v["time"].as_f64().unwrap_or(0.0).clamp(0., 1e7);
                    self.rate = v["rate"].as_f64().unwrap_or(1.0).clamp(0.25, 4.0);
                    let seek = v["seek"] == true;
                    self.all(json!({"kind":"paused","value":p,"time":self.time,
                                    "rate":self.rate, "seek":seek,"generation":self.movie.generation}));
                }
            }
            "retry" if self.current_movie(v) && !self.movie.server_stream => {
                if let Some(source) = &self.movie.source
                    && source != id
                {
                    self.send(
                        source,
                        json!({"kind":"guest","id":id,"generation":self.movie.generation}),
                    );
                }
            }
            "signal" if self.current_movie(v) && !self.movie.server_stream => {
                let Some(source) = &self.movie.source else {
                    return;
                };
                let Some(to) = v["to"].as_str() else { return };
                if id == to || (id != source && to != source) {
                    return;
                }
                let payload = &v["payload"];
                match payload["type"].as_str() {
                    Some("offer") if id == source => {}
                    Some("answer") if to == source => {}
                    Some("candidate") => {}
                    _ => return,
                }
                self.send(to,json!({"kind":"signal","from":id,"payload":payload,"generation":self.movie.generation}))
            }
            _ => self.handle_social(id, v),
        }
    }
}

fn trim(s: &str, n: usize) -> String {
    s.trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(n)
        .collect()
}

pub fn ongoing(rooms: &Rooms, uid: &str) -> Value {
    let mut out = vec![];
    for (code, r) in rooms {
        if let Some(id) = r.accounts.get(uid) {
            if id != &r.host {
                out.push(
                    json!({"code":code,"private":r.privacy.password.is_some(),"host":r.members[&r.host].name,"count":r.people.len(),
                    "call":r.members.iter().any(|(key,m)|key!=id && m.call.is_some())}),
                );
            }
        }
    }
    Value::Array(out)
}

async fn register(
    app: &App,
    hello: &Value,
    id: &str,
    name: &str,
    tx: Tx,
) -> Result<String, &'static str> {
    let uid = if let Some(auth) = &app.accounts {
        Some(
            auth.user(hello["token"].as_str().unwrap_or(""))
                .await
                .map_err(|status| {
                    if status == axum::http::StatusCode::UNAUTHORIZED {
                        "Sign in again to enter the room."
                    } else {
                        "Cannot verify your account. Retry shortly."
                    }
                })?,
        )
    } else {
        None
    };
    let host = hello["kind"] == "create";
    let input = hello["password"].as_str().unwrap_or("");
    if input.len() > 256 {
        return Err("Room password is too long.");
    }
    let mut privacy = Privacy::default();
    let mut verified = None;
    if host && hello["private"] == true {
        if !(8..=64).contains(&input.trim().chars().count()) {
            return Err("Choose a room password with 8–64 characters.");
        }
        privacy.password = Some(Password::check(input, None).await?);
    } else if hello["kind"] == "join" && !input.is_empty() {
        let code = hello["code"].as_str().ok_or("Missing invite.")?;
        let saved = {
            let mut rooms = app.rooms.lock().await;
            let room = rooms.get_mut(code).ok_or("This room has ended.")?;
            let saved = room.privacy.password.clone().ok_or("Check your invite.")?;
            let attempts = &mut room.privacy.attempts;
            attempts.retain(|t| t.elapsed() < Duration::from_secs(60));
            if attempts.len() >= 12 {
                return Err("Too many attempts. Try again in a minute.");
            }
            attempts.push_back(Instant::now());
            saved
        };
        // Never hold the shared rooms lock during password work.
        verified = Some(Password::check(input, Some(saved)).await?.salt);
    }
    let mut rooms = app.rooms.lock().await;
    let code = if host {
        if rooms.len() >= 24 {
            return Err("No more rooms available.");
        }
        let key = random_id();
        rooms.insert(
            key.clone(),
            Party {
                privacy,
                accounts: HashMap::new(),
                host: id.into(),
                movie: {
                    let mut movie = controls::Movie::new(id, hello["relay"] == true);
                    movie.duration = hello["duration"].as_f64().unwrap_or(0.).clamp(0., 1e7);
                    movie
                },
                people: HashMap::new(),
                history: VecDeque::new(),
                members: HashMap::new(),
                paused: true,
                time: 0.0,
                rate: 1.0,
                relay: if hello["relay"] == true {
                    if !app.relay {
                        return Err("Server streaming is disabled.");
                    }
                    Some(relay::Relay::new(hello)?)
                } else {
                    None
                },
            },
        );
        key
    } else if hello["kind"] == "join" {
        hello["code"].as_str().ok_or("Missing invite.")?.to_owned()
    } else {
        return Err("Invalid request.");
    };
    let room = rooms
        .get_mut(&code)
        .ok_or("This invite is invalid or the host has left.")?;
    let previous = hello["resume"].as_str().unwrap_or("");
    let private = room.privacy.password.is_some();
    if !host && let Some(saved) = &room.privacy.password {
        let ticket = room.privacy.tickets.get(previous);
        let resuming = ticket.is_some_and(|(secret, issued, user)| {
            user == &uid && (room.people.contains_key(previous) || issued.elapsed() < Duration::from_secs(120))
                && hello["ticket"].as_str() == Some(secret.as_str())
        });
        if !resuming && verified.as_ref() != Some(&saved.salt) {
            return Err("Enter the room password.");
        }
    }
    if let Some(uid) = uid.as_ref() {
        // An automatic retry must never evict a newer login or reclaim a removed seat.
        if let Some(previous) = hello["resume"].as_str()
            && room.accounts.get(uid).map(String::as_str) != Some(previous)
        {
            return Err("Your seat was removed or opened elsewhere.");
        }
        // Keep an account's seat across network drops. A fresh socket supersedes a stale one.
        if let Some(old) = room.accounts.get(uid).cloned() {
            if old == room.host {
                return Err("This account is already hosting this room.");
            }
            if room.people.contains_key(&old) {
                room.send(&old, json!({"kind":"superseded"}));
                room.detach(&old);
            }
        } else if room.accounts.len() >= 512 {
            return Err("Room membership limit reached.");
        }
        if room.people.len() < LIMIT {
            room.accounts.insert(uid.clone(), id.into());
        }
    }
    if room.people.len() >= LIMIT {
        return Err("Room full. Four guests can watch with the host.");
    }
    let ticket = if private && !host {
        let tickets = &mut room.privacy.tickets;
        tickets.retain(|seat, (_, issued, _)| room.people.contains_key(seat)
            || issued.elapsed() < Duration::from_secs(120));
        if !previous.is_empty() && tickets.get(previous).is_some_and(|(key, _, _)|
            hello["ticket"].as_str() == Some(key.as_str())) {
            tickets.remove(previous);
        }
        let key = random_id();
        tickets.insert(id.into(), (key.clone(), Instant::now(), uid));
        Some(key)
    } else {
        None
    };
    room.people.insert(id.into(), tx);
    room.members.insert(
        id.into(),
        Member {
            name: name.into(),
            ..Default::default()
        },
    );
    let url = if host {
        None
    } else {
        room.relay.as_mut().map(|r| r.grant(id))
    };
    // Calls need ICE even if the movie uses HTTP relay.
    let servers = ice(app, id);
    room.advance();
    room.send(
        id,
        json!({"kind":"ready","private":private,"ticket":ticket,"code":code,"viewer":id,"host":room.host,"history":room.history,
                          "ice":servers,"url":url,"relay":room.movie.server_stream,
                          "source":room.movie.source,"generation":room.movie.generation,"duration":room.movie.duration,
                          "rate":room.rate,"time":room.time,"paused":room.paused,"n":room.people.len()}),
    );
    if !host
        && !room.movie.server_stream
        && let Some(source) = &room.movie.source
    {
        room.send(
            source,
            json!({"kind":"guest","id":id,"generation":room.movie.generation}),
        );
    }
    room.count();
    Ok(code)
}

async fn leave(app: &App, code: &str, id: &str) {
    let mut rooms = app.rooms.lock().await;
    if let Some(room) = rooms.get_mut(code) {
        if !room.people.contains_key(id) {
            return;
        }
        if room.host == id {
            room.people.remove(id);
            room.all(json!({"kind":"end"}));
            rooms.remove(code);
        } else {
            room.detach(id);
            room.count();
        }
    }
}

pub async fn session(mut socket: WebSocket, app: Arc<App>) {
    let Ok(Some(Ok(Message::Text(text)))) = timeout(Duration::from_secs(10), socket.recv()).await
    else {
        return;
    };
    let Ok(hello) = serde_json::from_str::<Value>(&text) else {
        return;
    };
    let name = trim(hello["name"].as_str().unwrap_or(""), 24);
    let name = if name.is_empty() { "Guest" } else { &name };
    let id = random_id();
    let (tx, mut rx) = mpsc::channel(96);
    let code = match register(&app, &hello, &id, name, tx).await {
        Ok(c) => c,
        Err(reason) => {
            let _ = socket
                .send(Message::Text(
                    json!({"kind":"error","text":reason,"passwordRequired":matches!(reason, "Enter the room password." | "Incorrect room password.")}).to_string().into(),
                ))
                .await;
            return;
        }
    };
    drop(hello);
    drop(text);
    let mut ping = interval(Duration::from_secs(20));
    let mut last = Instant::now();
    let mut budget = Instant::now();
    let mut count = 0;
    let mut chats = 0;
    let mut retries = 0;
    let mut social = 0;
    let mut commands = 0;
    loop {
        let out = tokio::select! {
            next=rx.recv()=>match next {Some(s)=>Message::Text(s.into()),None=>break},
            _=ping.tick()=>{
                if last.elapsed().as_secs()>65{break}
                Message::Ping(Default::default())
            }
            msg=socket.recv()=>{
                last=Instant::now();
                match msg {
                    Some(Ok(Message::Binary(b)))=>{
                        let mut rooms=app.rooms.lock().await;
                        let Some(room)=rooms.get_mut(&code) else{break};
                        if room.movie.source.as_deref()!=Some(id.as_str()){continue}
                        if let Some(r)=&mut room.relay{r.accept(b)}
                        continue
                    }
                    Some(Ok(Message::Text(s)))=>{
                        if s.len()>32768{break}
                        if budget.elapsed()>=Duration::from_secs(5){budget=Instant::now();count=0;chats=0;retries=0;social=0;commands=0;}
                        count+=1;
                        if count>250{break}
                        let Ok(v)=serde_json::from_str::<Value>(&s) else{break};
                        if v["kind"]=="chat" {chats+=1;if chats>12{continue}}
                        if matches!(v["kind"].as_str(),Some("viewer_ready"|"reaction"|"call_join"|"call_state")) {social+=1;if social>15{continue}}
                        if matches!(v["kind"].as_str(),Some("control"|"replace_movie"|"permissions"|"remove_guest"|"tick"|"request_control")){
                            commands+=1;
                            if commands>60 {
                                if v["kind"]=="replace_movie" {
                                    let rooms=app.rooms.lock().await;
                                    if let Some(r)=rooms.get(&code){r.send(&id,json!({"kind":"movie_error","text":"Try again in a few seconds."}));}
                                }
                                continue
                            }
                        }
                        if v["kind"]=="retry"{retries+=1;if retries>2{continue}}
                        let mut rooms=app.rooms.lock().await;
                        let Some(room)=rooms.get_mut(&code) else{break};
                        if !room.people.contains_key(&id){break}
                        room.handle(&id,name,&v);
                        continue
                    }
                    Some(Ok(Message::Ping(_)|Message::Pong(_)))=>continue,
                    _=>break,
                }
            }
        };
        if !matches!(
            timeout(Duration::from_secs(6), socket.send(out)).await,
            Ok(Ok(()))
        ) {
            break;
        }
    }
    leave(&app, &code, &id).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Party {
        Party {
            privacy: Privacy::default(),
            accounts: HashMap::new(),
            host: "host".into(),
            movie: controls::Movie::new("host", false),
            people: HashMap::new(),
            history: VecDeque::new(),
            members: HashMap::new(),
            paused: true,
            time: 0.0,
            rate: 1.0,
            relay: None,
        }
    }
    #[test]
    fn guest_cannot_change_playback() {
        let mut r = sample();
        let cmd =
            json!({"kind":"paused","value":false,"time":12.25,"rate":1.5,"seek":true,"host":true});
        r.handle("visitor", "host", &cmd);
        assert!(r.paused);
        assert_eq!((r.time, r.rate), (0., 1.));
        r.handle("host", "guest", &cmd);
        assert!(!r.paused);
        assert_eq!((r.time, r.rate), (12.25, 1.5));
        r.handle(
            "visitor",
            "Host",
            &json!({"kind":"paused","value":true,"time":55,"seek":true}),
        );
        assert!(!r.paused);
        assert_eq!(r.time, 12.25);
    }
    #[test]
    fn gif_chat_accepts_only_ids() {
        let mut r = sample();
        for id in ["", "https://example.org/x", "../a", "id?x"] {
            r.handle("visitor", "Vic", &json!({"kind":"chat","gif":id}));
        }
        assert!(r.history.is_empty());
        r.handle("visitor", "Vic", &json!({"kind":"chat","gif":"abc123","host":true}));
        assert_eq!(r.history[0], json!({"kind":"chat","gif":"abc123","name":"Vic","host":false}));
    }
    #[test]
    fn bounded_messages_with_server_owned_identity() {
        let mut r = sample();
        for i in 0..55 {
            r.handle(
                "visitor",
                "Vic",
                &json!({"kind":"chat","name":"forged","text":i.to_string(),"host":true}),
            );
        }
        assert_eq!(r.history.len(), 50);
        assert_eq!(
            r.history[0],
            json!({"kind":"chat","text":"5","name":"Vic","host":false})
        );
        assert_eq!(trim(&"x".repeat(900), 300).len(), 300)
    }
    #[test]
    fn call_and_reaction_membership_is_server_owned() {
        let mut room = sample();
        let (a, mut rx_a) = mpsc::channel(32);
        let (b, mut rx_b) = mpsc::channel(32);
        room.people.insert("host".into(), a);
        room.people.insert("b".into(), b);
        room.members.insert(
            "host".into(),
            Member {
                name: "Host".into(),
                ..Default::default()
            },
        );
        room.members.insert(
            "b".into(),
            Member {
                name: "Friend".into(),
                ..Default::default()
            },
        );
        room.handle("b", "Friend", &json!({"kind":"viewer_ready","value":true}));
        assert!(room.members["b"].ready);
        room.handle("b", "Friend", &json!({"kind":"call_join"}));
        room.handle("host", "Host", &json!({"kind":"call_join"}));
        let own = room.members["b"].call.clone().unwrap();
        let other = room.members["host"].call.clone().unwrap();
        while rx_a.try_recv().is_ok() {}
        while rx_b.try_recv().is_ok() {}
        room.handle("b","Friend",&json!({"kind":"call_signal","id":"forged","to":other,"payload":{"type":"candidate","candidate":{}}}));
        assert!(rx_a.try_recv().is_err());
        room.handle("b","Friend",&json!({"kind":"call_signal","id":own,"to":other,"payload":{"type":"candidate","candidate":{}}}));
        let signal: Value = serde_json::from_str(&rx_a.try_recv().unwrap()).unwrap();
        assert_eq!(signal["from"], own);
        room.handle(
            "b",
            "Friend",
            &json!({"kind":"reaction","emoji":"<script>"}),
        );
        assert!(rx_a.try_recv().is_err());
        room.handle(
            "b",
            "Friend",
            &json!({"kind":"reaction","emoji":"🔥","name":"fake"}),
        );
        let reaction: Value = serde_json::from_str(&rx_a.try_recv().unwrap()).unwrap();
        assert_eq!(reaction["name"], "Friend");
        room.handle("b", "Friend", &json!({"kind":"call_leave","id":own}));
        assert!(room.members["b"].call.is_none());
    }
    #[test]
    fn call_has_four_seats_and_departure_releases_one() {
        let mut room = sample();
        for i in 0..5 {
            let id = format!("p{i}");
            let (tx, _rx) = mpsc::channel(16);
            room.people.insert(id.clone(), tx);
            room.members.insert(
                id.clone(),
                Member {
                    name: id.clone(),
                    ..Default::default()
                },
            );
            room.handle(&id, &id, &json!({"kind":"call_join"}));
        }
        assert_eq!(
            room.members.values().filter(|m| m.call.is_some()).count(),
            4
        );
        assert!(room.members["p4"].call.is_none());
        let call = room.members["p0"].call.clone().unwrap();
        room.handle("p0", "p0", &json!({"kind":"call_leave","id":call}));
        room.handle("p4", "p4", &json!({"kind":"call_join"}));
        assert!(room.members["p0"].call.is_none());
        assert!(room.members["p4"].call.is_some());
    }
    #[test]
    fn signals_only_flow_between_host_and_guest() {
        let mut r = sample();
        let (tx, mut rx) = mpsc::channel(4);
        r.people.insert("b".into(), tx);
        let v = json!({"kind":"signal","to":"b","payload":{"type":"offer"}});
        r.handle("a", "A", &v);
        assert!(rx.try_recv().is_err());
        r.handle("host", "H", &v);
        assert!(rx.try_recv().is_ok())
    }

    fn controlled_room() -> Party {
        let mut r = sample();
        for id in ["host", "guest", "other"] {
            r.members.insert(id.into(), Member::default());
            r.people.insert(id.into(), mpsc::channel(16).0);
        }
        r
    }

    #[test]
    fn only_host_grants_and_guest_file_does_not_confer_control() {
        let mut r = controlled_room();
        let grant = json!({"kind":"permissions","to":"guest","allow":["movie","admin"]});
        let replace = json!({"kind":"replace_movie","duration":60,"generation":0});
        r.handle("guest", "Host", &grant);
        r.handle("guest", "Host", &replace);
        assert_eq!(r.movie.source.as_deref(), Some("host"));
        assert!(r.members["guest"].grants.is_empty());
        r.handle("host", "Host", &grant);
        assert_eq!(r.members["guest"].grants, ["movie"]);
        r.handle("guest", "Guest", &replace);
        assert_eq!(r.movie.source.as_deref(), Some("guest"));
        assert_eq!(r.host, "host");
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"paused","generation":1,"time":20,"value":false}),
        );
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"control","generation":1,"action":"play","value":true}),
        );
        r.handle(
            "host",
            "Host",
            &json!({"kind":"paused","generation":0,"time":35,"value":false}),
        );
        assert!(r.paused);
        assert_eq!(r.time, 0.);
        r.handle(
            "host",
            "Host",
            &json!({"kind":"control","generation":1,"action":"play","value":true}),
        );
        assert!(!r.paused);
        r.handle(
            "host",
            "Host",
            &json!({"kind":"permissions","to":"guest","allow":[]}),
        );
        assert!(r.paused && r.movie.source.is_none() && r.relay.is_none());
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"replace_movie","generation":2,"duration":60}),
        );
        assert!(r.movie.source.is_none());
    }

    #[test]
    fn grants_are_independent_and_expire_on_disconnect() {
        let mut r = controlled_room();
        r.handle(
            "host",
            "Host",
            &json!({"kind":"permissions","to":"guest","allow":["movie","skip"]}),
        );
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"replace_movie","duration":60,"generation":0}),
        );
        for (action, value) in [("skip", 30), ("seek", 50), ("speed", 2)] {
            r.handle(
                "guest",
                "Guest",
                &json!({"kind":"control","action":action,"value":value,"generation":1}),
            );
        }
        assert_eq!((r.time, r.rate), (0., 1.));
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"control","action":"skip","value":10,"generation":1}),
        );
        assert_eq!(r.time, 10.);
        r.handle(
            "host",
            "Host",
            &json!({"kind":"replace_movie","generation":0}),
        );
        assert_eq!(r.movie.source.as_deref(), Some("guest"));
        r.detach("guest");
        assert!(!r.members.contains_key("guest"));
        assert!(r.movie.source.is_none() && r.paused);
        r.handle(
            "host",
            "Host",
            &json!({"kind":"replace_movie","generation":2}),
        );
        assert_eq!(r.movie.source.as_deref(), Some("host"));
        assert_eq!(r.movie.generation, 3);
    }

    #[test]
    fn removal_never_targets_host_or_grants_admin_rights() {
        let mut r = controlled_room();
        r.accounts.insert("user".into(), "other".into());
        let remove = json!({"kind":"remove_guest","to":"other"});
        r.handle("guest", "Guest", &remove);
        assert!(r.people.contains_key("other"));
        r.handle(
            "host",
            "Host",
            &json!({"kind":"permissions","to":"guest","allow":["remove"]}),
        );
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"remove_guest","to":"host"}),
        );
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"permissions","to":"guest","allow":["play"]}),
        );
        assert_eq!(r.members["guest"].grants, ["remove"]);
        assert!(r.people.contains_key("host"));
        r.handle("guest", "Guest", &remove);
        assert!(!r.people.contains_key("other"));
        assert!(!r.accounts.contains_key("user"));
    }

    #[test]
    fn relay_restart_keeps_mode_and_rejects_invalid_replacement() {
        let mut r = controlled_room();
        let file = json!({"kind":"replace_movie","size":12345,"mime":"video/webm","duration":60.,"generation":0});
        r.movie.server_stream = true;
        r.relay = Some(relay::Relay::new(&file).unwrap());
        r.handle(
            "host",
            "Host",
            &json!({"kind":"permissions","to":"guest","allow":["movie"]}),
        );
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"replace_movie","size":0,"duration":60.}),
        );
        assert!(r.relay.is_some() && r.movie.generation == 0);
        r.handle("guest", "Guest", &file);
        assert_eq!(r.movie.source.as_deref(), Some("guest"));
        r.handle(
            "guest",
            "Guest",
            &json!({"kind":"stop_sharing","generation":1}),
        );
        assert!(r.movie.server_stream && r.relay.is_none());
        let mut new = file;
        new["generation"] = json!(2);
        r.handle("host", "Host", &new);
        assert!(r.relay.is_some());
    }
}
