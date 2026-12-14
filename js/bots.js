/* The five play styles. Each is a policy: odds for every move from a given spot.
   Bots draw from it; the coach reads it backwards to guess what a bettor holds. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator;

  /* open/limp are top fractions of starting hands; callRaise is the fraction that calls a raise. */
  var STYLES = {
    rock: { label: 'Rock', vpip: 12, pfr: 8, open: 0.09, limp: 0.135, callRaise: 0.085,
      blurb: 'Plays few hands and rarely bets. A big bet from a Rock means a big hand.' },
    shark: { label: 'Shark', vpip: 22, pfr: 18, open: 0.215, limp: 0.245, callRaise: 0.14,
      blurb: 'Plays good hands, bets them, and bluffs now and then. Respect its raises.' },
    station: { label: 'Station', vpip: 45, pfr: 5, open: 0.055, limp: 0.52, callRaise: 0.42,
      blurb: 'Calls with almost anything and rarely raises. Do not bluff it; bet your good hands.' },
    maniac: { label: 'Maniac', vpip: 60, pfr: 40, open: 0.44, limp: 0.69, callRaise: 0.52,
      blurb: 'Bets and raises with almost anything. Call it down with decent hands.' },
    trapper: { label: 'Trapper', vpip: 25, pfr: 12, open: 0.13, limp: 0.29, callRaise: 0.195,
      blurb: 'Checks strong hands and raises later. A check from a Trapper is not always weak.' }
  };
  var ORDER = ['rock', 'shark', 'station', 'maniac', 'trapper'];

  /* Starting hands ranked by the Chen formula; percentile 0 is the best. */
  function chen(a, b) {
    var hi = Math.max(C.rank(a), C.rank(b)), lo = Math.min(C.rank(a), C.rank(b));
    var pts = hi === 14 ? 10 : hi === 13 ? 8 : hi === 12 ? 7 : hi === 11 ? 6 : hi / 2;
    if (hi === lo) return Math.max(5, pts * 2) + hi / 100;
    if (C.suit(a) === C.suit(b)) pts += 2;
    var gap = hi - lo - 1;
    pts -= [0, 1, 2, 4][gap] === undefined ? 5 : [0, 1, 2, 4][gap];
    if (gap <= 1 && hi < 12) pts += 1;
    return pts + hi / 100 + lo / 2000;
  }
  var table = null;
  function key(a, b) {
    var hi = Math.max(C.rank(a), C.rank(b)), lo = Math.min(C.rank(a), C.rank(b));
    return hi * 100 + lo * 2 + (C.suit(a) === C.suit(b) ? 1 : 0);
  }
  function percentile(hole) {
    if (!table) {
      var all = [], i, j;
      for (i = 0; i < 52; i++) for (j = i + 1; j < 52; j++) all.push({ k: key(i, j), s: chen(i, j) });
      all.sort(function (x, y) { return y.s - x.s || y.k - x.k; });
      table = {};
      for (i = 0; i < all.length; i = j) {
        for (j = i; j < all.length && all[j].k === all[i].k; j++);
        table[all[i].k] = (i + j) / 2 / all.length;
      }
    }
    return table[key(hole[0], hole[1])];
  }

  /* A flush or straight draw that uses your cards: E.draws' answer without counting every card. */
  function hasDraw(hole, board) {
    if (board.length > 4) return false;
    var all = hole.concat(board), i, s;
    for (s = 0; s < 4; s++) {
      var same = function (c) { return C.suit(c) === s; };
      if (all.filter(same).length === 4 && hole.some(same)) return true;
    }
    var mask = 0, shared = 0;
    for (i = 0; i < all.length; i++) mask |= 1 << C.rank(all[i]);
    for (i = 0; i < board.length; i++) shared |= 1 << C.rank(board[i]);
    if (mask & (1 << 14)) mask |= 2;
    if (shared & (1 << 14)) shared |= 2;
    if (straight(mask)) return false;
    for (var r = 2; r <= 14; r++) {
      var bit = (1 << r) | (r === 14 ? 2 : 0);
      if (!(mask & bit) && straight(mask | bit) && !straight(shared | bit)) return true;
    }
    return false;
  }
  function straight(m) {
    for (var low = 1; low <= 10; low++) if ((m & (31 << low)) === (31 << low)) return true;
    return false;
  }

  /* monster: two pair or better of your own. strong: top pair good kicker or overpair.
     medium: any other pair. draw: straight or flush draw. air: nothing. */
  function classify(hole, board) {
    var v = E.evaluate(hole.concat(board)), cat = E.category(v), k = E.kickers(v);
    var h = [C.rank(hole[0]), C.rank(hole[1])];
    var boardScore = E.evaluate(board), boardCat = E.category(boardScore);
    var top = Math.max.apply(null, board.map(C.rank));
    var draw = hasDraw(hole, board);
    if (cat >= 4 && !(board.length === 5 && v === boardScore)) return 'monster';
    if (cat >= 2 && cat > boardCat) {
      if (cat === 2 && boardCat === 1) {
        var own = k[0] === E.kickers(boardScore)[0] ? k[1] : k[0];
        if (h.indexOf(own) < 0) return draw ? 'draw' : 'air';
        return own >= top ? 'strong' : 'medium';
      }
      return 'monster';
    }
    if (cat === 1 && boardCat === 0) {
      var p = k[0];
      if (h[0] === h[1] && p > top) return 'strong';
      if (p === top && (h[0] === p ? h[1] : h[0]) >= 11) return 'strong';
      return draw ? 'draw' : 'medium';
    }
    return draw ? 'draw' : 'air';
  }

  /* Bet sizes as a share of the pot. */
  var SIZES = { small: 0.33, medium: 0.66, large: 1.1 };
  function sizeBucket(share) { return share <= 0.42 ? 'small' : share < 0.9 ? 'medium' : 'large'; }

  /* For each hand class: chance to bet when checked to, size mix, and [fold, raise] facing a bet. */
  var POST = {
    rock: {
      monster: { bet: 0.75, size: [0, 0.3, 0.7], face: [0, 0.4] }, strong: { bet: 0.55, size: [0.1, 0.75, 0.15], face: [0.15, 0.03] },
      medium: { bet: 0.12, size: [0.8, 0.2, 0], face: [0.65, 0] }, draw: { bet: 0.1, size: [0.7, 0.3, 0], face: [0.6, 0] },
      air: { bet: 0.02, size: [1, 0, 0], face: [0.95, 0] } },
    shark: {
      monster: { bet: 0.85, size: [0.05, 0.6, 0.35], face: [0, 0.55] }, strong: { bet: 0.8, size: [0.1, 0.8, 0.1], face: [0.12, 0.1] },
      medium: { bet: 0.3, size: [0.7, 0.3, 0], face: [0.5, 0.02] }, draw: { bet: 0.55, size: [0.2, 0.7, 0.1], face: [0.3, 0.15] },
      air: { bet: 0.22, size: [0.25, 0.6, 0.15], face: [0.88, 0.04] } },
    station: {
      monster: { bet: 0.45, size: [0.4, 0.5, 0.1], face: [0, 0.12] }, strong: { bet: 0.3, size: [0.6, 0.4, 0], face: [0.03, 0.02] },
      medium: { bet: 0.1, size: [0.9, 0.1, 0], face: [0.15, 0] }, draw: { bet: 0.08, size: [0.9, 0.1, 0], face: [0.1, 0] },
      air: { bet: 0.03, size: [1, 0, 0], face: [0.6, 0] } },
    maniac: {
      monster: { bet: 0.85, size: [0, 0.35, 0.65], face: [0, 0.6] }, strong: { bet: 0.85, size: [0.05, 0.45, 0.5], face: [0.05, 0.3] },
      medium: { bet: 0.7, size: [0.15, 0.55, 0.3], face: [0.2, 0.2] }, draw: { bet: 0.8, size: [0.1, 0.4, 0.5], face: [0.15, 0.35] },
      air: { bet: 0.65, size: [0.15, 0.45, 0.4], face: [0.55, 0.18] } },
    trapper: {
      monster: { bet: 0.8, size: [0.2, 0.5, 0.3], face: [0, 0.75] }, strong: { bet: 0.7, size: [0.3, 0.65, 0.05], face: [0.08, 0.2] },
      medium: { bet: 0.2, size: [0.8, 0.2, 0], face: [0.4, 0] }, draw: { bet: 0.25, size: [0.6, 0.4, 0], face: [0.3, 0.03] },
      air: { bet: 0.1, size: [0.5, 0.5, 0], face: [0.85, 0.03] } }
  };

  /* spot: {street, toCall, pot, raises, cls, pct}. Returns {fold, check, call, raise, size:{}}. */
  function policy(style, spot) {
    var s = STYLES[style];
    var out = { fold: 0, check: 0, call: 0, raise: 0, size: { small: 0, medium: 1, large: 0 } };
    var free = spot.toCall === 0;
    if (spot.street === 0) {
      var q = spot.pct, raise = 0, call = 0;
      if (spot.raises === 0) {
        raise = q <= s.open ? 0.95 : 0.01;
        call = q <= s.open ? 0.05 : q <= s.limp ? 0.95 : 0.02;
      } else {
        var cut = s.callRaise / (spot.raises > 1 ? 2.5 : 1);
        raise = q <= s.open * 0.2 / spot.raises ? 0.7 : 0;
        call = q <= cut ? 1 - raise : 0.01;
      }
      out.raise = raise;
      if (free) { out.check = 1 - raise; return out; }
      out.call = call;
      out.fold = Math.max(0, 1 - raise - call);
      return out;
    }
    var row = POST[style][spot.cls];
    var slow = style === 'trapper' && spot.street === 1 && (spot.cls === 'monster' || spot.cls === 'strong');
    if (free) {
      out.raise = slow ? 0.4 : row.bet;
      out.check = 1 - out.raise;
      out.size = { small: row.size[0], medium: row.size[1], large: row.size[2] };
    } else {
      /* bigger bets fold out more hands, except from stations who keep calling */
      var share = spot.toCall / Math.max(spot.pot - spot.toCall, 1);
      var lean = share >= 0.9 ? 1.35 : share <= 0.42 ? 0.7 : 1;
      var again = spot.raises > 1 ? 0.3 : 1;
      out.raise = row.face[1] * again;
      out.fold = Math.min(1 - out.raise, row.face[0] * lean);
      out.call = 1 - out.raise - out.fold;
    }
    return out;
  }

  function spotFor(t, seat) {
    var p = t.players[seat], L = t.legal();
    var spot = {
      street: t.street, toCall: L.toCall, pot: t.pot(),
      raises: t.log.filter(function (e) { return e.street === t.street && (e.type === 'raise' || e.type === 'bet'); }).length
    };
    if (t.street === 0) spot.pct = percentile(p.hole); else spot.cls = classify(p.hole, t.board);
    return spot;
  }

  /* Picks the move for the seat to act. */
  function decide(t, rand) {
    var p = t.players[t.toAct], L = t.legal(), spot = spotFor(t, t.toAct);
    var odds = policy(p.style, spot), x = rand();
    if (x < odds.raise && L.canRaise) {
      var to;
      if (t.street === 0) {
        var limpers = t.log.filter(function (e) { return e.type === 'call'; }).length;
        to = t.currentBet <= t.bb ? t.bb * (3 + limpers) : t.currentBet * 3;
      } else {
        var y = rand(), bucket = y < odds.size.small ? 'small' : y < odds.size.small + odds.size.medium ? 'medium' : 'large';
        to = t.currentBet + SIZES[bucket] * (t.pot() + L.toCall);
      }
      return { type: 'raise', to: to };
    }
    if (L.canCheck) return { type: 'check' };
    return { type: x < odds.raise + odds.call ? 'call' : 'fold' };
  }

  /* The hands this seat could hold, weighted by how its style explains each move it made. */
  function rangeFor(t, seat, known) {
    var style = t.players[seat].style, moves = t.log.filter(function (e) { return e.seat === seat; });
    var cache = {};
    return PC.equity.fullRange(known).map(function (combo) {
      var w = 1;
      for (var i = 0; i < moves.length && w > 0; i++) {
        var m = moves[i];
        var spot = { street: m.street, toCall: m.toCall, pot: m.pot, raises: m.raises };
        if (m.street === 0) spot.pct = percentile(combo.cards);
        else spot.cls = cache[m.street] || (cache[m.street] = classify(combo.cards, m.board));
        var odds = policy(style, spot), type = m.type === 'bet' ? 'raise' : m.type;
        var like = odds[type];
        if (type === 'raise' && m.street > 0 && m.toCall === 0) like *= odds.size[sizeBucket(m.sizeOfPot)] + 0.03;
        w *= like + 0.005;
      }
      cache = {};
      return { cards: combo.cards, w: w };
    });
  }

  PC.bots = {
    STYLES: STYLES, ORDER: ORDER, hasDraw: hasDraw, percentile: percentile, classify: classify, policy: policy,
    decide: decide, rangeFor: rangeFor, sizeBucket: sizeBucket,
    NAMES: ['Ava', 'Ben', 'Cal', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal']
  };
})(window.PC = window.PC || {});
