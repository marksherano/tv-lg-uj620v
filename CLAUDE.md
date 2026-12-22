# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Home-made apps and tools for one specific TV: an LG 49UJ620V (2017, webOS 3.9.3, firmware 06.10.75), rooted with Homebrew Channel. There is no test suite or linter; "testing" means installing on the real TV and driving it (see below). The repo's official language is English (`README.md`, commit messages); `README.ca.md` (Catalan) and `README.es.md` (Spanish) are mirrors and must be kept in sync with it.

UI text is in Catalan, Spanish and English. Each deliverable has an `i18n.js`: the same core in all of them (`T(s, args…)` with `{0}` placeholders, `LANG`, `setLang`, `translatePage()` for `data-t` / `data-th` (inner HTML) / `data-tp` (placeholder) elements; language from `localStorage.lang`, else `navigator.language`, else English) plus that app's `T_ES` / `T_EN` tables. Code keeps writing its strings in Catalan, wrapped in `T()`; the Catalan string is the key, so a new or changed string needs an entry in both tables (a missing one silently shows Catalan). If you change the core, copy it to every `i18n.js`. The web remote also has server-side texts in `remote/msgs.js` (see `remote/CLAUDE.md`). Where each app's language switch lives is in the README ("Languages").

## Commands

PC-side tools need Python 3 with `websocket-client` and `Pillow`. All tools read the TV address from `TV_IP` (default `192.168.1.37`). On Git Bash for Windows, prefix commands that pass `/tmp/...` paths with `MSYS_NO_PATHCONV=1`, otherwise they get rewritten to Windows paths.

```bash
# Build + upload + install in one step (apps: brillo cat3 sx3 jellyfin pantalla arrencada; also remote, debloat).
# Also installs the app's init.d script (brillo), makes arrencada the TV's last input (`arm.sh`) and installs its init.d script, restarts the remote server.
# --remove undoes it. Waits for the final appInstallService state and exits non-zero on failure.
python tvtool/install.py cat3 remote
python tvtool/install.py --remove pantalla

# Build an app folder into an .ipk (also generates icons if the folder has none)
python build/make_ipk.py brillo build/brillo.ipk

# Run a shell command on the TV as root (telnet, port 23); 2nd arg = seconds to wait for output.
# tsh.Shell() keeps one connection for many commands (used by push.py and install.py).
python tvtool/tsh.py 'luna-send -n 1 luna://com.webos.applicationManager/getForegroundAppInfo "{}"' 10

# Upload a file to the TV (base64 heredoc over one telnet connection, MD5-verified; ~3 KB/s)
MSYS_NO_PATHCONV=1 python tvtool/push.py build/brillo.ipk /tmp/app.ipk

# Drive/inspect a running dev app via the webOS remote debugger (port 9998, Chrome DevTools Protocol).
# PAGE selects the page by URL substring (default brillo; tresc, pantalla, jellyfin).
PAGE=tresc python tvtool/cdp.py "document.querySelector('.tab.sel').textContent"   # eval JS
PAGE=tresc python tvtool/key.py 40 40 13      # send keyCodes (37-40 arrows, 13 OK, 461 BACK)
PAGE=tresc python tvtool/shot.py out.png      # screenshot (video plane is not captured)

# Call the LG SSAP API (WebSocket, port 3000) without root; first run asks for pairing on the TV
# and stores the key in tvtool/clientkey.txt (gitignored)
python tvtool/lgtv.py ssap://com.webos.applicationManager/getForegroundAppInfo
```

Use `PYTHONIOENCODING=utf-8` when output may contain non-ASCII text (the Windows console is cp1252). Built `.ipk` files are gitignored; `build/` keeps old ones named `<app>_<version>.ipk`. Gitignored local folders: `apidump/` (saved 3Cat API responses and VTT samples, handy as reference for `cat3/`), `testmedia/` (photos/videos for testing Pantalla uploads), `pkg/`.

Root access over telnet only exists after Homebrew Channel's startup script has run, which on this TV is triggered after a cold boot by the `arrencada/` app (or by opening the Homebrew Channel app). If port 23 is closed, check `/tmp/arrencada.log` once in, or ask the user to open Homebrew Channel (or the TV is off). Bump `version` in `appinfo.json` before reinstalling an app.

## Architecture

Six self-contained TV deliverables (the players share `np.js`), a boot helper, a LAN-side link resolver and PC-side tooling:

