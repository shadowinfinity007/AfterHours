// Capture mono PCM in small blocks without doing network work on the audio thread.
class RoomMic extends AudioWorkletProcessor {
  constructor(){
    super()
    this.samples=new Float32Array(1024)
    this.used=0
  }
  process(inputs){
    const data=inputs[0]?.[0]
    if(data)for(const x of data){
      this.samples[this.used++]=x
      if(this.used===this.samples.length){
        this.port.postMessage(this.samples)
        this.used=0
      }
    }
    return true
  }
}
registerProcessor('room-mic',RoomMic)
