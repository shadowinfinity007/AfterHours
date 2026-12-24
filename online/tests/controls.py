"""Run after a debug build. Pass a second playable WebM (>20s) or reuse Room-test.webm."""
from contextlib import ExitStack
from pathlib import Path
import os
import socket
import subprocess
import sys

from playwright.sync_api import expect, sync_playwright

clip=Path('../Movies/Room-test.webm').resolve()
second=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else clip
errors=[]
shots=os.environ.get('SCREENSHOTS')

def capture(p,name):
    if shots:
        p.screenshot(path=str(Path(shots)/(name+'.png')))

def page(link):
    p=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,permissions=['microphone','camera'])
    p.set_default_timeout(8000)
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('dialog',lambda d:d.accept())
    p.goto(link)
    return p

def join(link,name):
    p=page(link)
    p.fill('#nick',name)
    p.click('#join')
    p.wait_for_selector('#count')
    return p

def wait(p,expr):
    p.wait_for_function('() => { const v=document.querySelector("#moviePane video");return v && ('+expr+') }',timeout=13000)

def manage(h,who='Sree'):
    if not h.locator('#viewerList').evaluate('el=>el.open'):
        h.click('#viewerList summary')
    h.locator('.manageGuest').filter(has_text=who).click()

def grant(h,rights):
    manage(h)
    for item in ('play','skip','seek','speed','movie','remove'):
        h.locator('#roomTools input[value="'+item+'"]').set_checked(item in rights)
    if 'play' in rights:capture(h,'permissions')
    capture(h,'grant')
    h.click('.saveGrants')

def share(p):
    p.click('.controlsButton')
    p.set_input_files('#shareFile',str(second))
    if p.locator('.remotePlay').count():capture(p,'granted')
    capture(p,'share')
    p.click('.shareMovie')
    expect(p.locator('#roomTools')).not_to_be_visible()
    expect(p.locator('#members .sharingBadge')).to_have_text('Sharing')
    wait(p,'v.src.startsWith("blob:") && v.readyState>=1')

