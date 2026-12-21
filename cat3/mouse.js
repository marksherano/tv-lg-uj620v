/* Pointer support (the Magic Remote, or the web remote's touchpad), so this app is not keys only.
   The same file is in cat3/, sx3/, jellyfin/ and pantalla/: change all of them.
   MOUSE.start({
     hover(el)  -> called when the pointer moves onto another element; the app focuses what is there
                   (without scrolling it away from under the pointer) and returns true if a click there
                   should act like OK
     key(code)  -> runs the app's own key handling (13 OK, 37-40 arrows)
     wheel(down) (optional) -> what a wheel step does; by default the down/up arrow
   })
   A click on an <input>, <button> or <a> is left to the page. Wheel steps are at most one every 150 ms.
   Chromium 38: ES5 only, and there is no Element.closest (MOUSE.up does that). */
var MOUSE = (function () {
  function matches(el, sel) {
    var m = el.matches || el.webkitMatchesSelector;
    return !!(m && m.call(el, sel));
  }
  function up(el, sel) {
    while (el && el.nodeType === 1) { if (matches(el, sel)) return el; el = el.parentNode; }
    return null;
  }
  function index(el) { var i = 0; while ((el = el.previousElementSibling)) i++; return i; }

  return {
    up: up,
    index: index,
    start: function (o) {
      var last = null, wheelAt = 0;
      document.addEventListener('mousemove', function (e) {
        if (e.target === last) return;
        last = e.target;
        o.hover(e.target);
      }, true);
      document.addEventListener('click', function (e) {
        var ok = o.hover(e.target);
        if (up(e.target, 'input, textarea, select, button, a')) return;   // native behaviour
        e.preventDefault();
        if (ok) o.key(13);
      }, true);
      document.addEventListener('wheel', function (e) {
        e.preventDefault();
        var now = Date.now();
        if (!e.deltaY || now - wheelAt < 150) return;
        wheelAt = now;
        if (o.wheel) o.wheel(e.deltaY > 0); else o.key(e.deltaY > 0 ? 40 : 38);
      });
    }
  };
})();
