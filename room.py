"""AfterHours Home. Trusted Wi-Fi only. Python 3.8+ standard library."""
import argparse, secrets, json, re, time, threading, socket, ipaddress, mimetypes
from pathlib import Path
from jellyfin import Jellyfin, JellyfinError
import os, getpass, http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

root = Path(__file__).resolve().parent
args = argparse.ArgumentParser()
args.add_argument('--share',type=Path,help='volunteer only this video')
args.add_argument('--ip',help='your own Wi-Fi IPv4 address')
args.add_argument('--port',type=int,default=8765,help='room server port')
args.add_argument('--jellyfin', action='store_true', help='use local Jellyfin on port 8096')
args.add_argument('--guest-url',help='private HTTPS base URL for guest invites, binds server to loopback')
args.add_argument('--relay',action='store_true',help='relay call media in memory over the private room connection')
opts = args.parse_args()
if opts.relay and not opts.guest_url and opts.ip!='127.0.0.1':
    args.error('Relay requires --guest-url for HTTPS or --ip 127.0.0.1 for a local test')
ice=json.loads(os.environ.get('AFTERHOURS_ICE','[]'))
if not isinstance(ice,list):args.error('AFTERHOURS_ICE must be a JSON array')
if opts.guest_url and (opts.share or not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?/?',opts.guest_url)):
    args.error('Choose a private HTTPS origin for the room server')
jf = Jellyfin() if opts.jellyfin and not opts.share else None
remote_streams = {}
if not 1 <= opts.port <= 65535:args.error('Invalid port')
ip = opts.ip
if not ip:
    try:
        with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as sock:
            sock.connect(('192.0.2.1',80))
            ip=sock.getsockname()[0]
    except OSError:
        ip='127.0.0.1'
ip=str(ipaddress.IPv4Address(ip))
port=8766 if opts.share else opts.port
base='http://'+ip+':'+str(port)
if opts.guest_url:base=opts.guest_url.rstrip('/')
token=lambda: secrets.token_hex(16)
admin=token()
lock=threading.Lock()
streams={}
rooms={}
def valid(f):
    return f.is_file() and not f.is_symlink() and f.suffix.lower() in ('.mp4','.webm','.m4v','.ogv')
def movies():
    return sorted(f for f in (root/'Movies').iterdir() if valid(f))
def publish(f):
    path='/media/'+token()+'/'+str(f.stat().st_size)
    streams[path]=f
    return path
def relay(calls,people,pid,d,now):
    me=calls[pid]
    if me['id']!=d['id']:raise ValueError
    audio,image,ack=d['audio'],d['image'],d['ack']
    if not isinstance(ack,dict):raise ValueError
    for data,limit in ((audio,18000),(image,64000)):
        if not isinstance(data,str) or len(data)>limit or not re.fullmatch('[a-zA-Z0-9+/]*={0,2}',data):
            raise ValueError
    me.update(seen=now,mic=d['mic'] is True,cam=d['cam'] is True)
    me['seq']+=1
    if not me['mic']:me['frames'].clear()
    if me['mic'] and audio:
        me['frames']=(me['frames']+[(now,me['seq'],audio)])[-6:]
    if not me['cam']:me.pop('picture',None)
    elif image:me['picture']=(now,me['seq'],image)
    result=[]
    for user,c in calls.items():
        if user==pid:continue
        last=ack.get(c['id'],0)
        if not isinstance(last,int):raise ValueError
        at,seq,pic=c.get('picture',(0,0,''))
        result.append(dict(id=c['id'],name=people[user]['name'],mic=c['mic'],cam=c['cam'],
                           seq=c['seq'],image=pic if seq>last and at>=me['joined'] and now-at<1 else '',
                           audio=[a for t,n,a in c['frames'] if n>last and t>=me['joined'] and now-t<.65]))
    return dict(peers=result)

class RoomServer(ThreadingHTTPServer):
    def service_actions(self):
        super().service_actions()
        if not opts.relay:return
        now=time.monotonic()
        with lock:
            for room in rooms.values():
                for c in room['calls'].values():
                    c['frames']=[f for f in c['frames'] if now-f[0]<.65]
                    if 'picture' in c and now-c['picture'][0]>1:c.pop('picture')

def handle(path,d,local):
    now=time.monotonic()
    for code, room in list(rooms.items()):
        if now-room['last'] > 6*3600:
            remote_streams.pop(room['original'], None)
            streams.pop(room['original'], None)
            del rooms[code]
    if path in ('/active','/return'):
        if not local or d.get('admin')!=admin:raise ValueError
        if path=='/return':
            code=d['code']
            return dict(code=code,key=rooms[code]['key'],item=remote_streams.get(rooms[code]['original']),invite=base+'/#join='+code,name=rooms[code].get('host_name','Stark'))
        active=[]
        for code,r in rooms.items():
            viewers=[x for x in r['people'].values() if now-x['seen']<=12]
            if viewers:
                active.append(dict(code=code,title=r['title'],count=len(viewers),
                                   paused=r['paused'] or now-r['beat']>4))
        return active
    if path in ('/movies','/create'):
        if not local or d.get('admin')!=admin: raise ValueError
        files=movies()
        if path=='/movies': return [f.name for f in files]
        if d.get('jellyfin'):
            item=d['jellyfin']
            if not jf or item not in jf.items:raise ValueError
            title=jf.items[item]['title']
            src='/screen/'+token()
            remote_streams[src]=item
        else:
            f=next(f for f in files if f.name==d['movie'])
            title=f.name
            src=publish(f)
        code=secrets.token_hex(5)
        rooms[code]=dict(last=now,key=token(),original=src,src=src,source='Room owner',offer=None,
                         people={}, calls={}, reactions=[], messages=[],time=0,paused=True,beat=-100,revision=0,title=title)
        return dict(code=code,key=rooms[code]['key'],item=remote_streams.get(rooms[code]['original']),invite=base+'/#join='+code)
    r=rooms[d['code']]
    r['last']=now
    owner=d.get('key')==r['key']
    name=str(d.get('name','Guest')).strip()[:24] or 'Guest'
    # Each tab sends a heartbeat. Never send its private ID to other viewers.
    people=r['people']
    for pid in list(people):
        if now-people[pid]['seen']>12:
            del people[pid]
    pid=d.get('viewer','')
    r['reactions']=[x for x in r['reactions'] if now-x['at']<3]
    if path=='/depart':
        people.pop(pid,None)
        r['calls'].pop(pid,None)
        return {}
    if path=='/state' and pid:
        if not re.fullmatch('[a-f0-9]{32}',pid):raise ValueError
        if pid not in people and len(people)>=50:raise ValueError
        if owner:r['host_name']=name
        people[pid]=dict(seen=now,name=name,owner=owner,ready=d.get('ready') is True)
    calls=r['calls']
    for user in list(calls):
        if now-calls[user]['seen']>15 or user not in people:
            del calls[user]
    if path in ('/call','/relay'):
        if pid not in people:raise ValueError
        action=d['action']
        if path=='/relay':
            if not opts.relay or action!='media':raise ValueError
            return relay(calls,people,pid,d,now)
        if action=='join':
            if opts.relay and d.get('relay') is not True:raise ValueError
            if pid not in calls and len(calls)>=4:return {'full':True}
            calls[pid]=dict(id=token(),joined=now,seen=now,inbox={},mic=False,cam=False,seq=0,frames=[])
            return dict(id=calls[pid]['id'],ice=ice)
        me=calls[pid]
        if me['id']!=d['id']:raise ValueError
        if action=='leave':
            del calls[pid]
            return {}
        if opts.relay:raise ValueError
        if action=='signal':
            dest=next(c for c in calls.values() if c['id']==d['to'] and c!=me)
            kind=d['type']
            if kind!=('offer' if me['id']<dest['id'] else 'answer'):raise ValueError
            if not isinstance(d['sdp'],str) or len(d['sdp'])>48000:raise ValueError
            dest['inbox']={k:v for k,v in dest['inbox'].items() if any(c['id']==k for c in calls.values())}
            dest['inbox'][me['id']]=dict(type=kind,sdp=d['sdp'])
            return {}
        if action!='poll':raise ValueError
        for sender in d.get('received',[])[:4]:
            me['inbox'].pop(sender,None)
        me.update(seen=now,mic=d.get('mic') is True,cam=d.get('cam') is True)
        return dict(peers=[dict(id=c['id'],name=people[k]['name'],mic=c['mic'],cam=c['cam'],
                     signal=me['inbox'].get(c['id'])) for k,c in calls.items() if k!=pid])
    if path=='/react':
        emoji=d['emoji']
        if pid not in people or emoji not in ['😂','❤️','😮','👏','🔥']:raise ValueError
        r['reactions']=(r['reactions']+[dict(id=token(),at=now,name=name,emoji=emoji)])[-12:]
    elif path=='/chat':
        msg=str(d['text']).strip()[:300]
        if msg:r['messages']=(r['messages']+[name+' · '+msg])[-50:]
    elif path=='/offer' and not owner and r['original'] not in remote_streams:
        url=d['url'].strip()
        m=re.fullmatch(r'http://([0-9.]+):8766/media/[0-9a-f]{32}/([0-9]+)',url)
        if not m or m[2]!=r['original'].split('/')[-1]: raise ValueError
        addr=ipaddress.IPv4Address(m[1])
        if not any(addr in ipaddress.ip_network(net) for net in ('192.168.0.0/16','10.0.0.0/8','172.16.0.0/12','127.0.0.0/8')):raise ValueError
        r['offer']=dict(name=name,url=url,id=token())
    elif path=='/switch' and owner:
        if d['id']=='reset':
            r.update(src=r['original'],source='Room owner')
        elif r['offer'] and r['offer']['id']==d['id']:
            if d['accept']:r.update(src=r['offer']['url'],source=r['offer']['name'])
        else: raise ValueError
        r['offer']=None
        r['revision']+=1
    elif path=='/state':
        if owner and 'time' in d and d.get('revision')==r['revision']:
            pos=float(d['time'])
            if 0<=pos<1e6:r.update(time=pos,paused=bool(d['paused']),beat=now)
    else:raise ValueError
    age=now-r['beat']
    return dict(relay=opts.relay,src=r['src'],title=r['title'],source=r['source'],revision=r['revision'],
                people=[dict(name=x['name'],owner=x['owner'],ready=x['ready']) for x in people.values()],
                reactions=[dict(id=x['id'],name=x['name'],emoji=x['emoji']) for x in r['reactions']],
                offer=r['offer'] if owner else None,messages=r['messages'],
                time=r['time']+(0 if r['paused'] else min(age,3)),paused=r['paused'] or age>4)

class Handler(BaseHTTPRequestHandler):
    def handle_one_request(self):
        # A cancelled fetch can disconnect during any response, including send_error.
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection=True

    def log_message(self,*args):pass
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        super().end_headers()
    def reply(self,b,mime):
        self.send_response(200)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(len(b)))
        self.end_headers()
        if self.command!='HEAD':self.wfile.write(b)
    def local(self):
        return (self.client_address[0]=='127.0.0.1' and
                self.headers.get('Host') in ('127.0.0.1:'+str(port),'localhost:'+str(port)) and
                'X-Forwarded-For' not in self.headers)
    def do_GET(self):
        local=self.local()
        match=re.fullmatch(r'(/art/[a-f0-9]{32}/(?:Primary|Backdrop|Solo)|/screen/[a-f0-9]{32})(?:/(.+))?',self.path)
        path,suffix=match.groups() if match else (self.path,None)
        art=re.fullmatch(r'/art/([a-f0-9]{32})/(Primary|Backdrop|Solo)',path)
        if jf and (art or self.path.startswith('/screen/')):
            kind=None
            if art and local:
                kind=None if art[2]=='Solo' else art[2]
                item=next((i for i,k in jf.art.copy().items() if k==art[1] and i in jf.items),None)
            else:
                item=remote_streams.get(path)
            if not item:return self.send_error(404)
            try:
                if suffix:
                    if kind:return self.send_error(404)
                    jf.track_request(self,item,suffix)
                else:jf.relay(self,item,kind)
            except (KeyError,TypeError,ValueError):self.send_error(502)
            except JellyfinError:self.send_error(502)
            except (OSError,http.client.HTTPException):self.close_connection=True
            return
        f=streams.get(self.path)
        if f:
            try:self.video(f)
            except (BrokenPipeError,ConnectionResetError):pass
            except FileNotFoundError:self.send_error(404)
            return
        path=self.path[1:] or 'index.html'
        if opts.share or path not in ['index.html','dashboard.js','calls.js','mic.js','tracks.js','hls.light.min.js','icons.js','hero.jpg','Movies/Room-test.webm']+[str(i)+'.jpg' for i in range(7)]:
            return self.send_error(404)
        self.reply((root/path).read_bytes(),mimetypes.guess_type(path)[0] or 'application/octet-stream')
    do_HEAD=do_GET
    def video(self,f):
        size=f.stat().st_size
        start,end=0,size-1
        header=self.headers.get('Range')
        if header:
            match=re.fullmatch(r'bytes=(\d{0,18})-(\d{0,18})',header)
            if not match or not any(match.groups()):return self.send_error(416)
            a,b=match.groups()
            if a:
                start=int(a)
                if b:end=min(end,int(b))
            else:start=max(0,size-int(b))
            if start>end:
                self.send_response(416)
                self.send_header('Content-Range','bytes */'+str(size))
                self.end_headers()
                return
        self.send_response(206 if header else 200)
        self.send_header('Accept-Ranges','bytes')
        if header:self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
        self.send_header('Content-Type', 'video/mp4' if f.suffix.lower()=='.m4v' else mimetypes.guess_type(f.name)[0])
        left=end-start+1
        self.send_header('Content-Length',str(left))
        self.end_headers()
        if self.command=='HEAD':return
        with f.open('rb') as file:
            file.seek(start)
            while left:
                block=file.read(min(left,131072))
                if not block:break
                self.wfile.write(block)
                left-=len(block)
    def do_POST(self):
        try:
            length=int(self.headers.get('Content-Length',0))
            if opts.share or not 0<length<(98304 if self.path=='/relay' else 65536 if self.path=='/call' else 4096) or self.headers.get('Content-Type')!='application/json':raise ValueError
            raw=self.rfile.read(length)
            if len(raw)!=length:
                # The client closed the request before the JSON body arrived.
                self.close_connection=True
                return
            d=json.loads(raw)
            if not isinstance(d,dict):raise ValueError
            if self.path in ('/catalog','/solo'):
                if not self.local() or d.get('admin')!=admin:
                    return self.send_error(403)
                if not jf:return self.reply(b'null','application/json')
                if self.path=='/catalog':
                    try:result=jf.catalog()
                    except (OSError,ValueError,TypeError,KeyError,JellyfinError,http.client.HTTPException):
                        return self.send_error(502)
                else:
                    item=d['item']
                    if item not in jf.items:raise ValueError
                    path='/art/'+jf.art[item]+'/Solo'
                    result={'src':path}
                return self.reply(json.dumps(result).encode(),'application/json')
            with lock:body=json.dumps(handle(self.path,d,self.local())).encode()
        except (ValueError,TypeError,KeyError,OverflowError,StopIteration):
            return self.send_error(400)
        self.reply(body,'application/json')

if __name__=='__main__':
    server=RoomServer(('127.0.0.1' if opts.guest_url or opts.relay else '0.0.0.0',port),Handler)
    if jf:
        try:
            user=input('Local Jellyfin username: ').strip()
            jf.login(user,getpass.getpass('Jellyfin password (hidden): '))
            print('Signed in. Open the owner link to load your library.')
        except (JellyfinError,KeyError,ValueError,OSError,http.client.HTTPException):
            print('Jellyfin login failed. Check your local server and account, then restart. Local mode active.')
            jf=None
    print('Private networks only. Ctrl+C stops sharing and clears this session.')
    if not opts.guest_url and ip=='127.0.0.1':print('Local test only. For Wi-Fi add --ip followed by your own LAN IPv4 address.')
    if opts.share:
        if not valid(opts.share):args.error('Choose one MP4, WebM, M4V or OGV file.')
        print('Volunteer link (keep private):',base+publish(opts.share),flush=True)
    else:
        print('Owner link (open on this laptop only): http://127.0.0.1:'+str(port)+'/#owner='+admin)
        print('Guest address:',base,flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:
        server.server_close()
        if jf:jf.logout()
