## auth-rejoin branch

Use a separate Render Web Service for testing. Select auth-rejoin, Docker, root online, and a single instance. Set PUBLIC_ORIGIN to the new service HTTPS origin. Set ENABLE_FILE_RELAY=1 only if you want hosted file relay.

Create a Supabase project and enable Email/Password and email confirmation. In Auth URL Configuration use the new Render address as Site URL. Set SUPABASE_URL to the project URL (https://PROJECT.supabase.co) and SUPABASE_PUBLISHABLE_KEY to its sb_publishable_ key on Render. Both are public values. Never supply service role credentials. No tables or SQL needed. Configure SMTP for delivery to friends if your project's default mail service restricts recipients.

### Google sign-up and sign-in

1. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), configure the app name, support contact and audience. Create a **Web application** OAuth client. For a testing audience, add your testers if prompted.
2. Set **Authorized JavaScript origins** to the deployed AfterHours origin (for example `https://your-app.onrender.com`). Set **Authorized redirect URIs** to the callback shown under Supabase Authentication → Sign In / Providers → Google, normally `https://PROJECT.supabase.co/auth/v1/callback`.
3. Enable the Google provider in Supabase. Paste the client ID and secret there and save. Keep the secret out of the repository, browser and client configuration. Under URL Configuration, allow the exact deployed homepage including its trailing slash.
4. Open an invite in a private browser window. Choose **Continue with Google** and finish in the same browser. Confirm the room form has the invite prefilled. The code exchange uses PKCE. The tab remembers only the intended action or invitation for the redirect. Select movie files after returning from Google.

