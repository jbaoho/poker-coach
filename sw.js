/* Keeps a whole copy of the 21 files index.html loads, so solo play and lessons work offline, and swaps
   in a newer copy only at a page load. Everything else (tests.html and its scripts, server/, icons,
   launch pictures, other sites, the room WebSocket) is never answered from here.
   To retire this worker, see "Turning the offline copy off" in README.md. */
'use strict';

/* Keep in step with what index.html loads; `node server/offline.mjs` fails when they differ. */
var FILES = ['index.html', 'styles.css', 'fonts/big-shoulders-display.woff2'].concat([
  'cards', 'evaluator', 'equity', 'settings', 'engine', 'bots', 'deal', 'chibi', 'room', 'alerts', 'coach',
  'lessons', 'lessons-advanced', 'ui', 'chat', 'friends', 'playground', 'intro'
].map(function (name) { return 'js/' + name + '.js'; }));

var PREFIX = 'pc-copy-';
var META = 'pc-meta';
var ROOT = new URL('./', self.registration.scope).pathname;

/* the copy a page was loaded from, by client id, so a page never gets files from two copies; a worker
   that was stopped forgets it and answers from the current copy */
var pages = new Map();
var checking = null;

function urlOf(file) { return new URL(file, self.registration.scope).href; }

function meta() {
  return caches.open(META).then(function (c) {
    return c.match('state').then(function (r) { return r ? r.json() : {}; });
  });
}
function setMeta(state) {
  return caches.open(META).then(function (c) { return c.put('state', new Response(JSON.stringify(state))); });
}

/* All 21 from the network, never from the browser's own cache. Rejects when any is unreachable; resolves
   {bad: true} when any answer is not a 200. */
function download() {
  return Promise.all(FILES.map(function (file) {
    return fetch(urlOf(file), { cache: 'no-cache' }).then(function (r) {
      if (r.status !== 200) return { bad: true };
      return r.arrayBuffer().then(function (body) { return { file: file, body: body, type: r.headers.get('Content-Type') }; });
    });
  })).then(function (got) { return got.some(function (g) { return g.bad; }) ? { bad: true } : { got: got }; });
}

function same(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  var x = new Uint8Array(a), y = new Uint8Array(b);
  for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/* Saves a copy whole under its own name; it only counts once all 21 are in. */
function save(got) {
  var name = PREFIX + Date.now();
  return caches.open(name).then(function (c) {
    return Promise.all(got.map(function (g) {
      var headers = g.type ? { 'Content-Type': g.type } : {};
      return c.put(urlOf(g.file), new Response(g.body, { status: 200, headers: headers }));
    }));
  }).then(function () { return name; });
}

function drop(keep) {
  return caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) { return n.indexOf(PREFIX) === 0 && keep.indexOf(n) < 0; }).map(function (n) { return caches.delete(n); }));
  });
}

/* Compares what the network has with the current copy and, when any file's bytes differ, saves the next copy. */
function check() {
  if (checking) return checking;
  checking = download().then(function (result) {
    if (result.bad) return { state: 'failed' };
    return meta().then(function (m) {
      var against = m.next || m.current;
      var open = against ? caches.open(against) : Promise.resolve(null);
      return open.then(function (c) {
        return Promise.all(result.got.map(function (g) {
          return c ? c.match(urlOf(g.file)).then(function (r) { return r ? r.arrayBuffer() : null; }) : null;
        })).then(function (old) {
          var differs = result.got.some(function (g, i) { return !old[i] || !same(old[i], g.body); });
          if (!differs) return { state: 'same', ready: !!m.next };
          return save(result.got).then(function (name) {
            var now = Date.now();
            var state = m.current ? { current: m.current, previous: m.previous, savedAt: m.savedAt, next: name, nextAt: now } : { current: name, savedAt: now };
            return setMeta(state).then(function () { return drop([state.current, state.previous, state.next]); })
              .then(function () { return { state: 'saved', ready: !!state.next }; });
          });
        });
      });
    });
  }).catch(function () { return { state: 'offline' }; }).then(function (r) { checking = null; return r; });
  return checking;
}

