'use strict'
const $ = id => document.getElementById(id)
const target = new URLSearchParams(location.hash.slice(1)).get('join')
const host = target === null
const valid = id => typeof id === 'string' && /^ah-[0-9a-f]{32}$/.test(id)
const clean = name => String(name || '').trim().slice(0,24) || 'Guest'
const message = text => $('status').textContent = text
const error = text => $('error').textContent = text
const stop = stream => stream?.getTracks().forEach(t => t.stop())
const viewers = new Map(), people = new Map(), outgoing = new Map(), incoming = new Map()
const local = new MediaStream()
let alerts, exitGuard, peer, me, movie, request, deadline, ended = false

if (!host) {
  $('start').textContent = 'Join server'
  try{$('name').value=sessionStorage.ahTabGuest||'';sessionStorage.removeItem('ahTabGuest')}catch{}
  $('intro').textContent = 'Choose a name the host will recognize.'
  $('hint').textContent = 'Your microphone and camera start off. Only join people you trust. Direct connections can reveal network addresses to participants.'
  if (!valid(target)) {
    $('start').disabled = true
    error('Incomplete invitation. Ask for a fresh link.')
  }
} else if (!navigator.mediaDevices?.getDisplayMedia) {
  $('start').disabled = true
  error('To host, open this site over HTTPS in Chrome on a laptop.')
}
function finish(reason) {
  if (ended) return
  ended = true
  exitGuard?.dispose();alerts?.dispose()
  clearTimeout(deadline)
  stop(movie)
  stop(local)
  peer?.destroy()
  $('room').hidden = true
  $('lobby').hidden = false
  $('start').disabled = false
  $('start').textContent = host?'Start another room':'Return to room'
  $('start').onclick = () => location.reload()
  error(reason)
}
window.addEventListener('pagehide', () => finish('Session closed.'))
$('leave').onclick = () => exitGuard?.ask()
$('play').onclick = () => $('movie').play().then(() => $('play').hidden = true).catch(() => error('Tap the player to start.'))
function showMovie(stream) {
  const player = $('movie')
  player.muted = host
  player.controls = !host
  player.srcObject = stream
  $('waiting').hidden = !!stream
  $('play').hidden = true
  if (stream) player.play().catch(() => {
    if (player.srcObject === stream) $('play').hidden = false
  })
}
function sendStream(id, kind, stream) {
  const key = id + kind
  outgoing.get(key)?.close()
  outgoing.delete(key)
  if (stream?.getTracks().length) {
    const call = peer.call(id, stream, {metadata:{kind}})
    if (call) {
      outgoing.set(key,call)
      call.on('error',() => message('A media connection failed. Ask your friend to reconnect.'))
    }
  }
}
function renderFace(id, stream) {
  const tile = people.get(id)?.tile
  if (!tile) return
  const video = tile.querySelector('video')
  video.srcObject = stream
  video.hidden = !stream?.getVideoTracks().length
  video.muted = id === me
  video.volume = Number($('level').value)/100
  if (stream) video.play().catch(() => {
    if (video.srcObject === stream) {
      video.hidden = false
      video.controls = true
    }
  })
}
$('level').oninput = () => document.querySelectorAll('#faces video').forEach(v => v.volume = Number($('level').value)/100)
function receive(call) {
  const id = call.peer, kind = call.metadata?.kind
  const screen = kind === 'movie'
  if (screen ? (host || id !== target || !people.has(me)) : (kind !== 'voice' || !people.has(id))) return call.close()
  const key = id + kind
  incoming.get(key)?.close()
  incoming.set(key,call)
  const draw = stream => {
    if (incoming.get(key) !== call) return
    if (screen) showMovie(stream)
    else renderFace(id,stream)
  }
  call.on('stream',draw)
  call.on('error',() => message('Media connection failed. Rejoin or try a different network.'))
  call.on('close',() => draw(null))
  call.answer()
}
function roster(rows) {
  alerts?.update(rows)
  for (const [id,p] of people) {
    if (rows.some(row => row.id === id)) continue
    p.tile.remove()
    people.delete(id)
    for (const kind of ['movie','voice']) {
      sendStream(id,kind,null)
      incoming.get(id+kind)?.close()
      incoming.delete(id+kind)
    }
  }
  for (const {id,name} of rows) {
    if (!valid(id) || people.has(id)) continue
    const tile = document.createElement('div')
    tile.innerHTML = '<video hidden autoplay playsinline></video><span></span>'
    tile.lastChild.textContent = name + (id === me ? ' · You' : '')
    $('faces').append(tile)
    people.set(id,{name,tile})
    if (id !== me) {
      sendStream(id,'voice',local)
      if (host && movie) sendStream(id,'movie',movie)
    }
  }
  $('count').textContent = 'In the room · ' + people.size + ' / 4'
}
function broadcast(data) {
  for (const c of viewers.values()) if (c.open) c.send(data)
}
function publishRoster() {
  const rows = [{id:me,name:clean($('name').value || 'Host')}]
  for (const [id,c] of viewers) rows.push({id,name:c.nick})
  broadcast({type:'roster',rows})
  roster(rows)
}
function chat(name,text) {
  const line = document.createElement('div')
  line.textContent = name + ' · ' + text
  const box = $('messages')
  box.append(line)
  if (box.children.length > 80) box.firstChild.remove()
  box.scrollTop = box.scrollHeight
  if (host) broadcast({type:'chat',name,text})
}
$('msg').form.onsubmit = e => {
  e.preventDefault()
  const text = $('msg').value.trim()
  if (text && host) chat(people.get(me).name,text)
  else if (text && request?.open) request.send({type:'chat',text})
  $('msg').value = ''
}
function showRoom() {
  clearTimeout(deadline)
  $('lobby').hidden = true
  $('room').hidden = false
  alerts=roomAlerts($('room'),me,host?$('requests'):null)
  exitGuard=guardExit(host,null,()=>finish('You left the screening.'))
  $('badge').textContent = host ? 'Hosting' : 'Watching together'
  $('invite').hidden = $('share').hidden = !host
  message(host ? 'Share the movie tab with audio. Approve only friends you recognize.' : 'The host controls playback.')
}
function knock(c) {
  if (ended || !host || !valid(c.peer) || viewers.has(c.peer) || $('requests').children.length >= 6) return c.close()
  const row = document.createElement('div')
  c.nick = clean(c.metadata?.name)
  const label=document.createElement('span')
  label.textContent=c.nick+' wants to join';row.append(label)
  const expiry = setTimeout(() => { row.remove(); c.close() },60000)
  function done() {clearTimeout(expiry); row.remove()}
  for (const title of ['Admit','Decline']) {
    const button = document.createElement('button')
    button.textContent = title
    row.append(button)
    button.onclick = () => {
      done()
      if (!c.open || title === 'Decline' || viewers.size >= 3 || viewers.has(c.peer)) return c.close()
      viewers.set(c.peer,c)
      publishRoster()
    }
  }
  c.on('open',() => $('requests').append(row))
  c.on('data',d => {
    if (viewers.get(c.peer) === c && d?.type === 'chat' && typeof d.text === 'string') chat(c.nick,d.text.slice(0,400))
  })
  c.on('close',() => {
    done()
    if (!ended && viewers.get(c.peer) === c) {
      viewers.delete(c.peer)
      publishRoster()
    }
  })
}
function join() {
  request = peer.connect(target,{reliable:true,metadata:{name:clean($('name').value)}})
  request.on('error',() => finish('Could not connect. Try another network. A TURN relay may be needed.'))
  request.on('open',() => {
    clearTimeout(deadline)
    $('start').textContent = 'Waiting for host approval…'
    deadline = setTimeout(() => finish('Request expired. Ask the host to approve your next request.'),65000)
  })
  request.on('close',() => finish('Room closed, full or request declined.'))
  request.on('data',d => {
    if (d?.type === 'roster' && Array.isArray(d.rows) && d.rows.some(p => p.id === me)) {
      if ($('room').hidden) showRoom()
      roster(d.rows)
    } else if (d?.type === 'stopped') {
      incoming.get(target+'movie')?.close()
      showMovie(null)
    } else if (d?.type === 'chat') chat(d.name,d.text)
  })
}
$('start').onclick = () => {
  $('start').disabled = true
  $('start').textContent = 'Connecting…'
  me = 'ah-' + crypto.randomUUID().replaceAll('-','')
  deadline = setTimeout(() => finish('Connection timed out. Try another network. A TURN relay may be needed.'),25000)
  peer = new Peer(me,{config:{iceServers:[{urls:'stun:stun.l.google.com:19302'}]}})
  peer.on('open',() => {
    if (!host) return join()
    $('link').value = location.origin + location.pathname + '#join=' + me
    showRoom()
    publishRoster()
  })
  peer.on('connection',knock)
  peer.on('call',receive)
  peer.on('disconnected',() => {
    if (!ended) error('Signaling offline. Reload if new friends cannot join.')
  })
  peer.on('error',e => {
    const detail = e.type === 'peer-unavailable' ? 'Host unavailable. Ask for a new invite.' : 'Connection issue ('+e.type+'). Try another network or reload.'
    if ($('room').hidden) finish(detail)
    else error(detail)
  })
}
$('invite').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('link').value)
    message('Invite copied. Send it privately.')
  } catch {
    $('link').hidden = false
    $('link').select()
  }
}
$('share').onclick = async () => {
  if (movie) {
    stop(movie)
    movie = null
    showMovie(null)
    for (const id of viewers.keys()) sendStream(id,'movie',null)
    broadcast({type:'stopped'})
    $('share').textContent = 'Share movie tab'
    return
  }
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video:{displaySurface:'browser',width:{ideal:1280},frameRate:{ideal:24,max:30}},
      audio:true,selfBrowserSurface:'exclude',surfaceSwitching:'exclude',monitorTypeSurfaces:'exclude'
    })
    if (ended) return stop(s)
    const track = s.getVideoTracks()[0]
    if (track.getSettings().displaySurface !== 'browser' || !s.getAudioTracks().length) {
      stop(s)
      return message('Select a Chrome tab and enable “Also share tab audio”. Nothing was shared.')
    }
    movie = s
    track.onended = () => {if (movie === s) $('share').click()}
    showMovie(s)
    for (const id of viewers.keys()) sendStream(id,'movie',s)
    $('share').textContent = 'Stop sharing'
    message('Playing from your other tab. Pause or seek there.')
  } catch {message('Share cancelled. Choose a movie tab with audio in desktop Chrome.')}
}
for (const [id,kind,title] of [['mic','audio','Mic'],['cam','video','Camera']]) {
  $(id).onclick = async () => {
    $(id).disabled = true
    try {
      const old = local.getTracks().find(t => t.kind === kind)
      if (old) {old.stop();local.removeTrack(old)}
      else {
        const s = await navigator.mediaDevices.getUserMedia({[kind]:kind==='audio'?{echoCancellation:true}:{width:320,height:180,frameRate:12}})
        if (ended) return stop(s)
        const track = s.getTracks()[0]
        track.onended = () => $(id).click()
        local.addTrack(track)
      }
      $(id).textContent = title + (old?' off':' on')
      $(id).setAttribute('aria-pressed',String(!old))
      renderFace(me,local)
      for (const other of people.keys()) if (other !== me) sendStream(other,'voice',local)
    } catch {message('Check browser permissions for your '+title.toLowerCase()+'.')}
    finally {$(id).disabled = false}
  }
}
