/* Friends' rooms. Dealer runs a room on the server; Client is a player's end of the connection.
   App to dealer: hello, sit, start, act, bytes, show, rebuy, remove, leave, and, for turn alerts:
     alerts   {sub: {endpoint, p256dh, auth}} turns this person's alerts on, {sub: null} turns them off;
              refused in a room with a clock. The subscription stays on the server and is never sent back.
     looking  {looking: bool} whether the page is in view; sent on every connection and visibilitychange.
     skip     {hand, n}, host only, no-clock rooms: plays an away player's turn (check when free, else fold).
   Dealer to app: table (public state), cards (your two only, with what opens them), error.
   For chat, which anyone in the room may use unless the host removed them (bots never chat):
     typing   {on: bool} app to dealer: the person is typing. The dealer passes {t: 'typing', seat, name, on}
              to everyone else (seat is -1 without a seat) and never saves it: dealer.scope is 'none'.
     say      {text} app to dealer: one line, cleaned and cut at 200 characters, at most 5 per 10 seconds.
              The dealer answers everyone with {t: 'chat', list: [{id, seat, name, character, text, at}]}.
     chat     dealer to app, on every hello too: the messages sent since this person first said hello.
   A room keeps the last 50 messages in io.chat, which the transport saves under its own key, apart from the
   table: after a message dealer.scope is 'none' (typing), 'chat' (say) or 'room' (anything else), and
   dealer.chatDirty says whether the chat changed too.
   A no-clock room never plays an away person's turn by itself; the dealer asks io.alert for at most one
   push per person per turn instead.
   The client emits check once a hand is over and it has matched every card it saw to its seal. */