self.addEventListener('install', function (event) {
  event.waitUntil(meta().then(function (m) {
    /* the first visit's copy is saved now; a later worker keeps the copy it finds */
    if (m.current) return;
    return check();
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

function fileFor(url) {
  if (url.origin !== self.location.origin) return null;
  if (url.pathname === ROOT) return 'index.html';
  if (url.pathname.indexOf(ROOT) !== 0) return null;
  var file = url.pathname.slice(ROOT.length);
  return FILES.indexOf(file) >= 0 ? file : null;
}

/* a newer saved copy becomes the current one here, at a page load, and no other time */
function promote() {
  return meta().then(function (m) {
    if (!m.next) return m;
    /* the one before stays until the next promotion, for a page that is still loading from it */
    var state = { current: m.next, previous: m.current, savedAt: m.nextAt };
    return setMeta(state).then(function () { return drop([state.current, state.previous]); }).then(function () { return state; });
  });
}

/* Only a page the worker served as index.html runs from the copy. tests.html loads some of the same
   scripts and must get them from the network, so it is judged by the page asking, not by the path. */
function fromApp(event) {
  if (pages.has(event.clientId)) return Promise.resolve(true);
  return self.clients.get(event.clientId).then(function (client) {
    if (!client) return false;
    var path = new URL(client.url).pathname;
    return path === ROOT || path === ROOT + 'index.html';
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var file = fileFor(new URL(req.url));
  if (!file) return;
  var navigation = req.mode === 'navigate';
  event.respondWith((navigation ? Promise.resolve(true) : fromApp(event)).then(function (app) {
    if (!app) return fetch(req);
    return (navigation ? promote() : meta()).then(function (m) {
      var name = navigation ? m.current : (pages.get(event.clientId) || m.current);
      if (!name) return fetch(req);
      if (navigation && event.resultingClientId) pages.set(event.resultingClientId, name);
      return caches.open(name).then(function (c) { return c.match(urlOf(file)); }).then(function (r) { return r || fetch(req); });
    });
  }));
});

/* A push always shows a notification: Safari withdraws permission from a site that receives one and shows
   nothing. The room server sends one only when the player is not looking, and the tag lets a newer alert
   replace an older one for the same room. */
self.addEventListener('push', function (event) {
  var data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data ? event.data.text() : '' }; }
  var code = typeof data.code === 'string' ? data.code : '';
  var show = self.registration.showNotification(data.title || 'Your turn', {
    body: data.body || '', tag: code || 'turn', renotify: true, data: { code: code },
    icon: urlOf('icons/icon-192.png'), badge: urlOf('icons/icon-192.png')
  });
  var badge = self.navigator && self.navigator.setAppBadge ? self.navigator.setAppBadge(1).catch(function () { /* no badge here */ }) : null;
  event.waitUntil(Promise.all([show, badge]));
});

/* A tap brings an open app page forward and tells it which room, else opens the app at that room. */
self.addEventListener('notificationclick', function (event) {
  var code = (event.notification.data && event.notification.data.code) || '';
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (all) {
    var page = all.filter(function (c) { return new URL(c.url).pathname === ROOT || new URL(c.url).pathname === ROOT + 'index.html'; })[0];
    if (page) {
      page.postMessage({ t: 'open-room', code: code });
      return page.focus();
    }
    return self.clients.openWindow(urlOf('./') + (code ? '#room=' + code : ''));
  }));
});

self.addEventListener('message', function (event) {
  var port = event.ports[0];
  if (!port) return;
  if (event.data === 'status') {
    event.waitUntil(meta().then(function (m) { port.postMessage({ ready: !!m.next, savedAt: m.savedAt || null, saved: !!m.current }); }));
  } else if (event.data === 'check') {
    event.waitUntil(check().then(function (r) { return meta().then(function (m) { r.ready = !!m.next; r.savedAt = m.savedAt || null; r.saved = !!m.current; port.postMessage(r); }); }));
  }
});
