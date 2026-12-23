"""Local TLS tunnel fixture. No provider, credentials or public port required."""
import os, subprocess, tempfile, shutil, signal, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

# A fake ssh process only for this test. TLS terminates over loopback and
# forwards the original HTTP and WebSocket bytes to the dedicated guest port.
proxy = r"""
import asyncio,sys,ssl,os
from pathlib import Path
here=Path(__file__).parent
port=int(sys.argv[sys.argv.index('-R')+1].split(':')[-1])
assert port!=8787
async def copy(src,dest):
    try:
        while data:=await src.read(65536):
            dest.write(data)
            await dest.drain()
    except ConnectionError:pass
    finally:dest.close()
async def bridge(r,w):
    first=await r.readuntil(b'\r\n\r\n')
    if not first.startswith(b'CONNECT fixture.lhr.life:443 '):
        w.close()
        return
    w.write(b'HTTP/1.1 200 Connection Established\r\n\r\n')
    await w.drain()
    await w.start_tls(context)
    up,down=await asyncio.open_connection('127.0.0.1',port)
    await asyncio.gather(copy(r,down),copy(up,w))
async def run():
    global context
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(here/'cert',here/'key')
    server=await asyncio.start_server(bridge,'127.0.0.1',0)
    (here/'info').write_text(str(server.sockets[0].getsockname()[1]))
    print('fixture.lhr.life tunneled with tls termination, https://fixture.lhr.life',flush=True)
    while not (here/'stop').exists():await asyncio.sleep(.1)
asyncio.run(run())
"""
with tempfile.TemporaryDirectory() as d:
 root=Path(d)
 movies=root/'Movies';movies.mkdir()
 clip='web/Movies/Room-test.webm'
 shutil.copyfile(clip,movies/'Private.webm')
 ssh=root/'ssh';ssh.write_text('#!'+sys.executable+'\n'+proxy);ssh.chmod(0o700)
 subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',root/'key','-out',root/'cert','-days','1','-subj','/CN=fixture.lhr.life'],check=True,stderr=subprocess.DEVNULL)
 env={'PATH':d+':'+os.environ['PATH'],'AFTERHOURS_ONLINE':'1','AFTERHOURS_DATA':d+'/cache'}
 proc=subprocess.Popen([os.environ.get('BINARY','target/debug/afterhours-online'),'--movies',movies],env=env,stdout=subprocess.PIPE,text=True)
 try:
  owner=proc.stdout.readline().strip().split()[-1]
  for i in range(100):
   if (root/'info').exists():break
   time.sleep(.05)
  port=(root/'info').read_text()
  with sync_playwright() as pw:
   b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--ignore-certificate-errors','--proxy-server=http://127.0.0.1:'+port,'--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required'])
   def page(url):
    x=b.new_page()
    x.set_default_timeout(8500)
    x.on('pageerror',lambda e:print('JS',e))
    x.on('console',lambda m:print(m.text[:140]) if m.type=='error' else None)
    x.goto(url)
    return x
   def until(tab,expr):
    for i in range(100):
     if tab.evaluate(expr):return
     tab.wait_for_timeout(100)
    raise AssertionError(expr)
   a=page(owner)
   a.wait_for_selector('body.jf')
   a.click('main button')
   a.click('#create')
   a.wait_for_selector('#connectionNote[data-ok=true]')
   invite=a.input_value('#invite')
   assert invite.startswith('https://fixture.lhr.life/#join=') and 'owner' not in invite
   g=page(invite)
   assert g.is_hidden('#hostZone')
   assert g.evaluate('''async()=>{for(const path of ['/catalog','/solo','/personal','/prepare','/guest-status','/connection-info','/art/a/Solo']){
    if((await fetch(path,{method:['/catalog','/solo','/personal','/prepare'].includes(path)?'POST':'GET'})).status!==404)return false
   }return true}''')
   assert g.evaluate('''()=>new Promise(resolve=>{
    const ws=new WebSocket('wss://'+location.host+'/ws')
    ws.onopen=()=>ws.send(JSON.stringify({kind:'create',name:'Test'}))
    ws.onmessage=m=>resolve(JSON.parse(m.data).kind==='error')
    ws.onclose=()=>resolve(false)
   })''')
   print('Guest-only routes and room creation checks passed')
   g.fill('#nick','Mira');g.click('#join');g.wait_for_selector('#focus')
   v='document.querySelector(".picture video")'
   a.evaluate(v+'.play()')
   until(g,v+'.currentTime>0.2')
   a.evaluate(v+'.pause()');a.evaluate(v+'.currentTime=9')
   until(g,v+'.paused&&Math.abs('+v+'.currentTime-9)<.5')
   g.click('#focus');g.fill('form input','hey');g.press('form input','Enter')
   a.wait_for_selector('#log:has-text("hey")')
   for tab in [a,g]:
    tab.click('.joinCall');tab.wait_for_selector('.mic[aria-pressed=true]');tab.click('.cam')
   until(g,'Array.from(document.querySelectorAll(".cameraDock img")).some(i=>i.naturalWidth>0)')
   print('TLS playback, sync, chat and camera relay passed')
   (root/'stop').touch()
   a.wait_for_selector('#connectionNote[data-ok=false]',timeout=22500)
   assert a.is_disabled('#copy') and not a.input_value('#invite')
   print('Tunnel shutdown disables invite')
   b.close()
 finally:
  proc.send_signal(signal.SIGINT);proc.wait(timeout=5)
