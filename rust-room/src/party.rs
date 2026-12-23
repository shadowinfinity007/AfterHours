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
}

const CALL_LIMIT: usize = 4;
pub struct Party {
    host: String,
    people: HashMap<String, Tx>,
    history: VecDeque<Value>,
    members: HashMap<String, Member>,
    paused: bool,
    time: f64,
    rate: f64,
    relay: Option<relay::Relay>,
    calls: bool,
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
    fn refresh_streams(&mut self) {
        if let Some(r) = &mut self.relay {
            r.pending.clear();
            r.keys.clear();
            let source = r.source.clone().unwrap_or_else(|| self.host.clone());
            let name = &self.members[&source].name;
            for (id, tx) in &self.people {
                let url = if id == &self.host {
                    None
                } else {
                    Some(r.grant(id))
                };
                let _ = tx.try_send(
                    json!({"kind":"handoff","url":url,"name":name,"original":source==self.host})
                        .to_string(),
                );
            }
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
                    "call":m.call,"mic":m.mic,"camera":m.camera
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
            "call_media" if self.calls => {
                let Some(from) = self.members[id].call.as_deref() else {
                    return;
                };
                if v["id"].as_str() != Some(from) {
                    return;
                }
                let valid = |key: &str, max: usize| {
                    v[key].as_str().is_some_and(|s| {
                        s.len() <= max
                            && s.len() % 4 == 0
                            && s.bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
                    })
                };
                if !valid("audio", 18000) || !valid("image", 64000) {
                    return;
                }
                let packet=json!({"kind":"call_media","from":from,"name":self.members[id].name,"mic":v["mic"]==true,"cam":v["cam"]==true,"audio":v["audio"],"image":v["image"]}).to_string();
                for (other, member) in &self.members {
                    if other != id && member.call.is_some() {
                        if let Some(tx) = self.people.get(other) {
                            if tx.capacity() > 88 {
                                let _ = tx.try_send(packet.clone());
                            }
                        }
                    }
                }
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
                let Some(text) = v["text"].as_str() else {
                    return;
                };
                let text = trim(text, 300);
                if text.is_empty() {
                    return;
                }
                let item = json!({"kind":"chat","name":name,"text":text,"host":owner});
                if self.history.len() >= CHAT_LIMIT {
                    self.history.pop_front();
                }
                self.history.push_back(item.clone());
                self.all(item)
            }
            "volunteer" if !owner => {
                if let Some(r) = &mut self.relay {
                    if v["size"].as_u64() == Some(r.size) && v["mime"] == r.mime {
                        r.offer = Some(id.into());
                        self.send(&self.host, json!({"kind":"offer","id":id,"name":name}));
                    } else {
                        self.send(
                            id,
                            json!({"kind":"notice","text":"File size or format differs."}),
                        );
                    }
                }
            }
            "handoff" if owner => {
                if let Some(r) = &mut self.relay {
                    if v["reset"] == true {
                        r.source = None;
                    } else if r.offer.is_some() && v["id"].as_str() == r.offer.as_deref() {
                        let choice = r.offer.take();
                        if v["accept"] != true {
                            return;
                        }
                        r.source = choice;
                    } else {
                        return;
                    }
                    r.offer = None;
                    self.refresh_streams();
                }
            }
            "replace_movie" if owner => {
                if self.relay.is_some() {
                    let Ok(new_relay) = relay::Relay::new(v) else {
                        self.send(id, json!({"kind":"movie_error","text":"Choose an MP4 or WebM up to 100 GiB."}));
                        return;
                    };
                    self.relay = Some(new_relay);
                }
                self.paused = true;
                self.time = 0.0;
                self.rate = 1.0;
                let guests: Vec<String> = self
                    .people
                    .keys()
                    .filter(|k| *k != &self.host)
                    .cloned()
                    .collect();
                self.send(id, json!({"kind":"movie_changed"}));
                for guest in guests {
                    let url = self.relay.as_mut().map(|r| r.grant(&guest));
                    self.send(&guest, json!({"kind":"movie_changed","url":url}));
                    if self.relay.is_none() {
                        self.send(id, json!({"kind":"guest","id":guest}));
                    }
                }
            }
            "paused" if owner => {
                if let Some(p) = v["value"].as_bool() {
                    self.paused = p;
                    self.time = v["time"].as_f64().unwrap_or(0.0).clamp(0., 1e7);
                    self.rate = v["rate"].as_f64().unwrap_or(1.0).clamp(0.25, 4.0);
                    let seek = v["seek"] == true;
                    self.all(json!({"kind":"paused","value":p,"time":self.time,
                                    "rate":self.rate, "seek":seek}));
                }
            }
            "retry" if !owner => self.send(&self.host, json!({"kind":"guest","id":id})),
            "signal" => {
                let Some(to) = v["to"].as_str() else { return };
                if id == to || (!owner && to != self.host) {
                    return;
                }
                let payload = &v["payload"];
                match payload["type"].as_str() {
                    Some("offer") if owner => {}
                    Some("answer") if !owner => {}
                    Some("candidate") => {}
                    _ => return,
                }
                self.send(to, json!({"kind":"signal","from":id,"payload":payload}))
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

async fn register(
    app: &App,
    hello: &Value,
    id: &str,
    name: &str,
    tx: Tx,
) -> Result<String, &'static str> {
    let mut rooms = app.rooms.lock().await;
    let host = hello["kind"] == "create";
    let code = if host {
        if let Some(expected) = &app.host_key
            && hello["hostKey"].as_str() != Some(expected.as_str())
        {
            return Err("Enter the host key to create a room.");
        }
        if rooms.len() >= 24 {
            return Err("No more rooms available.");
        }
        let key = random_id();
        rooms.insert(
            key.clone(),
            Party {
                host: id.into(),
                people: HashMap::new(),
                history: VecDeque::new(),
                members: HashMap::new(),
                paused: true,
                time: 0.0,
                rate: 1.0,
                calls: if hello["calls"] == true && !app.calls {
                    return Err("Call relay disabled. Choose direct calls.");
                } else {
                    hello["calls"] == true
                },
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
    if room.people.len() >= LIMIT {
        return Err("Room full. Four guests can watch with the host.");
    }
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
    room.send(
        id,
        json!({"kind":"ready","code":code,"viewer":id,"host":room.host,"history":room.history,
                          "tracks":room.relay.as_ref().is_some_and(|r|r.tracks),"calls":room.calls,"ice":servers,"url":url,"relay":room.relay.is_some(),"rate":room.rate,"time":room.time,"paused":room.paused,"n":room.people.len()}),
    );
    if !host && room.relay.is_none() {
        room.send(&room.host, json!({"kind":"guest","id":id}));
    }
    room.count();
    Ok(code)
}

async fn leave(app: &App, code: &str, id: &str) {
    let mut rooms = app.rooms.lock().await;
    if let Some(room) = rooms.get_mut(code) {
        room.people.remove(id);
        room.members.remove(id);
        if let Some(r) = &mut room.relay {
            r.revoke(id);
            if r.offer.as_deref() == Some(id) {
                r.offer = None;
            }
            if r.source.as_deref() == Some(id) {
                r.source = None;
                room.refresh_streams();
            }
        }
        if room.host == id {
            room.all(json!({"kind":"end"}));
            rooms.remove(code);
        } else {
            room.send(&room.host, json!({"kind":"left","id":id}));
            room.count();
        }
    }
}

pub async fn session(mut socket: WebSocket, app: Arc<App>, guest_only: bool) {
    let Ok(Some(Ok(Message::Text(text)))) = timeout(Duration::from_secs(10), socket.recv()).await
    else {
        return;
    };
    let Ok(hello) = serde_json::from_str::<Value>(&text) else {
        return;
    };
    if guest_only && hello["kind"] != "join" {
        let reply = if hello["kind"] == "probe" {
            json!({"kind":"probe","value":app.remote.probe})
        } else {
            json!({"kind":"error","text":"An invitation is required."})
        };
        let _ = socket.send(Message::Text(reply.to_string().into())).await;
        return;
    }
    let name = trim(hello["name"].as_str().unwrap_or(""), 24);
    let name = if name.is_empty() { "Guest" } else { &name };
    let id = random_id();
    let (tx, mut rx) = mpsc::channel(96);
    let code = match register(&app, &hello, &id, name, tx).await {
        Ok(c) => c,
        Err(reason) => {
            let _ = socket
                .send(Message::Text(
                    json!({"kind":"error","text":reason}).to_string().into(),
                ))
                .await;
            return;
        }
    };
    let mut ping = interval(Duration::from_secs(20));
    let mut last = Instant::now();
    let mut budget = Instant::now();
    let mut count = 0;
    let mut chats = 0;
    let mut retries = 0;
    let mut social = 0;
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
                        if let Some(r)=&mut room.relay{
                            if id==room.host && let Some(tag)=b.get(..32).and_then(|raw|std::str::from_utf8(raw).ok())
                                && let Some(tx)=r.resources.get(tag){
                                let _=tx.try_send(b.slice(32..));
                            }else if r.source.as_ref().unwrap_or(&room.host)==&id{r.accept(b)}
                        }
                        continue
                    }
                    Some(Ok(Message::Text(s)))=>{
                        if s.len()>98304{break}
                        if budget.elapsed()>=Duration::from_secs(5){budget=Instant::now();count=0;chats=0;retries=0;social=0;}
                        count+=1;
                        if count>250{break}
                        let Ok(v)=serde_json::from_str::<Value>(&s) else{break};
                        if s.len()>32768 && v["kind"]!="call_media"{break}
                        if v["kind"]=="chat" {chats+=1;if chats>12{continue}}
                        if matches!(v["kind"].as_str(),Some("viewer_ready"|"reaction"|"call_join"|"call_state")) {social+=1;if social>15{continue}}
                        if v["kind"]=="retry"{retries+=1;if retries>2{continue}}
                        let mut rooms=app.rooms.lock().await;
                        let Some(room)=rooms.get_mut(&code) else{break};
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
            host: "host".into(),
            people: HashMap::new(),
            history: VecDeque::new(),
            members: HashMap::new(),
            paused: true,
            time: 0.0,
            rate: 1.0,
            calls: false,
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
}
