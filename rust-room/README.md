# AfterHours · Native movie library

The Rust server can now manage the movie library itself. Jellyfin is optional. The Linux x86-64 archive includes a compiled executable. The source build uses Rust 1.91.1 or newer, a C compiler and Cargo. Run `cargo build --release --locked` from rust-room.


## Online mode without Tailscale

On the host laptop use `sh online.sh` instead of `sh start.sh`. This is opt-in. Running it opens an outbound SSH tunnel to localhost.run for a separate guest listener only. Leave the terminal and host browser open and keep the laptop awake. Ctrl+C stops the app and tunnel. The existing Jellyfin service and Tailscale configuration are unchanged.

1. Choose the folder containing your movies. For a practice room use `sh online.sh web/Movies` to serve the bundled silent clip.
2. Use a normal interactive terminal with OpenSSH installed. On the first SSH connection compare the displayed ED25519 fingerprint with [localhost.run security](https://localhost.run/docs/security). Accept only a match. Stop on a mismatch. No password, SSH key, paid plan or custom domain is needed for the temporary tunnel.
3. Open only the private owner link on this laptop. Pick a movie and choose Watch together. For the first test leave Server stream and the voice relay enabled. Click Create room. The owner page checks the guest WebSocket against this running server before enabling Copy invite. That test does not measure movie bandwidth.
4. Send only the copied HTTPS invitation to a trusted friend. Anyone with that link can enter the room and save media. For a quick test, use a phone on mobile data with Wi-Fi and Tailscale off. Tap Join room, unmute the movie and ask the host to press play. Voice and camera require browser permission.
5. If the address changes, copy and send the new invite. If the connection drops, check the terminal. For a closed tunnel restart with Ctrl+C and sh online.sh and create a new room. A network blocking outbound SSH can prevent the connection. Do not publish the owner port as a workaround.

The guest listener serves UI assets, join-only signaling and temporary per-viewer stream links. It has no catalog, artwork, profile, conversion or room creation routes. The provider terminates TLS and can see data passing through it, including signaling, chats, and relayed video and calls. Use only with content you are allowed to share. The free tier has shared bandwidth and rotating domains. For buffering try a smaller MP4, or a new room with Direct mode, which can reveal IP addresses to peers and may require TURN. No public service runs after you stop the app. For long sessions the separate hosted broker remains available as an alternative.

Local verification: tests/online.py uses a loopback TLS fixture and test SSH process. It exercises the guest listener, browser link check, invite privacy, playback, seeking, chat, simulated camera and disconnect handling. It does not contact the live provider.

## First run

1. Run `sh start.sh`. Paste the full path to the folder you already use for movies, without quotes. Press Enter for the suggested folder. If ~/Movies does not exist the default folder contains a silent test clip. You can also run `./afterhours-online --movies "/path/to/Movies"`.
2. Open the private owner link printed by the terminal on the laptop. Keep it private. A fresh token is created each time. Stop the server with Ctrl+C. Movie files are read in place. Nothing needs to be copied from Jellyfin.
3. Click a poster for details, Play solo, Watch together or Prepare MP4. For a local party, open the copied invite in another tab. The local address works only on this laptop.
4. FFmpeg and ffprobe on PATH enable automatic movie stills, embedded audio and subtitle inspection, text subtitle conversion and Prepare MP4. To check, run `ffmpeg -version` and `ffprobe -version`. Restart after installing. Direct browser playback can work without them. Use trusted media files.

## Library and privacy

- The server scans the selected directory recursively, skips hidden files and symlinks, and checks again after background processing. Refresh library forces a scan. New artwork can take time on large libraries. Use a dedicated media folder.
- Suggested naming is Film Title (2024).mp4. Keep same-name .jpg, -poster.jpg, -fanart.jpg or -backdrop.jpg images alongside it. Each movie can also have its own directory with poster.jpg and fanart.jpg. Local artwork takes priority. Without artwork the server tries a frame from the movie. Same-name .srt and .vtt files, including .en.srt, are detected.
- To enable optional TMDB metadata, provide a TMDB API read access token in TMDB_TOKEN and install curl. In Bash use `read -rs -p 'TMDB token ' TMDB_TOKEN; export TMDB_TOKEN; sh start.sh; unset TMDB_TOKEN`. This sends title and optional year queries to TMDB. Exact, unambiguous matches can add art, cast, ratings and descriptions. See Credits in the dashboard. The server does not need these credentials for offline use.
- SQLite, artwork and prepared MP4 files live in ~/.local/share/afterhours by default. Override with AFTERHOURS_DATA outside your movie folder. Progress and My List are separate per local profile. Profiles are convenience settings, not password-protected accounts. History is keyed by the original path. Moving files or switching from Jellyfin starts new history.
- Start with a browser-compatible MP4 or WebM. For incompatible files Prepare MP4 creates a separate H.264/AAC copy. Allow time and enough free disk space. Wait for completion before starting the room. Alternate audio uses CPU-intensive on-demand 6-second HLS segments. Image subtitles are unsupported. The original stays untouched.
- Public hosting never enables a directory scan. To use an already deployed compatible broker with a native laptop library, run `ROOM_SERVER=https://your-host.example sh start.sh` on the default port 8787. On the hosted server set ALLOW_LOCAL_DASHBOARD=1, ENABLE_FILE_RELAY=1 and ENABLE_CALL_RELAY=1 and use a private HOST_KEY. See hosting instructions below. Only share media you have permission to distribute.
- Test the new path with `python3 tests/native.py` and `python3 tests/multi.py` after a debug build with FFmpeg and Playwright installed.


This combines the web-development dashboard and player (229bcd8) with the rust-v08 server and direct video signaling (78af2bc). The original Python party server and Vercel tab-sharing experiment are separate. This build shares the selected movie. There is no screen picker.

## Optional Jellyfin fallback and standalone file mode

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
