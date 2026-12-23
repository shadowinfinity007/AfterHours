// Each media element owns its track choices. No language selection goes into room state.
function trackControls(video, src, hooks={}) {
  video.disposeTracks?.()
  const jellyfin = hooks.library || src.startsWith('/art/') || src.startsWith('/screen/')
  const controls=document.createElement('div')
  controls.className='tracks'
  controls.innerHTML=`
    <label>Audio<select aria-label="Audio"><option value="">Original audio</option></select></label>
    <label>Subtitles<select aria-label="Subtitles"><option value="">Off</option></select></label>
    <button type="button">+ Load SRT / VTT</button>
    <input hidden type="file" accept=".srt,.vtt" aria-label="Subtitle file">
    <button type="button" class="pickAudio">+ Add audio file</button>
    <input hidden type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac" aria-label="External audio file">
    <small role="status"></small>
    <div class="external" hidden>
      <strong></strong>
      <label>Volume<input type="range" min="0" max="1" step=".01"></label>
      <label>Delay (seconds)<input type="number" step=".1" value="0"></label>
      <button type="button" hidden>Start audio</button>
      <button type="button">Use movie audio</button>
    </div>
    <small class="soundStatus" role="status"></small>
    <div class="trackInfo"><span aria-live="polite"></span><button type="button">Retry tracks</button></div>`
  ;(video.closest('.picture')||video).after(controls)
  const [audio,subs]=controls.querySelectorAll('select')
  const file=controls.querySelector('input'), note=controls.querySelector('small')
  const summary=controls.querySelector('.trackInfo span')
  const retry=controls.querySelector('.trackInfo button')
  const audioHint=message=>{
    const hint=new Option(message,'hint')
    hint.disabled=true
    audio.add(hint)
  }
  let loadController
  let hls=null, objectURL='', caption=null, disposed=false, attempt=0, timeout
  let localCaption='', localName='', changing=false, restoreTime=0, resume=false
  const announce=message=>{note.textContent=message}
  const clearCaption=()=>{
    if(caption){caption.track.mode='disabled';caption.remove();caption=null}
    if(objectURL){URL.revokeObjectURL(objectURL);objectURL=''}
  }
  function applySubs(){
    clearCaption()
    if(!subs.value)return
    const local=subs.value==='file'
    const opt=subs.selectedOptions[0]
    const track=document.createElement('track')
    track.kind='subtitles'
    track.label=opt.text
    track.srclang=opt.dataset.lang||'und'
    if(local)objectURL=URL.createObjectURL(new Blob([localCaption],{type:'text/vtt'}))
    track.src=local?objectURL:src+'/captions/'+subs.value+'.vtt'
    caption=track
    track.onload=()=>{
      if(caption!==track)return
      track.track.mode='showing'
      if(!track.track.cues?.length)announce('No cues found. Try another subtitle or load a UTF-8 SRT or VTT.')
      else announce('')
    }
    track.onerror=()=>{
      if(caption===track){announce('Could not load subtitles. Try another track or load an SRT or VTT.');subs.value='';clearCaption()}
    }
    announce('Loading subtitles…')
    video.append(track)
    track.track.mode='showing'
  }
  subs.onchange=()=>{announce('');applySubs()}
  controls.querySelector('button').onclick=()=>file.click()
  file.onchange=async()=>{
    const f=file.files[0]
    file.value=''
    if(!f)return
    if(f.size>8*1024*1024)return announce('Choose a subtitle under 8 MB.')
    try{
      let text=(await f.text()).replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim()
      if(disposed)return
      if(!/^WEBVTT\b/.test(text)){
        text='WEBVTT\n\n'+text.replace(/(\d+:\d\d:\d\d),(\d{3})/g,'$1.$2')
      }
      if(!text.includes('-->'))throw Error()
      localCaption=text
      if(!localName)subs.add(new Option(f.name,'file'))
      localName=f.name
      subs.querySelector('[value=file]').textContent=f.name
      subs.value='file'
      applySubs()
    }catch{announce('Choose a UTF-8 .srt or .vtt subtitle file.')}
  }
  const clearHls=()=>{
    clearTimeout(timeout)
    if(hls){const old=hls;hls=null;old.destroy()}
  }
  function changeAudio(failed=false){
    const id=++attempt
    if(!changing){
      restoreTime=video.currentTime
      resume=!video.paused
    }
    changing=true
    video.switchingTrack=true
    video.pause()
    clearHls()
    const selected=audio.value
    announce(failed?'Audio switch failed. Restoring the original stream…':'Switching audio…')
    function fallback(){
      if(disposed||attempt!==id)return
      if(!selected){
        video.switchingTrack=false;changing=false;clearTimeout(timeout)
        announce('Cannot restore the movie. Close and reopen it.')
        return
      }
      audio.value=''
      changeAudio(true)
    }
    timeout=setTimeout(fallback,45000)
    video.addEventListener('loadedmetadata',()=>{
      if(disposed||id!==attempt)return
      clearTimeout(timeout)
      video.currentTime=Math.min(restoreTime,Number.isFinite(video.duration)?video.duration:restoreTime)
      video.switchingTrack=false
      changing=false
      if(subs.value)applySubs()
      announce(failed?'Alternate audio unavailable. Check the media server or FFmpeg.':'')
      hooks.onAudio?.(Boolean(selected))
      if(hooks.sync)hooks.sync()
      else if(resume)video.play().catch(()=>announce('Press play to resume.'))
    },{once:true})
    if(!selected){video.src=src;return}
    const sid=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
    const playlist=src+'/audio/'+selected+'/'+sid+'/main.m3u8'
    if(window.Hls?.isSupported()){
      hls=new Hls({startPosition:restoreTime,maxBufferLength:18,maxMaxBufferLength:40,
                   fragLoadingTimeOut:45000,enableWorker:false})
      hls.on(Hls.Events.ERROR,(_,err)=>{if(err.fatal)fallback()})
      hls.loadSource(playlist)
      hls.attachMedia(video)
    }else if(video.canPlayType('application/vnd.apple.mpegurl')){
      video.addEventListener('error',fallback,{once:true})
      video.src=playlist
    }else fallback()
  }
  const releaseAudio=externalAudio(video,controls,audio)
  video.disposeTracks=()=>{
    releaseAudio()
    disposed=true;loadController?.abort();attempt++;clearHls();clearCaption();controls.remove()
    video.switchingTrack=false
  }
  if(!jellyfin){
    retry.hidden=true
    function localTracks(){
      if(disposed)return
      const list=Array.from(video.audioTracks||[])
      audio.replaceChildren(new Option('Original audio',''))
      if(!list.length){
        audioHint('Open a library movie for track choices')
        summary.textContent='Local file · Use Add audio file to play a separate soundtrack.'
        return
      }
      audio.replaceChildren(...list.map((track,i)=>new Option(track.label||track.language||'Audio '+(i+1),i,false,track.enabled)))
      if(list.length===1)audioHint('Only one track available')
      summary.textContent='Local file · '+list.length+' audio track'+(list.length===1?'':'s')
      audio.onchange=()=>list.forEach((track,i)=>track.enabled=i===Number(audio.value))
    }
    video.addEventListener('loadedmetadata',localTracks,{once:true})
    return
  }
  let loaded=false
  async function refresh(){
    if(disposed||changing||retry.disabled)return
    retry.disabled=true
    summary.textContent='Checking library for audio and subtitles…'
    if(!loaded){
      audio.replaceChildren(new Option('Original audio',''))
      audioHint('Checking library…')
    }
    loadController=new AbortController()
    const deadline=setTimeout(()=>loadController.abort(),25000)
    try{
      const response=await fetch(src+'/tracks',{signal:loadController.signal,cache:'no-store'})
      if(!response.ok)throw Error()
      const data=await response.json()
      if(disposed)return
      const current=audio.value, sub=subs.value
      const count=data.Audio.length
      const textCount=data.Subtitle.filter(t=>t.usable).length
      audio.replaceChildren(new Option('Original audio',''))
      if(count>1){
        for(const stream of data.Audio)audio.add(new Option(stream.title,String(stream.index)))
        audio.value=current
        if(audio.selectedIndex===-1){audio.value='';changeAudio()}
      }else{
        if(count===1)audio.options[0].text=data.Audio[0].title
        audioHint(count?'Only one audio track':'No track details available')
        if(current)changeAudio()
      }
      audio.onchange=()=>changeAudio()
      subs.replaceChildren(new Option('Off',''))
      for(const stream of data.Subtitle){
        const opt=new Option(stream.title+(stream.usable?'':' · image only'),String(stream.index))
        opt.dataset.lang=stream.lang
        opt.disabled=!stream.usable
        subs.add(opt)
      }
      if(localName)subs.add(new Option(localName,'file'))
      subs.value=sub
      if(subs.selectedIndex===-1){subs.value='';clearCaption()}
      const info=count===0?'No audio details returned':count===1?'Only one audio track reported for this version':count+' audio tracks'
      summary.textContent='Library · '+info+' · '+(textCount?textCount+' text subtitle'+(textCount===1?'':'s'):'No text subtitles. Load an SRT or VTT.')
      loaded=true
    }catch{
      if(disposed)return
      if(!loaded){
        audio.replaceChildren(new Option('Original audio',''))
        audioHint('Track lookup failed · Retry below')
      }
      summary.textContent=loaded?'Could not refresh. Keeping your last track list.':'Could not read library tracks. Original audio still works. Try again below.'
    }finally{
      clearTimeout(deadline)
      retry.disabled=false
    }
  }
  retry.onclick=refresh
  refresh()
}

