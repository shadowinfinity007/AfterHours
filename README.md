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
These servers listen on all IPv4 interfaces on 8765 and 8766. Plain HTTP.
Do not expose them to the internet or forward ports. Use a trusted network.
Anyone with the room code can join. Anyone with a media link can save the
file while the server runs. Names are unverified. Avoid sensitive messages.
Last 50 messages per room in memory. No accounts, voice or video calling.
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

Direct play passes the original file through the laptop with byte-range support. No transcoding, Jellyfin progress sync or subtitle track selection yet. Try H.264/AAC MP4 or WebM first. Volunteer handoff is only for local files.

For existing Tailscale guest rules on TCP 8765, stop the previous AfterHours server before running the following command in this new folder. This ends old rooms. Leave Jellyfin alone.

```sh
python3 room.py --jellyfin --ip "$(tailscale ip -4)"
```

Use the new owner link and create a fresh invite. The guest label in the terminal can refer to either a LAN or Tailscale IP. Starting without --jellyfin keeps local-only movie selection.
