# AfterHours for Vercel

Run `npm ci && npm run build` and serve dist at the site root. For local testing use `python3 -m http.server 8022 --directory dist --bind 127.0.0.1`. Select vercel as the project root when importing the full repository. The build needs no secrets.

In desktop Chrome choose Watch together, select a compatible movie or the test clip, create a room, copy its invite and admit each friend. Press play. Keep the tab active. Closing the room ends the session. Four people total. Names are self-reported. Share invites privately and approve only expected guests.

The site serves the UI and demo. Private movie files stay on the host device until streamed to approved viewers who can record them. Use content you may share. For slower connections choose Data saver. Quality caps are best effort for video only. Upload and encoding load grow with each streaming guest. Hosts can enable optional sync before creating a server. Open the full invitation to select a matching local file. Plain server codes use the host stream. File size is checked, not content. The demo uses synced playback. Camera and voice are optional direct connections with separate volume. Add your own subtitles and replacement audio per device. Browser codec support varies. Tab sharing is also available at /tab.html.

Select a folder with Film.mp4 and Film.jpg for local artwork. Bookmarks and progress use browser storage by profile. Reopen your folder each visit. This static edition has no metadata lookup, transcoding, persistent room server, or automatic host transfer.

PeerJS Cloud coordinates connections. Google STUN assists direct WebRTC. Peers can learn network addresses. No TURN relay is configured. Restrictive networks may block both streaming and sync. Reload to request admission again. No Jellyfin or Tailscale is required.

Open /host for the local library and room controls. Copy invite produces /guest#join=… with the room ID. A visitor to /guest can paste that link or its UUID. Legacy /#join=… links redirect. These pages separate roles in the interface. Anyone can host their own room, but only the browser that created a room controls it. For local testing with Python use /host.html and /guest.html or a server with extensionless HTML routing for invites.
