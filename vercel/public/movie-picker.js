// A second dialog keeps the room's media and data connections alive while browsing.
function pickNextMovie(current,alerts,apply,parent=null){
 const sheet=element('dialog','moviePicker')
 sheet.setAttribute('aria-labelledby','pickerTitle')
 sheet.innerHTML=`<div class="pickTop"><button class="goBack">‹ &nbsp; Back to room</button><small>HOST</small></div>
 <h2 id="pickerTitle">Change movie</h2>
 <p class="currently">Now showing &nbsp;·&nbsp; <strong></strong></p>
 <label class="browseFile"><i data-lucide="folder-open"></i>Choose from device<input type="file" accept="video/*" aria-label="Choose from device"></label>
 <section class="pickLibrary"><input type="search" placeholder="Search your library" aria-label="Search your library"><section class="filmRows"></section></section>
 <section class="pickPreview" hidden><span></span><p role="status"></p></section>
 <section class="pickActions"><p>The new movie starts paused for everyone. Guests using local sync will switch to your stream.</p>
 <button class="applyMovie" disabled>Switch movie <i data-lucide="arrow-right"></i></button></section>`
 if(parent){
   sheet.classList.add('addingMovie')
   sheet.querySelector('.goBack').textContent='‹  Back to queue'
   sheet.querySelector('h2').textContent='Add to queue'
   sheet.querySelector('.pickActions p').textContent='Guests see only the title, year and available poster for each pick.'
   sheet.querySelector('.applyMovie').textContent='Add to queue'
 }
 ;(document.fullscreenElement||document.body).append(sheet)
 const find=s=>sheet.querySelector(s),search=find('[type=search]'),rows=find('.filmRows')
 const submit=find('.applyMovie'),preview=find('.pickPreview')
 find('strong').textContent=current
 let selected,probe,src
 function release(){
   if(probe){probe.onloadedmetadata=probe.onerror=null;probe.removeAttribute('src');probe.load();probe=null}
   if(src)URL.revokeObjectURL(src)
   src=null
 }
 function select(file,film){
   if(!file)return
   release()
   selected={file,film}
   preview.hidden=false;submit.disabled=true
   find('.pickPreview span').textContent=film?.title||file.name
   const status=find('.pickPreview p')
   status.textContent='Checking video…'
   probe=document.createElement('video')
   probe.preload='metadata';probe.muted=true;probe.playsInline=true
   probe.onerror=()=>{status.textContent='This file cannot be opened. Try an MP4 or WebM video.'}
   probe.onloadedmetadata=()=>{
     if(!probe.videoWidth){status.textContent='No video found. Choose a different file.';return}
     status.textContent=[probe.videoHeight+'p',Number.isFinite(probe.duration)?clock(probe.duration):'',Math.ceil(file.size/1048576)+' MB'].filter(Boolean).join('   ·   ')
     submit.disabled=false
   }
   probe.src=src=URL.createObjectURL(file)
   for(const button of rows.children)button.setAttribute('aria-pressed',String(button.movie===film))
   submit.scrollIntoView({block:'nearest'})
 }
 find('[type=file]').onchange=e=>select(e.target.files[0])
 find('.pickLibrary').hidden=!films.length
 search.oninput=()=>{
   rows.replaceChildren()
   for(const film of films.filter(f=>f.title.toLowerCase().includes(search.value.toLowerCase().trim()))){
     const button=element('button')
     button.movie=film
     button.setAttribute('aria-pressed',String(selected?.film===film))
     if(film.poster){const img=new Image();img.alt='';img.src=film.poster;button.append(img)}
     button.append(element('span','',film.title))
     button.onclick=()=>select(film.file,film)
     rows.append(button)
   }
   if(!rows.children.length)rows.textContent='No matching movies.'
 }
 search.oninput()
 find('.goBack').onclick=()=>sheet.close()
 submit.onclick=()=>{
   if(!selected||submit.disabled)return
   submit.disabled=true
   sheet.close()
   apply(selected.file,selected.film)
 }
 sheet.onclose=()=>{release();if(modal.open)alerts.move(parent?.open?parent:modal);sheet.remove()}
 lucide.createIcons()
 sheet.showModal()
 alerts.move(sheet)
}
