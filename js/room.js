/* Friends' rooms. Dealer runs a room on the server; Client is a player's end of the connection.
   App to dealer: hello, sit, start, act, bytes, show, rebuy, remove, leave.
   Dealer to app: table (public state), cards (your two only, with what opens them), error.
   The client emits check once a hand is over and it has matched every card it saw to its seal. */
(function (PC) {
  'use strict';
  var D = PC.deal;

  /* no 0, 1, I, L or O, which read alike */
  var ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  var CLOCKS = [30, 45, 60, 0]; /* seconds; 0 is no clock */
  var BOT_PAUSE = 700;    /* a bot's move takes this long */
  var GRACE = 5000;       /* a dropped player has this long to come back before their turn is played */
  var BYTES_WAIT = 5000;  /* the longest a deal waits for a connected player's random bytes */
  var NEXT_HAND = 8000;   /* the review between two hands */
  var CLOSE_AFTER = 30 * 60 * 1000;
  var PONG_WAIT = 3000; /* ms a ping may go unanswered before the socket is called dead */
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
    'removed': 'The host removed you from the table.'
  };

  /* state: null for a room nobody has made, or what an earlier Dealer left in .state; it is plain
     data, so a server can store it between messages.
     io: {send(id, message), bind(conn, id), reply(conn, message), now(), random(), closeAfter} */
  function Dealer(state, io) {
    this.state = state || null;
    this.io = io;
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
    var act = { sit: this.sit, start: this.start, act: this.act, bytes: this.bytes, show: this.show, rebuy: this.rebuy, remove: this.remove, leave: this.leave };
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
    s.people[m.id] = { name: cleanName(m.name), character: PC.chibi.clean(m.character), online: true, offlineAt: null };
    s.closeAt = null;
    var seat = this.seatOf(m.id);
    if (seat >= 0) { s.seats[seat].name = s.people[m.id].name; s.seats[seat].character = s.people[m.id].character; }
    this.io.bind(conn, m.id);
    this.publish();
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
    if (seat.id) this.fail(seat.id, 'removed');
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
    /* someone who never took a seat leaves nothing behind */
    if (this.seatOf(id) < 0 && id !== s.hostId && !s.seats.some(function (x) { return x && x.pending === id; })) delete s.people[id];
    if (!Object.keys(s.people).some(function (p) { return s.people[p].online; })) {
      s.closeAt = this.io.now() + (this.io.closeAfter || CLOSE_AFTER);
      s.next = null;
    }
    this.publish();
  };

  /* The earliest time alarm() has work to do, or null. */
  Dealer.prototype.nextAlarm = function () {
    var s = this.state;
    if (!s) return null;
    var times = [s.closeAt, s.next];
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
    return '';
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
      you: { seat: this.seatOf(id), host: id === s.hostId },
      host: this.seatOf(s.hostId),
      seats: s.seats.map(function (seat) {
        return seat && {
          name: seat.name, character: seat.character, bot: !!seat.bot, stack: seat.stack,
          online: !!seat.bot || self.online(seat.id), leaving: !!seat.leaving
        };
      }),
      hand: null
    };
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

  Dealer.prototype.publish = function () {
    var self = this;
    this.each(function (id) { self.io.send(id, self.view(id)); });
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
    var retry = null, pong = null;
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
      clearTimeout(retry);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', wake);
        window.removeEventListener('online', wake);
      }
      socket.close();
    }
    function open() {
      clearTimeout(retry);
      var mine = socket = new WebSocket(server + '/room/' + room.code);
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
    /* A phone that sleeps or loses signal can leave a socket that reads open but carries nothing, and its
       close event may never come. Back in view or online, a closed socket is replaced at once, and an open
       one must answer a ping within PONG_WAIT or it is dropped (its handlers detached, so its late close
       cannot start a second reconnect) and replaced. */
    function wake() {
      if (done || (typeof document !== 'undefined' && document.hidden)) return;
      if (!socket || socket.readyState > 1) { delay = 1000; return open(); }
      if (socket.readyState !== 1) return;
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
        open();
      }, PONG_WAIT);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', wake);
      window.addEventListener('online', wake);
    }
    room.wake = wake;
    room.send = function (m) { if (socket.readyState === 1) socket.send(JSON.stringify(m)); };
    room.close = finish;
    open();
    return room;
  }

  PC.room = {
    /* the Worker named in server/wrangler.toml, under the hosting account's workers.dev name */
    SERVER: 'wss://poker-coach-rooms.poker-coach-2.workers.dev',
    ALPHABET: ALPHABET, CLOCKS: CLOCKS, newCode: newCode, isCode: isCode, link: link, codeFromHash: codeFromHash,
    ELSEWHERE: ELSEWHERE, cleanSettings: cleanSettings, Dealer: Dealer, Client: Client, browserId: browserId, connect: connect
  };
})(window.PC = window.PC || {});
