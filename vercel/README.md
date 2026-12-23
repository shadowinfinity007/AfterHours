# AfterHours · Browser room (experimental)

Deploy only this folder. The original Python dashboard, credentials, movie files and Jellyfin stay on the host laptop. This companion shares a live movie tab. It does not port the library or Python relay to Vercel.

## Deploy

[Create a separate Vercel project](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fshadowinfinity007%2FAfterHours%2Ftree%2Fweb-development%2Fvercel). This copies the folder into a new repository. Pick a new project name if asked. No secrets are needed. The build runs npm run build and publishes dist. For local development use npm ci, npm run build and python3 -m http.server 5050 --bind 127.0.0.1 -d dist, then open http://127.0.0.1:5050.

## First screening

1. On the laptop open a video you may share in its own Chrome tab. Jellyfin on http://127.0.0.1:8096 works as the local player. Alternatively use Play solo in your local AfterHours dashboard. Select subtitles and audio there.
2. Open the deployed HTTPS site in another Chrome tab. Create a room, select Share movie tab, choose only the player tab and enable tab audio. Everyone sees everything inside that tab. Stop sharing before opening anything private.
3. Copy the invite privately. On a phone use mobile data with Wi-Fi and Tailscale off, open the link in a browser, enter a name and ask to join. Confirm the request with your friend separately before admitting them. Display names are unverified.
4. Check sound, picture, pause, seek, chat, optional microphones and cameras. Use headphones. Stop sharing ends the film only. Leave closes the session. Closing or refreshing the host tab requires a fresh invite.

## Limits

- The invite identifies a temporary room. PeerJS Cloud handles signaling and Google STUN assists connectivity. Participants can learn one another's network addresses. Signaling can include names and connection details. Only invite trusted people. Viewers can record what they see.
- Direct WebRTC carries audio, video and chat. No TURN relay is configured. Some mobile networks and routers prevent direct connections. If joining times out, test another network. A reliable fallback would require a relay with enough bandwidth and temporary credentials. Never embed permanent keys in this public site.
- The host sends a live stream to each guest. Start with one friend. CPU and upload speed affect quality, latency and the practical room size. No frame-accurate sync or independent guest subtitle selection. Protected playback may appear black.
- No changes to Tailscale, firewall rules, home ports or Jellyfin are required. This replaces only the watch-party path. Existing remote Jellyfin access may separately depend on Tailscale.
