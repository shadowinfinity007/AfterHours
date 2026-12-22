// The server exchanges connection descriptions. Each browser owns its capture devices.
function roomCall(room,movie,relay=false){
  let bridge
  const picture=movie.parentElement, bar=document.createElement('div')
  bar.className='callBar'
  bar.innerHTML=`
    <button class="joinCall">Join voice</button>
    <button hidden class="mic"></button><button hidden class="cam"></button>
    <button hidden class="hideFaces">Hide cameras</button>
    <button hidden class="wide">Call fullscreen</button>
    <button hidden class="exitCall">Leave call</button>
    <button hidden class="selfView">Hide self</button>
    <span role="status"></span><div class="mix" hidden>
      <label class="voiceLevel">Call volume
        <input type="range" aria-label="Call volume" min="0" max="100" step="1" value="30">
        <output></output>
      </label>
    </div>`
  picture.after(bar)
  const [join,mic,cam,hide,wide,exit]=bar.querySelectorAll('button')
  const selfView=bar.querySelector('.selfView')
  const dock=document.createElement('div')
  dock.className='cameraDock'
  dock.setAttribute('role','group')
  dock.setAttribute('aria-label','Room cameras')
  const dialog=movie.closest('dialog'), social=dialog.querySelector('.social')
  const compact=matchMedia('(max-width:900px)')
  function placeDock(){
    const beside=compact.matches||dialog.classList.contains('cinema')||document.fullscreenElement===picture
    const target=beside?picture:social
    if(dock.parentNode===target)return
    if(beside)picture.append(dock)
    else social.prepend(dock)
    // Reparenting can pause media in some browsers.
    for(const v of dock.querySelectorAll('video'))if(v.srcObject)v.play().catch(()=>{})
  }
  const layoutObserver=new MutationObserver(placeDock)
  layoutObserver.observe(dialog,{attributes:true,attributeFilter:['class']})
  compact.addEventListener('change',placeDock)
  placeDock()
  selfView.onclick=()=>{
    if(!preview)return
    preview.classList.toggle('selfOff')
    controls()
  }
  const note=bar.querySelector('span'), mix=bar.querySelector('.mix')
  const devices={audio:null,video:null}, peers=new Map()
  // Apply the listener's master level to each voice, independently of the film.
  const master=mix.querySelector('input'), level=mix.querySelector('output')
  try{
    const saved=localStorage.getItem('afterhours.voicePercent')
    if(saved!==null&&/^([0-9]{1,2}|100)$/.test(saved))master.value=saved
  }catch{}
  function setVoice(p){
    const amount=master.valueAsNumber/100*p.volume.valueAsNumber
    if(p.gain)p.gain.gain.value=amount
    else p.audio.volume=amount
  }
  function applyLevel(){
    level.textContent=master.value+'%'
    master.setAttribute('aria-valuetext',level.textContent)
    for(const p of peers.values())setVoice(p)
  }
  master.oninput=()=>{
    applyLevel()
    try{localStorage.setItem('afterhours.voicePercent',master.value)}catch{}
  }
  applyLevel()
  let session,preview,closed=false,hidden=false,timer,version=0
  const payload=(action,id,extra)=>({action,id,code:room.code,viewer:room.viewer,...extra})
  const send=(action,id,extra)=>api('call',payload(action,id,extra))
  function controls(){
    const active=!!session
    join.hidden=active
    for(const button of [mic,cam,hide,exit])button.hidden=!active
    wide.hidden=!active||!picture.requestFullscreen
    mix.hidden=!active
    mic.textContent=devices.audio?'Mute mic':'Turn mic on'
    cam.textContent=devices.video?'Camera off':'Camera on'
    mic.setAttribute('aria-pressed',!!devices.audio)
    cam.setAttribute('aria-pressed',!!devices.video)
    hide.textContent=hidden?'Show cameras':'Hide cameras'
    dock.hidden=hidden
    selfView.hidden=!active||!devices.video||hidden
    selfView.textContent=preview?.classList.contains('selfOff')?'Show self':'Hide self'
    hide.setAttribute('aria-expanded',String(!hidden))
  }
  function cameraTile(name,local){
    const tile=document.createElement('div')
    tile.className='face'
    tile.innerHTML='<video playsinline autoplay muted></video><span></span>'
    const video=tile.firstChild
    video.muted=true
    if(local)video.style.transform='scaleX(-1)'
    tile.lastChild.textContent=name
    if(local)tile.classList.add('local')
    tile.hidden=true
    dock.append(tile)
    return tile
  }
  function setDevice(kind,track){
    devices[kind]?.stop()
    devices[kind]=track
    if(kind==='audio')bridge?.capture(track)
    if(track)track.onended=()=>{if(devices[kind]===track)setDevice(kind,null)}
    if(kind==='video'&&preview){
      preview.hidden=!track
      preview.firstChild.srcObject=track?new MediaStream([track]):null
    }
    for(const p of peers.values())p.senders[kind]?.replaceTrack(track).catch(()=>{
      if(peers.get(p.id)===p)note.textContent='Device switch failed. Leave and rejoin the call.'
    })
    controls()
  }
  async function toggle(kind,button){
    if(devices[kind])return setDevice(kind,null)
    const before=version
    button.disabled=true
    try{
      const audio={echoCancellation:true,noiseSuppression:true,autoGainControl:true}
      const video={width:{ideal:320},height:{ideal:240},frameRate:{ideal:12,max:15}}
      const stream=await navigator.mediaDevices.getUserMedia(kind==='audio'?{audio}:{video})
      const track=stream.getTracks()[0]
      if(before!==version||!session){track.stop();return}
      setDevice(kind,track)
      note.textContent=''
    }catch{
      if(before===version)note.textContent=(kind==='audio'?'Microphone':'Camera')+' unavailable. Check browser permissions or choose another device.'
    }finally{button.disabled=false}
  }
  mic.onclick=()=>toggle('audio',mic)
  cam.onclick=()=>toggle('video',cam)
  hide.onclick=()=>{hidden=!hidden;controls()}
  wide.onclick=async()=>{
    try{
      if(document.fullscreenElement===picture)await document.exitFullscreen()
      else await picture.requestFullscreen()
    }catch{note.textContent='Call fullscreen is unavailable in this browser.'}
  }
  function fullscreen(){
    placeDock()
    if(document.fullscreenElement===picture){
      picture.append(bar);wide.textContent='Exit fullscreen'
    }else{picture.after(bar);wide.textContent='Call fullscreen'}
  }
  document.addEventListener('fullscreenchange',fullscreen)
  function discard(p){
    peers.delete(p.id)
    p.pc?.close()
    p.gain?.disconnect()
    p.audio.pause();p.audio.srcObject=null
    p.tile.firstChild.srcObject=null
    p.tile.remove();p.row.remove()
    controls()
  }
  function connect(info){
    const pc=relay?null:new RTCPeerConnection({iceServers:session.ice})
    const tile=cameraTile(info.name,false)
    const row=document.createElement('div'), audio=new Audio()
    row.innerHTML='<span></span><input type="range" min="0" max="1" step=".05" value="1"><button hidden>Hear audio</button>'
    const [label,volume,unlock]=row.children
    volume.setAttribute('aria-label',info.name+' volume')
    unlock.onclick=()=>audio.play().then(()=>unlock.hidden=true).catch(()=>unlock.hidden=false)
    mix.append(row)
    const p={id:info.id,pc,tile,row,audio,volume,senders:{},label,started:Date.now()}
    volume.oninput=()=>setVoice(p)
    peers.set(info.id,p)
    if(relay){
      bridge.attach(p,unlock)
      setVoice(p)
      controls()
      return p
    }
    setVoice(p)
    if(session.id<info.id)for(const kind of ['audio','video']){
      const tx=pc.addTransceiver(devices[kind]||kind,{direction:'sendrecv'})
      p.senders[kind]=tx.sender
    }
    pc.ontrack=e=>{
      if(peers.get(p.id)!==p)return
      const media=e.track.kind==='audio'?audio:tile.firstChild
      media.srcObject=new MediaStream([e.track])
      if(media===audio)unlock.onclick()
      else media.play().catch(()=>{})
    }
    controls()
    return p
  }
  async function negotiate(p,signal,id){
    const pc=p.pc
    if(signal)await pc.setRemoteDescription(signal)
    if(signal?.type==='answer')return
    if(signal){
      for(const tx of pc.getTransceivers()){
        const kind=tx.receiver.track.kind
        tx.direction='sendrecv'
        p.senders[kind]=tx.sender
        await tx.sender.replaceTrack(devices[kind])
      }
    }
    await pc.setLocalDescription(signal?await pc.createAnswer():await pc.createOffer())
    // Send one complete SDP per direction, including gathered candidates.
    if(pc.iceGatheringState!=='complete')await new Promise(resolve=>{
      const timeout=setTimeout(done,5000)
      function done(){clearTimeout(timeout);pc.onicegatheringstatechange=null;resolve()}
      pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete')done()}
    })
    p.noRoute=!pc.localDescription.sdp.includes('a=candidate:')
    if(peers.get(p.id)===p)await send('signal',id,{to:p.id,...pc.localDescription.toJSON()})
  }
  function update(list,id){
    for(const p of peers.values())if(!list.some(x=>x.id===p.id))discard(p)
    for(const info of list){
      const p=peers.get(info.id)||connect(info)
      if(relay){
        bridge.receive(p,info)
        continue
      }
      if(!p.offered&&id<info.id){
        p.offered=true
        negotiate(p,null,id).catch(err=>{p.failed=true;console.warn('Call connection failed',err.name)})
      }
      if(info.signal&&!p.received){
        p.received=true
        negotiate(p,info.signal,id).catch(err=>{p.failed=true;console.warn('Call connection failed',err.name)})
      }
      const state=p.pc.connectionState
      const trouble=p.failed||state==='failed'||(state!=='connected'&&Date.now()-p.started>18000)
      p.label.textContent=info.name+' · '+(p.noRoute?'No network route · Check WebRTC':trouble?'No connection — rejoin or check network':state==='connected'?(info.mic?'Live':'Muted'):'Connecting…')
      p.tile.hidden=!info.cam||state!=='connected'
    }
  }
  async function poll(id){
    if(session?.id!==id)return
    try{
      const data=await send('poll',id,{mic:!!devices.audio,cam:!!devices.video,
        received:Array.from(peers.values()).filter(p=>p.received).map(p=>p.id)})
      if(session?.id!==id)return
      update(data.peers,id)
      session.last=Date.now()
    }catch{
      if(session?.id!==id)return
      if(Date.now()-session.last>10000)return leave('Call disconnected. Join again.')
    }
    timer=setTimeout(()=>poll(id),850)
  }
  function release(id){
    fetch('/call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload('leave',id)),keepalive:true}).catch(()=>{})
  }
  function leave(message=''){
    version++
    clearTimeout(timer)
    if(session)release(session.id)
    bridge?.close()
    bridge=null
    session=null
    for(const p of peers.values())discard(p)
    setDevice('audio',null);setDevice('video',null)
    preview?.remove();preview=null;hidden=false
    if(document.fullscreenElement===picture)document.exitFullscreen().catch(()=>{})
    note.textContent=message
    controls()
  }
  exit.onclick=()=>leave()
  join.onclick=async()=>{
    const before=version
    join.disabled=true
    try{
      if(relay){
        bridge=callRelay()
        await bridge.open()
        if(version!==before)return
      }
      const result=await send('join',undefined,{relay})
      if(result.full)return leave('Call full · Four people maximum.')
      if(before!==version){release(result.id);return}
      session={...result,last:Date.now()}
      preview=cameraTile('You',true);preview.hidden=true
      controls()
      if(relay)bridge.run(payload('media',result.id),devices,preview.firstChild,
        list=>update(list,result.id),leave)
      else poll(result.id)
      await toggle('audio',mic)
    }catch{if(!closed)leave('Could not join. Check the room and reload in a current browser.')}
    finally{join.disabled=false}
  }
  function stop(){leave()}
  window.addEventListener('pagehide',stop)
  if(!isSecureContext||!navigator.mediaDevices?.getUserMedia||(relay?!window.AudioWorkletNode:!window.RTCPeerConnection)){
    join.disabled=true
    note.textContent=isSecureContext?'Use a browser with microphone and WebRTC support.':'Open the private HTTPS invite for voice and video.'
  }else if(relay){
    join.textContent='Join voice · Relay'
    const badge=document.createElement('span')
    badge.textContent='Call audio and video pass through the host laptop.'
    bar.insertBefore(badge,note)
    note.textContent='Camera starts off'
  }else note.textContent='Up to 4 · Camera starts off'
  return ()=>{
    closed=true
    layoutObserver.disconnect()
    compact.removeEventListener('change',placeDock)
    window.removeEventListener('pagehide',stop)
    document.removeEventListener('fullscreenchange',fullscreen)
    leave()
  }
}

// Private room transport for networks where browsers cannot reach each other.
function callRelay(){
  const ctx=new AudioContext(), canvas=document.createElement('canvas')
  canvas.width=256;canvas.height=192
  const draw=canvas.getContext('2d')
  let source,node,stopped=false,timer,request,lastImage=0,ack={}
  let pending=[],sum=0,count=0,phase=0
  async function open(){
    await ctx.resume()
    await ctx.audioWorklet.addModule('/mic.js')
  }
  function capture(track){
    source?.disconnect()
    if(node){node.port.onmessage=null;node.disconnect()}
    source=node=null
    pending=[];sum=count=phase=0
    if(!track)return
    source=ctx.createMediaStreamSource(new MediaStream([track]))
    node=new AudioWorkletNode(ctx,'room-mic',{channelCount:1,channelCountMode:'explicit'})
    node.port.onmessage=e=>{
      for(const x of e.data){
        sum+=x;count++;phase+=16000
        if(phase>=ctx.sampleRate){
          phase-=ctx.sampleRate
          pending.push(Math.max(-32767,Math.min(32767,Math.round(sum/count*32767))))
          sum=count=0
        }
      }
      if(pending.length>6400)pending=pending.slice(-6400)
    }
    source.connect(node).connect(ctx.destination)
  }
  function attach(p,unlock){
    p.gain=ctx.createGain()
    p.gain.connect(ctx.destination)
    p.next=0
    unlock.onclick=()=>ctx.resume()
    p.image=document.createElement('img')
    p.image.alt=''
    p.tile.firstChild.replaceWith(p.image)
    p.tile.hidden=true
  }
  function receive(p,info){
    p.row.lastChild.hidden=ctx.state==='running'
    p.label.textContent=info.name+' · '+(info.mic?'Mic on':'Muted')
    if(info.image){
      p.image.src='data:image/jpeg;base64,'+info.image
      p.imageAt=performance.now()
    }
    if(!info.cam)p.image.removeAttribute('src')
    p.tile.hidden=!info.cam||!p.image.hasAttribute('src')||performance.now()-p.imageAt>1300
    if(ctx.state!=='running')return
    for(const chunk of info.audio){
      try{
        const bytes=Uint8Array.from(atob(chunk),c=>c.charCodeAt(0))
        const samples=new Int16Array(bytes.buffer)
        if(!samples.length||p.next>ctx.currentTime+.65)continue
        const buffer=ctx.createBuffer(1,samples.length,16000)
        const channel=buffer.getChannelData(0)
        for(let i=0;i<samples.length;i++)channel[i]=samples[i]/32768
        const player=ctx.createBufferSource()
        player.buffer=buffer
        player.connect(p.gain)
        if(p.next<ctx.currentTime+.005)p.next=ctx.currentTime+.14
        player.start(p.next)
        p.next+=buffer.duration
      }catch{/* Ignore a malformed block from another participant. */}
    }
  }
  function run(base,devices,video,update,leave){
    let last=performance.now()
    async function exchange(){
      if(stopped)return
      const now=performance.now()
      request=new AbortController()
      const timeout=setTimeout(()=>request?.abort(),3000)
      try{
        let image=''
        if(devices.video&&video.readyState>=2&&now-lastImage>=190){
          draw.drawImage(video,0,0,canvas.width,canvas.height)
          image=canvas.toDataURL('image/jpeg',.48).split(',')[1]
          if(image.length>64000)image=''
          lastImage=now
        }
        const pcm=new Int16Array(pending)
        pending=[]
        const audio=btoa(String.fromCharCode(...new Uint8Array(pcm.buffer)))
        const response=await fetch('/relay',{method:'POST',signal:request.signal,
          headers:{'Content-Type':'application/json'},body:JSON.stringify({...base,ack,
            mic:!!devices.audio,cam:!!devices.video,audio,image})})
        if(!response.ok)throw Error()
        const {peers}=await response.json()
        if(stopped)return
        update(peers)
        ack=Object.fromEntries(peers.map(p=>[p.id,p.seq]))
        last=performance.now()
      }catch{
        if(!stopped&&performance.now()-last>8000)return leave('Relay connection lost. Join again.')
      }finally{clearTimeout(timeout)}
      if(!stopped)timer=setTimeout(exchange,Math.max(10,110-(performance.now()-now)))
    }
    exchange()
  }
  function close(){
    stopped=true
    request?.abort();clearTimeout(timer)
    capture(null)
    ctx.close().catch(()=>{})
  }
  return {open,attach,capture,receive,run,close}
}
