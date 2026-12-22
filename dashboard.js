// The owner can resume privately without changing the shared room clock.
let historyMap={},slides=[],slideIndex=0,rotation,roomRequest=0
let autoSlide=!matchMedia('(prefers-reduced-motion: reduce)').matches
const historyKey='afterhours.progress.v2'
function element(tag,cls,text){
  const el=document.createElement(tag)
  el.className=cls
  if(text!==undefined)el.textContent=text
  return el
}
function clock(seconds){
  const s=Math.floor(seconds)
  return [Math.floor(s/3600)||null,Math.floor(s/60)%60,s%60].filter(n=>n!==null)
    .map((n,i)=>i?String(n).padStart(2,'0'):String(n)).join(':')
}
function restoreHistory(){
  try{
    const data=JSON.parse(localStorage.getItem(historyKey)||'{}')
    if(data&&typeof data==='object'&&!Array.isArray(data))historyMap=data
  }catch{}
}
function progress(f){
  const local=historyMap[f.id], updated=Date.parse(f.lastPlayed)||0
  const remote={time:f.position,total:f.duration,updated}
  const p=(!local||updated>local.updated)&&remote.time>0?remote:local
  return p&&Number.isFinite(p.time)&&p.time>=3&&Number.isFinite(p.total)&&p.total-p.time>Math.min(60,p.total*.05)?p:null
}
function rememberPlayback(video,f,restart){
  const previous=progress(f)
  let last=0,started=false
  const save=()=>{
    const time=video.currentTime,total=Number.isFinite(video.duration)?video.duration:f.duration
    if(!started||video.switchingTrack||video.seeking||!Number.isFinite(total)||total<=0)return
    if(time<3&&!video.ended&&restart!==true)return
    if(video.ended||time<3||total-time<=Math.min(60,total*.05))historyMap[f.id]={updated:Date.now()}
    else historyMap[f.id]={time,total,updated:Date.now()}
    try{localStorage.setItem(historyKey,JSON.stringify(historyMap))}catch{}
    last=Date.now()
  }
  video.addEventListener('loadedmetadata',()=>{
    if(previous&&!restart&&previous.time<video.duration)video.currentTime=previous.time
  },{once:true})
  video.onplaying=()=>{started=true}
  video.ontimeupdate=()=>{if(Date.now()-last>4000)save()}
  video.onpause=video.onended=video.onseeked=save
  window.addEventListener('pagehide',save)
  return ()=>{
    save()
    window.removeEventListener('pagehide',save)
    video.onplaying=video.ontimeupdate=video.onpause=video.onended=video.onseeked=null
    renderProgress()
  }
}
function renderProgress(){
  const row=$('#resumeRow')
  row.replaceChildren()
  const items=films.filter(progress).sort((a,b)=>progress(b).updated-progress(a).updated)
  row.hidden=false
  if(!items.length){
    row.append(element('h2','','Continue watching'),element('p','emptyHistory',
      'Play a Jellyfin movie solo or host a room. After a few seconds, your place will appear here.'))
  }
  if(items.length){
    const rail=element('div','continueRail')
    row.append(element('h2','','Continue watching'),rail)
    for(const f of items){
      const p=progress(f),card=element('button','resumeCard')
      const still=element('div','still')
      if(f.backdrop||f.poster){
        const img=new Image()
        img.loading='lazy';img.alt='';img.src=f.backdrop||f.poster;img.onerror=()=>img.remove()
        still.append(img)
      }
      still.append(element('span','playDot','▶'))
      const line=element('progress','playLine')
      line.max=p.total;line.value=p.time
      const remaining=p.total-p.time
      card.append(still,line,element('span','resumeTitle',f.title),
        element('span','remaining',remaining<60?Math.ceil(remaining)+' sec left':Math.ceil(remaining/60)+' min left'))
      card.title='Resume '+f.title+' at '+clock(p.time)
      card.onclick=()=>solo(f)
      rail.append(card)
    }
  }
  if(featured)$('main button:nth-child(2)').textContent=progress(featured)?'Resume':'Play solo'
}
function jfDetails(f){
  const p=progress(f)
  show(f.title,'<div class="filmArt" hidden></div><div class="facts"></div><p></p><dl></dl><div class="filmButtons"><button id="single"></button><button id="party">Watch together</button><button id="save"></button></div>')
  modal.classList.add('filmSheet')
  if(f.backdrop||f.poster){
    const art=$('.filmArt'),img=new Image()
    img.alt='';img.onload=()=>{art.hidden=false};img.src=f.backdrop||f.poster;art.append(img)
  }
  for(const fact of [description(f),f.rating,f.score?'★ '+Number(f.score).toFixed(1)+' / 10':'']){
    if(fact)$('.facts').append(element('span','',fact))
  }
  $('#panel p').textContent=f.overview
  for(const [key,values] of [['Directed by',f.directors],['Starring',f.cast],['Genres',f.genres.length>3?f.genres:[]]]){
    if(values?.length)$('#panel dl').append(element('dt','',key),element('dd','',values.join(', ')))
  }
  $('#party').onclick=()=>rooms(f)
  $('#single').textContent=p?'Resume at '+clock(p.time):'Play solo'
  $('#single').onclick=()=>solo(f)
  if(p){
    const restart=element('button','','Start over')
    restart.onclick=()=>solo(f,true)
    $('#single').after(restart)
  }
  jfBookmark(f,$('#save'))
}
function pickSlide(i){
  slideIndex=(i+slides.length)%slides.length
  const f=featured=slides[slideIndex],hero=$('section')
  hero.style.setProperty('--art','none')
  if(f.backdrop){
    const img=new Image()
    img.onload=()=>{
      if(featured!==f)return
      hero.style.setProperty('--art','url("'+f.backdrop+'")')
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches)hero.animate([{opacity:.48},{opacity:1}],{duration:550})
    }
    img.src=f.backdrop
  }
  $('main small').textContent='TONIGHT’S PICK'
  $('h1').textContent=f.title
  $('main span').textContent=description(f)
  $('main mark').textContent=f.rating||''
  $('main mark').hidden=!f.rating
  $('main p').textContent=f.overview
  $('main button').onclick=()=>rooms(f)
  const soloButton=$('main button:nth-child(2)')
  soloButton.onclick=()=>solo(f)
  soloButton.textContent=progress(f)?'Resume':'Play solo'
  jfBookmark(f,$('main button:last-child'))
  action($('h1'),()=>jfDetails(f))
  $('h1').title='Movie details'
  document.querySelectorAll('.slideDot').forEach((dot,j)=>dot.setAttribute('aria-pressed',j===slideIndex))
}
function buildDashboard(){
  restoreHistory()
  clearInterval(rotation)
  $('#slider')?.remove()
  slides=films.filter(f=>f.backdrop).slice(0,5)
  if(!slides.length)slides=[films[0]]
  const nav=element('nav','')
  nav.id='slider'
  nav.setAttribute('aria-label','Featured movies')
  $('main').append(nav)
  if(slides.length>1){
    slides.forEach((f,i)=>{
      const dot=element('button','slideDot')
      dot.setAttribute('aria-label',f.title)
      dot.onclick=()=>pickSlide(i)
      nav.append(dot)
    })
    const pause=element('button','pauseSlide')
    function label(){
      pause.textContent=autoSlide?'Ⅱ':'▶'
      pause.setAttribute('aria-label',autoSlide?'Pause rotation':'Start rotation')
    }
    pause.onclick=()=>{autoSlide=!autoSlide;label()}
    label();nav.append(pause)
    rotation=setInterval(()=>{
      if(autoSlide&&!modal.open&&!document.hidden&&scrollY<220&&!$('main>div:last-of-type').matches(':focus-within, :hover'))pickSlide(slideIndex+1)
    },10000)
  }
  const more=element('button','filmInfo','Details  ›')
  more.onclick=()=>jfDetails(featured)
  nav.append(more)
  pickSlide(0)
  renderProgress()
  $('#recentHead h2').textContent='Recently added'
  jfCards($('body>article'),films.slice(0,12))
  const genres=new Map(),rows=$('#collections')
  for(const film of films)for(const genre of new Set(film.genres)){
    if(!genres.has(genre))genres.set(genre,[])
    genres.get(genre).push(film)
  }
  rows.replaceChildren()
  for(const [genre,items] of [...genres].sort((a,b)=>b[1].length-a[1].length)){
    if(items.length<2)continue
    const head=element('div','genreHead'),rail=element('div','genreRail')
    head.append(element('h2','',genre),element('em',''))
    const all=element('button','seeGenre',items.length+' films  ›')
    all.onclick=()=>{
      show(genre,'<article></article>')
      jfCards($('#panel article'),items)
    }
    head.append(all);rows.append(head,rail)
    jfCards(rail,items.slice(0,12))
  }
}
async function refreshRooms(){
  const seq=++roomRequest,row=$('#liveRooms')
  try{
    const list=await api('active',{admin})
    if(seq!==roomRequest)return
    const snapshot=JSON.stringify(list)
    if(row.dataset.list===snapshot)return
    row.dataset.list=snapshot
    row.hidden=!list.length
    row.replaceChildren(element('h2','','Active rooms'))
    for(const r of list){
      const line=element('div','liveLine')
      const title=element('span','liveTitle',r.title)
      const state=element('span','roomState',(r.paused?'Paused':'Playing')+' · '+r.count+' present')
      const join=element('button','','Return to room')
      join.onclick=async()=>{
        const before=epoch
        join.disabled=true
        try{
          const room=await api('return',{admin,code:r.code})
          const data=await api('state',room)
          if(before===epoch)watch(room,data)
        }catch{state.textContent='Room unavailable. Refresh to retry.'}
        finally{join.disabled=false}
      }
      line.append(title,state,join);row.append(line)
    }
  }catch{if(seq===roomRequest){row.hidden=true;delete row.dataset.list}}
}

