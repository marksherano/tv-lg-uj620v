/* Web remote for the LG TV. Runs on the TV itself (node 0.12, ES5) as root.
   GET /            -> remote page (also /envia, /enviats, /estadistiques, /estat and /veure)
   GET /api/...     -> JSON reads; anything that acts on the TV is POST /api/... and only accepted from
                       this server's own pages (see apiGuard). Every action is whitelisted and run with
                       execFile (no shell).
   Uploads/sharing live in share.js, usage statistics in stats.js, the phone keyboard in kbd.js,
   the TV health page in status.js, the touchpad in pointer.js, the players' now-playing link in now.js,
   the screen view (/veure) in shot.js. */
var http = require('http');
var fs = require('fs');
var path = require('path');
var execFile = require('child_process').execFile;

var PORT = 8080;
var PAGES = { '/': 'index.html', '/index.html': 'index.html', '/envia': 'envia.html', '/estadistiques': 'stats.html',
  '/estat': 'estat.html', '/enviats': 'enviats.html', '/veure': 'veure.html' };
// static files besides the page (icons for the browser tab / phone home screen)
var STATIC = {
  '/icon-32.png': 'image/png', '/icon-180.png': 'image/png', '/icon-192.png': 'image/png',
  '/icon-512.png': 'image/png', '/manifest.json': 'application/manifest+json', '/sw.js': 'application/javascript',
  '/i18n.js': 'application/javascript'
};

var KEYS = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'ENTER', 'BACK', 'HOME', 'EXIT', 'MENU', 'INFO',
  'VOLUMEUP', 'VOLUMEDOWN', 'MUTE', 'CHANNELUP', 'CHANNELDOWN', 'PLAY', 'PAUSE', 'STOP',
  'REWIND', 'FASTFORWARD', 'RED', 'GREEN', 'YELLOW', 'BLUE', 'POWER',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  // names found in network-input-service; this firmware has no key for subtitles, AD or search
  'QMENU', 'LIST', 'TELETEXT', 'TEXTOPTION', 'ASPECT_RATIO', 'LIVE_ZOOM', 'RECORD', 'RECENT', 'DASH'];

