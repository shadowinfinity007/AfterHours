"""Run against a debug build with a loopback-only Supabase test double."""
import os, json, subprocess, time, threading, socket
import base64, hashlib
from urllib.parse import urlsplit, parse_qs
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
  if urlsplit(self.path).path=='/auth/v1/signup':
   self.server.challenge=body['code_challenge']
   return self.reply(200,self.user(name))
  if self.path=='/auth/v1/token?grant_type=pkce':
   digest=hashlib.sha256(body['code_verifier'].encode('ascii')).digest()
   challenge=base64.urlsafe_b64encode(digest).decode('ascii').rstrip('=')
   if body.get('auth_code')!='local-code' or self.server.challenge!=challenge:
    return self.reply(400,dict(message='Invalid flow'))
   self.server.challenge=None
   name='oauth'
  self.reply(200,dict(access_token='test-'+name,token_type='bearer',refresh_token='fixture',expires_in=3600,user=self.user(name)))
 def do_GET(self):
  parts=urlsplit(self.path)
  if parts.path=='/auth/v1/authorize':
   query=parse_qs(parts.query)
   if (query.get('provider')!=['google'] or query.get('redirect_to')!=[url]
       or query.get('code_challenge_method')!=['s256']):
    return self.reply(400,dict(message='Unexpected OAuth request'))
   self.server.challenge=query['code_challenge'][0]
   self.send_response(302)
   self.send_header('Location',url+self.server.result)
   self.end_headers()
   return
  token=self.headers.get('authorization','')
  if token not in ['Bearer test-'+n for n in ['host','guest','other','two','three','four','oauth']]:return self.reply(401,{})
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
  expect(h.locator('#profileName')).to_have_text('host')
  expect(h.locator('#avatar')).to_have_text('H')
  h.click('[data-page=account]')
  expect(h.locator('#emailAddress')).to_have_text('host@example.org')
  h.click('[data-page=rooms]')
  expect(h.locator('#roomState')).to_contain_text('No ongoing rooms')
  h.click('[data-page=home]')
  expect(h.locator('#tabs button[aria-current]')).to_have_text('Home')
  assert h.request.get(url+'ongoing').status==401
  h.click('#roomOpen');h.fill('#nick','Sree');h.set_input_files('#movie',str(Path('../Movies/Room-test.webm').resolve()));h.click('#create')
  invite=h.input_value('#invite')
  # Use the bundled SDK against a local provider. Never navigate to Google.
  oauth=b.new_page(viewport={'width':360,'height':740},is_mobile=True,has_touch=True)
  oauth.on('pageerror',lambda e:errors.append(str(e)))
  oauth.set_default_timeout(5500)
  oauth.goto(invite)
  oauth.click('#switchAuth')
  expect(oauth.locator('#heading')).to_have_text('Create account')
  oauth.click('#reveal')
  expect(oauth.locator('#password')).to_have_attribute('type','text')
  stub.result='#error=access_denied&error_description=cancelled'
  oauth.click('#googleAuth')
  expect(oauth.locator('#authMessage')).to_contain_text('cancelled')
  assert oauth.url==url
  stub.result='?code=expired'
  oauth.click('#googleAuth')
  expect(oauth.locator('#authMessage')).to_contain_text('Sign in again')
  expect(oauth.locator('#account')).to_have_text('Sign in')
  assert oauth.url==url
  stub.result='?code=local-code'
  oauth.click('#googleAuth')
  expect(oauth.locator('#account')).to_have_text('Sign out')
  expect(oauth.locator('#code')).to_have_value(invite.split('#join=')[1])
  assert oauth.url==url and stub.challenge is None
  oauth.reload()
  expect(oauth.locator('#account')).to_have_text('Sign out')
  oauth.click('#profile');oauth.click('#authAction')
  expect(oauth.locator('#account')).to_have_text('Sign in')
  oauth.fill('#homeCode',invite)
  oauth.click('#homeGo');oauth.click('#googleAuth')
  expect(oauth.locator('#code')).to_have_value(invite.split('#join=')[1])
  oauth.fill('#nick','Other')
  oauth.click('#join')
  expect(oauth.locator('#count')).to_have_text('2 in the room')
  oauth.click('#close');oauth.click('#confirmLeave')
  expect(h.locator('#count')).to_have_text('1 in the room')
  oauth.click('#profile');oauth.click('#authAction')
  expect(oauth.locator('#account')).to_have_text('Sign in')
  oauth.click('#roomOpen');oauth.click('#googleAuth')
  expect(oauth.locator('#hostZone')).to_be_visible()
  oauth.close()
  print('PASS Google PKCE, cancellation, retry, invite URL, pasted invite, hosting and reload')
  # Confirming an email in a second tab releases the original sign-in sheet.
  email=b.new_context().new_page()
  email.goto(invite);email.click('#switchAuth')
  email.fill('#email','oauth@example.org');email.fill('#password','fixture-password')
  email.click('#submitAuth')
  expect(email.locator('#authMessage')).to_contain_text('Check your inbox')
  verified=email.context.new_page()
  verified.goto(url+'?code=local-code')
  expect(verified.locator('#account')).to_have_text('Sign out')
  expect(email.locator('#code')).to_have_value(invite.split('#join=')[1])
  email.context.close()
  print('PASS email signup and cross-tab confirmation')
  def join(n):
   p=login(n,invite);p.fill('#nick',n);p.click('#join');p.wait_for_selector('#count');return p
  g=join('guest')
  other=login('other')
  assert other.evaluate('''async()=>await (await fetch('/ongoing',{headers:{Authorization:'Bearer test-other'}})).json()''')==[]
  print('PASS account isolation')
  for p in (h,g):
   p.click('#callJoin');expect(p.locator('#callJoin')).to_have_text('Leave call')
  for width,height in [(320,568),(360,640),(390,844),(568,320),(844,390)]:
   h.set_viewport_size(dict(width=width,height=height))
   h.wait_for_function('''() => document.querySelector("dialog").clientHeight===innerHeight''')
   assert h.evaluate('''() => {
      const d=document.querySelector('dialog'),field=d.querySelector('form input').getBoundingClientRect()
      const send=d.querySelector('form button').getBoundingClientRect()
      return d.scrollWidth<=innerWidth && send.bottom<=innerHeight && send.top===field.top &&
             d.querySelector('#hostPlayer video').clientHeight>60
   }'''),(width,height)
  h.set_viewport_size(dict(width=390,height=845))
  print('PASS phone portrait and landscape room layout')
  third=join('other')
  expect(h.locator('#count')).to_have_text('3 in the room')
  g.locator('form input[required]').fill('unsent message')
  g.wait_for_function("()=>document.querySelector('video').buffered.length>0")
  h.locator('#hostPlayer video').evaluate('v=>v.play()')
  moving="()=>{const v=document.querySelector('video');return !v.paused&&v.currentTime>0.4}"
  for page in (g,third):page.wait_for_function(moving)
  g.context.set_offline(True)
  g.evaluate("window.testSocket.close()")
  expect(g.locator('#status')).to_contain_text('Reconnecting')
  expect(g.locator('#panel')).to_be_visible()
  third.wait_for_function("()=>document.querySelector('video').currentTime>2.5")
  assert h.locator('#hostPlayer video').evaluate('v=>!v.paused')
  g.context.set_offline(False)
  g.evaluate("window.dispatchEvent(new Event('online'))")
  expect(h.locator('#count')).to_have_text('3 in the room')
  g.wait_for_function(moving)
  assert abs(g.locator('#screen video').evaluate('v=>v.currentTime')-h.locator('#hostPlayer video').evaluate('v=>v.currentTime'))<1
  expect(g.locator('form input[required]')).to_have_value('unsent message')
  expect(g.locator('#callJoin')).to_have_text('Leave call')
  for control in ['#micToggle','#camToggle']:expect(g.locator(control)).to_have_attribute('aria-pressed','false')
  expect(h.locator('#members')).to_contain_text('guest')
  print('PASS prebuffer, uninterrupted third viewer, automatic catch-up, draft and muted call rejoin')
  # Leaving while offline must cancel the pending automatic rejoin.
  third.context.set_offline(True)
  third.evaluate("window.testSocket.close()")
  expect(third.locator('#status')).to_contain_text('Reconnecting')
  third.click('#close');third.click('#confirmLeave')
  expect(third.locator('#panel')).not_to_be_visible()
  third.context.set_offline(False)
  third.evaluate("window.dispatchEvent(new Event('online'))")
  expect(h.locator('#count')).to_have_text('2 in the room')
  assert third.evaluate("window.testSocket.readyState===WebSocket.CLOSED")
  print('PASS leave cancels offline retry')
  third.close()
  h.locator('#hostPlayer video').evaluate('v=>v.pause()')
  g.close()
  expect(h.locator('#count')).to_have_text('1 in the room')
  fresh=login('guest')
  fresh.click('[data-page=rooms]')
  expect(fresh.locator('#liveRooms strong')).to_have_text('Sree is hosting')
  expect(fresh.locator('#liveRooms button')).to_have_text('Rejoin call')
  fresh.click('#liveRooms button')
  expect(fresh.locator('#callJoin')).to_have_text('Leave call')
  for control in ['#micToggle','#camToggle']:expect(fresh.locator(control)).to_have_attribute('aria-pressed','false')
  expect(h.locator('#count')).to_have_text('2 in the room')
  print('PASS disconnected guest rejoined on a new device')
  guests=[join(n) for n in ['two','three','four']]
  replacement=login('guest');replacement.click('[data-page=rooms]');replacement.click('#liveRooms button')
  expect(replacement.locator('#count')).to_have_text('5 in the room')
  expect(fresh.locator('#status')).to_contain_text('another device')
  print('PASS stale seat replaced in full room')
  h.click('#close');h.click('#confirmLeave')
  expect(replacement.locator('#roomNotice')).to_have_text('The host has ended the watch party.')
  replacement.reload();expect(replacement.locator('#account')).to_have_text('Sign out')
  assert replacement.evaluate('''async()=>await (await fetch('/ongoing',{headers:{Authorization:'Bearer test-guest'}})).json()''')==[]
  assert not errors,errors
  print('PASS host closure and session persistence')
  # A fresh join requires a password. A reconnect uses a private ticket.
  h.click('[data-page=home]')
  h.click('#roomOpen');h.fill('#nick','Sree')
  h.set_input_files('#movie',str(Path('../Movies/Room-test.webm').resolve()))
  h.check('#privateRoom');h.fill('#createPassword','tiny');h.click('#create')
  expect(h.locator('#status')).to_contain_text('at least 8')
  secret='fixture-private-927'
  h.fill('#createPassword',secret);h.click('#create')
  invite=h.input_value('#invite')
  assert secret not in invite
  guest=login('other',invite)
  guest.click('#join')
  expect(guest.locator('#joinPassword')).to_be_visible()
  guest.fill('#joinPassword','wrong-password');guest.click('#join')
  expect(guest.locator('#status')).to_contain_text('Incorrect room password')
  expect(h.locator('#count')).to_have_text('1 in the room')
  guest.fill('#joinPassword',secret);guest.click('#join')
  expect(h.locator('#count')).to_have_text('2 in the room')
  expect(guest.locator('#heading')).to_have_text('Private room')
  guest.click('#callJoin')
  expect(guest.locator('#callJoin')).to_have_text('Leave call')
  guest.context.set_offline(True);guest.evaluate('testSocket.close()')
  expect(guest.locator('#status')).to_contain_text('Reconnecting')
  guest.context.set_offline(False);guest.evaluate("window.dispatchEvent(new Event('online'))")
  expect(h.locator('#count')).to_have_text('2 in the room')
  expect(guest.locator('#callJoin')).to_have_text('Leave call')
  guest.click('#close');guest.click('#confirmLeave')
  guest.reload();guest.click('[data-page=rooms]')
  expect(guest.locator('#callHistory strong')).to_have_text('Hosted by Sree · Private')
  assert secret not in guest.evaluate("JSON.stringify(localStorage)")
  assert invite.split('#join=')[1] not in guest.evaluate("localStorage.getItem('afterhours.calls.v1:other')")
  guest.click('#liveRooms button')
  expect(guest.locator('#joinPassword')).to_be_visible()
  guest.click('#close')
  guest.once('dialog',lambda d:d.accept())
  guest.click('#clearCalls')
  expect(guest.locator('#callHistory')).to_have_text('No recent calls yet.')
  h.click('#close');h.click('#confirmLeave')
  assert not errors,errors
  print('PASS private room, password retry, ticket recovery, fresh challenge and call history')
finally:
 proc.terminate();proc.wait();stub.shutdown()