// A hold reveals the label without treating its release as a tap.
function posterCard(title,poster,open,year){
  const card=element('button','cover')
  card.setAttribute('aria-label',title)
  if(poster){
    const image=new Image()
    image.alt='';image.loading='lazy';image.draggable=false
    image.onerror=()=>{image.remove();card.classList.add('noImage')}
    image.src=poster
    card.append(image)
  }else card.classList.add('noImage')
  const overlay=element('div','posterPreview')
  overlay.append(element('span','',title))
  if(year)overlay.append(element('time','',year))
  card.append(overlay)
  let hold,hide,origin,suppress=false
  card.onpointerdown=e=>{
    clearTimeout(hold);clearTimeout(hide)
    card.classList.remove('peek')
    suppress=false
    if(e.pointerType==='mouse'||!e.isPrimary)return
    origin=e
    hold=setTimeout(()=>{
      if(!card.isConnected)return
      suppress=true
      card.classList.add('peek')
    },360)
  }
  function cancel(){
    clearTimeout(hold);origin=null
    card.classList.remove('peek')
  }
  card.onpointermove=e=>{
    if(origin&&Math.hypot(e.clientX-origin.clientX,e.clientY-origin.clientY)>12)cancel()
  }
  card.onpointercancel=cancel
  card.onpointerup=()=>{
    clearTimeout(hold);origin=null
    if(suppress)hide=setTimeout(()=>card.classList.remove('peek'),1400)
  }
  card.oncontextmenu=e=>{if(origin||suppress)e.preventDefault()}
  card.onclick=e=>{
    if(suppress&&e.detail){e.preventDefault();return}
    open()
  }
  return card
}
