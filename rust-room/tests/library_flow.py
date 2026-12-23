"""Run the browser suite against a local fixture implementing Jellyfin's API."""
import os,sys,threading,json,re,runpy
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from host import dashboard, Jellyfin, LOCAL, DASH

class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def do_GET(self):
        if '/Subtitles/' in self.path:
            data=b'WEBVTT\n\n00:00:01.000 --> 00:00:20.000\nTest caption\n'
            self.send_response(200)
            self.send_header('Content-Type','text/vtt')
        elif self.path.startswith('/Videos/'):
            data=Path('web/Movies/Room-test.webm').read_bytes()
            m=re.fullmatch(r'bytes=(\d+)-(\d*)',self.headers.get('Range',''))
            self.send_response(206 if m else 200)
            if m:
                lo,hi=int(m[1]),int(m[2] or len(data)-1)
                self.send_header('Content-Range',f'bytes {lo}-{hi}/{len(data)}')
                data=data[lo:hi+1]
            self.send_header('Content-Type','video/webm')
            self.send_header('Accept-Ranges','bytes')
        else:
            source={'Id':'a'*32,'MediaStreams':[{'Type':'Audio','Index':1,'Language':'en'},{'Type':'Audio','Index':2,'Language':'ml'},{'Type':'Subtitle','Codec':'srt','Index':3,'Language':'en'}]}
            movie={'Id':'a'*32,'Name':'Test Movie','ProductionYear':2024,'MediaSources':[source],
                   'RunTimeTicks':400000000,'UserData':{'PlaybackPositionTicks':90000000}}
            obj=movie if 'PlaybackInfo' in self.path else {'Items':[movie]}
            data=json.dumps(obj).encode()
            self.send_response(200)
            self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)

with ThreadingHTTPServer(('127.0.0.1',0),Fixture) as stub:
    jf=Jellyfin(stub.server_port)
    jf.user='test'
    with dashboard(LOCAL,dict(relay=True,calls=True),jf) as dash:
        for srv in [stub,dash]:
            threading.Thread(target=srv.serve_forever,daemon=True).start()
        os.environ['OWNER']='http://'+DASH+'/#owner='+dash.key
        runpy.run_path('tests/flow.py')
