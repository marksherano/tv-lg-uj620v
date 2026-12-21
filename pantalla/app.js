/* Pantalla — shows photos/videos sent from the phone (via the web remote). Chromium 38: ES5 only.
   Launch params: { items: [{ url, type: 'photo'|'video', name, page, dur, off, at }], start: 0 }
   Videos from a page (YouTube…) also carry `page` (the link, to ask the remote for it again: a playlist
   item has no `url` until it comes up), `dur` (length in s), `off` (the stream's time 0 is at this point
   of the video) and `at` (seek there once loaded). */
(function () {
  'use strict';
  translatePage();

  var SLIDE_MS = 8000;
  var items = [], idx = 0, slideTimer = null, paused = false, barTimer = null, front = 0;
  var turn = 0, zoom = false;   // current photo: quarter turns clockwise, filling the screen (cropped)
  var video = document.getElementById('video');
  function $(id) { return document.getElementById(id); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtT(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60);
  }

  function params() {
    try {
      var p = window.PalmSystem && PalmSystem.launchParams;
      return typeof p === 'string' ? JSON.parse(p || '{}') : (p || {});
    } catch (e) { return {}; }
  }

  function showBar() {
    $('bar').className = '';
    clearTimeout(barTimer);
    barTimer = setTimeout(function () { if (!(cur() && cur().type === 'video' && video.paused)) $('bar').className = 'off'; }, 4000);
    updBar();
  }
  function cur() { return items[idx]; }

  // Position and length in the video's own time. A stream joined by tvlinks from a later point (YouTube
  // with t=…, or after a seek) starts at it.off; while tvlinks is still joining it, the player has no
  // duration, so the one yt-dlp gave is used.
  function pos() { var it = cur(); return video.currentTime + (it && it.off || 0); }
  function total() {
    var it = cur(), d = video.duration;
    if (isFinite(d) && d > 0 && !(it && it.dur && d + (it.off || 0) < it.dur - 30)) return d + (it.off || 0);
    return it && it.dur || (isFinite(d) ? d : 0);
  }
  // how far the player can go now (a joined stream grows while it plays)
  function reach() {
    var s = video.seekable;
    if (s && s.length) return s.end(s.length - 1);
    return isFinite(video.duration) ? video.duration : 0;
  }
  function seekTo(s) {
    var it = cur();
    if (!it || it.type !== 'video') return;
    var d = total();
    s = Math.max(0, d ? Math.min(s, d - 1) : s);
    var t = s - (it.off || 0), end = reach();
    if (t >= 0 && t <= end - 1) { video.currentTime = t; return; }
    // before where this stream begins, or beyond what tvlinks has joined so far: ask for it from there
    if (it.page) return restart(it, s);
    if (end) video.currentTime = Math.max(0, Math.min(t, end - 1));
  }

  // the web remote on this TV asks tvlinks (GET /api/resolve)
  var RESOLVE = 'http://127.0.0.1:8080/api/resolve', asking = 0;
  function resolve(it, s, cb) {
    var n = ++asking, x = new XMLHttpRequest();
    x.open('GET', RESOLVE + '?u=' + encodeURIComponent(it.page) + (s ? '&t=' + Math.floor(s) : ''), true);
    x.timeout = 110000;
    x.onload = function () {
      if (n !== asking) return;
      var j = null;
      try { j = JSON.parse(x.responseText); } catch (e) { /* not JSON */ }
      cb(j && j.url ? j : null, j && j.error);
    };
    x.onerror = x.ontimeout = function () { if (n === asking) cb(null, ''); };
    x.send();
  }
  function play(it) { video.src = it.url; video.load(); video.play(); }
  function restart(it, s) {
    var had = !!it.url;   // a seek: what was playing is still loaded
    $('msg').textContent = T('Carregant…');
    video.pause();
    resolve(it, s, function (j, err) {
      if (cur() !== it) return;
      if (!j) {
        $('msg').textContent = err || T('Aquesta TV no pot reproduir aquest vídeo');
        if (had) {   // could not jump there: go on from where it was
          video.play();
          setTimeout(function () { if (cur() === it) $('msg').textContent = ''; }, 5000);
        } else if (items.length > 1) slideTimer = setTimeout(function () { show(idx + 1); }, 3000);
        return;
      }
      it.url = j.url; it.off = j.off || 0; it.at = j.at || 0;
      if (j.dur) it.dur = j.dur;
      if (j.name && !it.name) it.name = j.name;
      play(it);
    });
  }
  function updBar() {
    var it = cur(); if (!it) return;
    $('title').textContent = it.name || T(it.type === 'video' ? 'Vídeo' : 'Foto');
    var n = items.length > 1 ? T('{0} de {1}', idx + 1, items.length) : '';
    if (it.type === 'video') {
      var d = total(), p = pos();
      $('prog').className = '';
      $('fill').style.width = (d ? Math.min(100, p / d * 100) : 0) + '%';
      $('info').textContent = [n, fmtT(p) + (d ? ' / ' + fmtT(d) : ''), video.paused ? T('❚❚ En pausa') : '']
        .filter(Boolean).join('  ·  ');
      $('help').textContent = T('OK pausa · ◀ ▶ 10 s') + (items.length > 1 ? T(' · ▲ ▼ anterior / següent') : '') + T(' · ENRERE sortir');
    } else {
      $('prog').className = 'hidden';
      $('info').textContent = [n, items.length > 1 ? T(paused ? '❚❚ Passi aturat' : '▶ Passi automàtic') : ''].filter(Boolean).join('  ·  ');
      $('help').textContent = (items.length > 1 ? T('◀ ▶ anterior / següent · OK atura el passi · ') : '') +
        T('▲ gira · ▼ omple la pantalla · ') + T('ENRERE sortir');
    }
  }
  setInterval(function () { if (cur() && cur().type === 'video' && $('bar').className === '') updBar(); }, 1000);

  function show(i) {
    if (!items.length) return;
    idx = (i + items.length) % items.length;
    var it = cur();
    clearTimeout(slideTimer);
    $('msg').textContent = '';
    if (it.type === 'video') {
      $('p0').className = $('p1').className = 'layer photo';
      video.className = 'layer';
      if (it.url) play(it);
      else { video.removeAttribute('src'); video.load(); restart(it, 0); }   // a playlist item: ask for it now
    } else {
      video.pause(); video.removeAttribute('src'); video.load(); video.className = 'layer hidden';
      // cross-fade between the two photo layers once the new image has loaded
      var img = new Image();
      img.onload = function () {
        if (cur() !== it) return;
        front = 1 - front;
        turn = 0; zoom = false; frame($('p' + front));
        $('p' + front).style.backgroundImage = 'url("' + it.url + '")';
        $('p' + front).className = 'layer photo on';
        $('p' + (1 - front)).className = 'layer photo';
        schedule();
      };
      img.onerror = function () { $('msg').textContent = T("No s'ha pogut obrir la foto"); schedule(); };
      img.src = it.url;
    }
    showBar();
  }
  // Turned a quarter, the layer is swapped to 1080x1920 and centred, so the photo still fits the screen
  function frame(el) {
    var side = turn % 2 === 1;
    el.style.webkitTransform = turn ? 'rotate(' + turn * 90 + 'deg)' : '';
    el.style.width = side ? '1080px' : '';
    el.style.height = side ? '1920px' : '';
    el.style.left = side ? '420px' : '';
    el.style.top = side ? '-420px' : '';
    el.style.backgroundSize = zoom ? 'cover' : '';
  }
  function photoTool(k) {
    if (k === 38) turn = (turn + 1) % 4; else zoom = !zoom;
    frame($('p' + front));
    // looking closely at a photo: hold the slideshow
    if (items.length > 1 && !paused) { paused = true; schedule(); }
  }

  function schedule() {
    clearTimeout(slideTimer);
    if (items.length > 1 && !paused) slideTimer = setTimeout(function () { show(idx + 1); }, SLIDE_MS);
  }

  video.addEventListener('ended', function () { if (items.length > 1) show(idx + 1); else showBar(); });
  video.addEventListener('error', function () {
    $('msg').textContent = T('Aquesta TV no pot reproduir aquest vídeo');
    if (items.length > 1) slideTimer = setTimeout(function () { show(idx + 1); }, 3000);
  });
  video.addEventListener('playing', function () { $('msg').textContent = ''; });
  video.addEventListener('loadedmetadata', function () {
    var it = cur();
    if (it && it.at) { var a = it.at; it.at = 0; video.currentTime = a; }
  });
  video.addEventListener('waiting', function () { $('msg').textContent = T('Carregant…'); });

  function load() {
    var p = params();
    // the web remote sends its own language, so messages match the phone that sent the photos
    if (LANG_NAMES[p.lang] && p.lang !== LANG) { setLang(p.lang); translatePage(); }
    if (p.items && p.items.length) {
      items = p.items; paused = false;
      show(p.start || 0);
    }
  }

  function onKey(ev) {
    var k = ev.keyCode, it = cur();
    if (k === 461 || k === 27) { window.close(); return; }
    if (!it) return;
    if (it.type === 'video') {
      if (k === 13 || k === 415 || k === 19) { if (video.paused && k !== 19) video.play(); else video.pause(); }
      else if (k === 37 || k === 412) seekTo(pos() - (k === 412 ? 60 : 10));
      else if (k === 39 || k === 417) seekTo(pos() + (k === 417 ? 60 : 10));
      else if (k === 38) show(idx - 1);
      else if (k === 40) show(idx + 1);
      else return;
    } else {
      if (k === 37) show(idx - 1);
      else if (k === 39) show(idx + 1);
      else if (k === 13) { paused = !paused; schedule(); }
      else if (k === 38 || k === 40) photoTool(k);
      else return;
    }
    ev.preventDefault();
    showBar();
  }
  document.addEventListener('keydown', onKey);

  // pointer (Magic Remote, or the web remote's touchpad), see mouse.js: moving it shows the bar, a click
  // is OK (pause / play), the wheel goes to the previous / next item
  MOUSE.start({
    hover: function () { if (cur()) showBar(); return true; },
    key: function (k) { onKey({ keyCode: k, preventDefault: function () {} }); },
    wheel: function (down) {
      var it = cur();
      if (it) onKey({ keyCode: it.type === 'video' ? (down ? 40 : 38) : (down ? 39 : 37), preventDefault: function () {} });
    }
  });

  // the phone shows and drives what is on screen through the web remote (np.js)
  NP.start('cat.pantalla', function () {
    var it = cur();
    if (!it) return null;
    var photo = it.type !== 'video';
    return { title: it.name || T(photo ? 'Foto' : 'Vídeo'), sub: items.length > 1 ? T('{0} de {1}', idx + 1, items.length) : '',
             photo: photo, t: photo ? 0 : pos(), d: photo ? 0 : total(),
             paused: photo ? paused || items.length < 2 : video.paused, next: items.length > 1, prev: items.length > 1 };
  }, function (c, v) {
    var it = cur();
    if (!it) return;
    if (c === 'close') return window.close();
    if (c === 'next') show(idx + 1);
    else if (c === 'prev') show(idx - 1);
    else if (it.type === 'video') {
      if (c === 'toggle') { if (video.paused) video.play(); else video.pause(); }
      else if (c === 'seek') seekTo(v);
      else if (c === 'skip') seekTo(pos() + v);
      else return;
    } else if (c === 'toggle') { paused = !paused; schedule(); }
    else return;
    showBar();
  });

  // a new send while the app is already open arrives as a relaunch
  document.addEventListener('webOSRelaunch', function () {
    load();
    if (window.PalmSystem && PalmSystem.activate) PalmSystem.activate();
  });

  load();
})();
