"""Small, loopback-only Jellyfin client. No credentials in browser URLs or files."""
import http.client
from contextlib import contextmanager
import json
import re
import secrets
import threading
from urllib.parse import urlencode

class JellyfinError(Exception):
    pass

class Jellyfin:
    def __init__(self, port=8096):
        self.port = port
        self.device = secrets.token_hex(12)
        self.token = None
        self.user = None
        self.items = {}
        self.track_cache = {}
        self.art = {}
        self.lock = threading.Lock()

    @contextmanager
    def request(self, path, method="GET", body=None, byte_range=None):
        auth = ('MediaBrowser Client="AfterHours", Device="Local host", '
                'DeviceId="%s", Version="0.3.0"' % self.device)
        if self.token:
            auth += ', Token="%s"' % self.token
        headers = {"Authorization": auth, "Connection": "close"}
        if body is not None:
            body = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        if byte_range:
            headers["Range"] = byte_range
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60 if '/Subtitles/' in path or '/hls1/' in path else 12)
        try:
            try:
                conn.request(method, path, body, headers)
                response = conn.getresponse()
            except (OSError, http.client.HTTPException) as exc:
                raise JellyfinError("Cannot reach Jellyfin on this laptop") from exc
            if response.status not in (200, 204, 206, 416):
                response.close()
                raise JellyfinError("Jellyfin returned HTTP %s" % response.status)
            with response:
                yield response
        finally:
            conn.close()

    def read(self, path, *args):
        with self.request(path, *args) as res:
            return json.load(res)

    def login(self, name, password):
        result = self.read("/Users/AuthenticateByName", "POST",
                           {"Username": name, "Pw": password})
        self.user = result["User"]["Id"]
        self.token = result["AccessToken"]

    def logout(self):
        if self.token:
            try:
                with self.request("/Sessions/Logout", "POST"):
                    pass
            except JellyfinError:
                print("Could not sign out. Revoke the AfterHours device in Jellyfin.")
            self.token = None

    def catalog(self):
        # Only publish completed scans. A failed refresh keeps the last good list.
        with self.lock:
            found = {}
            offset = 0
            while True:
                params = dict(userId=self.user, recursive="true", includeItemTypes="Movie",
                              fields="Overview,Genres,People", sortBy="DateCreated,SortName",
                              sortOrder="Descending", startIndex=offset, limit=200,
                              enableImages="true", enableUserData="true", enableTotalRecordCount="true")
                page = self.read("/Items?" + urlencode(params))
                rows = page["Items"]
                before = len(found)
                for row in rows:
                    item = row["Id"]
                    if not re.fullmatch(r'[a-fA-F0-9-]{32,36}', item):
                        continue
                    art = '/art/' + self.art.setdefault(item, secrets.token_hex(16))
                    people=[p for p in row.get('People') or [] if isinstance(p,dict) and p.get('Name')]
                    user_data=row.get("UserData") or {}
                    found[item] = dict(id=item, title=row.get("Name") or "Untitled",
                        year=row.get("ProductionYear"), rating=row.get("OfficialRating"),
                        duration=(row.get("RunTimeTicks") or 0)/10000000,
                        position=(user_data.get("PlaybackPositionTicks") or 0)/10000000,
                        lastPlayed=user_data.get("LastPlayedDate"),
                        minutes=round((row.get("RunTimeTicks") or 0)/600000000),
                        directors=[p['Name'] for p in people if p.get('Type')=='Director'][:4],
                        cast=[p['Name'] for p in people if p.get('Type')=='Actor'][:8],
                        score=row.get('CommunityRating'),
                        genres=(row.get("Genres") or []), overview=row.get("Overview") or "",
                        poster=art+"/Primary" if (row.get("ImageTags") or {}).get("Primary") else "",
                        backdrop=art+"/Backdrop" if row.get("BackdropImageTags") else "")
                offset += len(rows)
                if offset >= page.get("TotalRecordCount", offset):
                    break
                if len(found)==before:
                    raise JellyfinError("Incomplete Jellyfin library response")
            self.items = found
            return list(found.values())

    def relay(self, handler, item, kind=None):
        path = "/Videos/"+item+"/stream?static=true"
        header = handler.headers.get("Range")
        if kind:
            path = "/Items/"+item+"/Images/"+kind+"?maxWidth="+("480" if kind=="Primary" else "1600")
            header = None
        if header and not re.fullmatch(r"bytes=(?:[0-9]{1,18}-[0-9]{0,18}|-[0-9]{1,18})",header):
            return handler.send_error(416)
        with self.request(path,handler.command,byte_range=header) as response:
            mime=response.headers.get_content_type()
            if response.status!=416 and not (mime.startswith("video/") or mime in
                    ("image/jpeg","image/png","image/webp","image/avif","application/octet-stream")):
                return handler.send_error(502)
            handler.send_response(response.status)
            for field in ("Content-Type","Content-Length","Accept-Ranges","Content-Range"):
                if response.getheader(field):
                    handler.send_header(field,response.getheader(field))
            handler.end_headers()
            if handler.command!="HEAD":
                while True:
                    chunk=response.read(131072)
                    if not chunk:break
                    handler.wfile.write(chunk)

    def track_info(self, item):
        # Some servers return partial streams in PlaybackInfo. Compare the
        # matching library item only, never combine different movie versions.
        def same(a, b):
            return str(a).replace('-', '').lower() == str(b).replace('-', '').lower()

        def preferred(data):
            sources = data.get('MediaSources') or []
            return next((s for s in sources if same(s.get('Id'), item)),
                        sources[0] if sources else {})

        recoverable = (JellyfinError, ValueError, OSError, http.client.HTTPException)
        try:
            source = preferred(self.read('/Items/'+item+'/PlaybackInfo?'+urlencode({'userId':self.user})))
        except recoverable:
            source = {}
        streams = source.get('MediaStreams') or []
        if sum(x.get('Type') == 'Audio' for x in streams) < 2 or not any(
                x.get('Type') == 'Subtitle' for x in streams):
            try:
                result = self.read('/Items?'+urlencode(dict(userId=self.user, ids=item,
                                   fields='MediaSources,MediaStreams', limit=1)))
                movie = next((x for x in result.get('Items', []) if same(x.get('Id'),item)), {})
                target = source.get('Id') or preferred(movie).get('Id') or item
                detail = next((x for x in movie.get('MediaSources') or []
                               if same(x.get('Id'),target)), {})
                if not source:
                    source = detail or movie
                extra = detail.get('MediaStreams') or []
                if same(target,item) or len(movie.get('MediaSources') or []) == 1 and detail:
                    extra = extra + (movie.get('MediaStreams') or [])
                streams = streams + extra
            except recoverable:
                if not streams:
                    raise JellyfinError('Track lookup failed')
        sid = source.get('Id') or item
        if not re.fullmatch('[a-fA-F0-9-]{32,36}',sid) or not streams:
            raise JellyfinError('Missing source or stream metadata')
        seen = set()
        tracks = {'Audio':[], 'Subtitle':[]}
        for stream in streams:
            kind = stream.get('Type')
            index = stream.get('Index')
            if kind not in tracks or type(index) is not int or index < 0:
                continue
            if (kind,index) in seen:
                continue
            seen.add((kind,index))
            codec = (stream.get('Codec') or '').lower()
            text = stream.get('IsTextSubtitleStream') or codec in (
                'srt','subrip','webvtt','vtt','mov_text','ass','ssa','text','ttml')
            lang = stream.get('Language') or 'und'
            title = stream.get('DisplayTitle') or stream.get('Title') or lang
            tracks[kind].append(dict(index=index,lang=lang,title=title,
                                     usable=bool(kind=='Audio' or text)))
        for options in tracks.values():
            labels = [t['title'] for t in options]
            for t in options:
                if labels.count(t['title']) > 1 or t['title']=='und':
                    t['title'] = (t['title'] if t['title']!='und' else 'Track') + ' · ' + str(t['index'])
        return sid,tracks

    def track_request(self, handler, item, suffix):
        # Never use upstream playlist URLs, credentials or arbitrary client paths.
        info = self.track_cache.get(item)
        if suffix=='tracks' or not info:
            info = self.track_info(item)
            self.track_cache[item] = info
        sid,tracks = info
        if suffix=='tracks':
            return handler.reply(json.dumps(tracks).encode(),'application/json')
        sub = re.fullmatch(r'captions/([0-9]{1,6})\.vtt',suffix)
        if sub:
            idx=int(sub[1])
            if not any(t['index']==idx and t['usable'] for t in tracks['Subtitle']):
                return handler.send_error(404)
            path=f'/Videos/{item}/{sid}/Subtitles/{idx}/Stream.vtt'
            with self.request(path) as res:
                body=res.read(8*1024*1024+1)
            if len(body)>8*1024*1024 or not body.startswith((b'WEBVTT',b'\xef\xbb\xbfWEBVTT')):
                return handler.send_error(502)
            return handler.reply(body,'text/vtt; charset=utf-8')
        audio=re.fullmatch(r'audio/([0-9]{1,6})/([a-f0-9]{32})/(main\.m3u8|[0-9]{1,7}\.ts)',suffix)
        if not audio or not any(t['index']==int(audio[1]) for t in tracks['Audio']):
            return handler.send_error(404)
        index,session,part=audio.groups()
        query=urlencode(dict(mediaSourceId=sid,deviceId=self.device,playSessionId=session,
                             audioStreamIndex=index,audioCodec='aac',audioBitRate=192000,
                             transcodingMaxAudioChannels=2,videoCodec='h264',videoBitRate=12000000,
                             allowVideoStreamCopy='true',allowAudioStreamCopy='false',
                             segmentContainer='ts',segmentLength=6,minSegments=1))
        prefix='/Videos/'+item+'/'
        if part=='main.m3u8':
            with self.request(prefix+part+'?'+query) as response:
                lines=response.read(8*1024*1024).decode('utf-8-sig').splitlines()
            if not lines or lines[0]!='#EXTM3U' or '#EXT-X-ENDLIST' not in lines:
                return handler.send_error(502)
            output=[]
            for line in lines:
                if line.startswith('#'):
                    if line.startswith(('#EXTM3U','#EXTINF:','#EXT-X-TARGETDURATION:',
                                        '#EXT-X-VERSION:','#EXT-X-MEDIA-SEQUENCE:',
                                        '#EXT-X-PLAYLIST-TYPE:','#EXT-X-ENDLIST','#EXT-X-INDEPENDENT-SEGMENTS')):
                        output.append(line)
                elif line.strip():
                    match=re.fullmatch(r'hls1/main/([0-9]{1,7}\.ts)',line.split('?')[0],re.I)
                    if not match:return handler.send_error(502)
                    output.append(match[1].lower())
            return handler.reply(('\n'.join(output)+'\n').encode(),'application/vnd.apple.mpegurl')
        with self.request(prefix+'hls1/main/'+part+'?'+query) as res:
            handler.send_response(200)
            handler.send_header('Content-Type','video/mp2t')
            if res.getheader('Content-Length'):
                handler.send_header('Content-Length',res.getheader('Content-Length'))
            handler.end_headers()
            while True:
                chunk=res.read(65536)
                if not chunk:break
                handler.wfile.write(chunk)
