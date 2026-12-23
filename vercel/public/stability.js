// Adapt each sender independently. The selected quality is always the upper bound.
function movieRate(cap,start=cap){
 const steps=[220000,400000,600000,850000,1400000,2400000].filter(n=>n<cap).concat(cap)
 let level=steps.findIndex(n=>n>=Math.min(start,cap)),good=0,bad=0
 return function sample(stats){
   if(stats){
     const {loss,rtt,available,reason}=stats
     const stressed=stats.overloaded||loss>.055||rtt>.55||available<steps[level]*.85||reason==='cpu'||reason==='bandwidth'
     const healthy=!stressed&&loss<.02&&rtt<.3&&available>steps[level+1]*1.15
     bad=stressed?bad+1:0;good=healthy?good+1:0
     if((bad>=2||stats.overloaded)&&level>0){level--;bad=good=0}
     if(good>=5&&level<steps.length-1){level++;bad=good=0}
   }
   return steps[level]
 }
}
function tuneMovie(pc,video,cap,current,report){
 const sender=pc.getSenders().find(s=>s.track?.kind==='video')
 if(!sender)return ()=>{}
 // Start light, then increase quality once both devices have headroom.
 const sample=movieRate(cap,400000)
 let previous=video.getVideoPlaybackQuality?.(),waiting=false
 const onWait=()=>{if(!video.seeking)waiting=true}
 video.addEventListener('waiting',onWait)
 let timer,running=false,last=0,closed=false
 async function update(initial){
   if(closed||!current()||running||pc.connectionState!=='connected'||(!initial&&video.paused))return
   running=true
   try{
     const measure={available:Infinity,loss:0,rtt:0}
     if(!initial){
       const frames=video.getVideoPlaybackQuality?.()
       const total=frames&&previous?frames.totalVideoFrames-previous.totalVideoFrames:0
       measure.overloaded=waiting||(total>=15&&frames.droppedVideoFrames-previous.droppedVideoFrames>total*.08)
       previous=frames;waiting=false
       const stats=await pc.getStats()
       stats.forEach(r=>{
         if(r.type==='candidate-pair'&&r.state==='succeeded'&&r.nominated){
           measure.available=r.availableOutgoingBitrate||Infinity
           measure.rtt=r.currentRoundTripTime||0
         }
         if(r.kind==='video'&&r.type==='remote-inbound-rtp'){
           measure.loss=r.fractionLost||0
           measure.rtt=Math.max(measure.rtt,r.roundTripTime||0)
         }
         if(r.type==='outbound-rtp'&&r.kind==='video')measure.reason=r.qualityLimitationReason
       })
     }
     if(measure.reason==='cpu')measure.overloaded=true
     const rate=sample(initial?null:measure)
     if(rate===last||closed||!current())return
     const opt=sender.getParameters()
     if(!opt.encodings?.length)return
     const height=rate<300000?240:rate<600000?360:rate<1200000?540:720
     Object.assign(opt.encodings[0],{maxBitrate:rate,maxFramerate:rate<=400000?15:24,
       scaleResolutionDownBy:Math.max(1,video.videoHeight/height)})
     await sender.setParameters(opt)
     if(!closed&&current()){last=rate;report(rate)}
   }catch{if(!closed&&current())report(null)}
   finally{running=false}
 }
 update(true)
 timer=setInterval(()=>update(false),3000)
 return ()=>{closed=true;clearInterval(timer);video.removeEventListener('waiting',onWait)}
}
// Gentle drift correction for a local copy. Seek immediately on a larger gap.
function syncMovie(video,pos,rate,paused,seek){
 const delta=pos-video.currentTime,gap=Math.abs(delta)
 const jump=gap>((paused||seek) ? .12 : 1.1)
 if(jump&&!video.seeking)video.currentTime=Math.max(0,pos)
 const target=paused||jump||gap<.12?rate:rate*(1+Math.sign(delta)*.045)
 if(Math.abs(video.playbackRate-target)>.001)video.playbackRate=target
}