- **`brillo/` (Brillo+, id `cat.brillo.plus`)** — web app that reads/writes picture settings via `luna://com.webos.settingsservice/{get,set}SystemSettings` (category `picture`; values keep their original JSON type, some keys are strings). If a direct call is refused it falls back to running `luna-send` through `luna://org.webosbrew.hbchannel.service/exec` (root shell). Config is written to `/media/developer/brillo/` (`config.json` for the UI, `schedule.conf` for the daemon). `daemon.sh` (started by `tvtool/brillo-init` from init.d) polls `schedule.conf` every 30 s and applies a profile only when the active time slot changes.
- **`cat3/` (3Cat Lite, id `cat.tresc.lite`)** — unofficial client for the public 3Cat APIs: `api.3cat.cat/videos` and `/programestv` (catalogue; there is no working text search, so search is local over the cached program list), `api.3cat.cat/v2/graellatvfutur?canal=CAD_TV3&data_emissio=dd/mm/yyyy` (TV guide; channel codes in the `EPG` table) and `api-media.3cat.cat/pvideo/media.jsp?idint=…` (MP4 URLs for VOD, HLS for live, VTT subtitles). Subtitles are fetched and rendered by the app itself, not with `<track>`. Navigation is a stack of "views", each a list of rows of items; the same grid/focus code serves every tab. A program's episodes are loaded 300 a page (up to 1000) with `/videos?programatv_id=`, grouped by season (unnumbered extras at the end) with a bar to jump to each season or year and a button to flip the order (oldest/newest first); bigger programs are paged on demand, newest first. The automatic next episode is the one after the current one in that order. Favourites, "continue watching" and the subtitle language live in `localStorage`. The player recovers by itself: on an `error` event, or when the video is not paused but has not moved for 20 s, it reloads the same source from the last position (3 tries, 2/4/6 s apart), then the next quality; after that OK tries again.
- **`sx3/` (SX3 Lite, id `cat.sx3.lite`)** — a copy of `cat3/` reduced to 3Cat's children's channel; keep fixes to the shared code (grid, player, subtitles) in sync between both. Filters: `/videos?canal=PUC_S3` (every SX3 video), `/programestv?canal=PUC_S3_S3` (little ones) and `canal=PUC_S3_X3` (older kids); `ambit`/`domini` filters are ignored by `/programestv`. About a third of the listed shows have no videos, so each one is checked with a one-item `/videos?programatv_id=` query (6 at a time) and the result is cached a day in `localStorage` (`progs_petits`, `progs_grans`). Live is `idint=sx3`, schedule `CAD_SX3`. All UI text is uppercase (CSS `text-transform`), on purpose for young readers.
- **`remote/`** — the web remote: a Node HTTP server that runs **on the TV** (port 8080) plus the phone pages it serves. Actions are whitelisted `luna-send` calls; it also receives photos, videos and links from the phone and opens them in Pantalla or 3Cat Lite. Details (security rules, endpoints, each module): `remote/CLAUDE.md`.
- **`np.js`** (the same file in `cat3/`, `sx3/`, `jellyfin/` and `pantalla/`; change all of them) — `NP.start(appId, state, command)`: while something plays, POSTs `state()` once a second to `http://127.0.0.1:8080/api/now` as `text/plain` (a simple request, no CORS preflight) and runs the commands in the answer through `command(c, v)`; one last `{off:true}` when playback stops. Each app's `NP.start` call is in its `app.js`.
- **`mouse.js`** (the same file in `cat3/`, `sx3/`, `jellyfin/` and `pantalla/`; change all of them) — pointer support, for the Magic Remote and the web remote's touchpad (both arrive as real `mousemove`/`click`/`wheel` events; the apps were keys only). `MOUSE.start({hover(el), key(code), wheel(down)})`: on moving onto another element `hover` focuses what is there and returns whether a click there is OK; a click calls `key(13)`, a wheel step (max one per 150 ms) the down/up arrow; clicks on inputs/buttons/links stay native. The apps' `keydown` handler is the named function `onKey`, also fed by `key`; while `mouseFocus` is set `updateFocus` does not scroll the grid, so it does not move under the pointer. Pantalla: moving shows the bar, click = pause/play, wheel = previous/next item. No `Element.closest` in Chromium 38: use `MOUSE.up(el, selector)`. webOS hides the pointer after a few idle seconds and brings it back at the centre of the screen.
- **`jellyfin/` (Jellyfin Lite, id `cat.jellyfin.lite`)** — Jellyfin client on the same view/grid model as `cat3/` (rows can mix 4 wide cards and 6 posters; up/down picks the nearest card by x). Login by Quick Connect or user/password; session in `localStorage` (`jf`, device id in `jfdev`, max bitrate in `jfbr`). Uses the 10.9+ endpoints (`/UserViews`, `/UserItems/Resume`, `/UserPlayedItems`). Playback goes through `POST /Items/{id}/PlaybackInfo` with a device profile measured with `canPlayType` on this TV: direct play for MP4/MOV (H.264/HEVC, AAC/MP3/AC3/E-AC3) and WebM, everything else HLS/TS from the server (stripping `StartTimeTicks` and seeking client-side); a failed direct play retries with direct play disabled. Non-default audio tracks also disable direct play. Text subtitles are fetched as `Stream.vtt` and drawn by the app; progress is reported to `/Sessions/Playing*`.
- **`pantalla/` (Pantalla, id `cat.pantalla`)** — viewer for what the phone sends: reads `PalmSystem.launchParams` `{items:[{url,type,name}]}` on launch and on `webOSRelaunch` (`handlesRelaunch: true`; 3Cat Lite uses the same pattern). Video items may carry `page`, `dur`, `off` and `at` (see the top of `app.js`): position and length are in the video's own time (`currentTime + off`, `dur` while the player has no duration), and `seekTo` jumps natively within `video.seekable`, or else asks `/api/resolve` again with `t` (before `off`, or beyond what tvlinks has joined). On a photo, up turns it a quarter clockwise and down toggles filling the screen (cropped); either one pauses the slideshow.
- **`arrencada/` (Arrencada, id `cat.arrencada`, invisible)** — boot trigger using the webosbrew-autostart trick: it is registered as an input app (`com.webos.service.eim/addDevice`) and is the last input saved in the real `/var/lib/eim/lastinput`, so bootd launches it at every boot (bootd asks `utp.externaldevice/getLastInput`; Quick Start resumes don't relaunch anything, only real boots do). Selecting the input does **not** write that file: `arm.sh` sets it with `eim/setLastInput {"type":"MVPD_IP","appId":"cat.arrencada"}` and then mounts the overlay (when already mounted it fixes the real file through a bind mount of `/var`); it is run by `boot.sh`, by `init.d/arrencada` (so opening HBC by hand re-arms it) and by `install.py`. `index.html` only starts `boot.sh` in the background through hbchannel `exec` (it must outlive `restart sam` from `debloat`); `boot.sh` runs `arm.sh` (bind-mounts `/var/lib/webosbrew/eim` over `/var/lib/eim` so the original is never rewritten, deletes the input entry in the overlay), relaunches the real last input, calls `hbchannel.service/autostart` and relaunches again if SAM closed it. Backup of the pre-install state: `/var/lib/webosbrew/eim.backup`.
- **`tvlinks/`** — Python 3 stdlib HTTP service (port 8097) for an always-on Linux box on the LAN: resolves video page links with yt-dlp (joining YouTube's separate video and audio with ffmpeg) for `remote/` and Pantalla, turns the TV on with Wake-on-LAN, and launches Arrencada when the TV is on without the remote. Details: `tvlinks/CLAUDE.md`. Keep host names, IPs and user names of the user's machines out of the repo (it is public).
- **`tvtool/`** — Python tooling above, plus `debloat` (init.d script: hosts-blocks LG ad/telemetry domains, bind-mounts empty dirs over unwanted system apps, hides launcher entries by bind-mounting edited `appinfo.json`, then `restart sam`).

Boot hooks live in `/var/lib/webosbrew/init.d/` on the TV (files must be executable, names without extensions, exit 0).

## Platform constraints that bite

- **Chromium 38**: app JS must be ES5 (no `let`/`const`/arrow functions/template literals), CSS needs `-webkit-` flex prefixes, no CSS variables. The on-TV server runs **Node 0.12**, so it is ES5 too. `.gitattributes` forces LF endings; scripts with CRLF break on the TV.
- `PalmSystem.platformBack()` is a no-op here; apps exit with `window.close()`.
- Newly installed apps do not appear in the home bar once the user has edited it: add `"<appid>_default"` to db8 kind `com.webos.launcher.appordering:1` (`luna-send -a com.webos.surfacemanager luna://com.palm.db/merge …` with the whole `apps` array; easiest from a script pushed with `push.py`, the JSON does not survive `tsh.py` quoting) and reboot.
- Rebooting: `reboot` from the telnet shell does nothing (not even with `nohup`); use `luna-send -n 1 luna://com.webos.service.tvpower/power/reboot '{"reason":"reset"}'`. Check `/proc/uptime` afterwards: the remote server answering is not proof that the TV restarted.
- Arrencada shows up among the home bar's recent apps (db8 `com.webos.launcher.recentsitems:1`, read by the surface manager at boot); the user is fine with it. Do **not** hide it with `"defaultWindowType": "overlay"` in its `appinfo.json`: that did hide it, but at the next boot the TV reset the last input to DTV and never opened it (tested 2026-10-26).
- **Never create `com.palmdts.devmode.service/start-devmode.sh`**: this firmware verifies its signature and on failure disables dev mode and deletes `/media/developer` (all homebrew apps, configs and the remote server). Boot persistence via the activity manager is also refused on this firmware; `arrencada/` is the working alternative.
- Daily power on/off uses the firmware's own timers (settings category `time`, `onTimer*` / `offTimer*`), not an app — nothing can run while the TV is off.
