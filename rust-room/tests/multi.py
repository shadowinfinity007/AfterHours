"""Generate a two-audio fixture and check embedded captions and both HLS segments."""
import os,tempfile,subprocess,time,json
from pathlib import Path
from urllib.request import Request,urlopen
with tempfile.TemporaryDirectory() as d:
 root=Path(d)
 srt=root/'track.srt'
 srt.write_text('1\n00:00:00,000 --> 00:00:04,000\nTrack test\n')
 subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','testsrc2=size=160x90:duration=8','-f','lavfi','-i','sine=duration=8:frequency=500','-f','lavfi','-i','sine=duration=8:frequency=800','-i',str(srt),'-map','0:v','-map','1:a','-map','2:a','-map','3:s','-c:v','libx264','-c:a','aac','-c:s','mov_text',str(root/'Media.mp4')],check=True)
 proc=subprocess.Popen([os.environ.get('BINARY','target/debug/afterhours-online'),'--movies',root],env={'PATH':os.environ['PATH'],'AFTERHOURS_DATA':d+'/state'},stdout=subprocess.PIPE,text=True)
 try:
  admin=proc.stdout.readline().strip().split('#owner=')[1]
  base='http://127.0.0.1:8787'
  def api(path,**data):
   return json.load(urlopen(Request(base+'/'+path,json.dumps(dict(admin=admin,**data)).encode(),{'Content-Type':'application/json'})))
  src=base+api('solo',item=api('catalog')[0]['id'])['src']
  for _ in range(60):
   tracks=json.load(urlopen(src+'/tracks'))
   if len(tracks['Audio'])==2:break
   time.sleep(.1)
  assert len(tracks['Audio'])==2,tracks
  assert b'Track test' in urlopen(src+'/captions/3.vtt').read()
  url=src+'/audio/2/'+'a'*32+'/'
  assert b'1.ts' in urlopen(url+'main.m3u8').read()
  for part in ('0.ts','1.ts'):
   chunk=urlopen(url+part).read()
   subprocess.run(['ffmpeg','-v','error','-i','pipe:0','-map','0:a','-map','0:v','-f','null','-'],input=chunk,check=True)
  print('Two audio streams, embedded captions and alternate audio/video segment decoding OK')
 finally:proc.terminate();proc.wait()
