const config={guest:!!document.querySelector('meta[data-guest]')}
const invitePattern=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i
function inviteId(value){
 const raw=value.trim()
 if(invitePattern.test(raw))return raw.toLowerCase()
 try{
   const link=new URL(raw)
   const id=new URLSearchParams(link.hash.slice(1)).get('join')
   if(link.origin===location.origin&&['/','/guest','/guest/'].includes(link.pathname)&&invitePattern.test(id))return id.toLowerCase()
 }catch{}
 return ''
}
const ice=[{urls:'stun:stun.l.google.com:19302'}]
let pendingSocket
function rooms(selected){
 if(returnRoom)return returnRoom()
 const guest=config.guest
 show(guest?'Join a screening':'Host a screening',`<section id="serverMode">
 ${guest?`<p>${inviteId(entry.get('join')||'')?'Your invite is ready. Enter your name to ask the host to let you in.':'Enter the invite link or server code from your host.'}</p>
 <label id="inviteField">Server invite<input id="roomLink" placeholder="Paste invite link or server code" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
 <label>Your name<input id="nick" placeholder="Display name" maxlength="24" autocomplete="nickname"></label>
 <details id="syncChoice" hidden><summary>Sync my own copy</summary>
 <p>Optional. Choose the same movie to save bandwidth, or leave this empty to stream.</p>
 <input type="file" id="localCopy" aria-label="Local movie" accept="video/*"></details>`:
 `<label for="nick">Host name</label>
 <div class="hostName"><i data-lucide="user-round"></i><input id="nick" placeholder="Your name" maxlength="24"></div>
 <div class="sourceHead"><label for="libraryFilm">Movie</label><a href="/tab"><i data-lucide="monitor-up"></i>Share a tab</a></div>
 <div class="sourceRow"><select id="libraryFilm" aria-label="Movie source"><option value="">From this device</option><option value="demo">Try the test clip</option></select><i data-lucide="chevron-down"></i></div>
 <label id="fileTile"><i data-lucide="film"></i><span id="fileName">Choose a movie file</span><i data-lucide="plus"></i><input type="file" id="movie" accept="video/*"></label>
 <fieldset><legend>Stream quality <span>per guest</span></legend>
 <div class="qualityGrid">
 <label><input type="radio" name="rate" value="400000">Data saver<small>400 kbps</small></label>
 <label><input type="radio" name="rate" value="850000" checked>Balanced<small>850 kbps</small></label>
 <label><input type="radio" name="rate" value="2400000">High<small>2.4 Mbps</small></label>
 </div></fieldset>
 <label id="syncPolicy"><span>Local sync<small>Let guests play their own copy</small></span><input type="checkbox" id="allowCopy" role="switch"></label>
 <details class="tips"><summary>Hosting tips</summary><p>Use Chrome on a computer and keep this tab open. Each guest uses some of your upload speed. Share only movies you have permission to stream.</p></details>`}
 <div class="buttons"><button id="enter">${guest?'Join server':'Create server'}</button></div><p id="status" role="status"></p></section>`)
 if(guest){
   modal.classList.add('invited')
   const id=inviteId(entry.get('join')||'')
   const input=$('#roomLink')
   input.value=id
   const updateChoice=()=>{
     const allowed=inviteId(input.value) && (input.value===id?entry.get('sync')==='1':new URLSearchParams(input.value.split('#')[1]||'').get('sync')==='1')
     $('#syncChoice').hidden=!allowed
     if(!allowed)$('#localCopy').value=''
   }
   input.oninput=updateChoice
   updateChoice()
   try{
     const recent=JSON.parse(sessionStorage.ahLastRoom)
     if(recent&&inviteId(recent.id)&&(!id||id===recent.id)&&Date.now()-recent.when<86400000){
       $('#nick').value=recent.name
       $('#roomLink').value=recent.id
       $('#enter').textContent='Return to room'
       $('#serverMode p').textContent='Request to rejoin '+recent.title+'. The host will need to admit you again.'
       const reset=element('button','','Use another invite')
       reset.onclick=()=>{
         sessionStorage.removeItem('ahLastRoom')
         entry.delete('join');history.replaceState(null,'','/guest');rooms()
       }
       $('#enter').after(reset)
     }
   }catch{}
   $('#inviteField').hidden=!!id
   $('#serverMode').onkeydown=e=>{
     if(e.key==='Enter'&&e.target.matches('#nick,#roomLink')){e.preventDefault();$('#enter').click()}
   }
 }else{
   $('#nick').value=profile
   $('#movie').onchange=()=>{
     const file=$('#movie').files[0]
     $('#fileName').textContent=file?.name||'Choose a movie file'
     $('#fileTile').classList.toggle('picked',!!file)
   }
   $('#enter').insertAdjacentHTML('beforeend','<i data-lucide="arrow-right"></i>')
   lucide.createIcons()
   const list=$('#libraryFilm')
   films.forEach(f=>list.add(new Option(f.title,f.id)))
   list.value=selected?.id||''
   list.onchange=()=>{
     $('#fileTile').hidden=!!list.value
     $('#syncPolicy').hidden=list.value==='demo'
   }
   list.onchange()
 }
 const btn=$('#enter'),note=$('#status')
 btn.onclick=()=>{
   const name=$('#nick').value.trim(),target=guest?inviteId($('#roomLink').value):null
   if(!name){note.textContent='Enter your name.';return}
   if(guest&&!target){
     try{
       const link=new URL($('#roomLink').value.trim())
       if(link.origin===location.origin&&['/tab','/tab.html'].includes(link.pathname)&&/^#join=ah-[a-f0-9]{32}$/.test(link.hash)){
         sessionStorage.ahTabGuest=name;location.assign('/tab'+link.hash);return
       }
     }catch{}
     note.textContent='Paste a valid AfterHours invite link or server code.';return
   }
   const allowCopy=guest?!$('#syncChoice').hidden:$('#allowCopy').checked&&$('#libraryFilm').value!=='demo'
   if(guest){
     entry.set('join',target)
     entry.set('sync',allowCopy?'1':'0')
     history.replaceState(null,'','/guest#join='+target+(allowCopy?'&sync=1':''))
   }
   const choice=$('#libraryFilm')?.value,film=films.find(f=>f.id===choice)
   let demo=choice==='demo'
   let file=guest?(allowCopy?$('#localCopy').files[0]:null):demo?{name:'Test clip',src:'Room-test.webm',size:0}:film?.file||$('#movie').files[0]
   if(!guest&&!file){note.textContent='Choose a movie or the test clip.';return}
   const bitrate=Number($('input[name=rate]:checked')?.value)
   btn.disabled=true;note.textContent='Connecting…'
   const me=crypto.randomUUID(),host=target||me
   const peer=new Peer(me,{config:{iceServers:ice}})
   let started=false,ended=false,channel
   const people=new Map([[me,{id:me,host:true,name}]]),links=new Map(),requests=new Set()
   let clock={kind:'paused',time:0,rate:1,value:true}
   const ws={readyState:1,close(){
     if(ended)return
     ended=true;ws.readyState=3;clearTimeout(deadline)
     clearTimeout(retryTimer);clearTimeout(handshake);clearInterval(pulse)
     ws.queue?.dispose();tickets.clear()
     for(const link of guest?[channel]:links.values()){
       try{if(link?.open)link.send({kind:guest?'leave':'ended'})}catch{}
     }
     setTimeout(()=>peer.destroy(),120)
   },send(raw){
     const m=JSON.parse(raw)
     if(guest){if(channel?.open)channel.send(m)}else route(me,m)
   }}
   if(!guest)ws.changeMovie=(next,libraryItem)=>{
     if(ended)return
     ws.queue.changed(next)
     file=next;demo=false
     clock={kind:'paused',time:0,rate:1,value:true}
     for(const person of people.values())person.copy=false
     const update={kind:'new_movie',title:next.name,revision:++revision}
     // Files and object URLs belong only to this browser.
     ws.localMovie(next,libraryItem)
     for(const id of links.keys())to(id,update)
     roster()
     for(const id of links.keys())deliver({kind:'guest',id})
   }

   if(!guest)ws.queue=screeningQueue(people,to,(next,item)=>{
     if(ended)return
     ws.changeMovie(next,item)
     ws.startNext()
   })
   pendingSocket=ws
   function fail(msg){
     if(ended)return
     if(started){
       ws.onclose()
       if(guest)modal.addEventListener('close',()=>{
         if(modal.classList.contains('invited'))$('#status').textContent=msg
       },{once:true})
       return
     }
     ws.close();btn.disabled=false;note.textContent=msg;if(guest)$('#inviteField').hidden=false
   }
   const deadline=setTimeout(()=>fail('Connection timed out. Check the invite or try another network.'),60000)
   const deliver=m=>ws.onmessage({data:JSON.stringify(m)})
   function to(id,m){
     if(id===me)deliver(m)
     else if(links.get(id)?.open)links.get(id).send(m)
   }
   function all(m){for(const id of people.keys())to(id,m)}
   function roster(){all({kind:'members',people:[...people.values()]})}
   function route(id,m){
     const p=people.get(id)
     if(!p||!m)return
     switch(m.kind){
      case 'vote':{
       const now=performance.now()
       if(p.votedAt===undefined||now-p.votedAt>200){
         Object.defineProperty(p,'votedAt',{value:now,configurable:true})
         ws.queue.vote(id,m.id)
       }
       return
      }
      case 'ping':if(Number.isFinite(m.sent))to(id,{kind:'pong',sent:m.sent});return
      case 'movie_finished':if(p.host)all({kind:'movie_finished'});return
      case 'paused':if(p.host){clock=m;all(m)}return
      case 'chat':if(typeof m.text==='string'&&m.text.trim())all({kind:'chat',name:p.name,text:m.text.slice(0,300)});return
      case 'reaction':if(['😂','❤️','😮','👏','🔥'].includes(m.emoji))all({kind:'reaction',name:p.name,emoji:m.emoji});return
      case 'viewer_ready':p.ready=!!m.value;break
      case 'retry':if(!p.host&&!p.copy)deliver({kind:'guest',id});return
      case 'signal':
       if((p.host||m.to===me)&&['answer','candidate',p.host?'offer':'answer'].includes(m.payload?.type))to(m.to,{kind:'signal',from:id,payload:m.payload})
       return
      case 'call_join':p.call=crypto.randomUUID();to(id,{kind:'call_joined',id:p.call});break
      case 'call_leave':p.call=null;p.mic=p.camera=false;break
      case 'call_state':
       if(!p.call||p.call!==m.id||p.mic===m.mic&&p.camera===m.camera)return
       p.mic=!!m.mic;p.camera=!!m.camera;break
      case 'call_signal':{
       const other=[...people.values()].find(x=>x.call&&x.call===m.to)
       if(other&&p.call&&p.call===m.id&&['offer','answer'].includes(m.payload?.type)&&typeof m.payload.sdp==='string')to(other.id,{kind:'call_signal',from:p.call,payload:m.payload})
       return
      }
      default:return
     }
     roster()
   }
   function start(title,copy){
     pendingSocket=null;clearTimeout(deadline);started=true
     if(guest)try{sessionStorage.ahLastRoom=JSON.stringify({id:host,name,title,when:Date.now()})}catch{}
     openSession(ws,{code:host,viewer:me,host,history:[],calls:false,relay:copy,paused:true,time:0,rate:1,ice,bitrate,title,allowCopy,
       url:copy?(demo||!file?'Room-test.webm':URL.createObjectURL(file)):null},file,film,null)
     if(!guest)roster()
   }
   peer.on('error',err=>{
     if(ended)return
     if(!started)fail('Could not connect. Check the room link and network, then retry.')
     else if(!guest&&peer.disconnected)$('#status').textContent='Invite service offline. Reconnecting…'
   })
   peer.on('disconnected',()=>{if(!ended&&!peer.destroyed)setTimeout(()=>{if(!ended&&peer.disconnected)peer.reconnect()},2000)})
   // Resume credentials stay in the approved tab. Never put them in the invite or roster.
   const tickets=new Map()
   let ticket,revision=0,attempt=0,retryTimer,handshake,pulse,lastReply=0,offlineSince=0
   function closeLink(link){try{link?.close()}catch{}}
   function roomStatus(text){if(started&&!ended&&$('#status'))$('#status').textContent=text}
   function recover(link){
     if(ended||channel!==link)return
     channel=null;clearTimeout(handshake);clearInterval(pulse);closeLink(link)
     if(!started||!ticket)return fail('Could not reach the host. Check the invite and retry.')
     ws.readyState=0
     deliver({kind:'interrupted'})
     offlineSince ||= Date.now()
     if(attempt>=5||Date.now()-offlineSince>60000)return fail('Could not reconnect.')
     const delay=Math.min(800*2**attempt,6000)
     roomStatus('Connection lost. Reconnecting… '+(++attempt)+'/5')
     clearTimeout(retryTimer)
     retryTimer=setTimeout(()=>connectGuest(true),delay)
   }
   function connectGuest(resume){
     if(ended||channel)return
     if(peer.disconnected||peer.destroyed)return recover(null)
     let link
     try{link=peer.connect(host,{reliable:true,metadata:resume?{resume:true}:{name,size:file?.size||0}})}
     catch{return recover(null)}
     if(!link)return recover(null)
     channel=link
     if(resume)handshake=setTimeout(()=>recover(link),8500)
     link.on('open',()=>{
       if(channel!==link||ended)return
       if(resume)link.send({kind:'resume',ticket})
       else note.textContent='Waiting for host approval…'
     })
     link.on('error',()=>recover(link))
     link.on('close',()=>recover(link))
     link.on('data',m=>{
       if(ended||channel!==link||!m)return
       if(m.kind==='denied')return fail(m.reason)
       if(m.kind==='ended')return fail('Host ended the room.')
       if(m.kind==='welcome'){
         clearTimeout(handshake);clearInterval(pulse)
         ws.readyState=1;attempt=offlineSince=0
         ticket=m.ticket
         if(!started)start(String(m.title).slice(0,150),!!m.copy)
         else{
           if(revision!==m.revision)deliver({kind:'new_movie',title:m.title})
           roomStatus('Reconnected. Playback follows the host.')
         }
         revision=m.revision
         lastReply=performance.now()
         let checked=lastReply
         if(ticket)pulse=setInterval(()=>{
           if(ended||link!==channel)return
           const now=performance.now()
           // A suspended background tab gets a fresh probe before reconnecting.
           if(now-checked>12000)lastReply=now
           checked=now
           if(!link.open||now-lastReply>18000)return recover(link)
           link.send({kind:'ping',sent:now})
         },3500)
         return
       }
       if(!started||ws.readyState!==1)return
       if(m.kind==='pong'){
         lastReply=performance.now()
         ws.latency=Math.max(0,Math.min(0.5,(lastReply-m.sent)/2000))
         return
       }
       if(m.kind==='new_movie')revision=m.revision
       if(['members','chat','reaction','ballot','movie_finished','new_movie','paused','signal','call_joined','call_signal','end'].includes(m.kind))deliver(m)
     })
   }
   function announce(id){
     const p=people.get(id),pass=tickets.get(id)
     to(id,{kind:'welcome',title:file.name,copy:p.copy,ticket:pass.key,revision})
     if(ws.clock)ws.clock();else to(id,clock)
     roster();ws.queue.publish(id)
     if(!p.copy)deliver({kind:'guest',id})
   }
   peer.on('open',()=>{
     if(ended)return
     if(started){if(!guest)roomStatus('Invite service connected.');return}
     if(!guest){start(file.name,false);return}
     connectGuest(false)
   })
   peer.on('connection',c=>{
     const resuming=c.metadata?.resume===true
     if(!/^[a-f0-9-]{36}$/.test(c.peer)||guest||!started||requests.size>=6||(!resuming&&people.has(c.peer))||requests.has(c.peer)){c.close();return}
     const id=c.peer,nick=String(c.metadata?.name||'Guest').trim().slice(0,24)
     const requestedFile=file
     requests.add(id)
     const box=$('#requests')
     const row=element('div'),accept=element('button','','Admit'),decline=element('button','','Decline')
     let pending=true
     function dismiss(){if(pending){pending=false;row.remove();requests.delete(id);clearTimeout(limit)}}
     function deny(reason){
       dismiss()
       if(c.open)c.send({kind:'denied',reason})
       setTimeout(()=>c.close(),350)
     }
     const limit=setTimeout(()=>deny('Request timed out.'),resuming?7000:55000)
     c.on('open',()=>{
       if(resuming||!pending)return
       if(demo&&c.metadata?.size)return deny('Clear the file selection to join the demo.')
       if(!demo&&c.metadata?.size&&!allowCopy)return deny('This server streams from the host. Rejoin without a file.')
       if(!demo&&c.metadata?.size&&c.metadata.size!==file.size)return deny('Different file size. Select the same copy or clear the file to stream.')
       row.append(element('span','',nick+' wants to join'),accept,decline)
       box.append(row)
     })
     decline.onclick=()=>deny('Host declined this request.')
     accept.onclick=()=>{
       if(!c.open||ended)return dismiss()
       if(c.metadata?.size&&file!==requestedFile)return deny('The movie changed. Request to join with the new movie or stream it.')
       if(people.size>=4)return deny('Room is full.')
       dismiss()
       const copy=demo||(allowCopy&&c.metadata?.size===file.size)
       const person={id,name:nick,host:false,copy}
       tickets.set(id,{key:crypto.randomUUID(),person,revision,expires:Infinity})
       people.set(id,person);links.set(id,c);announce(id)
     }
     let budget=80,last=Date.now()
     c.on('data',m=>{
       if(ended)return
       if(resuming&&pending){
         const pass=tickets.get(id)
         if(!pass||pass.expires<Date.now()||m?.kind!=='resume'||m.ticket!==pass.key)
           return deny('Please request admission again.')
         if(!people.has(id)&&people.size>=4)return deny('Room is full.')
         dismiss()
         const old=links.get(id)
         if(pass.revision!==revision)pass.person.copy=false
         pass.expires=Infinity
         people.set(id,pass.person);links.set(id,c)
         closeLink(old);announce(id)
         return
       }
       if(links.get(id)!==c)return
       if(m?.kind==='leave'){tickets.delete(id);ws.queue.forget(id);leave();closeLink(c);return}
       if(Date.now()-last>1000){last=Date.now();budget=80}
       if(--budget>=0)route(id,m)
     })
     const leave=()=>{
       dismiss()
       if(links.get(id)!==c)return
       const pass=tickets.get(id)
       if(pass){
         pass.expires=Date.now()+75000
         setTimeout(()=>{if(pass.expires<=Date.now()&&tickets.get(id)===pass){tickets.delete(id);ws.queue.forget(id)}},75100)
       }
       links.delete(id);people.delete(id)
       if(!ended){deliver({kind:'left',id});roster();ws.queue.publish()}
     }
     c.on('close',leave);c.on('error',leave)
   })
 }
}
function capture(v){
 const stream=(v.captureStream||v.mozCaptureStream).call(v)
 if(!stream.getVideoTracks().length)throw Error('No video')
 return {stream,stop:()=>stream.getTracks().forEach(t=>t.stop())}
}
function openSession(ws,room,file,film,audio){
 const owner=room.viewer===room.host
 let relay=room.relay
 const line=m=>m.name+' · '+m.text
 const state={title:room.title,relay:room.calls,people:[],messages:room.history.map(line),reactions:[]}
 let alerts,queueUI
 let active=true,v,status,render,shared,chain=Promise.resolve(),retry,beat,callJoin
 let last=performance.now(),nextReaction=0
 const failures=new Map()
 const peers=new Map(),waiting=new Set(),signals=new Map(),packets=new Map()
 const send=m=>{
   if(!active||ws.readyState!==1)return false
   ws.send(JSON.stringify(m));return true
 }
 function problem(text){if(!active)return;status.textContent=text;if(!owner)retry.hidden=false}
 let blocked=false,attempt
 function clearPrompt(){
   if(!blocked)return
   blocked=false;retry.hidden=true;retry.textContent='Retry movie'
   status.textContent=room.paused?'Host paused the movie.':'The host controls playback.'
 }
 function startGuest(){
   const token=attempt={}
   v.play().then(()=>{
     if(active&&attempt===token)clearPrompt()
   }).catch(err=>{
     if(!active||attempt!==token||room.paused||returnRoom||!v.paused||err.name==='AbortError')return
     if(err.name!=='NotAllowedError'){
       clearPrompt();problem('Movie could not start. Try reconnecting the stream.');return
     }
     blocked=true
     retry.textContent='Start movie'
     problem('Your browser needs a tap to start playback.')
   }).finally(()=>{if(attempt===token)attempt=null})
 }
 function follow(){
   if(owner||!active||returnRoom||ws.readyState!==1||v.switchingTrack)return
   if(relay){
     if(!v.readyState)return
     const pos=room.time+(room.paused?0:Math.min(2,(performance.now()-last)/1000+(ws.latency||0))*room.rate)
     syncMovie(v,pos,room.rate,room.paused,room.seek)
     room.seek=false
   }else if(!v.srcObject)return
   if(room.paused){attempt=null;clearPrompt();v.pause()}
   else if(v.paused&&!blocked&&!attempt)startGuest()
 }
 function drop(id){
   waiting.delete(id)
   const p=peers.get(id)
   if(p){peers.delete(id);clearTimeout(p.timeout);clearTimeout(p.repair);clearTimeout(p.stable);p.untune?.();p.pc.close()}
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
   function repair(){
     if(!current()||pc.connectionState==='connected'||s.repair)return
     if(!owner){attempt=null;clearPrompt();problem('Movie interrupted. Waiting for the host to reconnect video.');return}
     clearTimeout(s.stable);clearTimeout(s.timeout)
     const count=failures.get(id)||0
     if(count>=3){problem('Video could not reconnect. Ask the guest to tap Retry movie.');return}
     s.repair=setTimeout(()=>{
       if(!current()||pc.connectionState==='connected')return
       failures.set(id,count+1)
       schedule({kind:'guest',id})
     },pc.connectionState==='disconnected'?4000:1000*(count+1))
   }
   pc.onconnectionstatechange=()=>{
     if(!current())return
     if(pc.connectionState==='connected'){
       clearTimeout(s.timeout);clearTimeout(s.repair);s.repair=null;if(!blocked)retry.hidden=true
       clearTimeout(s.stable);s.stable=setTimeout(()=>failures.delete(id),12000)
       if(owner&&!s.untune)s.untune=tuneMovie(pc,v,room.bitrate,current,rate=>{
         const person=state.people.find(p=>p.id===id)
         if(person&&rate&&rate<room.bitrate)status.textContent='Adjusting video for '+person.name+' · '+Math.round(rate/1000)+' kbps'
         else if(person&&rate)status.textContent='Streaming to '+person.name+' · up to '+Math.round(rate/1000)+' kbps'
       })
       if(!blocked)status.textContent=owner?'You control the movie. Keep this tab open.':'The host controls playback.'
     }
     if(pc.connectionState==='failed'||pc.connectionState==='disconnected')repair()
   }
   s.timeout=setTimeout(repair,15000)
   if(owner){
     for(const t of shared.stream.getTracks())pc.addTrack(t,shared.stream)
   }else{
     const incoming=new MediaStream()
     attempt=null;clearPrompt()
     v.srcObject=incoming
     pc.ontrack=e=>{
       if(!current())return
       incoming.addTrack(e.track)
       e.track.onunmute=()=>{if(current())follow()}
       follow()
     }
   }
   return s
 }
 async function offer(id){
   if(relay)return
   if(!shared){if(v.paused||v.readyState<2){waiting.add(id);return}shared=capture(v)}
   const s=peer(id,crypto.randomUUID())
   await s.pc.setLocalDescription(await s.pc.createOffer())
   s.signal({type:'offer',sdp:s.pc.localDescription.sdp})
 }
 async function receive(m){
   if(!active)return
   if(m.kind==='guest'&&owner){if(state.people.some(p=>p.id===m.id&&!p.copy))await offer(m.id);return}
   if(m.kind==='left'){failures.delete(m.id);drop(m.id);if(!peers.size){shared?.stop();shared=null}return}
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
 function stop(){
   if(!active)return
   active=false;queueUI?.dispose();alerts?.dispose();clearInterval(beat);if(room.url?.startsWith('blob:'))URL.revokeObjectURL(room.url)
   for(const id of peers.keys())drop(id)
   shared?.stop();audio?.close().catch(()=>{})
   ws.close();v.pause();v.disposeTracks?.();v.srcObject=null;v.removeAttribute("src");v.load()
 }
 function changed(src){
   if(!owner&&!relay){v.srcObject=null;return}
   if(src){
     trackControls(v,src,{library:!owner&&room.tracks,sync:owner?null:follow})
     if(!owner)$('.stage>.callBar')?.after($('.tracks'))
     v.src=src
   }
 }
 function replaceSource(title,next,libraryItem){
   if(!active)return
   if(owner){finishPlayback?.();finishPlayback=null}
   attempt=null;clearPrompt()
   queueUI.hide();v.playerReset?.()
   v.pause()
   waiting.clear();failures.clear()
   for(const id of peers.keys())drop(id)
   shared?.stop();shared=null
   v.disposeTracks?.()
   v.srcObject=null;v.removeAttribute('src');v.load()
   if(room.url?.startsWith('blob:'))URL.revokeObjectURL(room.url)
   if(owner&&url){URL.revokeObjectURL(url);url=null}
   relay=false
   Object.assign(room,{title,time:0,rate:1,paused:true,url:null})
   state.title=title
   v.playbackRate=1;retry.hidden=true
   $('#file').textContent=title
   $('#source').textContent='Direct WebRTC'
   if(owner){
     file=next;film=libraryItem
     if(film)finishPlayback=rememberPlayback(v,film,'room')
     changed(url=URL.createObjectURL(file))
     status.textContent='Movie changed. Press play when everyone is ready.'
   }else{
     $('#heading').textContent=title
     trackControls(v,'local')
     status.textContent='Movie changed. Waiting for the host to press play.'
     try{
       const recent=JSON.parse(sessionStorage.ahLastRoom)
       if(recent?.id===room.host)sessionStorage.ahLastRoom=JSON.stringify({...recent,title})
     }catch{}
   }
   const label=document.querySelector('#liveRooms .liveTitle')
   if(label)label.textContent=title
 }
 function receiveMessage(m){
   if(!active)return
   switch(m.kind){
    case 'interrupted':
     if(!owner)v.pause()
     return
    case 'ballot':queueUI.update(m);return
    case 'movie_finished':queueUI.finish();return
    case 'new_movie':
     if(!owner)replaceSource(String(m.title).slice(0,150))
     return
    case 'members':
     alerts.update(m.people)
     state.people=m.people.map(p=>({...p,owner:p.host}))
     for(const map of [signals,packets])for(const id of map.keys())if(!state.people.some(p=>p.call===id))map.delete(id)
     break
    case 'chat':state.messages.push(line(m));state.messages=state.messages.slice(-50);break
    case 'reaction':state.reactions=[{...m,id:++nextReaction}];break
    case 'paused':
     if(!owner){v.playerClock?.(m);Object.assign(room,{paused:m.value,time:m.time,rate:m.rate,seek:m.seek});last=performance.now();follow()}
     return
    case 'call_joined':callJoin?.({id:m.id,ice:room.ice});return
    case 'call_error':callJoin?.({full:true});return
    case 'call_signal':signals.set(m.from,m.payload);return
    default:schedule(m);return
   }
   render(state)
 }
 function start(video,update){
   v=video;render=update;status=$('#status')
   const box=owner?element('section'):null
   if(box)box.id='requests'
   alerts=roomAlerts(modal,room.viewer,box)
   queueUI=queueView(v,ws.queue,send,alerts)
   retry=element('button','','Retry movie');retry.hidden=true
   status.after(retry)
   retry.onclick=()=>{
     if(blocked&&!room.paused){
       clearPrompt()
       status.textContent='Starting movie…'
       startGuest();return
     }
     retry.hidden=true
     if(relay)v.load()
     else send({kind:'retry'})
   }
   $('#source').textContent=relay?'Synced copy':'Direct WebRTC'
   ws.onmessage=ev=>receiveMessage(JSON.parse(ev.data))
   ws.onclose=()=>{
     if(!active)return
     returnRoom?.()
     exitGuard?.dispose();exitGuard=null
     closeCall?.();stop()
     modal.close()
   }
   v.addEventListener('error',()=>problem('Playback failed. Check the codec or try another file.'))
   render(state)
   const minimize=element('button','',owner?'Minimize':'−')
   minimize.id=owner?'minimize':'minimizeGuest'
   minimize.title='Minimize room'
   minimize.setAttribute('aria-label','Minimize room')
   minimize.onclick=()=>{
     if(returnRoom||!active)return
     let row=$('#liveRooms')
     if(!row){row=element('summarybox');row.id='liveRooms';document.body.append(row)}
     const line=element('div','liveLine'),back=element('button','','Return to room')
     line.append(element('span','liveTitle',$('#file').textContent),back)
     row.replaceChildren(line);row.hidden=false
     returnRoom=back.onclick=()=>{
       returnRoom=null;row.hidden=true;row.replaceChildren()
       alerts.move(modal);modal.showModal()
       if(!owner)follow()
     }
     v.pause()
     if(!$('.exitCall').hidden)$('.exitCall').click()
     alerts.move(document.body);modal.close()
     row.scrollIntoView({block:'center'})
     back.focus()
   }
   exitGuard=guardExit(owner,minimize.onclick,()=>{
     exitGuard=null
     modal.close()
   })
   if(!owner)$('#closeDialog').before(minimize)
   if(owner){
     ws.startNext=()=>{
       returnRoom?.()
       v.play().catch(()=>{if(active)problem('Movie ready. Press play to start.')})
     }
     v.addEventListener('ended',()=>{if(active)send({kind:'movie_finished'})})
     ws.localMovie=(next,item)=>replaceSource(next.name,next,item)
     const change=element('button','','Change movie')
     change.id='changeMovie'
     change.onclick=()=>pickNextMovie(state.title,alerts,ws.changeMovie)
     $('#inviteRow').append(change,minimize)
     function clock(e){
       if(active)send({kind:'paused',value:v.paused||v.readyState<3,time:v.currentTime,duration:Number.isFinite(v.duration)?v.duration:0,rate:v.playbackRate,seek:e?.type==='seeked'})
     }
     ws.clock=clock
     for(const type of ['play','playing','pause','waiting','seeked','ratechange','ended'])v.addEventListener(type,clock)
     v.addEventListener('playing',()=>{
       if(!relay&&!shared&&active&&waiting.size){
         try{shared=capture(v,audio)}catch{problem('Cannot capture this movie. Try hosting in desktop Chrome.');return}
         for(const id of waiting)schedule({kind:'guest',id})
         waiting.clear()
       }
     })
     changed(file.src||(url=URL.createObjectURL(file)))
     beat=setInterval(()=>{if(!v.paused)clock()},750)
     status.textContent='You control playback. Keep this tab open.'
   }else{
     v.muted=true
     v.addEventListener('playing',()=>{
       if(!active||room.paused)return
       if(!blocked&&retry.hidden&&status.textContent!=='Starting movie…')return
       clearPrompt();retry.hidden=true
       status.textContent=v.muted?'Unmute the movie for sound.':'The host controls playback.'
     })
     v.addEventListener('volumechange',()=>{
       if(active&&!v.paused&&!blocked&&retry.hidden)status.textContent=v.muted?'Unmute the movie for sound.':'The host controls playback.'
     })
     status.textContent='Host controls playback. Unmute the movie for sound.'
     v.addEventListener('loadedmetadata',follow)
     v.addEventListener('seeked',()=>{if(relay)follow()})
     // Recover a stalled decoder even if the connection still reports connected.
     let frames=-1,stalled=0,repairs=0
     beat=setInterval(()=>{
       if(relay||room.paused||v.paused||document.hidden||returnRoom||ws.readyState!==1||
          peers.get(room.host)?.pc.connectionState!=='connected'){
         stalled=0;return
       }
       const count=v.getVideoPlaybackQuality?.().totalVideoFrames
       if(!Number.isFinite(count))return
       if(count!==frames){if(count>frames)repairs=0;frames=count;stalled=0;return}
       if(++stalled<5)return
       stalled=0
       if(repairs++<2){
         status.textContent='Video stalled. Restarting the stream…'
         send({kind:'retry'})
       }else problem('Video is still stalled. Retry movie or check your network.')
     },2500)
     if(relay)changed(room.url)
     else trackControls(v,'local')
   }
 }
 watch({...room,key:owner,item:film?.id,invite:location.origin+'/guest#join='+room.code+(room.allowCopy?'&sync=1':''),control},state,{
   start,stop,send,relay:false,
 })
}
