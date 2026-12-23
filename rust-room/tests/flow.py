"""Run from the project root after cargo build. Needs playwright and Chromium."""
import subprocess, os,time
from playwright.sync_api import sync_playwright
server=subprocess.Popen([os.environ.get('BINARY','target/debug/afterhours-online')],env={'PORT':'8787'})
clip='web/Movies/Room-test.webm'
errors=[]
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required'])
  def until(tab,expr,timeout=6000):
   for i in range(timeout//100):
    if tab.evaluate(expr):return
    tab.wait_for_timeout(100)
   raise AssertionError((expr,tab.inner_text('#status')))
  def page(url):
   a=b.new_page()
   a.set_default_timeout(6000)
   a.on('pageerror',lambda e: (errors.append(str(e)), print('error',e)))
   a.on('console',lambda m:print(m.text[:160]) if m.type=='error' else None)
   a.goto(url)
   return a
  a=page(os.getenv('OWNER','http://127.0.0.1:8787'))
  if os.getenv('OWNER'):
   a.wait_for_selector('body.jf')
   a.click('main button')
  else:
   a.click('header button')
   a.set_input_files('#movie',clip)
  a.click('#create')
  a.wait_for_selector('#invite')
  g=page(a.input_value('#invite'))
  g.fill('#nick','Mira')
  g.click('#join')
  g.wait_for_selector('#focus')
  print('joined',g.inner_text('#status'))
  v='document.querySelector(".picture video")'
  if os.getenv('OWNER'):
   until(g,'document.querySelectorAll(".tracks select")[0].options.length>=3')
   g.locator('.tracks select').nth(1).select_option('3',force=True)
   until(g,v+'.textTracks.length>0 && '+v+'.textTracks[0].cues?.length===1')
   print('Jellyfin alternate tracks and guest captions OK')
  a.evaluate(v+'.play()')
  until(g,v+'.currentTime>0.3',timeout=7000)
  a.evaluate(v+'.pause()')
  a.evaluate(v+'.currentTime=8')
  until(g,v+'.paused && Math.abs('+v+'.currentTime-8)<0.4',timeout=5000)
  a.click('#minimize')
  a.click('#liveRooms button')
  until(a,'document.querySelector("#invite").value.length>20')
  print('video, sync, seek and return OK')
  g.click('#focus')
  g.click('#ready')
  a.wait_for_selector('#count:has-text("1 / 2")')
  g.fill('form input','hello')
  g.press('form input','Enter')
  a.wait_for_selector('#log:has-text("hello")')
  g.locator('#reactions button').first.click()
  a.wait_for_selector('#burst span')
  print('ready chat reaction OK')
  for tab in (a,g):
   tab.click('.joinCall')
   tab.wait_for_selector('.mic[aria-pressed=true]')
   tab.click('.cam')
  until(a,'Array.from(document.querySelectorAll(".cameraDock img")).some(i=>i.naturalWidth>0)',timeout=6500)
  print('camera relay OK')
  g.click('.guestTool[title^=Audio]')
  g.locator('details summary').last.click()
  g.set_input_files('#volunteer',clip)
  g.click('#offer')
  a.click('#accept')
  a.wait_for_selector('#source:has-text("Mira")')
  until(g,v+'.readyState>=2')
  a.click('#reset')
  a.wait_for_selector('#reset',state='hidden')
  until(g,v+'.readyState>=2')
  print('handoff OK')
  a.set_input_files('#replaceMovie',clip)
  until(g,v+'.currentTime<1 && '+v+'.readyState>=2')
  a.click('#closeDialog')
  g.wait_for_selector('#status:has-text("ended")')
  print('replacement and close OK')
  assert not errors,errors
  b.close()
finally:
 server.terminate();server.wait()
