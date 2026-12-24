const $=s=>document.querySelector(s), modal=$('dialog'), panel=$('#panel')
const titles=['Dune: Part Two','The Dark Knight','Fight Club','The Godfather','Oppenheimer','The Fellowship of the Ring','Interstellar']
let saved=[],url,epoch=0,disconnectRoom,roomOwner=null
const leaveDialog=$('#leaveConfirm'),homeNotice=$('#roomNotice')
try{saved=JSON.parse(localStorage.afterhours||'[]')}catch{}
function clean(){
 epoch++
 roomOwner=null
 if(leaveDialog.open)leaveDialog.close()
 disconnectRoom?.();disconnectRoom=undefined
 if($('video')){const old=$('video');old.pause();old.removeAttribute('src');old.load()}
 if(url){URL.revokeObjectURL(url);url=null}
 modal.classList.remove('screening')
 panel.classList.remove("cinema");panel.replaceChildren()
}
modal.onclose=()=>{if(!modal.open)clean()}
function show(title,html){
 clean();$('#heading').textContent=title;panel.innerHTML=html
 filePickers(panel)
 if(!modal.open) modal.showModal()
}
// Keep native inputs for accessibility and file handling, but present a custom surface.
function filePickers(root){
 for(const input of root.querySelectorAll('input[type=file]')){
   if(input.parentElement.classList.contains('filePicker'))continue
   const big=input.id==='movie'||input.id==='soloFile', wrap=document.createElement('span');wrap.className='filePicker'+(big?' dropMovie':'');
   input.before(wrap);wrap.append(input);input.classList.add('fileNative');
   const button=document.createElement('button');button.type='button';button.className='fileBrowse';
   button.innerHTML='<i data-lucide="'+(big?'film':'folder-open')+'"></i><span></span>';
   button.querySelector('span').textContent=big?'Browse movies':'Browse files';
   const info=document.createElement('span');info.className='fileInfo';info.textContent=big?'MP4, M4V or WebM from your device':'No file selected';
   wrap.append(button,info);button.onclick=e=>{e.preventDefault();input.click()};
   input.addEventListener('change',()=>{const f=input.files[0];info.textContent=f?f.name+' · '+(f.size/1048576).toFixed(1)+' MB':'No file selected';button.querySelector('span').textContent=f?'Replace file':big?'Browse movies':'Browse files'});
   if(big){wrap.ondragover=e=>{e.preventDefault();wrap.classList.add('dragging')};wrap.ondragleave=()=>wrap.classList.remove('dragging');wrap.ondrop=e=>{e.preventDefault();wrap.classList.remove('dragging');const f=e.dataTransfer.files[0];if(!f)return;const dt=new DataTransfer();dt.items.add(f);input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))}}
 }
 lucide.createIcons();
}
function hostPlayer(v,remote,action){
 const frame=document.createElement('div');frame.id='hostPlayer';v.before(frame);frame.append(v);v.controls=false;
 const controls=document.createElement('div');controls.className='hostControls';controls.innerHTML='<input class="seek" type="range" min="0" max="1" step="0.01" value="0" aria-label="Seek movie"><div class="playerActions"><button type="button" class="playToggle" aria-label="Play"><i data-lucide="play"></i></button><span class="playerTime">0:00 / 0:00</span><button type="button" class="muteToggle" aria-label="Mute"><i data-lucide="volume-2"></i></button><input class="hostVolume" type="range" min="0" max="1" step="0.01" value="1" aria-label="Volume"><button type="button" class="trackToggle" aria-label="Audio and subtitles" title="Audio and subtitles"><i data-lucide="settings"></i></button><button type="button" class="hostFull" aria-label="Fullscreen"><i data-lucide="maximize"></i></button></div>';frame.append(controls);
 const q=x=>controls.querySelector(x), play=q('.playToggle'), mute=q('.muteToggle'), seek=q('.seek'), vol=q('.hostVolume');
 const icon=(b,n,label)=>{if(b.dataset.icon===n)return;b.dataset.icon=n;b.innerHTML='<i data-lucide="'+n+'"></i>';b.setAttribute('aria-label',label);lucide.createIcons()};
 const fmt=t=>Number.isFinite(t)?Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0'):'0:00';
 function update(){
   const current=remote()||v
   icon(play,current.paused?'play':'pause',current.paused?'Play':'Pause')
   icon(mute,v.muted?'volume-x':'volume-2',v.muted?'Unmute':'Mute')
   seek.disabled=!Number.isFinite(current.duration)||!current.duration
   play.disabled=current.duration===0
   seek.max=seek.disabled?1:current.duration
   if(!seek.matches(':active'))seek.value=current.currentTime||0
   vol.value=v.muted?0:v.volume
   q('.playerTime').textContent=fmt(current.currentTime)+' / '+fmt(current.duration)
 }
 frame.refresh=update
 for(const e of ['play','pause','timeupdate','durationchange','volumechange','loadedmetadata','emptied'])v.addEventListener(e,update);
 play.onclick=()=>action('play',(remote()||v).paused)
 v.onclick=play.onclick
 seek.oninput=()=>{if(!remote()&&Number.isFinite(v.duration))v.currentTime=Number(seek.value)}
 seek.onchange=()=>{if(remote())action('seek',Number(seek.value))}
 mute.onclick=()=>v.muted=!v.muted;vol.oninput=()=>{v.volume=Number(vol.value);v.muted=false};
 q('.trackToggle').onclick=()=>{const settings=$('#hostMedia');if(document.fullscreenElement===frame)document.exitFullscreen().catch(()=>{});settings.open=!settings.open};
 q('.hostFull').onclick=async()=>{try{if(document.fullscreenElement===frame)await document.exitFullscreen();else await frame.requestFullscreen()}catch{frame.classList.toggle('hostWide')}};
 update();return frame;
}
function action(el,fn){
 el.onclick=fn
 if(el.tagName!='BUTTON'){
 el.tabIndex=0;el.setAttribute('role','button')
 el.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();fn()}}
 }
}
function cards(node,ids){
 node.replaceChildren()
 for(const id of ids){
 const img=new Image();img.src=id+'.jpg';img.alt=img.title=titles[id]
 action(img,()=>details(id));node.append(img)
 }
 if(!ids.length)node.textContent='No films here yet.'
}
function library(list=false){
 show(list?'My list':'Library','<div><input placeholder="Search films" aria-label="Search films"><button data-action="solo">Open video</button></div><article></article>')
 const input=$('dialog input')
 input.oninput=()=>cards($('dialog article'),(list?saved:titles.map((_,i)=>i)).filter(i=>titles[i].toLowerCase().includes(input.value.toLowerCase())))
 input.oninput();input.focus()
}
function save(i){
 saved=saved.includes(i)?saved.filter(x=>x!==i):[...saved,i]
 try{localStorage.afterhours=JSON.stringify(saved)}catch{}
 $('main button:last-child svg').setAttribute('fill',saved.includes(6)?'white':'none')
}
function details(i){
 show(titles[i],'<p>These posters are a sample catalogue. Choose your own video file to watch.</p><div><button data-action="solo">Play solo</button><button data-action="room">Watch together</button><button id="save"></button></div>')
 $('#save').textContent=saved.includes(i)?'Remove from list':'Save to list'
 $('#save').onclick=()=>{save(i);details(i)}
}

