/* "Veure la TV": what is on the TV screen, as a JPEG the phone asks for again and again (/veure).
   com.webos.service.tv.capture/executeOneShot (method DISPLAY) grabs everything (video plane, live TV,
   menus and apps, not the pointer) in about 0.2 s at 640x360. One capture at a time: requests that
   arrive meanwhile get the same picture, and a picture under 150 ms old is served again.
   Node 0.12, ES5. */
var fs = require('fs');

module.exports = function (luna, send) {
  var SIZES = { s: [640, 360], m: [960, 540], l: [1280, 720] };
  var FILE = '/tmp/remote-shot.jpg';
  var last = {}, waiting = {};   // per size: { at, data } and the callbacks of a capture in progress

  function capture(size, cb) {
    var l = last[size];
    if (l && Date.now() - l.at < 150) return cb(null, l.data);
    if (waiting[size]) return waiting[size].push(cb);
    waiting[size] = [cb];
    var wh = SIZES[size], file = FILE.replace('.jpg', '-' + size + '.jpg');
    try { fs.unlinkSync(file); } catch (e) { /* none yet */ }   // never serve an old picture as new
    luna('luna://com.webos.service.tv.capture/executeOneShot',
      { path: file, method: 'DISPLAY', format: 'JPEG', width: wh[0], height: wh[1] }, function (r) {
        var done = function (err, data) {
          var w = waiting[size]; waiting[size] = null;
          if (data) last[size] = { at: Date.now(), data: data };
          w.forEach(function (f) { f(err, data); });
        };
        if (!r.returnValue) return done(r.errorText || 'capture');
        fs.readFile(file, function (err, data) { done(err && err.message, data); });
      });
  }

  // GET /api/shot?q=s|m|l
  function api(q, res) {
    var size = SIZES[q.q] ? q.q : 's';
    capture(size, function (err, data) {
      if (err || !data || !data.length) return send(res, 503, { error: String(err || 'empty') });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
      res.end(data);
    });
  }

  return { api: api };
};
