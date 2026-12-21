/* 3Cat Lite — unofficial 3Cat client for old LG webOS TVs (Chromium 38: ES5 only). */
(function () {
  'use strict';
  translatePage();

  var API = 'https://api.3cat.cat/';
  var MEDIA = 'https://api-media.3cat.cat/pvideo/media.jsp?media=video&versio=vast&profile=tv&format=dm&idint=';
  var EXEC = 'luna://org.webosbrew.hbchannel.service/exec';
  var PAGE = 40, COLS = 4;

  var CHANNELS = [
    { id: 'tv3', name: 'TV3', logo: 'https://statics.3cat.cat/img/logos/tv3_colorBgNegre.svg' },
    { id: '324', name: '3CatInfo', logo: 'https://statics.3cat.cat/img/logos/324_color_fonsnegre.svg' },
    { id: '33d', name: '33', logo: 'https://statics.3cat.cat/img/logos/33.svg' },
    { id: 'sx3', name: 'SX3', logo: 'https://statics.3cat.cat/img/logos/sx3_colorBgNegre.svg' },
    { id: 'esport3', name: 'Esport3', logo: 'https://statics.3cat.cat/img/logos/esport3_colorBgNegre.svg' },
    { id: 'cr', name: 'Catalunya Ràdio', logo: 'https://statics.3cat.cat/img/logos/catradio_colorBgNegre.svg' }
  ];
  var TABS = ['Inici', 'Directes', 'Guia', 'Últims vídeos', 'Programes', 'Cerca'];
  var HOME = 0, LIVE = 1, GUIDE = 2, LATEST = 3, PROGRAMS = 4, SEARCH = 5, LANGTAB = 6;   // LANGTAB: language switch, not a view
  // TV schedule codes used by api.3cat.cat/v2/graellatvfutur, keyed by live channel id
  var EPG = [
    { live: 'tv3', code: 'CAD_TV3', name: 'TV3' },
    { live: '324', code: 'CAD_324', name: '3CatInfo' },
    { live: '33d', code: 'CAD_C33', name: '33' },
    { live: 'sx3', code: 'CAD_SX3', name: 'SX3' },
    { live: 'esport3', code: 'CAD_ES3', name: 'Esport3' }
  ];
  var DAYS = ['Avui', 'Demà', 'Demà passat'];

  function $(id) { return document.getElementById(id); }

  /* ---------- local storage ---------- */
  function load(key, def) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? def : v; } catch (e) { return def; }
  }
  function save(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* quota */ } }

  // favourites: [[programId, title, img], ...]
  function isFav(id) { return load('favs', []).some(function (f) { return f[0] === id; }); }
  function toggleFav(id, title, img) {
    var favs = load('favs', []), had = isFav(id);
    favs = favs.filter(function (f) { return f[0] !== id; });
    if (!had) favs.unshift([id, title, img]);
    save('favs', favs);
    return !had;
  }

  // continue watching: [{id, title, img, sub, dur, pos, len}, ...] newest first
  var CW_MAX = 20;
  function cwGet(id) { var e = null; load('cw', []).forEach(function (c) { if (c.id === id) e = c; }); return e; }
  function cwPut(entry) {
    var list = load('cw', []).filter(function (c) { return c.id !== entry.id; });
    if (entry.pos) list.unshift(entry);
    save('cw', list.slice(0, CW_MAX));
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /* ---------- networking ---------- */
  var bridges = [];
  function luna(uri, params, cb) {
    var b = new PalmServiceBridge();
    bridges.push(b);
    b.onservicecallback = function (msg) {
      bridges.splice(bridges.indexOf(b), 1);
      var r; try { r = JSON.parse(msg); } catch (e) { r = { returnValue: false }; }
      cb(r);
    };
    b.call(uri, JSON.stringify(params));
  }

  var useCurl = false;
  function getText(url, cb) {
    function viaCurl() {
      if (!window.PalmServiceBridge) return cb('xarxa');
      luna(EXEC, { command: "curl -s -m 20 '" + url.replace(/'/g, '') + "'" }, function (r) {
        if (r.stdoutString) cb(null, r.stdoutString); else cb('xarxa');
      });
    }
    if (useCurl) return viaCurl();
    var x = new XMLHttpRequest();
    x.open('GET', url, true);
    x.timeout = 20000;
    x.onload = function () {
      if (x.status !== 200) return cb('HTTP ' + x.status);
      cb(null, x.responseText);
    };
    x.onerror = x.ontimeout = function () { useCurl = true; viaCurl(); };
    x.send();
  }
  function getJSON(url, cb) {
    getText(url, function (err, t) {
      if (err) return cb(err);
      try { cb(null, JSON.parse(t)); } catch (e) { cb('resposta invàlida'); }
    });
  }

  /* ---------- data helpers ---------- */
  function pickImg(list, want) {
    var best = null, bestD = 1e9;
    (list || []).forEach(function (i) {
      var m = /(\d+)x(\d+)/i.exec(i.mida || ''); if (!m || !i.text) return;
      var w = +m[1], h = +m[2];
      if (h * 1.5 > w) return;                      // skip portrait / banner-ish images
      if (w / h > 2.2) return;
      var d = Math.abs(w - want);
      if (d < bestD) { bestD = d; best = i.text; }
    });
    return best;
  }
  function fmtDur(s) {
    var m = /^(\d+):(\d+):(\d+)/.exec(s || ''); if (!m) return '';
    var h = +m[1], mi = +m[2];
    return h ? h + ' h ' + pad(mi) : (mi || 1) + ' min';
  }
  function fmtDate(s) { var m = /^(\d+)\/(\d+)\/(\d+)/.exec(s || ''); return m ? m[1] + '/' + m[2] + '/' + m[3] : ''; }
  function norm(s) {
    s = String(s || '').toLowerCase();
    if (s.normalize) s = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return s.replace(/[^a-z0-9 ]/g, ' ');
  }
  function videoCard(v) {
    var prog = v.programa && v.programa.indexOf('Sense nom') < 0 ? v.programa : '';
    return { kind: 'video', id: v.id, title: v.titol, img: pickImg(v.imatges, 410),
             sub: (prog ? prog + ' · ' : '') + fmtDate(v.data_emissio || v.data_publicacio), dur: fmtDur(v.durada) };
  }

  /* ---------- programs catalogue (cached for a day) ---------- */
  var programs = null;
  function loadPrograms(cb) {
    if (programs) return cb();
    try {
      var c = JSON.parse(localStorage.getItem('progs') || 'null');
      if (c && Date.now() - c.t < 86400000) { programs = c.list; return cb(); }
    } catch (e) { /* ignore broken cache */ }
    getJSON(API + 'programestv?_format=json&items_pagina=2000', function (err, d) {
      if (err) return cb(err);
      var list = [];
      d.resposta.items.lletra.forEach(function (l) {
        l.item.forEach(function (p) {
          list.push([p.id, p.titol, pickImg(p.imatges && p.imatges.imatge, 410), l.valor || p.lletra || '#']);
        });
      });
      programs = list;
      try { localStorage.setItem('progs', JSON.stringify({ t: Date.now(), list: list })); } catch (e) { /* quota */ }
      cb();
    });
  }
  function progCard(p) { return { kind: 'prog', id: p[0], title: p[1], img: p[2], letter: p[3] }; }

  /* ---------- views ----------
     A view = { title, rows: [[item...]...], focus: {r, c}, more: fn|null }
     Row items are rendered into #grid; rows with .letters render as the A–Z bar. */
  var stack = [];
  var area = 'tabs';     // 'tabs' | 'grid' | 'search'
  var tab = 0, tabFocus = 0;
  function view() { return stack[stack.length - 1]; }

  function msg(t) { $('msg').textContent = t || ''; }

  function renderTabs() {
    $('tabs').innerHTML = TABS.concat([LANG_NAMES[LANG]]).map(function (t, i) {
      return '<div class="tab' + (i === tab ? ' sel' : '') + (area === 'tabs' && i === tabFocus ? ' focus' : '') + '">' + esc(T(t)) + '</div>';
    }).join('');
  }

  function cardHtml(it) {
    if (it.kind === 'chip') return '<div class="chip' + (it.sel ? ' sel' : '') + (it.gap ? ' gap' : '') + '">' + esc(it.title) + '</div>';
    if (it.kind === 'epg') {
      return '<div class="epg' + (it.now ? ' now' : '') + (it.past ? ' past' : '') + '">' +
        '<div class="et">' + esc(it.time) + '</div>' +
        '<div class="eb"><div class="en">' + esc(it.title) + '</div><div class="ed">' + esc(it.desc) + '</div></div>' +
        '<div class="ea">' + (it.now ? T('● ARA · OK directe') : (it.prog ? T('OK capítols') : '')) + '</div></div>';
    }
    if (it.kind === 'letter') return '<div class="letter">' + esc(it.title) + '</div>';
    if (it.kind === 'jump') return '<div class="chip">' + esc(it.title) + '</div>';
    if (it.kind === 'order') return '<div class="chip">' + T(it.desc ? 'Ordre: del més nou al més antic' : 'Ordre: del més antic al més nou') + '</div>';
    if (it.kind === 'fav') {
      var on = isFav(it.id);
      return '<div class="chip fav' + (on ? ' on' : '') + '"><span>' + (on ? '★' : '☆') + '</span> ' + T(on ? 'Als meus programes' : 'Afegeix als meus programes') + '</div>';
    }
    var live = it.kind === 'live';
    return '<div class="card' + (live ? ' live' : '') + '"><div class="img" data-img="' + esc(it.img || '') + '">' +
      (live ? '<div class="badge">' + T('EN DIRECTE') + '</div>' : '') +
      (it.dur ? '<div class="dur">' + esc(it.dur) + '</div>' : '') +
      (it.prog ? '<div class="prog"><div style="width:' + Math.round(it.prog * 100) + '%"></div></div>' : '') + '</div>' +
      '<div class="t">' + esc(it.title) + '</div><div class="s">' + esc(it.sub || '') + '</div></div>';
  }

  function renderGrid() {
    var v = view(), h = '';
    v.rows.forEach(function (row) {
      if (row.header) h += '<div class="lhead">' + esc(row.header) + '</div>';
      h += '<div style="clear:both"></div>' + row.map(cardHtml).join('');
    });
    $('grid').innerHTML = h + '<div style="clear:both"></div>';
    // map DOM nodes back to items
    var nodes = $('grid').querySelectorAll('.card, .letter, .chip, .epg'), n = 0;
    v.rows.forEach(function (row) { row.forEach(function (it) { it.el = nodes[n++]; }); });
    $('sub').textContent = v.title || '';
    updateFocus();
  }

  function appendRows(rows) {
    var v = view();
    var last = v.rows[v.rows.length - 1];
    // fill up an incomplete last row first
    var flat = [];
    rows.forEach(function (r) { flat = flat.concat(r); });
    while (last && last.length < COLS && flat.length && last[0].kind !== 'letter') last.push(flat.shift());
    v.rows = v.rows.concat(chunk(flat));
    var f = v.focus; renderGrid(); v.focus = f; updateFocus();
  }

  function chunk(items) { var r = []; for (var i = 0; i < items.length; i += COLS) r.push(items.slice(i, i + COLS)); return r; }

  function focusedItem() { var v = view(); var row = v.rows[v.focus.r]; return row ? row[v.focus.c] : null; }

  function updateFocus() {
    var v = view(), prev = $('grid').querySelectorAll('.focus');
    for (var i = 0; i < prev.length; i++) prev[i].className = prev[i].className.replace(' focus', '');
    $('q').className = area === 'search' ? 'focus' : '';
    renderTabs();
    var it = focusedItem();
    if (area === 'grid' && it && it.el) {
      it.el.className += ' focus';
      var top = it.el.offsetTop, row = v.rows[v.focus.r];
      if (row && row.header) top -= 70;   // keep the letter heading visible
      if (!mouseFocus) $('grid').style.top = (-Math.max(0, top - 40)) + 'px';
    } else if (area !== 'grid' && !mouseFocus) {
      $('grid').style.top = '0px';
    }
    lazyImages();
    if (area === 'grid' && v.more && v.focus.r >= v.rows.length - 2) { var m = v.more; v.more = null; m(); }
  }

  function lazyImages() {
    var g = $('grid'), off = -parseInt(g.style.top || '0', 10);
    var imgs = g.querySelectorAll('.img[data-img]');
    for (var i = 0; i < imgs.length; i++) {
      var el = imgs[i], url = el.getAttribute('data-img'), y = el.parentNode.offsetTop;
      if (url && y > off - 400 && y < off + 1400) {
        el.style.backgroundImage = 'url("' + url + '")';
        el.removeAttribute('data-img');
      }
    }
  }

  function pushView(v) { v.focus = v.focus || { r: 0, c: 0 }; stack.push(v); renderGrid(); }
  function setRoot(v) { stack = []; pushView(v); }

  /* ---------- tabs ---------- */
  function openTab(i) {
    tab = i; tabFocus = i; msg('');
    document.body.className = i === SEARCH ? 'search-on' : '';
    $('search').className = i === SEARCH ? 'search' : 'search hidden';
    if (i === HOME) showHome();
    else if (i === LIVE) showLive();
    else if (i === GUIDE) showGuide();
    else if (i === LATEST) showLatest();
    else if (i === PROGRAMS) showPrograms();
    else showSearch();
    renderTabs();
  }

  function homeRows() {
    var rows = [], cw = load('cw', []), favs = load('favs', []);
    if (cw.length) {
      var c = chunk(cw.map(function (e) {
        return { kind: 'video', id: e.id, title: e.title, img: e.img, sub: e.sub, dur: e.dur,
                 prog: e.len ? e.pos / e.len : 0 };
      }));
      c[0].header = T('Continuar veient');
      rows = rows.concat(c);
    }
    if (favs.length) {
      var f = chunk(favs.map(function (p) { return { kind: 'prog', id: p[0], title: p[1], img: p[2] }; }));
      f[0].header = T('Els meus programes');
      rows = rows.concat(f);
    }
    return rows;
  }

  function showHome() {
    var rows = homeRows();
    setRoot({ title: '', rows: rows, home: true });
    if (!rows.length) msg(T('Aquí sortiran els vídeos que deixis a mitges i els programes que marquis amb ☆'));
  }

  /* ---------- TV guide ---------- */
  var guideCh = 0, guideDay = 0;
  function parseDate(s) {   // "21/10/2026 06:00:00" (local time)
    var m = /(\d+)\/(\d+)\/(\d+) (\d+):(\d+)/.exec(s || '');
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]).getTime() : 0;
  }
  function hm(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function guideChips() {
    var chips = EPG.map(function (c, i) { return { kind: 'chip', ch: i, title: c.name, sel: i === guideCh }; });
    DAYS.forEach(function (d, i) { chips.push({ kind: 'chip', day: i, title: T(d), sel: i === guideDay, gap: i === 0 }); });
    return chips;
  }
  function showGuide(keepFocus) {
    var ch = EPG[guideCh], day = new Date(Date.now() + guideDay * 86400000);
    var date = pad(day.getDate()) + '/' + pad(day.getMonth() + 1) + '/' + day.getFullYear();
    var v = { title: ch.name + ' · ' + T(DAYS[guideDay]).toLowerCase() + ' ' + date, rows: [guideChips()], guide: true };
    if (keepFocus) v.focus = keepFocus;
    setRoot(v);
    msg(T('Carregant programació…'));
    getJSON(API + 'v2/graellatvfutur?_format=json&version=2.0&pagina=1&canal=' + ch.code + '&data_emissio=' + date,
      function (err, d) {
        if (view() !== v) return;
        if (err || !d.resposta) return msg(T("No s'ha pogut carregar la programació"));
        var list = (d.resposta.items && d.resposta.items.item) || [], now = Date.now(), nowRow = 0;
        msg(list.length ? '' : T('No hi ha programació per a aquest dia'));
        var items = list.map(function (p, i) {
          var a = parseDate(p.data_emissio), b = i + 1 < list.length ? parseDate(list[i + 1].data_emissio) : a + 3600000;
          var prog = p.programes && p.programes[0];
          return { kind: 'epg', title: p.titol, desc: (p.entradeta || '').replace(/\s+/g, ' ').trim(),
                   time: hm(a) + ' – ' + hm(b), now: a <= now && now < b, past: b <= now,
                   prog: prog ? { id: prog.id, title: prog.desc || p.titol } : null, live: ch.live, chName: ch.name };
        });
        items.forEach(function (it, i) { if (it.now) nowRow = i + 1; });
        v.rows = [v.rows[0]].concat(items.map(function (it) { return [it]; }));
        if (!keepFocus && nowRow) { v.focus = { r: nowRow, c: 0 }; area = 'grid'; }
        renderGrid();
      });
  }
  function guideChip(it) {
    if (it.ch !== undefined) guideCh = it.ch; else guideDay = it.day;
    showGuide({ r: 0, c: view().focus.c });
  }
  function guideOpen(it) {
    if (it.now) return playLive({ id: it.live, title: it.chName });
    if (it.prog) openProgram({ id: it.prog.id, title: it.prog.title });
  }

  function showLive() {
    var items = CHANNELS.map(function (ch) {
      return { kind: 'live', id: ch.id, title: ch.name, img: ch.logo, sub: T('Carregant…') };
    });
    setRoot({ title: T('Canals en directe'), rows: chunk(items) });
    items.forEach(function (it) {
      getJSON(MEDIA + it.id, function (err, d) {
        if (err || !d || !d.informacio) { it.sub = T('No disponible'); }
        else {
          var a = d.informacio.arafem;
          it.sub = a ? T('Ara: {0}', a.titol_complet || a.programa) : '';
          it.media = d;
        }
        if (it.el) it.el.querySelector('.s').textContent = it.sub;
      });
    });
  }

  function videoList(title, params, prefix) {
    var page = 0, v = { title: title, rows: prefix ? [prefix] : [] };
    function load() {
      page++;
      if (page === 1) msg(T('Carregant…'));
      getJSON(API + 'videos?_format=json&version=2.0&items_pagina=' + PAGE + '&tipus_contingut=PPD&ordre=-data_publicacio&pagina=' +
              page + params, function (err, d) {
        if (view() !== v) return;
        if (err) { msg(T('Error de connexió ({0})', err)); return; }
        var r = d.resposta, items = (r.items && r.items.item) || [];
        msg(page === 1 && !items.length ? T('No hi ha vídeos disponibles') : '');
        if (page === 1) { v.rows = (prefix ? [prefix] : []).concat(chunk(items.map(videoCard))); renderGrid(); }
        else appendRows([items.map(videoCard)]);
        var p = r.paginacio || {};
        v.more = p.pagina_actual < p.total_pagines ? load : null;
      });
    }
    v.more = null;
    return { v: v, load: load };
  }

  function showLatest() {
    var l = videoList(T('Últims capítols publicats'), '');
    setRoot(l.v); l.load();
  }

  /* ---------- a program's episodes, in order ----------
     The API's own order is no good for watching a series: by publication date, old episodes that were
     republished come first and seasons get mixed; capitol is missing in many. Programs with up to EP_MAX
     videos are loaded whole and sorted here: by season and episode ("TnxCm" in the title, else the
     temporades / capitol_temporada / capitol fields) and grouped by season when most videos have a season,
     otherwise by air date and grouped by year. Bigger programs (daily shows) are paged by air date and
     grouped by year. The order can be flipped; the choice is kept per program (localStorage 'ordre'). */
  var EP_PAGE = 300, EP_MAX = 1000, episodes = {};   // program id -> { t, seasons, list: [card...] oldest first }

  function epCard(v, i) {
    var c = videoCard(v), m = /^T(\d+)\s*x\s*C(\d+)/i.exec(v.titol || '');
    var t = v.temporades && v.temporades[0], tm = t && /\d+/.exec(t.desc || '');
    c.season = m ? +m[1] : tm ? +tm[0] : null;
    c.ep = m ? +m[2] : v.capitol_temporada > 0 ? v.capitol_temporada : v.capitol > 0 ? v.capitol : null;
    c.date = parseDate(v.data_emissio || v.data_publicacio); c.i = i;
    return c;
  }
  function sortEpisodes(list) {   // true when grouped by season
    var n = 0;
    list.forEach(function (c) { if (c.season != null) n++; });
    var seasons = n > 0 && n * 2 >= list.length;
    list.sort(seasons ? function (a, b) {
      if (a.season !== b.season) return a.season == null ? 1 : b.season == null ? -1 : a.season - b.season;
      if ((a.ep == null) !== (b.ep == null)) return a.ep == null ? 1 : -1;
      return (a.ep - b.ep) || (a.date - b.date) || (a.i - b.i);
    } : function (a, b) { return (a.date - b.date) || (a.i - b.i); });
    return seasons;
  }
  // cb(err, { seasons, list }) or, for big programs, cb(null, { big: true, items: first page newest first, pages })
  function loadEpisodes(id, cb) {
    var e = episodes[id];
    if (e && Date.now() - e.t < 600000) return cb(null, e);
    var url = API + 'videos?_format=json&version=2.0&tipus_contingut=PPD&ordre=-data_emissio&programatv_id=' + id + '&items_pagina=';
    function got(items) {
      var list = [], seen = {};
      items.forEach(function (v) { if (!seen[v.id]) { seen[v.id] = 1; list.push(epCard(v, list.length)); } });
      if (Object.keys(episodes).length > 5) episodes = {};
      e = episodes[id] = { t: Date.now(), list: list, seasons: sortEpisodes(list) };
      cb(null, e);
    }
    getJSON(url + EP_PAGE, function (err, d) {
      if (err || !d.resposta) return cb(err || '?');
      var r = d.resposta, items = (r.items && r.items.item) || [], pg = r.paginacio || {}, total = pg.total_items || 0;
      if (total <= EP_PAGE) return got(items);
      if (total > EP_MAX) return cb(null, { big: true, items: items, pages: pg.total_pagines || 1 });
      getJSON(url + EP_MAX, function (err, d) {
        if (err || !d.resposta) return cb(err || '?');
        got((d.resposta.items && d.resposta.items.item) || []);
      });
    });
  }

  function epGroup(c, seasons) {
    if (seasons) return c.season != null ? T('Temporada {0}', c.season) : T('Altres vídeos');
    return c.date ? String(new Date(c.date).getFullYear()) : T('Altres vídeos');
  }
  function openProgram(it) {
    var v = { title: it.title, prog: it.id, rows: [[{ kind: 'fav', id: it.id, title: it.title, img: it.img }]] };
    pushView(v); area = 'grid';
    msg(T('Carregant…'));
    loadEpisodes(it.id, function (err, e) {
      if (view() !== v) return;
      if (err) { msg(T('Error de connexió ({0})', err)); return; }
      msg(e.big || e.list.length ? '' : T('No hi ha vídeos disponibles'));
      v.ep = e;
      v.order = load('ordre', {})[it.id] || (e.seasons ? 'asc' : 'desc');
      showEpisodes(v, false);
    });
  }
  function flipOrder(v) {
    if (!v.ep) return;
    v.order = v.order === 'desc' ? 'asc' : 'desc';
    var o = load('ordre', {}); o[v.prog] = v.order; save('ordre', o);
    showEpisodes(v, true);
  }
  // rows: ☆ and order buttons, a bar to jump to each season / year, then each group under its heading
  function showEpisodes(v, keepFocus) {
    var e = v.ep, desc = v.order === 'desc', gen = v.gen = (v.gen || 0) + 1;
    v.rows = [[v.rows[0][0], { kind: 'order', desc: desc }]];
    v.more = null;
    if (e.big) return pagedEpisodes(v, gen, keepFocus);
    var list = desc ? e.list.slice().reverse() : e.list, groups = [], byName = {};
    list.forEach(function (c) {
      var g = epGroup(c, e.seasons);
      if (!byName[g]) { byName[g] = { name: g, items: [] }; groups.push(byName[g]); }
      byName[g].items.push(c);
    });
    // the unnumbered extras stay at the end in both orders
    if (desc && e.seasons && groups.length > 1 && groups[0].name === T('Altres vídeos')) groups.push(groups.shift());
    var bar = [];
    if (groups.length > 1) v.rows.push(bar);
    groups.forEach(function (g) {
      var ch = chunk(g.items);
      ch[0].header = g.name;
      if (groups.length > 1) bar.push({ kind: 'jump', title: g.name, target: v.rows.length });
      v.rows = v.rows.concat(ch);
    });
    if (keepFocus || !groups.length) v.focus = { r: 0, c: keepFocus ? 1 : 0 };
    else v.focus = { r: groups.length > 1 ? 2 : 1, c: 0 };
    renderGrid();
  }
  function pagedEpisodes(v, gen, keepFocus) {
    var page = 0, last = null, desc = v.order === 'desc';
    v.focus = { r: 0, c: keepFocus ? 1 : 0 };
    renderGrid();
    function add(items) {
      items.forEach(function (raw) {
        var c = videoCard(raw), d = parseDate(raw.data_emissio || raw.data_publicacio);
        var g = d ? String(new Date(d).getFullYear()) : T('Altres vídeos'), row = v.rows[v.rows.length - 1];
        if (g !== last || row[0].kind !== 'video' || row.length >= COLS) {
          row = []; if (g !== last) row.header = g;
          v.rows.push(row); last = g;
        }
        row.push(c);
      });
    }
    function more() {
      page++;
      function done(items, pages) {
        add(items);
        var f = v.focus;
        if (page === 1 && !keepFocus && v.rows.length > 1) f = { r: 1, c: 0 };
        renderGrid(); v.focus = f; updateFocus();
        v.more = page < pages ? more : null;
      }
      if (page === 1 && desc) return done(v.ep.items, v.ep.pages);
      getJSON(API + 'videos?_format=json&version=2.0&tipus_contingut=PPD&items_pagina=' + EP_PAGE + '&ordre=' +
              (desc ? '-' : '') + 'data_emissio&programatv_id=' + v.prog + '&pagina=' + page, function (err, d) {
        if (view() !== v || v.gen !== gen) return;
        if (err || !d.resposta) { msg(T('Error de connexió ({0})', err || '?')); return; }
        var r = d.resposta;
        done((r.items && r.items.item) || [], (r.paginacio || {}).total_pagines || 1);
      });
    }
    more();
  }


  function showPrograms() {
    setRoot({ title: T('Programes de la A a la Z'), rows: [] });
    msg(T('Carregant programes…'));
    loadPrograms(function (err) {
      if (err) { msg(T('Error de connexió ({0})', err)); return; }
      msg('');
      var v = view(), letters = [], rows = [], groups = {}, order = [];
      programs.forEach(function (p) {
        var L = p[3]; if (!groups[L]) { groups[L] = []; order.push(L); }
        groups[L].push(progCard(p));
      });
      order.forEach(function (L) { letters.push({ kind: 'letter', title: L }); });
      rows.push(letters);
      order.forEach(function (L) {
        var ch = chunk(groups[L]);
        ch[0].header = L;
        letters[order.indexOf(L)].target = rows.length;
        rows = rows.concat(ch);
      });
      v.rows = rows;
      renderGrid();
    });
  }

  function showSearch() {
    setRoot({ title: T('Escriu per cercar entre els programes'), rows: [] });
    loadPrograms(function () { doSearch(); });
  }
  function doSearch() {
    if (!programs) return;
    var q = norm($('q').value).trim(), v = view();
    if (!q) { v.rows = []; renderGrid(); msg(T('Prem OK per escriure')); return; }
    var words = q.split(/\s+/);
    var res = programs.filter(function (p) {
      var t = norm(p[1]);
      return words.every(function (w) { return t.indexOf(w) >= 0; });
    }).slice(0, 80);
    msg(res.length ? '' : T('Cap programa coincideix amb «{0}»', $('q').value));
    v.rows = chunk(res.map(progCard)); v.focus = { r: 0, c: 0 };
    v.title = T(res.length === 1 ? '{0} programa' : '{0} programes', res.length);
    renderGrid();
  }
  $('q').addEventListener('input', doSearch);

  /* ---------- player ---------- */
  var video = $('video'), playing = null, osdTimer, sources = [], srcIdx = 0;
  // recovery: retries of the current source, pending retry, last good position, last time it moved,
  // given up (OK tries again), when the source was (re)loaded
  var retries = 0, retryTimer = null, lastPos = 0, lastMove = 0, failed = false, loadedAt = 0;

  function fmtT(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60);
  }

  function showOsd() {
    $('osd').className = 'osd';
    clearTimeout(osdTimer);
    osdTimer = setTimeout(function () { if (!video.paused) $('osd').className = 'osd off'; }, 4000);
    updOsd();
  }
  function updOsd() {
    if (!playing) return;
    if (playing.live) {
      var a = playing.arafem, now = Date.now();
      if (a && a.data_emissio && a.data_caducitat) {
        var s = Date.parse(a.data_emissio.utc), e = Date.parse(a.data_caducitat.utc);
        $('osdFill').style.width = Math.min(100, Math.max(0, (now - s) / (e - s) * 100)) + '%';
        $('osdTime').textContent = a.data_emissio.text.substr(11, 5);
        $('osdDur').textContent = a.data_caducitat.text.substr(11, 5);
      }
    } else {
      var d = video.duration || 0;
      $('osdFill').style.width = (d ? video.currentTime / d * 100 : 0) + '%';
      $('osdTime').textContent = fmtT(video.currentTime);
      $('osdDur').textContent = d ? fmtT(d) : '';
    }
    $('osdState').textContent = video.paused ? T('❚❚ En pausa') : '';
  }
  setInterval(function () {
    if (!playing) return;
    updOsd();
    if (video.ended) onEnded();
    // stuck: not paused but not moving for 20 s (the CDN sometimes stalls without an error event)
    else if (!video.paused && !failed && !retryTimer && !upnext && Date.now() - lastMove > 20000) recover();
  }, 1000);

  function startPlayer(info) {
    playing = info; sources = info.sources; srcIdx = 0;
    retries = 0; failed = false; lastPos = info.resume || 0; clearTimeout(retryTimer); retryTimer = null;
    subTracks = []; subIdx = -1; subs = []; showSub('');
    $('player').className = 'player';
    $('osdTitle').textContent = info.title;
    $('osdSub').textContent = info.sub || '';
    $('spinner').textContent = T('Carregant…');
    $('spinner').className = 'spinner';
    loadSource();
    showOsd();
  }
  function loadSource() {
    var s = sources[srcIdx];
    lastMove = loadedAt = Date.now();
    video.src = s.url;
    video.load();
    video.play();
  }
  video.addEventListener('playing', function () {
    $('spinner').className = 'spinner hidden';
    if (playing && playing.resume) { video.currentTime = playing.resume; playing.resume = 0; }
    showOsd();
  });
  video.addEventListener('waiting', function () { $('spinner').className = 'spinner'; });
  video.addEventListener('timeupdate', function () {
    if (!playing || playing.resume || video.currentTime === lastPos) return;
    lastPos = video.currentTime; lastMove = Date.now();
    if (retries && Date.now() - loadedAt > 30000) retries = 0;   // playing fine again
  });
  video.addEventListener('play', function () { lastMove = Date.now(); });
  video.addEventListener('error', function () { if (playing) recover(); });
  // 3Cat's CDN sometimes drops the connection: try the same source again from where it was (3 times,
  // 2, 4 and 6 s apart), then the next quality; after that OK tries again from the start of the list
  function recover() {
    if (!playing || retryTimer || failed) return;
    if (!playing.live && lastPos > 1) playing.resume = lastPos;
    if (retries < 3) retries++;
    else if (srcIdx + 1 < sources.length) { srcIdx++; retries = 1; }
    else {
      failed = true;
      $('spinner').textContent = T("No s'ha pogut reproduir aquest vídeo. Prem OK per tornar-ho a provar");
      $('spinner').className = 'spinner';
      return showOsd();
    }
    $('spinner').textContent = T('Reconnectant…'); $('spinner').className = 'spinner';
    retryTimer = setTimeout(function () { retryTimer = null; if (playing) loadSource(); }, 2000 * retries);
  }
  // 'ended' sometimes comes late after seeking to the end: the OSD timer checks video.ended too
  function onEnded() {
    if (!playing || upnext || playing.endSeen) return;
    playing.endSeen = true;
    savePos(true);
    if (!startUpnext()) closePlayer();
  }
  video.addEventListener('ended', onEnded);

  /* ---------- next episode: the one after this one in the program's order (see loadEpisodes),
     for big programs the one aired right after it ---------- */
  var upnext = null;   // { left: seconds, timer } while the countdown box is up
  function findNext(p, progId) {
    loadEpisodes(progId, function (err, e) {
      if (playing !== p || err) return;
      if (e.big) return findNextAired(p, progId);
      for (var i = 0; i < e.list.length - 1; i++) {
        if (String(e.list[i].id) !== String(p.id)) continue;
        var n = e.list[i + 1];
        if (!e.seasons || n.season != null) p.next = n;   // not from the last season into the unnumbered extras
        return;
      }
    });
  }
  function findNextAired(p, progId) {
    var page = 0, prev = null;
    function look() {
      page++;
      getJSON(API + 'videos?_format=json&version=2.0&items_pagina=100&tipus_contingut=PPD&ordre=-data_emissio&programatv_id=' +
              progId + '&pagina=' + page, function (err, d) {
        if (playing !== p || err || !d.resposta) return;
        var items = (d.resposta.items && d.resposta.items.item) || [], pg = d.resposta.paginacio || {};
        for (var i = 0; i < items.length; i++) {
          if (String(items[i].id) !== String(p.id)) continue;
          var n = i > 0 ? items[i - 1] : prev;   // newest first: the next one is the previous item
          if (n) p.next = videoCard(n);
          return;
        }
        prev = items[items.length - 1];
        if (page < 3 && pg.pagina_actual < pg.total_pagines) look();
      });
    }
    look();
  }
  function startUpnext() {
    var p = playing;
    if (!p || !p.next) return false;
    upnext = { left: 10 };
    $('upTitle').textContent = p.next.title;
    $('upSub').textContent = p.next.sub || '';
    var tick = function () {
      if (upnext.left <= 0) return playNext();
      $('upCount').textContent = T('Comença en {0} s', upnext.left--);
    };
    upnext.timer = setInterval(tick, 1000); tick();
    $('upnext').className = 'upnext';
    return true;
  }
  function stopUpnext() {
    if (!upnext) return;
    clearInterval(upnext.timer); upnext = null;
    $('upnext').className = 'upnext hidden';
  }
  function playNext() {
    var n = playing && playing.next;
    stopUpnext();
    if (!n) return;
    $('spinner').textContent = T('Carregant…'); $('spinner').className = 'spinner';
    playVideo(n);
  }

  // Remember where a video was left (for "Continuar veient"); finished or barely started videos are dropped.
  function savePos(done) {
    if (!playing || playing.live) return;
    var p = playing, t = Math.floor(video.currentTime || lastPos), len = Math.floor(video.duration || 0);
    var finished = done || (len && t > len * 0.95);
    cwPut({ id: p.id, title: p.title, img: p.img, sub: p.sub, dur: p.dur, len: len,
            pos: finished || t < 30 ? 0 : t });
  }
  function closePlayer() {
    stopUpnext();
    savePos(false);
    clearTimeout(retryTimer); retryTimer = null; failed = false;
    playing = null; subs = []; showSub('');
    video.pause(); video.removeAttribute('src'); video.load();
    $('player').className = 'player hidden';
    if (view() && view().home) showHome();   // refresh "Continuar veient"
  }

  /* ---------- subtitles (WebVTT, rendered by us: bigger and styled for TV) ---------- */
  var subs = [], subTracks = [], subIdx = -1, subShown = '';
  var SUB_COLORS = { white: '#fff', yellow: '#ffe14d', cyan: '#5ff0ff', green: '#6dff6d', magenta: '#ff7dff',
                     red: '#ff6b6b', blue: '#7fa8ff' };

  function vttTime(s) {
    var m = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(s); if (!m) return 0;
    return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000;
  }
  function vttText(lines) {
    return lines.map(function (l) {
      var out = '', re = /<c\.([a-zA-Z0-9_.-]+)>([\s\S]*?)<\/c>|<[^>]+>|([^<]+)/g, m;
      while ((m = re.exec(l))) {
        if (m[1]) {
          var color = null;
          m[1].split('.').forEach(function (c) { if (SUB_COLORS[c]) color = SUB_COLORS[c]; });
          var txt = esc(m[2].replace(/<[^>]+>/g, '')).replace(/#/g, '♪');
          out += color && color !== '#fff' ? '<span style="color:' + color + '">' + txt + '</span>' : txt;
        } else if (m[3]) out += esc(m[3]).replace(/#/g, '♪');
      }
      return out;
    }).join('<br>');
  }
  function parseVtt(txt) {
    var cues = [];
    txt.replace(/\r/g, '').split(/\n\n+/).forEach(function (block) {
      var lines = block.split('\n'), i = 0;
      while (i < lines.length && lines[i].indexOf('-->') < 0) i++;
      if (i >= lines.length) return;
      var t = lines[i].split('-->');
      var text = vttText(lines.slice(i + 1).filter(function (l) { return l.trim(); }));
      if (text.trim()) cues.push({ a: vttTime(t[0]), b: vttTime(t[1]), h: text });
    });
    return cues;
  }
  function showSub(h) {
    if (h === subShown) return;
    subShown = h;
    $('subs').innerHTML = h ? '<span>' + h + '</span>' : '';
  }
  video.addEventListener('timeupdate', function () {
    if (!subs.length) return;
    var t = video.currentTime, h = '';
    for (var i = 0; i < subs.length; i++) {
      if (subs[i].a <= t && t < subs[i].b) { h += (h ? '<br>' : '') + subs[i].h; }
      else if (subs[i].a > t) break;
    }
    showSub(h);
  });

  function toast(t) {
    var el = $('toast'); el.textContent = t; el.className = 'toast';
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.className = 'toast hidden'; }, 2500);
  }

  function selectSub(i, announce) {
    subIdx = i; subs = []; showSub('');
    var tr = subTracks[i];
    save('subLang', tr ? tr.iso : 'off');
    if (announce) toast(tr ? T('Subtítols: {0}', tr.text) : T(subTracks.length ? 'Subtítols desactivats' : 'Aquest vídeo no té subtítols'));
    if (!tr) return;
    var want = playing;
    getText(tr.url, function (err, txt) {
      if (playing !== want || subIdx !== i) return;
      if (err) return toast(T("No s'han pogut carregar els subtítols"));
      subs = parseVtt(txt);
    });
  }
  function cycleSub() {
    if (!subTracks.length) return toast(T('Aquest vídeo no té subtítols'));
    selectSub(subIdx + 1 < subTracks.length ? subIdx + 1 : -1, true);
  }

  function playLive(it) {
    function go(d) {
      var media = d.media || [], order = ['CATALUNYA', 'ESPANYA', 'TOTS'], src = [];
      if (!(media instanceof Array)) media = media.url || [];
      order.forEach(function (g) { media.forEach(function (m) { if (m.geo === g && m.url) src.push({ url: m.url }); }); });
      media.forEach(function (m) { if (order.indexOf(m.geo) < 0 && (m.url || m.file)) src.push({ url: m.url || m.file }); });
      if (!src.length) { msg(T('Aquest canal no està disponible ara')); return; }
      var a = d.informacio.arafem;
      startPlayer({ live: true, title: T('{0} · en directe', it.title), sub: a ? (a.titol_complet || a.programa) : '',
                    arafem: a, sources: src });
    }
    if (it.media) return go(it.media);
    getJSON(MEDIA + it.id, function (err, d) { if (err) return msg(T('Error de connexió')); go(d); });
  }

  function playVideo(it) {
    msg(T('Carregant vídeo…'));
    getJSON(MEDIA + it.id, function (err, d) {
      msg('');
      if (err || !d || !d.media) return msg(T("No s'ha pogut obtenir el vídeo"));
      var urls = d.media.url || [], src = [];
      ['720p', '480p', '360p'].forEach(function (q) {
        urls.forEach(function (u) { if (u.label === q && u.file) src.push({ url: u.file }); });
      });
      urls.forEach(function (u) { if (/\.mp4/.test(u.file) && !src.some(function (s) { return s.url === u.file; })) src.push({ url: u.file }); });
      if (!src.length) return msg(T('Aquest vídeo només està en un format que aquesta TV no pot reproduir'));
      var cw = cwGet(it.id);
      var info = d.informacio || {};
      startPlayer({ id: it.id, title: it.title || info.titol || '', sub: it.sub || info.programa || '', img: it.img, dur: it.dur, sources: src,
                    resume: cw ? cw.pos : 0 });
      if (info.programa_id) findNext(playing, info.programa_id);
      subTracks = (d.subtitols || []).filter(function (s) { return s.url && (!s.format || s.format === 'vtt'); });
      var pref = load('subLang', 'off'), idx = -1;
      subTracks.forEach(function (s, i) { if (s.iso === pref && idx < 0) idx = i; });
      selectSub(idx, false);
      if (subTracks.length) toast(idx >= 0 ? T('Subtítols: {0} (▲ per canviar)', subTracks[idx].text) : T('Té subtítols: prem ▲ per activar-los'));
    });
  }

  /* ---------- phone control: the web remote shows and drives the player (np.js) ---------- */
  NP.start('cat.tresc.lite', function () {
    if (!playing) return null;
    return { title: playing.title, sub: playing.sub, live: !!playing.live, t: video.currentTime, d: video.duration,
             paused: video.paused, subs: subTracks.map(function (s) { return s.text; }), si: subIdx, next: !!playing.next };
  }, function (c, v) {
    if (!playing) return;
    var d = video.duration || 1e9;
    if (c === 'toggle') { if (video.paused) video.play(); else video.pause(); }
    else if (c === 'seek' && !playing.live) video.currentTime = Math.max(0, Math.min(v, d - 2));
    else if (c === 'skip' && !playing.live) video.currentTime = Math.max(0, Math.min(video.currentTime + v, d - 2));
    else if (c === 'sub') selectSub(v >= 0 && v < subTracks.length ? v : -1, true);
    else if (c === 'next') return playNext();
    else if (c === 'close') return closePlayer();
    else return;
    showOsd();
  });

  /* ---------- keys ---------- */
  var lastKey = 0, lastTime = 0, rep = 0;

  function back() {
    if (playing) return closePlayer();   // also cancels the next-episode countdown
    if (area === 'search') { $('q').blur(); area = 'tabs'; return updateFocus(); }
    if (stack.length > 1) { stack.pop(); renderGrid(); return; }
    if (area === 'grid') { area = 'tabs'; return updateFocus(); }
    window.close();  // PalmSystem.platformBack() is a no-op on this webOS 3 build
  }

  function playerKey(k) {
    var big = rep > 3;
    if (k === 13 && upnext) { playNext(); return true; }
    if (k === 13 && failed) { failed = false; retries = 0; srcIdx = 0; recover(); return true; }
    switch (k) {
      case 13: case 415: case 19:
        if (k === 415 || (k === 13 && video.paused)) video.play(); else video.pause();
        break;
      case 37: case 412: if (!playing.live) video.currentTime = Math.max(0, video.currentTime - (big || k === 412 ? 60 : 10)); break;
      case 39: case 417: if (!playing.live) video.currentTime = Math.min(video.duration - 1, video.currentTime + (big || k === 417 ? 60 : 10)); break;
      case 413: closePlayer(); return;
      case 38: if (!playing.live) cycleSub(); break;
      case 40: break;
      default: return false;
    }
    showOsd();
    return true;
  }

  // rows of buttons (A-Z, guide chips, star/order, seasons): moving down from them starts at the left
  function isBar(row) { var k = row[0].kind; return k === 'letter' || k === 'chip' || k === 'fav' || k === 'jump'; }
  function gridKey(k) {
    var v = view(), f = v.focus, row = v.rows[f.r];
    switch (k) {
      case 37: if (f.c > 0) f.c--; break;
      case 39: if (row && f.c < row.length - 1) f.c++; break;
      case 38:
        if (f.r === 0) { area = tab === SEARCH ? 'search' : 'tabs'; break; }
        f.r--; f.c = Math.min(f.c, v.rows[f.r].length - 1);
        if (isBar(v.rows[f.r])) f.c = row[0].kind === 'chip' ? Math.min(f.c, v.rows[f.r].length - 1) : 0;
        break;
      case 40:
        if (f.r < v.rows.length - 1) { var wasLetter = isBar(row); f.r++; f.c = wasLetter ? 0 : Math.min(f.c, v.rows[f.r].length - 1); }
        break;
      case 13:
        var it = focusedItem(); if (!it) return true;
        if (it.kind === 'letter' || it.kind === 'jump') { f.r = it.target; f.c = 0; }
        else if (it.kind === 'order') return flipOrder(v), true;
        else if (it.kind === 'live') return playLive(it), true;
        else if (it.kind === 'video') return playVideo(it), true;
        else if (it.kind === 'prog') return openProgram(it), true;
        else if (it.kind === 'chip') return guideChip(it), true;
        else if (it.kind === 'epg') return guideOpen(it), true;
        else if (it.kind === 'fav') {
          toast(T(toggleFav(it.id, it.title, it.img) ? 'Afegit als meus programes' : 'Tret dels meus programes'));
          var keep = v.focus; renderGrid(); v.focus = keep; updateFocus(); return true;
        }
        break;
      default: return false;
    }
    updateFocus();
    return true;
  }

  function onKey(ev) {
    var k = ev.keyCode, now = Date.now();
    rep = (k === lastKey && now - lastTime < 250) ? rep + 1 : 0;
    lastKey = k; lastTime = now;

    if (k === 461 || k === 27 || (k === 8 && area !== 'search')) { back(); ev.preventDefault(); return; }
    if (playing) { if (playerKey(k)) ev.preventDefault(); return; }

    if (area === 'search') {
      if (k === 40) { $('q').blur(); if (view().rows.length) area = 'grid'; updateFocus(); ev.preventDefault(); }
      else if (k === 38) { $('q').blur(); area = 'tabs'; updateFocus(); ev.preventDefault(); }
      else if (k === 13) { $('q').focus(); }
      return;
    }
    if (area === 'tabs') {
      if (k === 37) tabFocus = Math.max(0, tabFocus - 1);
      else if (k === 39) tabFocus = Math.min(LANGTAB, tabFocus + 1);
      else if (tabFocus === LANGTAB && (k === 13 || k === 40)) {
        nextLang(); translatePage();
        var keep = tab; openTab(keep); tabFocus = LANGTAB;
        toast(T('Idioma: {0}', LANG_NAMES[LANG]));
      }
      else if (k === 13) { if (tabFocus !== tab) openTab(tabFocus); else if (tab === SEARCH) area = 'search'; else if (view().rows.length) area = 'grid'; }
      else if (k === 40) {
        if (tabFocus !== tab) openTab(tabFocus);
        if (tab === SEARCH) area = 'search';
        else if (view().rows.length) area = 'grid';
      } else return;
      updateFocus(); ev.preventDefault(); return;
    }
    if (gridKey(k)) ev.preventDefault();
  }
  document.addEventListener('keydown', onKey);

  /* ---------- pointer (Magic Remote, or the web remote's touchpad): see mouse.js ----------
     hovering a tab, the search box or an item focuses it without scrolling it away from under the
     pointer; a click is OK on it (in the player, OK); the wheel is up/down */
  var mouseFocus = false;
  function itemAt(el) {
    var node = MOUSE.up(el, '.card, .letter, .chip, .epg'), v = view();
    if (!node || !v) return null;
    for (var r = 0; r < v.rows.length; r++) {
      for (var c = 0; c < v.rows[r].length; c++) if (v.rows[r][c].el === node) return { r: r, c: c };
    }
    return null;
  }
  MOUSE.start({
    hover: function (el) {
      if (playing) return true;
      var t = MOUSE.up(el, '#tabs .tab'), at;
      if (t) { tabFocus = MOUSE.index(t); area = 'tabs'; }
      else if (MOUSE.up(el, '#q')) area = 'search';
      else if ((at = itemAt(el))) { area = 'grid'; view().focus = at; }
      else return false;
      mouseFocus = true; updateFocus(); mouseFocus = false;
      return true;
    },
    key: function (k) { onKey({ keyCode: k, preventDefault: function () {} }); }
  });

  document.addEventListener('webkitvisibilitychange', function () {
    if (document.webkitHidden && playing) { savePos(false); video.pause(); }
  });

  function tick() { var d = new Date(); $('clock').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  setInterval(tick, 10000); tick();

  openTab(homeRows().length ? HOME : LIVE);

  // Launched/relaunched with { play: <videoId> } (e.g. a 3Cat link sent from the phone): play it directly
  function launchParams() {
    try {
      var p = window.PalmSystem && PalmSystem.launchParams;
      p = typeof p === 'string' ? JSON.parse(p || '{}') : (p || {});
      if (p.play && /^\d+$/.test(String(p.play))) { if (playing) closePlayer(); playVideo({ id: +p.play }); }
    } catch (e) { /* ignore bad params */ }
  }
  document.addEventListener('webOSRelaunch', function () {
    launchParams();
    if (window.PalmSystem && PalmSystem.activate) PalmSystem.activate();
  });
  launchParams();
})();