The client uses the existing Supabase configuration. See [Supabase's Google setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) for provider details. Run `python tests/homepage.py` and `python tests/rejoin.py` after a debug build for local checks. These tests simulate the provider and do not exercise live credentials.

### Accounts and rooms

For email registration, open the confirmation link in the same browser. If you confirmed on another device, return to the invite and sign in with your password. On a different device, sign in to the same account to see active rooms you previously entered. Rejoin call enters as a listener. You can enable devices manually. A transferred session disconnects the old device. Display names are nicknames, not verified identities.

The host laptop must stay online. Ending or losing the host session, server restart, or deployment clears the room and links. Guests who leave deliberately can also rejoin while a room lasts. One server process keeps membership in memory. The dashboard refreshes on reconnect, on return and every 30 seconds while visible. An invite is still required for first entry. The auth-free local preview is available only when no auth variables or PUBLIC_ORIGIN are set.

Run cargo build --locked then python tests/rejoin.py with Playwright and Chromium for the local test. A loopback fixture takes the place of Supabase only in debug mode. web/auth-sdk.js bundles @supabase/auth-js 2.121.0. Rebuild in a separate directory with that package and esbuild 0.28.2 installed. Put export {AuthClient} from "@supabase/auth-js" in entry.js and run npx esbuild entry.js --bundle --minify --global-name=AfterAuth --outfile=auth-sdk.js.

# AfterHours 0.5.2 beta | Movies, chat and calls

This is a separate Rust server and a copy of the AfterHours interface. Extract the ZIP into your existing AfterHours checkout. It adds only the online directory. It leaves the earlier index.html, backend and room.py alone.

## Phone layout

Tap the viewer count for the roster. Invite copies the link. Tap a caller name for audio level and connection status. Rotate a phone to put the movie beside chat. Camera tiles preserve the full frame. Close Cinema using Show chat.

On Windows x64 run `./online/bin/afterhours-online.exe` from the extracted folder or build the source below. Local preview links work only on the same computer. Rebuild the hosted app to use the changes on your phone. Keep bin out of Git.

## Sharing playback controls

The host can tap the viewer count, choose a guest, check individual permissions and select **Save permissions**. Guests can use **Request control** in the viewer list. The request grants nothing by itself. Permissions start off and expire when that connection leaves or rejoins. Use **Revoke all** to clear them sooner.

- **Play and pause**, **Skip 10 seconds**, **Jump to a timestamp** and **Change playback speed** are independent. Guests use the **Controls** button beside Ready. Sound and fullscreen remain local.
- **Share a movie** lets the guest choose a file on their own device and press **Share movie**. The new movie starts paused at the beginning. The host can start it or grant playback separately. Keep the sharing tab open. In WebRTC mode, guest sharing requires a browser with media element capture. Use Server stream if the browser lacks that feature.
- **Remove other guests** lets someone disconnect a guest and clear their dashboard entry. They can return with an invite. Only the original host can grant access or end the room.

The original host remains in charge when someone else supplies the movie. If sharing stops, the sender disconnects or the host revokes sharing, the stream stops and chat and calls remain open. Choose a new movie in **Movie settings** or have another permitted guest share. The previous file never restarts automatically. If the host disconnects, the room closes.

To upgrade from 0.4.x, stop the older process, save any changes you have made under online, and replace that folder with this release. Restart and create a fresh invite. The web files are embedded in the executable.

## First test on your laptop

From the AfterHours folder in PowerShell, build and run the updated source (Rust required).

```powershell
cargo run --locked --manifest-path online/Cargo.toml
```

Open the local URL from the terminal. Leave the terminal running. Choose a short WebM or H.264/AAC MP4 that you have permission to share. For the original silent sample, choose Movies/Room-test.webm. Choose **Server stream**, then **Create room**. Copy the guest invite into a private browser window, enter a name and join. The guest starts muted. Use Unmute for movie audio. Try sending messages before pressing play and after seeking.

On the laptop the default port is 8787. The address 127.0.0.1 works only on this computer. You can run the old app on its own port at the same time. Close the host dialog or stop the server to end a screening. The old link will expire.

## What goes over the network

- **Server stream** supports MP4, M4V and WebM up to 100 GiB. The browser requests byte ranges, Rust requests those slices over the active sender’s WebSocket, and their browser reads only the selected file. There is no initial whole-file upload or server-side movie file. Up to 256 KiB is requested per block. A browser can buffer ahead or request the entire film. Viewers can save a copy. The server handles the media bytes, and bandwidth grows with each viewer. No transcoding is performed. Use a file all devices can decode.
- **WebRTC** is experimental. The sender’s browser captures the movie when playback starts. Other participants receive live streams. Connection setup uses the Rust server. Streaming may go directly to viewers or through a configured TURN service. This mode can reveal your network address to peers. It does not automatically switch to server streaming. If a connection fails, create a fresh room using Server stream.
- Both modes allow one host and up to four guests. The most recent 50 text messages stay in server memory until the host leaves. A guest can rejoin an active room with the original invite. Names are self-chosen. Treat anyone with the invitation as a potential viewer.
- Keep the host and sharing tabs visible and the screen awake. A suspended host or a lost host socket can end a room. Latency and buffering can cause drift. The server-stream player checks the room clock every 750 ms during playback and corrects large differences. Guest playback positions can briefly diverge while decoding. In the WebRTC preview, seeking a paused movie may show the new frame only when playback resumes.
- Both modes embed the same eight sample images from web/art. Rebuild after changing them. The original project credits TMDB for posters and HDQWalls for the Interstellar background. Confirm permission before public distribution. Solo playback still works. Shared links use the bundled AfterHours banner. The invite code stays in the URL fragment.

## Watching together and calls

- Viewers can toggle **Ready**. The ready count is informational. Changing the movie clears all ready states.
- Send any of five reactions. The reaction appears briefly for everybody. Cinema mode hides chat and the viewer list only in your own tab.
- **Join call** joins a listen-only call without requesting camera or microphone access. Select **Mic on** or **Cam on** to give the browser permission separately. Switch either off to stop that capture track. Leave call or close the room to stop all call tracks.
- There are four call seats (including the host, if they join), independent of the five movie seats. Calls use their own WebRTC peer connections, so they work with either movie streaming mode. Call audio is separate from movie audio; adjust each caller’s volume independently. Use headphones. Click Hear audio if autoplay blocks the audio.
- A call requires HTTPS or localhost. Direct WebRTC may fail between restrictive networks. Configure a quota-limited TURN relay for calls and WebRTC movies; the HTTP movie relay does not relay voice or camera media. No call recording is built in. Keep invitations private. Peer connections may reveal IP addresses.
- The current implementation keeps a mesh of peer connections, so each participant uploads to every other caller. Camera resolution targets 320 × 240 at 12 fps. A slow upload can affect both movie playback and calls.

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

Once the HTTPS endpoint is live, open it and select **Watch together**. A verified account is required on hosted servers. Choose Server stream if enabled. Send only the guest invite. Test using one device on mobile data and another on Wi-Fi. Guests need only a compatible browser. Do not forward the local HTTP port directly to the internet. Room creation is public; use trusted guests and configure abuse protection before exposing the service. Set traffic and spending limits on your hosting service.

## Rebuild and check

The project uses Rust 1.91.1 in Docker. Tests are included. From the online folder run these commands separately.

```powershell
cargo test --locked
cargo build --locked
cargo run --locked
```

For browser checks, stop any running server on the same port. Install Playwright and Chromium in your test environment, then run the following from online with a 40-second WebM fixture.

```powershell
py tests/browser.py ..\Movies\Room-test.webm phone
```

The optional direct argument selects WebRTC movie streaming. Test the social and call UI with synthetic camera and microphone tracks (no physical device access):

```powershell
py tests/social_browser.py ..\Movies\Room-test.webm
```

Run `py tests/controls.py` to exercise per-guest permissions, movie changes, revocation, disconnection, removal and host takeover in both modes. Optionally pass a second playable WebM file longer than 20 seconds. These tests use local Chromium and simulated device permissions. Check phone and network compatibility on real devices as well.

The binary embeds the web files and artwork. Rebuild after changing the UI.

## Connection troubleshooting (0.5)

Open `/connection-info` on the deployed site. It reports the running version, expected origin and whether relay/TURN are enabled. If the origin differs from the address bar, set PUBLIC_ORIGIN to the exact HTTPS origin and restart. If the version is not 0.5.2-beta.1, rebuild the correct commit and directory. A reachable HTTP endpoint does not establish WebSocket support. Use a persistent single-instance Docker web service with WebSocket upgrades, not a serverless function. On Render, select the auth-rejoin branch, Docker runtime, root directory online, and set PUBLIC_ORIGIN to the assigned HTTPS service URL, BIND_ALL=1 and optionally ENABLE_FILE_RELAY=1. Redeploy after setting the origin. Use /health for health checks. Keep traffic limits in mind. No HOST_KEY is required.

## GIF chat

Set GIPHY_API_KEY in the service environment and restart. Use a dedicated GIPHY browser API key. It is visible to clients through /gif-config. Never put private credentials there. With no key the picker stays hidden. Apply for production access before public use.

Choose GIF beside Send. Tap a result to send immediately. Recent lists up to 12 IDs sent during this room session. Only IDs go into room history. Browser lookups and search use the GIPHY API directly, including one batched lookup for earlier chat when joining. Attribution artwork comes from https://media.giphy.com/giphy-attribution-marks.zip.

After a debug build run python tests/gifs.py with Playwright and Chromium. The test intercepts GIPHY calls and uses bundled artwork as fixtures.
