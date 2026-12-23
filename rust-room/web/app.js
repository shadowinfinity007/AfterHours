const $=s=>document.querySelector(s), modal=$('dialog'), panel=$('#panel')
const titles=['Dune: Part Two','The Dark Knight','Fight Club','The Godfather','Oppenheimer','The Fellowship of the Ring','Interstellar']
let saved=[],timer,url,epoch=0
try{saved=JSON.parse(localStorage.afterhours||'[]')}catch{}
let returnRoom,closeCall,finishPlayback,departRoom
function clean(){
 pendingSocket?.close();pendingSocket=null
 finishPlayback?.();finishPlayback=null
 closeCall?.();closeCall=null
 departRoom?.();departRoom=null
 epoch++;clearInterval(timer);modal.classList.remove('filmSheet','screening','cinema','viewer','invited','optionsOpen')
 modal.querySelector('.attendance')?.remove()
 if($('video')){const old=$('video');old.disposeTracks?.();old.pause();old.removeAttribute('src');old.load()}
 if(url)URL.revokeObjectURL(url)
 panel.replaceChildren()
}
modal.onclose=()=>{if(!modal.open&&!returnRoom)clean()}
$('#closeDialog').onclick=()=>modal.close()
$('#refreshFilms').onclick=()=>refreshFilms(true)
// While minimized the live player still owns the dialog. Bring it back
// before opening a different movie, so browsing cannot silently end a room.
document.addEventListener('click',ev=>{
 if(!returnRoom||ev.target.closest('#liveRooms'))return
 if(ev.target.closest('button,[role=button],header,footer')){
   ev.preventDefault();ev.stopImmediatePropagation();returnRoom()
 }
},true)
function show(title,html){
 clean();$('#heading').textContent=title;panel.innerHTML=html
 for(const b of panel.querySelectorAll('[data-action]'))b.onclick=b.dataset.action==='play'?play:()=>rooms()
 if(!modal.open) modal.showModal()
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
 const card=posterCard(titles[id],id+'.jpg',()=>details(id))
 node.append(card)
 }
 if(!ids.length)node.textContent='No films here yet.'
}
let films=[],featured=null
function description(f){
 return [f.year, f.minutes?Math.floor(f.minutes/60)+'h '+f.minutes%60+'m':'',...f.genres.slice(0,3)].filter(Boolean).join('   ·   ')
}
function jfBookmark(f,btn){
 const marked=saved.includes(f.id)
 btn.setAttribute('aria-pressed',String(marked))
 btn.setAttribute('aria-label',marked?'Remove from my list':'Save to my list')
 if(btn.querySelector('svg'))btn.querySelector('svg').setAttribute('fill',marked?'white':'none')
 else btn.textContent=marked?'Remove from list':'Save to list'
 btn.onclick=()=>{
   saved=marked?saved.filter(id=>id!==f.id):[...saved,f.id]
   if(nativeLibrary)persist({id:f.id,saved:saved.includes(f.id)})
   else try{localStorage.afterhours=JSON.stringify(saved)}catch{}
   jfBookmark(f,btn)
   if(f===featured&&btn.id==='save')jfBookmark(f,$('main button:last-child'))
 }
}
function jfCards(node,items){
 node.replaceChildren()
 for(const film of items){
   const card=posterCard(film.title,film.poster,()=>jfDetails(film),film.year)
   node.append(card)
 }
 if(!items.length)node.textContent='No matching films.'
}
async function solo(film,restart=false){
 show(film.title,'<video controls playsinline></video><p id="status">Opening movie…</p>')
 const player=$('video'),note=$('#status')
 const error=()=>note.textContent='Can’t play this file directly. Try Prepare MP4 in movie details or choose a compatible file.'
 try{
   const {src}=await api('solo',{admin,item:film.id})
   if(!player.isConnected)return
   player.onerror=error
   player.onloadedmetadata=()=>note.textContent='Direct play'
   finishPlayback=rememberPlayback(player,film,restart)
   trackControls(player,src,{onAudio:alt=>note.textContent=alt?'Alternate audio':'Direct play'})
   player.src=src
   player.play().catch(()=>{if(!player.error)note.textContent='Press play to start.'})
 }catch{error()}
}
async function refreshFilms(refresh=false){
 const note=$('#jfNote')
 if(!lastCatalog||refresh)note.textContent='Connecting to your library…'
 try{
   const result=await api('catalog',{admin,refresh})
   if(nativeLibrary){
     const signature=JSON.stringify(result)
     if(!refresh&&signature===lastCatalog)return
     lastCatalog=signature
   }
   if(result===null){$('#jfBar').hidden=true;return}
   if(!result.length){
     note.textContent='No films yet. Add a video to the folder and refresh.'
     if(nativeLibrary){
       clearInterval(rotation);featured=null;films=[];$('#slider')?.remove()
       $('h1').textContent='Your library'
       $('main small').textContent='AFTERHOURS'
       $('main p').textContent='Drop a movie in your selected folder to get started.'
       $('main span').textContent='';$('main mark').hidden=true
       $('#heroBackdrop').style.setProperty('--art','none')
       $('body>article').replaceChildren();$('#collections').replaceChildren();$('#resumeRow').replaceChildren()
       $('main button').onclick=()=>rooms();$('main button:nth-child(2)').onclick=play
       $('main button:nth-child(2)').textContent='Play solo';$('main button:last-child').hidden=true;$('h1').onclick=null
     }
     return
   }
   $('main button:last-child').hidden=false
   films=result
   document.body.classList.add('jf')
   buildDashboard()
   note.textContent=(nativeLibrary?'On this laptop':'Jellyfin')+' · '+films.length+(films.length===1?' film':' films')
 }catch{note.textContent='Library unavailable. '+(films.length?'Showing last loaded titles.':'Local files are available.')}
}

