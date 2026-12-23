"""Exercise social UI and WebRTC calls with synthetic camera/microphone.
Build with cargo build --locked, install Playwright + Chromium, then run from online:
    python tests/social_browser.py ../Movies/Room-test.webm
Set CHROME to a local Chromium executable. No real devices or external TURN required.
"""
import os,sys,subprocess,tempfile,socket
from pathlib import Path
from contextlib import ExitStack
from playwright.sync_api import sync_playwright,expect

clip=Path(sys.argv[1]).resolve()
exe=Path('target/debug/afterhours-online'+('.exe' if os.name=='nt' else '')).resolve()
with socket.socket() as sock:
    sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]

with ExitStack() as stack:
    temp=stack.enter_context(tempfile.TemporaryDirectory())
    proc=stack.enter_context(subprocess.Popen([str(exe)],cwd=temp,env={**os.environ,'PORT':str(port)},stdout=subprocess.PIPE,text=True))
    stack.callback(proc.terminate)
    assert 'Local test' in proc.stdout.readline()
    url=proc.stdout.readline().strip()
    pw=stack.enter_context(sync_playwright())
    b=pw.chromium.launch(executable_path=os.environ.get('CHROME'),args=[
        '--no-sandbox','--disable-gpu','--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream','--allow-loopback-in-peer-connection',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        '--autoplay-policy=no-user-gesture-required'])
    stack.callback(b.close)
    errors=[]
    def page(name,mobile=False):
        ctx=b.new_context(viewport={'width':375,'height':812} if mobile else {'width':1280,'height':900},
            is_mobile=mobile,has_touch=mobile,permissions=['microphone','camera'])
        page=ctx.new_page()
        page.set_default_timeout(10000)
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.add_init_script("""const Real=window.RTCPeerConnection;window.links=[];
        window.RTCPeerConnection=class extends Real {constructor(...args){super(...args);links.push(this)}};
        window.captures=[];
        const media=navigator.mediaDevices;
        if(media){const orig=media.getUserMedia.bind(media);media.getUserMedia=async opts=>{
          const stream=await orig(opts);captures.push(...stream.getTracks());return stream;
        }}
        """)
        return page
    h=page('Host')
    h.goto(url);h.locator('#roomOpen').first.click();h.fill('#nick','Host');h.set_input_files('#movie',str(clip));h.click('#create')
    invite=h.locator('#invite').input_value()
    g=page('Friend',True)
    g.goto(invite);g.fill('#nick','Friend');g.click('#join')
    expect(h.locator('#members')).to_contain_text('Friend')
    h.click('#viewerList summary');expect(h.locator('#members')).to_be_visible();h.click('#viewerList summary')
    g.click('#readyToggle');expect(h.locator('#readyCount')).to_have_text('1/2 ready')
    h.click('#readyToggle');expect(g.locator('#readyCount')).to_have_text('2/2 ready')
    assert h.locator('video').first.evaluate('v=>v.paused')
    g.get_by_role('button',name='React 🔥',exact=True).click()
    expect(h.locator('#reactionBurst')).to_have_text('Friend 🔥')
    g.click('#cinemaToggle');assert not g.locator('#log').is_visible() and h.locator('#log').is_visible()
    g.click('#cinemaToggle');assert g.locator('#log').is_visible()
    assert h.evaluate('captures.length')==0 and g.evaluate('captures.length')==0
    print('PASS roster, ready state, reactions, local cinema mode, no automatic capture',flush=True)
    h.click('#callJoin');g.click('#callJoin')
    expect(h.locator('#callJoin')).to_have_text('Leave call')
    expect(g.locator('#callJoin')).to_have_text('Leave call')
    h.click('#micToggle');g.click('#micToggle');h.click('#camToggle')
    expect(h.locator('#camToggle')).to_have_text('Cam off')
    expect(g.locator('#micToggle')).to_have_text('Mute')
    for p in (h,g):
        p.wait_for_function("()=>links.length===1&&links[0].connectionState==='connected'",timeout=25000)
    g.wait_for_function("""async()=>{const stats=await links[0].getStats();return [...stats.values()].some(x=>x.type==='inbound-rtp'&&x.kind==='video'&&x.framesDecoded>0)&&[...stats.values()].some(x=>x.type==='inbound-rtp'&&x.kind==='audio'&&x.bytesReceived>0)}""",timeout=20000)
    def check_camera(count,rate,fps):
        h.wait_for_function("""([count,rate,fps])=>{
          const senders=links.filter(pc=>pc.connectionState==='connected')
            .flatMap(pc=>pc.getSenders()).filter(s=>s.track?.kind==='video');
          return senders.length===count && senders.every(s=>{
            const enc=s.getParameters().encodings[0];
            return enc.maxBitrate===rate && enc.maxFramerate===fps;
          })
        }""",arg=[count,rate,fps],timeout=18000)
    check_camera(1,240000,12)
    # Inject only the network feedback, keeping real Chromium senders and tracks.
    h.evaluate("""()=>{links[0].getStats=async()=>new Map([[1,
      {type:'remote-inbound-rtp',fractionLost:0.12,roundTripTime:0.5}]])}""")
    check_camera(1,70000,7)
    h.evaluate("""()=>{links[0].getStats=async()=>new Map([[1,
      {type:'remote-inbound-rtp',fractionLost:0,roundTripTime:0.05}]])}""")
    check_camera(1,240000,12)
    h.evaluate("()=>delete links[0].getStats")
    print('PASS camera limit, congestion response and recovery',flush=True)
    print('PASS WebRTC microphone and camera received in a separate call connection',flush=True)
    h.locator('video').first.evaluate('v=>v.play()')
    g.wait_for_function("""()=>{const v=document.querySelector('#screen video');return v&&!v.paused&&v.currentTime>0.3&&v.videoWidth>0}""")
    g.fill('form input','Still watching');g.click('form button');expect(h.locator('#log')).to_contain_text('Still watching')
    assert not g.locator('#screen video').evaluate('v=>v.controls')
    print('PASS movie streaming, chat and host-only controls while in call',flush=True)
    late=page('Third')
    late.goto(invite);late.fill('#nick','Third');late.click('#join')
    late.click('#callJoin');expect(late.locator('#callJoin')).to_have_text('Leave call')
    late.click('#micToggle')
    for p in (h,g,late):
        p.wait_for_function("()=>links.filter(pc=>pc.connectionState==='connected').length===2",timeout=25000)
    check_camera(2,120000,12)
    print('PASS three-person call mesh including guest-to-guest WebRTC',flush=True)
    h.click('#camToggle');expect(h.locator('#camToggle')).to_have_text('Cam on')
    assert h.evaluate("captures.filter(t=>t.kind==='video').every(t=>t.readyState==='ended')")
    g.click('#callJoin')
    assert g.evaluate("captures.every(t=>t.readyState==='ended')")
    expect(h.locator('#callTiles')).not_to_contain_text('Friend')
    h.click('#close')
    expect(h.locator('#leaveTitle')).to_have_text('End watch party?')
    h.click('#cancelLeave')
    expect(h.locator('#leaveConfirm')).not_to_be_visible()
    h.click('#close')
    h.click('#confirmLeave')
    expect(late.locator('#roomNotice')).to_have_text('The host has ended the watch party.')
    assert late.evaluate("captures.every(t=>t.readyState==='ended')")
    assert h.evaluate("captures.every(t=>t.readyState==='ended')")
    print('PASS camera off, leave and room close stop devices',flush=True)
    assert not errors,errors