// Room credentials never go into the guest link. Send them only over the same-origin socket.
const entry=new URLSearchParams(location.hash.slice(1))
const canRelay=$('meta[data-relay]').dataset.relay==='1'
const local=location.hostname==='127.0.0.1'
if(entry.has('host'))history.replaceState(null,'',location.pathname)
function play(){
 show('Play solo','<video controls playsinline></video><label for="soloFile">Choose a movie</label><input type="file" id="soloFile" accept="video/*"><p id="status" role="status"></p>')
 const v=$('video')
 v.onerror=()=>{if(v.isConnected)$('#status').textContent='This browser could not play the file. Try an MP4 with H.264 video and AAC audio.'}
 $('#soloFile').onchange=e=>{
   const file=e.target.files[0]
   if(!file)return
   if(url)URL.revokeObjectURL(url)
   v.src=url=URL.createObjectURL(file)
   v.play().catch(()=>{})
 }
}

// A readable container header does not guarantee a playable video track.
// Keep the old source (including its relay URL and WebRTC peers) until the
// sender can decode a frame. No movie bytes leave the device during this check.
async function checkMovie(f,relay){
 const mime=/\.webm$/i.test(f.name)?'video/webm':/\.(mp4|m4v)$/i.test(f.name)?'video/mp4':f.type
 if(!f.size||(relay&&(!['video/mp4','video/webm'].includes(mime)||f.size>100*1024**3)))
   throw Error('Choose an MP4 or WebM up to 100 GiB.')
 const probe=document.createElement('video'),temp=URL.createObjectURL(f)
 probe.preload='auto';probe.muted=true;probe.playsInline=true
 let timer,frame
 try{
   const duration=await new Promise((resolve,reject)=>{
     const fail=()=>reject(Error('This browser cannot read the movie. Try an H.264 MP4 or WebM.'))
     const ready=()=>{
       if(probe.error||!probe.videoWidth||!Number.isFinite(probe.duration)||probe.duration<=0)return fail()
       resolve(probe.duration)
     }
     timer=setTimeout(fail,12000)
     probe.onerror=fail
     probe.onloadedmetadata=()=>{if(!probe.videoWidth)fail()}
     // Some browsers do not present frames on an off-screen element.
     // A decoded frame reported by the playback counters also suffices.
     if(probe.requestVideoFrameCallback)frame=probe.requestVideoFrameCallback(ready)
     probe.onloadeddata=()=>{
       const stats=probe.getVideoPlaybackQuality?.()
       if(frame==null||(stats&&stats.totalVideoFrames>stats.droppedVideoFrames))ready()
     }
     probe.src=temp
   })
   return {mime,duration}
 }finally{
   clearTimeout(timer)
   if(frame!=null)probe.cancelVideoFrameCallback?.(frame)
   probe.onerror=probe.onloadedmetadata=probe.onloadeddata=null
   probe.removeAttribute('src');probe.load();URL.revokeObjectURL(temp)
 }
}

function rooms({file=null,invite=null,rejoin=false,joinCall=false,locked=false}={}){
 if(!accounts.guard({invite,file}))return
 const invited=!!invite && !file
 show(invited?'Join room':'Watch together',
   '<label for="nick">Your name</label><input id="nick" autocomplete="nickname" maxlength="24" placeholder="Name">'+
   '<div id="hostZone" hidden><label for="movie">Choose a movie from your device</label>'+
   '<input type="file" id="movie" accept="video/*">'+
   '<label id="privateLabel"><input type="checkbox" id="privateRoom">Private room</label>'+
   '<label id="passwordSetup" hidden>Room password<input id="createPassword" type="password" placeholder="8–64 characters" autocomplete="new-password" maxlength="64"><small>Share this password separately from the invite.</small></label>'+
   '<select aria-label="Movie connection" id="mode"><option value="direct">WebRTC</option></select>'+
   '<button id="create">Create room</button></div>'+
   '<div id="joinZone" class="bar"><input id="code" aria-label="Room invite" placeholder="Paste invite or code"><button id="join">Join</button></div>'+
   '<label id="passwordPrompt" hidden>Room password<input id="joinPassword" type="password" autocomplete="off" maxlength="64" placeholder="Ask the host for the password"></label>'+
   '<p id="status" role="status"></p><p id="note"></p>')
 try{if(accounts.uid)$('#nick').value=localStorage.getItem('nickname:'+accounts.uid)||''}catch{}
 $('#hostZone').hidden=invited
 $('#code').value=invite||''
 const lock=$('#privateRoom'),setup=$('#passwordSetup'),prompt=$('#passwordPrompt')
 const chosen=$('#createPassword'),answer=$('#joinPassword')
 lock.onchange=()=>{
   setup.hidden=!lock.checked
   if(lock.checked)chosen.focus()
   else chosen.value=''
 }
 prompt.hidden=!locked
 $('#code').oninput=()=>{prompt.hidden=true;answer.value=''}
 answer.onkeydown=e=>{if(e.key==='Enter')$('#join').click()}
 if(file){const dt=new DataTransfer();dt.items.add(file);$('#movie').files=dt.files;$('#movie').dispatchEvent(new Event('change',{bubbles:true}));}
 const mode=$('#mode')
 if(canRelay)mode.add(new Option('Server stream','relay',true,true))
 mode.hidden=!canRelay
 mode.onchange=()=>$('#note').textContent=mode.value==='relay'?
   'The server forwards parts of the selected file to your viewers. They can save a copy. Share only with trusted friends and keep this tab open.':
   'Share only movies you have permission to stream. Keep this tab open. Your browser may connect directly to viewers.'
 mode.onchange()
 if(invited)$('#note').textContent='Only join a host you trust. Your browser may connect directly to their device.'
 const status=$('#status'),e=epoch
 async function enter(owner){
   const relay=owner&&mode.value==='relay'
   const protect=owner&&lock.checked
   const password=owner?(protect?chosen.value:''):(prompt.hidden?'':answer.value)
   if(protect&&Array.from(password.trim()).length<8){
     status.textContent='Choose a password with at least 8 characters.';chosen.focus();return
   }
   if(!owner&&!prompt.hidden&&!password){answer.focus();return}
   if(owner&&!relay&&!window.RTCPeerConnection){status.textContent='Open in a browser with WebRTC support.';return}
   let code=$('#code').value.trim().split('#join=').pop().trim()
   const name=$('#nick').value.trim()||(owner?'Host':'Guest')
   const file=owner?$('#movie').files[0]:null
   if(owner&&!file){status.textContent='Choose your video first.';return}
   if(!owner&&!/^[a-f0-9]{32}$/.test(code)){status.textContent='Paste the full guest invite.';return}
   const buttons=[$('#join'),$('#create'),lock,chosen,answer,$('#code')]
   const setBusy=x=>buttons.forEach(b=>b.disabled=x)
   setBusy(true)
   status.textContent='Connecting…'
   // Create the audio context during the click, before Safari requires another gesture.
   let audio=null
   if(owner&&!relay&&!HTMLVideoElement.prototype.captureStream&&!HTMLVideoElement.prototype.mozCaptureStream){
     try{audio=new (window.AudioContext||window.webkitAudioContext)();audio.resume().catch(()=>{})}
     catch{setBusy(false);status.textContent='Try hosting in Chrome on a computer.';return}
   }
   let token,mime,duration
   try{
     if(owner){
       status.textContent='Checking movie…'
       ;({mime,duration}=await checkMovie(file,relay))
       if(e!==epoch||file!==$('#movie')?.files[0]||mode.value!==(relay?'relay':'direct')){
         audio?.close();setBusy(false);status.textContent='Selection changed. Press Create room to continue.';return
       }
       status.textContent='Connecting…'
     }
     token=await accounts.token()
   }catch(err){audio?.close();status.textContent=err.message;setBusy(false);return}
   if(e!==epoch){audio?.close();return}
   let ws
   try{ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws')}
   catch{setBusy(false);audio?.close();status.textContent='Open this page through the AfterHours server.';return}
   const cancel=()=>{clearTimeout(timeout);ws.onmessage=ws.onclose=null;ws.close();audio?.close().catch(()=>{})}
   const fail=text=>{
     cancel()
     if(e===epoch){disconnectRoom=null;status.textContent=text;setBusy(false)}
   }
   const timeout=setTimeout(()=>fail('Connection timed out. Try again.'),12000)
   disconnectRoom=cancel
   let opened=false
   ws.onclose=()=>{
     if(opened){fail('The room server disconnected before creating the room. Check server logs.');return}
     fail('WebSocket connection failed. Checking server configuration…')
     fetch('/connection-info',{cache:'no-store',signal:AbortSignal.timeout(5000)}).then(r=>{
       if(!r.ok)throw Error('HTTP '+r.status)
       return r.json()
     }).then(info=>{
       if(e!==epoch||disconnectRoom!==null)return
       status.textContent=info.origin!==location.origin
         ? 'Server origin mismatch. Open '+info.origin+' or correct PUBLIC_ORIGIN.'
         : 'Server is reachable, but WebSocket upgrade failed. Check the hosting proxy and WebSocket support.'
     }).catch(()=>{if(e===epoch&&disconnectRoom===null)status.textContent='Room server unavailable or outdated. Check /connection-info and hosting logs.'})
   }
   ws.onopen=()=>{opened=true;ws.send(JSON.stringify(owner?{kind:'create',name,relay,size:file.size,mime,duration,token,private:protect,password}:{kind:'join',code,name,token,password}))}
   ws.onmessage=ev=>{
     if(e!==epoch)return
     const data=JSON.parse(ev.data)
     if(data.kind==='error'){
       fail(data.text)
       if(!owner&&data.passwordRequired){
         prompt.hidden=false;answer.focus();answer.select()
       }
       return
     }
     if(data.kind!=='ready')return
     clearTimeout(timeout)
     ws.onopen=null;chosen.value=answer.value=''
     disconnectRoom=null
     entry.delete('join')
     if(location.hash.startsWith('#join='))history.replaceState(null,'',location.pathname+location.search)
     try{if(accounts.uid)localStorage.setItem('nickname:'+accounts.uid,name)}catch{}
     watch(ws,data,file,audio,name)
     if(rejoin&&joinCall)$('#callJoin').click()
   }
 }
 $('#create').onclick=()=>enter(true)
 $('#join').onclick=()=>enter(false)
 if(locked)answer.focus()
 else if(rejoin)enter(false)
 $('#code').onkeydown=ev=>{if(ev.key==='Enter')$('#join').click()}
}

// Use the browser's media tracks when possible. The fallback captures only this player.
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
 const sink=audio.createMediaStreamDestination()
 const src=v.movieAudio??=audio.createMediaElementSource(v)
 src.connect(sink);if(!v.audioConnected){src.connect(audio.destination);v.audioConnected=true}
 const draw=()=>ctx.drawImage(v,0,0,canvas.width,canvas.height)
 draw()
 const stream=canvas.captureStream(24)
 stream.addTrack(sink.stream.getAudioTracks()[0])
 const drawTimer=setInterval(()=>{if(!v.paused&&v.readyState>=2)draw()},1000/24)
 v.addEventListener('seeked',draw)
 return {stream,stop:()=>{clearInterval(drawTimer);v.removeEventListener('seeked',draw);src.disconnect(sink);stream.getTracks().forEach(t=>t.stop())}}
}

