/* Settings, chips and saved state. All money is integer cents. */
(function (PC) {
  'use strict';
  var KEY = 'pokercoach.';
  var SHARES = [5, 10, 20, 25, 20, 20];

  function defaults() {
    return {
      buyIn: 1000, smallBlind: 5, bigBlind: 10,
      chips: [
        { name: 'white', value: 5, color: '#f2f1ec' },
        { name: 'red', value: 10, color: '#c62828' },
        { name: 'blue', value: 25, color: '#1e5bb8' },
        { name: 'green', value: 50, color: '#2e7d32' },
        { name: 'black', value: 100, color: '#1b1b1b' }
      ],
      seats: 6, coach: 'quiz', showStyles: false, showFolded: true
    };
  }

  function money(cents) {
    return (cents < 0 ? '-' : '') + '$' + (Math.abs(cents) / 100).toFixed(2);
  }

  function sorted(chips) { return chips.slice().sort(function (a, b) { return a.value - b.value; }); }
  function unit(s) { return sorted(s.chips)[0].value; }

  /* Returns a message naming the first thing wrong, or '' when playable. */
  function problem(s) {
    if (!s || !Array.isArray(s.chips) || !s.chips.length) return 'Keep at least one chip.';
    if (s.chips.some(function (c) { return !(Number.isInteger(c.value) && c.value > 0) || !/^#[0-9a-f]{6}$/i.test(c.color); })) return 'Each chip needs a value above zero and a colour.';
    var u = unit(s);
    if (s.chips.some(function (c) { return c.value % u; })) return 'Every chip value must be a multiple of the smallest chip.';
    if (!Number.isInteger(s.buyIn) || s.buyIn < 100 || s.buyIn > 100000) return 'Buy-in must be from $1.00 to $1,000.00.';
    if (!(s.smallBlind > 0 && s.bigBlind >= s.smallBlind)) return 'The big blind must be at least the small blind.';
    if (s.smallBlind % u || s.bigBlind % u || s.buyIn % u) return 'Blinds and buy-in must be multiples of the smallest chip, ' + money(u) + '.';
    if (s.bigBlind * 10 > s.buyIn) return 'The buy-in must be at least 10 big blinds.';
    if (!(Number.isInteger(s.seats) && s.seats >= 2 && s.seats <= 9)) return 'Seats must be from 2 to 9.';
    return '';
  }

  /* The starting stack: shares by chip, smallest first, the largest chip taking any unused share. */
  function startingStack(amount, chips) {
    var list = sorted(chips), left = amount;
    var shares = list.map(function (c, i) { return SHARES[i] || 0; });
    if (list.length < SHARES.length) shares[list.length - 1] = 100 - shares.slice(0, -1).reduce(function (a, b) { return a + b; }, 0);
    var out = list.map(function (c, i) {
      var count = Math.floor(amount * shares[i] / 100 / c.value);
      left -= count * c.value;
      return { chip: c, count: count };
    });
    out[0].count += Math.floor(left / list[0].value);
    return out;
  }

  /* The chips in front of the player mid-session: the same mix, odd money in the fewest chips. */
  function rack(amount, chips) {
    var out = startingStack(amount, chips), list = sorted(chips);
    /* take the remainder back out of the smallest chip, then hand it over in the fewest chips */
    out[0].count = Math.floor(amount * SHARES[0] / 100 / list[0].value);
    var rest = out.reduce(function (left, x) { return left - x.count * x.chip.value; }, amount);
    breakdown(rest, chips).forEach(function (b) {
      out.filter(function (x) { return x.chip === b.chip; })[0].count += b.count;
    });
    return out;
  }

  /* Fewest chips for a bet or pot, largest first. */
  function breakdown(amount, chips) {
    var left = amount, out = [];
    sorted(chips).reverse().forEach(function (c) {
      var count = Math.floor(left / c.value);
      if (count) { out.push({ chip: c, count: count }); left -= count * c.value; }
    });
    return out;
  }

  function read(name, fallback) {
    try {
      var raw = window.localStorage.getItem(KEY + name);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function write(name, value) {
    try { window.localStorage.setItem(KEY + name, JSON.stringify(value)); } catch (e) { /* storage off: play on without saving */ }
  }

  function load() {
    var s = Object.assign(defaults(), read('settings', {}));
    return problem(s) ? defaults() : s;
  }

  /* The offline copy kept by sw.js. Only where a worker may run (https or localhost); from a file nothing
     here does anything, and rooms are not held back. */
  var copy = (function () {
    var ANSWER_WAIT = 8000; /* ms a check may take, the 20-file download included */
    var HIDDEN_MIN = 10 * 60 * 1000; /* back from this long hidden, look for a newer copy */
    var OFFLINE = 'Rooms need an internet connection. Solo play and lessons work offline.';
    var listeners = [];
    var c = { OFFLINE: OFFLINE, ready: false, savedAt: null, saved: false, controlled: false };
    var served = typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof location !== 'undefined' &&
      (location.protocol === 'https:' || (location.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)));
    c.supported = served;
    function changed() { listeners.forEach(function (fn) { fn(); }); }
    c.onChange = function (fn) { listeners.push(fn); };

    /* a worker that never answers (stopped, replaced, or failing) is a failed check, so nothing waits on it */
    function ask(word) {
      return new Promise(function (resolve) {
        var worker = navigator.serviceWorker.controller;
        if (!worker) return resolve(null);
        var channel = new MessageChannel();
        var timer = setTimeout(function () { resolve({ state: 'failed' }); }, ANSWER_WAIT);
        channel.port1.onmessage = function (ev) { clearTimeout(timer); resolve(ev.data); };
        worker.postMessage(word, [channel.port2]);
      });
    }
    function take(r) {
      if (!r) return r;
      var before = [c.ready, c.savedAt, c.saved].join();
      if ('ready' in r) { c.ready = !!r.ready; c.savedAt = r.savedAt || null; c.saved = !!r.saved; }
      if ([c.ready, c.savedAt, c.saved].join() !== before) changed();
      return r;
    }
    /* Looks for a newer copy; resolves {state: 'same'|'saved'|'failed'|'offline'|null, ready}. */
    c.check = function () {
      if (!c.supported || !navigator.onLine) return Promise.resolve(navigator.onLine === false && c.supported ? { state: 'offline' } : null);
      return ask('check').then(take);
    };
    /* Before a room connects: resolves 'reload' (a newer copy is waiting), 'offline' (no connection or a
       check that did not finish) or 'go'. */
    c.fresh = function () {
      if (!c.supported || !navigator.serviceWorker.controller) return Promise.resolve('go');
      return c.check().then(function (r) {
        if (c.ready) return 'reload';
        return r && (r.state === 'offline' || r.state === 'failed') ? 'offline' : 'go';
      });
    };
    c.when = function (d) {
      return d ? new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '';
    };
    var KEEP = 'pokercoach.resume';
    /* a reload into a newer copy lands back where the player was */
    c.reloadInto = function (where) {
      try { window.sessionStorage.setItem(KEEP, JSON.stringify(where)); } catch (e) { /* no storage: lands on Home */ }
      location.reload();
    };
    c.resumed = function () {
      try {
        var v = window.sessionStorage.getItem(KEEP);
        window.sessionStorage.removeItem(KEEP);
        return v ? JSON.parse(v) : null;
      } catch (e) { return null; }
    };

    if (served) {
      var hiddenAt = 0;
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).then(function () {
          return navigator.serviceWorker.ready;
        }).then(function () {
          /* a first visit has no controller until the worker claims the page */
          if (navigator.serviceWorker.controller) return;
          return new Promise(function (resolve) {
            navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
            setTimeout(resolve, 3000);
          });
        }).then(function () {
          ask('status').then(take);
          return c.check();
        }).catch(function () { /* the worker is refused: play on without a copy */ });
        /* installed to the Home Screen: ask for storage the system keeps */
        var installed = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
        if (installed && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () { /* refused: stays as it is */ });
      });
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) hiddenAt = Date.now();
        else if (hiddenAt && Date.now() - hiddenAt >= HIDDEN_MIN) { hiddenAt = 0; c.check(); }
      });
    }
    return c;
  })();

  PC.copy = copy;
  PC.settings = {
    defaults: defaults, load: load, save: function (s) { write('settings', s); }, problem: problem,
    money: money, sorted: sorted, unit: unit, startingStack: startingStack, rack: rack, breakdown: breakdown,
    loadStats: function () { return Object.assign({ hands: 0, moves: 0, good: 0, net: 0 }, read('stats', {})); },
    saveStats: function (s) { write('stats', s); },
    loadLessons: function () { return read('lessons', {}); },
    saveLessons: function (s) { write('lessons', s); },
    loadCharacter: function () { return read('character', null); },
    saveCharacter: function (s) { write('character', s); },
    /* At a friends' table where the host allows hints: whether this player shows the coach panel. */
    loadRoomCoach: function () { return read('roomCoach', true) !== false; },
    saveRoomCoach: function (shown) { write('roomCoach', !!shown); },
    /* Turn alerts: this browser's choice, and the room it last sat in (a tapped alert goes straight back to that seat). */
    loadAlerts: function () { return read('alerts', false) === true; },
    saveAlerts: function (on) { write('alerts', !!on); },
    loadSeat: function () { var code = read('seat', ''); return typeof code === 'string' ? code : ''; },
    saveSeat: function (code) { write('seat', code || ''); }
  };
})(window.PC = window.PC || {});
