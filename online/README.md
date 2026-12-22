# AfterHours 0.4.3 beta | Movies and text chat

This is a separate Rust server and a copy of the AfterHours interface. Extract the ZIP into your existing AfterHours checkout. It adds only the online directory. It leaves the earlier index.html, backend and room.py alone.

## Host-only playback

In a room, the host can play, pause, drag the timeline or use **Jump**. Enter seconds, mm:ss or h:mm:ss, then use Enter or the button. For example, 0:16 jumps to 16 seconds. Guests have a read-only time display, local sound and fullscreen. If a browser asks to allow playback, that action follows the current host state. Solo playback retains its normal controls.

The server accepts shared playback changes only from the socket that created the room. The guest UI follows that clock even after local media-key events. This does not prevent someone with access to the movie bytes from playing a separate copy.

To upgrade from 0.4, stop the older process, save any changes you have made under online, and replace that folder with this release. Restart and create a fresh invite. The web files are embedded in the executable.

## First test on your laptop

From the AfterHours folder in PowerShell, build and run the updated source (Rust required).

```powershell
cargo run --locked --manifest-path online/Cargo.toml
```

Open the local URL from the terminal. Leave the terminal running. Choose a short WebM or H.264/AAC MP4 that you have permission to share. For the original silent sample, choose Movies/Room-test.webm. Choose **Server stream**, then **Create room**. Copy the guest invite into a private browser window, enter a name and join. The guest starts muted. Use Unmute for movie audio. Try sending messages before pressing play and after seeking.

On the laptop the default port is 8787. The address 127.0.0.1 works only on this computer. You can run the old app on its own port at the same time. Close the host dialog or stop the server to end a screening. The old link will expire.

## What goes over the network

- **Server stream** supports MP4, M4V and WebM up to 100 GiB. The browser requests byte ranges, Rust requests those slices over the host WebSocket, and the host browser reads only the selected file. There is no initial whole-file upload or server-side movie file. Up to 256 KiB is requested per block. A browser can buffer ahead or request the entire film. Viewers can save a copy. The server handles the media bytes, and bandwidth grows with each viewer. No transcoding is performed. Use a file all devices can decode.
- **WebRTC** is experimental. The host starts playback to begin capturing the movie. Guests receive live streams. Connection setup uses the Rust server. Streaming may go directly to viewers or through a configured TURN service. This mode can reveal your network address to peers. It does not automatically switch to server streaming. If a connection fails, create a fresh room using Server stream.
- Both modes allow one host and up to four guests. Chat is text only. The most recent 50 messages stay in server memory until the host leaves. A guest can rejoin an active room with the original invite. Names are self-chosen. Treat anyone with the invitation as a potential viewer.
- Keep the host tab visible and the screen awake. A suspended host or a lost host socket can end a room. Latency and buffering can cause drift. The server-stream player checks the host clock every 750 ms during playback and corrects large differences. Guest playback positions can briefly diverge while decoding. In the WebRTC preview, seeking a paused movie may show the new frame only when playback resumes.
- The original local artwork appears when you launch from a checkout containing hero.jpg and 0.jpg through 6.jpg. Hosted mode uses a stripped-down room lobby without sample posters. Solo playback still works. No voice, webcam, volunteer handoff or account system in this preview.

## Hosting for friends on different networks

Use a single persistent container behind an HTTPS endpoint with WebSocket support. This bundle includes a Dockerfile. No account, public address or deployment has been created for you. Set the service's build context to **online/** and use its Dockerfile. Allow HTTP streaming without buffering entire responses. Route HTTPS and WSS to the same service. Disable caching of /watch/ and avoid logging private paths. Use the /health endpoint. Keep a single instance because active rooms are in process memory.

| Environment setting | Value |
| --- | --- |
| PUBLIC_ORIGIN | Your full external HTTPS origin, for example https://watch.example.org, without a path |
| ENABLE_FILE_RELAY | Set to 1 to allow Server stream in hosted mode. It is enabled automatically on localhost. Check bandwidth costs before enabling. |
| PORT | Internal HTTP listener, defaults to 8787 |
| BIND_ALL | The container sets 1 for its internal listener. A non-container process can use the default loopback binding behind a local reverse proxy. |
| STUN_URL | Optional WebRTC override. Hosted WebRTC defaults to stun:stun.l.google.com:19302. |
| TURN_URLS and TURN_SECRET | Optional for WebRTC. Comma-separated turn: or turns: URLs and a matching coturn REST shared secret of at least 24 characters. Use a properly restricted, quota-limited relay. Short-lived credentials are provided to WebRTC participants. |

Once the HTTPS endpoint is live, open it and select **Watch together**. Anyone can create a room without a key. Choose Server stream if enabled. Send only the guest invite. Test using one device on mobile data and another on Wi-Fi. Guests need only a compatible browser. Do not forward the local HTTP port directly to the internet. Room creation is public; use trusted guests and configure abuse protection before exposing the service. Set traffic and spending limits on your hosting service.

## Rebuild and check

The previous packaged build used Rust 1.91.1. This source update has not been compiled or browser-tested. From the online folder run these commands separately.

```powershell
cargo test --locked
cargo build --locked
cargo run --locked
```

For browser checks, stop any running server on the same port. Install Playwright and Chromium in your test environment, then run the following from online with a 40-second WebM fixture.

```powershell
py tests/browser.py ..\Movies\Room-test.webm phone
```

The optional direct argument selects WebRTC. The test suite uses Linux Chromium with a generated 40-second WebM with audio. Server streaming passed for two browser guests, phone-sized views, local HTTPS proxying, playback, paused seeking, chat, late joining and session closure. The host-only controls were tested in Server stream mode, including attempts to play or seek while paused, local pause and rate changes during playback, fullscreen and changes of timestamp. The local test environment could not establish a WebRTC media path. Physical phones, Windows execution, the Docker image and public networking remain unverified.

The binary embeds web/index.html, web/app.js and the Lucide icon bundle. Rebuild it after changing the UI. Source files are in src. The bin and target directories are excluded from Git.

## Connection troubleshooting (0.4.3)

Open `/connection-info` on the deployed site. It reports the running version, expected origin and whether relay/TURN are enabled. If the origin differs from the address bar, set PUBLIC_ORIGIN to the exact HTTPS origin and restart. If the version is not 0.4.3-beta.1, rebuild the correct commit and directory. A reachable HTTP endpoint does not establish WebSocket support. Use a persistent single-instance Docker web service with WebSocket upgrades, not a serverless function. On Render, select the rust-dev branch, Docker runtime, root directory online, and set PUBLIC_ORIGIN to the assigned HTTPS service URL, BIND_ALL=1 and optionally ENABLE_FILE_RELAY=1. Redeploy after setting the origin. Use /health for health checks. Keep traffic limits in mind. No HOST_KEY is required.
