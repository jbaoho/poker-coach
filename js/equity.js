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


  /* The playground's count. you: [a,b]; opps: a list of [a,b], or null for an opponent who may hold any
     two cards; board: 0 to 5 cards. Every deal is counted when there are 2,000,000 or fewer; otherwise
     20,000 are drawn from seed 1. Besides each player's wins and ties it tallies, for you and every
     opponent, the hand rank they finish with, and for each board card still to come how often it ends
     among the cards that came and how often you won, tied or lost with it. Players: you first.
     job.deals and job.exact are known at once; job.step(ms) counts for about that long and returns true
     when done; job.progress() is the share counted; job.result is {win, tie, deals, exact, ranks, next}. */
  var EXACT_UP_TO = 2000000;
  function choose(n, k) { var r = 1; for (var i = 0; i < k; i++) r = r * (n - i) / (i + 1); return Math.round(r); }
  function playground(you, opps, board) {
    var n = opps.length + 1, need = 5 - board.length;
    var known = you.concat(board);
    opps.forEach(function (o) { if (o) known = known.concat(o); });
    var rest = E.unseen(known), groups = [], total = 1, left = rest.length, k;
    opps.forEach(function (o, i) { if (!o) { groups.push({ size: 2, seat: i + 1 }); total *= choose(left, 2); left -= 2; } });
    if (need) { groups.push({ size: need, seat: 0 }); total *= choose(left, need); }
    var exact = total <= EXACT_UP_TO, deals = exact ? total : SAMPLES;
    var wins = new Array(n).fill(0), ties = new Array(n).fill(0), done = 0, rand = C.rng(1);
    var ranks = [], next = {}, p;
    for (p = 0; p < n; p++) ranks.push(new Array(9).fill(0));
    var seven = [you.concat(board, new Array(need).fill(0))];
    opps.forEach(function (o) { seven.push((o || [0, 0]).concat(board, new Array(need).fill(0))); });
    var job = { result: null, deals: deals, exact: exact };
    var avail = [], at = groups.map(function (g) { var a = []; for (var i = 0; i < g.size; i++) a.push(i); return a; });
    function fill(g) { /* the cards group g may take: those the groups before it left */
      var from = g ? avail[g - 1].filter(function (c) { return at[g - 1].every(function (x) { return avail[g - 1][x] !== c; }); }) : rest;
      avail[g] = from;
    }
    for (k = 0; k < groups.length; k++) fill(k);
    function place(g, cards) {
      var seat = groups[g].seat;
      if (seat) { seven[seat][0] = cards[0]; seven[seat][1] = cards[1]; }
      else for (var i = 0; i < cards.length; i++) for (var s = 0; s < n; s++) seven[s][2 + board.length + i] = cards[i];
    }
    function count(cards) {
      var best = -1, how = 0, scores = [], q;
      for (q = 0; q < n; q++) {
        var v = scores[q] = E.evaluate(seven[q]);
        ranks[q][E.category(v)]++;
        if (v > best) { best = v; how = 1; } else if (v === best) how++;
      }
      for (q = 0; q < n; q++) if (scores[q] === best) { if (how === 1) wins[q]++; else ties[q]++; }
      var youWon = scores[0] === best ? (how === 1 ? 'w' : 't') : 'l';
      for (q = 0; q < cards.length; q++) {
        var t = next[cards[q]] || (next[cards[q]] = { n: 0, win: 0, tie: 0 });
        t.n++;
        if (youWon === 'w') t.win++; else if (youWon === 't') t.tie++;
      }
      done++;
    }
    function load() { for (var g = 0; g < groups.length; g++) place(g, at[g].map(function (x) { return avail[g][x]; })); }
    function advance() {
      for (var g = groups.length - 1; g >= 0; g--) {
        var a = at[g], size = a.length, j = size - 1;
        while (j >= 0 && a[j] === avail[g].length - size + j) j--;
        if (j < 0) continue;
        a[j]++;
        for (var m = j + 1; m < size; m++) a[m] = a[m - 1] + 1;
        for (var h = g + 1; h < groups.length; h++) { at[h] = at[h].map(function (_, i) { return i; }); fill(h); }
        return true;
      }
      return false;
    }
    function sample() {
      var pool = rest.slice(), c = 0, g, i;
      for (g = 0; g < groups.length; g++) {
        var cards = [];
        for (i = 0; i < groups[g].size; i++) {
          var j = c + Math.floor(rand() * (pool.length - c)), t = pool[j]; pool[j] = pool[c]; pool[c] = t; cards.push(t); c++;
        }
        place(g, cards);
      }
    }
    var first = true;
    job.progress = function () { return Math.min(1, done / deals); };
    job.step = function (ms) {
      var start = Date.now(), finished = job.result !== null;
      while (!finished) {
        for (var i = 0; i < 500 && !finished; i++) {
          if (exact) { if (first) { load(); first = false; } else { advance(); load(); } } else sample();
          var cards = need ? seven[0].slice(2 + board.length) : [];
          count(cards);
          finished = done === deals;
        }
        if (ms && Date.now() - start >= ms) break;
      }
      if (finished) {
        job.result = {
          win: wins.map(function (w) { return w / deals; }), tie: ties.map(function (t) { return t / deals; }),
          wins: wins, ties: ties, deals: deals, exact: exact, ranks: ranks, next: next
        };
      }
      return finished;
    };
    return job;
  }

  /* Cards that put you ahead of every opponent on the next card, when you are not already ahead. Needs the
     flop or turn and every opponent's two cards; hands is [you, ...opponents]. */
  function outs(hands, board) {
    if (board.length < 3 || board.length > 4) return [];
    function lead(b) {
      var mine = E.evaluate(hands[0].concat(b));
      return hands.slice(1).every(function (h) { return mine > E.evaluate(h.concat(b)); });
    }
    if (lead(board)) return [];
    return E.unseen(hands.reduce(function (all, h) { return all.concat(h); }, board.slice())).filter(function (c) { return lead(board.concat(c)); });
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

  PC.equity = { equity: equity, fullRange: fullRange, allIn: allIn, allInBoard: allInBoard, playground: playground, outs: outs, SAMPLES: SAMPLES, EXACT_UP_TO: EXACT_UP_TO, choose: choose };
})(window.PC = window.PC || {});
