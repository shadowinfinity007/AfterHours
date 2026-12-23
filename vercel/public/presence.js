// Requests stay actionable. Only the short membership notices expire.
function roomAlerts(container,self,requests){
 const rail=document.createElement('section')
 rail.id='roomAlerts'
 rail.setAttribute('aria-label','Room activity')
 const notes=document.createElement('section')
 notes.setAttribute('role','status')
 notes.setAttribute('aria-live','polite')
 const title=document.title
 const pending=()=>{
   const n=requests?.childElementCount
   document.title=n?'('+n+') Join request'+(n===1?'':'s')+' · AfterHours':title
 }
 const observer=new MutationObserver(pending)
 if(requests){
   requests.setAttribute('aria-live','polite')
   rail.append(requests)
   observer.observe(requests,{childList:true})
 }
 rail.append(notes);container.append(rail)
 let last=null
 function notify(name,joined){
   const item=document.createElement('p')
   item.className=joined?'arrived':'departed'
   item.textContent=name+(joined?' joined the room':' left the room')
   notes.append(item)
   if(notes.childElementCount>3)notes.firstChild.remove()
   setTimeout(()=>item.remove(),3800)
 }
 return {
   update(rows){
     const next=new Map(rows.filter(p=>p.id!==self).map(p=>[p.id,p.name]))
     if(last){
       for(const [id,name] of last)if(!next.has(id))notify(name,false)
       for(const [id,name] of next)if(!last.has(id))notify(name,true)
     }
     last=next
   },
   move(parent){parent.append(rail)},
   dispose(){observer.disconnect();document.title=title;rail.remove()}
 }
}
