/* Checks for the offline copy and the room connection that need no browser or server:

     node server/offline.mjs

   The copy's file list in sw.js must be exactly what index.html loads, and js/room.js's connect() must
   replace a dead socket when the page comes back (run here with stand-in sockets and clock). */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');
let failed = 0;
function check(name, fn) {
  try { fn(); console.log('PASS ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + e.message); }
}
function equal(actual, expected) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error('expected ' + b + ', got ' + a);
}

check('sw.js saves exactly the 21 files index.html loads', () => {
  const html = read('index.html');
  const loaded = ['index.html']
    .concat([...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]))
    .concat([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]));
  const css = [...read('styles.css').matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
  const sandbox = { self: { registration: { scope: 'http://x/' }, addEventListener() {} }, URL, Response, caches: {} };
  vm.createContext(sandbox);
  vm.runInContext(read('sw.js') + '\nthis.FILES = FILES;', sandbox);
  equal([...sandbox.FILES].sort(), [...loaded, ...css].sort());
  equal(sandbox.FILES.length, 21);
});

/* a page with a clock the check moves and sockets it can break */
function pageWith() {
  const sockets = [], timers = [];
  let now = 0;
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(m) { this.sent.push(m); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; this.onopen(); }
    drop(code) { this.readyState = 3; this.onclose && this.onclose({ code: code || 1006 }); }
  }
  /* the page's own listeners for an event run in the order they were added */
  const handlers = {};
  const add = (t, f) => (handlers[t] = (handlers[t] || []).concat(f));
  const listeners = new Proxy(handlers, { get: (h, t) => () => (h[t] || []).forEach((f) => f()) });
  const document = { hidden: false, addEventListener: add, removeEventListener() {} };
  const page = {
    WebSocket: Socket, document, setInterval: () => 0, clearInterval() {},
    setTimeout: (fn, ms) => { timers.push({ fn, at: now + ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
    crypto: globalThis.crypto
  };
  page.window = Object.assign(page, { addEventListener: add, removeEventListener() {} });
  vm.createContext(page);
  for (const name of ['cards', 'evaluator', 'engine', 'bots', 'deal', 'chibi', 'room']) vm.runInContext(read('js/' + name + '.js'), page);
  const advance = (ms) => {
    now += ms;
    for (const t of timers.filter((x) => x.fn && x.at <= now)) { const fn = t.fn; t.fn = null; fn(); }
  };
  return { PC: page.PC, sockets, listeners, advance, document };
}
function room() {
  const w = pageWith();
  const link = w.PC.room.connect({ code: 'K7QF2M', name: 'A', character: null, id: 'abc', on() {} });
  w.sockets[0].open();
  return Object.assign(w, { link });
}

check('coming back, a closed socket is replaced at once, not after the retry wait', () => {
  const w = room();
  w.sockets[0].drop();
  equal(w.sockets.length, 1);
  w.listeners.visibilitychange();
  equal(w.sockets.length, 2);
});
check('coming back, an open socket is sent a ping and kept when the pong comes in time', () => {
  const w = room();
  w.listeners.visibilitychange();
  equal(w.sockets[0].sent.filter((m) => m === 'ping'), ['ping']);
  w.advance(2900);
  w.sockets[0].onmessage({ data: 'pong' });
  w.advance(5000);
  equal(w.sockets.length, 1);
});
check('coming back, an open socket that answers no ping within 3 seconds is replaced once', () => {
  const w = room();
  w.listeners.online();
  w.advance(2999);
  equal(w.sockets.length, 1);
  w.advance(1);
  equal(w.sockets.length, 2);
  w.sockets[1].open();
  w.sockets[0].drop();
  w.advance(20000);
  equal(w.sockets.length, 2);
});
check('a page that is still hidden does not reconnect', () => {
  const w = room();
  w.sockets[0].drop();
  w.document.hidden = true;
  w.listeners.visibilitychange();
  equal(w.sockets.length, 1);
});
check('a closed room does not reconnect when the page comes back', () => {
  const w = room();
  w.link.close();
  w.listeners.visibilitychange();
  equal(w.sockets.length, 1);
});

check('coming back, a socket still connecting after 5 seconds is replaced once', () => {
  const w = pageWith();
  w.PC.room.connect({ code: 'K7QF2M', name: 'A', character: null, id: 'abc', on() {} });
  w.listeners.visibilitychange();
  w.advance(4999);
  equal(w.sockets.length, 1);
  w.advance(1);
  equal(w.sockets.length, 2);
  w.sockets[1].open();
  w.advance(20000);
  equal(w.sockets.length, 2);
});
check('the socket that coming back opens is also replaced when it hangs, and so is its replacement', () => {
  const w = room();
  w.sockets[0].drop();
  w.listeners.visibilitychange();
  equal(w.sockets.length, 2);
  w.advance(5000);
  equal(w.sockets.length, 3);
  w.advance(5000);
  equal(w.sockets.length, 4);
  w.sockets[3].open();
  w.advance(20000);
  equal(w.sockets.length, 4);
});
check('the page tells the room when it goes out of view and comes back', () => {
  const w = room();
  const looking = () => w.sockets[0].sent.map((m) => { try { return JSON.parse(m); } catch (e) { return null; } })
    .filter((m) => m && m.t === 'looking').map((m) => m.looking);
  equal(looking(), [true]);
  w.document.hidden = true;
  w.listeners.visibilitychange();
  w.document.hidden = false;
  w.listeners.visibilitychange();
  equal(looking(), [true, false, true]);
});

if (failed) { console.log(failed + ' failed'); process.exit(1); }
console.log('all passed');
