// One Rust socket per watch party. Library lookups stay at the local dashboard.
const config=document.querySelector('meta[data-relay]').dataset
const broker=config.server||location.origin
const formatOf=file=>file.src?file.type:/\.webm$/i.test(file.name)?'video/webm':/\.(mp4|m4v)$/i.test(file.name)?'video/mp4':file.type
let pendingSocket
function rooms(selected){
 if(returnRoom)return returnRoom()
 const invited=entry.has('join')||!!config.guest
 show(invited?'Join the watch party':'Watch together',`<section id="serverMode">
 <input id="nick" aria-label="Your name" placeholder="Your name" maxlength="24">
 <div id="hostZone" hidden>
 <input type="password" id="hostKey" autocomplete="off" placeholder="Private server host key" aria-label="Private server host key" hidden>
 <select id="libraryFilm" aria-label="Movie source"><option value="">Choose a file from this device</option></select>
 <input type="file" accept="video/*" id="movie" aria-label="Movie">
 <select id="mode" aria-label="Movie connection"><option value="direct">Direct · WebRTC</option></select>
 <label id="relayOption"><input type="checkbox" id="callMode">Relay voice and cameras through server</label>
 <p id="notice"></p><button id="create">Create room</button></div>
 <p id="hint">Have an invite?</p>
 <input id="code" placeholder="Paste invite or room code" aria-label="Room code">
 <button id="join">Join room</button><p id="status" role="status"></p></section>`)
 const e=epoch,pick=$('#libraryFilm'),mode=$('#mode'),status=$('#status')
 $('#hostZone').hidden=invited
 $('#hostKey').hidden=!broker.startsWith('https:')
 $('#code').value=entry.get('join')||''
 $('#code').hidden=entry.has('join')
 if(config.tunnel&&!invited){
   $('#hint').textContent='Online mode · Copy the verified invite after creating a room. Keep this laptop awake.'
 }
 if(invited){
   modal.classList.add('invited')
   $('#hint').textContent=config.guest?'Join only people you trust. Your camera and mic start off. The tunnel provider can see relayed traffic.':'Join only people you trust. Your camera and mic start off.'
   $('#nick').focus()
 }
 for(const f of films)pick.add(new Option(f.title,f.id,false,f===selected))
 pick.hidden=!films.length
 if(config.relay==='1'){mode.add(new Option('Server stream · MP4 / WebM','relay'));mode.value='relay'}
 $('#relayOption').hidden=config.calls!=='1'
 $('#callMode').checked=config.calls==='1'
 pick.onchange=()=>$('#movie').hidden=!!pick.value
 pick.onchange()
 mode.onchange=()=>$('#notice').textContent=mode.value==='relay'?
 (config.tunnel?'The tunnel carries the movie. Guests can save it. If playback buffers, try Direct in a new room.':'The server forwards this movie to your guests. They can save a copy. Keep this tab open.'):
 'Press play to send live video directly. Peers may see network addresses. Some networks require TURN.'
 mode.onchange()
 async function enter(host){
  const code=$('#code').value.trim().split('#join=').pop()
  const name=$('#nick').value.trim()||(host?'Stark':'Guest')
  const relay=host&&mode.value==='relay',calls=host&&$('#callMode').checked
  const film=host&&films.find(f=>f.id===pick.value)
  let file=host&&$('#movie').files[0]
  if(!host&&!/^[0-9a-f]{32}$/.test(code)){status.textContent='Paste the complete room invitation.';return}
  if(host&&!film&&!file){status.textContent='Choose a movie first.';return}
  $('#create').disabled=$('#join').disabled=true
  status.textContent='Connecting…'
  let audio
  function fail(text){
    audio?.close().catch(()=>{})
    if(e!==epoch)return
    status.textContent=text
    $('#create').disabled=$('#join').disabled=false
  }
  try{
   if(host&&!relay&&!HTMLVideoElement.prototype.captureStream&&!HTMLVideoElement.prototype.mozCaptureStream){
     audio=new AudioContext();await audio.resume()
   }
   if(film){
     const {src}=await api('solo',{admin,item:film.id})
     file={src,name:film.title}
     if(relay){
       const r=await fetch(src,{headers:{Range:'bytes=0-0'}})
       const size=Number(r.headers.get('Content-Range')?.split('/')[1])
       file.type=r.headers.get('Content-Type')?.split(';')[0]
       await r.body?.cancel()
       if(r.status!==206||!Number.isSafeInteger(size)||!size)throw Error('Try direct mode or Prepare MP4 in movie details.')
       file.size=size
     }
   }
   if(e!==epoch){audio?.close();return}
   const hostKey=$('#hostKey').value
   const ws=pendingSocket=new WebSocket(broker.replace(/^http/,'ws')+'/ws')
   const timeout=setTimeout(()=>ws.close(),12000)
   ws.onopen=()=>ws.send(JSON.stringify(host?{kind:'create',hostKey,name,relay,calls,tracks:!!film&&relay,size:file.size,mime:formatOf(file)}:{kind:'join',code,name}))
   ws.onclose=()=>{clearTimeout(timeout);fail('Could not reach the room server. Check the address and try again.')}
   ws.onmessage=ev=>{
    clearTimeout(timeout)
    const data=JSON.parse(ev.data)
    if(data.kind!=='ready'||e!==epoch){ws.onclose=null;ws.close();fail(data.text||'Unable to join.');return}
    pendingSocket=null
    openSession(ws,data,file,film,audio)
   }
  }catch(err){fail(err.message)}
 }
 $('#create').onclick=()=>enter(true)
 $('#join').onclick=()=>enter(false)
 $('#nick').onkeydown=ev=>{if(invited&&ev.key==='Enter')$('#join').click()}
}
function capture(v,audio){
 if(!audio){
   const stream=(v.captureStream||v.mozCaptureStream).call(v)
   if(!stream.getVideoTracks().length)throw Error('No video track')
   return {stream,stop:()=>stream.getTracks().forEach(t=>t.stop())}
 }
 const canvas=document.createElement('canvas')
 const scale=Math.min(1,1280/v.videoWidth,720/v.videoHeight)
 canvas.width=Math.round(v.videoWidth*scale);canvas.height=Math.round(v.videoHeight*scale)
 const ctx=canvas.getContext('2d',{alpha:false})
 const sink=audio.createMediaStreamDestination(),src=audio.createMediaElementSource(v)
 src.connect(sink);src.connect(audio.destination)
 const draw=()=>ctx.drawImage(v,0,0,canvas.width,canvas.height)
 draw()
 const stream=canvas.captureStream(24)
 stream.addTrack(sink.stream.getAudioTracks()[0])
 const drawTimer=setInterval(()=>{if(!v.paused&&v.readyState>=2)draw()},1000/24)
 v.addEventListener('seeked',draw)
 return {stream,stop:()=>{clearInterval(drawTimer);src.disconnect();stream.getTracks().forEach(t=>t.stop())}}
}
function openSession(ws,room,file,film,audio){
 const owner=room.viewer===room.host,relay=room.relay
 const line=m=>m.name+' · '+m.text
 const state={title:owner?file.name:'Watch party',relay:room.calls,people:[],messages:room.history.map(line),reactions:[]}
 let active=true,v,status,render,shared,chain=Promise.resolve(),retry,beat,offerId,nextMovie,callJoin
 let last=performance.now(),nextReaction=0
 const peers=new Map(),waiting=new Set(),signals=new Map(),packets=new Map()
 const send=m=>{
   if(!active||ws.readyState!==1)return false
   ws.send(JSON.stringify(m));return true
 }
 function problem(text){if(!active)return;status.textContent=text;if(!owner)retry.hidden=false}
 function follow(){
   if(owner||!active||v.switchingTrack)return
   if(relay){
     if(!v.readyState)return
     const pos=room.time+(room.paused?0:Math.min(2,(performance.now()-last)/1000)*room.rate)
     if(Math.abs(v.currentTime-pos)>(room.paused?.15:.8))v.currentTime=pos
     v.playbackRate=room.rate
   }else if(!v.srcObject)return
   if(room.paused)v.pause()
   else if(v.paused)v.play().catch(()=>{if(!room.paused)problem('Tap play to start the movie.')})
 }
 function drop(id){
   waiting.delete(id)
   const p=peers.get(id)
   if(p){peers.delete(id);clearTimeout(p.timeout);p.pc.close()}
 }
 function peer(id,session){
   drop(id)
   const pc=new RTCPeerConnection({iceServers:room.ice})
   const s={pc,session,pending:[],ready:false}
   peers.set(id,s)
   const current=()=>active&&peers.get(id)===s
   const signal=payload=>current()&&send({kind:'signal',to:id,payload:{...payload,session}})
   s.signal=signal
   pc.onicecandidate=e=>{if(e.candidate)signal({type:'candidate',candidate:e.candidate.toJSON()})}
   pc.onconnectionstatechange=()=>{
     if(!current())return
     if(pc.connectionState==='connected'){
       clearTimeout(s.timeout);retry.hidden=true
       status.textContent=owner?'You control the movie. Keep this tab open.':'The host controls playback.'
     }
     if(pc.connectionState==='failed'||pc.connectionState==='disconnected')
       problem(owner?'A viewer lost their video connection.':'Movie connection interrupted. You can still chat.')
   }
   s.timeout=setTimeout(()=>{if(current()&&pc.connectionState!=='connected')problem('Video did not connect. Retry or check the TURN relay. Chat is still open.')},18000)
   if(owner){
     for(const t of shared.stream.getTracks())pc.addTrack(t,shared.stream)
   }else{
     const incoming=new MediaStream()
     v.srcObject=incoming
     pc.ontrack=e=>{
       if(!current())return
       incoming.addTrack(e.track)
       follow()
     }
   }
   return s
 }
 async function offer(id){
   if(relay)return
   if(!shared){waiting.add(id);return}
   const s=peer(id,crypto.randomUUID())
   await s.pc.setLocalDescription(await s.pc.createOffer())
   s.signal({type:'offer',sdp:s.pc.localDescription.sdp})
 }
 async function receive(m){
   if(!active)return
   if(m.kind==='guest'&&owner){await offer(m.id);return}
   if(m.kind==='left'){drop(m.id);return}
   if(m.kind!=='signal')return
   const id=m.from,d=m.payload
   let s=peers.get(id)
   if(d.type==='offer'&&!owner&&id===room.host){
     s=peer(id,d.session)
   }
   if(!s||s.session!==d.session)return
   if(d.type==='candidate'){
     if(!s.ready)s.pending.push(d.candidate)
     else await s.pc.addIceCandidate(d.candidate)
     return
   }
   await s.pc.setRemoteDescription({type:d.type,sdp:d.sdp})
   s.ready=true
   for(const c of s.pending)await s.pc.addIceCandidate(c)
   s.pending=[]
   if(!owner){
     await s.pc.setLocalDescription(await s.pc.createAnswer())
     s.signal({type:'answer',sdp:s.pc.localDescription.sdp})
   }
 }
 function schedule(m){chain=chain.then(()=>receive(m)).catch(()=>problem('Could not connect the video. Try reconnecting.'))}
 async function control(d){
   if(!active)throw Error()
   if(d.action==='join'){
     signals.clear();packets.clear()
     return new Promise((resolve,reject)=>{
       const deadline=setTimeout(()=>{callJoin=null;reject(Error())},8000)
       callJoin=x=>{clearTimeout(deadline);callJoin=null;resolve(x)}
       send({kind:'call_join'})
     })
   }
   if(d.action==='leave'){send({kind:'call_leave',id:d.id});return}
   if(d.action==='signal'){
     send({kind:'call_signal',id:d.id,to:d.to,payload:{type:d.type,sdp:d.sdp}})
     return
   }
   if(d.action==='media'){
     if(ws.bufferedAmount<512000)send({kind:'call_media',id:d.id,audio:d.audio,image:d.image,mic:d.mic,cam:d.cam})
   }else send({kind:'call_state',id:d.id,mic:d.mic,camera:d.cam})
   const list=state.people.filter(p=>p.call&&p.call!==d.id).map(p=>{
     const frame=packets.get(p.call)
     if(frame){packets.delete(p.call);p.camera=frame.cam;p.mic=frame.mic}
     return {id:p.call,name:p.name,mic:p.mic,cam:p.camera,signal:signals.get(p.call),audio:frame?.audio||[],image:frame?.image||''}
   })
   return {peers:list}
 }
 // The broker can only ask for whitelisted tracks on this exact film.
 const chunks=new Map()
 function nextChunk(tag){
   const data=chunks.get(tag)
   if(!data||!active)return
   const chunk=data.blob.slice(data.offset,data.offset+262144)
   ws.send(new Blob([tag,chunk]))
   data.offset+=chunk.size
   clearTimeout(data.expire)
   if(chunk.size)data.expire=setTimeout(()=>chunks.delete(tag),20000)
   else chunks.delete(tag)
 }
 async function track({tag,suffix}){
   if(!owner||!file?.src||!relay||!/^[0-9a-f]{32}$/.test(tag))return
   if(!/^(tracks|captions\/[0-9]{1,6}\.vtt|audio\/[0-9]{1,6}\/[a-f0-9]{32}\/(main\.m3u8|[0-9]{1,7}\.ts))$/.test(suffix))return
   const selected=file
   try{
     const r=await fetch(selected.src+'/'+suffix)
     if(!r.ok)throw Error()
     const blob=await r.blob()
     if(!active||selected!==file)return
     if(blob.size>32*1024*1024||chunks.size>=12)throw Error()
     chunks.set(tag,{blob,offset:0});nextChunk(tag)
   }catch{if(ws.readyState===1)ws.send(new Blob([tag]))}
 }
 async function read({offset,length,tag}){
   if(!file||!relay||!/^([a-f0-9]{32})$/.test(tag)||!Number.isSafeInteger(offset)||offset<0||
      !Number.isSafeInteger(length)||length<1||length>262144||offset+length>file.size)return
   let part
   if(file.src){
     const r=await fetch(file.src,{headers:{Range:'bytes='+offset+'-'+(offset+length-1)}})
     if(r.status!==206||r.headers.get('Content-Range')!=='bytes '+offset+'-'+(offset+length-1)+'/'+file.size){
       await r.body?.cancel();throw Error()
     }
     part=await r.blob()
   }else part=file.slice(offset,offset+length)
   if(active&&part.size===length&&ws.readyState===1)ws.send(new Blob([tag,part]))
 }
 function stop(){
   if(!active)return
   active=false;clearInterval(beat);chunks.clear();if(owner&&config.tunnel)stopInvite?.()
   for(const id of peers.keys())drop(id)
   shared?.stop();audio?.close().catch(()=>{})
   ws.close();v.pause();v.disposeTracks?.();v.srcObject=null;v.removeAttribute("src");v.load()
 }
 function changed(src){
   if(owner&&nextMovie){
     finishPlayback?.();finishPlayback=null
     file=nextMovie;nextMovie=null
     $('#replaceMovie').disabled=false
     $('#file').textContent=file.name
     if(url)URL.revokeObjectURL(url)
     shared?.stop();shared=null
     for(const id of peers.keys())drop(id)
     src=url=URL.createObjectURL(file)
   }
   if(!owner&&!relay){v.srcObject=null;return}
   if(src){
     trackControls(v,src,{library:!owner&&room.tracks,sync:owner?null:follow})
     if(!owner)$('.stage>.callBar')?.after($('.tracks'))
     v.src=src
   }
 }
 function receiveMessage(m){
   if(!active)return
   switch(m.kind){
    case 'track':track(m);return
    case 'track_next':nextChunk(m.tag);return
    case 'read':read(m).catch(()=>problem('Movie read failed. Check the selected file.'));return
    case 'members':
     state.people=m.people.map(p=>({...p,owner:p.host}))
     for(const map of [signals,packets])for(const id of map.keys())if(!state.people.some(p=>p.call===id))map.delete(id)
     break
    case 'chat':state.messages.push(line(m));state.messages=state.messages.slice(-50);break
    case 'reaction':state.reactions=[{...m,id:++nextReaction}];break
    case 'paused':
     if(!owner){Object.assign(room,{paused:m.value,time:m.time,rate:m.rate});last=performance.now();follow()}
     return
    case 'call_joined':callJoin?.({id:m.id,ice:room.ice});return
    case 'call_error':callJoin?.({full:true});return
    case 'call_signal':signals.set(m.from,m.payload);return
    case 'call_media':{
     const old=packets.get(m.from)
     packets.set(m.from,{...m,image:m.image||old?.image,audio:[...(old?.audio||[]),m.audio].filter(Boolean).slice(-5)})
     return
    }
    case 'offer':
     offerId=m.id;$('#prompt').hidden=false
     $('#prompt span').textContent=m.name+' offers a matching-size file. Only accept if you trust them.'
     return
    case 'handoff':
     $('#prompt').hidden=true;$('#reset').hidden=!owner||m.original
     $('#source').textContent='Streaming from '+m.name
     if(!owner)changed(m.url)
     return
    case 'movie_changed':
     room.paused=true;room.time=0;room.tracks=false
     $('#reset').hidden=$('#prompt').hidden=true
     if(!owner)file=null
     changed(m.url);return
    case 'movie_error':nextMovie=null;$('#replaceMovie').disabled=false;problem(m.text);return
    case 'notice':problem(m.text);return
    case 'end':ws.close();return
    default:schedule(m);return
   }
   render(state)
 }
 function start(video,update){
   v=video;render=update;status=$('#status')
   retry=element('button','','Retry movie');retry.hidden=true
   status.after(retry)
   retry.onclick=()=>{retry.hidden=true;if(relay)v.load();else send({kind:'retry'})}
   $('#source').textContent=relay?'Server stream':'Direct WebRTC'
   ws.onmessage=ev=>receiveMessage(JSON.parse(ev.data))
   ws.onclose=()=>{
     if(!active)return
     closeCall?.();stop();status.textContent='Room ended or disconnected. Open a new invite to reconnect.'
   }
   v.addEventListener('error',()=>problem('Playback failed. Check the codec or try another file.'))
   render(state)
   if(owner){
     const replace=element('input');replace.type='file';replace.id='replaceMovie';replace.accept='video/*';replace.hidden=true
     const button=element('button','','Change film')
     const minimize=element('button','','Minimize')
     minimize.id='minimize'
     minimize.onclick=()=>{
       v.pause()
       if(!$('.exitCall').hidden)$('.exitCall').click()
       const row=$('#liveRooms'),line=element('div','liveLine')
       const back=element('button','','Return to room')
       line.append(element('span','liveTitle',$('#file').textContent),back)
       row.replaceChildren(line);row.hidden=false
       returnRoom=back.onclick=()=>{
         returnRoom=null;row.hidden=true;row.replaceChildren()
         modal.showModal()
       }
       modal.close()
       row.scrollIntoView({block:'center'})
     }
     $('#inviteRow').append(button,replace,minimize)
     button.onclick=()=>replace.click()
     replace.onchange=()=>{
       if(audio)return problem('Open another room for this movie in this browser.')
       const f=replace.files[0];if(!f)return
       nextMovie=f;v.pause();replace.disabled=true
       send({kind:'replace_movie',size:f.size,mime:formatOf(f)})
     }
     function clock(e){
       if(active)send({kind:'paused',value:v.paused||v.readyState<3,time:v.currentTime,rate:v.playbackRate,seek:e?.type==='seeked'})
     }
     for(const type of ['play','playing','pause','waiting','seeked','ratechange','ended'])v.addEventListener(type,clock)
     v.addEventListener('playing',()=>{
       if(!relay&&!shared&&active){
         try{shared=capture(v,audio)}catch{problem('Cannot capture this movie. Try server streaming.');return}
         for(const id of waiting)schedule({kind:'guest',id})
         waiting.clear()
       }
     })
     changed(file.src||(url=URL.createObjectURL(file)))
     beat=setInterval(()=>{if(!v.paused)clock()},750)
     status.textContent='You control playback. Keep this tab open.'
   }else{
     v.muted=true
     status.textContent='Host controls playback. Unmute the movie for sound.'
     v.addEventListener('loadedmetadata',follow)
     v.addEventListener('seeked',()=>{if(relay)follow()})
     if(relay)changed(room.url)
     else trackControls(v,'local')
   }
 }
 watch({...room,key:owner,item:film?.id,invite:config.tunnel?'':broker+'/#join='+room.code,control},state,{
   start,stop,send,relay,
   volunteer(f){if(!f)return problem('Choose the same file first.')
     file=f;send({kind:'volunteer',size:f.size,mime:formatOf(f)});status.textContent='Offer sent.'},
   decide(accept){send({kind:'handoff',id:offerId,accept});$('#prompt').hidden=true}
 })
}

