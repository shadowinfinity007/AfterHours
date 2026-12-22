// Each media element owns its track choices. No language selection goes into room state.
function trackControls(video, src, hooks={}) {
  video.disposeTracks?.()
  const jellyfin = src.startsWith('/art/') || src.startsWith('/screen/')
  const controls=document.createElement('div')
  controls.className='tracks'
  controls.innerHTML=`
    <label>Audio<select aria-label="Audio"><option value="">Original audio</option></select></label>
    <label>Subtitles<select aria-label="Subtitles"><option value="">Off</option></select></label>
    <button type="button">+ Load SRT / VTT</button>
    <input hidden type="file" accept=".srt,.vtt" aria-label="Subtitle file">
    <small role="status"></small>`
  ;(video.closest('.picture')||video).after(controls)
  const [audio,subs]=controls.querySelectorAll('select')
  const file=controls.querySelector('input'), note=controls.querySelector('small')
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
      announce(failed?'Alternate audio unavailable. Check Jellyfin remux and transcoding permissions.':'')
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
  video.disposeTracks=()=>{
    disposed=true;attempt++;clearHls();clearCaption();controls.remove()
    video.switchingTrack=false
  }
  if(!jellyfin){
    function localTracks(){
      if(disposed)return
      const list=Array.from(video.audioTracks||[])
      if(!list.length){audio.disabled=true;return}
      audio.replaceChildren(...list.map((track,i)=>new Option(track.label||track.language||'Audio '+(i+1),i,false,track.enabled)))
      audio.onchange=()=>list.forEach((track,i)=>track.enabled=i===Number(audio.value))
    }
    video.addEventListener('loadedmetadata',localTracks,{once:true})
    return
  }
  audio.disabled=true
  fetch(src+'/tracks').then(r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{
    if(disposed)return
    for(const stream of data.Audio)audio.add(new Option(stream.title,String(stream.index)))
    audio.disabled=data.Audio.length<2
    if(data.Audio.length===1)audio.options[0].text=data.Audio[0].title
    audio.onchange=()=>changeAudio()
    for(const stream of data.Subtitle){
      const opt=new Option(stream.title+(stream.usable?'':' · image only'),String(stream.index))
      opt.dataset.lang=stream.lang
      opt.disabled=!stream.usable
      subs.add(opt)
    }
    if(!subs.value&&!data.Subtitle.some(x=>x.usable))announce('No text subtitles found. Load an SRT or VTT from your device.')
  }).catch(()=>{if(!disposed)announce('Jellyfin track list unavailable. You can still load an SRT or VTT.')})
}
