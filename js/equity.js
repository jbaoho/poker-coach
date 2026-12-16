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

  /* Each player's chance when everyone's cards are up: the share of boards they win outright, and the share
     they tie for best. Every board is counted, except before the flop with three or more players, where
     20,000 boards are sampled from a fixed seed so that every app shows the same figures.
     hands: [[a,b], ...]. Returns a job: step(ms) counts for about that long (all of it without ms) and
     returns true once done; then result is {win: [], tie: [], boards, exact}. */
  var SAMPLES = 20000;
  function allIn(hands, board) {
    var n = hands.length, need = 5 - board.length, exact = need <= 2 || n === 2;
    var rest = E.unseen(hands.reduce(function (all, h) { return all.concat(h); }, board.slice()));
    var seven = hands.map(function (h) { return h.concat(board, new Array(need).fill(0)); });
    var wins = new Array(n).fill(0), ties = new Array(n).fill(0), scores = new Array(n), boards = 0;
    var at = [], rand = C.rng(1), job = { result: null };
    for (var i = 0; i < need; i++) at.push(i);
    function count() {
      var best = -1, how = 0, p, k;
      for (p = 0; p < n; p++) {
        var seat = seven[p];
        for (k = 0; k < need; k++) seat[2 + board.length + k] = rest[at[k]];
        var v = scores[p] = E.evaluate(seat);
        if (v > best) { best = v; how = 1; } else if (v === best) how++;
      }
      for (p = 0; p < n; p++) if (scores[p] === best) { if (how === 1) wins[p]++; else ties[p]++; }
      boards++;
    }
    /* the next set of places in rest, in order; false after the last */
    function advance() {
      var k = need - 1;
      while (k >= 0 && at[k] === rest.length - need + k) k--;
      if (k < 0) return false;
      at[k]++;
      for (var j = k + 1; j < need; j++) at[j] = at[j - 1] + 1;
      return true;
    }
    function sample() {
      for (var k = 0; k < need; k++) {
        do { at[k] = Math.floor(rand() * rest.length); } while (at.indexOf(at[k]) < k);
      }
    }
    job.step = function (ms) {
      var start = Date.now(), done = job.result !== null;
      while (!done) {
        for (var i = 0; i < 1000 && !done; i++) {
          if (!exact) sample();
          count();
          done = exact ? !advance() : boards === SAMPLES;
        }
        if (ms && Date.now() - start >= ms) break;
      }
      if (done) {
        job.result = {
          win: wins.map(function (w) { return w / boards; }), tie: ties.map(function (t) { return t / boards; }),
          boards: boards, exact: exact
        };
      }
      return done;
    };
    return job;
  }

  /* The board as it stood when betting closed with players all-in and cards still to come, else null.
     t is a finished hand: {players, board, log}. */
  function allInBoard(t) {
    var live = t.players.filter(function (p) { return !p.out && !p.folded; });
    if (live.length < 2 || live.filter(function (p) { return !p.allIn; }).length > 1) return null;
    var last = t.log[t.log.length - 1];
    var board = last ? last.board : [];
    return board.length < 5 ? board : null;
  }

  PC.equity = { equity: equity, fullRange: fullRange, allIn: allIn, allInBoard: allInBoard };
})(window.PC = window.PC || {});
