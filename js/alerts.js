/* Turn alerts in the browser: asking permission, subscribing to web push, and keeping the badge and the
   notifications for a room that is on screen cleared. The room server sends the alerts (server/push.js)
   and sw.js shows them. Nothing here runs from a file page, where there is no service worker. */
(function (PC) {
  'use strict';
  var NOTES = {
    iphone: 'Turn alerts work in the Home Screen app: Share, then Add to Home Screen. Open it from there and tap Alerts again.',
    denied: 'Notifications are off for Poker coach in this device\'s settings. Turn them on there, then tap Alerts again.',
    none: 'This browser cannot show turn alerts.',
    failed: 'Turn alerts could not be set up just now. Try again in a moment.'
  };
  var available = !!(PC.copy && PC.copy.supported);
  var registration = null;
  if (available) navigator.serviceWorker.ready.then(function (r) { registration = r; }, function () { /* no worker: no alerts */ });

  function bytes(text) {
    var raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
  }
  function sameKey(sub, key) {
    var have = sub.options && sub.options.applicationServerKey;
    if (!have) return false;
    var a = new Uint8Array(have), b = bytes(key);
    return a.length === b.length && a.every(function (x, i) { return x === b[i]; });
  }
  /* what the room server keeps */
  function plain(sub) {
    var j = sub.toJSON();
    return { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth };
  }
  function pushReady() { return typeof PushManager !== 'undefined' && typeof Notification !== 'undefined' && !!registration; }

  PC.alerts = {
    NOTES: NOTES,
    /* worth showing the Alerts button: a worker can run here */
    available: available,

    /* Called straight from the tap, because iOS asks for permission only from one. Resolves {sub} or {note}. */
    turnOn: function (key) {
      if (!pushReady()) {
        var phone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        return Promise.resolve({ note: phone ? NOTES.iphone : NOTES.none });
      }
      return Promise.resolve(Notification.requestPermission()).then(function (permission) {
        if (permission !== 'granted') return { note: NOTES.denied };
        return registration.pushManager.getSubscription().then(function (have) {
          if (have && sameKey(have, key)) return have;
          return (have ? have.unsubscribe() : Promise.resolve()).then(function () {
            return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
          });
        }).then(function (sub) { return { sub: plain(sub) }; });
      }).catch(function () { return { note: NOTES.failed }; });
    },

    /* A subscription this browser already holds for the server's key, with no prompt; resolves it or null. */
    existing: function (key) {
      if (!pushReady() || Notification.permission !== 'granted') return Promise.resolve(null);
      return registration.pushManager.getSubscription().then(function (sub) {
        return sub && sameKey(sub, key) ? plain(sub) : null;
      }).catch(function () { return null; });
    },

    turnOff: function () {
      if (!pushReady()) return Promise.resolve();
      return registration.pushManager.getSubscription().then(function (sub) { return sub && sub.unsubscribe(); }).catch(function () { /* already gone */ });
    },

    /* The room is in view: no badge, and no notification left for it. */
    seen: function (code) {
      if (!available) return;
      try { if (navigator.clearAppBadge) navigator.clearAppBadge().catch(function () { /* no badge here */ }); } catch (e) { /* no badge here */ }
      if (registration && registration.getNotifications) {
        registration.getNotifications({ tag: code }).then(function (list) { list.forEach(function (n) { n.close(); }); }).catch(function () { /* none to close */ });
      }
    }
  };
})(window.PC = window.PC || {});
