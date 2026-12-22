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
pub struct Party {
    host: String,
    people: HashMap<String, Tx>,
    history: VecDeque<Value>,
    paused: bool,
    time: f64,
    rate: f64,
    relay: Option<relay::Relay>,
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
        self.all(json!({"kind":"count","n":self.people.len()}))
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
            _ => {}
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

async fn register(app: &App, hello: &Value, id: &str, tx: Tx) -> Result<String, &'static str> {
    let mut rooms = app.rooms.lock().await;
    let host = hello["kind"] == "create";
    let code = if host {
        if hello["key"].as_str() != Some(&app.key) {
            return Err("Check the host key or reopen the private host link.");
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
    if room.people.len() >= LIMIT {
        return Err("Room full. Four guests can watch with the host.");
    }
    room.people.insert(id.into(), tx);
    let url = if host {
        None
    } else {
        room.relay.as_mut().map(|r| r.grant(id))
    };
    let servers = if room.relay.is_none() {
        ice(app, id)
    } else {
        json!([])
    };
    room.send(
        id,
        json!({"kind":"ready","code":code,"host":room.host,"history":room.history,
                          "ice":servers,"url":url,"relay":room.relay.is_some(),"rate":room.rate,"time":room.time,"paused":room.paused,"n":room.people.len()}),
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
        if let Some(r) = &mut room.relay {
            r.revoke(id)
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
    let code = match register(&app, &hello, &id, tx).await {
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
                        if id!=room.host{break}
                        if let Some(r)=&mut room.relay{r.accept(b)}
                        continue
                    }
                    Some(Ok(Message::Text(s)))=>{
                        if s.len()>32768{break}
                        if budget.elapsed()>=Duration::from_secs(5){budget=Instant::now();count=0;chats=0;retries=0;}
                        count+=1;
                        if count>250{break}
                        let Ok(v)=serde_json::from_str::<Value>(&s) else{break};
                        if v["kind"]=="chat" {chats+=1;if chats>12{continue}}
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