function luna(uri, params, cb, asApp) {
  var args = ['-n', '1'];
  if (asApp) args.push('-a', asApp);
  args.push(uri, JSON.stringify(params || {}));
  execFile('luna-send', args, { timeout: 10000, maxBuffer: 1024 * 1024 }, function (err, out) {
    var r;
    try { r = JSON.parse(out); } catch (e) { r = { returnValue: false, errorText: String(err || out) }; }
    cb(r);
  });
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// Read-only endpoints; every other /api/ path changes something and must be a POST.
var READS = { '/api/share/list': 1, '/api/stats': 1, '/api/status': 1, '/api/kb': 1, '/api/state': 1,
  '/api/wakeurl': 1, '/api/apps': 1, '/api/appicon': 1, '/api/shot': 1 };

// Any web page open on a phone or PC of the LAN could otherwise press keys or turn the TV off
// (a plain <img src="http://tv:8080/api/key?k=POWER"> or a hidden form). Browsers send Origin on
// cross-site POSTs, so a request from another site is refused; clients that send neither Origin nor
// Referer (the iPhone shortcut, curl) are not browsers being tricked and are let through.
function apiGuard(req, res, p) {
  var from = req.headers.origin || req.headers.referer;
  if (from && require('url').parse(from).host !== req.headers.host) {
    send(res, 403, { error: T('origen no permès') }); return false;
  }
  if (!READS[p] && req.method !== 'POST') { send(res, 405, { error: T('cal POST') }); return false; }
  return true;
}

// DNS rebinding: a site can point its own name at the TV's IP, and then Origin and Host match.
// Only names a LAN would use are accepted, so such a page cannot reach the API or read /share/.
function lanHost(h) {
  h = String(h || '').toLowerCase().replace(/:\d+$/, '');
  return !h || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.charAt(0) === '[' || h.indexOf('.') < 0 ||
    /\.(local|lan|home|internal|home\.arpa)$/.test(h);
}

// Nothing restarts this server until the next boot (or opening Homebrew Channel), so one unexpected
// error in a request (a file deleted meanwhile, a full disk…) must not take the whole remote down.
process.on('uncaughtException', function (e) { console.log('error: ' + (e && e.stack || e)); });

var msgs = require('./msgs.js'), T = msgs.T;
var share = require('./share.js')(luna, send);
var stats = require('./stats.js')(luna, send);
var kbd = require('./kbd.js')(luna, send);
var status = require('./status.js')(luna, send);
var pointer = require('./pointer.js')(luna, send);
var now = require('./now.js')(luna, send);
var shot = require('./shot.js')(luna, send);

// Energy saving (picture) and sleep timer (time) are the firmware's own settings, the same
// ones the TV menu writes; tvpowerd turns the TV off when the sleep timer runs out.
var ENERGY = ['off', 'min', 'med', 'max'];
var SLEEP = ['off', '10', '20', '30', '60', '90', '120', '180', '240'];
// Sound outputs offered on the page (settings sound/soundOutput): TV speakers, HDMI ARC, Bluetooth, headphones
var SOUND = ['tv_speaker', 'external_speaker', 'bt_soundbar', 'headphone'];
var sleepSet = null; // { v: '30', at: ms } when the timer was set from here, to show what is left
// Any other time (minutes or a clock time) uses our own timer, which presses POWER when it ends.
var custom = null;   // { end: ms, warn: timeout, off: timeout }

function toast(msg) {
  luna('luna://com.webos.notification/createToast', { sourceId: 'webosbrew', message: msg }, function (r) {
    if (!r.returnValue) console.log('toast failed: ' + JSON.stringify(r));
  }, 'webosbrew');
}

function hhmm(ms) {
  var d = new Date(ms);
  return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}

function sleepMsg(ms) {
  var m = Math.round(ms / 60000);
  var dur = m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '');
  return T("⏻ La TV s'apagarà d'aquí a {0} (a les {1})", dur, hhmm(Date.now() + ms));
}

function cancelCustom() {
  if (custom) { clearInterval(custom.tick); custom = null; }
}

// Checked against the clock rather than with one setTimeout: node's timers stand still while the TV
// sleeps (Quick Start), so they would fire late, maybe just after the TV has been turned on again.
function startCustom(ms) {
  cancelCustom();
  var c = custom = { end: Date.now() + ms, warned: ms <= 90000 };
  var warn = T("⏻ La TV s'apagarà d'aquí a 1 minut");   // in the language of whoever set the timer
  c.tick = setInterval(function () {
    var left = c.end - Date.now();
    if (!c.warned && left <= 60000) { c.warned = true; if (left > 0) toast(warn); }
    if (left > 0) return;
    cancelCustom();
    if (left < -120000) return;   // the TV was asleep when the time came: it is off already
    // POWER toggles: only press it if the TV is still on (it may have been turned off by hand)
    luna('luna://com.webos.service.tvpower/power/getPowerState', {}, function (r) {
      if (['Active', 'Screen Off', 'Screen Saver'].indexOf(r.state) < 0) return;
      luna('luna://com.webos.service.networkinput/sendSpecialKey', { key: 'POWER' }, function () {});
    });
  }, 5000);
}

// "23:15" -> ms until the next time the clock shows it (today or tomorrow)
function msUntil(hm) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(hm);
  if (!m || +m[1] > 23 || +m[2] > 59) return 0;
  var now = new Date(), t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), +m[1], +m[2]);
  if (t <= now) t.setDate(t.getDate() + 1);
  return t - now;
}

function getSetting(category, key, cb) {
  luna('luna://com.webos.settingsservice/getSystemSettings', { category: category, keys: [key] }, function (r) {
    cb(r.settings ? r.settings[key] : undefined);
  });
}

