/* Now playing: this project's own players (3Cat Lite, SX3 Lite, Jellyfin Lite, Pantalla) report what
   they play once a second with np.js (POST /api/now from the TV itself), and take the phone's commands
   back in the answer. The phone sees it in /api/state (only while that app is in the foreground) and
   sends commands with POST /api/media?c=…&v=…
   Node 0.12, ES5. */
module.exports = function (luna, send) {
  var cur = null;   // last report: { app, title, sub, live, t, d, paused, subs, si, auds, ai, next, at }
  var cmds = [];    // [{ c, v, at }] waiting for the app's next report

  var CMDS = { toggle: 1, seek: 1, skip: 1, sub: 1, audio: 1, next: 1, prev: 1, close: 1 };

  function str(v, n) { return typeof v === 'string' ? v.slice(0, n) : ''; }
  function num(v) { v = +v; return isFinite(v) ? v : 0; }
  function list(v) { return v instanceof Array ? v.slice(0, 30).map(function (s) { return str(s, 60); }) : []; }

  // POST /api/now from the TV apps (file:// pages, so no usable Origin): only from the TV itself
  function report(req, res) {
    var ip = String(req.socket.remoteAddress || '');
    var cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (!/^(::ffff:)?127\.|^::1$/.test(ip) || req.method !== 'POST') { res.writeHead(403, cors); return res.end('{}'); }
    var body = '';
    req.on('data', function (d) { body += d; if (body.length > 8192) req.destroy(); });
    req.on('end', function () {
      var o = null;
      try { o = JSON.parse(body); } catch (e) { /* bad body */ }
      var out = [];
      if (o && o.app && !o.off) {
        if (cur && cur.app !== o.app) cmds = [];   // commands were meant for another app
        cur = { app: str(o.app, 80), title: str(o.title, 200), sub: str(o.sub, 200), live: !!o.live,
                t: num(o.t), d: num(o.d), paused: !!o.paused, subs: list(o.subs), si: o.si == null ? -1 : num(o.si),
                auds: list(o.auds), ai: num(o.ai), next: !!o.next, prev: !!o.prev, photo: !!o.photo, at: Date.now() };
        var now = Date.now();
        out = cmds.filter(function (c) { return now - c.at < 5000; }).map(function (c) { return { c: c.c, v: c.v }; });
        cmds = [];
      } else if (o && o.off && cur && cur.app === o.app) { cur = null; cmds = []; }
      res.writeHead(200, cors);
      res.end(JSON.stringify({ cmds: out }));
    });
  }

  // for /api/state: what the foreground app is playing, if it is one of ours and reported recently
  function get(fgApp) {
    if (!cur || cur.app !== fgApp || Date.now() - cur.at > 4000) return null;
    var c = {}, k;
    for (k in cur) if (k !== 'at') c[k] = cur[k];
    // where it is now, not at the last report
    if (!c.paused && !c.live && c.d) c.t = Math.min(c.d, c.t + (Date.now() - cur.at) / 1000);
    return c;
  }

  // POST /api/media?c=toggle|seek&v=<s>|skip&v=<±s>|sub&v=<i>|audio&v=<i>|next|prev|close
  function media(q, res) {
    var c = String(q.c || '');
    if (!CMDS[c]) return send(res, 400, { error: 'c' });
    if (!cur || Date.now() - cur.at > 4000) return send(res, 409, { error: 'no player' });
    if (cmds.length < 20) cmds.push({ c: c, v: num(q.v), at: Date.now() });
    // show it on the phone straight away
    if (c === 'toggle') cur.paused = !cur.paused;
    else if (c === 'seek') cur.t = num(q.v);
    else if (c === 'skip') cur.t = Math.max(0, cur.t + num(q.v));
    else if (c === 'sub') cur.si = num(q.v);
    else if (c === 'audio') cur.ai = num(q.v);
    send(res, 200, { returnValue: true });
  }

  return { report: report, get: get, media: media };
};
