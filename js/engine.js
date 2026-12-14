/* No-limit Texas Hold'em: blinds, betting, side pots, showdown. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator;
  var STREETS = ['preflop', 'flop', 'turn', 'river'];

  /* players: [{name, stack, ...}]; opts: {smallBlind, bigBlind, unit, rand} */
  function Table(players, opts) {
    this.players = players;
    this.sb = opts.smallBlind;
    this.bb = opts.bigBlind;
    this.unit = opts.unit || opts.smallBlind;
    this.rand = opts.rand || Math.random;
    this.button = opts.button === undefined ? players.length - 1 : opts.button;
    this.over = true;
    this.board = [];
    this.log = [];
  }

  Table.prototype.next = function (i, test) {
    var n = this.players.length;
    for (var k = 1; k <= n; k++) {
      var j = (i + k) % n;
      if (test(this.players[j])) return j;
    }
    return -1;
  };

  function dealt(p) { return !p.out; }
  function live(p) { return !p.out && !p.folded; }
  function canAct(p) { return live(p) && !p.allIn; }

  Table.prototype.pot = function () {
    return this.players.reduce(function (a, p) { return a + (p.committed || 0); }, 0);
  };

  /* opts: {deck} stacks the cards for a set scenario; dealt from the front. */
  Table.prototype.startHand = function (opts) {
    opts = opts || {};
    this.players.forEach(function (p) {
      p.out = p.stack <= 0; p.folded = false; p.allIn = false; p.bet = 0; p.committed = 0;
      p.hole = []; p.lastActed = null; p.won = 0; p.startStack = p.stack;
    });
    if (this.players.filter(dealt).length < 2) throw new Error('need two players with chips');
    this.button = this.next(this.button, dealt);
    this.deck = opts.deck ? opts.deck.slice() : C.shuffle(C.deck(), this.rand);
    this.board = []; this.log = []; this.street = 0; this.over = false; this.result = null;
    var headsUp = this.players.filter(dealt).length === 2;
    this.sbSeat = headsUp ? this.button : this.next(this.button, dealt);
    this.bbSeat = this.next(this.sbSeat, dealt);
    for (var round = 0; round < 2; round++) {
      var i = this.button;
      for (var k = this.players.filter(dealt).length; k > 0; k--) {
        i = this.next(i, dealt);
        this.players[i].hole.push(this.deck.shift());
      }
    }
    this.put(this.players[this.sbSeat], this.sb);
    this.put(this.players[this.bbSeat], this.bb);
    this.currentBet = this.bb;
    this.minRaise = this.bb;
    this.toAct = this.bbSeat;
    this.advance();
  };

  Table.prototype.put = function (p, amount) {
    var a = Math.min(amount, p.stack);
    p.stack -= a; p.bet += a; p.committed += a;
    if (p.stack === 0) p.allIn = true;
    return a;
  };

  Table.prototype.legal = function () {
    var p = this.players[this.toAct], self = this;
    var toCall = Math.min(this.currentBet - p.bet, p.stack);
    var maxTo = p.bet + p.stack;
    var others = this.players.some(function (q) { return q !== p && canAct(q) && q.stack + q.bet > self.currentBet; });
    var reopened = p.lastActed === null || this.currentBet - p.lastActed >= this.minRaise;
    var canRaise = others && reopened && maxTo > this.currentBet;
    return {
      toCall: toCall, canCheck: toCall === 0, canRaise: canRaise,
      minTo: Math.min(this.currentBet === 0 ? this.bb : this.currentBet + this.minRaise, maxTo), maxTo: maxTo
    };
  };

  /* action: {type: 'fold'|'check'|'call'|'raise', to: total bet for the street} */
  Table.prototype.act = function (action) {
    if (this.over) throw new Error('hand is over');
    var seat = this.toAct, p = this.players[seat], L = this.legal(), type = action.type;
    var entry = {
      seat: seat, street: this.street, toCall: L.toCall, pot: this.pot(), board: this.board.slice(),
      raises: this.log.filter(function (e) { return e.street === this.street && (e.type === 'raise' || e.type === 'bet'); }, this).length
    };
    if (type === 'check' && !L.canCheck) throw new Error('cannot check');
    if (type === 'call' && L.canCheck) type = 'check';
    if (type === 'fold') p.folded = true;
    else if (type === 'call') this.put(p, L.toCall);
    else if (type === 'raise' || type === 'bet') {
      if (!L.canRaise) throw new Error('cannot raise');
      var to = Math.round(action.to / this.unit) * this.unit;
      to = Math.max(L.minTo, Math.min(L.maxTo, to));
      type = this.currentBet === 0 ? 'bet' : 'raise';
      var size = to - this.currentBet;
      this.put(p, to - p.bet);
      if (size >= this.minRaise) this.minRaise = size;
      this.currentBet = to;
      entry.to = to;
      entry.sizeOfPot = size / Math.max(entry.pot + L.toCall, 1);
    } else if (type !== 'check') throw new Error('unknown action ' + type);
    p.lastActed = this.currentBet;
    entry.type = type;
    entry.paid = p.committed;
    entry.allIn = p.allIn;
    this.log.push(entry);
    this.advance();
  };

  /* Moves to the next player who owes an action, dealing streets as rounds close. */
  Table.prototype.advance = function () {
    var self = this;
    for (;;) {
      if (this.players.filter(live).length === 1) return this.finish();
      var actors = this.players.filter(canAct);
      var owes = function (p) {
        if (!canAct(p)) return false;
        if (p.bet < self.currentBet) return true;
        return p.lastActed === null && actors.length > 1;
      };
      var next = this.next(this.toAct, owes);
      if (next >= 0) { this.toAct = next; return; }
      if (this.street === 3) return this.finish();
      this.street++;
      this.board.push.apply(this.board, this.deck.splice(0, this.street === 1 ? 3 : 1));
      this.players.forEach(function (p) { p.bet = 0; p.lastActed = null; });
      this.currentBet = 0;
      this.minRaise = this.bb;
      this.toAct = this.button;
    }
  };

  /* Splits the money into a main pot and side pots by how much each player put in. */
  function buildPots(players) {
    var levels = players.filter(live).map(function (p) { return p.committed; })
      .filter(function (v, i, a) { return v > 0 && a.indexOf(v) === i; })
      .sort(function (a, b) { return a - b; });
    var pots = [], prev = 0;
    levels.forEach(function (level, i) {
      var amount = 0, eligible = [], last = i === levels.length - 1;
      players.forEach(function (p, seat) {
        var c = p.committed || 0;
        amount += Math.max(0, (last ? c : Math.min(c, level)) - prev);
        if (live(p) && c >= level) eligible.push(seat);
      });
      pots.push({ amount: amount, eligible: eligible });
      prev = level;
    });
    return pots;
  }

  Table.prototype.finish = function () {
    this.over = true;
    var players = this.players, self = this, n = players.length;
    var contenders = players.filter(live);
    var scores = players.map(function (p) { return live(p) && contenders.length > 1 ? E.evaluate(p.hole.concat(self.board)) : 0; });
    var pots = buildPots(players);
    pots.forEach(function (pot) {
      var best = Math.max.apply(null, pot.eligible.map(function (s) { return scores[s]; }));
      /* odd chips go to the first winners left of the button */
      var winners = pot.eligible.filter(function (s) { return scores[s] === best; })
        .sort(function (a, b) { return (a - self.button - 1 + n) % n - (b - self.button - 1 + n) % n; });
      var units = Math.floor(pot.amount / self.unit);
      var each = Math.floor(units / winners.length), extra = units - each * winners.length;
      winners.forEach(function (s, i) {
        var share = (each + (i < extra ? 1 : 0)) * self.unit;
        players[s].stack += share; players[s].won += share;
      });
      pot.winners = winners;
    });
    this.result = { pots: pots, showdown: contenders.length > 1, scores: scores };
  };

  PC.engine = { Table: Table, buildPots: buildPots, STREETS: STREETS };
})(window.PC = window.PC || {});
