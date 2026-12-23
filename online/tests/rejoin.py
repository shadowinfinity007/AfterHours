"""Run against a debug build with a loopback-only Supabase test double."""
import os, json, subprocess, time, threading, socket
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
class Stub(BaseHTTPRequestHandler):
 def reply(self,status,data):
  self.send_response(status)
  self.send_header('Access-Control-Allow-Origin','*')
  self.send_header('Access-Control-Allow-Headers','*')
  self.send_header('Content-Type','application/json')
  self.end_headers()
  self.wfile.write(json.dumps(data).encode())
 def do_OPTIONS(self):self.reply(200,{})
 def user(self,name):return dict(id=name,email=name+'@example.org',email_confirmed_at='2025-01-01T00:00:00Z',aud='authenticated',role='authenticated')
 def do_POST(self):
  body=json.loads(self.rfile.read(int(self.headers.get('Content-Length','0'))) or '{}')
  name=body.get('email','').split('@')[0]
  self.reply(200,dict(access_token='test-'+name,token_type='bearer',refresh_token='fixture',expires_in=3600,user=self.user(name)))
 def do_GET(self):
  token=self.headers.get('authorization','')
  if token not in ['Bearer test-'+n for n in ['host','guest','other','two','three','four']]:return self.reply(401,{})
  self.reply(200,self.user(token[12:]))
stub=ThreadingHTTPServer(('127.0.0.1',0),Stub)
threading.Thread(target=stub.serve_forever,daemon=True).start()
with socket.socket() as s:
 s.bind(('127.0.0.1',0));port=s.getsockname()[1]
env=dict(os.environ,PORT=str(port),SUPABASE_URL='http://127.0.0.1:'+str(stub.server_port),SUPABASE_PUBLISHABLE_KEY='sb_publishable_fixture')
env.pop('PUBLIC_ORIGIN',None)
proc=subprocess.Popen(['target/debug/afterhours-online'],env=env,stdout=subprocess.PIPE,text=True)
try:
 proc.stdout.readline();url=proc.stdout.readline().strip()
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=os.getenv('CHROME'))
  errors=[]
  def login(name,link=url):
   p=b.new_page(viewport={'width':390,'height':845})
   p.set_default_timeout(5500)
   p.on('pageerror',lambda e:errors.append(str(e)))
   p.add_init_script('''const WS=window.WebSocket; window.WebSocket=class extends WS{constructor(...a){super(...a);window.testSocket=this}}''')
   p.goto(link)
   if link==url:p.click('#account')
   p.fill('#email',name+'@example.org');p.fill('#password','fixture-password')
   p.click('#submitAuth');expect(p.locator('#account')).to_have_text('Sign out')
   return p
  h=login('host')
  assert h.request.get(url+'ongoing').status==401
  h.click('#roomOpen');h.fill('#nick','Sree');h.set_input_files('#movie',str(Path('../Movies/Room-test.webm').resolve()));h.click('#create')
  invite=h.input_value('#invite')
  def join(n):
   p=login(n,invite);p.fill('#nick',n);p.click('#join');p.wait_for_selector('#count');return p
  g=join('guest')
  other=login('other')
  assert other.evaluate('''async()=>await (await fetch('/ongoing',{headers:{Authorization:'Bearer test-other'}})).json()''')==[]
  print('PASS account isolation')
  for p in (h,g):
   p.click('#callJoin');expect(p.locator('#callJoin')).to_have_text('Leave call')
  g.context.set_offline(True)
  g.evaluate("window.testSocket.close()")
  expect(g.locator('#panel')).not_to_be_visible()
  g.context.set_offline(False)
  g.evaluate("window.dispatchEvent(new Event('online'))")
  expect(g.locator('#liveRooms button')).to_have_text('Rejoin call')
  g.click('#liveRooms button')
  expect(g.locator('#callJoin')).to_have_text('Leave call')
  expect(h.locator('#members')).to_contain_text('guest')
  print('PASS same-tab network drop and muted call rejoin')
  g.close()
  expect(h.locator('#count')).to_have_text('1 in the room')
  fresh=login('guest')
  expect(fresh.locator('#liveRooms strong')).to_have_text('Sree is hosting')
  expect(fresh.locator('#liveRooms button')).to_have_text('Rejoin call')
  fresh.click('#liveRooms button')
  expect(fresh.locator('#callJoin')).to_have_text('Leave call')
  for control in ['#micToggle','#camToggle']:expect(fresh.locator(control)).to_have_attribute('aria-pressed','false')
  expect(h.locator('#count')).to_have_text('2 in the room')
  print('PASS disconnected guest rejoined on a new device')
  guests=[join(n) for n in ['two','three','four']]
  replacement=login('guest');replacement.click('#liveRooms button')
  expect(replacement.locator('#count')).to_have_text('5 in the room')
  print('PASS stale seat replaced in full room')
  h.click('#close');h.click('#confirmLeave')
  expect(replacement.locator('#roomNotice')).to_have_text('The host has ended the watch party.')
  replacement.reload();expect(replacement.locator('#account')).to_have_text('Sign out')
  assert replacement.evaluate('''async()=>await (await fetch('/ongoing',{headers:{Authorization:'Bearer test-guest'}})).json()''')==[]
  assert not errors,errors
  print('PASS host closure and session persistence')
finally:
 proc.terminate();proc.wait();stub.shutdown()