// Verify the public WebSocket against this laptop before sharing a room code.
// The probe never contains the room invitation, owner token or library data.
let stopInvite
function monitorInvite(code){
 const field=$('#invite'),button=$('#copy'),note=element('p','','Checking remote connection…')
 note.id='connectionNote'
 note.setAttribute('role','status')
 $('#inviteRow').after(note)
 let stopped=false,timer,ws,previous='',changed=false
 const clear=()=>{
   button.disabled=true;button.textContent='Copy invite';field.value=''
   field.placeholder='Waiting for a verified link…'
 }
 clear()
 stopInvite=()=>{
   stopped=true;clearTimeout(timer);ws?.close();clear()
   note.textContent='Invite closed.';note.dataset.ok='false'
 }
 function verify(url,probe){
   return new Promise((resolve,reject)=>{
     const socket=ws=new WebSocket(url.replace(/^https:/,'wss:')+'/ws')
     const limit=setTimeout(()=>{socket.close();reject(Error())},10000)
     socket.onopen=()=>socket.send(JSON.stringify({kind:'probe'}))
     socket.onmessage=e=>{
       try{
         const data=JSON.parse(e.data)
         if(data.kind==='probe'&&data.value===probe)resolve()
         else reject(Error())
       }catch{reject(Error())}
       socket.close()
     }
     socket.onclose=()=>{clearTimeout(limit);reject(Error())}
   })
 }
 async function check(){
   if(stopped)return
   try{
     const response=await fetch('/guest-status',{cache:'no-store',signal:AbortSignal.timeout(6000)})
     const {url,probe}=await response.json()
     if(stopped)return
     if(!url||!probe)throw Error()
     if(url!==previous)clear()
     await verify(url,probe)
     if(stopped)return
     if(previous&&previous!==url)changed=true
     previous=url
     field.value=url+'/#join='+code
     button.disabled=false
     note.dataset.ok='true'
     note.textContent=changed?'Address changed · Send a fresh invite.':'Online · Guest connection verified. Share this link privately.'
   }catch{
     if(stopped)return
     clear()
     note.dataset.ok='false'
     note.textContent='Waiting for the guest tunnel. Check the terminal for an SSH prompt or connection error. Retrying…'
   }
   timer=setTimeout(check,button.disabled?4000:15000)
 }
 check()
}
