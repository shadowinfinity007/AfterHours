"""Native owner, private catalog, resume and guest streaming. Requires ffmpeg."""
import os, tempfile, subprocess, shutil, time, json
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from playwright.sync_api import sync_playwright
binary=os.environ.get('BINARY','target/debug/afterhours-online')
base='http://127.0.0.1:8787'
with tempfile.TemporaryDirectory() as tmp:
 root=Path(tmp)/'Movies'
 root.mkdir()
 file=root/'Test.Movie.2024.webm'
 shutil.copyfile('web/Movies/Room-test.webm',file)
 file.with_suffix('.en.srt').write_text('1\n00:00:00,000 --> 00:00:12,000\nHello Stark\n')
 (root/'link.webm').symlink_to(file)
 def start():
  global proc,owner,admin
  proc=subprocess.Popen([binary,'--movies',root],env={'AFTERHOURS_DATA':tmp+'/state','PATH':os.environ['PATH']},stdout=subprocess.PIPE,text=True)
  owner=proc.stdout.readline().split()[-1]
  admin=owner.split('#owner=')[1]
 def api(path,**params):
  return json.load(urlopen(Request(base+'/'+path,json.dumps(dict(admin=admin)|params).encode(),{'Content-Type':'application/json'}),timeout=20))
 start()
 try:
  try:api('catalog',admin='invalid');assert False
  except HTTPError as e:assert e.code==403
  for _ in range(80):
   films=api('catalog')
   if films[0].get('poster'):break
   time.sleep(.1)
  assert len(films)==1 and films[0]['title']=='Test Movie' and films[0]['poster']
  item=films[0]['id']
  src=api('solo',item=item)['src']
  assert urlopen(Request(base+src,headers={'Range':'bytes=4-17'})).read()==file.read_bytes()[4:18]
  print('private catalog, art, byte ranges OK')
  with sync_playwright() as pw:
   b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--autoplay-policy=no-user-gesture-required'])
   def page(url):
    p=b.new_page();p.set_default_timeout(6500)
    p.on('pageerror',lambda e:print('JS',e))
    p.goto(url);return p
   a=page(owner)
   a.wait_for_selector('body.jf')
   assert 'owner=' not in a.url
   a.click('main button:last-child')
   a.click('main button:nth-child(2)')
   a.wait_for_selector('dialog video')
   a.evaluate('document.querySelector("dialog video").play()')
   a.evaluate('document.querySelector("dialog video").currentTime=9')
   a.wait_for_timeout(450);a.click('#closeDialog')
   a.wait_for_selector('.resumeCard')
   a.click('main button')
   a.click('#create')
   a.wait_for_selector('#invite')
   g=page(a.input_value('#invite'))
   g.click('#join')
   g.wait_for_selector('#focus')
   v='document.querySelector(".picture video")'
   a.evaluate(v+'.play()')
   for i in range(60):
    if g.evaluate(v+'.currentTime>0.2'):break
    g.wait_for_timeout(100)
   assert g.evaluate(v+'.currentTime>0.2'),g.inner_text('#status')
   g.locator('.tracks select').nth(1).select_option('900000',force=True)
   g.wait_for_timeout(600)
   assert g.evaluate(v+'.textTracks[0].cues.length')==1
   a.click('#closeDialog');b.close()
  print('solo, native party, guest playback and SRT OK')
  proc.terminate();proc.wait();start()
  assert item in api('personal')['saved'] and item in api('personal')['history']
  assert not api('personal',profile='Mira')['saved']
  print('profiles and restart persistence OK')
  assert api('prepare',item=item)['ok']
  assert api('catalog')[0]['prepared']
  print('MP4 conversion OK')
 finally:
  proc.terminate();proc.wait()
