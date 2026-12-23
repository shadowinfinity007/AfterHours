"""Run from vercel/ after npm run build. PeerJS transport is simulated, browser playback is real."""
import os, threading
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

class Site(SimpleHTTPRequestHandler):
    # SimpleHTTPRequestHandler lacks byte ranges. Media seeking needs them.
    def do_GET(self):
        if self.path!='/Room-test.webm' or 'Range' not in self.headers:
            return super().do_GET()
        data=Path('dist/Room-test.webm').read_bytes()
        low,high=self.headers['Range'].split('=')[1].split('-')
        start=int(low)
        end=min(int(high) if high else len(data)-1,len(data)-1)
        self.send_response(206)
        self.send_header('Accept-Ranges','bytes')
        self.send_header('Content-Range',f'bytes {start}-{end}/{len(data)}')
        self.send_header('Content-Type','video/webm')
        self.send_header('Content-Length',str(end-start+1))
        self.end_headers()
        self.wfile.write(data[start:end+1])
    def log_message(self,*args):
        pass

mock = """
class Link{
 constructor(remote,id,metadata){this.peer=remote;this.id=id;this.metadata=metadata;this.handlers={}}
 on(k,f){this.handlers[k]=f}
 send(m){if(this.open)this.post('data',m)}
 post(kind,m){bus.postMessage({from:local,to:this.peer,id:this.id,kind,m})}
 close(){if(this.open){this.open=false;this.post('close');this.handlers.close?.()}}
}
const bus=new BroadcastChannel('test-room'),connections=new Map()
let local
window.Peer=class{
 constructor(id){
  local=id
  this.handlers={}
  setTimeout(()=>this.handlers.open(),20)
  bus.onmessage=({data:d})=>{
   if(d.to!==local)return
   if(d.kind==='start'){
    const c=new Link(d.from,d.id,d.m)
    connections.set(c.id,c);this.handlers.connection(c)
    c.open=true;c.post('open');c.handlers.open?.()
   }else{
    const c=connections.get(d.id)
    if(!c)return
    if(d.kind==='open')c.open=true
    if(d.kind==='close')c.open=false
    c.handlers[d.kind]?.(d.m)
   }
  }
 }
 on(k,f){this.handlers[k]=f}
 connect(host,o){
  const c=window.wire=new Link(host,crypto.randomUUID(),o.metadata)
  connections.set(c.id,c)
  c.post('start',o.metadata)
  return c
 }
 destroy(){bus.close()}
}
"""
def check_queue(h,guests,url):
    h.set_viewport_size({'width':360,'height':730})
    h.click('.openQueue')
    for name in ['Dune (2021).webm','Moon (2009).webm']:
        h.click('.queueFooter button')
        h.set_input_files('.moviePicker input[type=file]',dict(name=name,mimeType='video/webm',buffer=Path('dist/Room-test.webm').read_bytes()))
        h.click('.applyMovie')
    g=guests[0]
    g.click('.openQueue')
    assert not g.locator('.playPick').count()
    g.click('.vote')
    h.wait_for_selector('.vote:text("1")')
    g.wait_for_timeout(270)
    g.locator('.vote').last.click()
    h.wait_for_function("document.querySelectorAll('.vote')[1].textContent.includes('1')")
    assert h.locator('.vote').first.inner_text()=='Vote · 0'
    h.click('.playPick')
    g.wait_for_selector('.queueSheet p:text("starts in")')
    h.click('.queueFooter button')
    g.wait_for_selector('.vote:enabled')
    h.locator('.playPick').last.click()
    h.wait_for_function("document.querySelector('#file').textContent==='Moon (2009).webm'",timeout=8000)
    for guest in guests:
        guest.wait_for_function("document.querySelector('#heading').textContent==='Moon (2009).webm'")
        assert not guest.locator('.queueSheet').count()
    assert h.locator('#people>div').count()==4 and h.input_value('#invite')==url
    h.wait_for_function("document.querySelector('video').currentTime>0.1")

