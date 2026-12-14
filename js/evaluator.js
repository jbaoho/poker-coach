/* Hand strength for 2 to 7 cards, plain-words descriptions, draws and outs. */
(function (PC) {
  'use strict';
  var C = PC.cards;
  var CATEGORY = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
  var BASE = 759375; /* 15^5 */

  function straightHigh(mask) {
    if (mask & (1 << 14)) mask |= 2; /* the ace also plays low */
    for (var high = 14; high >= 5; high--) {
      var run = 31 << (high - 4);
      if ((mask & run) === run) return high;
    }
    return 0;
  }

  function score(cat, ranks) {
    var v = 0;
    for (var i = 0; i < 5; i++) v = v * 15 + (ranks[i] || 0);
    return cat * BASE + v;
  }

  /* A bigger number is a better hand; equal numbers split the pot. */
  function evaluate(cards) {
    var counts = new Array(15), suitMask = [0, 0, 0, 0], suitCount = [0, 0, 0, 0], mask = 0, i, r, s;
    for (r = 0; r < 15; r++) counts[r] = 0;
    for (i = 0; i < cards.length; i++) {
      r = (cards[i] >> 2) + 2; s = cards[i] & 3;
      counts[r]++; mask |= 1 << r; suitMask[s] |= 1 << r; suitCount[s]++;
    }
    var flushSuit = -1;
    for (s = 0; s < 4; s++) if (suitCount[s] >= 5) flushSuit = s;
    if (flushSuit >= 0) {
      var sf = straightHigh(suitMask[flushSuit]);
      if (sf) return score(8, [sf]);
    }
    var quads = [], trips = [], pairs = [], singles = [];
    for (r = 14; r >= 2; r--) {
      if (counts[r] === 4) quads.push(r);
      else if (counts[r] === 3) trips.push(r);
      else if (counts[r] === 2) pairs.push(r);
      else if (counts[r] === 1) singles.push(r);
    }
    function best(list) { return list.sort(function (a, b) { return b - a; }); }
    if (quads.length) return score(7, [quads[0]].concat(best(trips.concat(pairs, singles, quads.slice(1))).slice(0, 1)));
    if (trips.length && (trips.length > 1 || pairs.length)) return score(6, [trips[0], best(trips.slice(1).concat(pairs))[0]]);
    if (flushSuit >= 0) {
      var f = [];
      for (r = 14; r >= 2 && f.length < 5; r--) if (suitMask[flushSuit] & (1 << r)) f.push(r);
      return score(5, f);
    }
    var st = straightHigh(mask);
    if (st) return score(4, [st]);
    if (trips.length) return score(3, [trips[0]].concat(singles.slice(0, 2)));
    if (pairs.length > 1) return score(2, [pairs[0], pairs[1]].concat(best(pairs.slice(2).concat(singles)).slice(0, 1)));
    if (pairs.length) return score(1, [pairs[0]].concat(singles.slice(0, 3)));
    return score(0, singles.slice(0, 5));
  }

  function category(v) { return Math.floor(v / BASE); }
  function kickers(v) {
    var out = [], rest = v % BASE;
    for (var i = 0; i < 5; i++) { out.unshift(rest % 15); rest = Math.floor(rest / 15); }
    return out;
  }

  function name(v) {
    var c = category(v), k = kickers(v);
    switch (c) {
      case 0: return C.names[k[0]] + ' high';
      case 1: return 'a pair of ' + C.plural(k[0]);
      case 2: return 'two pair, ' + C.plural(k[0]) + ' and ' + C.plural(k[1]);
      case 3: return 'three ' + C.plural(k[0]);
      case 4: return 'a straight, ' + C.names[k[0]] + ' high';
      case 5: return 'a flush, ' + C.names[k[0]] + ' high';
      case 6: return 'a full house, ' + C.plural(k[0]) + ' full of ' + C.plural(k[1]);
      case 7: return 'four ' + C.plural(k[0]);
      default: return k[0] === 14 ? 'a royal flush' : 'a straight flush, ' + C.names[k[0]] + ' high';
    }
  }

  /* What the player holds, told the way a player would say it. */
  function describe(hole, board) {
    var all = hole.concat(board), v = evaluate(all), cat = category(v), k = kickers(v);
    var h = [C.rank(hole[0]), C.rank(hole[1])];
    if (!board.length) return h[0] === h[1] ? 'a pocket pair of ' + C.plural(h[0]) : name(v);
    var boardRanks = board.map(C.rank).sort(function (a, b) { return b - a; });
    if (board.length >= 5 && evaluate(board) === v) return name(v) + ', all on the board';
    if (cat === 1) {
      var p = k[0];
      if (h[0] === h[1]) return (p > boardRanks[0] ? 'an overpair, ' : 'a pocket pair under the board, ') + C.plural(p);
      if (h.indexOf(p) < 0) return 'only the pair on the board';
      var other = h[0] === p ? h[1] : h[0];
      var distinct = boardRanks.filter(function (x, i) { return boardRanks.indexOf(x) === i; });
      var where = p === distinct[0] ? 'top pair' : p === distinct[distinct.length - 1] ? 'bottom pair' : 'middle pair';
      return where + ', ' + C.names[other] + ' kicker';
    }
    if (cat === 3 && h[0] === h[1] && h[0] === k[0]) return 'a set of ' + C.plural(k[0]);
    return name(v);
  }

  function unseen(known) {
    var used = {};
    known.forEach(function (c) { used[c] = true; });
    return C.deck().filter(function (c) { return !used[c]; });
  }

  /* Outs to a straight or flush: the next cards that make one using your own cards. */
  function draws(hole, board) {
    var out = { outs: [], flush: false, openEnded: false, gutshot: false };
    if (board.length < 3 || board.length > 4) return out;
    var now = category(evaluate(hole.concat(board)));
    if (now >= 5) return out;
    var straightRanks = {};
    unseen(hole.concat(board)).forEach(function (card) {
      var next = board.concat(card);
      var mine = evaluate(hole.concat(next)), cat = category(mine);
      if (cat !== 4 && cat !== 5 && cat !== 8) return;
      if (cat <= now) return;
      /* a straight or flush the whole table shares is not your out */
      if (next.length === 5 && evaluate(next) === mine) return;
      if (next.length === 4 && cat === 4 && boardStraight(next)) return;
      if (cat === 4) straightRanks[C.rank(card)] = true; else out.flush = true;
      out.outs.push(card);
    });
    var n = Object.keys(straightRanks).length;
    out.openEnded = n >= 2;
    out.gutshot = n === 1;
    return out;
  }
  /* true when the board alone, with the new card, already makes a straight */
  function boardStraight(four) {
    var mask = 0;
    four.forEach(function (c) { mask |= 1 << C.rank(c); });
    return straightHigh(mask) > 0;
  }

  /* Chance that at least one out arrives in the cards still to come. */
  function hitChance(outs, unseenCount, cardsToCome) {
    var miss = 1;
    for (var i = 0; i < cardsToCome; i++) miss *= (unseenCount - outs - i) / (unseenCount - i);
    return 1 - miss;
  }

  /* The best hand anyone could hold on this board. */
  function nuts(board) {
    var rest = unseen(board), bestScore = -1, bestHole = null;
    for (var i = 0; i < rest.length; i++) {
      for (var j = i + 1; j < rest.length; j++) {
        var v = evaluate(board.concat(rest[i], rest[j]));
        if (v > bestScore) { bestScore = v; bestHole = [rest[i], rest[j]]; }
      }
    }
    return { score: bestScore, hole: bestHole, category: category(bestScore) };
  }

  /* 'wet' boards offer many draws and made straights or flushes; 'dry' ones few. */
  function texture(board) {
    var flop = board.slice(0, 3), suits = flop.map(C.suit), ranks = flop.map(C.rank).sort(function (a, b) { return a - b; });
    var suited = suits[0] === suits[1] || suits[1] === suits[2] || suits[0] === suits[2];
    var close = 0;
    for (var i = 0; i < 2; i++) { var gap = ranks[i + 1] - ranks[i]; if (gap >= 1 && gap <= 2) close++; }
    var monotone = suits[0] === suits[1] && suits[1] === suits[2];
    return monotone || close === 2 || (suited && close >= 1) ? 'wet' : 'dry';
  }

  PC.evaluator = {
    evaluate: evaluate, category: category, kickers: kickers, name: name, describe: describe,
    draws: draws, hitChance: hitChance, nuts: nuts, texture: texture, unseen: unseen, CATEGORY: CATEGORY
  };
})(window.PC = window.PC || {});