// Keep the room open during short outages. Only one handshake can own the UI.
function reconnectViewer(endpoint,room,name,prefs){
 const uid=accounts.uid
 let timer,socket,attempt=0,serial=0
 const current=()=>disconnectRoom===cancel&&modal.open
 function release(){
   clearTimeout(timer)
   if(socket){
     socket.onopen=socket.onmessage=socket.onclose=null
     socket.close();socket=null
   }
 }
 function cancel(){
   removeEventListener('online',online)
   release()
 }
 function finish(text){
   if(!current())return
   cancel();disconnectRoom=null
   homeNotice.textContent=text;homeNotice.hidden=false
   modal.close()
 }
 function schedule(){
   release()
   if(!current())return
   if(attempt>=7)return finish('Could not reconnect. Rejoin the room when your connection returns.')
   timer=setTimeout(connect,Math.min(8000,500*2**attempt))
 }
 function online(){
   if(current()&&!socket){clearTimeout(timer);timer=setTimeout(connect,0)}
 }
 async function connect(){
   if(!current())return
   if(!navigator.onLine)return // The online event wakes us up.
   removeEventListener('online',online)
   attempt++
   const id=++serial
   const valid=()=>current()&&id===serial
   function retry(){
     if(!valid())return
     serial++
     addEventListener('online',online)
     schedule()
   }
   timer=setTimeout(retry,10000)
   try{
     const token=await accounts.token()
     if(!valid())return
     if(accounts.uid!==uid)return finish('Account changed. Open the invite again.')
     socket=new WebSocket(endpoint)
     socket.onclose=retry
     socket.onopen=()=>socket.send(JSON.stringify({kind:'join',name,code:room.code,token,resume:room.viewer,ticket:room.ticket}))
     socket.onmessage=event=>{
       if(!valid())return
       const data=JSON.parse(event.data)
       if(data.kind==='error')return finish(data.text)
       if(data.kind!=='ready')return
       const live=socket
       socket=null;cancel();disconnectRoom=null
       watch(live,data,null,null,name,prefs.call)
       $('form input').value=prefs.draft
       const video=$('video')
       video.volume=prefs.volume;video.muted=prefs.muted
       if(prefs.cinema)$('#cinemaToggle').click()
       if(prefs.call)$('#callJoin').click()
     }
   }catch{retry()}
 }
 disconnectRoom=cancel
 addEventListener('online',online)
 schedule()
}