server=ThreadingHTTPServer(('127.0.0.1',0),partial(Site,directory='dist'))
threading.Thread(target=server.serve_forever,daemon=True).start()
base=f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--autoplay-policy=no-user-gesture-required'])
    ctx=browser.new_context()
    ctx.route('**/peerjs.min.js',lambda r:r.fulfill(content_type='application/javascript',body=mock))
    ctx.route('**/guest',lambda r:r.fulfill(path='dist/guest.html'))
    errors=[]
    def page(url):
        p=ctx.new_page()
        p.set_default_timeout(5500)
        p.on('pageerror',lambda e:errors.append(e.message))
        p.goto(url)
        return p
    h=page(base+'/')
    h.click('main button')
    h.select_option('#libraryFilm','demo')
    h.click('#enter')
    url=h.input_value('#invite')
    guests=[]
    for name in ('One','Two','Three'):
        g=page(url)
        g.fill('#nick',name)
        g.click('#enter')
        h.click('#requests button')
        g.wait_for_selector('.screening')
        guests.append(g)
    assert h.locator('.timeline').is_enabled()
    for g in guests:
        assert g.locator('.timeline').is_disabled()
        assert g.locator('[data-act=next]').count()==0
    if os.environ.get('TEST_QUEUE'):
        check_queue(h,guests,url)
        assert not errors, errors
        print('Four tabs passed voting, countdown cancellation and playback switch')
        browser.close()
        server.shutdown()
        raise SystemExit(0)
    h.click('[data-act=play]')
    for g in guests:
        g.wait_for_function("document.querySelector('video').currentTime>.2")
    g=guests[0]
    g.evaluate("window.original=wire;wire.close()")
    g.wait_for_function("wire!==original && wire.open && document.querySelector('#people').children.length===4 && document.querySelector('#status').textContent.includes('Reconnected')")
    assert h.locator('#requests button').count()==0
    h.fill('form input','Still here')
    h.press('form input','Enter')
    for guest in guests:
        guest.wait_for_function("document.querySelector('#log').textContent.includes('Still here')")
    h.eval_on_selector('video','v=>{v.pause();v.currentTime=13}')
    for guest in guests:
        guest.wait_for_function("document.querySelector('video').paused && Math.abs(document.querySelector('video').currentTime-13)<0.2")
    g.evaluate("""()=>{const fake=new Link(wire.peer,crypto.randomUUID(),{resume:true})
      connections.set(fake.id,fake)
      fake.on('open',()=>fake.send({kind:'resume',ticket:'wrong'}))
      fake.on('data',m=>window.rejected=m.kind)
      fake.post('start',fake.metadata)}""")
    g.wait_for_function("window.rejected==='denied'")
    assert h.locator('#people>div').count()==4
    h.click('[data-act=next]')
    for guest in guests:
        guest.wait_for_function("Math.abs(document.querySelector('video').currentTime-23)<0.3")
    h.click('[data-act=settings]')
    h.select_option('.captionStyles label:first-child select','6')
    h.click('.playerPane button[aria-label=Done]')
    assert h.eval_on_selector('video',"v=>v.style.getPropertyValue('--sub-size')==='6'")
    # Use the real Chromium video sender with a controlled connection failure.
    h.evaluate("""()=>{
      window.offers=0
      const native=RTCPeerConnection
      window.RTCPeerConnection=class extends native{
        constructor(...args){super(...args);window.lastPC=this}
        createOffer(...args){window.offers++;return super.createOffer(...args)}
      }
    }""")
    h.click('#changeMovie')
    h.set_input_files('.moviePicker input[type=file]','dist/Room-test.webm')
    h.click('.applyMovie')
    # Simulate a browser refusing automatic playback of a remote stream.
    g=guests[0]
    g.eval_on_selector('.picture video','''v=>{
      // Provide a local frame source so this test does not need UDP access.
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
      const feed=canvas.captureStream(10)
      const paint=setInterval(()=>ctx.fillRect(0,0,100,100),100)
      const play=v.play.bind(v)
      v.play=()=>v.srcObject&&!window.tapped
        ?Promise.reject(new DOMException('Tap required','NotAllowedError')):play()
      document.addEventListener('click',()=>{
        window.tapped=true
        v.srcObject=feed
      },{once:true,capture:true})
    }''')
    h.eval_on_selector('.picture video','v=>v.play()')
    h.wait_for_function('offers===3')
    g.click('button:text-is("Start movie")')
    g.wait_for_function("document.querySelector('.picture video').videoWidth>0 && !document.querySelector('.picture video').paused")
    assert not g.locator('button:text-is("Start movie")').count()
    assert h.evaluate('offers')==3
    h.evaluate("""()=>{
      Object.defineProperty(lastPC,'connectionState',{value:'failed'})
      lastPC.onconnectionstatechange()
    }""")
    h.wait_for_function('offers===4')
    assert h.locator('#people>div').count()==4
    print('Movie failure triggered a replacement offer for one viewer')
    print('Four tabs, automatic rejoin, chat, seek, pause and invalid rejoin rejection passed')
    assert not errors,errors
    browser.close()
server.shutdown()
