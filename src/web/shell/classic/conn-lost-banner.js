// Dismiss/re-arm state machine for CLASSIC's SSE disconnect banner (issue #79): a dismiss only
// suppresses the CURRENT outage. The F-35 has no banner, since its strip shows the connection status
// over every page. Pure aside from the injected show/hide callbacks, so it runs under node for the
// self-check (conn-lost-banner.test.js), same shape as wake-lock.js.
(function (root) {
  // options: onShow(), onHide() — DOM-touching callbacks the shell supplies.
  function createController(options) {
    options = options || {};
    var onShow = options.onShow || function () {};
    var onHide = options.onHide || function () {};

    var dismissed = false;         // this occurrence only — cleared on the next fresh disconnect
    var wasDisconnected = false;   // previous cls, so a fresh disconnect edge can be detected

    // Feed it every 'status' broadcast's cls ('connected' | 'waiting' | 'disconnected').
    function update(cls) {
      if (cls === 'disconnected') {
        if (!wasDisconnected) dismissed = false;   // a fresh outage re-arms
        wasDisconnected = true;
        if (dismissed) onHide(); else onShow();
      } else {
        wasDisconnected = false;
        onHide();
      }
    }

    function dismiss() {
      dismissed = true;
      onHide();
    }

    return { update: update, dismiss: dismiss };
  }

  var api = { createController: createController };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ConnLostBanner = api;
})(typeof self !== 'undefined' ? self : this);