// The movie is the clock. The selected file never leaves this browser.
function externalAudio(video, controls, menu){
  const pick=controls.querySelector('.pickAudio'), input=pick.nextElementSibling
  const panel=controls.querySelector('.external'), status=controls.querySelector('.soundStatus')
  const [volume,delay]=panel.querySelectorAll('input')
  const [start,restore]=panel.querySelectorAll('button')
  let sound, url, oldMute, active=false, pending=false, waiting=false
  function reset(message=''){
    if(sound){
      const old=sound
      sound=null
      video.extraSound=null;video.dispatchEvent(new Event("soundchange"))
      old.pause()
      old.removeAttribute('src')
      old.load()
      URL.revokeObjectURL(url)
      if(active)video.muted=oldMute
    }
    active=pending=false
    menu.disabled=false
    panel.hidden=start.hidden=true
    pick.textContent='+ Add audio file'
    status.textContent=message
  }
  function fail(){
    reset('Could not play that file. Try an MP3 or WAV matching this movie.')
  }
  function sync(event){
    if(!active)return
    if(event?.type==='waiting')waiting=true
    if(event?.type==='playing')waiting=false
    const target=video.currentTime-(delay.valueAsNumber||0)
    const early=target<0, late=target>=sound.duration
    status.textContent=early?'Waiting for the audio start time.':late?'Audio file ended. Choose another file or use movie audio.':''
    if(early||late||video.seeking||video.ended||waiting||video.readyState<2){
      sound.pause()
      return
    }
    if(Math.abs(sound.currentTime-target)>.22||event?.type==='input'||event?.type==='seeked')sound.currentTime=target
    sound.playbackRate=video.playbackRate
    if(video.paused){sound.pause();return}
    if(!sound.paused||pending||!start.hidden)return
    const current=sound
    pending=true
    current.play().catch(error=>{
      if(sound!==current||error.name==='AbortError')return
      if(error.name==='NotAllowedError')start.hidden=false
      else fail()
    }).finally(()=>{if(sound===current)pending=false})
  }
  function unmuted(){
    if(active&&!video.muted){oldMute=false;reset()}
  }
  const events=['playing','pause','waiting','seeking','seeked','ratechange','timeupdate','ended']
  for(const name of events)video.addEventListener(name,sync)
  video.addEventListener('volumechange',unmuted)
  pick.onclick=()=>input.click()
  input.onchange=()=>{
    const file=input.files[0]
    input.value=''
    if(!file)return
    reset('Opening audio file…')
    const current=new Audio()
    sound=current
    url=URL.createObjectURL(file)
    current.onerror=()=>{if(sound===current)fail()}
    current.onloadedmetadata=()=>{
      if(sound!==current)return
      oldMute=video.muted
      active=true
      waiting=false
      video.muted=true
      menu.disabled=true
      current.volume=video.volume
      video.extraSound=current;current.onvolumechange=()=>video.dispatchEvent(new Event("soundchange"));video.dispatchEvent(new Event("soundchange"))
      volume.value=current.volume
      delay.value='0'
      panel.querySelector('strong').textContent=file.name+' · Only you'
      pick.textContent='Replace audio file'
      panel.hidden=false
      sync()
    }
    current.src=url
    current.preload='auto'
  }
  volume.oninput=()=>{if(sound)sound.volume=Number(volume.value)}
  delay.oninput=sync
  start.onclick=()=>{start.hidden=true;sync()}
  restore.onclick=()=>reset()
  return ()=>{
    for(const name of events)video.removeEventListener(name,sync)
    video.removeEventListener('volumechange',unmuted)
    reset()
  }
}
