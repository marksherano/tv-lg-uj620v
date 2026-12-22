# tvlinks/ (link resolver and Wake-on-LAN)

Python 3 stdlib HTTP service (port 8097, LAN clients only) for an always-on Linux box on the LAN, no root needed. It exists because the TV cannot run yt-dlp itself (Python 2.7, armel soft-float userspace). DRM content (most full Atresplayer episodes) cannot work.

**Keep host names, IPs and user names of the user's machines out of the repo (it is public).**

Deploy by copying `tvlinks.py` and the PNGs to `~/tvlinks/` on the box and restarting it. It is started by the user's crontab (`@reboot` + every 5 min via `start.sh`); yt-dlp self-updates daily. First-time setup is in the README.

## Resolving links

- `GET /resolve?u=` runs the yt-dlp zipapp in `~/tvlinks/` (`-J`, format chain preferring H.264 MP4 then HLS 720p–1080p) and returns `{url,title,headers}`.
- `/resolve` also takes `&t=<s>`: a joined stream then starts there (`-ss` before each input, its own job id) and the answer has `duration`, `start` and `offset` (the stream's time 0 in the video; 0 for direct URLs, where Pantalla seeks to `start` itself).
- `GET /list?u=` returns a playlist's videos (`--flat-playlist`, up to 100: `{title, items:[{url,title,duration}]}`).

### YouTube and JavaScript challenges

- yt-dlp needs a JS runtime for YouTube's challenges (EJS; node 18 is too old). tvlinks puts `~/.deno/bin` (deno from its GitHub release zip, installed there) first on `PATH` when it exists.
- Without it googlevideo answers 403 to about half of the addresses, so `resolve` still tries up to 3 times with fresh ones.
- With deno YouTube offers muxed format 18 again (360p only), so the progressive/HLS choices require ≥720p and the last two fallbacks catch sites that only have small files.

### Joined streams (separate video + audio)

- When the chosen format is separate video + audio (YouTube's normal case: DASH/HLS video-only + m4a) it runs `ffmpeg -c copy` into an EVENT HLS in `/tmp/tvlinks-hls/<sha1(link)[:12]>/`, served at `/hls/<id>/`, and answers once 2 segments exist (about 10 s; 1080p60 copies at ~2x real time). The HLS URL uses the request's `Host` header.
- ffmpeg must send yt-dlp's `http_headers`: without them googlevideo answers 403. The URLs are tied to the box's IP.
- One stream at a time: the other jobs stop once the new one is ready (not before, so a failed jump leaves what was playing whole).
- ffmpeg ends a stopped job's playlist with ENDLIST, so its folder gets a `stopped` file and is not reused as finished.
- The same link and start reuse their folder; at most 3 folders are kept and none older than 6 h.

## Turning the TV on

- `remote/server.js` registers the TV's MAC with `GET /wake/register` (stored in `~/tvlinks/wake.json`), and `/wake` sends Wake-on-LAN (TV setting `network/wolwowlOnOff`).
- `/tv` (icons `tv-*.png`, `/tv.webmanifest`) is the phone's home-screen app: it polls `/wake/tv` every 5 s and shows the remote in a full-screen iframe while the TV answers, the power button otherwise. It is an iframe because an iOS home-screen app opens another origin in a separate Safari view. The remote page reports back when the TV goes off (see `remote/CLAUDE.md`).
- **TV on but no remote**: a Quick Start reboot at power-off can come back with Live TV as last input, and Wake-on-LAN only resumes it. So when the TV answers on port 3000 without the remote for 20 s while `/wake/tv` is polled, or 60 s by tvlinks' own 30 s background check, tvlinks launches Arrencada over SSAP with `{back: <foreground app>}` (stdlib WebSocket client; key in `~/tvlinks/clientkey.txt`, paired once with `python3 tvlinks.py pair`). Arrencada's `boot.sh` returns to that app and starts `init.d/remote` itself when Homebrew Channel's startup already ran.
