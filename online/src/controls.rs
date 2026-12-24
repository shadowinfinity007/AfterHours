//! Room authority belongs to the original host. A movie source provides bytes or
//! tracks only. It cannot send the room clock, grant access, or close the room.
use super::*;

const RIGHTS: [&str; 6] = ["play", "skip", "seek", "speed", "movie", "remove"];

pub(super) struct Movie {
    pub source: Option<String>,
    pub generation: u64,
    pub server_stream: bool,
    pub duration: f64,
    updated: Instant,
}

impl Movie {
    pub fn new(host: &str, server_stream: bool) -> Self {
        Self {
            source: Some(host.into()),
            generation: 0,
            server_stream,
            duration: 0.,
            updated: Instant::now(),
        }
    }
}

impl Party {
    fn allowed(&self, id: &str, right: &str) -> bool {
        id == self.host
            || self
                .members
                .get(id)
                .is_some_and(|m| m.grants.contains(&right))
    }

    pub(super) fn set_permissions(&mut self, v: &Value) {
        let (Some(to), Some(grants)) = (v["to"].as_str(), v["allow"].as_array()) else {
            return;
        };
        if to == self.host || grants.len() > RIGHTS.len() {
            return;
        }
        let Some(m) = self.members.get_mut(to) else {
            return;
        };
        m.grants = RIGHTS
            .into_iter()
            .filter(|k| grants.iter().any(|g| g == *k))
            .collect();
        m.requesting = false;
        if !m.grants.contains(&"movie") && self.movie.source.as_deref() == Some(to) {
            self.reset_movie(None, None, 0.);
        }
        self.roster();
    }

    pub(super) fn request_control(&mut self, id: &str) {
        let Some(m) = self.members.get_mut(id) else {
            return;
        };
        if id == self.host || m.requesting {
            return;
        }
        if m.last_request.is_some_and(|t| t.elapsed().as_secs() < 30) {
            self.send(id, json!({"kind":"request_wait"}));
            return;
        }
        m.requesting = true;
        m.last_request = Some(Instant::now());
        self.roster();
    }

    pub(super) fn remove_guest(&mut self, id: &str, v: &Value) {
        let Some(to) = v["to"].as_str() else { return };
        if to == self.host
            || to == id
            || !self.allowed(id, "remove")
            || !self.people.contains_key(to)
        {
            return;
        }
        self.send(to, json!({"kind":"removed"}));
        self.accounts.retain(|_, seat| seat != to);
        self.privacy.tickets.remove(to);
        self.detach(to);
        self.count();
    }

    // Used by normal departures, account reconnection and removal. New sockets
    // receive fresh IDs and never inherit the previous connection's grants.
    pub(super) fn detach(&mut self, id: &str) {
        if let Some((_, issued, _)) = self.privacy.tickets.get_mut(id) {
            *issued = Instant::now();
        }
        self.people.remove(id);
        self.members.remove(id);
        if let Some(r) = &mut self.relay {
            r.revoke(id)
        }
        if self.movie.source.as_deref() == Some(id) {
            self.reset_movie(None, None, 0.);
        } else if let Some(source) = &self.movie.source {
            self.send(
                source,
                json!({"kind":"left","id":id,"generation":self.movie.generation}),
            );
        }
    }