(function (PC) {
  'use strict';
  var D = PC.deal;

  /* no 0, 1, I, L or O, which read alike */
  var ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  var CLOCKS = [30, 45, 60, 0]; /* seconds; 0 is no clock */
  var BOT_PAUSE = 700;    /* a bot's move takes this long */
  var GRACE = 5000;       /* in a room with a clock, or for a seat that is leaving, a dropped player has this long to come back before their turn is played */
  var BYTES_WAIT = 5000;  /* the longest a deal waits for a connected player's random bytes */
  var NEXT_HAND = 8000;   /* the review between two hands */
  var CLOSE_AFTER = 30 * 60 * 1000;
  var NO_CLOCK_CLOSE_AFTER = 24 * 60 * 60 * 1000; /* a slow game with no clock may run across a day */
  var REMIND_AFTER = 60 * 1000; /* away during your own turn: the alert goes out this long after */
  var CONNECT_WAIT = 5000; /* ms a new socket may stay connecting after the page comes back */
  var PONG_WAIT = 3000; /* ms a ping may go unanswered before the socket is called dead */
  var CHAT_KEEP = 50;      /* messages a room remembers */
  var CHAT_LENGTH = 200;   /* characters in a message */
  var CHAT_BURST = 5;      /* messages one person may send in CHAT_WINDOW */
  var CHAT_WINDOW = 10000;
  var TYPING_GAP = 1000;   /* the least time between two equal typing signals from one person */
  var ELSEWHERE = 4000;   /* the WebSocket close code for a seat opened on another connection */

  function newCode() {
    var out = '', limit = 256 - (256 % ALPHABET.length);
    while (out.length < 6) {
      var b = D.random(1)[0];
      if (b < limit) out += ALPHABET[b % ALPHABET.length];
    }
    return out;
  }
  function isCode(code) { return new RegExp('^[' + ALPHABET + ']{6}$').test(code); }
  function link(code, page) { return String(page).split('#')[0] + '#room=' + code; }
  function codeFromHash(hash) {
    var found = /^#room=([^&]*)$/.exec(String(hash));
    var code = found ? found[1].toUpperCase() : '';
    return isCode(code) ? code : '';
  }

  function cleanName(name) {
    return (typeof name === 'string' ? name : '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12) || 'Player';
  }

  /* The host's choices, fixed for the life of the room. Returns null when they cannot be played. */
  function cleanSettings(s) {
    if (!s || typeof s !== 'object') return null;
    var out = {
      seats: s.seats === undefined ? 6 : s.seats, buyIn: s.buyIn, smallBlind: s.smallBlind, bigBlind: s.bigBlind,
      unit: s.unit, clock: s.clock === undefined ? 45 : s.clock, hints: s.hints !== false, bots: s.bots === true
    };
    var whole = [out.seats, out.buyIn, out.smallBlind, out.bigBlind, out.unit].every(function (v) { return Number.isInteger(v) && v > 0; });
    if (!whole || out.seats < 2 || out.seats > 10 || CLOCKS.indexOf(out.clock) < 0) return null;
    if (out.buyIn < 100 || out.buyIn > 100000 || out.bigBlind < out.smallBlind || out.bigBlind * 10 > out.buyIn) return null;
    if (out.buyIn % out.unit || out.smallBlind % out.unit || out.bigBlind % out.unit) return null;
    return out;
  }

  /* ---------- dealer ---------- */

  var ERRORS = {
    'no-room': 'No room has that code.',
    'taken': 'That code is already in use.',
    'bad-hello': 'The app sent something the room cannot read.',
    'bad-settings': 'Those room settings cannot be played.',
    'room-full': 'The room is full.',
    'not-host': 'Only the host can do that.',
    'need-two': 'At least two players with chips are needed to start.',
    'bad-action': 'That move is not allowed now.',
    'removed': 'The host removed you from the table.',
    'no-alerts': 'Turn alerts are only for rooms with no clock.',
    'bad-alerts': 'That alert subscription cannot be used.',
    'slow-down': 'Wait a moment before the next message.',
    'no-chat': 'You can no longer chat in this room.'
  };

  /* Where a push may be posted: a page cannot make the server post anywhere else. extra is a list of
     host:port stand-ins (for tests), the only hosts that may be plain http. */
  function pushUrl(endpoint, extra) {
    var url;
    try { url = new URL(endpoint); } catch (e) { return null; }
    if (endpoint.length > 1000 || url.username || url.password) return null;
    if ((extra || []).indexOf(url.host) >= 0) return url;
    var h = url.hostname;
    var known = h === 'fcm.googleapis.com' || /\.push\.apple\.com$/.test(h) || h === 'web.push.apple.com' ||
      /\.push\.services\.mozilla\.com$/.test(h) || /\.notify\.windows\.com$/.test(h);
    return url.protocol === 'https:' && !url.port && known ? url : null;
  }
  /* A subscription as a browser gives it, or null. p256dh is 65 bytes and auth 16, in base64url. */
  function cleanSub(sub, extra) {
    if (!sub || typeof sub !== 'object' || typeof sub.endpoint !== 'string' || !pushUrl(sub.endpoint, extra)) return null;
    if (!/^[A-Za-z0-9_-]{87}$/.test(sub.p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(sub.auth)) return null;
    return { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth };
  }
  /* One line a person sent: control, line-break and direction-override characters removed, spaces trimmed,
     cut at CHAT_LENGTH whole characters so an emoji is never split. */
  function cleanText(text) {
    var one = (typeof text === 'string' ? text : '').replace(/[\r\n\u2028\u2029]+/g, ' ')
      .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
    return Array.from(one).slice(0, CHAT_LENGTH).join('').trim();
  }
  function amount(cents) {
    var text = (Math.abs(cents) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (cents < 0 ? '-$' : '$') + text;
  }

  /* state: null for a room nobody has made, or what an earlier Dealer left in .state; it is plain
     data, so a server can store it between messages.
     io: {send(id, message), bind(conn, id), reply(conn, message), now(), random(), closeAfter,
          vapid (the public key a page subscribes to), pushHosts (extra host:port stand-ins a subscription may name),
          alert(id, {sub, body, hand, ttl}) (send one web push; the dealer calls it at most once per person per turn),
          chat (the object the last dealer kept the messages in, saved under its own key; made when absent),
          memory (an object that outlives one dealer, for the throttle on typing signals)} */
  function Dealer(state, io) {
    this.state = state || null;
    this.io = io;
    /* the last messages; the transport hands the same object back each time and saves it after a message */
    this.chat = io.chat || { list: [], seq: 0, since: {}, said: {} };
    /* what the transport must save: 'room' (default), 'chat' (the messages only) or 'none' (nothing) */
    this.scope = 'room';
    /* the chat changed and must be saved even when the table did not */
    this.chatDirty = false;
    /* the last typing signal passed on for each person; typing is never saved, so a transport that remakes
       the dealer per message keeps this object (io.memory) alive */
    this.memory = io.memory || {};
  }

  Dealer.prototype.fail = function (id, code) { this.io.send(id, { t: 'error', code: code, message: ERRORS[code] }); };

  Dealer.prototype.seatOf = function (id) {
    for (var i = 0; i < this.state.seats.length; i++) {
      var seat = this.state.seats[i];
      if (seat && seat.id === id) return i;
    }
    return -1;
  };
  Dealer.prototype.online = function (id) { var p = this.state.people[id]; return !!p && p.online; };
  /* a hand is being shuffled or played */
  Dealer.prototype.running = function () { var h = this.state.hand; return !!h && h.phase !== 'over'; };
  Dealer.prototype.inHand = function (seat) { return this.running() && this.state.hand.seats.indexOf(seat) >= 0; };

  /* conn is the transport's own handle; conn.id is set once it has said hello. */
  Dealer.prototype.receive = function (conn, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') return this.hello(conn, m);
    var id = conn.id;
    if (!id || !this.state || !this.state.people[id]) return;
    var act = {
      sit: this.sit, start: this.start, act: this.act, bytes: this.bytes, show: this.show, rebuy: this.rebuy, remove: this.remove, leave: this.leave,
      alerts: this.alerts, looking: this.looking, skip: this.skip, typing: this.typing, say: this.say
    };
    if (Object.prototype.hasOwnProperty.call(act, m.t)) act[m.t].call(this, id, m);
  };

  Dealer.prototype.hello = function (conn, m) {
    var io = this.io;
    function refuse(code) { io.reply(conn, { t: 'error', code: code, message: ERRORS[code] }); }
    if (typeof m.id !== 'string' || !/^[0-9a-f]{32}$/.test(m.id) || (conn.id && conn.id !== m.id)) return refuse('bad-hello');
    var s = this.state;
    if (m.create !== undefined && s && s.hostId !== m.id) return refuse('taken');
    if (!s) {
      if (m.create === undefined) return refuse('no-room');
      var settings = cleanSettings(m.create);
      if (!settings) return refuse('bad-settings');
      s = this.state = {
        settings: settings, hostId: m.id, started: false, handNo: 0, people: {}, seats: new Array(settings.seats).fill(null),
        button: -1, hand: null, next: null, closeAt: null
      };
    }
    var known = !!s.people[m.id];
    if (!known && this.roomFor() < 0) return refuse('room-full');
    var before = s.people[m.id] || {};
    /* alerts stay on across a reconnect; the page says right after hello whether it is in view */
    s.people[m.id] = { name: cleanName(m.name), character: PC.chibi.clean(m.character), online: true, offlineAt: null, looking: true, awayAt: null, push: before.push, alertedFor: before.alertedFor };
    s.closeAt = null;
    if (!this.chat.since[m.id]) { this.chat.since[m.id] = this.chat.seq + 1; this.chatDirty = true; }
    var seat = this.seatOf(m.id);
    if (seat >= 0) { s.seats[seat].name = s.people[m.id].name; s.seats[seat].character = s.people[m.id].character; }
    this.io.bind(conn, m.id);
    this.publish();
    this.io.send(m.id, { t: 'chat', list: this.chatFor(m.id) });
    this.sendCards(m.id);
    this.schedule();
  };

  /* The seat a newcomer would take: an empty one, else one a bot holds. -1 when the room is full. */
  Dealer.prototype.roomFor = function (wanted) {
    var seats = this.state.seats;
    function empty(i) { return seats[i] === null; }
    function bot(i) { return !!seats[i] && !!seats[i].bot && !seats[i].pending; }
    if (Number.isInteger(wanted) && wanted >= 0 && wanted < seats.length && (empty(wanted) || bot(wanted))) return wanted;
    for (var i = 0; i < seats.length; i++) if (empty(i)) return i;
    for (var j = 0; j < seats.length; j++) if (bot(j)) return j;
    return -1;
  };

  Dealer.prototype.occupant = function (id) {
    var p = this.state.people[id];
    return { id: id, bot: false, name: p.name, character: p.character, stack: this.state.settings.buyIn };
  };

  Dealer.prototype.sit = function (id, m) {
    var s = this.state, mine = this.seatOf(id);
    if (mine >= 0) {
      /* someone who left can change their mind; someone the host removed cannot undo it */
      if (s.seats[mine].leaving === 'left') delete s.seats[mine].leaving;
      return this.publish();
    }
    if (s.seats.some(function (seat) { return seat && seat.pending === id; })) return this.publish();
    var at = this.roomFor(m.seat);
    if (at < 0) return this.fail(id, 'room-full');
    if (s.removed) delete s.removed[id];
    /* a bot in the running hand plays it out first */
    if (s.seats[at] && this.inHand(at)) s.seats[at].pending = id;
    else s.seats[at] = this.occupant(id);
    this.publish();
    this.schedule();
  };

  Dealer.prototype.fillBots = function () {
    var s = this.state, names = PC.bots.NAMES.concat('Ivy'), styles = PC.bots.ORDER;
    /* a friend comes first: that also leaves at most nine seats for the nine bot names */
    if (!s.seats.some(function (seat) { return seat && !seat.bot; })) return;
    for (var i = 0; i < s.seats.length; i++) {
      if (s.seats[i]) continue;
      var used = s.seats.map(function (seat) { return seat && seat.bot ? seat.name : ''; });
      var n = 0;
      while (used.indexOf(names[n]) >= 0) n++;
      var style = styles[Math.floor(this.io.random() * styles.length)];
      s.seats[i] = { id: null, bot: style, name: names[n], character: PC.chibi.BOTS[n], stack: s.settings.buyIn };
    }
  };

  /* Seats that would be dealt in now. */
  Dealer.prototype.ready = function () {
    var s = this.state;
    return s.seats.map(function (seat, i) { return seat && seat.stack > 0 ? i : -1; }).filter(function (i) { return i >= 0; });
  };
  Dealer.prototype.canDeal = function () {
    var s = this.state, self = this, ready = this.ready();
    /* bots alone never play on: someone has to be there to watch */
    return ready.length >= 2 && ready.some(function (i) { return !s.seats[i].bot && self.online(s.seats[i].id); });
  };

  /* Sets the clock for the next hand whenever one is owed. */
  Dealer.prototype.schedule = function () {
    var s = this.state;
    if (!s.started || this.running() || s.next !== null) return;
    if (s.settings.bots) this.fillBots();
    s.seats.forEach(function (seat) { if (seat && seat.bot && seat.stack <= 0) seat.stack = s.settings.buyIn; });
    if (this.canDeal()) s.next = this.io.now() + NEXT_HAND;
  };

  Dealer.prototype.start = function (id) {
    var s = this.state;
    if (id !== s.hostId) return this.fail(id, 'not-host');
    if (this.running()) return;
    if (s.settings.bots) this.fillBots();
    s.seats.forEach(function (seat) { if (seat && seat.bot && seat.stack <= 0) seat.stack = s.settings.buyIn; });
    if (!this.canDeal()) return this.fail(id, 'need-two');
    s.started = true;
    this.shuffle();
  };

  /* Seals a deck, then waits for the players' bytes. */
  Dealer.prototype.shuffle = function () {
    var s = this.state;
    s.next = null;
    if (s.settings.bots) this.fillBots();
    s.seats.forEach(function (seat) { if (seat && seat.bot && seat.stack <= 0) seat.stack = s.settings.buyIn; });
    if (!this.canDeal()) return this.publish();
    var secret = D.random(32), seals = D.seals(secret);
    var seats = this.ready();
    /* who was dealt in is kept by id: a seat can change hands before the next deal */
    s.hand = {
      no: ++s.handNo, phase: 'shuffle', seats: seats, ids: seats.map(function (i) { return s.seats[i].id; }), secret: D.hex(secret), seals: seals, fingerprint: D.fingerprint(seals),
      bytes: {}, due: this.io.now() + BYTES_WAIT, table: null, button: null, order: null, showed: []
    };
    this.publish();
  };

  Dealer.prototype.bytes = function (id, m) {
    var h = this.state.hand, seat = this.seatOf(id), self = this, s = this.state;
    if (!h || h.phase !== 'shuffle' || m.hand !== h.no || h.seats.indexOf(seat) < 0 || !D.unhex(m.bytes, 16)) return;
    h.bytes[seat] = m.bytes;
    var waiting = h.seats.some(function (i) { return !s.seats[i].bot && self.online(s.seats[i].id) && !h.bytes[i]; });
    if (!waiting) this.deal();
  };

  Dealer.prototype.options = function () {
    var set = this.state.settings;
    return { smallBlind: set.smallBlind, bigBlind: set.bigBlind, unit: set.unit };
  };
  /* The engine's Table, from the plain data kept in the state. */
  Dealer.prototype.table = function () {
    return Object.assign(Object.create(PC.engine.Table.prototype), this.state.hand.table);
  };
  Dealer.prototype.keep = function (table) {
    var data = Object.assign({}, table);
    delete data.rand;
    this.state.hand.table = data;
  };

  Dealer.prototype.deal = function () {
    var s = this.state, h = s.hand;
    var players = h.seats.map(function (i) { return { name: s.seats[i].name, style: s.seats[i].bot || undefined, stack: s.seats[i].stack }; });
    var options = this.options();
    /* the button moves to the first dealt seat after the last one, though players come and go */
    var before = h.seats.filter(function (seat) { return seat <= s.button; }).length - 1;
    options.button = before < 0 ? players.length - 1 : before;
    var table = new PC.engine.Table(players, options);
    var sealed = D.deck(D.unhex(h.secret, 32));
    h.order = D.arrange(h.seals, D.inSeatOrder(h.bytes));
    table.startHand({ deck: h.order.map(function (at) { return sealed[at]; }) });
    s.button = h.button = h.seats[table.button];
    h.phase = 'play';
    h.due = null;
    this.keep(table);
    /* cards go first: blinds that put everyone all-in end the hand at once, and it is checked then */
    var self = this;
    h.ids.forEach(function (id) { if (id) self.sendCards(id); });
    this.turn(table);
    if (h.phase === 'play') this.publish();
  };

  Dealer.prototype.sendCards = function (id) {
    var h = this.state.hand;
    if (!h || h.phase === 'shuffle' || !this.online(id)) return;
    var at = h.ids.indexOf(id);
    if (at >= 0) this.io.send(id, { t: 'cards', hand: h.no, seat: h.seats[at], cards: h.table.players[at].hole, salts: this.holeSalts(at) });
  };

  /* What opens the card at a place in this hand's deck. */
  Dealer.prototype.salt = function (place) {
    var h = this.state.hand;
    return D.salt(D.unhex(h.secret, 32), h.order[place]);
  };
  Dealer.prototype.holeSalts = function (player) {
    var h = this.state.hand, self = this;
    return D.holePlaces(player, h.table.button, h.seats.length).map(function (place) { return self.salt(place); });
  };

  /* After the hand, a player may open their own two cards to everyone: folded ones, or ones that won
     without a showdown. */
  Dealer.prototype.show = function (id, m) {
    var h = this.state.hand;
    if (!h || h.phase !== 'over' || m.hand !== h.no) return;
    var at = h.ids.indexOf(id);
    /* only while still in that seat: the cards are listed under it */
    if (at < 0 || this.seatOf(id) !== h.seats[at] || h.showed.indexOf(at) >= 0) return;
    h.showed.push(at);
    this.publish();
  };

  /* Starts the clocks for whoever is to act, or ends the hand. */
  Dealer.prototype.turn = function (table) {
    if (table.over) return this.finish(table);
    var h = this.state.hand, clock = this.state.settings.clock;
    h.turnAt = this.io.now();
    h.actAt = this.io.now() + BOT_PAUSE;
    h.clockAt = clock ? this.io.now() + clock * 1000 : null;
  };

  /* When the dealer moves for the player to act; null while it only waits for them. */
  Dealer.prototype.moveAt = function () {
    var s = this.state, h = s.hand, seat = s.seats[h.seats[h.table.toAct]];
    /* someone the host removed plays the hand out: a removal must not fold it for them */
    if (seat.bot || seat.leaving === 'left') return h.actAt;
    var person = s.people[seat.id];
    if (person && person.online) return h.clockAt;
    /* no clock: nothing is played for an away player; the host may play their turn (skip). A seat the host
       removed still plays out after the grace, so a removal cannot stall the table. */
    if (!s.settings.clock && !seat.leaving) return null;
    var away = Math.max(h.actAt, (person ? person.offlineAt : 0) + GRACE);
    return h.clockAt ? Math.min(away, h.clockAt) : away;
  };

  Dealer.prototype.move = function (table, action) {
    table.act(action);
    this.keep(table);
    this.turn(table);
    if (this.state.hand.phase === 'play') this.publish();
  };

  Dealer.prototype.act = function (id, m) {
    var h = this.state.hand;
    if (!h || h.phase !== 'play' || m.hand !== h.no) return;
    var table = this.table(), a = m.action || {};
    /* n is the number of moves the sender had seen, so a late or repeated move is not applied to a later turn */
    if (this.state.seats[h.seats[table.toAct]].id !== id || m.n !== table.log.length) return this.fail(id, 'bad-action');
    if (['fold', 'check', 'call', 'raise', 'bet'].indexOf(a.type) < 0) return this.fail(id, 'bad-action');
    var aggressive = a.type === 'raise' || a.type === 'bet';
    if (aggressive && !Number.isFinite(a.to)) return this.fail(id, 'bad-action');
    var legal = table.legal();
    if ((aggressive && !legal.canRaise) || (a.type === 'check' && !legal.canCheck)) return this.fail(id, 'bad-action');
    this.move(table, { type: a.type, to: a.to });
  };

  Dealer.prototype.finish = function (table) {
    var s = this.state, h = s.hand;
    h.phase = 'over';
    h.actAt = h.clockAt = null;
    h.seats.forEach(function (i, at) { s.seats[i].stack = table.players[at].stack; });
    this.publish();
    var self = this, changed = false;
    s.seats.forEach(function (seat, i) {
      if (seat && (seat.leaving || seat.pending)) { self.vacate(i); changed = true; }
    });
    if (changed) this.publish();
    this.schedule();
  };

  /* Empties a seat between hands, or hands it to the person waiting for a bot's place. */
  Dealer.prototype.vacate = function (i) {
    var s = this.state, next = s.seats[i].pending;
    s.seats[i] = next && s.people[next] ? this.occupant(next) : null;
  };

  /* why: 'left' or 'removed'. In a running hand the seat is emptied once the hand is over. */
  Dealer.prototype.unseat = function (i, why) {
    if (this.inHand(i)) this.state.seats[i].leaving = why;
    else this.vacate(i);
    this.publish();
  };

  Dealer.prototype.remove = function (id, m) {
    var s = this.state;
    if (id !== s.hostId) return this.fail(id, 'not-host');
    var seat = Number.isInteger(m.seat) && s.seats[m.seat];
    if (!seat || seat.id === id) return;
    if (seat.id) {
      this.fail(seat.id, 'removed');
      (s.removed = s.removed || {})[seat.id] = true;
    }
    this.unseat(m.seat, 'removed');
    this.schedule();
  };

  Dealer.prototype.leave = function (id) {
    var s = this.state, seat = this.seatOf(id);
    s.seats.forEach(function (x) { if (x && x.pending === id) delete x.pending; });
    if (seat >= 0) this.unseat(seat, 'left');
    if (id === s.hostId) {
      var heir = s.seats.filter(function (x) { return x && x.id && x.id !== id && !x.leaving; })[0];
      if (heir) { s.hostId = heir.id; this.publish(); }
    }
    this.schedule();
  };

  Dealer.prototype.rebuy = function (id) {
    var seat = this.seatOf(id);
    if (seat < 0 || this.inHand(seat) || this.state.seats[seat].stack > 0) return;
    this.state.seats[seat].stack = this.state.settings.buyIn;
    this.publish();
    this.schedule();
  };

  /* The transport calls this once a player has no connection left. */
  Dealer.prototype.disconnect = function (id) {
    var s = this.state;
    if (!s || !s.people[id] || !s.people[id].online) return;
    s.people[id].online = false;
    s.people[id].offlineAt = this.io.now();
    this.track(id);
    /* someone who never took a seat leaves nothing behind */
    if (this.seatOf(id) < 0 && id !== s.hostId && !s.seats.some(function (x) { return x && x.pending === id; })) delete s.people[id];
    if (!Object.keys(s.people).some(function (p) { return s.people[p].online; })) {
      s.closeAt = this.io.now() + this.closeDelay();
      s.next = null;
    }
    this.publish();
  };

  /* The earliest time alarm() has work to do, or null. */
  Dealer.prototype.nextAlarm = function () {
    var s = this.state;
    if (!s) return null;
    var times = [s.closeAt, s.next];
    var owed = this.owed();
    if (owed) times.push(owed.at);
    if (s.hand && s.hand.phase === 'shuffle') times.push(s.hand.due);
    if (s.hand && s.hand.phase === 'play') times.push(this.moveAt());
    times = times.filter(function (t) { return t !== null; });
    return times.length ? Math.min.apply(null, times) : null;
  };

  /* Does whatever is due. Returns 'close' when the room is over and nothing of it should be kept. */
  Dealer.prototype.alarm = function () {
    var s = this.state, now = this.io.now();
    if (!s) return '';
    if (s.closeAt !== null && s.closeAt <= now) { this.state = null; return 'close'; }
    if (s.hand && s.hand.phase === 'shuffle' && s.hand.due <= now) this.deal();
    else if (s.hand && s.hand.phase === 'play') {
      var at = this.moveAt();
      if (at !== null && at <= now) {
        var table = this.table(), seat = s.seats[s.hand.seats[table.toAct]];
        /* a bot plays its style; a player out of time or away checks when free and otherwise folds */
        this.move(table, seat.bot ? PC.bots.decide(table, this.io.random) : { type: table.legal().canCheck ? 'check' : 'fold' });
      }
    } else if (s.next !== null && s.next <= now) this.shuffle();
    this.alert();
    return '';
  };

  /* ---------- turn alerts (rooms with no clock) ---------- */

  Dealer.prototype.closeDelay = function () {
    return this.io.closeAfter || (this.state.settings.clock ? CLOSE_AFTER : NO_CLOCK_CLOSE_AFTER);
  };

  /* A person is away when they have no connection or their page is not in view. */
  Dealer.prototype.track = function (id) {
    var p = this.state.people[id];
    if (!p) return;
    var away = !p.online || p.looking === false;
    if (!away) p.awayAt = null;
    else if (p.awayAt === null || p.awayAt === undefined) p.awayAt = this.io.now();
  };

  Dealer.prototype.alerts = function (id, m) {
    var s = this.state, p = s.people[id];
    if (s.settings.clock) return this.fail(id, 'no-alerts');
    if (this.seatOf(id) < 0) return;
    if (m.sub === null) delete p.push;
    else {
      var sub = cleanSub(m.sub, this.io.pushHosts);
      if (!sub) return this.fail(id, 'bad-alerts');
      p.push = sub;
    }
    this.publish();
  };

  /* ---------- chat ---------- */

  /* What this person may read: messages sent since they first said hello. */
  Dealer.prototype.chatFor = function (id) {
    var from = this.chat.since[id] || this.chat.seq + 1;
    return this.chat.list.filter(function (e) { return e.id >= from; });
  };

  /* Anyone in the room, except someone the host removed and who has not sat down since. */
  Dealer.prototype.mayChat = function (id) {
    var s = this.state, at = this.seatOf(id);
    if (!s.people[id] || (s.removed && s.removed[id])) return false;
    return at < 0 || s.seats[at].leaving !== 'removed';
  };

  Dealer.prototype.typing = function (id, m) {
    var self = this, s = this.state, now = this.io.now(), on = m.on === true;
    this.scope = 'none';
    if (!this.mayChat(id)) return;
    var last = this.memory[id];
    if (last && last.on === on && now - last.at < TYPING_GAP) return;
    this.memory[id] = { on: on, at: now };
    var out = { t: 'typing', seat: this.seatOf(id), name: s.people[id].name, on: on };
    this.each(function (other) { if (other !== id) self.io.send(other, out); });
  };

  Dealer.prototype.say = function (id, m) {
    var s = this.state, chat = this.chat, now = this.io.now(), self = this;
    this.scope = 'chat';
    if (!this.mayChat(id)) return this.fail(id, 'no-chat');
    var text = cleanText(m.text);
    if (!text) return;
    var recent = (chat.said[id] || []).filter(function (at) { return now - at < CHAT_WINDOW; });
    if (recent.length >= CHAT_BURST) return this.fail(id, 'slow-down');
    recent.push(now);
    chat.said[id] = recent;
    var p = s.people[id], at = this.seatOf(id);
    var entry = { id: ++chat.seq, seat: at, name: p.name, character: p.character, text: text, at: now };
    this.chatDirty = true;
    chat.list.push(entry);
    if (chat.list.length > CHAT_KEEP) chat.list.splice(0, chat.list.length - CHAT_KEEP);
    this.each(function (other) { self.io.send(other, { t: 'chat', list: [entry] }); });
  };

  /* Called with true or false whenever the page comes into or goes out of view. */
  Dealer.prototype.looking = function (id, m) {
    var p = this.state.people[id];
    p.looking = m.looking !== false;
    this.track(id);
    this.publish();
  };

  /* The host plays an away person's turn: a check when it is free, otherwise a fold. */
  Dealer.prototype.skip = function (id, m) {
    var s = this.state, h = s.hand;
    if (id !== s.hostId) return this.fail(id, 'not-host');
    if (s.settings.clock || !h || h.phase !== 'play' || m.hand !== h.no) return;
    var table = this.table(), seat = s.seats[h.seats[table.toAct]];
    if (m.n !== table.log.length || !seat || seat.bot || seat.id === id) return;
    var p = s.people[seat.id];
    if (p && p.online && p.looking !== false) return;
    this.move(table, { type: table.legal().canCheck ? 'check' : 'fold' });
  };

  /* The alert the person to act is owed and when it goes out, or null. At most one per person per turn.
     Sent at once when the turn reaches someone who is away; sent REMIND_AFTER after they go away during
     their own turn, which also covers a phone that paused before its "not looking" message got out. */
  Dealer.prototype.owed = function () {
    var s = this.state, h = s && s.hand;
    if (!h || h.phase !== 'play' || s.settings.clock) return null;
    var seat = s.seats[h.seats[h.table.toAct]];
    if (!seat || seat.bot || !seat.id || seat.leaving) return null;
    var p = s.people[seat.id], key = h.no + ':' + h.table.log.length;
    if (!p || !p.push || p.alertedFor === key || p.awayAt === null || p.awayAt === undefined) return null;
    return { id: seat.id, person: p, key: key, at: p.awayAt <= h.turnAt ? h.turnAt : p.awayAt + REMIND_AFTER };
  };

  /* What the alert says: the last move and the pot. Never any cards. */
  Dealer.prototype.alertText = function (id) {
    var s = this.state, h = s.hand, t = h.table, last = t.log[t.log.length - 1];
    var pot = t.players.reduce(function (sum, p) { return sum + p.committed; }, 0);
    if (!last) {
      var mine = h.ids.indexOf(id), role = mine === t.bbSeat ? 'in the big blind' : mine === t.sbSeat ? 'in the small blind' : 'first to act';
      return 'New hand · you\'re ' + role;
    }
    var who = t.players[last.seat].name;
    var move = last.type === 'bet' || last.type === 'raise' ? (last.type === 'bet' ? 'bet ' : 'raised to ') + amount(last.to)
      : last.type === 'call' ? 'called' : last.type === 'check' ? 'checked' : 'folded';
    return who + ' ' + move + ' · pot ' + amount(pot);
  };

  /* Sends the alert that is due, once. */
  Dealer.prototype.alert = function () {
    var owed = this.owed();
    if (!owed || owed.at > this.io.now()) return;
    owed.person.alertedFor = owed.key;
    if (!this.io.alert) return;
    this.io.alert(owed.id, {
      sub: owed.person.push, body: this.alertText(owed.id), hand: this.state.hand.no,
      ttl: Math.min(Math.floor(this.closeDelay() / 1000), 24 * 60 * 60)
    });
  };

  /* The push service said the subscription is gone. */
  Dealer.prototype.forgetPush = function (id, endpoint) {
    var p = this.state && this.state.people[id];
    if (p && p.push && p.push.endpoint === endpoint) { delete p.push; this.publish(); }
  };

  Dealer.prototype.each = function (fn) {
    var people = this.state.people;
    Object.keys(people).forEach(function (id) { if (people[id].online) fn(id); });
  };

  /* What everyone may see. No player's browser id is in it, and no card before a showdown. */
  Dealer.prototype.view = function (id) {
    var s = this.state, self = this, h = s.hand;
    var view = {
      t: 'table', started: s.started, settings: s.settings,
      you: { seat: this.seatOf(id), host: id === s.hostId, alerts: !!(s.people[id] && s.people[id].push) },
      host: this.seatOf(s.hostId),
      seats: s.seats.map(function (seat) {
        return seat && {
          name: seat.name, character: seat.character, bot: !!seat.bot, stack: seat.stack,
          online: !!seat.bot || self.online(seat.id), leaving: !!seat.leaving, alerted: self.alerted(seat), away: !seat.bot && !self.here(seat.id)
        };
      }),
      hand: null
    };
    if (!s.settings.clock && this.io.vapid) view.push = { key: this.io.vapid };
    if (!h) return view;
    var hand = view.hand = { no: h.no, phase: h.phase, fingerprint: h.fingerprint, seals: h.seals, seats: h.seats };
    var table = h.table;
    /* whoever reconnects during the shuffle still learns whose bytes are already in */
    if (h.phase === 'shuffle') hand.gave = Object.keys(h.bytes).map(Number);
    if (!table) return view;
    function seatAt(index) { return h.seats[index]; }
    hand.button = h.button;
    hand.sb = seatAt(table.sbSeat);
    hand.bb = seatAt(table.bbSeat);
    hand.board = table.board;
    hand.street = table.street;
    hand.pot = table.players.reduce(function (sum, p) { return sum + p.committed; }, 0);
    hand.players = {};
    table.players.forEach(function (p, i) {
      hand.players[seatAt(i)] = { stack: p.stack, bet: p.bet, folded: p.folded, allIn: p.allIn, won: p.won };
    });
    hand.log = table.log.map(function (e) { return Object.assign({}, e, { seat: seatAt(e.seat) }); });
    hand.bytes = h.bytes;
    hand.boardSalts = table.board.map(function (card, i) { return self.salt(2 * h.seats.length + i); });
    hand.shown = {};
    hand.shownSalts = {};
    if (h.phase === 'over') {
      table.players.forEach(function (p, i) {
        if (!(table.result.showdown && !p.folded) && h.showed.indexOf(i) < 0) return;
        hand.shown[seatAt(i)] = p.hole;
        hand.shownSalts[seatAt(i)] = self.holeSalts(i);
      });
    }
    hand.toAct = -1;
    if (h.phase === 'play') {
      var live = this.table();
      hand.toAct = seatAt(table.toAct);
      hand.legal = live.legal();
      /* time left, not a time of day: a player's clock may be wrong */
      hand.left = h.clockAt === null ? null : Math.max(0, h.clockAt - this.io.now());
    }
    return view;
  };

  /* connected and in view */
  Dealer.prototype.here = function (id) { var p = this.state.people[id]; return !!p && p.online && p.looking !== false; };

  /* An alert went out for this seat's turn that is still under way. */
  Dealer.prototype.alerted = function (seat) {
    var s = this.state, h = s.hand, p = seat.id && s.people[seat.id];
    if (!p || !h || h.phase !== 'play' || !p.alertedFor) return false;
    return p.alertedFor === h.no + ':' + h.table.log.length && s.seats[h.seats[h.table.toAct]] === seat;
  };

  Dealer.prototype.publish = function () {
    var self = this;
    this.each(function (id) { self.io.send(id, self.view(id)); });
    this.alert();
  };

  /* ---------- client ---------- */

  /* options: {id, name, character, create (settings, when hosting), send(message), on(event)}.
     Call open() on each new connection and receive() for each message. Every dealer message is passed
     to on() as it is, and once a hand is over, and again when the cards shown change, so is
     {t: 'check', hand, ok, text, why}. */
  function Client(options) {
    this.options = options;
    this.create = options.create;
    this.table = null;
    this.hands = {};
  }

  Client.prototype.open = function () {
    var o = this.options;
    this.table = null;
    this.options.send({ t: 'hello', id: o.id, name: o.name, character: o.character, create: this.create });
    /* a reconnect does not take a seat again after the host removed this player */
    if (!this.removed) this.options.send({ t: 'sit' });
    this.options.send({ t: 'looking', looking: typeof document === 'undefined' || !document.hidden });
  };

  Client.prototype.receive = function (m) {
    if (m.t === 'table') this.seeTable(m);
    else if (m.t === 'cards') this.hand(m.hand).mine = { seat: m.seat, cards: m.cards, salts: m.salts };
    else if (m.t === 'error' && m.code === 'removed') this.removed = true;
    this.options.on(m);
    if (m.t === 'table' && m.hand && m.hand.phase === 'over') this.check(m.hand.no);
  };

  Client.prototype.hand = function (no) {
    var self = this;
    Object.keys(this.hands).forEach(function (k) { if (Number(k) < no - 2) delete self.hands[k]; });
    return this.hands[no] || (this.hands[no] = {});
  };

  Client.prototype.seeTable = function (m) {
    var h = m.hand, earlier = this.table;
    this.table = m;
    /* the room exists now: a reconnect joins it rather than making it again */
    this.create = undefined;
    if (!h) return;
    var seen = this.hand(h.no);
    /* what was first shown is what the hand is checked against */
    if (!seen.seals) {
      seen.seals = h.seals;
      seen.seats = h.seats;
      /* connected before this hand, yet first told of it once dealt: the dealer skipped the seals */
      seen.skipped = h.phase !== 'shuffle' && !!earlier && (!earlier.hand || earlier.hand.no < h.no) && h.seats.indexOf(m.you.seat) >= 0;
    }
    /* someone who joins once a hand is over saw nothing to check */
    if (h.phase !== 'over') seen.live = true;
    if (h.phase === 'shuffle') {
      /* The seats whose bytes may count: players seen connected while the shuffle ran. Bytes already in count
         only on the first look, before this app has sent its own. */
      var first = !seen.from;
      seen.from = seen.from || [];
      h.seats.forEach(function (i) {
        var seat = m.seats[i];
        if (seat && !seat.bot && (seat.online || (first && h.gave.indexOf(i) >= 0)) && seen.from.indexOf(i) < 0) seen.from.push(i);
      });
      if (h.seats.indexOf(m.you.seat) < 0) return;
      seen.seat = m.you.seat;
      seen.sent = seen.sent || D.hex(D.random(16));
      this.options.send({ t: 'bytes', hand: h.no, bytes: seen.sent });
      return;
    }
    seen.button = seen.button === undefined ? h.button : seen.button;
    /* the bytes and each board card stay as first shown, so a dealer cannot swap them once it knows more */
    if (seen.bytes === undefined) seen.bytes = h.bytes || null;
    seen.board = pinned(seen.board, h.board);
    seen.boardSalts = pinned(seen.boardSalts, h.boardSalts);
    seen.shown = h.shown;
    seen.shownSalts = h.shownSalts;
  };

  /* The list kept so far with what has been added to it; null for good once a dealer leaves it out. */
  function pinned(kept, now) {
    if (kept === null || !Array.isArray(now)) return null;
    return (kept || []).concat(now.slice((kept || []).length));
  }

  Client.prototype.check = function (no) {
    var seen = this.hands[no], shown = JSON.stringify([seen.shown, seen.shownSalts]);
    if (!seen.live || seen.checked === shown) return;
    seen.checked = shown;
    var why = seen.skipped ? 'the seals were not shown before the deal' : D.verify(seen);
    this.options.on({ t: 'check', hand: no, ok: !why, text: why ? 'Deck check: does not match' : 'Deck check: matches', why: why });
  };

  /* The browser's id in rooms: whoever holds it holds the seat, so it is never shown to others. */
  function browserId() {
    var id = null;
    try { id = window.localStorage.getItem('pokercoach.browser'); } catch (e) { /* storage off: a new id each visit */ }
    if (!/^[0-9a-f]{32}$/.test(id)) {
      id = D.hex(D.random(16));
      try { window.localStorage.setItem('pokercoach.browser', id); } catch (e) { /* storage off */ }
    }
    return id;
  }

  /* Opens the WebSocket to a room and keeps it open. options are Client's without send, plus
     {code (empty to host a new room), server, id}. Returns {code, client, send, close}. */
  function connect(options) {
    var server = options.server || PC.room.SERVER;
    var room = { code: options.code || newCode() }, socket = null, ping = null, delay = 1000, done = false;
    var retry = null, pong = null, stuck = null;
    var client = room.client = new Client(Object.assign({}, options, {
      id: options.id || browserId(),
      send: function (m) { room.send(m); },
      on: function (m) {
        if (m.t === 'error' && m.code === 'taken' && !options.code) { room.code = newCode(); socket.close(); delay = 0; return; }
        if (m.t === 'error' && ['no-room', 'room-full', 'bad-settings', 'bad-hello', 'taken'].indexOf(m.code) >= 0) finish();
        if (options.on) options.on(m);
      }
    }));
    function finish() {
      done = true;
      clearInterval(ping);
      clearTimeout(pong);
      clearTimeout(stuck);
      clearTimeout(retry);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('visibilitychange', look);
        window.removeEventListener('online', wake);
      }
      socket.close();
    }
    function open(watched) {
      clearTimeout(retry);
      var mine = socket = new WebSocket(server + '/room/' + room.code);
      if (watched) watch(mine);
      socket.onopen = function () {
        delay = 1000;
        ping = setInterval(function () { socket.send('ping'); }, 30000);
        client.open();
      };
      socket.onmessage = function (ev) {
        if (ev.data === 'pong') clearTimeout(pong);
        else client.receive(JSON.parse(ev.data));
      };
      socket.onclose = function (ev) {
        if (mine !== socket) return;
        clearInterval(ping);
        clearTimeout(pong);
        if (done) return;
        /* opened again elsewhere with the same id: coming back would take the seat off that tab */
        if (ev.code === ELSEWHERE) done = true;
        if (options.on) options.on({ t: 'closed', elsewhere: done });
        if (done) return;
        retry = setTimeout(function () { if (!done) open(); }, delay);
        delay = Math.min(8000, delay * 2 || 1000);
      };
    }
    /* A socket still connecting CONNECT_WAIT after the page came back is closed and opened again, and the
       new one is watched the same way: WebKit bug 308073 reports new sockets that hang after an iPhone
       resumes. */
    function watch(mine) {
      clearTimeout(stuck);
      stuck = setTimeout(function () {
        if (done || socket !== mine || mine.readyState !== 0) return;
        mine.onclose = mine.onmessage = mine.onopen = null;
        try { mine.close(); } catch (e) { /* already gone */ }
        delay = 1000;
        open(true);
      }, CONNECT_WAIT);
    }
    /* A phone that sleeps or loses signal can leave a socket that reads open but carries nothing, and its
       close event may never come. Back in view or online, a closed socket is replaced at once, and an open
       one must answer a ping within PONG_WAIT or it is dropped (its handlers detached, so its late close
       cannot start a second reconnect) and replaced. */
    function wake() {
      if (done || (typeof document !== 'undefined' && document.hidden)) return;
      if (!socket || socket.readyState > 1) { delay = 1000; return open(true); }
      if (socket.readyState === 0) return watch(socket);
      clearTimeout(pong);
      socket.send('ping');
      pong = setTimeout(function () {
        if (done) return;
        var dead = socket;
        clearInterval(ping);
        dead.onclose = dead.onmessage = dead.onopen = null;
        try { dead.close(); } catch (e) { /* already gone */ }
        if (options.on) options.on({ t: 'closed', elsewhere: false });
        delay = 1000;
        open(true);
      }, PONG_WAIT);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', wake);
      document.addEventListener('visibilitychange', look);
      window.addEventListener('online', wake);
    }
    /* the room server alerts only someone who is not looking, so it is told every time that changes */
    function look() { if (socket && socket.readyState === 1) room.send({ t: 'looking', looking: !document.hidden }); }
    room.wake = wake;
    /* true when the socket took the message; a page that is reconnecting drops it */
    room.send = function (m) {
      if (socket.readyState !== 1) return false;
      socket.send(JSON.stringify(m));
      return true;
    };
    room.close = finish;
    open();
    return room;
  }

  PC.room = {
    /* the Worker named in server/wrangler.toml, under the hosting account's workers.dev name */
    SERVER: 'wss://poker-coach-rooms.poker-coach-2.workers.dev',
    ALPHABET: ALPHABET, CLOCKS: CLOCKS, newCode: newCode, isCode: isCode, link: link, codeFromHash: codeFromHash,
    ELSEWHERE: ELSEWHERE, pushUrl: pushUrl, cleanSub: cleanSub, CHAT_KEEP: CHAT_KEEP, cleanSettings: cleanSettings, Dealer: Dealer, Client: Client, browserId: browserId, connect: connect
  };
})(window.PC = window.PC || {});
