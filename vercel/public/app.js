const $=s=>document.querySelector(s), modal=$('dialog'), panel=$('#panel')
const titles=['Dune: Part Two','The Dark Knight','Fight Club','The Godfather','Oppenheimer','The Fellowship of the Ring','Interstellar']
let saved=[],timer,url,epoch=0
try{saved=JSON.parse(localStorage.afterhours||'[]')}catch{}
let exitGuard,returnRoom,closeCall,finishPlayback,departRoom
function clean(){
 exitGuard?.dispose();exitGuard=null
 $('#minimizeGuest')?.remove()
 pendingSocket?.close();pendingSocket=null
 finishPlayback?.();finishPlayback=null
 closeCall?.();closeCall=null
 departRoom?.();departRoom=null
 epoch++;clearInterval(timer);modal.classList.remove('filmSheet','screening','cinema','viewer','invited','optionsOpen')
 modal.querySelector('.attendance')?.remove()
 if($('video')){const old=$('video');old.disposePlayer?.();old.disposeTracks?.();old.pause();old.removeAttribute('src');old.load()}
 if(url)URL.revokeObjectURL(url)
 panel.replaceChildren()
}
modal.onclose=()=>{
 if(modal.open||returnRoom)return
 if(config.guest)rooms()
 else clean()
}
modal.oncancel=e=>{
 if(exitGuard||modal.classList.contains('invited'))e.preventDefault()
 exitGuard?.ask()
}
$('#closeDialog').onclick=()=>exitGuard?exitGuard.ask():modal.close()