function setSetting(category, key, value, cb) {
  var s = {}; s[key] = value;
  luna('luna://com.webos.settingsservice/setSystemSettings', { category: category, settings: s }, cb);
}

function state(cb) {
  var out = {};
  luna('luna://com.webos.applicationManager/getForegroundAppInfo', {}, function (a) {
    out.app = a.appId || '';
    out.now = now.get(out.app);
    luna('luna://com.webos.audio/getVolume', {}, function (v) {
      out.volume = v.volume; out.muted = v.muted;
      // through HDMI ARC the sound bar keeps its own volume and the TV reports 0: no slider then
      out.volCtl = typeof v.volume === 'number' && !/_arc/.test(v.scenario || '');
      getSetting('sound', 'soundOutput', function (so) {
        out.sound = so;
        getSetting('picture', 'energySaving', function (e) {
          out.energy = e;
          getSetting('time', 'sleepTimer', function (t) {
            out.sleep = t;
            // remaining minutes, only if the timer still is the one set from here
            var end = custom ? custom.end
              : t && t !== 'off' && sleepSet && sleepSet.v === t ? sleepSet.at + t * 60000 : 0;
            if (custom) out.sleep = 'custom';
            if (end) {
              out.sleepLeft = Math.max(0, Math.ceil((end - Date.now()) / 60000));
              out.sleepAt = hhmm(end);
            }
            cb(out);
          });
        });
      });
    });
  });
}

// Installed apps, in the order of the TV's home bar (db8 appordering: "<appId>_default" or numeric
// launch point ids, the same values as launchPointId). Inputs (lptype "bookmark") have their own
// buttons, and system entries that make no sense from a phone are left out.
var HIDE = /^(cat\.arrencada|com\.webos\.app\.(tvuserguide|connectionwizard|notificationcenter|accessibility|scheduler|inputmgr|voice))$/;
var apps = null; // { at: ms, list: [{ id, title, color }], icons: { id: path } }

function listApps(cb) {
  if (apps && Date.now() - apps.at < 5 * 60000) return cb(apps);
  luna('luna://com.webos.applicationManager/listLaunchPoints', {}, function (r) {
    if (!r.launchPoints) return cb(apps);   // keep the last good list, if any
    luna('luna://com.palm.db/find', { query: { from: 'com.webos.launcher.appordering:1' } }, function (o) {
      var order = o.results && o.results[0] && o.results[0].apps || [], seen = {}, icons = {};
      var lps = r.launchPoints.filter(function (lp) {
        if (lp.lptype && lp.lptype !== 'default' || HIDE.test(lp.id) || seen[lp.id]) return false;
        return (seen[lp.id] = true);
      });
      // apps missing from the home bar order go last, in listLaunchPoints order (V8's sort is not stable)
      lps.forEach(function (lp, n) {
        var i = order.indexOf(lp.launchPointId);
        lp.pos = (i < 0 ? order.length : i) * 1000 + n;
      });
      lps.sort(function (a, b) { return a.pos - b.pos; });
      var list = lps.map(function (lp) {
        icons[lp.id] = lp.largeIcon || lp.icon;
        return { id: lp.id, title: lp.title, color: lp.iconColor || lp.bgColor || '' };
      });
      apps = { at: Date.now(), list: list, icons: icons };
      cb(apps);
    }, 'com.webos.surfacemanager');
  });
}

function appIcon(q, res) {
  listApps(function (a) {
    var f = a && a.icons[String(q.id || '')];
    if (!f || !/\.(png|jpe?g)$/i.test(f)) { res.writeHead(404); return res.end(); }
    fs.readFile(f, function (err, data) {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': /png$/i.test(f) ? 'image/png' : 'image/jpeg', 'Cache-Control': 'max-age=604800' });
      res.end(data);
    });
  });
}

