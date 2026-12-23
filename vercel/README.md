# AfterHours for Vercel

Run `npm ci && npm run build` and serve dist at the site root. For local testing use `python3 -m http.server 8022 --directory dist --bind 127.0.0.1`. Select vercel as the project root when importing the full repository. The build needs no secrets.

In desktop Chrome choose Watch together, select a compatible movie or the test clip, create a room, copy its invite and admit each friend. Press play. Keep the tab active. Closing the room ends the session. Four people total. Names are self-reported. Share invites privately and approve only expected guests.

The site serves the UI and demo. Private movie files stay on the host device until streamed to approved viewers who can record them. Use content you may share. For slower connections choose Data saver. Quality caps are best effort for video only. Upload and encoding load grow with each streaming guest. Hosts can enable optional sync before creating a server. Open the full invitation to select a matching local file. Plain server codes use the host stream. File size is checked, not content. The demo uses synced playback. Camera and voice are optional direct connections with separate volume. Add your own subtitles and replacement audio per device. Browser codec support varies. Tab sharing is also available at /tab.html.

Select a folder with Film.mp4 and Film.jpg for local artwork. Bookmarks and progress use browser storage by profile. Reopen your folder each visit. This static edition has no metadata lookup, transcoding, persistent room server, or automatic host transfer.

PeerJS Cloud coordinates connections. Google STUN assists direct WebRTC. Peers can learn network addresses. No TURN relay is configured. Restrictive networks may block both streaming and sync. Reload to request admission again. No Jellyfin or Tailscale is required.

Open /host for the local library and room controls. Copy invite produces /guest#join=… with the room ID. A visitor to /guest can paste that link or its UUID. Legacy /#join=… links redirect. These pages separate roles in the interface. Anyone can host their own room, but only the browser that created a room controls it. For local testing with Python use /host.html and /guest.html or a server with extensionless HTML routing for invites.

### Recovery in file rooms

Approved guests can retry brief connection drops automatically in the same tab. The host keeps a private in-memory rejoin credential for up to 75 seconds after disconnection. Leaving deliberately invalidates it upon receipt. A reload, a full room or a host closing the tab can require a fresh invitation or approval. Messages during a disconnection are not replayed.

Movie connections recover independently of chat. Stream limits adapt per viewer when supported by the browser. The quality setting is the video ceiling, not a total upload cap. Local copies use timing correction. Tab sharing uses the separate tab client. Neither path includes TURN.

Run `node tests/stability.cjs` for rate and timing checks. After building, run `python3 tests/reconnect.py` with Playwright and Chromium installed. Optionally set CHROMIUM to your browser path. The four-tab test simulates PeerJS data transport, checks real demo playback and generates RTC offers. It does not test an internet media path.

### Movie controls

In solo and hosted file screenings use Space or K to toggle playback and the left/right arrows to skip ten seconds. Double-tap the left or right edge on touch screens. Everyone can use M to mute, up/down to adjust volume, C for audio and captions, and F for fullscreen. Use the speech bubble in fullscreen to access chat and voice. Guest timelines follow the host. Subtitle files, styling and external audio delay are personal. Picture in picture and fullscreen depend on the browser. The separate tab-sharing client keeps its own controls.

### Movie information

On /host choose Movie info to enable automatic matching per browser profile. Library imports then send cleaned titles via /api/movies to Cinemeta. MetaHub serves artwork directly. No provider token is needed. Names such as Dune (2021).mp4 help disambiguate remakes. The original file and its path never go to the lookup API. Guests do not trigger searches.

Use Fix match or Find movie info in film details for manual searches. Use local details removes a match and skips future automatic matching for that file. The browser stores results including artwork URLs, not offline image files. Stopping new searches retains saved matches. A matching local poster such as Film.jpg or landscape Film-backdrop.jpg has priority for Film.mp4. Open the folder again after a refresh.

Run node tests/metadata.cjs to check title parsing and matching. A static local HTTP server can show the UI but online searches need the deployed Vercel function.

### Up next

In a file screening, open **Up next** in the player controls and choose **Add movie**. Guests see the queue once it contains a movie. Each person can change or withdraw one vote. The host chooses **Play** and has five seconds to cancel. Queued files stay on the host device until playback and the queue lasts for the session.

After building, run `TEST_QUEUE=1 python tests/reconnect.py` to exercise the queue with four browser tabs and simulated signaling.
