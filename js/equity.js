/* Monte Carlo: your share of the pot against each opponent's likely hands. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator;

  /* A range is a list of {cards:[a,b], w:weight}. */
  function fullRange(known) {
    var rest = E.unseen(known), out = [];
    for (var i = 0; i < rest.length; i++) for (var j = i + 1; j < rest.length; j++) out.push({ cards: [rest[i], rest[j]], w: 1 });
    return out;
  }

  function sampler(range) {
    var total = 0, sums = range.map(function (r) { total += r.w; return total; });
    return function (rand) {
      var x = rand() * total, lo = 0, hi = sums.length - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (sums[mid] > x) hi = mid; else lo = mid + 1; }
      return range[lo].cards;
    };
  }

  /* opts: {iterations, ms, rand}. Stops at whichever limit comes first. */
  function equity(hole, board, ranges, opts) {
    opts = opts || {};
    var rand = opts.rand || Math.random, limit = opts.iterations || 4000, ms = opts.ms === undefined ? 180 : opts.ms;
    var samplers = ranges.map(sampler), start = Date.now(), total = 0, n = 0;
    for (var it = 0; it < limit; it++) {
      if (ms && (it & 63) === 0 && it && Date.now() - start > ms) break;
      var used = {}, i;
      for (i = 0; i < hole.length; i++) used[hole[i]] = true;
      for (i = 0; i < board.length; i++) used[board[i]] = true;
      var hands = [], ok = true;
      for (var o = 0; o < samplers.length && ok; o++) {
        ok = false;
        for (var tries = 0; tries < 20 && !ok; tries++) {
          var h = samplers[o](rand);
          if (!used[h[0]] && !used[h[1]]) { used[h[0]] = used[h[1]] = true; hands.push(h); ok = true; }
        }
      }
      if (!ok) continue;
      var full = board.slice();
      while (full.length < 5) {
        var c = Math.floor(rand() * 52);
        if (!used[c]) { used[c] = true; full.push(c); }
      }
      var mine = E.evaluate(hole.concat(full)), ties = 1, lost = false;
      for (var k = 0; k < hands.length; k++) {
        var v = E.evaluate(hands[k].concat(full));
        if (v > mine) { lost = true; break; }
        if (v === mine) ties++;
      }
      n++;
      if (!lost) total += 1 / ties;
    }
    return n ? total / n : 0;
  }

  PC.equity = { equity: equity, fullRange: fullRange };
})(window.PC = window.PC || {});
