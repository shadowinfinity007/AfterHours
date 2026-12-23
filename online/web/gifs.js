// Only IDs travel through chat. Fetch media from GIPHY in the browser.
function chatGifs(form,send,log){
 const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9]{1,64}$/.test(id)
 const button=document.createElement('button')
 button.type='button';button.id='gifOpen';button.textContent='GIF'
 button.setAttribute('aria-haspopup','dialog')
 button.hidden=true
 form.append(button)
 const sheet=document.createElement('dialog')
 sheet.id='gifTray'
 sheet.setAttribute('aria-label','Send a GIF')
 sheet.innerHTML=`
   <header><h2>Send a GIF</h2><button aria-label="Close GIFs" type="button">×</button></header>
   <form role="search"><input type="search" aria-label="Search GIFs" placeholder="Search GIPHY" maxlength="50" autocomplete="off" enterkeyhint="search">
   <button aria-label="Search" type="submit"><svg viewBox="0 0 24 24" width="21" height="21" stroke="currentColor" fill="none" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/></svg></button></form>
   <nav aria-label="GIF collections"><button>Trending</button><button>Recent</button></nav>
   <section aria-live="polite"><p role="status"></p><div class="gifGrid"></div><button class="gifMore">Show more</button></section>
   <footer><img src="/giphy.png" alt="Powered by GIPHY"></footer>`
 document.body.append(sheet)
 const find=s=>sheet.querySelector(s)
 const field=find('input'),grid=find('.gifGrid'),status=find('p'),more=find('.gifMore')
 const [trending,recent]=sheet.querySelectorAll('nav button')
 let key='',lookup,closed=false,timer
 const lifetime=new AbortController(),pending=new Map(),recentIds=[]
 fetch('/gif-config',{signal:lifetime.signal}).then(r=>r.json()).then(c=>{
   key=c.key
   button.hidden=!key
   if(key)flush()
 }).catch(()=>{})
 async function api(params,signal){
   const {path,...query}=params
   const url='https://api.giphy.com/v1/gifs'+path+'?'+new URLSearchParams({...query,api_key:key})
   const r=await fetch(url,{signal,referrerPolicy:'no-referrer',cache:'no-store'})
   if(!r.ok)throw Error(r.status===429?'GIF limit reached. Try again later.':'Could not load GIFs. Try again.')
   return (await r.json()).data
 }
 function picture(item,preview){
   const url=preview?item.images?.fixed_width?.url:item.images?.downsized?.url||item.images?.fixed_width?.url
   if(!valid(item.id)||!/^https:\/\/[a-z0-9-]+\.giphy\.com\//i.test(url))return
   const img=new Image()
   img.alt=item.title||'GIF';img.loading='lazy';img.referrerPolicy='no-referrer'
   img.src=url
   return img
 }
 // Batch the last 50 messages into a single lookup when joining a room.
 async function flush(){
   if(!key||!pending.size||closed)return
   const batch=new Map(pending)
   pending.clear()
   try{
     const data=await api({path:'',ids:[...batch.keys()].join(',')},lifetime.signal)
     for(const item of data){
       for(const node of batch.get(item.id)||[]){
         const img=picture(item,false)
         if(!img||!node.isConnected)continue
         img.onerror=()=>node.textContent='GIF unavailable'
         node.replaceChildren(img)
       }
     }
   }catch{/* Keep the GIPHY link usable if lookup fails. */}
 }
 function render(node,id){
   if(!valid(id))return
   const link=document.createElement('a')
   link.href='https://giphy.com/gifs/'+id;link.target='_blank';link.rel='noopener noreferrer'
   link.className='chatGif';link.textContent='View GIF on GIPHY'
   node.append(link)
   if(!key&&pending.size>=50)return
   if(!pending.has(id))pending.set(id,[])
   pending.get(id).push(link)
   if(!timer)timer=setTimeout(()=>{timer=null;flush()},90)
 }
 async function load(mode,query='',offset=0){
   lookup?.abort()
   const request=lookup=new AbortController()
   if(!offset){grid.replaceChildren();find('section').scrollTop=0}
   trending.setAttribute('aria-pressed',mode==='trending')
   recent.setAttribute('aria-pressed',mode==='recent')
   more.hidden=true
   status.textContent='Loading…'
   if(mode==='recent'&&!recentIds.length){status.textContent='GIFs you send in this room will appear here.';return}
   try{
     const data=await api(mode==='recent'?{path:'',ids:recentIds.join(',')}:
       {path:'/'+mode,limit:12,rating:'pg-13',offset,...(query?{q:query}:{})},request.signal)
     if(request.signal.aborted)return
     for(const item of data){
       const img=picture(item,true)
       if(!img)continue
       const tile=document.createElement('button')
       tile.append(img)
       tile.onclick=()=>{
         if(!send({kind:'chat',gif:item.id})){status.textContent='Room disconnected.';return}
         if(recentIds.includes(item.id))recentIds.splice(recentIds.indexOf(item.id),1)
         recentIds.unshift(item.id);recentIds.length=Math.min(12,recentIds.length)
         sheet.close()
       }
       grid.append(tile)
     }
     status.textContent=grid.childElementCount?'':'No GIFs found. Try another search.'
     more.hidden=mode==='recent'||data.length<12
     more.onclick=()=>load(mode,query,offset+12)
   }catch(e){if(!request.signal.aborted)status.textContent=e.message}
 }
 button.onclick=()=>{sheet.showModal();trending.onclick()}
 trending.onclick=()=>{field.value='';load('trending')}
 recent.onclick=()=>{field.value='';load('recent')}
 find('form').onsubmit=e=>{e.preventDefault();field.blur();const q=field.value.trim();load(q?'search':'trending',q)}
 find('header button').onclick=()=>sheet.close()
 sheet.onclose=()=>{lookup?.abort();grid.replaceChildren()}
 return {render,stop(){closed=true;clearTimeout(timer);lookup?.abort();lifetime.abort();sheet.remove();button.remove()}}
}
