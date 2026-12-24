// The roster is authoritative. Opening a sheet never grants a permission.
function roomControls({room,owner,send,state,playbackAction,offerMovie}){
 const rights=[
   ['play','Play and pause'],['skip','Skip 10 seconds forward or back'],
   ['seek','Jump to a timestamp'],['speed','Change playback speed'],
   ['movie','Share a movie from their device'],['remove','Remove other guests']
 ]
 const el=(tag,text,cls)=>{
   const item=document.createElement(tag)
   if(text)item.textContent=text
   if(cls)item.className=cls
   return item
 }
 const button=(text,fn,cls)=>{
   const b=el('button',text,cls)
   b.type='button';b.onclick=fn
   return b
 }
 const sheet=el('dialog')
 sheet.id='roomTools'
 sheet.setAttribute('aria-labelledby','toolsTitle')
 document.body.append(sheet)
 const close=()=>{sheet.close();sheet.replaceChildren();editing=null}
 const menu=document.querySelector('#viewerList')
 const launch=button('Controls',()=>openControls(),'controlsButton')
 launch.hidden=true
 document.querySelector('#readyToggle').before(launch)
 let grants=[],editing=null,me,feedbackTimer
 // Keep delegated actions inside the fullscreen wrapper. Use the same
 // server-authorized commands as the Controls sheet, never local seeks.
 const bar=el('div',null,'guestBar')
 bar.hidden=true
 const act=(key,value)=>{if(grants.includes(key)&&state().source)playbackAction(key,value)}
 const toggle=button('Play',()=>act('play',state().paused),'guestPlay')
 const back=button('−10',()=>act('skip',-10),'guestBack')
 const ahead=button('+10',()=>act('skip',10),'guestAhead')
 back.setAttribute('aria-label','Back 10 seconds')
 ahead.setAttribute('aria-label','Forward 10 seconds')
 const seek=el('input')
 seek.type='range';seek.min=0;seek.step='0.1'
 seek.setAttribute('aria-label','Seek movie')
 let dragging=false
 seek.oninput=()=>{dragging=true}
 seek.onchange=()=>{dragging=false;act('seek',Number(seek.value))}
 seek.onblur=seek.onpointercancel=()=>{dragging=false}
 bar.append(back,toggle,ahead,seek)
 if(!owner){
   document.querySelector('#screen .viewer').before(bar)
   document.querySelector('#screen video').addEventListener('timeupdate',sync)
 }
 const notice=el('p')
 notice.id='permissionNotice';notice.setAttribute('role','status')
 document.querySelector('#roomHeader').after(notice)
 function announce(text){
   clearTimeout(feedbackTimer)
   notice.textContent=text
   feedbackTimer=setTimeout(()=>notice.textContent='',5000)
 }
 function open(title){
   const heading=el('h2',title)
   heading.id='toolsTitle'
   const x=button('×',close,'toolsClose')
   x.setAttribute('aria-label','Close controls')
   const row=el('div')
   row.append(heading,x)
   menu.open=false
   sheet.replaceChildren(row)
   sheet.showModal()
   x.focus({preventScroll:true})
 }
 sheet.oncancel=e=>{e.preventDefault();close()}
 function remove(target){
   if(confirm('Remove '+target.name+' from the room? They can still return with an invite.')){
     send({kind:'remove_guest',to:target.id})
     close()
   }
 }
 function manage(target){
   editing=target.id
   open(target.name)
   if(owner){
     const description=target.requesting?'Requested control. Choose what to allow.':'Choose what this guest can do until they leave.'
     sheet.append(el('p',description))
     const choices=el('div',null,'grantList')
     for(const [key,title] of rights){
       const label=el('label',title)
       const input=el('input')
       input.type='checkbox';input.value=key
       input.checked=target.grants.includes(key)
       label.append(input);choices.append(label)
     }
     function save(allow){
       if(target.sharing&&!allow.includes('movie')&&!confirm('Stop this movie and remove sharing permission?'))return
       send({kind:'permissions',to:target.id,allow})
       close()
     }
     const actions=el('div',null,'toolsActions')
     if(target.grants.length)actions.append(button('Revoke all',()=>save([]),'revokeAll'))
     else if(target.requesting)actions.append(button('Decline',()=>save([])))
     actions.append(button('Save permissions',()=>save([...choices.querySelectorAll(':checked')].map(x=>x.value)),'toolsPrimary saveGrants'))
     sheet.append(choices,actions)
   }
   sheet.append(button('Remove guest',()=>remove(target),'removeGuest'))
 }
 function openControls(){
   if(!grants.length)return
   editing=room.viewer
   open('Your controls')
   const group=el('div',null,'guestActions')
   if(state().source){
     if(grants.includes('play')){
       const b=button('',()=>playbackAction('play',state().paused),'remotePlay')
       group.append(b)
     }
     if(grants.includes('skip')){
       group.append(button('−10 s',()=>playbackAction('skip',-10),'skipBack'),
                    button('+10 s',()=>playbackAction('skip',10),'skipAhead'))
     }
     if(group.childElementCount)sheet.append(group)
     if(grants.includes('seek')){
       const time=el('input'),row=el('div',null,'toolsActions')
       time.placeholder='mm:ss';time.setAttribute('aria-label','Movie timestamp')
       const jump=()=>{
         const raw=time.value.trim()
         if(!/^\d{1,6}(?::[0-5]\d){0,2}$/.test(raw)){
           time.setCustomValidity('Enter seconds or a time like 2:30.')
           time.reportValidity()
           return
         }
         playbackAction('seek',raw.split(':').reduce((t,x)=>t*60+Number(x),0))
         time.value=''
       }
       time.oninput=()=>time.setCustomValidity('')
       time.onkeydown=e=>{if(e.key==='Enter')jump()}
       row.append(time,button('Jump',jump,'remoteJump'));sheet.append(row)
     }
     if(grants.includes('speed')){
       const label=el('label','Playback speed','speedChoice'),speed=el('select')
       for(const n of [.5,.75,1,1.25,1.5,2])speed.add(new Option(n+'×',String(n)))
       speed.onchange=()=>playbackAction('speed',Number(speed.value))
       label.append(speed);sheet.append(label)
     }
   }else sheet.append(el('p','Waiting for a movie.'))
   if(grants.includes('movie')){
     const input=el('input'),label=el('label','Choose a movie','chooseShared')
     input.type='file';input.accept='video/*';input.id='shareFile'
     const info=el('p',room.relay?'Viewers can save a copy. Share only with people you trust and keep this tab open.':'This tab will stream directly to everyone. Keep it open while sharing.')
     const error=el('p',null,'shareError')
     error.setAttribute('role','alert')
     const share=button('Share movie',async()=>{
       const f=input.files[0]
       if(!f)return
       input.disabled=share.disabled=true
       error.textContent='Checking movie…'
       try{
         await offerMovie(f,()=>sheet.open&&input.isConnected&&grants.includes('movie'))
         if(input.isConnected)close()
       }catch(err){
         input.disabled=share.disabled=false
         error.textContent=err.message
       }
     },'toolsPrimary shareMovie')
     share.disabled=true
     input.onchange=()=>{error.textContent='';share.disabled=!input.files.length}
     label.append(input);sheet.append(label,info,error,share)
     if(me.sharing)sheet.append(button('Stop sharing',()=>{
       send({kind:'stop_sharing',generation:state().generation});close()
     },'stopSharing'))
   }
   if(grants.includes('remove'))sheet.append(el('p','Select a guest in the people list to remove them.'))
   sync()
 }
 function sync(){
   if(!owner){
     const s=state()
     back.hidden=ahead.hidden=!grants.includes('skip')
     toggle.hidden=!grants.includes('play')
     toggle.textContent=s.paused?'Play':'Pause'
     seek.hidden=!grants.includes('seek')||!(s.duration>0)
     bar.hidden=!s.source||(back.hidden&&toggle.hidden&&seek.hidden)
     if(!seek.hidden&&!dragging){
       seek.max=String(s.duration)
       seek.value=String(s.currentTime)
     }
   }
   if(!sheet.open||editing!==room.viewer)return
   const play=sheet.querySelector('.remotePlay'),speed=sheet.querySelector('select')
   if(play)play.textContent=state().paused?'Play':'Pause'
   if(speed&&document.activeElement!==speed)speed.value=String(state().rate)
 }
 function roster(people){
   me=people.find(p=>p.id===room.viewer)
   if(!me)return
   if(editing&&!people.some(p=>p.id===editing))close()
   if(me.grants.join()!==grants.join()){
     grants=me.grants;dragging=false;sync()
     if(sheet.open)close()
     launch.hidden=!grants.length
     announce(grants.length?'Your playback permissions changed.':'The host removed your controls.')
   }
   const requests=people.filter(p=>p.requesting)
   if(owner&&requests.some(p=>!lastRequests.has(p.id))){
     announce(requests.map(p=>p.name).join(', ')+' requested control. Open the people list.')
   }
   lastRequests=new Set(requests.map(p=>p.id))
   menu.classList.toggle('hasRequest',owner&&requests.length>0)
 }
 let lastRequests=new Set()
 function row(member,li,name,badge){
   if(member.grants.length)name.append(el('small','Controller','controllerBadge'))
   if(member.sharing&&!member.host)name.append(el('small','Sharing','sharingBadge'))
   if(owner&&member.requesting)name.append(el('small','Requested control','requestBadge'))
   if(!member.host&&member.id!==room.viewer&&(owner||grants.includes('remove'))){
     const b=button('',()=>manage(member),'manageGuest')
     b.append(name,badge,el('span','›'))
     li.append(b)
   }else li.append(name,badge)
 }
 function footer(list){
   if(owner||!me||grants.length)return
   const li=el('li')
   const ask=button(me.requesting?'Request sent':'Request control',()=>{
     if(send({kind:'request_control'})){ask.disabled=true;menu.open=false}
   },'askControl')
   ask.disabled=me.requesting
   li.append(ask);list.append(li)
 }
 return {roster,row,footer,sync,announce,
   changed(){dragging=false;if(sheet.open)close()},
   stop(){
     document.querySelector('#screen video')?.removeEventListener('timeupdate',sync)
     bar.remove();clearTimeout(feedbackTimer);close();sheet.remove();launch.remove();notice.remove()}}
}