    pub(super) fn replace_movie(&mut self, id: &str, v: &Value) -> Result<(), &'static str> {
        if !self.allowed(id, "movie") {
            return Err("The host must allow movie changes.");
        }
        if !self.current_movie(v) {
            return Err("The movie changed. Choose your file again.");
        }
        let duration = if id == self.host {
            v["duration"].as_f64().unwrap_or(0.).clamp(0., 1e7)
        } else {
            v["duration"]
                .as_f64()
                .filter(|n| *n > 0. && *n <= 1e7)
                .ok_or("Choose a playable movie.")?
        };
        let relay = if self.movie.server_stream {
            Some(relay::Relay::new(v)?)
        } else {
            None
        };
        self.reset_movie(Some(id), relay, duration);
        self.roster();
        Ok(())
    }

    pub(super) fn stop_sharing(&mut self, id: &str, v: &Value) {
        if self.current_movie(v) && self.movie.source.as_deref() == Some(id) && id != self.host {
            self.reset_movie(None, None, 0.);
            self.roster();
        }
    }

    fn reset_movie(&mut self, source: Option<&str>, relay: Option<relay::Relay>, duration: f64) {
        // Drop old URL keys and pending reads atomically before granting new ones.
        self.relay = relay;
        self.movie.generation += 1;
        self.movie.source = source.map(str::to_owned);
        self.movie.duration = duration;
        self.movie.updated = Instant::now();
        self.paused = true;
        self.time = 0.;
        self.rate = 1.;
        let generation = self.movie.generation;
        for (id, m) in &mut self.members {
            m.ready = false;
            let url = if Some(id.as_str()) == source {
                None
            } else {
                self.relay.as_mut().map(|r| r.grant(id))
            };
            if let Some(tx) = self.people.get(id) {
                let msg = json!({"kind":"movie_changed","generation":generation,"source":source,"url":url,"duration":duration});
                let _ = tx.try_send(msg.to_string());
            }
        }
        if let Some(sender) = source
            && !self.movie.server_stream
        {
            for id in self.people.keys().filter(|k| k.as_str() != sender) {
                self.send(
                    sender,
                    json!({"kind":"guest","id":id,"generation":generation}),
                );
            }
        }
    }

    pub(super) fn current_movie(&self, v: &Value) -> bool {
        // Messages from an older client are valid only for the original movie.
        v["generation"].as_u64().unwrap_or(0) == self.movie.generation
    }

    // The host's player is the clock for its own file. For a guest file the
    // server keeps time, so sharing a file never implies playback authority.
    pub(super) fn advance(&mut self) {
        // Host files report their own clock. Duration also drives viewer sliders.
        if self.movie.source.as_ref() == Some(&self.host) || self.movie.duration <= 0. {
            return;
        }
        if !self.paused {
            self.time = (self.time + self.movie.updated.elapsed().as_secs_f64() * self.rate)
                .min(self.movie.duration);
            if self.time >= self.movie.duration {
                self.paused = true
            }
        }
        self.movie.updated = Instant::now();
    }

    fn publish_clock(&self, seek: bool) {
        self.all(
            json!({"kind":"paused","value":self.paused,"time":self.time,"rate":self.rate,
            "seek":seek,"generation":self.movie.generation}),
        );
    }

    pub(super) fn tick(&mut self, v: &Value) {
        if self.movie.source.as_ref() != Some(&self.host)
            && self.current_movie(v)
            && self.movie.duration > 0.
            && !self.paused
        {
            self.advance();
            self.publish_clock(false);
        }
    }

    pub(super) fn control(&mut self, id: &str, v: &Value) {
        let Some(action) = v["action"].as_str() else {
            return;
        };
        if !self.current_movie(v) || !self.allowed(id, action) || self.movie.source.is_none() {
            return;
        }
        let value = &v["value"];
        let number = value.as_f64().unwrap_or(f64::NAN);
        match action {
            "play" if value.is_boolean() => (),
            "skip" if number.abs() == 10. => (),
            "seek" if (0.0..=1e7).contains(&number) => (),
            "speed" if [0.5, 0.75, 1., 1.25, 1.5, 2.].contains(&number) => (),
            _ => return,
        }
        if self.movie.source.as_ref() == Some(&self.host) {
            self.send(
                &self.host,
                json!({"kind":"control","action":action,"value":value,
                "generation":self.movie.generation}),
            );
            return;
        }
        self.advance();
        match action {
            "play" => {
                if value == true && self.time >= self.movie.duration {
                    self.time = 0.;
                }
                self.paused = value == false;
            }
            "skip" => self.time = (self.time + number).clamp(0., self.movie.duration),
            "seek" => self.time = number.min(self.movie.duration),
            "speed" => self.rate = number,
            _ => unreachable!(),
        }
        if self.time >= self.movie.duration {
            self.paused = true
        }
        self.publish_clock(matches!(action, "seek" | "skip"));
    }
}