function library(list=false){
 show(list?'My list':'Library','<div><input placeholder="Search films" aria-label="Search films"><button data-action="play">Open video</button></div><article></article>')
 const input=$('dialog input')
 input.oninput=()=>films.length||nativeLibrary?jfCards($('dialog article'),films.filter(f=>(!list||saved.includes(f.id))&&f.title.toLowerCase().includes(input.value.toLowerCase()))):cards($('dialog article'),(list?saved:titles.map((_,i)=>i)).filter(i=>titles[i].toLowerCase().includes(input.value.toLowerCase())))
 input.oninput();input.focus()
}
function save(i){
 saved=saved.includes(i)?saved.filter(x=>x!==i):[...saved,i]
 try{localStorage.afterhours=JSON.stringify(saved)}catch{}
 $('main button:last-child svg').setAttribute('fill',saved.includes(6)?'white':'none')
}
function details(i){
 show(titles[i],'<p>These posters are a sample catalogue. Choose your own video file to watch.</p><div><button data-action="play">Play solo</button><button data-action="rooms">Watch together</button><button id="save"></button></div>')
 $('#save').textContent=saved.includes(i)?'Remove from list':'Save to list'
 $('#save').onclick=()=>{save(i);details(i)}
}
async function api(path,data){
 const r=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
 if(!r.ok)throw Error('Room unavailable. Check the server and room code.')
 return r.json()
}
const entry=new URLSearchParams(location.hash.slice(1))
const nativeLibrary=config.native==='1'&&!entry.has('join')
let admin=config.guest?null:entry.get('owner')
let profile='Stark',lastCatalog=''
if(nativeLibrary){
 try{
   if(admin)sessionStorage.nativeOwner=admin
   else admin=sessionStorage.nativeOwner
   profile=localStorage.ahProfile||profile
 }catch{}
 if(entry.has('owner'))history.replaceState(null,'',location.pathname)
}
function persist(change){
 api('personal',{admin,profile,...change}).catch(()=>$('#jfNote').textContent='Could not save changes. Reopen the owner link.')
}
async function nativeStart(){
 const note=$('#jfNote')
 try{
   const data=await api('personal',{admin,profile})
   saved=data.saved;historyMap=data.history
   const picker=element('select','');picker.id='profile';picker.setAttribute('aria-label','Viewer profile')
   for(const name of data.profiles)picker.add(new Option(name,name,false,name===profile))
   picker.add(new Option('＋ New profile',''))
   picker.onchange=()=>{
     const name=picker.value||prompt('Profile name')?.trim().slice(0,20)
     if(!name){picker.value=profile;return}
     localStorage.ahProfile=name;location.reload()
   }
   const credits=element('button','','Credits')
   credits.onclick=()=>show('Credits','<p>Movie information and artwork when enabled</p><img width="124" src="/tmdb.svg" alt="TMDB"><p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p><p>Icons by Lucide. Video streaming support by hls.js.</p>')
   note.after(picker,credits)
   await refreshFilms(true)
   setInterval(()=>{if(!document.hidden&&!modal.open&&!returnRoom)refreshFilms()},15000)
 }catch{note.textContent='Reopen the current private owner link from the terminal.'}
}
function attachVideo(v,file){
 if(!file)return
 if(url)URL.revokeObjectURL(url)
 trackControls(v,'local')
 v.src=url=URL.createObjectURL(file)
 v.play().catch(()=>{})
}
function play(){
 show('Play solo','<video controls playsinline></video><div><input type="file" accept="video/*" aria-label="Choose local video"><button id="demo">Try test clip</button></div><p id="status">Choose a local video or try the 40-second clip.</p>')
 const v=$('video')
 v.onerror=()=>$('#status').textContent='Try WebM or a compatible MP4.'
 $('dialog input').onchange=ev=>attachVideo(v,ev.target.files[0])
 $('#demo').onclick=()=>{trackControls(v,'local');v.src='Movies/Room-test.webm';v.play().catch(()=>{})}
}
function watch(room,initial,session){
 const owner=!!room.key
 show('Watch together',
 '<div id="inviteRow" hidden><input aria-label="Guest link" readonly id="invite"><button id="copy">Copy invite</button></div>'+
 `<div class="layout">
 <div class="stage">
 <div class="picture"><video controls playsinline></video><div id="burst"></div></div>
 <div class="meta"><strong id="file"></strong><em></em><span id="source"></span></div>
 <div class="actions"><button id="focus" aria-pressed="false">Cinema mode</button>
 <div id="reactions" aria-label="Quick reactions"></div></div>
 <p id="status" role="status"></p>
 <div id="prompt" hidden><span></span><button id="accept">Accept</button><button id="decline">Decline</button></div>
 <button hidden id="reset">Return stream to me</button>
 </div>
 <div class="social">
 <div class="line"><h3>In the room</h3><span id="count"></span></div>
 <div id="people"></div>
 <button id="ready" aria-pressed="false">I’m ready</button>
 <h3>Group chat</h3>
 <div id="log" role="log">Say hello to the room.</div>
 <form><input maxlength="300" required aria-label="Message" placeholder="Message the room"><button>Send</button></form>
 </div></div>`+
 (owner||!session.relay?'':'<details><summary>Volunteer to stream</summary><p>Choose the same movie file. If accepted, your browser will upload it to viewers through the server.</p><input id="volunteer" type="file" accept="video/*"><button id="offer">Offer stream</button></details>'))
 const v=$('.picture video'),status=$('#status'),e=epoch
 const initialLog=initial.messages.join('\n')
 let logText=''
 modal.classList.add('screening')
 if(!owner)modal.classList.add('viewer','cinema')
 const hostedFilm=owner&&room.item&&films.find(f=>f.id===room.item)
 if(hostedFilm)finishPlayback=rememberPlayback(v,hostedFilm,'room')
 closeCall=roomCall(room,v,initial.relay)
 const depart=()=>session.stop()
 window.addEventListener('pagehide',depart)
 departRoom=()=>{window.removeEventListener('pagehide',depart);depart()}
 let isReady=false,previous='',seen=new Set()
 $('#ready').onclick=ev=>{
   isReady=!isReady
   ev.currentTarget.setAttribute('aria-pressed',String(isReady))
   ev.currentTarget.textContent=isReady?'✓ Ready · Undo':'I’m ready'
   session.send({kind:'viewer_ready',value:isReady})
 }
 $('#focus').onclick=ev=>{
   const wide=modal.classList.toggle('cinema')
   requestAnimationFrame(()=>{if(v.isConnected)v.closest('.picture').scrollIntoView({block:'nearest'})})
   ev.currentTarget.textContent=wide?'Show chat':'Cinema mode'
   ev.currentTarget.setAttribute('aria-pressed',String(wide))
 }
 if(!owner){
   $('#heading').textContent=initial.title
   $('#heading').after(Object.assign(document.createElement('span'),{className:'attendance'}))
   const bar=$('.callBar'),chat=$('#focus')
   chat.className='guestTool'
   chat.setAttribute('aria-expanded','false')
   chat.title='Chat, reactions and ready status'
   chat.removeAttribute('aria-pressed')
   const options=document.createElement('button')
   options.className='guestTool'
   options.setAttribute('aria-expanded','false')
   options.title='Audio, subtitles and camera display'
   options.innerHTML='<i data-lucide="sliders-horizontal"></i>Options'
   chat.innerHTML='<i data-lucide="message-circle"></i>Chat'
   bar.prepend(chat)
   bar.insertBefore(options,$('.callBar span'))
   $('.social form').before($('#reactions'))
   $('.joinCall').innerHTML='<i data-lucide="mic"></i>Join voice'
   if(initial.relay&&$('.callBar span:not([role])')){
     const info=$('.callBar span:not([role])')
     info.className='relayInfo'
     info.textContent='Camera off · Calls via room server'
     $('.callBar [role=status]').textContent=''
   }
   lucide.createIcons()
   function settings(open){
     modal.classList.toggle('optionsOpen',open)
     options.setAttribute('aria-expanded',String(open))
     if(open)$('.tracks')?.scrollIntoView({block:'nearest'})
   }
   options.onclick=()=>settings(!modal.classList.contains('optionsOpen'))
   chat.onclick=()=>{
     const collapsed=modal.classList.toggle('cinema')
     chat.setAttribute('aria-expanded',String(!collapsed))
     chat.classList.remove('unread')
     settings(false)
     if(!collapsed)$('#log').scrollTop=$('#log').scrollHeight
     const target=collapsed?$('.picture'):$('.social')
     target.scrollIntoView({block:'nearest'})
   }
 }
 for(const emoji of ['😂','❤️','😮','👏','🔥']){
   const btn=document.createElement('button')
   btn.textContent=emoji
   btn.onclick=async()=>{
     try{session.send({kind:'reaction',emoji})}
     catch{if(e===epoch)status.textContent='Reaction could not be sent.'}
   }
   $('#reactions').append(btn)
 }
 function updateSocial(data){
   const snapshot=JSON.stringify(data.people)
   if(snapshot!==previous){
     previous=snapshot
     if(!owner)$('.attendance').textContent=data.people.length+' here'
     $('#count').textContent=data.people.filter(p=>p.ready).length+' / '+data.people.length+' ready'
     $('#people').replaceChildren(...data.people.map(p=>{
       const row=document.createElement('div')
       const name=document.createElement('span'),state=document.createElement('span')
       name.textContent=p.name+(p.owner?' · Host':'')
       state.textContent=p.ready?'✓ Ready':'Waiting'
       row.append(name,state)
       return row
     }))
   }
   for(const reaction of data.reactions){
     if(seen.has(reaction.id))continue
     const tag=document.createElement('span')
     tag.textContent=reaction.emoji+' '+reaction.name
     $('#burst').append(tag)
     setTimeout(()=>tag.remove(),2400)
   }
   seen=new Set(data.reactions.map(x=>x.id))
 }

 $('#file').textContent=initial.title
 if(owner){
 $('#inviteRow').hidden=false
 $('#invite').value=room.invite
 if(config.tunnel)monitorInvite(room.code)
 $('#copy').onclick=async()=>{
 try{await navigator.clipboard.writeText($('#invite').value);$('#copy').textContent='Copied'}
 catch{$('#invite').select();$('#copy').textContent='Select & copy'}
 }
 }else if($('#offer')){
   $('#offer').onclick=()=>session.volunteer($('#volunteer').files[0])
 }
 $('#accept').onclick=()=>session.decide(true)
 $('#decline').onclick=()=>session.decide(false)
 $('#reset').onclick=()=>session.send({kind:'handoff',reset:true})
 $('form').onsubmit=ev=>{
   ev.preventDefault();const input=$('form input')
   if(session.send({kind:'chat',text:input.value}))input.value=''
 }
 session.start(v,data=>{
   if(e!==epoch)return
   updateSocial(data)
   const text=data.messages.join('\n')
   if(!owner&&modal.classList.contains('cinema')&&text!==logText&&text!==initialLog)$('#focus').classList.add('unread')
   if(text!==logText){const log=$('#log');log.textContent=logText=text;log.scrollTop=log.scrollHeight}
 })
}
if(!config.guest)cards($('article'),[0,1,2,3,4,5])
const nav=[()=>scrollTo(0,0),()=>library(),rooms,()=>library(true)]
document.querySelectorAll('header strong,header span').forEach((el,i)=>action(el,nav[i]))
Object.entries({house:'Home',library:'Library',users:'Rooms',bookmark:'My list'}).forEach(([icon,name],i)=>{
 const el=document.createElement('div');el.innerHTML='<i data-lucide="'+icon+'"></i>'+name
 action(el,nav[i]);$('footer').append(el)
})
action($('#search'),()=>library());action($('#recentHead span'),()=>library());action($('header button'),rooms)
action($('main button'),rooms);action($('main button:nth-child(2)'),()=>play())
action($('main button:last-child'),()=>{save(6);library(true)})
lucide.createIcons()
if(saved.includes(6))$('main button:last-child svg').setAttribute('fill','white')
if(admin){$('#jfBar').hidden=false;nativeLibrary?nativeStart():refreshFilms()}
if(entry.has('join')||config.guest)rooms()
