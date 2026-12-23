// The movie is the only media element that receives playback shortcuts.
function cinemaPlayer(v,role){
 const host=role!=='guest',party=role!=='solo',box=v.parentElement
 const controller=new AbortController()
 const on=(obj,event,fn)=>obj.addEventListener(event,fn,{signal:controller.signal})
 const ui=element('section','playerHUD')
 const button=(id,icon,label)=>`<button type="button" data-act="${id}" title="${label}" aria-label="${label}"><i data-lucide="${icon}"></i></button>`
 ui.innerHTML=`<section class="playerTop"><span></span><strong dir="auto"></strong></section>
 <section class="playerMid">${host?button('back','rotate-ccw','Back 10 seconds'):''}
 ${button('play','play','Play')}${host?button('next','rotate-cw','Forward 10 seconds'):''}</section>
 <output class="playerMessage" aria-live="polite"></output>
 <section class="playerBottom">
 <input class="timeline" aria-label="Movie position" type="range" min="0" max="100" step="0.1" value="0">
 <section class="playerTools">${button('mute','volume-2','Mute')}
 <input class="loudness" type="range" aria-label="Movie volume" min="0" max="1" step=".05">
 <time></time><span class="toolSpace"></span>
 ${party?button('talk','message-circle','Room chat and voice'):''}
 ${button('settings','captions','Audio and subtitles')}
 ${button('pip','picture-in-picture-2','Picture in picture')}
 ${button('full','maximize','Fullscreen')}</section></section>`
 box.classList.add('cinemaBox')
 box.append(ui)
 lucide.createIcons()
 const q=sel=>ui.querySelector(sel),act=id=>q('[data-act="'+id+'"]')
 const seek=q('.timeline'),volume=q('.loudness'),notice=q('output'),time=q('time')
 const play=act('play'),mute=act('mute'),full=act('full'),pip=act('pip')
 let hideTimer,messageTimer,touchTimer,lastTap=0,lastSide,drag=false,remote=null,pane,restore
 const fullscreen=()=>document.fullscreenElement===box
 const sound=()=>v.extraSound||v
 function icon(b,id,title){
   if(b.dataset.icon===id)return
   b.dataset.icon=id;b.title=title;b.setAttribute('aria-label',title)
   b.innerHTML='<i data-lucide="'+id+'"></i>'
   lucide.createIcons()
 }
 function reveal(){
   ui.classList.remove('sleep');clearTimeout(hideTimer)
   hideTimer=setTimeout(()=>{
     if(!v.paused&&!drag&&!pane&&!ui.querySelector(':focus-visible'))ui.classList.add('sleep')
   },2700)
 }
 function flash(text){
   reveal();notice.textContent=text;clearTimeout(messageTimer)
   messageTimer=setTimeout(()=>notice.textContent='',1200)
 }
 function title(){
   q('.playerTop span').textContent=role==='solo'?'AFTERHOURS':host?'HOST':'WATCHING TOGETHER'
   q('.playerTop strong').textContent=party?$('#file').textContent:v.movieName||$('#heading').textContent
 }
 function paint(range,value){
   range.style.setProperty('--played',Math.min(100,Math.max(0,100*value))+'%')
 }
 function progress(){
   const duration=remote?.duration||v.duration,position=remote?.time??v.currentTime
   const valid=Number.isFinite(duration)&&duration>0
   seek.disabled=!valid||!host
   if(drag)return
   seek.max=valid?duration:1
   seek.value=valid?position:0
   paint(seek,valid?position/duration:0)
   time.textContent=clock(position||0)+(valid?' / '+clock(duration):'')
   seek.setAttribute('aria-valuetext',time.textContent)
 }
 function render(){
   title();progress()
   const audio=sound(),silent=audio.muted||audio.volume===0
   icon(mute,silent?'volume-x':'volume-2',silent?'Unmute':'Mute')
   volume.value=silent?0:audio.volume;paint(volume,volume.value)
   play.hidden=!host&&(!v.paused||remote?.value!==false)
   icon(play,v.paused?'play':'pause',v.paused?'Play':'Pause')
   icon(full,fullscreen()?'minimize':'maximize',fullscreen()?'Exit fullscreen':'Fullscreen')
   pip.hidden=!document.pictureInPictureEnabled||!v.requestPictureInPicture||!v.videoWidth
   if(party)act('talk').hidden=!fullscreen()
 }
 function toggle(){
   if(!host&&remote?.value!==false)return flash('The host controls playback')
   if(!v.srcObject&&!v.currentSrc&&!v.src)return flash('Choose a movie first')
   if(v.paused)v.play().catch(()=>flash('Waiting for video'))
   else if(host)v.pause()
 }
 function skip(by){
   if(!host||!Number.isFinite(v.duration))return
   v.currentTime=Math.max(0,Math.min(v.duration,v.currentTime+by))
   flash(by>0?'+10 s':'−10 s')
 }
 function setVolume(n){
   const a=sound();a.muted=false;a.volume=Math.max(0,Math.min(1,n));render()
   const slider=document.querySelector('.external input[type=range]')
   if(slider&&v.extraSound)slider.value=a.volume
 }
 mute.onclick=()=>{const a=sound();if(!a.volume)setVolume(.5);else a.muted=!a.muted;render()}
 volume.oninput=()=>setVolume(Number(volume.value))
 seek.oninput=()=>{drag=true;paint(seek,seek.value/seek.max);time.textContent=clock(Number(seek.value))+' / '+clock(Number(seek.max))}
 seek.onchange=()=>{drag=false;if(host&&Number.isFinite(v.duration))v.currentTime=Number(seek.value);progress()}
 seek.onpointercancel=seek.onblur=()=>{drag=false;progress()}
 play.onclick=toggle
 if(host){act('next').onclick=e=>{if(e.detail<2)skip(10)};act('back').onclick=e=>{if(e.detail<2)skip(-10)}}
 full.onclick=async()=>{
   try{
     if(fullscreen())await document.exitFullscreen()
     else if(box.requestFullscreen)await box.requestFullscreen()
     else if(v.webkitEnterFullscreen)v.webkitEnterFullscreen()
     else flash('Fullscreen unavailable')
   }catch{flash('Fullscreen unavailable')}
 }
 pip.onclick=async()=>{
   try{
     if(document.pictureInPictureElement===v)await document.exitPictureInPicture()
     else await v.requestPictureInPicture()
   }catch{flash('Picture in picture unavailable')}
 }
 function dismiss(){
   if(!pane)return
   restore?.();restore=null;pane.remove();pane=null;reveal()
 }
 function drawer(chat){
   dismiss()
   const node=chat?$('.social'):$('.tracks')
   if(!node)return flash('Choose a movie first')
   const marker=document.createComment('player panel')
   node.before(marker)
   pane=element('dialog','playerPane')
   pane.innerHTML='<section><h3></h3><button type="button" aria-label="Done">Done</button></section>'
   pane.querySelector('h3').textContent=chat?'Watch party':'Audio & subtitles'
   pane.setAttribute('aria-label',pane.querySelector('h3').textContent)
   const bar=chat?$('.callBar'):null
   if(bar)pane.append(bar)
   pane.append(node)
   restore=()=>{
     if(node.isConnected)marker.replaceWith(node)
     else marker.remove()
     if(bar){if(fullscreen())box.append(bar);else box.after(bar)}
   }
   pane.querySelector('button').onclick=dismiss
   pane.oncancel=e=>{e.preventDefault();dismiss()}
   if(!chat){
     const styles=element('section','captionStyles')
     styles.innerHTML='<label>Subtitle size<select><option value="3">Small</option><option value="4.5">Medium</option><option value="6">Large</option></select></label><label>Subtitle color<select><option value="white">White</option><option value="#ffe493">Warm yellow</option><option value="#bdeaff">Ice blue</option></select></label>'
     const [size,color]=styles.querySelectorAll('select')
     size.value=v.style.getPropertyValue('--sub-size')||'4.5'
     color.value=v.style.getPropertyValue('--sub-color')||'white'
     size.onchange=()=>v.style.setProperty('--sub-size',size.value)
     color.onchange=()=>v.style.setProperty('--sub-color',color.value)
     pane.append(styles)
   }
   box.append(pane);pane.showModal()
   if(chat)pane.querySelector('form input')?.focus()
 }
 act('settings').onclick=()=>drawer(false)
 if(party)act('talk').onclick=()=>drawer(true)
 on(document,'fullscreenchange',()=>{dismiss();render();reveal()})
 on(document,'keydown',e=>{
   if(e.defaultPrevented||!modal.open||pane||e.altKey||e.metaKey||e.ctrlKey||document.querySelectorAll('dialog[open]').length>1)return
   if(e.target.closest('input,select,textarea,[contenteditable]')||e.key===' '&&e.target.closest('button:focus-visible'))return
   const key=e.key.toLowerCase()
   const actions={m:()=>mute.click(),f:()=>full.click(),c:()=>act('settings').click(),arrowup:()=>setVolume(sound().volume+.05),arrowdown:()=>setVolume(sound().volume-.05)}
   if(host)Object.assign(actions,{' ':toggle,k:toggle,arrowleft:()=>skip(-10),arrowright:()=>skip(10)})
   if(Object.hasOwn(actions,key)){e.preventDefault();reveal();actions[key]()}
 })
 on(ui,'pointermove',e=>{if(e.pointerType==='mouse')reveal()})
 on(ui,'pointerdown',e=>{if(e.target.closest('input,button'))reveal()})
 on(ui,'focusin',reveal)
 on(ui,'focusout',reveal)
 on(ui,'click',e=>{
   if(e.target.closest('input,button'))return
   const rect=ui.getBoundingClientRect(),x=(e.clientX-rect.left)/rect.width
   const side=x<.4?-1:x>.6?1:0
   const now=performance.now()
   if(e.pointerType==='touch'||e.sourceCapabilities?.firesTouchEvents){
     if(host&&side&&side===lastSide&&now-lastTap<340){
       clearTimeout(touchTimer);lastTap=0;skip(side*10);return
     }
     lastTap=now;lastSide=side
     if(ui.classList.contains('sleep'))reveal()
     else{clearTimeout(touchTimer);touchTimer=setTimeout(()=>{if(!v.paused)ui.classList.add('sleep')},345)}
   }else{
     reveal()
     if(host)toggle()
   }
 })
 for(const ev of ['volumechange','loadedmetadata','durationchange','emptied','playing','pause','ended','soundchange'])on(v,ev,()=>{render();if(ev!=='volumechange')reveal()})
 on(v,'timeupdate',progress)
 v.playerClock=m=>{remote=m;render()}
 v.playerReset=()=>{dismiss();remote=null;render();reveal()}
 v.disposePlayer=()=>{controller.abort();dismiss();clearTimeout(hideTimer);clearTimeout(messageTimer);clearTimeout(touchTimer)}
 v.controls=false
 render();reveal()
}
