'use strict';

// Separate peer connections for calls. The movie-only connections in app.js stay untouched.
function createRoomCalls({send, ice, root}) {
  const $c = selector => root.querySelector(selector);
  const peers = new Map(), tracks = {audio:null, video:null};
  const status = $c('#callStatus'), join = $c('#callJoin'), controls = $c('#callControls');
  const mic = $c('#micToggle'), camera = $c('#camToggle'), hear = $c('#hearCall');
  const tiles = $c('#callTiles'), localTile = $c('#selfTile');
  let localVideo=null;
  let alive = true, callId = null, pending = false, generation = 0, roster = [];
  let timer = null;
  const acquiring = new Set();
  function refresh() {
    join.disabled = pending;
    join.textContent = pending ? 'Joining…' : callId ? 'Leave call' : 'Join call';
    controls.hidden = !callId;
    tiles.hidden = !callId;
    for (const [kind, button, label] of [['audio',mic,'Mic'],['video',camera,'Camera']]) {
      const on = !!tracks[kind];
      button.textContent = kind==='audio' ? (on?'Mute':'Mic on') : (on?'Cam off':'Cam on');
      button.setAttribute('aria-label',label + (on ? ' off' : ' on'));
      button.setAttribute('aria-pressed',String(on));
      button.disabled = acquiring.has(kind);
    }
    localTile.hidden = !tracks.video;
    if(tracks.video) {
      if(!localVideo){localVideo=document.createElement('video');localVideo.id='selfCamera';localVideo.muted=true;localVideo.autoplay=true;localVideo.playsInline=true;localTile.prepend(localVideo)}
      if(localVideo.srcObject?.getVideoTracks()[0]!==tracks.video)localVideo.srcObject=new MediaStream([tracks.video]);
    } else if(localVideo) {localVideo.srcObject=null;localVideo.remove();localVideo=null;}

  }
  function publish() {
    if(callId) send({kind:'call_state',id:callId,mic:!!tracks.audio,camera:!!tracks.video});
  }
  function drop(id) {
    const p=peers.get(id);
    if(!p) return;
    peers.delete(id);
    clearInterval(p.monitor);
    p.pc.close();
    p.audio.srcObject=null;
    p.video.srcObject=null;
    p.tile.remove();
  }
  function leave(notify=true) {
    if(notify && callId) send({kind:'call_leave',id:callId});
    generation++;
    clearTimeout(timer);
    callId=null;pending=false;acquiring.clear();
    for(const kind of ['audio','video']) {
      tracks[kind]?.stop();
      tracks[kind]=null;
    }
    for(const id of peers.keys()) drop(id);
    hear.hidden=true;
    status.textContent='';
    refresh();
  }
  // Share a camera budget across the mesh. Keep audio independent of video loss.
  async function tune(p,sender) {
    if(!sender.track || !sender.getParameters || !sender.setParameters)return;
    try {
      const params=sender.getParameters(), enc=params.encodings?.[0];
      if(!enc)return;
      const video=sender.track.kind==='video';
      const limit=video ? Math.min(Math.floor(240000/Math.max(1,peers.size)),p.slow?70000:240000) : 32000;
      const fps=p.slow?7:12;
      if(enc.maxBitrate===limit && (!video || enc.maxFramerate===fps))return;
      enc.maxBitrate=limit;
      if(video)enc.maxFramerate=fps;
      await sender.setParameters(params);
    } catch { /* Unsupported controls must never interrupt a call. */ }
  }
  function retune() {
    for(const p of peers.values())enqueue(p,()=>syncTracks(p));
  }
  async function sample(p) {
    if(!current(p)||p.checking||!tracks.video||p.pc.connectionState!=='connected')return;
    p.checking=true;
    try {
      const stats=await p.pc.getStats();
      if(!current(p))return;
      let measured=false, congested=false;
      stats.forEach(r=>{
        if(r.type!=='remote-inbound-rtp')return;
        if(Number.isFinite(r.fractionLost)||Number.isFinite(r.roundTripTime))measured=true;
        if(r.fractionLost>0.05||r.roundTripTime>0.45)congested=true;
      });
      if(!measured)return;
      p.streak=congested?Math.max(0,p.streak)+1:Math.min(0,p.streak)-1;
      if((!p.slow&&p.streak>=2)||(p.slow&&p.streak<=-5)){
        p.slow=!p.slow;
        enqueue(p,()=>syncTracks(p));
      }
    } catch { /* Stats may disappear when the peer leaves. */ }
    finally {p.checking=false}
  }
  async function syncTracks(p) {
    for(const t of p.pc.getTransceivers()) {
      const kind=t.receiver.track.kind;
      if (t.sender.track!==tracks[kind]) await t.sender.replaceTrack(tracks[kind]);
      if(p.pc.signalingState==='stable' && p.pc.localDescription)await tune(p,t.sender);
    }
  }
  function current(p){return alive && !!callId && peers.get(p.id)===p}
  function enqueue(p,fn) {
    p.chain=p.chain.then(async()=>{if(current(p)) await fn()}).catch(()=>{
      if(current(p)) p.state.textContent='Connection failed · leave and rejoin';
    });
  }
  async function unlockAudio() {
    hear.hidden=true;
    await Promise.all([...peers.values()].map(async p=>{
      if(!p.audio.srcObject) return;
      try{await p.audio.play()}catch{if(current(p)) hear.hidden=false}
    }));
  }
  hear.onclick=unlockAudio;
  function makePeer(member) {
    const id=member.call;
    if(peers.has(id)) return peers.get(id);
    const pc=new RTCPeerConnection({iceServers:ice});
    const tile=document.createElement('div');tile.className='callTile';
    const video=document.createElement('video');video.autoplay=true;video.muted=true;video.playsInline=true;video.hidden=true;
    const audio=document.createElement('audio');audio.autoplay=true;
    const label=document.createElement('span'),state=document.createElement('small');
    label.textContent=member.name;state.textContent='Connecting…';
    const volume=document.createElement('input');volume.type='range';volume.min='0';volume.max='1';volume.step='0.05';volume.value='1';
    volume.setAttribute('aria-label','Call volume for '+member.name);
    volume.oninput=()=>{audio.volume=Number(volume.value)};
    const settings=document.createElement('details'), title=document.createElement('summary');
    title.append(label);settings.append(title,state,volume);
    tile.append(video,settings,audio);tiles.append(tile);
    const p={id,pc,tile,audio,video,label,state,chain:Promise.resolve(),candidateQueue:[],remoteSet:false};
    peers.set(id,p);
    p.slow=false;p.streak=0;
    p.monitor=setInterval(()=>sample(p),2500);
    pc.onsignalingstatechange=()=>{
      if(current(p)&&pc.signalingState==='stable')enqueue(p,()=>syncTracks(p));
    };
    const signal=payload=>current(p)&&send({kind:'call_signal',id:callId,to:id,payload});
    p.signal=signal;
    pc.onicecandidate=e=>{if(e.candidate)signal({type:'candidate',candidate:e.candidate.toJSON()})};
    pc.ontrack=e=>{
      if(!current(p))return;
      const target=e.track.kind==='audio'?audio:video;
      target.srcObject=new MediaStream([e.track]);
      target.play().catch(()=>{if(current(p)&&target===audio)hear.hidden=false});
    };
    pc.onconnectionstatechange=()=>{
      if(!current(p))return;
      state.textContent={connected:'Connected',failed:'No connection · TURN may be needed',disconnected:'Reconnecting…',closed:'Left'}[pc.connectionState]||'Connecting…';
    };
    // One deterministic offerer per pair. All toggles reuse these transceivers.
    if(callId<id) enqueue(p,async()=>{
      pc.addTransceiver('audio',{direction:'sendrecv'});
      pc.addTransceiver('video',{direction:'sendrecv'});
      await syncTracks(p);
      await pc.setLocalDescription(await pc.createOffer());
      signal({type:'offer',sdp:pc.localDescription.sdp});
    });
    return p;
  }
  function updateMembers(people) {
    roster=people;
    if(!callId)return;
    const previousSize=peers.size;
    const callers=people.filter(m=>m.call&&m.call!==callId);
    for(const id of peers.keys())if(!callers.some(m=>m.call===id))drop(id);
    for(const m of callers) {
      const p=makePeer(m);
      p.label.textContent=m.name+(m.mic?'':' · muted');p.label.title=p.label.textContent;
      p.video.hidden=!m.camera;
    }
    if(previousSize!==peers.size)retune();
    status.textContent=callers.length ? '' : 'Waiting for friends to join the call.';
  }
  function handle(msg) {
    if(!alive)return;
    if(msg.kind==='call_joined') {
      if(!pending) {send({kind:'call_leave',id:msg.id});return}
      clearTimeout(timer);pending=false;callId=msg.id;
      refresh();updateMembers(roster);publish();return;
    }
    if(msg.kind==='call_error') {clearTimeout(timer);pending=false;refresh();status.textContent=msg.text;return}
    if(msg.kind!=='call_signal'||msg.to!==callId)return;
    const member=roster.find(m=>m.call===msg.from);
    if(!member)return;
    const p=makePeer(member), d=msg.payload;
    enqueue(p,async()=>{
      if(d.type==='candidate') {
        if(p.remoteSet)await p.pc.addIceCandidate(d.candidate);
        else if(p.candidateQueue.length<128)p.candidateQueue.push(d.candidate);
        return;
      }
      await p.pc.setRemoteDescription({type:d.type,sdp:d.sdp});
      p.remoteSet=true;
      for(const c of p.candidateQueue)await p.pc.addIceCandidate(c);
      p.candidateQueue=[];
      if(d.type==='offer') {
        for(const t of p.pc.getTransceivers())t.direction='sendrecv';
        await syncTracks(p);
        await p.pc.setLocalDescription(await p.pc.createAnswer());
        p.signal({type:'answer',sdp:p.pc.localDescription.sdp});
      }
    });
  }
  async function toggle(kind) {
    if(!callId||acquiring.has(kind))return;
    const existing=tracks[kind];
    if(existing) {
      tracks[kind]=null;existing.stop();
    } else {
      if(!navigator.mediaDevices?.getUserMedia) {status.textContent='Camera and microphone require HTTPS or localhost.';return;}
      const g=generation;
      acquiring.add(kind);refresh();
      try {
        const stream=await navigator.mediaDevices.getUserMedia(kind==='audio'?
          {audio:{channelCount:{ideal:1},echoCancellation:true,noiseSuppression:true},video:false}:
          {audio:false,video:{width:{ideal:320},height:{ideal:240},frameRate:{ideal:12,max:12}}});
        if(!alive||g!==generation||!callId){stream.getTracks().forEach(t=>t.stop());return;}
        const track=stream.getTracks()[0];
        if('contentHint' in track)track.contentHint=kind==='audio'?'speech':'motion';
        tracks[kind]=track;
        track.onended=()=>{
          if(tracks[kind]!==track)return;
          tracks[kind]=null;
          for(const p of peers.values())enqueue(p,()=>syncTracks(p));
          publish();refresh();
        };
      } catch {if(g===generation)status.textContent=kind==='audio'?'Microphone unavailable. You can still listen.':'Camera unavailable. Check permissions.';}
      finally {if(g===generation){acquiring.delete(kind);refresh()}}
      if(g!==generation)return;
    }
    for(const p of peers.values())enqueue(p,()=>syncTracks(p));
    publish();refresh();unlockAudio();
  }
  join.onclick=()=>{
    if(callId){leave();return;}
    if(!window.RTCPeerConnection||!isSecureContext) {status.textContent='Calls require WebRTC and HTTPS (or localhost).';return;}
    if(!send({kind:'call_join'}))return;
    pending=true;refresh();
    timer=setTimeout(()=>{if(pending){pending=false;refresh();status.textContent='Call did not start. Try again.';}},10000);
  };
  mic.onclick=()=>toggle('audio');camera.onclick=()=>toggle('video');
  refresh();
  return {handle,updateMembers,stop(){leave(false);alive=false;join.disabled=true}};
}
