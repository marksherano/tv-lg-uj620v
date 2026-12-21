/* Now playing link with the web remote (remote/now.js), so the phone can show and control what this
   app plays. The same file is in cat3/, sx3/, jellyfin/ and pantalla/: change all of them.
   NP.start(appId, state, command):
     state()   -> null when nothing plays, or { title, sub, live, photo, t, d, paused, subs: [names],
                  si: index or -1, auds: [names], ai, next, prev }
     command(c, v) runs what the phone asked: toggle, seek (v = s), skip (v = ±s), sub (v = index, -1 off),
                  audio (v = index), next, prev, close
   While something plays it is reported once a second to the server on this same TV; the answer brings
   the phone's commands. Nothing is sent while nothing plays (one last report says it stopped).
   Chromium 38: ES5 only. */
var NP = (function () {
  var URL = 'http://127.0.0.1:8080/api/now';
  var app = '', getState = null, onCmd = null, busy = false, was = false;

  function post(body) {
    busy = true;
    var x = new XMLHttpRequest();
    x.open('POST', URL, true);
    x.setRequestHeader('Content-Type', 'text/plain');   // a "simple" request: no CORS preflight
    x.timeout = 3000;
    x.onload = function () {
      busy = false;
      var r = null;
      try { r = JSON.parse(x.responseText); } catch (e) { /* not the remote */ }
      if (r && r.cmds) r.cmds.forEach(function (c) { try { onCmd(c.c, c.v); } catch (e) { /* keep going */ } });
    };
    x.onerror = x.ontimeout = function () { busy = false; };
    x.send(JSON.stringify(body));
  }

  function tick() {
    if (busy || !getState) return;
    var s = null;
    try { s = getState(); } catch (e) { /* treat as nothing playing */ }
    if (s) {
      s.app = app; was = true;
      s.t = Math.floor(s.t || 0); s.d = isFinite(s.d) ? Math.floor(s.d || 0) : 0;
      post(s);
    } else if (was) {
      was = false;
      post({ app: app, off: true });
    }
  }

  return {
    start: function (appId, state, command) {
      app = appId; getState = state; onCmd = command;
      setInterval(tick, 1000);
    },
    now: tick   // report right away (after a change the phone should see at once)
  };
})();
