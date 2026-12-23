// Match only normalized exact titles. Remakes and uncertain results go to the viewer.
function movieQuery(filename){
 let text=filename.replace(/\.[^.]+$/,'').replace(/[._]+/g,' ').replace(/^\s*\[[^\]]+\]\s*/,'').trim()
 text=text.replace(/\s[\[( -]*(?:2160p|1080[pi]|720p|480p|4k|uhd|web[ .-]?(?:dl|rip)|blu[ .-]?ray|brrip|hdrip|dvdrip|remux|[xh]26[45]|hevc|hdr10?|dual audio)\b.*$/i,'')
 const date=[...text.matchAll(/\b(?:19|20)\d{2}\b/g)].filter(m=>m.index>0).pop()
 const base=date?text.slice(0,date.index):text
 const title=base.replace(/[\s\[\]()\-]+$/g,'').replace(/\s+/g,' ').trim()
 return {title:title||text,year:date&&title?Number(date[0]):null}
}
function exactFilm(query,items){
 const key=s=>s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu,'')
 const hits=items.filter(x=>key(x.title)===key(query.title)&&(!query.year||x.year===query.year))
 return hits.length===1?hits[0]:null
}
function movieMetadata(){
 const prefix='ah:movies:'+profile+':'
 const toggle=element('button','', 'Movie info')
 toggle.id='movieInfo'
 $('#jfBar').append(toggle)
 let mode,version=0,timer,busy=false,queue=[]
 try{mode=localStorage.getItem(prefix+'enabled')}catch{}
 const note=$('#jfNote')
 const key=f=>prefix+'match:'+f.id
 const label=()=>toggle.textContent=mode==='yes'?'Movie info · On':'Movie info'
 label()
 function artUrl(value){
   return typeof value==='string'&&/^https:\/\/images\.metahub\.space\/(poster|background)\/[a-z]+\/tt\d+\/img$/.test(value)?value:''
 }
 function display(f){
   const m=f.match||{}
   Object.assign(f,{title:m.title||f.query.title,year:m.year||f.query.year,minutes:m.minutes,
     score:m.score,cast:m.cast||[],genres:m.genres||[],directors:m.directors||[],
     overview:m.overview||f.localInfo,poster:f.art||artUrl(m.poster),
     backdrop:f.wideArt||artUrl(m.backdrop)||f.art||artUrl(m.poster)})
 }
 function save(f,m){
   f.match=m
   try{localStorage.setItem(key(f),JSON.stringify(m))}catch{}
   display(f)
 }
 function repaint(){
   clearTimeout(timer)
   timer=setTimeout(()=>{
     if(!films.length)return
     const before=featured
     buildDashboard()
     if(slides.includes(before))pickSlide(slides.indexOf(before))
   },250)
 }
 function summary(){
   const count=films.filter(f=>f.match).length
   note.textContent=films.length+' on this device'+(mode==='yes'?' · '+count+' matched'+(busy?' · Searching…':films.length>count?' · '+(films.length-count)+' local':''):'')
 }
 async function lookup(params){
   const result=await fetch('/api/movies?'+new URLSearchParams(params),{signal:AbortSignal.timeout(9500)})
   if(!result.ok)throw Error()
   return (await result.json()).items
 }
 async function detail(item){
   try{return (await lookup({id:item.id}))[0]||{...item,partial:true}}catch{return {...item,partial:true}}
 }
 async function work(){
   if(busy)return
   busy=true;summary()
   while(queue.length&&mode==='yes'){
     const f=queue.shift(),token=version,edit=f.edit
     const valid=()=>mode==='yes'&&version===token&&edit===f.edit
     if(f.match!==undefined&&!f.match?.partial)continue
     try{
       const match=f.match?.partial?f.match:exactFilm(f.query,await lookup({q:f.query.title}))
       if(!match||!valid())continue
       const result=await detail(match)
       if(valid()){
         save(f,result);repaint()
         if(modal.open&&modal.classList.contains('filmSheet')&&modal.currentFilm===f)jfDetails(f)
       }
     }catch{ /* Local artwork and the file remain available. */ }
     finally{summary()}
   }
   busy=false;summary()
 }
 function refresh(){
   for(const f of films){
     if(!f.query){
       f.query=movieQuery(f.file.name);f.localInfo=f.overview;f.edit=0
       try{const cached=localStorage.getItem(key(f));if(cached)f.match=JSON.parse(cached)}catch{}
     }
     display(f)
   }
   if(mode==='yes'){
     queue=films.filter(f=>(f.match===undefined||f.match?.partial)&&f.query.title.length<=100)
     work()
   }
   summary()
 }
 function settings(){
   show('Movie information',`<section class="matchInfo">
   <p>Find posters, backdrops, cast and ratings automatically when you add movies.</p>
   <p>AfterHours sends titles derived from filenames to Cinemeta through Vercel. Artwork loads from MetaHub. Video files and folder paths stay on this device.</p>
   <p>Saved details stay in this browser. Saved artwork links still load from MetaHub when new searches are off. Open any film’s details to change its match.</p>
   <div><button id="onlineInfo">${mode==='yes'?'Retry unmatched movies':'Enable automatic matching'}</button>
   <button id="localInfo">${mode==='yes'?'Stop new searches':'Keep local only'}</button></div></section>`)
   function set(value){
     version++;mode=value;label()
     try{localStorage.setItem(prefix+'enabled',value)}catch{}
     modal.close()
     if(films.length)refresh()
   }
   $('#onlineInfo').onclick=()=>set('yes')
   $('#localInfo').onclick=()=>set('no')
 }
 toggle.onclick=settings
 function correct(f){
   show('Match movie',`<section class="matchInfo"><p></p>
   <form><input aria-label="Movie title" maxlength="100" required><button>Search</button></form>
   <p role="status">Search Cinemeta by title. Only the search text is sent. Artwork loads from MetaHub.</p>
   <section id="matchList"></section><div><button id="undoMatch">Use local details</button><button id="backFilm">Back</button></div></section>`)
   const input=$('.matchInfo input'),list=$('#matchList'),status=$('.matchInfo [role=status]')
   $('.matchInfo p').textContent=f.file.name
   input.value=f.query.title
   $('#backFilm').onclick=()=>jfDetails(f)
   function choose(m){
     f.edit++;save(f,m);repaint();summary();jfDetails(f)
   }
   $('#undoMatch').onclick=()=>choose(null)
   let sequence=0
   $('.matchInfo form').onsubmit=async event=>{
     event.preventDefault()
     const current=++sequence
     list.replaceChildren();status.textContent='Looking for movies…'
     try{
       const items=await lookup({q:input.value.trim()})
       if(!list.isConnected||sequence!==current)return
       status.textContent=items.length?'Choose the correct release.':'No match. Try a different spelling.'
       for(const m of items){
         const b=element('button')
         if(artUrl(m.poster)){
           const img=new Image();img.alt='';img.loading='lazy';img.onerror=()=>img.remove();img.src=m.poster;b.append(img)
         }
         b.append(element('span','',m.title+(m.year?' · '+m.year:'')))
         b.onclick=async()=>{
           const n=++sequence
           status.textContent='Loading details…'
           const result=await detail(m)
           if(n===sequence&&list.isConnected)choose(result)
         }
         list.append(b)
       }
     }catch{if(current===sequence)status.textContent='Search unavailable. Your local movie is still playable.'}
   }
 }
 return {correct,import(){
   refresh()
   if(!mode)settings()
 }}
}
let metadata
