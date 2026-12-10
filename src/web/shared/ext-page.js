// The extension page client (docs/extension-page-kit.md section 4), served at
// /assets/shared/ext-page.js. An extension page loads it with a plain <script> and gets its state,
// events, visibility and bezel keys without knowing anything about the shell that hosts it:
//
//   var ext = NoxExt.connect('my-ext', { onState, onEvent, onVisible, onKey });
//   ext.setKeys([{ id: 'send', label: 'SEND', primary: true }]);
//   ext.send({ cmd: 'send', text: 'hi' });   // POST /ext/my-ext/command
//
// Inside a shell everything arrives as messages from it. Opened on its own (/ext/<id> in a plain
// tab) there is no shell, so it reads /stream itself and reports its own visibility to the server.
(function (root) {
  'use strict';

  // Pure: hands one shell message to the matching handler. Returns whether it was one of ours.
  function route(m, h) {
    if (!m || m.mfd !== true) return false;
    if (m.type === 'ext')         { if (h.onState) h.onState(m.data); return true; }
    if (m.type === 'ext-event')   { if (h.onEvent) h.onEvent(m.data); return true; }
    if (m.type === 'ext-visible') { if (h.onVisible) h.onVisible(m.on === true); return true; }
    if (m.action === 'ext-key' && typeof m.id === 'string') { if (h.onKey) h.onKey(m.id); return true; }
    return false;
  }

  function postJson(url, body) {
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r; });
  }

  // Standalone tab: one /stream for the slice, the extension's own event and the hello that names
  // this display, which it then uses to report itself open while the tab is in front.
  function standalone(id, h) {
    var es = new EventSource('/stream'), cid = '';
    function visible() { return document.visibilityState !== 'hidden'; }
    function report() {
      if (h.onVisible) h.onVisible(visible());
      if (cid) postJson('/command', { cmd: 'ext.view', cid: cid, text: visible() ? id : '' }).catch(function () {});
    }
    es.addEventListener('hello', function (e) {
      try { cid = JSON.parse(e.data).cid || ''; } catch (_) { /* keep none */ }
      report();
    });
    es.onmessage = function (e) {
      try { var f = JSON.parse(e.data); if (f.ext && h.onState && id in f.ext) h.onState(f.ext[id]); } catch (_) { /* skip this one */ }
    };
    es.addEventListener('ext-' + id, function (e) {
      try { if (h.onEvent) h.onEvent(JSON.parse(e.data)); } catch (_) { /* skip this one */ }
    });
    document.addEventListener('visibilitychange', report);
    report();
    return function () { es.close(); document.removeEventListener('visibilitychange', report); };
  }

  function connect(id, handlers) {
    var h = handlers || {};
    var hosted = root.parent !== root;
    var stop = hosted ? null : standalone(id, h);
    // Only the shell (the parent) speaks this protocol; another frame's messages are ignored.
    function onMessage(e) { if (e.source === root.parent) route(e.data, h); }
    if (hosted) root.addEventListener('message', onMessage);
    return {
      hosted: hosted,
      // Which bezel keys this page wants; the shell places them. Resend the whole list on any
      // change. No effect outside a shell, which has no keys.
      setKeys: function (keys) { if (hosted) root.parent.postMessage({ mfd: true, type: 'ext-keys', keys: keys }, '*'); },
      send: function (cmd) { return postJson('/ext/' + encodeURIComponent(id) + '/command', cmd); },
      close: function () { if (stop) stop(); root.removeEventListener('message', onMessage); },
    };
  }

  var api = { connect: connect, route: route };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoxExt = api;
})(typeof self !== 'undefined' ? self : this);
