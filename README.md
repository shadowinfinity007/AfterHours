# AfterHours

Self-hosted watch parties with synchronized playback, chat, and voluntary video handoff on trusted networks.

## Quick start

Python 3.8+ with no extra packages. Run `python3 room.py` from this folder and open the private owner link on the host. For a first test choose **Watch together → Room-test.webm → Create room**. Open the guest link in a second tab.

Keep the server private. Never commit personal movies, login details or invitation links. The bundled demo is silent.

## Optional handoff
A volunteer needs Python 3.8+, this project and an identical copy of the film.
Only the volunteer needs a second copy. On the volunteer laptop, from the
project folder run this for the included demo:
    python3 room.py --share Movies/Room-test.webm
For another movie replace Movies/Room-test.webm with the quoted file path.
In the guest tab choose Volunteer to stream, paste the terminal's volunteer
link and select Offer stream. The owner sees Accept or Decline. Check the
sender before accepting. The server compares file size only, not content.
A brief reload is normal. If anything goes wrong select Return stream to me.
Stop the volunteer command with Ctrl+C after switching back.
The owner's laptop still runs the website, chat and shared clock.
The volunteer serves the video directly. No automatic speed detection.

## Troubleshooting
If the invite shows 127.0.0.1 or the wrong network address, use ip -4 addr
to find the laptop's Wi-Fi address. Restart with the correct address, e.g.
    python3 room.py --ip 192.168.1.23
The volunteer may also add --ip followed by their own Wi-Fi address.
Guest Wi-Fi with device isolation can block connections. Use a trusted LAN.
Only private IPv4 networks are supported for Wi-Fi handoffs.
Keep tabs active. A browser may need a tap to resume or unmute.
If you only want solo playback, open index.html directly.

## Privacy and limits
By default these servers listen on all IPv4 interfaces on 8765 and 8766. Plain HTTP.
Do not expose them to the internet or forward ports. Use a trusted network.
Anyone with the room code can join. Anyone with a media link can save the
file while the server runs. Names are unverified. Avoid sensitive messages.
Last 50 messages per room in memory. No accounts. Voice and video are optional.
No automatic metadata lookup. No paid services required.

## How it works
index.html handles display, player, search and saved titles.
room.py serves the site and only selected videos plus the sample clip.
A browser requests video in pieces. Every half second, the owner updates
playback time and guests correct drift. The owner link authorizes new rooms.
The guest invite includes a room code. Keep the owner link to yourself.

