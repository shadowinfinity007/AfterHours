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
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=12)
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
                              fields="Overview,Genres", sortBy="DateCreated,SortName",
                              sortOrder="Descending", startIndex=offset, limit=200,
                              enableImages="true", enableTotalRecordCount="true")
                page = self.read("/Items?" + urlencode(params))
                rows = page["Items"]
                before = len(found)
                for row in rows:
                    item = row["Id"]
                    if not re.fullmatch(r'[a-fA-F0-9-]{32,36}', item):
                        continue
                    art = '/art/' + self.art.setdefault(item, secrets.token_hex(16))
                    found[item] = dict(id=item, title=row.get("Name") or "Untitled",
                        year=row.get("ProductionYear"), rating=row.get("OfficialRating"),
                        minutes=round((row.get("RunTimeTicks") or 0)/600000000),
                        genres=(row.get("Genres") or [])[:3], overview=row.get("Overview") or "",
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
