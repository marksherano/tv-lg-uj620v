/* Touchpad: moves the TV's pointer (the Magic Remote cursor) from the phone.
   com.webos.service.networkinput/getPointerInputSocket opens /tmp/netinput.pointer.sock; while a
   client is connected the service adds a "LGE Smart Remote - TouchPad" input device. Each message is
   text ("type:move\ndx:3\ndy:-2\ndown:0\n\n", "type:click\n\n", "type:scroll\ndx:0\ndy:5\n\n")
   preceded by its length as a 32-bit big-endian number (framing LENGTH_PREFIX_32, the same thing
   the secondscreen gateway does for LG's phone app). The socket only accepts a connection after
   getPointerInputSocket has been called. One connection is kept open and closed after 2 minutes idle.
   Node 0.12, ES5. */
var net = require('net');

module.exports = function (luna, send) {
  var sock = null, ready = false, queue = [], idle = null;

  function frame(s) {
    var b = new Buffer(s), h = new Buffer(4);
    h.writeUInt32BE(b.length, 0);
    return Buffer.concat([h, b]);
  }

  function close() {
    clearTimeout(idle);
    if (sock && sock.destroy) sock.destroy();
    sock = null;
    ready = false;
  }

  function open() {
    if (sock) return;
    var s = sock = { pending: true };
    luna('luna://com.webos.service.networkinput/getPointerInputSocket', {}, function (r) {
      if (sock !== s) return;
      if (!r.socketPath) { sock = null; queue = []; return; }
      var c = net.connect(r.socketPath, function () {
        if (sock !== c) return;
        ready = true;
        queue.forEach(function (m) { c.write(m); }); queue = [];
      });
      c.on('error', function () { if (sock === c) { sock = null; ready = false; queue = []; } });
      c.on('close', function () { if (sock === c) { sock = null; ready = false; } });
      sock = c;
    }, 'com.webos.service.secondscreen.gateway');
  }

  function write(text) {
    var m = frame(text + '\n\n');
    clearTimeout(idle);
    idle = setTimeout(close, 120000);
    if (ready) return sock.write(m);
    if (queue.length < 50) queue.push(m);
    open();
  }

  function int(v, lim) {
    v = Math.round(+v || 0);
    return Math.max(-lim, Math.min(lim, v));
  }

  // POST /api/pointer?dx=&dy= (move) | ?click=1 | ?sx=&sy= (scroll)
  function api(q, res) {
    if (q.click) write('type:click');
    else if (q.sx != null || q.sy != null) write('type:scroll\ndx:' + int(q.sx, 50) + '\ndy:' + int(q.sy, 50));
    else write('type:move\ndx:' + int(q.dx, 400) + '\ndy:' + int(q.dy, 400) + '\ndown:0');
    send(res, 200, { returnValue: true });
  }

  return { api: api };
};