## Sample artwork for private design testing
Posters from TMDB (https://www.themoviedb.org/).
This product uses the TMDB API but is not endorsed or certified by TMDB.
Interstellar background from https://hdqwalls.com/download/2560x1440/interstellar-movie-wide
Artwork belongs to its respective owners. Replace or clear rights before public use.
Icons from Lucide, included license in LUCIDE-LICENSE.txt.

## Try the new watch room alongside the stable version

Run `python3 room.py --port 8767` from this checkout and open the new owner link. Leave the existing server on 8765. For a quick test, use the sample video and open the guest invite in another browser tab.

- Each active tab counts as one viewer. Names are unverified. A disconnected tab disappears after about 12 seconds.
- Tap **I’m ready** in both tabs. The host decides when to press play. Ready status is a signal and does not start the video.
- Send a reaction and try **Cinema mode**. This hides the chat and viewer list for you alone.
- The port option changes the listening port. The IP option only changes the address in invites. Existing Tailscale rules for port 8765 do not automatically cover 8767. Keep this test private.

## Jellyfin preview

Keep Jellyfin running on this laptop at http://127.0.0.1:8096 with its default base path. Start a separate test instance in this folder.

```sh
python3 room.py --port 8767 --jellyfin
```

Enter a Jellyfin username and password at the terminal prompts. Use a dedicated non-admin user with playback permission and access only to movies you plan to show. The client keeps its session in memory. No API key, config file or Python packages are needed. Ctrl+C stops the server and requests logout.

Open the full owner link on the same laptop. Recently added shows up to 12 movies. Library searches the whole loaded movie list. Use Refresh library after adding titles. My list is per browser. A failed refresh keeps the previous list, but playback still needs Jellyfin online.

Choose a poster, then Play solo or Watch together. Use the guest invite in a second tab to test a room. Guests can stream the chosen movie without a Jellyfin account. Keep invites and stream URLs private. Anyone who gets a working stream URL can save the movie while the session is running. Stop the server to revoke all links. Avoid exposing this prototype via public tunnels.

Direct play passes the original file through the laptop with byte-range support. The original audio option uses direct play. Jellyfin progress sync is not implemented. Try H.264/AAC MP4 or WebM first. Volunteer handoff is only for local files.

For existing Tailscale guest rules on TCP 8765, stop the previous AfterHours server before running the following command in this new folder. This ends old rooms. Leave Jellyfin alone.

```sh
python3 room.py --jellyfin --ip "$(tailscale ip -4)"
```

Use the new owner link and create a fresh invite. The guest label in the terminal can refer to either a LAN or Tailscale IP. Starting without --jellyfin keeps local-only movie selection.

## Audio and captions

Open a Jellyfin movie in Play solo or Watch together. Look below the video before entering fullscreen. Each viewer controls their own language choices.

- **Audio** starts with the original direct stream. If Jellyfin reports multiple tracks, choosing one requests that audio stream in a Jellyfin HLS stream. The browser resumes near the current time. Select Original audio to return to direct play. Changing audio can briefly buffer and may use more CPU. Jellyfin must allow remuxing and any required transcoding for this user. A file with only one audio track cannot offer other languages.
- **Subtitles** starts at Off. Choose a text track reported by Jellyfin. Jellyfin converts text to WebVTT. Image-based tracks such as PGS and VobSub are unavailable. Embedded text extraction can take a moment.
- **Load SRT / VTT** opens a local UTF-8 text file up to 8 MiB. It stays in your browser. Choose a subtitle matching the film and cut. The app does not download subtitles or generate translations.
- The plain file player can load local subtitles and exposes native audio choices only when the browser provides them. Use Jellyfin for multiple audio tracks on Chromium.
- Alternate audio uses the bundled hls.js light build 1.6.15 (Apache 2.0, HLS-LICENSE.txt). The backend only forwards tracks for an authorized movie and builds its own local segment URLs. Use with trusted guests only.

Try this build on a spare port with `python3 room.py --port 8768 --jellyfin`. Existing guest access on 8765 is unchanged. To test another viewer on this laptop, open a guest link in a second tab.

### Play a separate audio file

Choose **Add audio file** below the player and select a soundtrack from your device. Try MP3 or WAV from the same cut of the film. Format support depends on your browser. Set Delay to 0.5 if the audio is half a second early, or -0.5 if it is half a second late. Use the separate volume slider while movie audio is muted. Choose **Use movie audio** to switch back, or **Replace audio file** to pick another file.

The file stays on your device for this playback only. Each guest chooses their own sound. Closing the player releases the file.

## Voice and video beta

For a two-tab test run `python3 room.py --port 8771 --ip 127.0.0.1`. Add `--jellyfin` for your library. Use headphones. Open the owner link, create a room, copy the guest invite into another tab and join. **Join voice** asks for your microphone. **Camera on** requests the camera separately. Mute and camera off stop their respective capture tracks. Use **Call fullscreen** to keep the call controls and camera tiles visible. Native video fullscreen can hide them. Cameras sit above chat on desktops, alongside the movie in cinema mode and below it on narrow screens. Hide self removes your own preview. Hide cameras hides the entire strip. Both leave your camera running. Leave call or close the room to stop both devices.

Default WebRTC mode has four seats, including the host. Start with voice only on slower connections. Video targets 320 × 240 at 12 fps. Every participant sends a stream to each other participant. Keep the room code private. Anyone who can join the room can join the call, and participants can learn one another's network addresses. No recording is built in.

### Private Tailscale HTTPS invites

For guests on other devices use HTTPS. Check that TCP 8443 is unused in `tailscale serve status` and `tailscale funnel status`. Leave any existing Jellyfin Funnel on 443 alone. On the laptop run:

```sh
sudo tailscale serve --bg --https=8443 http://127.0.0.1:8771
```

Allow invited friends access to this laptop on TCP 8443 in your Tailscale policy. Keep access limited to people you trust. Start AfterHours with the HTTPS origin printed by Serve, including the port. Replace the example below.

```sh
python3 room.py --port 8771 --jellyfin --guest-url https://your-laptop.your-tailnet.ts.net:8443
```

This mode listens only on loopback. Use the private owner link on the laptop and send guests the new room invite. Keep Tailscale connected. HTTP volunteer handoffs may be blocked on HTTPS. To remove just this test listener, run `sudo tailscale serve --https=8443 off`.

### If you can watch but cannot hear your friends

Check mic permissions, the per-person volume and any Hear audio button. A guest can listen even if mic permission is denied. Leave and rejoin if a connection fails. Keep tabs awake.

Tailscale Serve handles the website and signaling. WebRTC media needs a separate path between each pair of devices. Shared guests may have no route to each other, especially across different home networks. No external ICE server is used by default. If needed, configure your own STUN or TURN service through the AFTERHOURS_ICE environment variable before starting Python. It accepts a JSON array of browser RTCIceServer objects. For example:

```sh
export AFTERHOURS_ICE='[{"urls":"turn:relay.example.org:3478","username":"temporary-user","credential":"temporary-password"}]'
```

Replace the example with valid temporary relay credentials. All call participants receive these values. Never use your Jellyfin password or a TURN server signing secret. Avoid committing credentials. TURN can relay media when direct connections fail. No TURN server is bundled.

### Laptop relay mode for “No connection”

If friends can enter a room but direct calls fail, stop AfterHours with Ctrl+C and restart with the same private HTTPS origin and the extra `--relay` option. Create a new room and send the new guest invite. Every participant should see **Join voice · Relay**.

```sh
python3 room.py --port 8771 --jellyfin --guest-url https://your-laptop.your-tailnet.ts.net:8443 --relay
```

For a test on one laptop use `python3 room.py --port 8771 --ip 127.0.0.1 --relay`. The relay binds to loopback. For remote guests keep the existing private HTTPS proxy pointing to port 8771. No extra ports or ICE servers are required.

In this mode the host laptop can read call audio and pictures. Use it only with trusted participants. Call media travels over the same connection as the room, with short buffers in server memory and no media recording to disk by the application. It is not end-to-end encrypted between viewers. Joining the room alone does not join the call.

Relay mode supports four callers. It trades quality for connectivity, with mono speech, small JPEG frames at up to about five per second, and some extra delay. Keep the tab active. Start with microphones and headphones, then try one camera. If movie playback stutters, turn cameras off. Hiding cameras only affects the display. Start without `--relay` to return to direct WebRTC calls.

### Guest view

Open a room invitation, enter a name and press Enter or Join room. Guests start with the movie and three actions. Chat opens messages, reactions, the guest list and ready status. A dot signals new messages while chat is closed. Join voice opens call controls. Options opens personal audio and subtitles, plus camera display and volume controls during a call. The host retains the full room view. This is a display preference based on the room role. Server permissions are unchanged.

### Call volume

Incoming voices start at 30%. After joining voice, guests can open Options to find Call volume. Hosts see it under the player. Each browser remembers its own level when local storage is available. A friend's individual slider scales their share of that level. For example, 30% overall and 50% for one person gives that person 15% of full signal level. Setting Call volume to zero silences incoming voices only. Your mic, the movie and external soundtracks are unaffected.

### Dashboard V2

Use the laptop owner link with Jellyfin enabled. The featured banner uses up to five available backdrops. It rotates every ten seconds while visible, with manual controls and a reduced-motion default. Details includes credits and rating when supplied by Jellyfin. Genres with at least two movies get a shelf. Tap the film count to open the whole genre.

Solo play and hosting a Jellyfin movie save elapsed time in the owner’s browser. Continue watching stays visible even with no saved films. It starts after three seconds. The last 5% (at most one minute) counts as finished. Use Details to start over. The dashboard also reads Jellyfin resume positions when available, using the newer timestamp when available. It does not write progress back to Jellyfin. Resume starts solo playback and never moves the shared clock. Use the same browser profile, hostname and port to keep it.

The owner dashboard shows rooms with viewers still present. Closing a room window leaves the room. Use Return to room to resume hosting while others are there. Stopping the server ends all rooms. Guests do not see the owner's dashboard.

Hover over a movie poster, focus it with Tab, or hold it on a touchscreen for about half a second to preview the title and available release year. A normal tap opens details.
