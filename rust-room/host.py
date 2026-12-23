"""Optional local dashboard. All watch parties are served by Rust."""
import argparse
import getpass
import http.client
import json
import mimetypes
import re
import secrets
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen
from jellyfin import Jellyfin, JellyfinError

ROOT = Path(__file__).resolve().parent
WEB = ROOT / 'web'
LOCAL = 'http://127.0.0.1:8787'
DASH = '127.0.0.1:8772'
STATIC = {'app.js','online.js','tracks.js','mic.js','dashboard.js','icons.js',
          'hls.light.min.js','calls.js','Movies/Room-test.webm'}

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*_):
        pass

    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data:; "
            "connect-src 'self' "+self.server.socket_origin+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
        super().end_headers()

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (BrokenPipeError,ConnectionResetError):
            self.close_connection=True

    def reply(self,body,mime='application/json'):
        self.send_response(200)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        if self.command!='HEAD':
            self.wfile.write(body)

    def valid(self):
        return self.headers.get('Host')==DASH and 'X-Forwarded-For' not in self.headers

    def do_GET(self):
        if not self.valid():
            return self.send_error(403)
        if self.path=='/':
            return self.reply(self.server.page,'text/html; charset=utf-8')
        path=self.path[1:]
        if re.fullmatch(r'(hero|[0-6])\.jpg',path):
            return self.reply((WEB/'art'/path).read_bytes(),'image/jpeg')
        if path in STATIC:
            return self.reply((WEB/path).read_bytes(),mimetypes.guess_type(path)[0] or 'application/octet-stream')
        m=re.fullmatch(r'/art/([a-f0-9]{32})/(Primary|Backdrop|Solo)(?:/(.+))?',self.path)
        if not m:
            return self.send_error(404)
        jf=self.server.jf
        item=next((i for i,k in jf.art.copy().items() if k==m[1] and i in jf.items),None)
        if not item or (m[3] and m[2]!='Solo'):
            return self.send_error(404)
        try:
            if m[3]:
                jf.track_request(self,item,m[3])
            else:
                jf.relay(self,item,None if m[2]=='Solo' else m[2])
        except (JellyfinError,ValueError,KeyError,TypeError,http.client.HTTPException):
            self.send_error(502)
    do_HEAD=do_GET

    def do_POST(self):
        if not self.valid() or self.headers.get('Content-Type')!='application/json':
            return self.send_error(403)
        try:
            n=int(self.headers.get('Content-Length','0'))
            if not 0<n<4096:
                return self.send_error(400)
            data=json.loads(self.rfile.read(n))
            if not isinstance(data,dict) or data.get('admin')!=self.server.key:
                return self.send_error(403)
            jf=self.server.jf
            if self.path=='/catalog':
                result=jf.catalog()
            elif self.path=='/solo' and data['item'] in jf.items:
                result={'src':'/art/'+jf.art[data['item']]+'/Solo'}
            else:
                return self.send_error(404)
            self.reply(json.dumps(result).encode())
        except (TypeError,ValueError,KeyError,JellyfinError,http.client.HTTPException):
            self.send_error(502)

def dashboard(origin,info,jf):
    server=ThreadingHTTPServer(('127.0.0.1',8772),Handler)
    server.key=secrets.token_hex(24)
    server.jf=jf
    server.socket_origin=origin.replace('http','ws',1)
    page=(WEB/'index.html').read_text()
    page=page.replace('data-relay="0"',f'data-server="{origin}" data-relay="{int(bool(info.get("relay")))}"')
    server.page=page.replace('data-calls="0"','data-calls="%d"'%bool(info.get('calls'))).encode()
    return server

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--server',default=LOCAL,help='Your deployed Rust HTTPS origin')
    parser.add_argument('--jellyfin',action='store_true')
    args=parser.parse_args()
    origin=args.server.rstrip('/')
    if origin!=LOCAL and not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?',origin):
        parser.error('Use an HTTPS origin without a path.')
    child=jf=None
    try:
        if origin==LOCAL:
            binary=next((p for p in (ROOT/'afterhours-online',ROOT/'target/release/afterhours-online',ROOT/'target/debug/afterhours-online') if p.is_file()),None)
            if not binary:
                sys.exit('Run cargo build --locked first or use the Linux bundle.')
            child=subprocess.Popen([str(binary)],env={'PORT':'8787'})
            for _ in range(40):
                if child.poll() is not None:
                    sys.exit('Rust server stopped. Check port 8787.')
                try:
                    with urlopen(LOCAL+'/health',timeout=1) as r:
                        if r.read(3)==b'ok':break
                except OSError:
                    time.sleep(.1)
            if not args.jellyfin:
                child.wait()
                return
        if args.jellyfin:
            with urlopen(origin+'/connection-info',timeout=8) as r:
                info=json.load(r)
            if info['origin']!=origin:
                sys.exit('Server origin mismatch. Check PUBLIC_ORIGIN.')
            jf=Jellyfin()
            jf.login(input('Local Jellyfin username: ').strip(),getpass.getpass('Jellyfin password: '))
            with dashboard(origin,info,jf) as server:
                print('Owner link (private): http://'+DASH+'/#owner='+server.key,flush=True)
                server.serve_forever()
        else:
            print('Open '+origin+' in your browser.')
    except KeyboardInterrupt:
        pass
    except (OSError,ValueError,JellyfinError,KeyError,http.client.HTTPException) as exc:
        sys.exit('Startup failed. Check the Rust server, local ports and Jellyfin login. '+str(exc))
    finally:
        if jf:jf.logout()
        if child and child.poll() is None:
            child.terminate()
            child.wait()

if __name__=='__main__':
    main()