def check(mode):
    h=page(url)
    h.click('#roomOpen');h.fill('#nick','Host')
    h.set_input_files('#movie',str(clip))
    h.select_option('#mode',mode)
    h.click('#create')
    invite=h.input_value('#invite')
    assert '/invite#join=' in invite
    g=join(invite,'Sree')
    expect(g.locator('.controlsButton')).not_to_be_visible()
    g.click('#viewerList summary');g.click('.askControl')
    expect(h.locator('.requestBadge')).to_have_text('Requested control')
    grant(h,['skip'])
    expect(g.locator('.guestAhead')).to_be_visible()
    expect(g.locator('.guestPlay')).not_to_be_visible()
    expect(g.locator('.guestBar input')).not_to_be_visible()
    g.click('.guestAhead')
    wait(h,'Math.abs(v.currentTime-10)<.2')
    g.click('.guestBack')
    wait(h,'v.currentTime<.2')
    g.click('.controlsButton')
    assert not g.locator('.remotePlay,#shareFile,.remoteJump').count()
    g.click('.skipAhead')
    wait(h,'Math.abs(v.currentTime-10)<.2')
    g.click('.toolsClose')
    print('PASS',mode,'request, grant and skip-only controls')
    grant(h,['play','seek','speed','movie'])
    expect(g.locator('.guestAhead')).not_to_be_visible()
    expect(g.locator('.guestPlay')).to_be_visible()
    g.click('#expand')
    expect(g.locator('.guestBar input')).to_be_visible()
    g.locator('.guestBar input').evaluate("el=>{el.value=5;el.dispatchEvent(new Event('change'))}")
    wait(h,'Math.abs(v.currentTime-5)<.2')
    g.click('.guestPlay')
    wait(h,'!v.paused')
    expect(g.locator('.guestPlay')).to_have_text('Pause')
    g.click('.guestPlay')
    wait(h,'v.paused')
    g.click('#expand')
    g.click('.controlsButton')
    g.fill('[aria-label="Movie timestamp"]','0:02')
    g.click('.remoteJump')
    wait(h,'Math.abs(v.currentTime-2)<.2')
    g.select_option('.speedChoice select','1.25')
    wait(h,'v.playbackRate===1.25')
    g.click('.remotePlay')
    wait(h,'!v.paused')
    wait(g,'v.videoWidth>0 && !v.paused')
    old=g.locator('#screen video').evaluate('v=>v.src')
    g.click('.toolsClose')
    h.click('#callJoin');g.click('#callJoin')
    expect(g.locator('#callJoin')).to_have_text('Leave call')
    h.click('#viewerList summary')
    capture(h,'members')
    h.click('#viewerList summary')
    g.click('.controlsButton')
    g.set_input_files('#shareFile',dict(name='invalid.webm',mimeType='video/webm',buffer=b'bad movie'))
    g.click('.shareMovie')
    expect(g.locator('.shareError')).to_contain_text('cannot read')
    wait(h,'!v.paused')
    g.click('.toolsClose')
    share(g)
    expect(h.locator('#playback')).to_have_text('Paused')
    expect(h.locator('#callJoin')).to_have_text('Leave call')
    assert not g.locator('#inviteBar').is_visible()
    if mode=='relay':
        assert g.request.get(old).status==404
        wait(h,'v.readyState>=1')
        src=h.locator('#hostPlayer video').evaluate('v=>v.src')
        assert h.request.get(src,headers={'Range':'bytes=39-391'}).body()==second.read_bytes()[39:392]
    h.click('.playToggle')
    wait(g,'!v.paused && v.currentTime>.1')
    wait(h,'!v.paused && v.videoWidth>0')
    late=join(invite,'Third')
    wait(late,'!v.paused && v.videoWidth>0')
    if mode=='direct':
        for p in [h,late]:
            wait(p,'v.srcObject?.getVideoTracks().length && v.currentTime>.1')
    else:
        for p in [h,late]:
            assert p.locator('#moviePane video').evaluate('v=>v.videoWidth')==g.locator('#moviePane video').evaluate('v=>v.videoWidth')
    print('PASS',mode,'guest file playing on host and late viewer, call intact')
    h.click('.playToggle')
    wait(g,'v.paused')
    h.fill('#when','0:16');h.click('#go')
    wait(g,'Math.abs(v.currentTime-16)<.25')
    g.click('.controlsButton');g.click('.remotePlay')
    wait(g,'!v.paused')
    grant(h,['movie'])
    expect(g.locator('.guestBar')).not_to_be_visible()
    expect(g.locator('#roomTools')).not_to_be_visible()
    wait(g,'!v.paused')
    g.click('.controlsButton')
    assert not g.locator('.remotePlay').count()
    manage(h);h.click('.revokeAll')
    for p in [g,h,late]:
        expect(p.locator('#playback')).to_have_text('No movie')
        wait(p,'v.paused && !v.srcObject && !v.getAttribute("src")')
    if mode=='relay':assert h.request.get(src).status==404
    expect(g.locator('.controlsButton')).not_to_be_visible()
    g.fill('#discussion form input','Still here')
    g.click('#discussion form button')
    expect(h.locator('#log')).to_contain_text('Still here')
    grant(h,['movie'])
    share(g)
    h.set_input_files('#replaceMovie',str(clip))
    wait(h,'v.src.startsWith("blob:") && v.readyState>=1')
    expect(g.locator('#members .sharingBadge')).to_have_count(0)
    share(g)
    g.close()
    expect(h.locator('#playback')).to_have_text('No movie')
    wait(late,'!v.srcObject && !v.getAttribute("src")')
    h.set_input_files('#replaceMovie',str(clip))
    wait(h,'v.src.startsWith("blob:") && v.readyState>=1')
    h.click('.playToggle')
    wait(late,'!v.paused && v.videoWidth>0')
    print('PASS',mode,'revoke, guest disconnect, host takes over')
    again=join(invite,'Sree')
    expect(again.locator('.controlsButton')).not_to_be_visible()
    manage(h);h.click('.removeGuest')
    expect(again.locator('#roomNotice')).to_contain_text('removed')
    h.click('#close');h.click('#confirmLeave')
    expect(late.locator('#roomNotice')).to_contain_text('host has ended')
    for p in h,late,again:p.close()
    assert not errors,errors
    print('PASS',mode,'fresh permissions on rejoin and host end')

with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
with ExitStack() as stack:
    env=dict(os.environ,PORT=str(port))
    for k in ('PUBLIC_ORIGIN','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY'):env.pop(k,None)
    proc=stack.enter_context(subprocess.Popen(['target/debug/afterhours-online'],env=env,stdout=subprocess.PIPE,text=True))
    stack.callback(proc.terminate)
    proc.stdout.readline()
    url=proc.stdout.readline().strip()
    pw=stack.enter_context(sync_playwright())
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME'),args=[
        '--no-sandbox','--disable-gpu','--disable-background-timer-throttling','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
        '--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns'])
    stack.callback(browser.close)
    for mode in ('relay','direct'):
        try:check(mode)
        except Exception:
            for i,ctx in enumerate(browser.contexts):
                for p in ctx.pages:
                    print('diag',i,p.evaluate('''()=>{const v=document.querySelector("video");return [document.querySelector("#status")?.textContent,document.querySelector("#permissionNotice")?.textContent,v?.paused,v?.currentTime,v?.videoWidth,v?.srcObject?.getTracks().length,document.querySelector(".shareError")?.textContent]}'''))
                    capture(p,'debug'+str(i))
            print(errors)
            raise
