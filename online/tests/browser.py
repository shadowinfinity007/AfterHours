"""From online/, run cargo build, then python tests/browser.py path-to-40-second-webm.
Requires Playwright and Chromium. Set CHROME to use a specific executable."""
import os,sys,re,subprocess,tempfile
from pathlib import Path
from contextlib import ExitStack
from playwright.sync_api import sync_playwright,expect

clip=Path(sys.argv[1]).absolute()
exe=Path("target/debug/afterhours-online"+(".exe" if os.name=="nt" else "")).absolute()
errors=[];http=[]

def wait_js(page, expression, timeout=9000):
    # Poll through Playwright so the site's CSP can keep blocking eval.
    import time
    until=time.monotonic()+timeout/1000
    while not page.evaluate(expression):
        if time.monotonic()>until:
            raise AssertionError((expression, page.locator('#status').inner_text()))
        page.wait_for_timeout(80)

def page(mobile):
    ctx=b.new_context(viewport={'width':375,'height':812} if mobile else {'width':1280,'height':900},is_mobile=mobile,has_touch=mobile)
    p=ctx.new_page()
    p.set_default_timeout(9000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('request',lambda r:http.append(r.method) if r.url.startswith('http') else None)
    p.add_init_script("""const Real=window.RTCPeerConnection; window.links=[]; window.RTCPeerConnection=class extends Real{constructor(...a){super(...a);links.push(this)}};""")
    return p

def chat(a,b,msg):
    a.fill('form input',msg)
    a.click('form button')
    expect(b.locator('#log')).to_contain_text(msg)

def join(g,invite):
    g.goto(invite)
    g.fill('#nick','Friend')
    g.click('#join')
    expect(g.locator('#count')).to_contain_text('in the room')

def verify(g):
    if 'direct' not in sys.argv:
        wait_js(g,"()=>{const v=document.querySelector('video');return v&&v.videoWidth>0&&v.currentTime>0.3&&!v.paused}")
        print("PASS decoding",g.locator('video').evaluate('v=>[v.currentTime,v.videoWidth,v.webkitAudioDecodedByteCount]'))
        return
    try:
        wait_js(g,'''()=>{const v=document.querySelector('video');return v&&v.videoWidth>0&&v.currentTime>0.3&&v.srcObject?.getAudioTracks().length}''',timeout=12000)
        stats=g.evaluate("""async()=>[...await links.at(-1).getStats()].map(x=>x[1]).filter(x=>x.type==='inbound-rtp').map(x=>[x.kind,x.bytesReceived,x.framesDecoded,x.totalAudioEnergy])""")
        print('Incoming media stats',stats)
        assert any(row[0]=='video' and row[2]>0 for row in stats)
        assert any(row[0]=='audio' and row[1]>0 for row in stats)
    except Exception:
        for p in [h,g]:
            print('diag',p.locator('#status').inner_text(),p.evaluate('''()=>links.map(pc=>[pc.connectionState,pc.iceConnectionState,pc.signalingState,pc.localDescription?.sdp.match(/a=candidate:.*$/gm)?.length,pc.getSenders().map(s=>s.track?.kind)])'''),errors)
        raise

with ExitStack() as stack:
    temp=stack.enter_context(tempfile.TemporaryDirectory())
    if 'art' in sys.argv:
        for name in ['hero',*range(7)]:Path(temp,str(name)+'.jpg').write_bytes(b'test')
    proc=stack.enter_context(subprocess.Popen([str(exe)],cwd=temp,env={**os.environ,'PORT':os.environ.get('TESTPORT','8787')},stdout=subprocess.PIPE,text=True))
    stack.callback(proc.terminate)
    proc.stdout.readline()
    owner=proc.stdout.readline().strip()
    pw=stack.enter_context(sync_playwright())
    args=['--no-sandbox','--disable-gpu','--disable-background-timer-throttling']
    if 'loop' in sys.argv:args.extend(['--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns'])
    b=pw.chromium.launch(executable_path=os.environ.get('CHROME'),args=args)
    stack.callback(b.close)
    h,g=page('phone' in sys.argv),page('desktop' not in sys.argv)
    if 'fallback' in sys.argv:h.add_init_script("HTMLVideoElement.prototype.captureStream=undefined")
    h.goto(owner)
    if not h.locator("#nick").is_visible():
        h.locator("#roomOpen").first.click()
    h.fill('#nick','Sree')
    h.set_input_files('#movie',str(clip))
    if 'direct' in sys.argv:h.select_option('#mode','direct')
    h.click('#create')
    invite=h.locator('#invite').input_value()
    assert '#host' not in invite and '#join=' in invite
    if 'recovery' in sys.argv:
        # The first movie request fails while room signaling remains available.
        g.route('**/watch/*',lambda route:route.fulfill(status=503,body='offline'),times=1)
    join(g,invite)
    assert not g.locator('#sync').count()
    print('PASS join',flush=True)
    assert h.locator('.playToggle').is_visible()
    assert not g.locator('video').evaluate('v=>v.controls')
    assert not g.locator('#go, #when, #invite:visible').count()
    expect(g.locator('#sound')).to_have_text('Unmute')
    if 'direct' not in sys.argv:
        wait_js(g,"document.querySelector('video').readyState>0")
        # Simulate an OS play or seek while the room is paused.
        g.locator('video').evaluate("v=>{v.currentTime=6;v.play().catch(()=>{})}")
        wait_js(g,"()=>{const v=document.querySelector('video');return v.paused&&v.currentTime<0.05&&!v.seeking}")
        g.click('#sound')
        assert not g.locator('video').evaluate('v=>v.muted')
        assert g.locator('video').evaluate('v=>v.paused')
        g.locator('#volume').press('ArrowLeft')
        assert g.locator('video').evaluate('v=>v.volume<1')
        g.click('#expand')
        expect(g.locator('#expand')).to_have_text('Exit')
        assert not g.locator('video').evaluate('v=>v.controls')
        g.click('#expand')
        expect(g.locator('#expand')).to_have_text('Full')
        assert h.locator('video').evaluate('v=>v.paused && v.currentTime===0')
        print('PASS guest cannot play or seek when host is paused, local volume and fullscreen work')

    chat(g,h,'hi <b>movie</b>')
    assert h.locator('#log b').count()==0
    chat(h,g,'hello')
    print('PASS chat before playback',flush=True)
    if 'recovery' in sys.argv:
        g.evaluate('''() => {
          const v=document.querySelector('#screen video'), play=v.play.bind(v)
          v.play=()=>v.muted?play():Promise.reject(new DOMException('blocked','NotAllowedError'))
        }''')
    h.locator('video').evaluate('v=>v.play()')
    verify(g)
    if 'recovery' in sys.argv:
        assert g.locator('video').evaluate('v=>v.muted')
        assert not g.locator('#retry').is_visible()
        print('PASS temporary HTTP failure and muted playback fallback')
    if 'direct' not in sys.argv:
        g.locator('video').evaluate("v=>{v.pause();v.currentTime=29;v.playbackRate=2}")
        wait_js(g,"()=>{const v=document.querySelector('video');return !v.paused&&v.currentTime<12&&v.playbackRate===1}")
        assert h.locator('video').evaluate('v=>!v.paused && v.playbackRate===1 && v.currentTime<12')
        print('PASS guest pause, seek and rate change corrected during playback')
        g.locator('video').evaluate('v=>{v.currentTime+=0.45}')
        wait_js(g,"()=>{const v=document.querySelector('video');return !v.seeking&&v.playbackRate>0.94&&v.playbackRate<1}")
        assert h.locator('video').evaluate('v=>!v.paused&&v.playbackRate===1')
        print('PASS small drift corrected by viewer speed only')
    h.locator('video').evaluate('v=>v.pause()')
    h.fill('#when','0:16')
    h.click('#go')
    wait_js(h,"()=>{const v=document.querySelector('video');return v.paused&&Math.abs(v.currentTime-16)<.05}")
    expect(g.locator('#playback')).to_have_text('Paused')
    if 'direct' not in sys.argv:
        wait_js(g,"()=>{const v=document.querySelector('video');return v.paused&&Math.abs(v.currentTime-16)<.4}")
        wait_js(g,"()=>{const v=document.querySelector('video');return !v.seeking && v.readyState>=2 && document.querySelector('#elapsed').textContent.startsWith('0:16')}")
        if 'recovery' in sys.argv:
            # Reload with a temporary outage at the host's paused timestamp.
            g.route('**/watch/*',lambda route:route.fulfill(status=503,body='offline'),times=1)
            g.locator('video').evaluate('v=>v.load()')
            expect(g.locator('#status')).to_contain_text('Reconnecting')
            chat(g,h,'while recovering')
            wait_js(g,"()=>{const v=document.querySelector('video');return v.paused&&Math.abs(v.currentTime-16)<.05&&v.readyState>=2&&!v.seeking}")
            print('PASS movie recovery at 0:16 without losing chat')
        if 'preview' in sys.argv:
            h.evaluate("document.querySelector('#invite').value='Private invite'")
            h.screenshot(path='../host.png')
            g.screenshot(path='../viewer.png')
        g.locator('video').evaluate('v=>{v.currentTime=3}')
        wait_js(g,"()=>{const v=document.querySelector('video');return v.paused&&Math.abs(v.currentTime-16)<0.05&&!v.seeking}")
        src=g.locator('video').evaluate('v=>v.src')
        assert g.request.get(src,headers={'Range':'bytes=97-192'}).body()==clip.read_bytes()[97:193]
        assert g.request.get(src,headers={'Range':'bytes=899999999999-'}).status==416
        print('PASS arbitrary file ranges and paused seek')
    if 'recovery' in sys.argv:
        # Even when muted autoplay is denied, the guest can tap the movie.
        g.evaluate("""() => {
          const v=document.querySelector('#screen video'), play=v.play
          v.play=()=>{v.play=play;return Promise.reject(new DOMException('blocked','NotAllowedError'))}
        }""")
    h.locator('video').evaluate('v=>v.play()')
    if 'recovery' in sys.argv:
        expect(g.locator('#resumeMovie')).to_be_visible()
        expect(g.locator('#mediaState')).to_be_empty()
        expect(g.locator('#status')).to_be_hidden()
        expect(g.locator('#playback')).to_have_text('Paused')
        g.click('#resumeMovie')
        expect(g.locator('#resumeMovie')).to_be_hidden()
        wait_js(g,"()=>!document.querySelector('video').paused")
        print('PASS local play button without duplicate instructions')
    expect(g.locator('#playback')).to_have_text('Live')
    chat(h,g,'after seek')
    late=page(True)
    join(late,invite)
    expect(late.locator('#log')).to_contain_text('after seek')
    verify(late)
    if 'direct' not in sys.argv:
        assert not late.locator('video').evaluate('v=>v.controls')
        h.fill('#when','0:07')
        h.press('#when','Enter')
        for p in (g,late):
            wait_js(p,"()=>{const v=document.querySelector('video');return !v.paused && v.currentTime>=6.9 && v.currentTime<13}")
        print('PASS host timestamp jump syncs both guests while playing')
    assert g.evaluate("document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth+1")
    print('PASS pause/resume, chat and late join')
    h.click('#close')
    expect(h.locator('#leaveTitle')).to_have_text('End watch party?')
    h.click('#cancelLeave')
    expect(h.locator('#leaveConfirm')).not_to_be_visible()
    h.click('#close')
    h.click('#confirmLeave')
    for p in (g,late):expect(p.locator('#roomNotice')).to_have_text('The host has ended the watch party.')
    if 'direct' not in sys.argv:assert g.request.get(src).status==404
    bad=page(True)
    bad.goto(invite)
    bad.click('#join')
    expect(bad.locator('#status')).to_contain_text('invalid')
    print('PASS ending a room, invalidation, no HTTP uploads',set(http),errors)
    assert not errors and set(http)=={'GET'}

