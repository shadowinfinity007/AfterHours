# AfterHours · Rust integration preview

This combines the web-development dashboard and player (229bcd8) with the rust-v08 server and direct video signaling (78af2bc). The original Python party server and Vercel tab-sharing experiment are separate. This build shares the selected movie. There is no screen picker.

## Try locally on Linux

From the extracted Linux x86-64 bundle run `python3 host.py --jellyfin`. Enter your Jellyfin account for the local service at 127.0.0.1:8096. Open the private owner link printed by the helper. Do not share that address or a screenshot containing its token. Keep the terminal open. Ctrl+C ends the test. The owner dashboard uses 127.0.0.1:8772. Existing progress stored only in a browser on a different port does not transfer.

To test without Python or Jellyfin, run `./afterhours-online` and open http://127.0.0.1:8787. Choose Create room, pick web/Movies/Room-test.webm, use Server stream, and copy the invite into a second browser tab. This clip is silent. Guests start muted. Local links work on the same laptop only.

From source, install Rust 1.91.1 or newer and run `cargo build --release --locked` in this directory. Use `target/release/afterhours-online` or the helper. No Node or npm needed.

## What runs where

- Rust serves the website, room clock, chat, reactions, ready states, calls, movie signaling, file handoff, per-viewer links and optional media relays. The host controls playback. The room supports a host plus four viewers, with four call seats.
- The optional Python helper serves the same dashboard locally and handles Jellyfin search, artwork, local playback, text subtitles and audio selection. Only the selected movie and requested tracks go through the room. Choose Server stream for independent Jellyfin track selection. Jellyfin must support range reads of an MP4 or WebM. Alternate audio depends on remux and transcode permissions. File attachments are local to each viewer.
- For file handoff a guest opens Options, volunteers a matching file and the host accepts. Only size and MIME type are checked. Verify the edition and sender yourself. The owner keeps the playback clock. A disconnected volunteer falls back to the original host.
- Minimize pauses the film and leaves the call. Return to room in the same tab keeps your current session. Closing the room, refreshing the host or restarting Rust ends the party. Room state stays in memory.
- Direct movie and voice modes use WebRTC. Network restrictions may block them. The relayed modes do not require a direct connection. The call relay uses compressed camera snapshots and mono audio. Live WebRTC has different playback and track behavior from file streaming.

## Remote hosting

This is a preview, not a deployed service. Use one persistent Docker instance built from this directory, behind HTTPS with WebSocket upgrades on /ws. Forward to the container PORT (default 8787). Disable response buffering for /watch/ and keep request paths and tokens out of logs. Do not expose Jellyfin, the Python helper or a raw development port. The server operator can see relayed media and messages. Only use a server you trust.

Set these on the Rust service only.

- PUBLIC_ORIGIN is the exact HTTPS origin, without a path. BIND_ALL=1 is for the container behind the HTTPS proxy.
- HOST_KEY is required for hosted room creation. Generate a random value with `python3 -c 'import secrets; print(secrets.token_urlsafe(32))'`. Store it as a server secret and enter it only on the host's Create room form. Guests need only the private invitation. Never commit the key.
- ALLOW_LOCAL_DASHBOARD=1 allows the owner dashboard origin http://127.0.0.1:8772. On the laptop run `python3 host.py --jellyfin --server https://your-host.example` using your real HTTPS address.
- ENABLE_FILE_RELAY=1 and ENABLE_CALL_RELAY=1 enable server streaming and voice/camera relay. Both are on locally and off by default remotely. Bandwidth and compute charges can apply. Set service quotas, spending controls and connection limits first.
- STUN_URL, TURN_URLS and TURN_SECRET are optional for direct mode. The TURN URLs are comma-separated. The shared secret stays on Rust and must match the TURN server. No third-party relay is provisioned.
- Check /health and /connection-info. Test with a trusted phone on mobile data before retiring existing access. Treat invite and media links as secrets. Anyone with an invite can join, names are unverified and viewers can save media. Share only authorized files. This does not replace remote access for other Jellyfin clients.

## Tests and credits

Run `cargo test --locked` and `cargo build --locked`. With Python Playwright and Chromium installed, run `python3 tests/flow.py` and `python3 tests/library_flow.py`. Set CHROMIUM to an executable path if needed. The library test uses a local Jellyfin fixture. Camera and microphone inputs are simulated.

Sample poster art from TMDB and Interstellar background from hdqwalls.com, inherited from the original project. See LUCIDE-LICENSE.txt and HLS-LICENSE.txt for bundled dependencies.
