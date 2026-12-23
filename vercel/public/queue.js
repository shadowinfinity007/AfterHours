// Only the host holds File objects. Each connection receives a public ballot.
function screeningQueue(people,to,switchMovie){
 const entries=[],votes=new Map()
 let timer,next=null,seconds=0,closed=false
 function publish(joining){
   if(closed)return
   const items=entries.map(({id,title})=>({
     id,title,votes:[...people.keys()].filter(who=>votes.get(who)===id).length
   }))
   for(const [who,person] of people){
     const rows=items.map((row,i)=>{
       const {poster,sent}=entries[i]
       if(!poster||(who!==joining&&sent.has(person)))return row
       sent.add(person)
       return {...row,poster}
     })
     to(who,{kind:'ballot',items:rows,mine:votes.get(who)||null,next,seconds})
   }
 }
 function reset(){
   clearInterval(timer);seconds=0;next=null
 }
 function remove(id){
   const i=entries.findIndex(m=>m.id===id)
   if(i<0)return
   if(next===id)reset()
   entries.splice(i,1)
   for(const [who,pick] of votes)if(pick===id)votes.delete(who)
   publish()
 }
 function changed(file){
   reset()
   const item=entries.find(m=>m.file===file)
   if(item)remove(item.id)
   else publish()
 }
 function start(id){
   const m=entries.find(x=>x.id===id)
   if(next||!m||closed)return
   next=id;seconds=5;publish()
   timer=setInterval(()=>{
     if(--seconds>0){publish();return}
     reset()
     switchMovie(m.file,m.film)
   },1000)
 }
 function add(file,film){
   if(closed)return
   if(entries.some(m=>m.file.name===file.name&&m.file.size===file.size&&m.file.lastModified===file.lastModified))return 'Already in the queue.'
   const q=movieQuery(file.name)
   const name=film?.title||q.title
   const year=film?.year||q.year
   const item={id:crypto.randomUUID(),file,film,title:(name+(year?' ('+year+')':'')).slice(0,150),poster:'',sent:new WeakSet()}
   entries.push(item);publish()
   if(film?.poster){
     const img=new Image()
     img.crossOrigin='anonymous'
     img.onload=()=>{
       if(closed||!entries.includes(item))return
       try{
         const canvas=document.createElement('canvas')
         canvas.width=64;canvas.height=96
         canvas.getContext('2d').drawImage(img,0,0,64,96)
         const url=canvas.toDataURL('image/jpeg',.7)
         if(url.length<9000){item.poster=url;publish()}
       }catch{/* No remote artwork access is needed to vote. */}
     }
     img.src=film.poster
   }
 }
 return {publish,add,start,remove,changed,cancel(){reset();publish()},
   vote(who,id){
     if(next||!people.has(who)||!entries.some(m=>m.id===id))return
     if(votes.get(who)===id)votes.delete(who)
     else votes.set(who,id)
     publish()
   },
   forget(who){votes.delete(who)},
   dispose(){closed=true;reset();entries.length=0;votes.clear()}
 }
}

function queueView(video,manager,send,alerts){
 const box=video.closest('.picture'),hero=box.querySelector('.playerHUD')
 const launch=element('button','openQueue','Up next')
 launch.hidden=!manager
 hero.append(launch)
 const countdown=element('output','nextCountdown')
 countdown.setAttribute('aria-live','polite');countdown.hidden=true
 box.append(countdown)
 let data={items:[]},sheet,disposed=false
 function hide(){
   if(!sheet)return
   if(modal.open)alerts.move(modal)
   sheet.remove();sheet=null
 }
 function open(){
   if(disposed||sheet||!modal.open||document.querySelectorAll('dialog[open]').length!==1)return
   sheet=element('dialog','queueSheet')
   sheet.setAttribute('aria-labelledby','queueTitle')
   sheet.innerHTML=`<section class="queueHead"><h2 id="queueTitle">Up next</h2><button aria-label="Close queue">✕</button></section>
     <p role="status"></p><section class="picks"></section><section class="queueFooter"></section>`
   sheet.querySelector('button').onclick=hide
   sheet.oncancel=e=>{e.preventDefault();hide()}
   box.append(sheet);draw();sheet.showModal()
   alerts.move(sheet)
 }
 function draw(){
   const {items,next,seconds,mine}=data
   launch.hidden=!manager&&!items.length
   launch.textContent=items.length?'Up next · '+items.length:'Up next'
   const chosen=items.find(m=>m.id===next)
   const message=chosen?chosen.title+' starts in '+seconds+'s':''
   countdown.hidden=!chosen;countdown.textContent=message
   if(!sheet)return
   const list=sheet.querySelector('.picks'),foot=sheet.querySelector('.queueFooter')
   const offset=list.scrollTop,focus=document.activeElement?.dataset.focus
   sheet.querySelector('p').textContent=message||(!items.length?'Add a movie for everyone to vote on.':'One vote each. The host picks what plays next.')
   list.replaceChildren();foot.replaceChildren()
   function action(title,key,fn,cls){
     const b=element('button',cls||'',title)
     b.dataset.focus=key;b.onclick=fn;return b
   }
   items.forEach((m,i)=>{
     const row=element('section','queueRow')
     const art=element('span','queueArt',String(i+1).padStart(2,'0'))
     if(typeof m.poster==='string'&&m.poster.startsWith('data:image/jpeg;base64,')&&m.poster.length<9000){
       const img=new Image();img.alt='';img.src=m.poster;art.replaceChildren(img)
     }
     const info=element('section','queueName')
     info.append(element('strong','',m.title))
     const vote=action((mine===m.id?'✓ Voted':'Vote')+' · '+m.votes,'vote'+m.id,()=>{
       if(!send({kind:'vote',id:m.id}))sheet.querySelector('p').textContent='Reconnecting. Try again shortly.'
     },'vote')
     vote.setAttribute('aria-pressed',String(mine===m.id));vote.disabled=!!next
     info.append(vote);row.append(art,info)
     if(manager&&!next){
       const play=action('Play','play'+m.id,()=>manager.start(m.id),'playPick')
       play.setAttribute('aria-label','Play '+m.title+' after countdown')
       const remove=action('✕','remove'+m.id,()=>manager.remove(m.id))
       remove.setAttribute('aria-label','Remove '+m.title)
       row.append(play,remove)
     }
     list.append(row)
   })
   if(manager){
     if(next)foot.append(action('Cancel countdown','cancel',manager.cancel))
     else foot.append(action('＋ Add movie','add',()=>{
       const parent=sheet
       pickNextMovie($('#file').textContent,alerts,(file,film)=>{
         const error=manager.add(file,film)
         if(error&&sheet)sheet.querySelector('p').textContent=error
       },parent)
     }))
   }
   list.scrollTop=offset
   if(focus)Array.from(sheet.querySelectorAll('button')).find(b=>b.dataset.focus===focus)?.focus({preventScroll:true})
 }
 launch.onclick=open
 return {update(m){
   if(!Array.isArray(m.items))return
   const art=new Map(data.items.map(row=>[row.id,row.poster]))
   data={...m,items:m.items.map(row=>({...row,poster:row.poster||art.get(row.id)}))}
   draw()
   if(!manager&&sheet&&!m.items.length)hide()
 },finish(){if(data.items.length)open()},hide,dispose(){disposed=true;hide();launch.remove();countdown.remove()}}
}