http.createServer(function (req, res) {
  var u = require('url').parse(req.url, true), q = u.query, p = u.pathname;
  msgs.use(req);
  if (!lanHost(req.headers.host)) return send(res, 403, { error: T('nom no permès') });

  if (PAGES[p]) {
    return fs.readFile(path.join(__dirname, PAGES[p]), function (err, data) {
      if (err) { res.writeHead(500); return res.end('no page'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  if (STATIC[p]) {
    return fs.readFile(path.join(__dirname, p.slice(1)), function (err, data) {
      if (err) { res.writeHead(404); return res.end(); }
      if (p === '/manifest.json') {   // the installed app takes its name in the phone's language
        var mf = JSON.parse(data);
        mf.name = T(mf.name); mf.short_name = T(mf.short_name); mf.description = T(mf.description); mf.lang = msgs.lang();
        data = JSON.stringify(mf);
      }
      res.writeHead(200, { 'Content-Type': STATIC[p], 'Cache-Control': /\.png$/.test(p) ? 'max-age=86400' : 'no-cache' });
      res.end(data);
    });
  }

  if (p.indexOf('/share/') === 0) return share.serve(req, res, p.slice(7));
  // reports from this project's TV apps (file:// pages): checked by address inside, not by Origin
  if (p === '/api/now') return now.report(req, res);
  if (p === '/api/resolve') return share.resolveFor(req, res, q);
  if (p.indexOf('/api/') === 0 && !apiGuard(req, res, p)) return;
  if (p === '/api/upload') return share.upload(req, res, q);
  if (p === '/api/compartir') return share.compartir(req, res, q);
  // the Android share target is handled by sw.js; reaching the server means it is not running
  if (p === '/compartir') { res.writeHead(303, { Location: '/envia?compartit=sw' }); return res.end(); }
  if (p === '/api/share/show') return share.show(q, res);
  if (p === '/api/share/list') return share.list(res);
  if (p === '/api/share/delete') return share.remove(q, res);
  if (p === '/api/share/url') return share.url(q, res);
  if (p === '/api/stats') return stats.api(res);
  if (p === '/api/status') return status.api(res);

  if (p === '/api/key') {
    var k = String(q.k || '').toUpperCase();
    if (KEYS.indexOf(k) < 0) return send(res, 400, { error: T('tecla desconeguda') });
    return luna('luna://com.webos.service.networkinput/sendSpecialKey', { key: k }, function (r) { send(res, 200, r); });
  }

  if (p === '/api/launch') {
    var id = String(q.id || '');
    if (!/^[a-zA-Z0-9._-]{1,80}$/.test(id)) return send(res, 400, { error: T('id invàlid') });
    return luna('luna://com.webos.applicationManager/launch', { id: id }, function (r) { send(res, 200, r); });
  }

  if (p === '/api/text') return kbd.text(q, res);
  if (p === '/api/pointer') return pointer.api(q, res);
  if (p === '/api/media') return now.media(q, res);

  if (p === '/api/volume') {
    var vol = +q.v;
    if (!/^\d{1,3}$/.test(String(q.v)) || vol > 100) return send(res, 400, { error: T('valor invàlid') });
    return luna('luna://com.webos.audio/setVolume', { volume: vol }, function (r) { send(res, 200, r); });
  }

  if (p === '/api/sound') {
    var so = String(q.v || '');
    if (SOUND.indexOf(so) < 0) return send(res, 400, { error: T('valor invàlid') });
    return setSetting('sound', 'soundOutput', so, function (r) { send(res, 200, r); });
  }
  if (p === '/api/kb') return kbd.poll(q, res);

  if (p === '/api/screen') {
    var m = q.on === '1' ? 'turnOnScreen' : 'turnOffScreen';
    return luna('luna://com.webos.service.tvpower/power/' + m, {}, function (r) { send(res, 200, r); });
  }

  // Message on the TV screen: a short toast, or an alert that stays until OK is pressed.
  // The notification service renders HTML, so the text is escaped.
  if (p === '/api/msg') {
    var txt = String(q.t || '').trim().slice(0, 300)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    if (!txt) return send(res, 400, { error: T('missatge buit') });
    if (q.mode === 'alert') {
      return luna('luna://com.webos.notification/createAlert', {
        sourceId: 'webosbrew', message: '<b>' + T('📱 Missatge') + '</b><br/>' + txt, buttons: [{ label: T("D'acord") }]
      }, function (r) { send(res, 200, r); }, 'com.webos.service.secondscreen.gateway');
    }
    return luna('luna://com.webos.notification/createToast', { sourceId: 'webosbrew', message: txt },
      function (r) { send(res, 200, r); }, 'webosbrew');
  }

  if (p === '/api/energy') {
    var e = String(q.v || '');
    if (ENERGY.indexOf(e) < 0) return send(res, 400, { error: T('valor invàlid') });
    return setSetting('picture', 'energySaving', e, function (r) { send(res, 200, r); });
  }

  // ?m=<minutes> (firmware values use the TV's own timer, others our own) | ?at=HH:MM | ?m=off
  if (p === '/api/sleep') {
    var mins = String(q.m || ''), ms = 0;
    if (q.at) ms = msUntil(String(q.at));
    else if (SLEEP.indexOf(mins) < 0 && /^\d{1,3}$/.test(mins) && +mins >= 1 && +mins <= 720) ms = mins * 60000;
    if (SLEEP.indexOf(mins) < 0 && !ms) return send(res, 400, { error: T('valor invàlid') });
    // off first, so choosing the same time again restarts the countdown
    cancelCustom();
    return setSetting('time', 'sleepTimer', 'off', function () {
      sleepSet = null;
      if (ms) {
        startCustom(ms); toast(sleepMsg(ms));
        return send(res, 200, { returnValue: true });
      }
      if (mins === 'off') {
        toast(T("⏻ Temporitzador d'apagada cancel·lat"));
        return send(res, 200, { returnValue: true });
      }
      setSetting('time', 'sleepTimer', mins, function (r) {
        if (r.returnValue) { sleepSet = { v: mins, at: Date.now() }; toast(sleepMsg(mins * 60000)); }
        send(res, 200, r);
      });
    });
  }

  if (p === '/api/wakeurl') {
    var tl = null;
    try { tl = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')).tvlinks; } catch (e) { /* none */ }
    return send(res, 200, { url: tl ? tl.replace(/\/$/, '') + '/tv' : null });
  }

  if (p === '/api/state') return state(function (s) { send(res, 200, s); });
  if (p === '/api/apps') {
    return listApps(function (a) {
      if (a) send(res, 200, { apps: a.list }); else send(res, 502, { error: 'listLaunchPoints' });
    });
  }
  if (p === '/api/appicon') return appIcon(q, res);
  if (p === '/api/shot') return shot.api(q, res);

  send(res, 404, { error: 'not found' });
}).on('error', function (e) {
  console.log('listen: ' + e.message); process.exit(1);   // port taken: let the other server keep it
}).listen(PORT, '0.0.0.0', function () {
  console.log('remote listening on ' + PORT);
  setTimeout(registerWake, 20000);
  setInterval(registerWake, 6 * 3600000);
});

// Nothing here answers while the TV is off, so tvlinks (always on) sends the Wake-on-LAN packet:
// tell it our MAC (it takes the IP from the request). Its page /tv is the "turn on" button.
function registerWake() {
  var base, ifs = require('os').networkInterfaces(), mac = null;
  try { base = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')).tvlinks; } catch (e) { /* no config */ }
  if (!base) return;
  Object.keys(ifs).forEach(function (n) {
    ifs[n].forEach(function (a) { if (!mac && a.family === 'IPv4' && !a.internal && a.mac) mac = a.mac; });
  });
  if (!mac) return;
  http.get(base.replace(/\/$/, '') + '/wake/register?mac=' + mac + '&port=' + PORT, function (r) { r.resume(); })
    .on('error', function () { /* tvlinks box off: try again later */ });
}
