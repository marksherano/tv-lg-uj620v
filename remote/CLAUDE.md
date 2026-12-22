# remote/ (web remote)

Node HTTP server that runs **on the TV** (`/media/developer/remote/`, port 8080, started by `remote-init`) plus the phone pages it serves. The server is ES5 for Node 0.12. General commands and platform constraints are in the root `CLAUDE.md`.

Deploy with `python tvtool/install.py remote`: it pushes every file except `remote-init`, `config*.json` and `*.md`, then installs and re-runs `/var/lib/webosbrew/init.d/remote`.

## Security rules

- Every action is whitelisted and run with `execFile('luna-send', …)` (no shell).
- `apiGuard`: reads are GET; every other `/api/` path must be POST, and any `/api/` request whose `Origin`/`Referer` is another host gets 403 (against CSRF from pages open on LAN devices). Clients sending neither (iPhone shortcut, curl) pass.
- `lanHost`: requests whose `Host` is not an IP, a dotless name or `*.local/.lan/.home/.internal/.home.arpa` get 403 (against DNS rebinding).
- `/api/now` and `/api/resolve` are answered before `apiGuard`, because the TV apps calling them are `file://` pages with no usable `Origin`; they are restricted to `127.0.0.1`/`::1` instead.

## `server.js`

- **Keys**: `luna://com.webos.service.networkinput/sendSpecialKey`, whitelist `KEYS`. The page sends them on pointer *release* without movement, so scrolls and the iPhone home swipe don't press keys.
- **Apps grid**: `GET /api/apps` (`listLaunchPoints`, `lptype` `default` only so inputs stay out, minus the `HIDE` regex, sorted by db8 `com.webos.launcher.appordering:1`, whose entries are `launchPointId`s; cached 5 min). Icons come from `GET /api/appicon?id=` (only paths listed by `listLaunchPoints`). The fixed buttons in `index.html` are the fallback.
- **On-screen messages**: `com.webos.notification/createToast` (as `webosbrew`) and `createAlert` (as `com.webos.service.secondscreen.gateway`) via `luna-send -a`.
- **Energy saving** (`picture/energySaving`) and the **sleep timer** (`time/sleepTimer`, which `tvpowerd` acts on; it only accepts 10/20/30/60/90/120/180/240) are plain settingsservice writes. Any other time (minutes or `?at=HH:MM`) is a timer in the server, checked against the wall clock every 5 s (node timers stand still while the TV sleeps), that presses POWER if `getPowerState` says the TV is still on and skips it if the time passed while the TV was asleep; it is lost if the server restarts.
- **Volume**: `POST /api/volume?v=0..100` (`com.webos.audio/setVolume`). The slider is hidden when the output is HDMI ARC, where the TV reports 0.
- **Sound output**: `POST /api/sound?v=` (settings `sound/soundOutput`, whitelist `SOUND`: `tv_speaker`, `external_speaker`, `bt_soundbar`, `headphone`).
- At startup it registers the TV's MAC with tvlinks (`/wake/register`).

## `share.js` (sending to the TV)

- Uploads are a raw `POST /api/upload?name=…`, stored in `/media/developer/share`, auto-deleted after 7 days or when space runs low, and served with Range support. Opened links are kept in `share/.links.json` (last 50). `/enviats` lists both and deletes by name, by selection or `?all=1`.
- Content opens in Pantalla, or in 3Cat Lite (`{play: id}` param) for 3Cat links. YouTube links do not open the YouTube app: they go through tvlinks like any other page.
- Any other page link is resolved by `tvlinks/tvlinks.py` and opened in Pantalla. Its address is in the TV-only, gitignored `/media/developer/remote/config.json` (see `config.example.json`).
- YouTube `t=`/`start=` and `list=` are read here: a playlist is sent to Pantalla as items with only `page`/`dur` except the starting one, resolved first. Pantalla asks for the others when they come up through `GET /api/resolve?u=&t=` (localhost only, CORS `*`).
- Android: `manifest.json` has a `share_target` handled by `sw.js` (files parked in Cache Storage, then uploaded by `/envia`). Android Chrome only installs it after the user adds the TV origin to `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, since there is no HTTPS.
- iPhone: `POST /api/compartir` is for the shortcut and takes a photo/video or any body containing a link (photos within 2 min join one slideshow).

## Other modules

- **`now.js`**: the now-playing link with this project's players (client side: `np.js`, see the root `CLAUDE.md`). `POST /api/now` accepts reports from localhost and answers with the phone's queued commands (kept 5 s). `/api/state` includes `now` only while that app is in the foreground and reported in the last 4 s. The phone sends `POST /api/media?c=toggle|seek|skip|sub|audio|next|prev|close&v=…`.
- **`kbd.js`**: keeps a `luna-send -i` subscription to `com.webos.service.ime/registerRemoteKeyboard` (as `com.webos.service.secondscreen.gateway`) to know when a TV text field has focus (`/api/kb` long-poll). The phone mirrors its input box with `insertText` + `replace:true`; this works in web apps and system fields, not in YouTube/Netflix, which draw their own keyboard.
- **`pointer.js`**: the touchpad (`POST /api/pointer?dx=&dy=` / `?click=1` / `?sx=&sy=`). It calls `networkinput/getPointerInputSocket` (as `com.webos.service.secondscreen.gateway`) and writes length-prefixed (32-bit BE) text messages to `/tmp/netinput.pointer.sock`, one connection closed after 2 min idle.
- **`shot.js`**: `GET /api/shot?q=s|m|l`, 640x360 to 1280x720 JPEG; page `/veure` with a key pad, at most 4 pictures a second. Uses `com.webos.service.tv.capture/executeOneShot` method `DISPLAY` (video plane included; DRM apps can come out black), one capture at a time; a picture under 150 ms old is served again.
- **`stats.js`**: counts one minute per minute for the foreground app while `getPowerState` is `Active` (`/media/developer/stats.json`) and reads the TV's own launch counters from db8 as `com.webos.statisticsManager`.
- **`status.js`** (`/api/status`, page `/estat`): reads `/proc`, `/sys/class/thermal`, `df`, `/proc/net/tcp*` and the boot/server logs.

## Languages

- `i18n.js` (served as `/i18n.js`) has the shared core described in the root `CLAUDE.md`; it also sets a `lang` cookie and fills the `<select id="lang">` at the bottom of each page.
- `msgs.js` is the server side (JSON errors, toasts, alerts, the manifest name), set per request from that cookie or `Accept-Language`. The remote passes `lang` in Pantalla's launch params.

## When the TV is off

The page posts `tv-off` to the framing `/tv` page of tvlinks when `/api/state` fails twice, or goes to `/tv` itself when not framed. `sw.js` redirects the installed Android app there when the TV does not answer. See `tvlinks/CLAUDE.md`.