function watch(ws,room,file,audio,name,resumingCall=false){
 const callUser=accounts.uid
 const owner=room.viewer===room.host,relay=room.relay
 let source=room.source,generation=room.generation,duration=room.duration
 const sending=()=>source===room.viewer
 const localClock=()=>owner&&sending()
 const sharedClock=()=>!!source&&source!==room.host
 const seekable=()=>relay||sending()
 show(room.private?'Private room':'Movie night',
   '<div class="bar" id="inviteBar" hidden><input id="invite" aria-label="Guest invite" readonly><button id="copy">Copy invite</button></div>'+
   (owner?'<video playsinline controls></video>':
     '<div id="screen"><video playsinline muted disablepictureinpicture disableremoteplayback tabindex="-1" aria-label="Movie controlled by the host"></video>'+
     '<div class="viewer"><span id="elapsed"></span><button id="sound" type="button">Unmute</button>'+
     '<input id="volume" type="range" min="0" max="1" step="0.01" aria-label="Volume">'+
     '<button id="expand" type="button" aria-label="Fullscreen">Full</button></div></div>')+
   '<div class="meta"><span id="count"></span>'+
   (owner?'<div class="jump"><input id="when" type="text" maxlength="10" inputmode="text" placeholder="mm:ss" aria-label="Timestamp" title="Seconds, mm:ss or h:mm:ss"><button type="button" id="go">Jump</button></div>':'')+'<span id="playback"></span><button id="retry" hidden>Reconnect</button></div>'+
   '<p role="status" id="status"></p>'+
   '<div id="socialBar" class="socialBar"><button type="button" id="readyToggle" aria-pressed="false">Ready</button>'+
   '<button type="button" id="cinemaToggle" aria-pressed="false">Cinema</button>'+
   '<div id="reactions" aria-label="Reactions">'+['😂','❤️','😮','👏','🔥'].map(x=>'<button type="button" aria-label="React '+x+'">'+x+'</button>').join('')+'</div></div>'+
   '<p id="reactionBurst" role="status"></p>'+
   '<details id="viewerList" open><summary>Viewers <span id="readyCount"></span></summary><ul id="members"></ul></details>'+
   '<div id="callsPanel"><div class="callBar"><button type="button" id="callJoin">Join call</button>'+
   '<div id="callControls" hidden><button type="button" id="micToggle">Mic on</button><button type="button" id="camToggle">Camera on</button>'+
   '<button type="button" id="hearCall" hidden>Hear audio</button></div></div>'+
   '<p id="callStatus" role="status"></p><div id="callTiles" hidden><div class="callTile" id="selfTile" hidden><span>You</span></div></div></div>'+
   '<div id="log" class="feed" role="log" aria-live="polite"></div>'+
   '<form><input required maxlength="300" aria-label="Chat message" placeholder="Message the room" autocomplete="off"><button>Send</button></form>'+
   '<p id="note"></p>')
 const v=$('video'),status=$('#status'),retry=$('#retry'),log=$('#log'),playback=$('#playback')
 // Let the browser request movie ranges while the host is paused.
 if(relay)v.preload='auto'
 let syncRate=1
 let nextMovie=null, subtitleUrl=null
 const peers=new Map(),waiting=new Set()
 let shared=null,active=true,chain=Promise.resolve(),paused=room.paused
 const send=m=>{
   if(!active||ws.readyState!==WebSocket.OPEN)return false
   ws.send(JSON.stringify(m));return true
 }
 let beat=null,position=room.time||0
 let receivedAt=performance.now(),rate=room.rate||1,needsGesture=false,playingRequest=false
 function remoteClock(){
   if(localClock())return null
   return {paused,duration,currentTime:Math.min(duration,position+(paused?0:rate*(performance.now()-receivedAt)/1000))}
 }
 function playbackAction(action,value){
   if(!active||!source)return
   if(!localClock()){
     send({kind:'control',action,value,generation})
     return
   }
   if(action==='play'){
     if(value)v.play().catch(()=>{if(active)status.textContent='Tap Play on the host device to start.'})
     else v.pause()
   }else if(action==='speed')v.playbackRate=value
   else if(Number.isFinite(v.duration)){
     const t=action==='skip'?v.currentTime+value:value
     v.currentTime=Math.min(v.duration,Math.max(0,t))
   }
 }
 // Keep the player and chat in separate panes when the phone rotates.
 modal.classList.add('screening')
 const pane=document.createElement('div'), conversation=document.createElement('div')
 pane.id='moviePane'; conversation.id='discussion'
 panel.prepend(pane);panel.append(conversation)
 const primary=owner?hostPlayer(v,remoteClock,playbackAction):$('#screen'), viewers=$('#viewerList'),bar=$('#inviteBar')
 viewers.open=false
 const summary=viewers.querySelector('summary')
 summary.replaceChildren($('#count'),$('#readyCount'))
 const header=document.createElement('div');header.id='roomHeader'
 header.append(viewers,bar)
 pane.append(header,primary,$('.meta'),status)
 if(owner){
   const settings=document.createElement('details');settings.id='hostMedia';
   settings.innerHTML='<summary><i data-lucide="settings-2"></i> Movie settings <i data-lucide="chevron-down"></i></summary><div><label>Change movie <input id="replaceMovie" type="file" accept="video/*"></label></div><div><label>Audio track <select id="audioTrack"><option>Default</option></select></label><label>Subtitles <select id="subtitleTrack"><option value="off">Off</option></select></label></div><div><label>Load SRT / VTT <input id="subtitleFile" type="file" accept=".srt,.vtt"></label></div><p id="mediaNote">External subtitles are local to the host; server-stream guests receive the original movie file.</p>';
   const speed=document.createElement('div')
   speed.innerHTML='<label>Playback speed<select id="hostSpeed">'+[0.5,0.75,1,1.25,1.5,2].map(n=>'<option value="'+n+'">'+n+'×</option>').join('')+'</select></label>'
   settings.querySelector('#mediaNote').before(speed)
   pane.append(settings);filePickers(settings)
   $('#hostSpeed').value='1'
   $('#hostSpeed').onchange=e=>playbackAction('speed',Number(e.target.value))
 }
 const toolbar=$('.meta')
 toolbar.append($('#readyToggle'),$('#cinemaToggle'))
 const tools=roomControls({room,owner,send,playbackAction,offerMovie,
   state:()=>({source,generation,paused,rate,duration,currentTime:relay?v.currentTime:position})})
 const chatBar=$('.socialBar')
 chatBar.prepend(Object.assign(document.createElement('strong'),{textContent:'Chat'}))
 conversation.append($('#callsPanel'),chatBar,$('#reactionBurst'),log,$('form'),$('#note'))
 const hintText=()=>{status.hidden=['The host controls playback.','You control playback. Keep this tab open.','You control the movie. Keep this tab open.','Share your invite, then press play when everyone is ready.'].includes(status.textContent)}
 const hints=new MutationObserver(hintText)
 hints.observe(status,{childList:true})
 $('#invite').hidden=true
 $('#copy').textContent='Invite'
 $('#copy').title='Copy invite link'
 $('#cinemaToggle').title='Hide chat and enlarge the movie'
 const calls=createRoomCalls({send,ice:room.ice,root:$('#callsPanel')})
 const readyToggle=$('#readyToggle'), cinemaToggle=$('#cinemaToggle')
 let isReady=false,reactionTimer=null
 readyToggle.onclick=()=>send({kind:'viewer_ready',value:!isReady})
 cinemaToggle.onclick=()=>{
   viewers.open=false
   const on=panel.classList.toggle('cinema')
   cinemaToggle.setAttribute('aria-pressed',String(on));cinemaToggle.textContent=on?'Show chat':'Cinema'
 }
 const reactionBurst=$('#reactionBurst')
 pane.append(reactionBurst)
 // Resize the open room when a software keyboard shrinks the usable viewport.
 const viewport=window.visualViewport
 function resizeRoom(){
   if(!viewport||viewport.scale!==1)return
   modal.style.setProperty('--usable',viewport.height+'px')
   modal.classList.toggle('typing',innerHeight-viewport.height>120)
 }
 viewport?.addEventListener('resize',resizeRoom)
 resizeRoom()
 $('#reactions').querySelectorAll('button').forEach(button=>button.onclick=()=>send({kind:'reaction',emoji:button.textContent}))
 let previousMembers=null
 function renderMembers(people){
   const next=new Map(people.map(m=>[m.id,m.name]))
   // The first roster is a snapshot. Ready and call changes keep the same IDs.
   if(previousMembers){
     for(const [id,name] of previousMembers)if(!next.has(id))presence(name,false)
     for(const [id,name] of next)if(!previousMembers.has(id))presence(name,true)
   }
   previousMembers=next
   const list=$('#members')
   list.replaceChildren()
   tools.roster(people)
   let ready=0
   for(const member of people){
     const li=document.createElement('li'),name=document.createElement('span'),badge=document.createElement('span')
     name.textContent=member.name+(member.host?' · host':'')+(member.id===room.viewer?' · you':'')
     if(member.ready)ready++
     badge.textContent=member.ready?'Ready':'Not ready';badge.className=member.ready?'isReady':'notReady'
     tools.row(member,li,name,badge);list.append(li)
   }
   tools.footer(list)
   isReady=!!people.find(m=>m.id===room.viewer)?.ready
   readyToggle.setAttribute('aria-pressed',String(isReady));readyToggle.textContent=isReady?'Ready ✓':'Ready'
   $('#readyCount').textContent=ready+'/'+people.length+' ready'
   calls.updateMembers(people)
 }
 const note=$('#note')
 if(local)note.textContent='Local preview · This laptop only.'
 else if(!relay&&!room.ice.some(s=>Array.isArray(s.urls)))note.textContent='Direct connections only. Some networks may require a TURN relay.'
 const count=n=>$('#count').textContent=n+' in the room'
 const clock=(event)=>{
   if(!active)return
   if(localClock()){
     if(nextMovie)return;
     rate=v.playbackRate
     paused=v.paused||v.ended||v.readyState<3
     send({kind:'paused',generation,value:paused,time:v.currentTime,rate:v.playbackRate,seek:event?.type==='seeked'})
   }
   if(owner){
     if(document.activeElement!==$('#hostSpeed'))$('#hostSpeed').value=String(rate)
     if(!localClock())primary.refresh()
   }
   tools.sync()
   showMediaState()
 }
 const gifs=chatGifs($('form'),send,log)
 function line(m){
   const p=document.createElement('p'),who=document.createElement('strong'),text=document.createElement('span')
   who.textContent=m.name+(m.host&&m.name!=='Host'?' · host':'')
   text.className='message'
   if(m.gif)gifs.render(text,m.gif)
   else text.textContent=m.text
   if(m.host)p.className='hostMessage'
   p.append(who,text);appendLine(p)
 }
 function presence(name,joined){
   const p=document.createElement('p')
   p.className=joined?'roomJoin':'roomLeave'
   p.textContent=name+(joined?' joined the room':' left the room')
   appendLine(p)
 }
 function appendLine(p){
   log.append(p)
   while(log.childElementCount>50)log.firstChild.remove()
   log.scrollTop=log.scrollHeight
 }
 function drop(id){
   waiting.delete(id)
   const p=peers.get(id)
   if(p){peers.delete(id);clearTimeout(p.timeout);p.pc.close()}
 }
 function stop(){
   if(!active)return
   viewport?.removeEventListener('resize',resizeRoom)
   modal.style.removeProperty('--usable');modal.classList.remove('typing')
   resetRecovery();hints.disconnect();status.hidden=false;active=false;resume.remove();mediaState.remove();clearInterval(beat);clearTimeout(reactionTimer);gifs.stop();tools.stop();calls.stop();panel.classList.remove('cinema');releaseViewer()
   for(const id of peers.keys())drop(id)
   ws.onclose=ws.onmessage=null
   ws.close()
   shared?.stop()
   if(subtitleUrl)URL.revokeObjectURL(subtitleUrl)
   audio?.close().catch(()=>{})
   v.pause();v.srcObject=null
   if(url){URL.revokeObjectURL(url);url=null}
   v.removeAttribute('src');v.load();file=nextMovie=null
 }
 disconnectRoom=stop
 roomOwner=owner
 homeNotice.hidden=true
 function ended(text){
   if(!active)return
   stop();status.textContent=text;retry.hidden=true
   viewers.open=false;$('#members').replaceChildren();$('#readyCount').textContent='';$('#count').textContent='Room closed'
   playback.textContent=''
   $('form input').disabled=$('form button').disabled=true
   $('#inviteBar').hidden=true;readyToggle.disabled=true;$('#reactions').querySelectorAll('button').forEach(b=>b.disabled=true)
 }
 function problem(text){
   if(!active)return
   status.textContent=text
   if(!sending()&&source)retry.hidden=false
   showMediaState()
 }
 function peer(id,session){
   drop(id)
   const pc=new RTCPeerConnection({iceServers:room.ice})
   const s={pc,session,pending:[],ready:false}
   peers.set(id,s)
   const current=()=>active&&peers.get(id)===s
   const signal=payload=>current()&&send({kind:'signal',generation,to:id,payload:{...payload,session}})
   s.signal=signal
   pc.onicecandidate=e=>{if(e.candidate)signal({type:'candidate',candidate:e.candidate.toJSON()})}
   pc.onconnectionstatechange=()=>{
     if(!current())return
     if(pc.connectionState==='connected'){
       clearTimeout(s.timeout);retry.hidden=true;showMediaState()
       status.textContent=owner?'You control the movie. Keep this tab open.':'The host controls playback.'
     }
     if(pc.connectionState==='failed'||pc.connectionState==='disconnected')
       problem(owner?'A viewer lost their video connection.':'Movie connection interrupted. You can still chat.')
   }
   s.timeout=setTimeout(()=>{if(current()&&pc.connectionState!=='connected')problem('Video did not connect. Retry or check the TURN relay. Chat is still open.')},18000)
   if(sending()){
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
   if(m.kind==='guest'&&sending()){await offer(m.id);return}
   if(m.kind==='left'){drop(m.id);return}
   if(m.kind!=='signal')return
   const id=m.from,d=m.payload
   let s=peers.get(id)
   if(d.type==='offer'&&!sending()&&id===source){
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
   if(!sending()){
     await s.pc.setLocalDescription(await s.pc.createAnswer())
     s.signal({type:'answer',sdp:s.pc.localDescription.sdp})
   }
 }
 function schedule(m){
   const current=generation
   chain=chain.then(()=>{if(current===generation)return receive(m)}).catch(()=>{
     if(current===generation)problem('Could not connect the video. Try reconnecting.')
   })
 }
 function startCapture(){
   if(!active||!sending()||relay||shared)return
   try{shared=capture(v,audio)}
   catch{
     v.pause()
     if(!owner)send({kind:'stop_sharing',generation})
     tools.announce('Could not stream this file. Try server streaming or a compatible MP4.')
     return
   }
   for(const id of waiting)schedule({kind:'guest',id})
   waiting.clear()
 }
 function changeMovie(m){
   tools.changed()
   generation=m.generation;source=m.source;duration=m.duration;room.url=m.url
   paused=true;position=0;rate=1;receivedAt=performance.now();needsGesture=false
   resetRecovery()
   for(const id of peers.keys())drop(id)
   waiting.clear();shared?.stop();shared=null;chain=Promise.resolve()
   v.pause();v.srcObject=null;v.removeAttribute('src')
   if(url){URL.revokeObjectURL(url);url=null}
   file=sending()?nextMovie:null;nextMovie=null
   if(owner){
     clearTracks()
     $('#replaceMovie').disabled=false
     showCurrentFile()
     $('#hostMedia').open=!source
     $('#mediaNote').textContent=sharedClock()?'A guest is streaming. Choose a movie here to take over.':'External subtitles are local to this device.'
   }
   syncRate=1;v.playbackRate=1
   if(file)v.src=url=URL.createObjectURL(file)
   else if(relay&&m.url)v.src=m.url
   v.load()
   if(!source){
     status.textContent=owner?'Sharing stopped. Choose a movie to continue.':'Sharing stopped. Waiting for a movie.'
   }else{
     const who=previousMembers?.get(source)||'A participant'
     tools.announce(sending()?'Your movie is ready. Keep this tab open.':who+' selected a movie.')
     status.textContent=owner?'New movie selected. Press play when ready.':'The host controls playback.'
   }
   clock()
 }
 async function offerMovie(f,valid=()=>true){
   if(nextMovie)throw Error('A movie change is already pending.')
   if(!relay&&!owner&&!HTMLVideoElement.prototype.captureStream&&!HTMLVideoElement.prototype.mozCaptureStream)
     throw Error('Use a browser with video capture or a server stream room.')
   const version=generation
   const checked=await checkMovie(f,relay)
   if(!active||!valid()||version!==generation||nextMovie)throw Error('Choose the file again.')
   nextMovie=f
   if(!send({kind:'replace_movie',generation,size:f.size,...checked})){
     nextMovie=null;throw Error('Could not reach the room.')
   }
 }
 ws.onmessage=ev=>{
   if(!active)return
   const m=JSON.parse(ev.data)
   if(m.kind!=='movie_changed'&&m.generation!=null&&m.generation!==generation)return
   if(m.kind==='read'&&sending()&&relay&&file){
     const {tag,offset,length}=m
     if(typeof tag==='string'&&/^[0-9a-f]{32}$/.test(tag)&&Number.isSafeInteger(offset)&&offset>=0&&
        Number.isSafeInteger(length)&&length>0&&length<=262144&&offset+length<=file.size){
       ws.send(new Blob([tag,file.slice(offset,offset+length)]))
     }
   }
   else if(m.kind==='movie_error'){
     nextMovie=null
     if(owner){$('#replaceMovie').disabled=false;showCurrentFile()}
     tools.announce(m.text)
   }
   else if(m.kind==='movie_changed')changeMovie(m)
   else if(m.kind==='request_wait'){
     const ask=$('.askControl')
     if(ask)ask.disabled=false
     viewers.open=false
     tools.announce('Wait 30 seconds between control requests.')
   }
   else if(m.kind==='control'&&localClock())playbackAction(m.action,m.value)
   else if(m.kind==='superseded')ended('This room was opened on another device.')
   else if(m.kind==='removed'){
     stop();modal.close()
     homeNotice.textContent='You were removed from the room.'
     homeNotice.hidden=false
   }
   else if(m.kind==='chat')line(m)
   else if(m.kind==='count')count(m.n)
   else if(m.kind==='members')renderMembers(m.people)
   else if(m.kind==='reaction'){
     reactionBurst.textContent=m.name+' '+m.emoji
     clearTimeout(reactionTimer);reactionTimer=setTimeout(()=>reactionBurst.textContent='',3000)
   }
   else if(m.kind.startsWith('call_')){
     calls.handle(m)
     if(m.kind==='call_joined'&&!$('#callControls').hidden){
       if(!resumingCall)accounts.recordCall(callUser,previousMembers?.get(room.host)||'Host',owner,room.private)
       resumingCall=false
     }else if(m.kind==='call_error')resumingCall=false
   }
   else if(m.kind==='end'){
     presence(previousMembers?.get(room.host)||'Host',false)
     stop()
     history.replaceState(null,'',location.pathname+location.search)
     homeNotice.textContent='The host has ended the watch party.'
     homeNotice.hidden=false
     if(leaveDialog.open)leaveDialog.close()
     modal.close()
   }
   else if(m.kind==='paused'){if(!localClock()&&source){const changed=paused!==m.value
     paused=m.value;position=m.time;rate=m.rate||1;receivedAt=performance.now()
     if(paused)needsGesture=false
     clock();follow(changed||m.seek);if(!owner&&!relay)$('#elapsed').textContent=stamp(m.time)}}
   else schedule(m)
 }
 ws.onclose=()=>{
   if(owner)return ended('Disconnected. Close this window and create a fresh room.')
   const prefs={draft:$('form input').value,volume:v.volume,muted:v.muted,
     cinema:panel.classList.contains('cinema'),call:!$('#callControls').hidden}
   stop()
   viewers.open=false
   status.textContent='Reconnecting to the room…'
   playback.textContent='Reconnecting…'
   panel.querySelectorAll('button,input,select').forEach(el=>el.disabled=true)
   reconnectViewer(ws.url,room,name,prefs)
 }
 $('form').onsubmit=ev=>{
   ev.preventDefault()
   const input=$('form input')
   if(input.value.trim()&&send({kind:'chat',text:input.value.trim()}))input.value=''
 }
 retry.onclick=()=>{
   retry.hidden=true
   status.textContent='Reconnecting the movie…'
   if(relay){resetRecovery();reloadMovie();return}
   drop(source)
   send({kind:'retry',generation})
 }
 // Presentation controls remain local, including for the person sharing.
 let releaseViewer=()=>{}
 // A direct receiver has no preview until playback starts. Show this in
 // the player, including in fullscreen, without covering playback controls.
 const mediaState=document.createElement('span')
 mediaState.id='mediaState'
 mediaState.setAttribute('role','status')
 const resume=document.createElement('button')
 resume.id='resumeMovie'
 resume.type='button'
 resume.hidden=true
 resume.setAttribute('aria-label','Resume playback')
 resume.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M6 3 L21 12 L6 21 Z"/></svg>'
 resume.onclick=()=>{
   if(!active||!needsGesture||paused)return
   needsGesture=false
   showMediaState()
   follow(true)
 }
 primary.append(mediaState,resume)
 function showMediaState(){
   if(!active)return
   const waiting=!!source&&v.readyState<2
   const blocked=needsGesture&&v.paused&&!paused&&source&&!v.error&&retry.hidden
   resume.hidden=!blocked
   let text=''
   if(!source)text='Waiting for a movie'
   else if(v.error||!retry.hidden)text=retry.hidden&&retryTimer?'Reconnecting…':'Movie unavailable'
   else if(waiting&&!blocked){
     if(!seekable()&&paused)text=owner?'Press Play to start the movie':'Waiting for the host to press Play'
     else text=retryTimer?'Reconnecting…':'Loading movie…'
   }
   if(mediaState.textContent!==text)mediaState.textContent=text
   playback.textContent=!source?'No movie':v.error||!retry.hidden?'Unavailable':paused||blocked?'Paused':
     waiting?'Loading':owner?'Playing':'Live'
 }
 v.addEventListener('playing',()=>{if(!v.paused)needsGesture=false})
 for(const event of ['emptied','loadeddata','waiting','playing','canplay','error'])
   v.addEventListener(event,showMediaState)
 // The host also receives a relay stream when a guest shares a movie.
 let attempts=0,retryTimer,stallTimer,stableTimer,sourceEpoch=0,seekAfterBuffer=false
 function resetRecovery(){
   clearTimeout(retryTimer);retryTimer=null;cancelStall();clearTimeout(stableTimer)
   attempts=0;retry.hidden=true;seekAfterBuffer=false;sourceEpoch++;playingRequest=false
 }
 function reloadMovie(){
   retryTimer=null
   if(!active||!relay||!source||sending())return
   sourceEpoch++;playingRequest=false;needsGesture=false
   v.load()
   watchStall()
 }
 function cancelStall(){
   clearTimeout(stallTimer);stallTimer=null
 }
 function stalled(){
   return active&&relay&&source&&!sending()&&(!paused||v.seeking)&&!v.error&&!needsGesture&&
     !v.ended&&retry.hidden&&!retryTimer&&v.readyState<3
 }
 function watchStall(){
   if(!stalled()){cancelStall();return}
   // Clock updates may arrive every 750 ms. Never push the deadline forward.
   if(stallTimer!=null)return
   stallTimer=setTimeout(()=>{
     stallTimer=null
     if(stalled())recoverMovie()
   },12000)
 }
 if(relay){
   for(const event of ['waiting','stalled','loadstart','seeking'])v.addEventListener(event,watchStall)
   v.addEventListener('canplay',cancelStall)
   v.addEventListener('playing',()=>{
     cancelStall();clearTimeout(stableTimer)
     if(active&&!sending())stableTimer=setTimeout(()=>{if(!v.error&&v.readyState>=3)attempts=0},4000)
   })
 }
 function recoverMovie(){
   if(!active||!relay||!source||sending()||!retry.hidden||retryTimer)return
   cancelStall();clearTimeout(stableTimer)
   if(v.error?.code===3){
     problem('Could not decode this movie. Ask the host to try an H.264/AAC MP4.')
     return
   }
   if(attempts>=3){
     problem('Movie still unavailable. Reconnect or ask the host to check the stream.')
     return
   }
   status.textContent='Reconnecting the movie…'
   retryTimer=setTimeout(reloadMovie,[500,1500,3500][attempts++])
   showMediaState()
 }
 const stamp=seconds=>{
   const s=Math.floor(Math.max(0,seconds||0)), parts=[Math.floor(s/60)%60,s%60]
   if(s>=3600)parts.unshift(Math.floor(s/3600))
   return parts.map((x,i)=>i===0?String(x):String(x).padStart(2,'0')).join(':')
 }
 const target=()=>Math.min(Number.isFinite(v.duration)?v.duration:Infinity,
   sharedClock()?remoteClock().currentTime:position+(paused?0:rate*Math.min(1.5,(performance.now()-receivedAt)/1000)))
 function follow(force=false){
   if(!active||localClock()||!source||v.error)return
   // A load may already have stalled while the movie was paused. No new
   // waiting event is guaranteed when the room starts playing.
   if(relay)watchStall()
   if(paused&&!v.paused)v.pause()
   if(seekable()){
     if(v.readyState<1)return
     const t=target()
     // A second seek while the decoder is still seeking can leave the
     // element stuck at HAVE_METADATA. Correct to the latest room time once.
     if(v.seeking){
       if(force===true)seekAfterBuffer=true
     }else{
       const immediate=force===true||paused||seekAfterBuffer
       seekAfterBuffer=false
       // Correct small offsets locally without flushing the decoder or moving the room clock.
       const drift=t-v.currentTime,gap=Math.abs(drift)
       const adjust=relay&&!sending()&&!immediate&&v.readyState>=3&&gap>0.15&&gap<=1
       syncRate=adjust?rate*(1+Math.sign(drift)*0.04):rate
       if(v.playbackRate!==syncRate)v.playbackRate=syncRate
       if((immediate||v.readyState>=3)&&gap>(immediate?0.04:1))v.currentTime=t
     }
   }else if(!v.srcObject?.getVideoTracks().length)return
   if(paused||!v.paused||playingRequest||needsGesture||v.error||v.ended)return
   playingRequest=true
   const epoch=sourceEpoch
   async function start(){
     try{await v.play()}
     catch(err){
       if(!active||paused||epoch!==sourceEpoch||v.error||err.name==='AbortError')return
       if(err.name==='NotAllowedError'){
         if(!v.muted){v.muted=true;return start()}
         needsGesture=v.paused;showMediaState()
       }else problem('Could not play this movie. Check your browser’s video support.')
     }
   }
   start().finally(()=>{if(epoch===sourceEpoch)playingRequest=false})
 }
 v.addEventListener('seeked',()=>{
   if(active&&!localClock()&&seekable())follow()
 })
 count(room.n);room.history.forEach(line)
 if(!owner){
   const frame=$('#screen'),audioButton=$('#sound'),volume=$('#volume'),full=$('#expand')
   v.muted=true
   v.controls=false
   const hint=()=>{if(active&&source&&!needsGesture&&retry.hidden)status.textContent='The host controls playback.'}
   function volumeUI(){
     const quiet=v.muted||v.volume===0
     audioButton.textContent=quiet?'Unmute':'Mute'
     volume.value=quiet?'0':String(v.volume)
   }
   function activate(){
     needsGesture=false;showMediaState()
     hint()
     follow()
   }
   frame.onclick=e=>{if(needsGesture&&e.target===frame)activate()}
   audioButton.onclick=()=>{
     if(!v.volume){v.volume=1;v.muted=false}
     else v.muted=!v.muted
     volumeUI();activate()
   }
   volume.oninput=()=>{
     v.volume=Number(volume.value)
     v.muted=volume.value==='0'
     volumeUI();activate()
   }
   v.onvolumechange=volumeUI
   volumeUI()
   // Fullscreen the wrapper, never the native movie controls.
   function sizeUI(){
     const wide=document.fullscreenElement===frame||frame.classList.contains('wide')
     full.setAttribute('aria-label',wide?'Exit fullscreen':'Fullscreen')
     full.title=full.getAttribute('aria-label')
     full.textContent=wide?'Exit':'Full'
   }
   document.addEventListener('fullscreenchange',sizeUI)
   full.onclick=async()=>{
     if(document.fullscreenElement===frame)await document.exitFullscreen()
     else if(frame.classList.contains('wide'))frame.classList.remove('wide')
     else try{await frame.requestFullscreen()}catch{frame.classList.add('wide')}
     sizeUI()
   }
   sizeUI()
   const timestamp=$('#elapsed')
   function displayTime(){
     if(!active)return
     const t=relay&&v.readyState>=1?v.currentTime:target()
     timestamp.textContent=stamp(t)+(relay&&Number.isFinite(v.duration)?' / '+stamp(v.duration):'')
   }
   v.ontimeupdate=displayTime
   displayTime()
   v.oncontextmenu=frame.oncontextmenu=ev=>ev.preventDefault()
   const mediaActions=[]
   if(navigator.mediaSession){
     for(const action of ['play','pause','stop','seekto','seekbackward','seekforward','previoustrack','nexttrack']){
       try{navigator.mediaSession.setActionHandler(action,()=>follow(true));mediaActions.push(action)}catch{}
     }
   }
   releaseViewer=()=>{
     resetRecovery()
     document.removeEventListener('fullscreenchange',sizeUI)
     if(document.fullscreenElement===frame)document.exitFullscreen().catch(()=>{})
     frame.classList.remove('wide')
     for(const action of mediaActions)navigator.mediaSession.setActionHandler(action,null)
     for(const button of frame.querySelectorAll('input,button'))button.disabled=true
   }
   // Browser or headset actions should not leave a viewer on a different frame.
   v.onplay=()=>{if(active&&paused)follow(true)}
   v.onpause=()=>{if(active&&!paused&&!v.ended&&!v.error)follow(true)}
   v.onratechange=()=>{if(active&&v.playbackRate!==(seekable()?syncRate:1))v.playbackRate=seekable()?syncRate:1}
   v.onplaying=()=>{hint();startCapture()}
   v.onerror=()=>{
     if(active&&sending()){
       send({kind:'stop_sharing',generation})
       tools.announce('Could not play the selected file.')
     }else if(relay)recoverMovie()
   }
   v.onloadedmetadata=()=>{displayTime();follow(true)}
   v.oncanplay=()=>follow()
   if(relay){
     v.oncanplay=()=>{hint();follow()}
     if(room.url)v.src=room.url
   }
   if(!source)status.textContent='Waiting for a movie.'
   hint();clock();return
 }
 $('#inviteBar').hidden=false
 const invite=$('#invite'),copy=$('#copy')
 invite.value=location.origin+'/invite#join='+room.code
 copy.onclick=async()=>{
   try{await navigator.clipboard.writeText(invite.value);copy.textContent='Copied'}
   catch{invite.hidden=false;invite.focus();invite.select();copy.textContent='Select link'}
 }
 status.textContent='Share your invite, then press play when everyone is ready.'
 v.onplaying=()=>{
   if(!active)return
   audio?.resume().catch(()=>{})
   if(localClock()){
     if(relay)status.textContent='You control playback. Keep this tab open.'
     startCapture()
   }else if(relay)status.textContent='You control playback. Keep this tab open.'
   clock()
 }
 function clearTracks(){
   const input=$('#subtitleFile')
   input.value=''
   input.dispatchEvent(new Event('change'))
   v.querySelectorAll('track').forEach(t=>t.remove());if(subtitleUrl)URL.revokeObjectURL(subtitleUrl);subtitleUrl=null;
   $('#subtitleTrack').replaceChildren(new Option('Off','off'));$('#audioTrack').replaceChildren(new Option('Default','0'));
 }
 function showCurrentFile(){
   $('#replaceMovie ~ .fileInfo').textContent=file?file.name:'Choose a movie to take over'
 }
 showCurrentFile()
 $('#replaceMovie').onchange=async e=>{
   const input=e.target,f=input.files[0];input.value=''
   if(!f||nextMovie)return
   input.disabled=true
   $('#replaceMovie ~ .fileInfo').textContent='Checking movie…'
   try{await offerMovie(f)}
   catch(err){if(active){input.disabled=false;showCurrentFile();tools.announce(err.message)}}
 }
 function refreshTracks(){
   const a=$('#audioTrack'),t=$('#subtitleTrack');a.replaceChildren();t.replaceChildren(new Option('Off','off'));
   Array.from(v.audioTracks||[]).forEach((x,i)=>a.add(new Option(x.label||x.language||'Track '+(i+1),String(i),false,x.enabled)));
   if(!a.options.length)a.add(new Option('Default (browser managed)','0'));
   Array.from(v.textTracks||[]).forEach((x,i)=>t.add(new Option(x.label||x.language||'Subtitle '+(i+1),String(i),false,x.mode==='showing')));
 }
 v.addEventListener('loadedmetadata',refreshTracks);v.textTracks?.addEventListener('addtrack',refreshTracks);
 $('#audioTrack').onchange=e=>Array.from(v.audioTracks||[]).forEach((t,i)=>t.enabled=String(i)===e.target.value);
 $('#subtitleTrack').onchange=e=>Array.from(v.textTracks||[]).forEach((t,i)=>t.mode=String(i)===e.target.value?'showing':'disabled');
 $('#subtitleFile').onchange=async e=>{
   const f=e.target.files[0],version=generation
   if(!f)return
   if(f.size>2*1024*1024){tools.announce('Choose subtitles under 2 MB.');return}
   let text
   try{text=await f.text()}catch{if(active)tools.announce('Could not read these subtitles.');return}
   if(!active||version!==generation||e.target.files[0]!==f)return
   if(/\.srt$/i.test(f.name))text='WEBVTT\n\n'+text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g,'$1.$2');
   v.querySelectorAll('track[data-external]').forEach(t=>t.remove());if(subtitleUrl)URL.revokeObjectURL(subtitleUrl);
   const track=document.createElement('track');track.kind='subtitles';track.label=f.name;track.dataset.external='1';track.src=subtitleUrl=URL.createObjectURL(new Blob([text],{type:'text/vtt'}));v.append(track);track.track.mode='showing';refreshTracks();
 }
 const when=$('#when')
 function jump(){
   if(!active||!source||!Number.isFinite(localClock()?v.duration:duration))return
   const value=when.value.trim()
   const seconds=value.split(':').reduce((total,part)=>total*60+Number(part),0)
   if(!/^\d{1,6}(?::[0-5]\d){0,2}$/.test(value)||seconds>(localClock()?v.duration:duration)){
     when.setCustomValidity('Enter seconds or a time like 1:05, up to '+stamp(localClock()?v.duration:duration)+'.')
     when.reportValidity()
     return
   }
   when.setCustomValidity('')
   playbackAction('seek',seconds)
   when.value=''
 }
 when.oninput=()=>when.setCustomValidity('')
 when.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();jump()}}
 $('#go').onclick=jump
 v.onseeked=clock;v.onwaiting=clock;v.onratechange=clock
 v.oncanplay=()=>{if(!localClock())follow()}
 v.onloadedmetadata=()=>{if(!localClock())follow(true)}
 beat=setInterval(()=>{
   if(!active)return
   if(localClock()&&!v.paused)clock()
   if(sharedClock()&&!paused)send({kind:'tick',generation})
 },750)
 v.onpause=clock;v.onended=clock
 v.onerror=()=>{
   if(active&&source){
     if(localClock())status.textContent='Cannot play this movie. Choose a compatible video.'
     else if(relay)recoverMovie()
   }
 }
 v.src=url=URL.createObjectURL(file)
 clock()
}
const drop=$('#drop'), homeMovie=$('#homeMovie');
$('#solo').onclick=play;
$('#roomOpen').onclick=()=>rooms();
drop.onclick=()=>{if(accounts.guard({}))homeMovie.click()};
homeMovie.onchange=()=>{const file=homeMovie.files[0];if(file)rooms({file});homeMovie.value=''};
drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')};
drop.ondragleave=()=>drop.classList.remove('over');
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');const file=e.dataTransfer.files[0];if(file)rooms({file})};
const joinHome=()=>{
 const field=$('#homeCode'),invite=field.value.trim().split('#join=').pop().trim()
 if(!/^[a-f0-9]{32}$/.test(invite)){
   field.setCustomValidity('Paste a room link or a 32-character invite code.')
   field.reportValidity()
   return
 }
 rooms({invite})
};
$('#homeCode').oninput=e=>e.target.setCustomValidity('');
$('#homeGo').onclick=joinHome;
$('#homeCode').onkeydown=e=>{if(e.key==='Enter')$('#homeGo').click()};
lucide.createIcons();

function requestClose(){
 if(roomOwner===null){modal.close();return}
 $('#leaveTitle').textContent=roomOwner?'End watch party?':'Leave room?'
 $('#leaveText').textContent=roomOwner?'Leaving will close the room and disconnect everyone.':'Are you sure you want to leave the watch party?'
 $('#confirmLeave').textContent=roomOwner?'End room':'Leave room'
 if(!leaveDialog.open)leaveDialog.showModal()
}
$('#close').onclick=requestClose
modal.addEventListener('cancel',e=>{e.preventDefault();requestClose()})
$('#cancelLeave').onclick=()=>leaveDialog.close()
$('#confirmLeave').onclick=()=>{
 leaveDialog.close()
 history.replaceState(null,'',location.pathname+location.search)
 clean()
 modal.close()
}
panel.addEventListener('click',ev=>{
 const a=ev.target.closest('button')?.dataset.action
 if(a==='solo')play()
 if(a==='room')rooms()
})
accounts.ready.then(callback=>{
 for(const button of [$('#roomOpen'),$('#homeGo'),drop])button.disabled=false
 accounts.resume(callback)
})