// While minimized the live player still owns the dialog. Bring it back
// before opening a different movie, so browsing cannot silently end a room.
document.addEventListener('click',ev=>{
 if(!returnRoom||ev.target.closest('#liveRooms,#roomAlerts'))return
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
 show(film.title,'<div class="picture"><video controls playsinline></video></div><p id="status">Opening movie…</p>')
 const player=$('video'),note=$('#status')
 cinemaPlayer(player,'solo')
 const error=()=>note.textContent='Can’t play this file directly. Choose a browser-compatible file.'
 try{
   const src=film.src
   if(!player.isConnected)return
   player.onerror=error
   player.onloadedmetadata=()=>note.textContent='Direct play'
   finishPlayback=rememberPlayback(player,film,restart)
   trackControls(player,src,{onAudio:alt=>note.textContent=alt?'Alternate audio':'Direct play'})
   player.src=src
   player.play().catch(()=>{if(!player.error)note.textContent='Press play to start.'})
 }catch{error()}
}
function library(list=false){
 show(list?'My list':'Library','<div><input placeholder="Search films" aria-label="Search films"><button data-action="play">Open video</button></div><article></article>')
 const input=$('dialog input')
 input.oninput=()=>jfCards($('dialog article'),films.filter(f=>(!list||saved.includes(f.id))&&f.title.toLowerCase().includes(input.value.toLowerCase())))
 input.oninput();input.focus()
}
const entry=new URLSearchParams(location.hash.slice(1))
const nativeLibrary=true
let profile='Stark'
try{profile=localStorage.ahProfile||profile}catch{}
function persist(){
 try{localStorage['ah:'+profile]=JSON.stringify({saved,historyMap})}catch{}
}
function nativeStart(){
 $('#jfBar').hidden=false
 const note=$('#jfNote'),pick=$('#refreshFilms')
 pick.textContent='Add movies'
 const folder=element('button','','Open folder')
 const profiles=element('button','',profile)
 profiles.onclick=()=>{
   const name=prompt('Switch local profile',profile)?.trim().slice(0,24)
   if(!name)return
   localStorage.ahProfile=name;location.reload()
 }
 pick.after(folder,profiles)
 metadata=movieMetadata()
 try{const data=JSON.parse(localStorage['ah:'+profile]);saved=data.saved;historyMap=data.historyMap}catch{}
 const art=new Map()
 function browse(directory){
   const input=element('input')
   input.type='file';input.multiple=true;input.accept='video/*,image/jpeg,image/png,image/webp'
   if(directory)input.webkitdirectory=true
   input.onchange=()=>{
     const key=f=>(f.webkitRelativePath||f.name).replace(/\.[^.]+$/,'').toLowerCase()
     for(const f of input.files)if(/\.(jpg|jpeg|png|webp)$/i.test(f.name))art.set(key(f),URL.createObjectURL(f))
     for(const f of input.files){
       if(!/\.(mp4|webm|m4v|mov|mkv|ogv)$/i.test(f.name))continue
       const id=key(f)+':'+f.size
       if(films.some(item=>item.id===id))continue
       const title=f.name.replace(/\.[^.]+$/,'').replace(/[._]/g,' ')
       films.push({id,title,file:f,src:URL.createObjectURL(f),genres:[],cast:[],directors:[],prepared:true,overview:'On this device · '+Math.ceil(f.size/1048576)+' MB'})
     }
     if(!films.length){note.textContent='Choose a folder with MP4 or WebM movies.';return}
     for(const f of films){
       f.art=art.get(key(f.file))
       f.wideArt=art.get(key(f.file)+'-backdrop')
     }
     metadata.import()
     document.body.classList.add('jf')
     $('main button:last-child').hidden=false
     buildDashboard()

   }
   input.click()
 }
 pick.onclick=()=>browse(false);folder.onclick=()=>browse(true)
 note.textContent='Local library'
 $('main small').textContent='PRIVATE SCREENING'
 $('h1').textContent='Movie night.'
 $('main span').textContent='AfterHours   /   Watch together'
 $('main mark').hidden=true
 $('main p').textContent='Choose a movie on this device and share an invite. Friends can stream it or sync their own copy.'
 $('main button:last-child').hidden=true
 $('body>article').replaceChildren()
 $('#recentHead h2').textContent='Your movies'
 $('body>article').textContent='Add movies to find posters and cast. Reopen the folder after refreshing to restore your library.'
 renderProgress()
}
function attachVideo(v,file){
 if(!file)return
 if(url)URL.revokeObjectURL(url)
 v.movieName=file.name
 trackControls(v,'local')
 v.src=url=URL.createObjectURL(file)
 v.play().catch(()=>{})
}
function play(){
 show('Play solo','<div class="picture"><video controls playsinline></video></div><div><input type="file" accept="video/*" aria-label="Choose local video"><button id="demo">Try test clip</button></div><p id="status">Choose a local video or try the 40-second clip.</p>')
 const v=$('video')
 v.onerror=()=>$('#status').textContent='Try WebM or a compatible MP4.'
 $('dialog input').onchange=ev=>attachVideo(v,ev.target.files[0])
 cinemaPlayer(v,'solo')
 $('#demo').onclick=()=>{v.movieName='Test clip';trackControls(v,'local');v.src='Room-test.webm';v.play().catch(()=>{})}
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
 const codeButton=element('button','','Copy server code')
 codeButton.id='copyCode'
 $('#copy').after(codeButton)
 codeButton.onclick=async()=>{
   try{await navigator.clipboard.writeText(room.code);codeButton.textContent='Code copied'}
   catch{prompt('Copy this server code',room.code)}
 }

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
 cinemaPlayer(v,owner?'host':'guest')
 session.start(v,data=>{
   if(e!==epoch)return
   updateSocial(data)
   const text=data.messages.join('\n')
   if(!owner&&modal.classList.contains('cinema')&&text!==logText&&text!==initialLog)$('#focus').classList.add('unread')
   if(text!==logText){const log=$('#log');log.textContent=logText=text;log.scrollTop=log.scrollHeight}
 })
}

if(config.guest){
 rooms()
}else if(entry.has('join')){
 location.replace('/guest'+location.hash)
}else{
const nav=[()=>scrollTo(0,0),()=>library(),rooms,()=>library(true)]
document.querySelectorAll('header strong,header span').forEach((el,i)=>action(el,nav[i]))
Object.entries({house:'Home',library:'Library',users:'Rooms',bookmark:'My list'}).forEach(([icon,name],i)=>{
 const el=document.createElement('div');el.innerHTML='<i data-lucide="'+icon+'"></i>'+name
 action(el,nav[i]);$('footer').append(el)
})
action($('#search'),()=>library());action($('#recentHead span'),()=>library());action($('header button'),rooms)
action($('main button'),rooms);action($('main button:nth-child(2)'),()=>play())

lucide.createIcons()
if(saved.includes(6))$('main button:last-child svg').setAttribute('fill','white')
nativeStart()
}

// Pasting another invite into the same guest tab only changes the URL fragment.
if(config.guest)window.addEventListener('hashchange',()=>{
 if(exitGuard||returnRoom){
   history.replaceState(null,'',location.pathname+'#'+entry.toString())
   return
 }
 const params=new URLSearchParams(location.hash.slice(1))
 for(const key of ['join','sync']){
   if(params.has(key))entry.set(key,params.get(key))
   else entry.delete(key)
 }
 rooms()
})
