/* Checks from the approved plan, on tests.html. Expected values are typed by hand. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator, S = PC.settings, B = PC.bots, T = PC.engine.Table, K = PC.coach;
  var tests = [];
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function equal(actual, expected, what) {
    var a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a !== b) throw new Error((what ? what + ': ' : '') + 'expected ' + b + ', got ' + a);
  }
  function ok(value, what) { if (!value) throw new Error(what); }
  var h = C.parseAll;
  function ev(s) { return E.evaluate(h(s)); }

  /* Acceptance check 10: every hand rank. */
  test('each hand rank is named', function () {
    [['As Ks Qs Js Ts 2h 3d', 'a royal flush'], ['9h 8h 7h 6h 5h 5d 5c', 'a straight flush, nine high'],
      ['Qs Qh Qd Qc 4s 4h 2d', 'four queens'], ['Ks Kh Kd 8c 8s 2h 3d', 'a full house, kings full of eights'],
      ['Ad Jd 8d 5d 2d Kc Qh', 'a flush, ace high'], ['Ts 9h 8d 7c 6s 2h 2d', 'a straight, ten high'],
      ['7s 7h 7d Kc 3s 2h 9d', 'three sevens'], ['As Ah 9d 9c 4s 4h 2d', 'two pair, aces and nines'],
      ['Js Jh Ad 8c 3s 2h 5d', 'a pair of jacks'], ['Ah Jd 9c 6s 2h 3d 4c', 'ace high']
    ].forEach(function (row) { equal(E.name(ev(row[0])), row[1], row[0]); });
  });
  test('the hand ranks beat each other in order', function () {
    var best = ['As Ks Qs Js Ts', 'Qs Qh Qd Qc 4s', 'Ks Kh Kd 8c 8s', 'Ad Jd 8d 5d 2d', 'Ts 9h 8d 7c 6s', '7s 7h 7d Kc 3s', 'As Ah 9d 9c 4s', 'Js Jh Ad 8c 3s', 'Ah Jd 9c 6s 2h'];
    for (var i = 1; i < best.length; i++) ok(ev(best[i - 1]) > ev(best[i]), best[i - 1] + ' should beat ' + best[i]);
  });
  test('the wheel is a five-high straight, below six high', function () {
    equal(E.name(ev('As 2h 3d 4c 5s 9h Kd')), 'a straight, five high');
    ok(ev('2h 3d 4c 5s 6h') > ev('As 2h 3d 4c 5s'), 'six high beats the wheel');
  });
  test('kickers decide equal pairs and equal hands tie', function () {
    ok(ev('As Kh 7d 5c 2s') > ev('Ad Qh 7s 5d 2c') , 'king kicker beats queen');
    ok(ev('Ks Kh Ad 7c 2s') > ev('Kd Kc Qd 7h 2c'), 'pair of kings, ace kicker');
    equal(ev('As Kh Qd 7c 2s 3h 4d') === ev('Ad Kc Qs 7h 2c 3s 4c'), true, 'same five cards tie');
  });

  /* Acceptance check 10: outs and the 35.0% figure. */
  test('flush draw 9 outs, open-ended 8, gutshot 4', function () {
    equal(E.draws(h('Ah Qh'), h('Kh 7h 2c')).outs.length, 9, 'flush draw');
    equal(E.draws(h('Qc Jd'), h('Ts 9d 3c')).outs.length, 8, 'open-ended');
    equal(E.draws(h('Qc Jd'), h('9s 8d 3c')).outs.length, 4, 'gutshot');
  });
  test('9 outs with two cards to come is 35.0%', function () {
    equal((E.hitChance(9, 47, 2) * 100).toFixed(1), '35.0');
  });
  test('the best hand on 5-6-7-8-2 is a ten-high straight', function () {
    equal(E.name(E.nuts(h('5d 6c 7h 8s 2c')).score), 'a straight, ten high');
  });

  /* Acceptance check 10: equity. */
  test('aces against kings preflop win 82% give or take 2', function () {
    var eq = PC.equity.equity(h('As Ah'), [], [[{ cards: h('Ks Kd'), w: 1 }]], { iterations: 40000, ms: 0, rand: C.rng(7) });
    ok(Math.abs(eq - 0.82) <= 0.02, 'equity was ' + (eq * 100).toFixed(1) + '%');
  });

  /* Acceptance checks 4 and 10: chips, with the $2.00 chip dropped as answered on the plan. */
  function counts(list) { return list.map(function (x) { return x.count; }); }
  test('a $10 buy-in starts as 10, 10, 8, 5 and 4 chips', function () {
    var d = S.defaults();
    equal(counts(S.startingStack(1000, d.chips)), [10, 10, 8, 5, 4]);
  });
  test('a stack after the big blind keeps the same mix of chips', function () {
    equal(counts(S.rack(990, S.defaults().chips)), [10, 9, 8, 5, 4]);
  });
  test('a bet is drawn with the fewest chips, largest first', function () {
    var got = S.breakdown(290, S.defaults().chips).map(function (x) { return x.chip.name + ' ' + x.count; });
    equal(got, ['black 2', 'green 1', 'blue 1', 'red 1', 'white 1']);
  });
  test('settings that cannot be played are refused', function () {
    var s = S.defaults(); s.bigBlind = 12;
    equal(S.problem(s), 'Blinds and buy-in must be multiples of the smallest chip, $0.05.');
    equal(S.problem(S.defaults()), '');
  });

  /* Acceptance check 5: betting, side pots, split pots. */
  function table(stacks, deal, button) {
    var t = new T(stacks.map(function (s, i) { return { name: 'P' + i, stack: s }; }), { smallBlind: 5, bigBlind: 10, unit: 5, button: button });
    /* deck order: one card each from the seat after the button, twice, then the board */
    var n = stacks.length, first = [], second = [];
    for (var k = 1; k <= n; k++) { var cards = h(deal.hands[(button + 1 + k) % n]); first.push(cards[0]); second.push(cards[1]); }
    t.startHand({ deck: first.concat(second, h(deal.board)) });
    return t;
  }
  function stacks(t) { return t.players.map(function (p) { return p.stack; }); }

  test('three all-ins make a main pot and a side pot, and the excess goes back', function () {
    /* button is seat 0 after the deal moves it from 2 */
    var t = table([100, 300, 500], { hands: ['As Ad', 'Ks Kd', 'Qs Qd'], board: '2c 7h 9s 3d 4c' }, 2);
    t.act({ type: 'raise', to: 100 });
    t.act({ type: 'raise', to: 300 });
    t.act({ type: 'call' });
    equal(t.over, true, 'hand over');
    equal(stacks(t), [300, 400, 200]);
  });
  test('equal hands split the pot, the odd chip to the first winner left of the button', function () {
    var t = table([1000, 1000, 1000], { hands: ['As Kd', '7c 2d', 'Ad Ks'], board: 'Qs Jh Td 3c 4h' }, 2);
    t.act({ type: 'call' });
    t.act({ type: 'fold' }); /* the small blind leaves 5 cents behind */
    t.act({ type: 'check' });
    while (!t.over) t.act({ type: 'check' });
    equal(stacks(t), [1000, 995, 1005]);
  });
  test('the minimum raise is the last raise', function () {
    var t = table([1000, 1000, 1000], { hands: ['As Ad', 'Ks Kd', 'Qs Qd'], board: '2c 7h 9s 3d 4c' }, 2);
    equal(t.legal().minTo, 20);
    t.act({ type: 'raise', to: 50 });
    equal(t.legal().minTo, 90);
  });
  test('a short all-in does not let the raiser raise again', function () {
    var t = table([1000, 130, 1000], { hands: ['As Ad', 'Ks Kd', 'Qs Qd'], board: '2c 7h 9s 3d 4c' }, 2);
    t.act({ type: 'raise', to: 100 });
    t.act({ type: 'raise', to: 130 });
    t.act({ type: 'call' });
    equal(t.legal().canRaise, false);
  });
  test('the big blind may still raise when everyone limps', function () {
    var t = table([1000, 1000, 1000], { hands: ['As Ad', 'Ks Kd', 'Qs Qd'], board: '2c 7h 9s 3d 4c' }, 2);
    t.act({ type: 'call' });
    t.act({ type: 'call' });
    equal([t.toAct, t.legal().canRaise, t.street], [2, true, 0]);
  });
  test('the button moves on each hand', function () {
    var t = table([1000, 1000, 1000], { hands: ['As Ad', 'Ks Kd', 'Qs Qd'], board: '2c 7h 9s 3d 4c' }, 2);
    while (!t.over) t.act({ type: 'fold' });
    t.startHand();
    equal(t.button, 1);
  });

  /* Acceptance check 6: the coach's questions follow the approved flow. */
  function ids(list) { return list.map(function (q) { return q.key.replace(/^s\d(b\d+)?/, ''); }); }
  var seen = { known: function () { return true; } };
  test('the coach asks the planned questions on each street', function () {
    var t = table([1000, 1000, 1000], { hands: ['Qc Jd', 'Ks Kd', '2s 2d'], board: 'Ts 9d 3c 3d 4c' }, 2);
    t.players.forEach(function (p) { p.style = 'shark'; });
    equal(ids(K.questions(t, 0, seen)), ['strength', 'seat'], 'preflop');
    t.act({ type: 'call' }); t.act({ type: 'call' }); t.act({ type: 'check' });
    t.act({ type: 'bet', to: 30 }); t.act({ type: 'fold' });
    var flop = K.questions(t, 0, seen);
    equal(ids(flop), ['have', 'texture', 'outs', 'chance', 'price', 'worth', 'read'], 'flop');
    equal(flop[2].choices[flop[2].answer], '8', 'outs answer');
    equal(flop[4].choices[flop[4].answer], '33%', 'price of $0.30 into $0.60');
    t.act({ type: 'call' });
    t.act({ type: 'check' }); t.act({ type: 'check' });
    t.act({ type: 'check' });
    equal(ids(K.questions(t, 0, seen)), ['have', 'nuts', 'plan'], 'river with no bet');
  });
  test('bluffing into a Station is graded a mistake', function () {
    var t = table([1000, 1000], { hands: ['7c 2d', 'Ks 9d'], board: 'As Kd 9c 4h 3s' }, 1);
    t.players[1].style = 'station';
    t.act({ type: 'call' }); t.act({ type: 'check' });
    t.act({ type: 'check' });
    var g = K.grade(K.advise(t, 0, seen), 'bet');
    equal(g.grade, 'Mistake');
    ok(/Station .* bluff cannot work/.test(g.reason), 'the reason should be the Station, got: ' + g.reason);
  });
  test('folding when checking is free is graded a mistake', function () {
    var g = K.grade({ best: 'check', ok: [], toCall: 0, why: '' }, 'fold');
    equal(g.grade, 'Mistake');
    ok(/Checking was free/.test(g.reason), 'the reason should be the free check, got: ' + g.reason);
  });

  /* Acceptance check 8: bots play as often as their style says, over 2,000 hands. */
  function simulate(hands, seed) {
    var rand = C.rng(seed);
    var players = B.ORDER.map(function (s) { return { name: s, style: s, stack: 1000 }; });
    var t = new T(players, { smallBlind: 5, bigBlind: 10, unit: 5, rand: rand });
    var played = players.map(function () { return 0; }), raised = players.map(function () { return 0; });
    for (var i = 0; i < hands; i++) {
      players.forEach(function (p) { p.stack = 1000; });
      t.startHand();
      while (!t.over) t.act(B.decide(t, rand));
      players.forEach(function (p, seat) {
        if (t.log.some(function (e) { return e.seat === seat && e.street === 0 && (e.type === 'call' || e.type === 'raise'); })) played[seat]++;
        if (t.log.some(function (e) { return e.seat === seat && e.street === 0 && e.type === 'raise'; })) raised[seat]++;
      });
      var total = players.reduce(function (a, p) { return a + p.stack; }, 0);
      if (total !== 4000) throw new Error('chips changed hands wrongly: ' + total);
    }
    var out = {};
    B.ORDER.forEach(function (s, seat) { out[s] = { played: played[seat] / hands * 100, raised: raised[seat] / hands * 100 }; });
    return out;
  }
  /* Approved plan POC-9, check 7: targets typed from it. */
  test('each style plays within 5 points and raises within 4 of its targets over 2,000 hands', function () {
    var rates = simulate(2000, 11), targets = { rock: [12, 8], shark: [22, 18], station: [45, 5], maniac: [60, 40] };
    var text = Object.keys(targets).map(function (s) {
      return s + ' ' + rates[s].played.toFixed(1) + '/' + rates[s].raised.toFixed(1) + ' (target ' + targets[s].join('/') + ')';
    }).join(', ');
    Object.keys(targets).forEach(function (s) {
      ok(Math.abs(rates[s].played - targets[s][0]) <= 5 && Math.abs(rates[s].raised - targets[s][1]) <= 4, text);
    });
    return text;
  });

  /* POC-9: the type guess must be clear and fair. Six seats, types dealt as the Play screen deals them. */
  function session(rand) {
    var styles = C.shuffle(B.ORDER.slice(), rand).concat(C.shuffle(B.ORDER.slice(), rand)).slice(0, 5);
    var players = [{ name: 'You', style: 'shark', stack: 1000 }].concat(styles.map(function (s, i) {
      return { name: B.NAMES[i], style: s, stack: 1000, seen: K.newSeen() };
    }));
    return new T(players, { smallBlind: 5, bigBlind: 10, unit: 5, rand: rand });
  }
  test('a player checked as clear reads as their true type at least 90% of the time', function () {
    var rand = C.rng(23), right = {}, total = {};
    B.ORDER.forEach(function (s) { right[s] = 0; total[s] = 0; });
    for (var n = 0; n < 300; n++) {
      var t = session(rand), done = {};
      for (var hand = 0; hand < 60; hand++) {
        t.players.forEach(function (p) { p.stack = 1000; });
        t.startHand();
        while (!t.over) t.act(B.decide(t, rand));
        t.players.forEach(function (p, seat) {
          if (!seat || done[seat]) return;
          K.observe(p.seen, t.log, seat);
          var r = K.read(p.seen);
          if (r.state !== 'clear') return;
          done[seat] = true; total[p.style]++;
          if (r.lead === p.style) right[p.style]++;
        });
      }
    }
    var text = B.ORDER.map(function (s) { return s + ' ' + (right[s] / total[s] * 100).toFixed(1) + '% of ' + total[s]; }).join(', ');
    B.ORDER.forEach(function (s) { ok(total[s] > 200 && right[s] / total[s] >= 0.9, text); });
    return text;
  });
  test('no coach text names a hidden, unguessed type over 300 hands', function () {
    var rand = C.rng(31), t = session(rand), texts = 0;
    var hidden = { known: function () { return false; }, guess: function () { return ''; }, seen: function (s) { return t.players[s].seen; }, rand: rand };
    function check(text) { texts++; ok(!/\b(rock|shark|station|maniac)\b/i.test(text), 'names a type: ' + text); }
    for (var hand = 0; hand < 300; hand++) {
      t.players.forEach(function (p) { p.stack = 1000; });
      t.startHand();
      var asked = false;
      while (!t.over) {
        var move = B.decide(t, rand);
        /* one full coaching per hand keeps the run short */
        if (t.toAct === 0 && !asked) {
          asked = true;
          K.questions(t, 0, hidden).forEach(function (q) { check([q.prompt, q.why, q.hint].concat(q.choices).join(' ')); });
          var advice = K.advise(t, 0, hidden);
          check(advice.why);
          ['fold', 'call', 'raise'].forEach(function (m) { check(K.grade(advice, m).reason); });
        }
        t.act(move);
      }
      t.players.forEach(function (p, seat) { if (seat) K.observe(p.seen, t.log, seat); });
    }
    return texts + ' texts';
  });
  test('the coach grades a bluff with your guess, and says so', function () {
    var t = table([1000, 1000], { hands: ['7c 2d', 'Ks 9d'], board: 'As Kd 9c 4h 3s' }, 1);
    t.players[1].style = 'rock';
    t.act({ type: 'call' }); t.act({ type: 'check' });
    t.act({ type: 'check' });
    var guess = '';
    var ctx = { known: function () { return false; }, guess: function () { return guess; }, rand: C.rng(5) };
    var mixed = K.advise(t, 0, ctx);
    ok(/all four types evenly/.test(mixed.why), mixed.why);
    guess = 'station';
    var g = K.grade(K.advise(t, 0, ctx), 'bet');
    equal(g.grade, 'Mistake');
    ok(/You guess P1 is a Station/.test(g.reason), g.reason);
  });
  test('a type is too early under 25 hands and clear at 60 whatever the evidence', function () {
    var seen = K.newSeen();
    seen.hands = 24; seen.played = 24; seen.raised = 24; seen.bet = 20;
    equal(K.read(seen).state, 'early');
    /* halfway between the types, so no type gets 9 times ahead */
    equal(K.read({ hands: 25, played: 5, raised: 3, bet: 0, check: 0, raise: 0, call: 0, fold: 0 }).state, 'leaning');
    equal(K.read({ hands: 60, played: 12, raised: 4, bet: 0, check: 0, raise: 0, call: 0, fold: 0 }).state, 'clear');
  });

  /* Acceptance check 9: the plan's 24 lessons play, and what they state is true. */

  /* The two-card hands a code stands for, leaving out any holding a known card:
     'AA', 'AK', 'AKs' (suited), 'AKo' (offsuit), or two exact cards such as 'Qs9h'. */
  function hands(code, known) {
    var out = [], ranks = '23456789TJQKA';
    function free(c) { return known.indexOf(c) < 0; }
    if (code.length === 4) {
      var exact = [C.parse(code.slice(0, 2)), C.parse(code.slice(2))];
      return exact.every(free) ? [exact] : [];
    }
    var high = ranks.indexOf(code[0]) + 2, low = ranks.indexOf(code[1]) + 2;
    if (high < 2 || low < 2) throw new Error('unknown hand code ' + code);
    C.deck().forEach(function (a) {
      C.deck().forEach(function (b) {
        if (C.rank(a) !== high || C.rank(b) !== low || a === b || (high === low && a > b)) return;
        var suited = C.suit(a) === C.suit(b);
        if ((code[2] === 's' && !suited) || (code[2] === 'o' && suited)) return;
        if (free(a) && free(b)) out.push([a, b]);
      });
    });
    return out;
  }
  function every(codes, known) {
    return codes.reduce(function (all, code) { return all.concat(hands(code, known)); }, []);
  }
  /* combos: {'KK 88 33': 9} counts what is left once your cards and the board are gone */
  function combos(run, stated) {
    var known = run.table.players[0].hole.concat(run.table.board), out = {};
    Object.keys(stated).forEach(function (codes) { out[codes] = every(codes.split(' '), known).length; });
    return out;
  }
  /* equity: {vs: ['KK', 'AK'], is: 39} is your percentage against those hands; 2 points either way pass */
  function equity(run, stated) {
    var me = run.table.players[0], board = run.table.board;
    var range = every(stated.vs, me.hole.concat(board)).map(function (cards) { return { cards: cards, w: 1 }; });
    if (!range.length) throw new Error('no hand left in ' + stated.vs.join(' '));
    var real = PC.equity.equity(me.hole, board, [range], { iterations: 40000, ms: 0, rand: C.rng(7) }) * 100;
    return { vs: stated.vs, is: Math.abs(real - stated.is) <= 2 ? stated.is : Math.round(real) };
  }

  /* bet: the bet a decision talks about, when it is not one you are facing */
  function facts(run, stated) {
    var t = run.table, me = t.players[0], flop = t.board.length >= 3;
    var toCall = !t.over && t.toAct === 0 ? t.legal().toCall : 0;
    var outs = flop ? E.draws(me.hole, t.board).outs.length : 0;
    /* facing a bet, the pot before it is what was there without your call's worth */
    var bet = stated.bet || toCall, pot = stated.bet ? t.pot() : t.pot() - toCall;
    function share(of) { return bet ? Math.round(of * 100) : 0; }
    var behind = t.players.filter(function (p, i) { return i && !p.out && !p.folded; }).map(function (p) { return p.stack; });
    return {
      bet: stated.bet,
      mdf: share(pot / (pot + bet)),
      breakeven: share(bet / (pot + bet)),
      bluffShare: share(bet / (pot + 2 * bet)),
      spr: Math.round(Math.min(me.stack, Math.max.apply(null, behind)) / t.pot() * 10) / 10,
      combos: stated.combos ? combos(run, stated.combos) : null,
      equity: stated.equity ? equity(run, stated.equity) : null,
      hand: E.describe(me.hole, t.board),
      outs: outs,
      price: toCall ? Math.round(toCall / (t.pot() + toCall) * 100) : 0,
      chance: outs ? (E.hitChance(outs, 50 - t.board.length, 5 - t.board.length) * 100).toFixed(1) + '%' : '',
      nuts: flop ? E.name(E.nuts(t.board).score) : ''
    };
  }
  function winners(run) {
    var t = run.table, board = C.parseAll(run.lesson.board);
    var scores = t.players.map(function (p) { return p.folded ? -1 : E.evaluate(p.hole.concat(board)); });
    var best = Math.max.apply(null, scores);
    return scores.map(function (v, i) { return v === best ? i : -1; }).filter(function (i) { return i >= 0; });
  }
  /* POC-9 plan: Novice and Intermediate hold the first 24 lessons, four to a track */
  function inLevel(id) { return PC.lessons.filter(function (l) { return l.level === id; }); }
  test('Novice and Intermediate hold twelve lessons each, in tracks of four', function () {
    var sizes = PC.lesson.LEVELS.slice(0, 2).map(function (v) {
      return v.tracks.map(function (name) { return inLevel(v.id).filter(function (l) { return l.track === name; }).length; });
    });
    equal(sizes, [[4, 4, 4], [4, 4, 4]]);
    equal(PC.lesson.LEVELS.map(function (v) { return v.id; }), ['novice', 'intermediate', 'advanced']);
  });
  /* POC-9 plan: the six Advanced tracks, four lessons each */
  test('Advanced holds six tracks of four lessons', function () {
    equal(PC.lesson.LEVELS[2].tracks.map(function (name) { return inLevel('advanced').filter(function (l) { return l.track === name; }).length; }), [4, 4, 4, 4, 4, 4]);
  });
  /* saved progress is kept by lesson id */
  test('the first 24 lessons keep their ids', function () {
    equal(inLevel('novice').concat(inLevel('intermediate')).map(function (l) { return l.id; }),
      ['showdown', 'seats', 'split', 'fullhand', 'ak-early', 'seven-two', 'eights', 'jt-suited', 'nut-flush', 'open-ended', 'paired', 'board-straight',
        'flush-rock', 'flush-station', 'gutshot', 'oesd-small', 'read-rock', 'read-maniac', 'read-station', 'read-trapper', 'queens-ace', 'draw-maniac', 'set-station', 'river-bluff']);
  });

  /* What a lesson must be at its level. Returns what is wrong with it. */
  function faults(l) {
    var out = [], list = PC.lesson.decisions(l), advanced = l.level === 'advanced';
    var big = (l.blinds || [5, 10])[1];
    [].concat(l.stacks || 1000).forEach(function (s) {
      /* a televised hand keeps the depth it was really played at */
      if (s < 20 * big || (s > 150 * big && !l.televised)) out.push('a stack of ' + s / big + ' big blinds');
    });
    if (Array.isArray(l.stacks) && l.stacks.length !== l.holes.length) out.push('not one stack per seat');
    if (advanced ? list.length < 3 || list.length > 5 : list.length < 2) out.push(list.length + ' decisions');
    if (advanced && !list.some(function (d) {
      return Object.keys(d.fact || {}).some(function (k) { return ['outs', 'chance', 'price', 'combos', 'mdf', 'breakeven', 'bluffShare', 'spr', 'equity'].indexOf(k) >= 0; });
    })) out.push('no checked number');
    list.forEach(function (d) {
      var sentences = d.why.split(/[.!?](?:\s|$)/).filter(Boolean).length;
      if (advanced ? d.choices.length !== 4 : d.choices.length !== 3) out.push(d.choices.length + ' choices');
      if (!(d.a >= 0 && d.a < d.choices.length)) out.push('the answer is not one of the choices');
      if (sentences < 2 || sentences > 4) out.push('a reason of ' + sentences + ' sentences');
    });
    return out;
  }
  test('every lesson has the decisions, choices and stacks its level asks for', function () {
    PC.lessons.forEach(function (l) { equal(faults(l), [], l.id); });
  });
  test('every lesson plays through its script with no card dealt twice', function () {
    PC.lessons.forEach(function (l) {
      var cards = C.parseAll(l.holes.join(' ') + ' ' + l.board);
      equal(cards.filter(function (c, i) { return cards.indexOf(c) !== i; }), [], l.id);
      var run = new PC.lesson.Run(l);
      while (!run.done()) {
        if (run.step().q) run.answer(run.step().a);
        run.next();
      }
      equal(PC.lesson.score(l, run.picks), PC.lesson.decisions(l).length, l.id);
    });
  });
  /* Plays a lesson, comparing everything it states with the table. */
  function checkFacts(l) {
    var run = new PC.lesson.Run(l), checked = 0;
    while (!run.done()) {
      var d = run.step();
      if (d.q) {
        var real = facts(run, d.fact || {}), text = d.q + ' ' + d.choices.join(' ') + ' ' + d.why;
        Object.keys(d.fact || {}).forEach(function (k) {
          equal(d.fact[k], k === 'winners' ? winners(run) : real[k], l.id + ' ' + k);
          if (k !== 'bet') checked++;
        });
        /* a number of outs or a percentage in the words must be one the decision declares */
        (text.match(/\d+ outs/g) || []).forEach(function (m) { equal(parseInt(m, 10), (d.fact || {}).outs, l.id + ' says ' + m); });
        if (d.fact && d.fact.chance) ok(d.why.indexOf(d.fact.chance) >= 0 || /About/.test(d.choices[d.a]), l.id + ' does not say its chance');
        run.answer(d.a);
      }
      run.next();
    }
    return checked;
  }
  test('stated hands, outs, odds and winners match the evaluator', function () {
    return PC.lessons.reduce(function (sum, l) { return sum + checkFacts(l); }, 0) + ' facts';
  });

  /* POC-9 plan's advanced format, on its own example: Moneymaker against Farha, 2003,
     K-7 against Q-9 on 9-2-6-8, at $0.05/$0.10. Stacks and bet sizes here are not the televised ones. */
  var deep = {
    id: 'format', level: 'advanced', styles: ['shark'], button: 0, blinds: [5, 10], stacks: [1500, 1200],
    holes: ['Ks 7h', 'Qs 9h'], board: '9s 2d 6s 8s 3h',
    steps: ['0:r30', '1:c',
      { q: 'You have king high on the flop. How many of the Q-9 hands like theirs are left?', choices: ['16', '12', '9', '6'], a: 1,
        why: 'One nine is on the board. That leaves four queens and three nines.', fact: { combos: { Q9: 12 } } },
      '1:k', '0:k', '1:k',
      { q: 'The turn gives you a draw and Ava checks. A pot-size bet needs folds how often?', choices: ['25%', '33%', '50%', '67%'], a: 2,
        why: 'You risk one pot to win one pot, so it must work half the time. Your own draw arrives 32.6% of the time.', fact: { bet: 60, breakeven: 50, mdf: 50, bluffShare: 33, spr: 19.5, outs: 15, chance: '32.6%', equity: { vs: ['Qs9h'], is: 39 } } },
      '0:r60',
      { q: 'You bet the pot. What is the stack-to-pot ratio now?', choices: ['9.8', '4.0', '19.5', '1.0'], a: 0,
        why: 'The pot doubled and the shorter stack did not move. The ratio is that stack divided by the pot.', fact: { spr: 9.8 } }]
  };
  test('an advanced lesson with its own stacks has its numbers checked', function () {
    equal(faults(deep), []);
    var run = new PC.lesson.Run(deep);
    equal([run.table.players[0].stack + run.table.players[0].committed, run.table.players[1].stack + run.table.players[1].committed], [1500, 1200]);
    equal(checkFacts(deep), 9);
  });
  /* POC-9 plan: defend, break-even and bluff shares when facing a half-pot bet; set and AK combos on K-8-3 */
  test('facing a half-pot bet and counting combos on K-8-3', function () {
    var run = new PC.lesson.Run({ id: 'k83', styles: ['shark'], button: 0, holes: ['Ah Qh', 'Ks Jd'], board: 'Kd 8c 3s 4h 2d', steps: [] });
    ['0:c', '1:k', '1:r10'].forEach(function (m) { run.move(m); });
    var real = facts(run, { combos: { 'KK 88 33': 0, AK: 0, AA: 0, AKs: 0, AKo: 0 } });
    equal([real.mdf, real.breakeven, real.bluffShare], [67, 33, 25]);
    equal(real.combos, { 'KK 88 33': 9, AK: 9, AA: 3, AKs: 2, AKo: 7 });
    equal(combos({ table: { players: [{ hole: h('7c 2d') }], board: h('Kd 8c 3s') } }, { AK: 0 }), { AK: 12 });
  });
  test('a stack outside 20 to 150 big blinds or a short advanced lesson is faulted', function () {
    var bad = Object.assign({}, deep, { stacks: [190, 1510], steps: deep.steps.slice(0, 5) });
    equal(faults(bad), ['a stack of 19 big blinds', 'a stack of 151 big blinds', '1 decisions']);
  });
  /* POC-9 plan: choices reshuffle on each try, and a saved pick names the choice, not its place */
  test('choices are reshuffled on each try and picks name the written choice', function () {
    var l = PC.lessons[0], rand = C.rng(3), first = {};
    for (var i = 0; i < 60; i++) {
      var run = new PC.lesson.Run(l, rand);
      while (!run.step().q) run.next();
      equal(run.order().slice().sort(), [0, 1, 2], 'every choice is shown once');
      first[run.order()[0]] = true;
      var shownFirst = run.order()[0];
      run.answer(shownFirst);
      equal(run.picks, [shownFirst]);
    }
    equal(Object.keys(first).sort(), ['0', '1', '2'], 'each choice leads on some try');
  });
  test('a half-answered lesson resumes at the next decision', function () {
    var l = PC.lessons.filter(function (x) { return x.id === 'draw-maniac'; })[0];
    var run = PC.lesson.resume(l, [0, 1]);
    while (!run.step().q) run.next();
    equal([run.picks, run.table.street], [[0, 1], 3]);
  });

  /* All-in odds at the table. The two figures are the ones the approved plan names, counted over every board. */
  test('all-in before the flop, aces against kings show 81.7% and 17.8%', function () {
    var job = PC.equity.allIn([h('As Ah'), h('Ks Kd')], []);
    job.step();
    equal(job.result.win.map(function (w) { return (w * 100).toFixed(1); }), ['81.7', '17.8']);
    equal([job.result.boards, job.result.exact], [1712304, true]);
  });
  test('all-in odds count every board after the flop and sample 20,000 for three before it', function () {
    var river = PC.equity.allIn([h('As Ah'), h('Ks Kd')], h('2c 7d 9s Jc'));
    river.step();
    /* 44 unseen cards, and only Kh or Kc saves the kings */
    equal([river.result.boards, (river.result.win[1] * 44).toFixed(3)], [44, '2.000']);
    var three = PC.equity.allIn([h('As Ah'), h('Ks Kd'), h('7h 8h')], []);
    three.step();
    equal([three.result.boards, three.result.exact], [20000, false]);
  });
  test('the odds are shown only when betting closed all-in with cards to come', function () {
    var t = new T([{ name: 'A', stack: 1000 }, { name: 'B', stack: 1000 }], { smallBlind: 5, bigBlind: 10, unit: 5 });
    t.startHand();
    t.act({ type: 'raise', to: 1000 });
    t.act({ type: 'call' });
    equal(PC.equity.allInBoard(t), []);
    t.players.forEach(function (p) { p.stack = 1000; });
    t.startHand();
    while (!t.over) t.act({ type: t.legal().canCheck ? 'check' : 'call' });
    equal(PC.equity.allInBoard(t), null);
  });

  /* Friends' rooms: a shuffle every player can check, a dealer that sends each player only their own cards,
     room codes for up to ten seats, and saved characters. */
  var D = PC.deal, R = PC.room;

  function ascii(text) { return new Uint8Array(text.split('').map(function (c) { return c.charCodeAt(0); })); }
  /* FIPS 180-4's published SHA-256 examples */
  test('SHA-256 gives the published digests', function () {
    [['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
      ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
      [new Array(1000001).join('a'), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0']
    ].forEach(function (row) { equal(D.hex(D.sha256(ascii(row[0]))), row[1], row[0].length + ' bytes'); });
  });
  /* the decks were worked out by a separate implementation of the same stream and shuffle */
  test('a fixed secret deals a typed deck, and player bytes change it', function () {
    var secret = new Uint8Array(32).map(function (x, i) { return i; });
    equal(D.deck(secret), h('Ac Ks 4s 3h Kc Qd 4h 4d 5s 2h 5h 7d 9c Qh Ad 6h 3c 5d Kh 5c Kd Jc 9d Jh 7c 4c 8c 2s Jd 8d Js 6c Qs Td 9h 3d 8h Th Ts Tc 6d 8s 2c 2d 7s 3s 9s 6s As Ah Qc 7h'));
    equal(D.deck(secret, [new Uint8Array(16).fill(0xaa), new Uint8Array(16).fill(0xbb)]),
      h('3c Ts 2h 4h 2s Qh 9d Ad 2c Qs 3d 4s 5d Js 7h 6h 4d 9h Jd Tc Kd 7s 9c Ah 6s 8s 7c 5s Ac 7d Kh Jh 3h Kc 8c 8h Jc Ks 3s Th 2d 5h 4c 6d 9s Qd 6c Qc Td As 8d 5c'));
  });
  /* also from a separate implementation: any other program must be able to check a deal */
  test('a sealed deal follows typed values', function () {
    var secret = new Uint8Array(32).map(function (x, i) { return i; });
    var seals = D.seals(secret), sealed = D.deck(secret);
    equal([D.salt(secret, 0), seals[0], seals[52], D.fingerprint(seals)], ['1b170dcb8d81735abf2c1e096158e067',
      '222a9908a3d4f5838b95c56235ab3cecc4a9aa221849a391093afb94346bddce',
      '170f91a0a8076437e4a64300c5b50f34ae3001e1eca6427cabbf614340bbc875',
      '3633f361ca4e741a6ecab176a1fd4b02da29023ab6631db2bed5c5049459aa8d']);
    /* this secret leaves two cards at their own number: sealed alike under both, they would be readable */
    equal(seals.filter(function (s, i) { return seals.indexOf(s) === i; }).length, 104);
    var order = D.arrange(seals, [new Uint8Array(16).fill(0xaa), new Uint8Array(16).fill(0xbb)]);
    equal(order.map(function (at) { return sealed[at]; }),
      h('8c Td 3d Jc 3h 8h Jd 8s 5h 6d Tc Ts Ks 5d 6s 3c Kc Ad 2d 2s As Kh 6c 4c 4s 7d 7h Ah 2h 2c Jh 9s Js 5c 9d Qs Qc Qh 4h 3s 8d Th Ac Kd 9c 7c 6h 4d 5s 7s Qd 9h'));
  });
  /* rejection sampling: 2^32 leaves 48 over a multiple of 52, so those top words are not used */
  test('a word past the last full multiple of 52 is thrown away', function () {
    var list = [4294967295, 4294967248, 4294967247];
    equal([D.below(function () { return list.shift(); }, 52), list], [51, []]);
  });
  /* Secrets are numbered, so the run repeats exactly. Each card should reach each place equally often.
     For a whole-deck shuffle, the sum of (seen - due)^2 / due, times 51/52, is chi-square with 51 * 51
     = 2601 degrees of freedom, whose 99% point is 2771.7. */
  test('100,000 shuffles put each card in each place evenly, chi-square at 99%', function () {
    var runs = 100000, counts = new Array(52 * 52).fill(0), secret = new Uint8Array(32), view = new DataView(secret.buffer);
    for (var n = 0; n < runs; n++) {
      view.setUint32(0, n);
      D.deck(secret).forEach(function (card, place) { counts[place * 52 + card]++; });
    }
    var due = runs / 52;
    var statistic = counts.reduce(function (sum, c) { return sum + (c - due) * (c - due) / due; }, 0) * 51 / 52;
    ok(statistic < 2771.7, 'chi-square was ' + statistic.toFixed(1));
    return 'chi-square ' + statistic.toFixed(1) + ', limit 2771.7';
  });

  function idOf(n) { return ('0' + n.toString(16)).slice(-2).repeat(16); }
  var DEFAULTS = { seats: 6, buyIn: 1000, smallBlind: 5, bigBlind: 10, unit: 5 };
  /* A room with real Dealer and Client code and a clock under the test's hand. The dealer is remade
     from its stored state for every message, as a server that hibernates does. */
  function friends(choices) {
    var world = { now: 1000, state: null, queue: [], players: [], alerts: [] };
    function copy(x) { return JSON.parse(JSON.stringify(x)); }
    var io = {
      now: function () { return world.now; },
      random: C.rng(5),
      vapid: 'PUBLIC-KEY',
      /* kept across dealers the way a server's storage and memory are */
      chat: { list: [], seq: 0, since: {}, said: {} },
      memory: {},
      pushHosts: ['127.0.0.1:9'],
      alert: function (id, a) { world.alerts.push(Object.assign({ id: id }, copy(a))); },
      bind: function (conn, id) { conn.id = id; },
      reply: function (conn, m) { world.queue.push({ to: conn.player, m: copy(m) }); },
      send: function (id, m) {
        world.players.forEach(function (p) { if (p.conn && p.conn.id === id) world.queue.push({ to: p, m: copy(m) }); });
      }
    };
    function dealer() { return new R.Dealer(world.state && copy(world.state), io); }
    world.dealer = dealer;
    world.chat = io.chat;
    function keep(d) { world.state = d.state && copy(d.state); }
    world.pump = function () {
      while (world.queue.length) {
        var item = world.queue.shift();
        if (item.from) {
          if (item.from !== item.player.conn) continue;
          var d = dealer();
          d.receive(item.from, item.m);
          keep(d);
        } else {
          item.to.got.push(item.m);
          item.to.client.receive(item.m);
        }
      }
    };
    world.join = function (n, more) {
      var p = world.players[n] || { n: n, id: idOf(n + 1), got: [], events: [] };
      world.players[n] = p;
      p.conn = { player: p };
      var conn = p.conn;
      p.client = new R.Client(Object.assign({
        id: p.id, name: 'P' + n, character: null,
        send: function (m) { world.queue.push({ from: conn, player: p, m: copy(m) }); },
        on: function (e) { p.events.push(e); }
      }, more));
      p.client.open();
      world.pump();
      return p;
    };
    world.send = function (p, m) { p.client.options.send(m); world.pump(); };
    world.drop = function (p) {
      p.conn = null;
      var d = dealer();
      d.disconnect(p.id);
      keep(d);
      world.pump();
    };
    /* moves the clock to the dealer's next deadline and lets it act */
    world.tick = function () {
      var d = dealer(), at = d.nextAlarm();
      ok(at !== null, 'the dealer is waiting for nothing');
      world.now = Math.max(world.now, at);
      var said = d.alarm();
      keep(d);
      world.pump();
      return said;
    };
    world.next = function () { return dealer().nextAlarm(); };
    world.hand = function () { return world.state.hand; };
    world.actor = function () {
      var hand = world.hand(), seat = world.state.seats[hand.seats[hand.table.toAct]];
      return world.players.filter(function (p) { return p.id === seat.id; })[0];
    };
    world.act = function (p, action) {
      world.send(p, { t: 'act', hand: world.hand().no, n: world.hand().table.log.length, action: action });
    };
    /* everyone checks or calls, or jams when told to, until the hand is over */
    world.playOut = function (jam) {
      for (var guard = 0; world.hand().phase !== 'over' && guard < 200; guard++) {
        if (world.hand().phase === 'shuffle') { world.tick(); continue; }
        var p = world.actor();
        if (!p || !p.conn) { world.tick(); continue; }
        var table = p.client.table.hand.legal;
        world.act(p, jam && table.canRaise ? { type: 'raise', to: table.maxTo } : { type: table.canCheck ? 'check' : 'call' });
      }
    };
    world.host = world.join(0, { create: Object.assign({}, DEFAULTS, choices) });
    return world;
  }
  function last(list, type) { return list.filter(function (m) { return m.t === type; }).pop(); }
  function errors(p) { return p.got.filter(function (m) { return m.t === 'error'; }).map(function (m) { return m.code; }); }

  test('ten players get only their own cards, and no one is told another player\'s browser id', function () {
    var w = friends({ seats: 10 });
    for (var n = 1; n < 10; n++) w.join(n);
    var dealt = [], secrets = [];
    w.send(w.host, { t: 'start' });
    for (var hand = 0; hand < 20; hand++) {
      w.players.forEach(function (p) { if (w.state.seats[p.n].stack === 0) w.send(p, { t: 'rebuy' }); });
      if (hand) w.send(w.host, { t: 'start' });
      equal(w.hand().no, hand + 1);
      /* someone folds every hand, so some cards are never seen */
      w.act(w.actor(), { type: 'fold' });
      w.playOut(hand % 4 === 3);
      var table = w.hand().table;
      secrets.push(w.hand().secret);
      w.hand().seats.forEach(function (seat, at) { dealt[seat] = table.players[at].hole; });
      w.players.forEach(function (p) {
        var mine = p.got.filter(function (m) { return m.t === 'cards' && m.hand === hand + 1; });
        if (w.hand().seats.indexOf(p.n) < 0) return equal(mine, [], 'not dealt in');
        equal(mine.map(function (m) { return [m.seat, m.cards]; }), [[p.n, dealt[p.n]]], 'seat ' + p.n + ' hand ' + (hand + 1));
      });
    }
    w.players.forEach(function (p) {
      p.got.forEach(function (m) {
        var text = JSON.stringify(m);
        w.players.forEach(function (q) { ok(q === p || text.indexOf(q.id) < 0, 'seat ' + p.n + ' was told the id of seat ' + q.n); });
        if (m.t !== 'table' || !m.hand) return;
        ok(!/"(hole|deck|secret)"/.test(text), 'a table message holds hidden data');
        if (m.hand.phase !== 'over') equal(m.hand.shown || {}, {}, 'cards shown during a hand');
        else Object.keys(m.hand.shown).forEach(function (seat) { ok(!m.hand.players[seat].folded, 'a folded hand was shown'); });
      });
    });
    /* cards nobody saw stay sealed: what opens them never reaches another player */
    var told = w.players.map(function (p) { return JSON.stringify(p.got); });
    var sealedHands = 0;
    w.players.forEach(function (owner) {
      owner.got.filter(function (m) { return m.t === 'cards'; }).forEach(function (mine) {
        var shown = owner.got.some(function (m) { return m.t === 'table' && m.hand && m.hand.no === mine.hand && !!m.hand.shown && owner.n in m.hand.shown; });
        if (shown) return;
        sealedHands++;
        w.players.forEach(function (p) {
          if (p !== owner) mine.salts.forEach(function (salt) { ok(told[p.n].indexOf(salt) < 0, 'seat ' + p.n + ' can open seat ' + owner.n + ', hand ' + mine.hand); });
        });
      });
    });
    ok(sealedHands > 0, 'some hands were never shown');
    secrets.forEach(function (secret) { told.forEach(function (text) { ok(text.indexOf(secret) < 0, 'a secret was sent'); }); });
  });

  test('every app finds the deck matches, and a changed deal does not', function () {
    var w = friends({});
    w.join(1);
    w.join(2);
    w.send(w.host, { t: 'start' });
    w.playOut();
    var seen = w.host.client.hands[1];
    w.players.forEach(function (p) {
      equal(p.events.filter(function (e) { return e.t === 'check'; }).map(function (e) { return e.text; }), ['Deck check: matches'], 'seat ' + p.n);
    });
    equal(Object.keys(seen.bytes), ['0', '1', '2'], 'every player added bytes');
    function flip(text) { return (text[0] === '0' ? '1' : '0') + text.slice(1); }
    function verdict(change) {
      var copy = JSON.parse(JSON.stringify(seen));
      change(copy);
      return D.verify(copy);
    }
    var sealed = 'the cards are not the ones that were sealed';
    equal(verdict(function () {}), '');
    equal(verdict(function (c) { c.bytes[0] = flip(c.bytes[0]); }), 'your random bytes were left out');
    equal(verdict(function (c) { c.bytes[1] = flip(c.bytes[1]); }), sealed, 'another player\'s bytes changed');
    equal(verdict(function (c) { c.board = [c.board[1], c.board[0]].concat(c.board.slice(2)); }), sealed, 'the board');
    equal(verdict(function (c) { c.mine.cards[0] = (c.mine.cards[0] + 1) % 52; }), sealed, 'a card of your own');
    equal(verdict(function (c) { c.boardSalts[0] = flip(c.boardSalts[0]); }), sealed, 'an opening');
    /* a dealer that adds bytes after seeing the players' could pick the order */
    var added = 'bytes were added for a seat that sent none';
    equal(verdict(function (c) { c.bytes[3] = c.bytes[1]; }), added, 'a seat nobody was dealt in');
    var bots = friends({ seats: 3, bots: true });
    bots.send(bots.host, { t: 'start' });
    bots.playOut();
    var played = JSON.parse(JSON.stringify(bots.host.client.hands[1]));
    played.bytes[1] = played.bytes[0];
    equal(D.verify(played), added, 'a bot\'s seat');
  });

  /* folded cards are never opened, so a dealer could seal one card in several places */
  test('a card opens at one position only, and a position to one card', function () {
    var secret = new Uint8Array(32), seals = [];
    for (var i = 0; i < 104; i++) seals.push(D.seal(i % 52, 0, D.salt(secret, i % 52)));
    seals[52] = D.cardSeal(0, 7, D.salt(secret, 7));
    /* bytes that deal position 7 as the first of the player's two cards */
    var bytes, order = [];
    for (var n = 0; order[1] !== 7 && n < 2000; n++) {
      bytes = { 0: ('0000000' + n.toString(16)).slice(-8).repeat(4) };
      order = D.arrange(seals, D.inSeatOrder(bytes));
    }
    ok(D.opens(seals, 7, 0, D.salt(secret, 7)), 'the card opens at the position its own seal names');
    /* a second card naming that position: the position's own seal still holds only the first */
    var both = seals.slice();
    both[53] = D.cardSeal(1, 7, D.salt(secret, 7));
    ok(!D.opens(both, 7, 1, D.salt(secret, 7)), 'the position opened to another card');
    var salts = D.holePlaces(0, 0, 2).map(function (place) { return D.salt(secret, order[place]); });
    equal(D.verify({
      seals: seals, seats: [0, 1], button: 0, bytes: bytes, board: [], boardSalts: [], shown: {}, shownSalts: {},
      mine: { seat: 0, cards: [0, 0], salts: salts }
    }), 'the cards are not the ones that were sealed');
  });

  /* a dealer must not pass the check by leaving part of what it checks out */
  test('a deal with a list left out or cut short is not a passed check', function () {
    var w = friends({});
    w.join(1);
    w.send(w.host, { t: 'start' });
    w.playOut();
    var seen = w.host.client.hands[1];
    [['seals'], ['seats'], ['board'], ['boardSalts'], ['bytes'], ['shown'], ['shownSalts']].forEach(function (name) {
      var copy = JSON.parse(JSON.stringify(seen));
      delete copy[name[0]];
      equal(D.verify(copy), 'the deal is not readable', name[0] + ' left out');
    });
    [['seals', function (c) { c.seals.length = 52; }], ['boardSalts', function (c) { c.boardSalts.pop(); }],
      ['own salts', function (c) { c.mine.salts.pop(); }], ['shown salts', function (c) { c.shownSalts[Object.keys(c.shown)[0]].pop(); }]
    ].forEach(function (row) {
      var copy = JSON.parse(JSON.stringify(seen));
      row[1](copy);
      equal(D.verify(copy), 'the deal is not readable', row[0] + ' cut short');
    });
    var client = new R.Client({ id: w.host.id, send: function () {}, on: function (e) { if (e.t === 'check') said.push(e.why); } });
    var said = [];
    w.host.got.filter(function (m) { return m.hand && m.hand.no === 1; }).concat(w.host.got.filter(function (m) { return m.t === 'cards'; })).sort(function (a, b) {
      return w.host.got.indexOf(a) - w.host.got.indexOf(b);
    }).forEach(function (m) {
      var copy = JSON.parse(JSON.stringify(m));
      if (copy.t === 'table' && copy.hand.phase === 'over') delete copy.hand.shown;
      client.receive(copy);
    });
    equal(said, ['the deal is not readable']);
  });

  /* what was first shown is what counts, or a dealer could swap it once it knows more of the hand */
  test('the bytes and the board a player was first shown are the ones checked', function () {
    function play(change) {
      var w = friends({});
      w.join(1);
      var receive = w.host.client.receive.bind(w.host.client);
      w.host.client.receive = function (m) {
        if (m.t === 'table' && m.hand) change(m.hand);
        receive(m);
      };
      w.send(w.host, { t: 'start' });
      w.playOut();
      return last(w.host.events, 'check').text;
    }
    equal(play(function (hand) {
      if (hand.phase === 'over') hand.bytes[1] = hand.bytes[0];
    }), 'Deck check: matches', 'bytes swapped after the deal are not taken');
    var swapped = false;
    equal(play(function (hand) {
      if (swapped || hand.phase !== 'play' || hand.board.length !== 3) return;
      swapped = true;
      hand.board.reverse();
    }), 'Deck check: does not match', 'a flop shown differently while the hand ran');
  });

  /* asked for: whoever folded, or won because everyone else folded, may show their cards afterwards */
  test('after a hand a player can open the two cards they folded or won with', function () {
    var w = friends({});
    w.join(1);
    w.join(2);
    w.send(w.host, { t: 'start' });
    var first = w.actor();
    w.act(first, { type: 'fold' });
    w.send(first, { t: 'show', hand: 1 });
    equal(w.hand().showed, [], 'not while the hand runs');
    var second = w.actor();
    w.act(second, { type: 'fold' });
    var winner = w.players.filter(function (p) { return p !== first && p !== second; })[0];
    function shown() { return w.players.map(function (p) { return p.client.table.hand.shown; }); }
    function cards(players) {
      var out = {};
      players.forEach(function (p) { out[p.n] = last(p.got, 'cards').cards; });
      return [out, out, out];
    }
    equal(shown(), [{}, {}, {}]);
    w.send(first, { t: 'show', hand: 1 });
    equal(shown(), cards([first]), 'folded cards, to everyone');
    w.send(winner, { t: 'show', hand: 2 });
    equal(shown(), cards([first]), 'another hand\'s number');
    w.send(winner, { t: 'show', hand: 1 });
    w.send(winner, { t: 'show', hand: 1 });
    equal(shown(), cards([first, winner]), 'cards that won without a showdown');
    function checks(p) { return p.events.filter(function (e) { return e.t === 'check'; }).map(function (e) { return e.text; }); }
    var matches = 'Deck check: matches';
    w.players.forEach(function (p) { equal(checks(p), [matches, matches, matches], 'each opening is checked, seat ' + p.n); });
    /* cards a dealer makes up for someone do not open a seal, whether they are new or replace checked ones */
    var replaced = JSON.parse(JSON.stringify(last(w.host.got, 'table')));
    replaced.hand.shown[first.n] = replaced.hand.shown[winner.n];
    replaced.hand.shownSalts[first.n] = replaced.hand.shownSalts[winner.n];
    w.host.client.receive(replaced);
    equal(checks(w.host).pop(), 'Deck check: does not match', 'as many cards shown, but others');
    w.host.client.receive(last(w.host.got, 'table'));
    equal(checks(w.host).pop(), 'Deck check: matches');
    var forged = JSON.parse(JSON.stringify(last(w.host.got, 'table')));
    forged.hand.shown[second.n] = forged.hand.shown[winner.n];
    forged.hand.shownSalts[second.n] = forged.hand.shownSalts[winner.n];
    w.host.client.receive(forged);
    equal(checks(w.host).pop(), 'Deck check: does not match');
  });

  test('an app reopened during the shuffle accepts the bytes of a player who has since dropped', function () {
    var w = friends({});
    var two = w.join(1), three = w.join(2);
    /* one player's bytes never arrive, so the shuffle waits out its time */
    var send = three.client.options.send;
    three.client.options.send = function (m) { if (m.t !== 'bytes') send(m); };
    w.send(w.host, { t: 'start' });
    w.drop(two);
    var back = w.join(0);
    w.playOut();
    equal([Object.keys(last(back.got, 'table').hand.bytes), last(back.events, 'check').text], [['0', '1'], 'Deck check: matches']);
  });

  /* hints at a friends' table are the host's toggle, chosen when the room is made */
  test('the host\'s hints and clock choices reach every player and stay as made', function () {
    [[{ hints: false, clock: 0 }, false, 0], [{ hints: true, clock: 60 }, true, 60], [{}, true, 45]].forEach(function (row) {
      var w = friends(row[0]);
      /* a later player asking for something else changes nothing */
      var guest = w.join(1, { create: undefined });
      equal([guest.client.table.settings.hints, guest.client.table.settings.clock], [row[1], row[2]]);
      var intruder = w.join(2, { create: Object.assign({}, DEFAULTS, { hints: !row[1] }) });
      equal([errors(intruder), w.state.settings.hints], [['taken'], row[1]]);
    });
  });

  test('a room takes its own seat count, and bad codes and settings are refused', function () {
    var w = friends({ seats: 2 });
    w.join(1);
    equal(errors(w.join(2)), ['room-full']);
    equal(R.cleanSettings(Object.assign({}, DEFAULTS, { seats: 11 })), null);
    equal(R.cleanSettings(Object.assign({}, DEFAULTS, { clock: 20 })), null);
    equal(R.cleanSettings(DEFAULTS), { seats: 6, buyIn: 1000, smallBlind: 5, bigBlind: 10, unit: 5, clock: 45, hints: true, bots: false });
    equal(R.codeFromHash('#room=k7qf2m'), 'K7QF2M');
    equal([R.codeFromHash('#room=K7QF2'), R.codeFromHash('#room=K7QF20'), R.codeFromHash('')], ['', '', '']);
    equal(R.link('K7QF2M', 'https://example.test/app/#x'), 'https://example.test/app/#room=K7QF2M');
    ok(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(R.newCode()), 'a new code uses the plain alphabet');
    var nowhere = new R.Dealer(null, { reply: function (conn, m) { conn.said = m.code; } }), conn = {};
    nowhere.receive(conn, { t: 'hello', id: idOf(9), name: 'x' });
    equal([conn.said, nowhere.state], ['no-room', null]);
  });

  test('bots fill the empty seats only when the host asks, and make way for a friend', function () {
    var w = friends({ seats: 4 });
    w.send(w.host, { t: 'start' });
    equal([errors(w.host), w.state.seats.filter(Boolean).length], [['need-two'], 1]);
    w = friends({ seats: 4, bots: true });
    w.send(w.host, { t: 'start' });
    equal(w.state.seats.map(function (s) { return !!s.bot; }), [false, true, true, true]);
    var friend = w.join(1);
    equal([friend.client.table.you.seat, w.state.seats[1].pending], [-1, friend.id], 'waits while the bot plays the hand');
    w.playOut();
    equal([w.state.seats[1].id, friend.client.table.you.seat], [friend.id, 1]);
  });

  /* Question 1 of the turn-alerts plan changed this for rooms with no clock (below); rooms with a clock keep it. */
  test('in a room with a clock, a dropped player is checked or folded and returns to the same seat and cards', function () {
    var w = friends({ clock: 45 });
    w.join(1);
    w.join(2);
    w.send(w.host, { t: 'start' });
    var away = w.actor(), mine = last(away.got, 'cards').cards, seat = away.client.table.you.seat;
    w.drop(away);
    var since = w.now;
    w.tick();
    equal([w.now - since, w.hand().table.log[0].type, w.hand().table.log[0].seat], [5000, 'fold', w.hand().seats.indexOf(seat)]);
    var back = w.join(away.n);
    equal([back.client.table.you.seat, last(back.got, 'cards').cards, w.state.seats.filter(Boolean).length], [seat, mine, 3]);
  });

  test('when the clock runs out the player checks if free, and otherwise folds', function () {
    var w = friends({ clock: 30 });
    w.join(1);
    w.send(w.host, { t: 'start' });
    var start = w.now;
    w.tick(); /* the small blind owes 5 cents */
    equal([w.now - start, w.hand().table.log[0].type, w.hand().phase], [30000, 'fold', 'over']);
    w.send(w.host, { t: 'start' });
    w.act(w.actor(), { type: 'call' });
    w.tick();
    equal(w.hand().table.log[1].type, 'check');
  });

  test('a move from the wrong player, a stale move or a bad size is refused', function () {
    var w = friends({});
    w.join(1);
    w.send(w.host, { t: 'start' });
    var actor = w.actor(), idle = w.players[1 - actor.n];
    w.act(idle, { type: 'fold' });
    w.send(actor, { t: 'act', hand: 1, n: 4, action: { type: 'fold' } });
    w.act(actor, { type: 'raise', to: 'lots' });
    w.act(actor, { type: 'check' });
    equal([errors(idle), errors(actor), w.hand().table.log], [['bad-action'], ['bad-action', 'bad-action', 'bad-action'], []]);
  });

  test('a busted player rebuys between hands, and only the host removes players', function () {
    var w = friends({});
    var two = w.join(1), three = w.join(2);
    w.send(w.host, { t: 'start' });
    w.state.seats[2].stack = 0; /* as after losing everything */
    w.playOut();
    w.state.seats[2].stack = 0;
    w.send(three, { t: 'rebuy' });
    equal(w.state.seats[2].stack, 1000);
    w.send(two, { t: 'remove', seat: 2 });
    equal([errors(two), !!w.state.seats[2]], [['not-host'], true]);
    w.send(w.host, { t: 'remove', seat: 2 });
    equal([errors(three), w.state.seats[2]], [['removed'], null]);
  });

  /* each player gets only their own cards, also when a seat changes hands */
  test('someone taking a seat after a hand is not sent the cards dealt to it', function () {
    var w = friends({});
    w.join(1);
    var third = w.join(2);
    w.send(w.host, { t: 'start' });
    w.playOut();
    w.send(third, { t: 'leave' });
    var late = w.join(3);
    /* a reconnect is when the dealer sends a seated player their cards again */
    w.drop(late);
    w.join(3);
    equal([late.client.table.you.seat, late.got.filter(function (m) { return m.t === 'cards'; })], [2, []]);
  });

  /* a host can remove a player between hands, never fold the hand they are in */
  test('a removed player keeps the hand they are in and leaves when it ends', function () {
    [true, false].forEach(function (moves) {
      var w = friends({});
      var two = w.join(1);
      w.join(2);
      w.send(w.host, { t: 'start' });
      while (w.actor() !== two) w.act(w.actor(), { type: two.client.table.hand.legal.canCheck ? 'check' : 'call' });
      w.send(w.host, { t: 'remove', seat: 1 });
      var from = w.now, taken = w.hand().table.log.length;
      if (moves) w.act(two, { type: 'call' });
      else w.tick();
      var made = w.hand().table.log[taken];
      /* their own call counts; silent, they are folded when the room's 45 seconds run out, not sooner */
      equal([made.type, w.now - from], moves ? ['call', 0] : ['fold', 45000]);
      w.playOut();
      equal(w.state.seats[1], null);
    });
  });

  test('a removed player cannot undo it, and a reconnect does not seat them again', function () {
    var w = friends({});
    var two = w.join(1);
    w.join(2);
    w.send(w.host, { t: 'start' });
    w.send(w.host, { t: 'remove', seat: 1 });
    w.send(two, { t: 'sit' });
    w.playOut();
    equal(w.state.seats[1], null);
    w.drop(two);
    two.conn = { player: two };
    var conn = two.conn;
    two.client.options.send = function (m) { w.queue.push({ from: conn, player: two, m: m }); };
    two.client.open();
    w.pump();
    equal(w.state.seats[1], null);
  });

  test('the host removing an unreadable seat changes nothing', function () {
    var w = friends({});
    w.send(w.host, { t: 'remove', seat: 'length' });
    equal(w.state.seats.length, 6);
  });

  test('blinds that put both players all-in still deal the cards before the deck check', function () {
    var w = friends({});
    var two = w.join(1);
    w.state.seats[0].stack = 5;
    w.state.seats[1].stack = 5;
    w.send(w.host, { t: 'start' });
    w.playOut();
    [w.host, two].forEach(function (p) {
      equal(last(p.events, 'check').text, 'Deck check: matches');
      /* a player's own cards have to be in hand when the check runs */
      var mine = p.got.indexOf(last(p.got, 'cards'));
      ok(mine >= 0 && mine < p.got.map(function (m) { return m.t === 'table' && !!m.hand && m.hand.phase === 'over'; }).indexOf(true), 'cards came after the hand ended');
    });
  });

  test('a room waits 30 minutes after the last player leaves, then keeps nothing', function () {
    var w = friends({});
    var two = w.join(1);
    w.drop(two);
    w.drop(w.host);
    var since = w.now;
    equal(w.tick(), 'close');
    equal([w.now - since, w.state], [30 * 60 * 1000, null]);
  });

  /* ---- turn alerts: the plan "turn alerts for no-clock friends' rooms" and its answers (wait for away players; 24 hours) ---- */
  var SUB = { endpoint: 'https://web.push.apple.com/abc', p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) };
  function sub(n) { return Object.assign({}, SUB, { endpoint: SUB.endpoint + n }); }
  /* a no-clock room of three, all with alerts on and the hand dealt; the host acts until it is a guest's turn */
  function alertRoom() {
    var w = friends({ clock: 0 });
    w.join(1);
    w.join(2);
    w.players.forEach(function (p) { w.send(p, { t: 'alerts', sub: sub(p.n) }); });
    return w;
  }
  function hostActsUntilGuest(w) {
    for (var guard = 0; guard < 5 && w.actor() === w.host; guard++) w.act(w.host, { type: 'call' });
    return w.actor();
  }

  test('a no-clock room plays nothing for an away player; the host plays their turn and a guest cannot', function () {
    var w = alertRoom();
    w.players.slice(1).forEach(function (p) { w.drop(p); });
    w.send(w.host, { t: 'start' });
    var away = hostActsUntilGuest(w), moves = w.hand().table.log.length;
    equal(w.next(), null, 'nothing is due: no 5 second grace');
    w.send(w.host, { t: 'skip', hand: w.hand().no, n: moves + 5 });
    equal(w.hand().table.log.length, moves, 'a skip for a turn that is not the current one');
    w.send(w.host, { t: 'skip', hand: w.hand().no, n: moves });
    var made = w.hand().table.log[moves];
    equal([w.hand().table.log.length, made.type, w.hand().seats[made.seat]], [moves + 1, 'fold', away.n], 'one fold for them, since a check was not free');
  });

  test('in a no-clock room a seat the host removed still plays out after the grace, with no host step', function () {
    var w = alertRoom();
    w.send(w.host, { t: 'start' });
    var gone = w.players.filter(function (p) { return p !== w.host; })[0];
    w.send(w.host, { t: 'remove', seat: gone.n });
    w.drop(gone);
    for (var guard = 0; guard < 8 && w.hand().phase === 'play' && w.state.seats[w.hand().seats[w.hand().table.toAct]].id !== gone.id; guard++) {
      if (w.actor() === w.host) w.act(w.host, { type: 'call' }); else w.tick();
    }
    var before = w.hand().table.log.length, since = w.now;
    if (w.hand().phase === 'play') w.tick();
    equal([w.hand().table.log.length > before, w.now - since <= 5000], [true, true], 'their turn was played by the table');
  });

  test('a guest\'s skip is refused, and a skip of a player who is here is ignored', function () {
    var w = alertRoom();
    w.send(w.host, { t: 'start' });
    var actor = hostActsUntilGuest(w), moves = w.hand().table.log.length, guest = w.players.filter(function (p) { return p !== w.host && p !== actor; })[0];
    w.send(guest, { t: 'skip', hand: w.hand().no, n: moves });
    equal(errors(guest), ['not-host']);
    w.send(w.host, { t: 'skip', hand: w.hand().no, n: moves });
    equal(w.hand().table.log.length, moves, 'connected and looking: not skipped');
    w.send(actor, { t: 'looking', looking: false });
    w.send(w.host, { t: 'skip', hand: w.hand().no, n: moves });
    equal(w.hand().table.log.length, moves + 1, 'not looking: skipped');
  });

  test('a connected player who is looking gets no alert in a whole hand', function () {
    var w = alertRoom();
    w.send(w.host, { t: 'start' });
    w.playOut();
    equal(w.alerts, []);
  });

  test('a player who reports not looking gets one alert for the turn, and no second one', function () {
    var w = alertRoom();
    w.players.slice(1).forEach(function (p) { w.send(p, { t: 'looking', looking: false }); });
    w.send(w.host, { t: 'start' });
    var away = hostActsUntilGuest(w), moves = w.hand().table.log.length;
    equal(w.alerts.length, 1);
    equal([w.alerts[0].id, w.alerts[0].sub.endpoint, w.alerts[0].hand], [away.id, SUB.endpoint + away.n, 1]);
    ok(/^(New hand · you're (first to act|in the (big|small) blind)|\w+ (called|checked|folded|bet \$|raised to \$).*pot \$[\d,.]+)/.test(w.alerts[0].body), w.alerts[0].body);
    ok(!/[2-9TJQKA][shdc]/.test(w.alerts[0].body) && w.alerts[0].ttl === 24 * 60 * 60, 'no cards; a time to live of a day');
    equal(w.hand().table.log.length, moves);
    w.send(w.host, { t: 'looking', looking: false });
    w.send(away, { t: 'looking', looking: true });
    w.send(away, { t: 'looking', looking: false });
    w.now += 10 * 60 * 1000;
    w.send(w.host, { t: 'looking', looking: true });
    equal(w.alerts.length, 1, 'repeated messages in the same turn');
    equal(w.state.seats[away.n].id, away.id);
    ok(w.hand().table.log.length === moves && w.players[0].client.table.seats[away.n].alerted, 'the others can read that an alert went out');
  });

  test('a player who goes away in their own turn is reminded 1 minute later, and not if they come back', function () {
    var w = alertRoom();
    w.send(w.host, { t: 'start' });
    var actor = w.actor();
    equal(w.alerts.length, 0, 'looking when the turn arrived');
    w.now += 5000;
    w.drop(actor);
    var left = w.now;
    equal(w.next(), left + 60000);
    w.tick();
    equal([w.alerts.length, w.alerts[0].id, w.now - left], [1, actor.id, 60000]);
    var again = alertRoom();
    again.send(again.host, { t: 'start' });
    var gone = again.actor();
    again.now += 5000;
    again.drop(gone);
    again.now += 59000;
    again.join(gone.n);
    equal(again.next(), null, 'back before the minute is up');
    equal(again.alerts, []);
  });

  test('bots, seats that are leaving and people without alerts are never alerted', function () {
    var w = friends({ clock: 0, bots: true });
    var guest = w.join(1);
    w.send(guest, { t: 'looking', looking: false });
    w.send(w.host, { t: 'start' });
    w.playOut();
    equal(w.alerts, [], 'nobody turned alerts on');
    w.send(w.host, { t: 'alerts', sub: sub(0) });
    w.send(guest, { t: 'alerts', sub: sub(1) });
    w.send(w.host, { t: 'start' });
    w.send(guest, { t: 'leave' });
    w.playOut();
    ok(w.alerts.every(function (a) { return a.id === w.host.id; }), 'only people still seated, never a bot or a seat that is leaving');
  });

  test('only push services are accepted, only in a room with no clock, and nobody is shown a subscription', function () {
    var ok1 = ['https://web.push.apple.com/x', 'https://16.push.apple.com/x', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/x', 'https://x.notify.windows.com/x'];
    var bad = ['http://web.push.apple.com/x', 'https://evil.example/x', 'https://web.push.apple.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'http://127.0.0.1:8/x', 'not a url'];
    equal(ok1.map(function (u) { return !!R.pushUrl(u, ['127.0.0.1:9']); }), ok1.map(function () { return true; }));
    equal(bad.map(function (u) { return !!R.pushUrl(u, ['127.0.0.1:9']); }), bad.map(function () { return false; }));
    ok(!!R.pushUrl('http://127.0.0.1:9/x', ['127.0.0.1:9']), 'a stand-in host named by the test');
    var w = alertRoom();
    w.send(w.host, { t: 'alerts', sub: Object.assign({}, SUB, { endpoint: 'https://evil.example/x' }) });
    equal(errors(w.host), ['bad-alerts']);
    w.send(w.host, { t: 'alerts', sub: Object.assign({}, SUB, { auth: 'short' }) });
    equal(errors(w.host).length, 2);
    w.players.forEach(function (p) {
      equal(last(p.got, 'table').you.alerts, true);
      p.got.forEach(function (m) { ok(JSON.stringify(m).indexOf('push.apple.com') < 0 && JSON.stringify(m).indexOf(SUB.auth) < 0, 'a subscription was sent back'); });
    });
    var timed = friends({ clock: 30 });
    timed.send(timed.host, { t: 'alerts', sub: SUB });
    equal(errors(timed.host), ['no-alerts']);
    equal(!!last(timed.host.got, 'table').push, false, 'a room with a clock offers no alert key');
    equal(last(w.host.got, 'table').push, { key: 'PUBLIC-KEY' });
  });

  test('a subscription the push service no longer knows is forgotten and the player\'s switch shows off', function () {
    var w = alertRoom();
    var d = new R.Dealer(JSON.parse(JSON.stringify(w.state)), {
      now: function () { return w.now; }, send: function (id, m) { w.queue.push({ to: w.players.filter(function (p) { return p.id === id; })[0], m: m }); }, random: C.rng(5)
    });
    d.forgetPush(w.host.id, 'https://another.example/');
    equal(d.state.people[w.host.id].push.endpoint, SUB.endpoint + '0', 'another endpoint changes nothing');
    d.forgetPush(w.host.id, SUB.endpoint + '0');
    equal([d.state.people[w.host.id].push, d.view(w.host.id).you.alerts], [undefined, false]);
  });

  /* Chat in friends' rooms (approved plan POC-58): one line, cleaned, cut at 200, 5 per 10 s, none from a removed
     player; history only from a person's first hello (the captain's answer "since"); typing never saved. */
  function said(p) { return last(p.got, 'chat') && p.got.filter(function (m) { return m.t === 'chat'; }).reduce(function (all, m) { return all.concat(m.list); }, []).map(function (e) { return e.text; }); }

  test('a message is cleaned, cut at 200 whole characters and refused when empty', function () {
    var w = friends();
    var two = w.join(1);
    w.send(w.host, { t: 'say', text: '  hi‮\nthere\u0007  ' });
    w.send(w.host, { t: 'say', text: 'a'.repeat(250) });
    w.send(w.host, { t: 'say', text: '😀'.repeat(201) });
    w.send(w.host, { t: 'say', text: '  ‮ \n ' });
    w.send(w.host, { t: 'say', text: 42 });
    var got = two.got.filter(function (m) { return m.t === 'chat'; }).reduce(function (all, m) { return all.concat(m.list); }, []);
    equal(got.map(function (e) { return e.text; }).slice(0, 2), ['hi there', 'a'.repeat(200)]);
    equal([Array.from(got[2].text).length, got[2].text.length], [200, 400], 'an emoji is never split');
    equal(got.length, 3, 'empty and non-text messages were refused');
    equal(got[0], { id: 1, seat: 0, name: 'P0', character: PC.chibi.DEFAULT, text: 'hi there', at: got[0].at });
    equal(errors(w.host), []);
  });

  test('the sixth message in 10 seconds is refused, and the seventh goes through once the first has aged out', function () {
    var w = friends();
    var two = w.join(1);
    for (var i = 1; i <= 6; i++) { w.send(w.host, { t: 'say', text: 'm' + i }); w.now += 1000; }
    equal(said(two), ['m1', 'm2', 'm3', 'm4', 'm5']);
    equal(errors(w.host), ['slow-down']);
    equal(last(w.host.got, 'error').message, 'Wait a moment before the next message.');
    w.now += 4001; /* 10.001 s after the first */
    w.send(w.host, { t: 'say', text: 'm7' });
    equal(said(two).slice(-1), ['m7']);
    w.send(two, { t: 'say', text: 'mine' });
    equal(said(w.host).slice(-1), ['mine'], 'the limit is for each person');
  });

  test('a player the host removed cannot chat, and their typing is not passed on', function () {
    var w = friends();
    var two = w.join(1), three = w.join(2);
    w.send(w.host, { t: 'remove', seat: 1 });
    w.send(two, { t: 'say', text: 'still here?' });
    w.send(two, { t: 'typing', on: true });
    equal(errors(two), ['removed', 'no-chat']);
    equal([said(three), last(three.got, 'typing')], [[], undefined]);
    equal(w.chat.list, []);
  });

  test('each person reads only what was said since their first hello, including after a drop', function () {
    var w = friends();
    var two = w.join(1);
    w.send(w.host, { t: 'say', text: 'before' });
    var three = w.join(2);
    equal(last(three.got, 'chat').list, [], 'a late friend starts fresh');
    w.drop(two);
    w.send(w.host, { t: 'say', text: 'while you were away' });
    two = w.join(1);
    equal(last(two.got, 'chat').list.map(function (e) { return e.text; }), ['before', 'while you were away'], 'a returning friend gets all since they came');
    equal(said(three), ['while you were away']);
  });

  test('a typing signal reaches everyone else and is marked as not saved', function () {
    var w = friends();
    var two = w.join(1), three = w.join(2);
    w.send(two, { t: 'typing', on: true });
    equal(last(three.got, 'typing'), { t: 'typing', seat: 1, name: 'P1', on: true });
    equal([last(w.host.got, 'typing') !== undefined, last(two.got, 'typing')], [true, undefined], 'the sender is not told');
    var d = w.dealer();
    d.receive(three.conn, { t: 'typing', on: true });
    equal([d.scope, d.chatDirty], ['none', false]);
    d = w.dealer();
    d.receive(three.conn, { t: 'say', text: 'hi' });
    equal([d.scope, d.chatDirty], ['chat', true]);
    equal(w.chat.list.length, 1, 'only the message is in the chat');
    w.pump();
    w.now += 500;
    var heard = w.host.got.filter(function (m) { return m.t === 'typing'; }).length;
    w.send(two, { t: 'typing', on: true });
    equal(w.host.got.filter(function (m) { return m.t === 'typing'; }).length, heard, 'the same signal within a second is not passed on again');
    w.send(two, { t: 'typing', on: false });
    equal(last(w.host.got, 'typing').on, false, 'turning it off is');
  });

  test('an empty room closes 24 hours after the last player leaves with no clock, and 30 minutes with one', function () {
    [[0, 24 * 60 * 60 * 1000], [45, 30 * 60 * 1000]].forEach(function (c) {
      var w = friends({ clock: c[0] });
      var two = w.join(1);
      w.drop(two);
      w.drop(w.host);
      var since = w.now;
      equal(w.tick(), 'close');
      equal([w.now - since, w.state], [c[1], null]);
    });
  });

  /* characters are saved as they are picked; bots keep fixed ones */
  test('a character spec is kept whole, and its name cannot add markup', function () {
    var spec = { skin: 4, hair: 1, hairColor: 0, eyes: 5, mouth: 3, outfit: 1, outfitColor: 0, extra: 1, back: 1 };
    equal(PC.chibi.clean(spec), spec);
    equal(PC.chibi.clean({ hair: 99, eyes: '1' }), PC.chibi.DEFAULT);
    var box = PC.chibi.svg(spec, 40, '"><img src=x>');
    ok(box.indexOf('<img') < 0 && box.indexOf('aria-label="&quot;&gt;&lt;img src=x&gt;"') > 0, box.slice(0, 200));
    equal(PC.chibi.BOTS.length, B.NAMES.length + 1, 'a look for every bot a ten-seat room can hold');
  });

  /* The playground's counting (approved plan): A♥ K♥ against Q♣ Q♦ on J♥ 7♥ 2♣, worked out by hand-run counts. */
  function pg(you, opps, board) {
    var job = PC.equity.playground(h(you), opps.map(function (o) { return o ? h(o) : null; }), h(board));
    return job;
  }
  test('the playground counts A♥ K♥ against Q♣ Q♦ on J♥ 7♥ 2♣: 539 wins, 0 ties, 451 losses of 990', function () {
    var job = pg('Ah Kh', ['Qc Qd'], 'Jh 7h 2c');
    ok(job.step() && job.exact, 'counted in one go, exactly');
    var r = job.result;
    equal([r.deals, r.wins[0], r.ties[0], r.deals - r.wins[0] - r.ties[0]], [990, 539, 0, 451]);
    equal(r.ranks[0][5], 359, 'a flush in 359 of 990');
    equal([r.next[C.parse('3h')].win, r.next[C.parse('3h')].n, r.next[C.parse('Qs')].win, r.next[C.parse('Qs')].n], [44, 44, 10, 44]);
    var sum = 0;
    Object.keys(r.next).forEach(function (c) { sum += r.next[c].win; });
    equal(sum, 1078, 'the 45 turn cards');
  });
  test('the playground finds 15 outs: 9 hearts, 3 kings and 3 aces', function () {
    equal(PC.equity.outs([h('Ah Kh'), h('Qc Qd')], h('Jh 7h 2c')).length, 15);
  });
  test('against any two cards on that flop there are 1,070,190 deals, 71.80% wins and 0.72% ties', function () {
    var job = pg('Ah Kh', [null], 'Jh 7h 2c');
    equal([job.deals, job.exact], [1070190, true]);
    job.step();
    equal([(job.result.win[0] * 100).toFixed(2), (job.result.tie[0] * 100).toFixed(2)], ['71.80', '0.72']);
  });
  test('the playground counts exactly up to 2,000,000 deals and otherwise samples 20,000 (any two cards before the flop)', function () {
    var two = pg('Ah Kh', ['Qc Qd'], '');
    equal([two.deals, two.exact], [1712304, true], 'two players before the flop');
    var three = pg('Ah Kh', ['Qc Qd', '2s 2d'], '');
    equal([three.deals, three.exact], [1370754, true], 'three players before the flop: 46 choose 5, still under the limit');
    var any = pg('Ah Kh', [null], '');
    equal([any.deals, any.exact], [20000, false], 'any two cards before the flop');
    any.step();
    equal(any.result.ranks[0].reduce(function (a, b) { return a + b; }, 0), 20000);
  });

  PC.tests = {
    list: tests, simulate: simulate,
    run: function (only) {
      return tests.filter(function (t) { return !only || only.indexOf(t.name) >= 0; }).map(function (t) {
        try { return { name: t.name, pass: true, note: t.fn() || '' }; }
        catch (e) { return { name: t.name, pass: false, note: e.message }; }
      });
    }
  };

  if (typeof document !== 'undefined') {
    setTimeout(function () {
      var results = PC.tests.run(), failed = results.filter(function (r) { return !r.pass; }).length;
      document.getElementById('summary').textContent = failed ? failed + ' of ' + results.length + ' tests failed' : 'All ' + results.length + ' tests passed';
      document.getElementById('summary').className = failed ? 'fail' : 'pass';
      results.forEach(function (r) {
        var li = document.createElement('li');
        li.className = r.pass ? 'pass' : 'fail';
        li.textContent = (r.pass ? 'PASS ' : 'FAIL ') + r.name + (r.note ? ' — ' + r.note : '');
        document.getElementById('results').appendChild(li);
      });
    }, 20);
  }
})(window.PC = window.PC || {});
