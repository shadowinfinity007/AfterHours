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
    p.route("https://api.giphy.com/**",mock)
    p.route("https://media.giphy.com/**",lambda r:r.fulfill(path="web/art/"+Path(r.request.url).stem+".jpg"))
    p.goto(link)
    return p

def join(link,name):
    p=page(link)
    p.fill('#nick',name)
    p.click('#join')
    p.wait_for_selector('#count')
    return p

from urllib.parse import parse_qs,urlparse
def mock(route):
    query=parse_qs(urlparse(route.request.url).query)
    if query.get('q')==['limit']:
        return route.fulfill(status=429)
    ids=query.get('ids',['0,1,2,3,4,5'])[0].split(',')
    route.fulfill(json={'data':[dict(id=i,title='Sample',images={'fixed_width':{'url':'https://media.giphy.com/'+i+'.gif'}}) for i in ids]})

def check():
    h=page(url)
    h.click('#roomOpen');h.fill('#nick','Host')
    h.set_input_files('#movie',str(clip))
    h.select_option('#mode','relay')
    h.click('#create')
    invite=h.input_value('#invite')
    g=join(invite,'Sree')
    g.fill('#discussion form input','Draft')
    g.click('#gifOpen')
    g.wait_for_selector('.gifGrid img')
    g.wait_for_timeout(300)
    capture(g,'phone')
    field=g.locator('#gifTray input')
    field.fill('limit');field.press('Enter')
    expect(g.locator('#gifTray p')).to_contain_text('limit reached')
    field.fill('laugh');field.press('Enter')
    g.locator('.gifGrid button').first.click()
    expect(h.locator('.chatGif img')).to_be_visible()
    expect(g.locator('#discussion form input')).to_have_value('Draft')
    g.click('#discussion form button')
    expect(h.locator('#log')).to_contain_text('Draft')
    g.click('#gifOpen');g.click('#gifTray nav button:last-child')
    expect(g.locator('.gifGrid button')).to_have_count(1)
    g.click('#gifTray header button')
    h.set_viewport_size({'width':1280,'height':800})
    h.click('#gifOpen');h.wait_for_selector('.gifGrid img')
    h.wait_for_timeout(300);capture(h,'desktop')
    late=join(invite,'Mia')
    expect(late.locator('.chatGif img')).to_be_visible()
    for w,height in [(320,568),(390,844),(844,390)]:
        late.set_viewport_size({'width':w,'height':height})
        late.click('#gifOpen');late.wait_for_selector('.gifGrid img')
        assert late.evaluate("['#gifTray','#discussion form'].every(s=>{let n=document.querySelector(s);return n.scrollWidth<=n.clientWidth+1})")
        late.click('#gifTray header button')
    assert not errors,errors
    print('PASS GIF chat')

with socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    port=sock.getsockname()[1]
with ExitStack() as stack:
    env=dict(os.environ,GIPHY_API_KEY="test",PORT=str(port))
    for k in ('PUBLIC_ORIGIN','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY'):env.pop(k,None)
    proc=stack.enter_context(subprocess.Popen([os.getenv('TEST_SERVER','target/debug/afterhours-online')],env=env,stdout=subprocess.PIPE,text=True))
    stack.callback(proc.terminate)
    proc.stdout.readline()
    url=proc.stdout.readline().strip()
    pw=stack.enter_context(sync_playwright())
    browser=pw.chromium.launch(executable_path=os.getenv('CHROME'),args=[
        '--no-sandbox','--disable-gpu','--disable-background-timer-throttling','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',
        '--allow-loopback-in-peer-connection','--disable-features=WebRtcHideLocalIpsWithMdns'])
    stack.callback(browser.close)
    check()
