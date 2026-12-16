/* A rule-based teacher: the questions before each move, and a grade for each move. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator, B = PC.bots;

  function pct(x) { return Math.round(x * 100) + '%'; }
  function money(c) { return PC.settings.money(c); }
  function live(t, hero) {
    return t.players.map(function (p, i) { return i; }).filter(function (i) { var p = t.players[i]; return i !== hero && !p.out && !p.folded; });
  }
  function lastAggressor(t, hero) {
    for (var i = t.log.length - 1; i >= 0; i--) {
      var e = t.log[i];
      if (e.street !== t.street) break;
      if ((e.type === 'bet' || e.type === 'raise') && e.seat !== hero) return e;
    }
    return null;
  }

  function position(t, seat) {
    var dealt = t.players.filter(function (p) { return !p.out; }).length;
    if (seat === t.button) return 'late';
    if (seat === t.sbSeat || seat === t.bbSeat) return 'blinds';
    var order = 0, i = t.bbSeat;
    do { i = t.next(i, function (p) { return !p.out; }); order++; } while (i !== seat);
    var others = dealt - 3; /* seats between the big blind and the button */
    if (order === others) return 'late';
    return order <= Math.ceil(others / 3) ? 'early' : 'middle';
  }

  function strengthName(q) { return q <= 0.05 ? 'Premium' : q <= 0.15 ? 'Strong' : q <= 0.35 ? 'Playable' : 'Weak'; }

  /* ---------- reading a player's type ---------- */
  /* Below these a player is tight (share of hands played) or passive (bets and raises
     against calls and folds after the flop; checks are not counted). */
  var TIGHT = 0.30, PASSIVE = 0.35;
  var MIN_HANDS = 25, MAX_HANDS = 60, CLEAR = 9;
  /* How often each type does each thing, measured from the bots over 20,000 hands.
     Per hand before the flop: folded (or checked the big blind), called, raised.
     After the flop: bet when checked to; then fold, call, raise when facing a bet. */
  var HABITS = {
    rock: { pre: [0.884, 0.063, 0.053], bet: 0.19, face: [0.54, 0.425, 0.035] },
    shark: { pre: [0.735, 0.066, 0.199], bet: 0.54, face: [0.465, 0.447, 0.088] },
    station: { pre: [0.555, 0.408, 0.037], bet: 0.134, face: [0.275, 0.713, 0.012] },
    maniac: { pre: [0.392, 0.215, 0.393], bet: 0.724, face: [0.265, 0.515, 0.22] }
  };

  function newSeen() { return { hands: 0, played: 0, raised: 0, bet: 0, check: 0, raise: 0, call: 0, fold: 0 }; }

  /* Adds one finished hand's moves by this seat. */
  function observe(seen, log, seat) {
    var played = false, raised = false;
    log.forEach(function (e) {
      if (e.seat !== seat) return;
      if (e.street === 0) {
        if (e.type === 'call' || e.type === 'raise') played = true;
        if (e.type === 'raise') raised = true;
      } else if (e.toCall === 0) seen[e.type === 'check' ? 'check' : 'bet']++;
      else seen[e.type]++;
    });
    seen.hands++;
    if (played) seen.played++;
    if (raised) seen.raised++;
  }

  /* What the moves seen say: the two grid shares, the likeliest type and how far ahead it is. */
  function read(seen) {
    var scores = B.ORDER.map(function (id) {
      var h = HABITS[id];
      var log = (seen.hands - seen.played) * Math.log(h.pre[0]) + (seen.played - seen.raised) * Math.log(h.pre[1]) + seen.raised * Math.log(h.pre[2]) +
        seen.bet * Math.log(h.bet) + seen.check * Math.log(1 - h.bet) +
        seen.fold * Math.log(h.face[0]) + seen.call * Math.log(h.face[1]) + seen.raise * Math.log(h.face[2]);
      return { id: id, log: log };
    }).sort(function (a, b) { return b.log - a.log; });
    var ratio = Math.exp(scores[0].log - scores[1].log);
    var acted = seen.bet + seen.raise + seen.call + seen.fold;
    return {
      playShare: seen.hands ? seen.played / seen.hands : null,
      aggShare: acted ? (seen.bet + seen.raise) / acted : null,
      lead: scores[0].id, ratio: ratio,
      state: seen.hands >= MAX_HANDS || (seen.hands >= MIN_HANDS && ratio >= CLEAR) ? 'clear' : seen.hands < MIN_HANDS ? 'early' : 'leaning'
    };
  }

  function evidence(seen) {
    return 'played ' + seen.played + ' of ' + seen.hands + ' hands and raised ' + seen.raised + ' before the flop; after it, bet or raised ' +
      (seen.bet + seen.raise) + ', called ' + seen.call + ', folded ' + seen.fold;
  }

  /* ---------- what the coach may use ---------- */
  /* The type the coach reasons with: the real one once known, else the player's guess, else null. */
  function believed(t, seat, ctx) {
    if (ctx.known && ctx.known(seat)) return t.players[seat].style;
    return (ctx.guess && ctx.guess(seat)) || null;
  }
  /* Says what stands in for each hidden type. */
  function basis(t, seats, ctx) {
    if (ctx.friends) return ''; /* friends have no types to guess */
    var guessed = [], unknown = [];
    seats.forEach(function (s) {
      if (ctx.known && ctx.known(s)) return;
      var g = believed(t, s, ctx);
      if (g) guessed.push(t.players[s].name + ' is a ' + B.STYLES[g].label);
      else unknown.push(t.players[s].name);
    });
    return (guessed.length ? ' This uses your guess that ' + guessed.join(' and ') + '.' : '') +
      (unknown.length ? ' With no guess for ' + unknown.join(' and ') + ', I weigh all four types evenly.' : '');
  }

  /* The style's name once the player may know it; otherwise only the player's name. */
  function who(t, seat, ctx) {
    var p = t.players[seat];
    return ctx.known && ctx.known(seat) ? p.name + ' (' + B.STYLES[p.style].label + ')' : p.name;
  }
  function habit(t, seat, ctx) {
    var p = t.players[seat];
    if (ctx.friends) return '';
    if (ctx.known && ctx.known(seat)) return B.STYLES[p.style].blurb;
    var g = believed(t, seat, ctx);
    if (g) return 'You guess ' + p.name + ' is a ' + B.STYLES[g].label + '. ' + B.STYLES[g].blurb;
    var st = ctx.seen && ctx.seen(seat);
    return st && st.hands ? 'So far ' + p.name + ' has put money in before the flop in ' + st.played + ' of ' + st.hands + ' hands and raised ' + st.raised + '.'
      : 'You have not watched ' + p.name + ' long enough to know their type.';
  }

  /* Equity against what each live opponent's moves say they hold. */
  function odds(t, hero, ctx) {
    var p = t.players[hero], known = p.hole.concat(t.board);
    var seats = live(t, hero);
    var ranges = seats.map(function (s) { return B.rangeFor(t, s, known, believed(t, s, ctx)); });
    var eq = seats.length ? PC.equity.equity(p.hole, t.board, ranges, { ms: 120, iterations: 3000, rand: ctx.rand }) : 1;
    return { equity: eq, ranges: ranges, seats: seats };
  }

  var CALL_VS = { rock: 0.06, shark: 0.12, station: 0.12, maniac: 0.28 };
  var OPEN = { early: 0.12, middle: 0.18, late: 0.3, blinds: 0.18 };

  /* What the coach would do here. best is one move; ok lists moves that are also fine. */
  function advise(t, hero, ctx) {
    /* one answer per decision, so the quiz, the hint and the grade never disagree */
    var key = [t.players[hero].hole.join(), t.board.join(), t.log.length,
      live(t, hero).map(function (s) { return believed(t, s, ctx); }).join()].join('|');
    if (!t.advice || t.advice.key !== key) t.advice = { key: key, value: work(t, hero, ctx) };
    return t.advice.value;
  }

  function work(t, hero, ctx) {
    var p = t.players[hero], L = t.legal(), o = odds(t, hero, ctx);
    var price = L.toCall ? L.toCall / (t.pot() + L.toCall) : 0;
    var a = { equity: o.equity, price: price, toCall: L.toCall, best: 'check', ok: [], why: '', odds: o };
    var stations = o.seats.filter(function (s) { return believed(t, s, ctx) === 'station'; });
    var hasStation = stations.length > 0;
    var handName = E.describe(p.hole, t.board);
    if (t.street === 0) {
      var q = B.percentile(p.hole), pos = position(t, hero);
      var rank = 'Your hand is in the top ' + Math.max(1, Math.round(q * 100)) + '% of starting hands.';
      var raiser = lastAggressor(t, hero);
      if (!raiser) {
        var th = OPEN[pos];
        if (L.toCall === 0) {
          a.best = q <= 0.1 ? 'raise' : 'check'; a.ok = q <= 0.25 ? ['check', 'raise'] : ['check'];
          a.why = rank + ' The flop is free here, so only raise with a strong hand.';
        } else {
          a.best = q <= th ? 'raise' : 'fold';
          if (q <= th + 0.08) a.ok.push('raise');
          if (q <= th + 0.12) a.ok.push('call');
          if (q > th - 0.05) a.ok.push('fold');
          a.why = rank + ' From ' + (pos === 'blinds' ? 'the blinds' : pos + ' position') + ' I open about the top ' + pct(th) + '. ' +
            (q <= th ? 'Raising beats limping: it can win the blinds at once.' : 'This one is too weak to start a pot with.');
        }
        return a;
      }
      var style = believed(t, raiser.seat, ctx);
      var vs = style ? CALL_VS[style] : B.ORDER.reduce(function (sum, id) { return sum + CALL_VS[id]; }, 0) / B.ORDER.length;
      var cut = vs / (raiser.raises > 0 ? 2 : 1);
      var pair = C.rank(p.hole[0]) === C.rank(p.hole[1]);
      var setMine = pair && L.toCall <= p.stack / 12;
      a.best = q <= 0.035 ? 'raise' : q <= cut || setMine ? 'call' : 'fold';
      if (L.toCall === 0) a.best = 'check';
      if (q <= 0.07) a.ok.push('call', 'raise');
      if (q <= cut + 0.06) a.ok.push('call');
      if (q > cut * 0.6 && q > 0.07) a.ok.push('fold');
      a.why = rank + ' You are facing a raise from ' + who(t, raiser.seat, ctx) + '. ' +
        (setMine && q > cut ? 'A small pair can call cheaply to hit three of a kind (about 1 time in 8), and fold if it misses.' : habit(t, raiser.seat, ctx)) + basis(t, [raiser.seat], ctx);
      return a;
    }
    var cls = B.classify(p.hole, t.board), outs = E.draws(p.hole, t.board).outs.length;
    var need = Math.max(0.35, 1 / (o.seats.length + 1) + 0.15);
    var chance = 'You have ' + handName + ' and win about ' + pct(o.equity) + ' of the time against what they likely hold.';
    if (L.toCall) {
      var priceText = 'Calling costs ' + money(L.toCall) + ', so you need ' + pct(price) + '.';
      if (o.equity >= Math.max(0.72, price + 0.25)) {
        a.best = 'raise'; a.ok = ['call'];
        a.why = chance + ' That is far ahead: raise and get paid.';
      } else if (o.equity >= price + 0.05) {
        a.best = 'call'; if (o.equity < price + 0.12) a.ok.push('fold');
        if (o.equity >= 0.6 || (cls === 'draw' && !hasStation)) a.ok.push('raise');
        a.why = chance + ' ' + priceText + ' The price is good, so call.';
      } else {
        a.best = 'fold'; if (o.equity >= price - 0.05) a.ok.push('call');
        a.why = chance + ' ' + priceText + ' The price is too high for your chance, so fold.';
      }
    } else if (o.equity >= need) {
      a.best = 'raise'; a.ok = ['check'];
      a.why = chance + ' That is ahead often enough to bet for value: weaker hands can still call.';
    } else {
      a.best = 'check';
      if ((cls === 'draw' || cls === 'medium') && !hasStation) a.ok.push('raise');
      a.why = chance + (o.equity >= 0.45 ? ' That is not far enough ahead to bet for value, so check.' : ' Betting mostly gets called by better hands, so check.');
    }
    a.why += basis(t, o.seats, ctx);
    a.bluff = hasStation && (cls === 'air' || (t.street === 3 && cls === 'draw') || (cls !== 'draw' && o.equity < 0.25));
    if (a.bluff) {
      var shown = stations.some(function (s) { return ctx.known && ctx.known(s); });
      a.bluffWhy = shown ? 'A Station is still in the hand and calls with almost anything, so a bluff cannot work.'
        : 'You guess ' + t.players[stations[0]].name + ' is a Station, who would call with almost anything, so a bluff is unlikely to work.';
    }
    a.cls = cls; a.outs = outs;
    return a;
  }

  function grade(advice, type) {
    var move = type === 'bet' ? 'raise' : type;
    var said = { fold: 'fold', check: 'check', call: 'call', raise: 'bet or raise' }[advice.best];
    if (move === 'raise' && advice.bluff) {
      return { grade: 'Mistake', reason: advice.bluffWhy + ' Save the bet for a hand that beats what they call with.' };
    }
    if (move === 'fold' && advice.toCall === 0) {
      return { grade: 'Mistake', reason: 'Checking was free. Never fold when you can see the next card for nothing.' };
    }
    if (move === advice.best) return { grade: 'Good', reason: advice.why };
    if (advice.ok.indexOf(move) >= 0) return { grade: 'Okay', reason: advice.why + ' My first choice was to ' + said + ', but this is reasonable.' };
    return { grade: 'Mistake', reason: advice.why + ' Better here: ' + said + '.' };
  }

  function options(correct, pool, n) {
    var list = [correct];
    pool.forEach(function (x) { if (list.length < n && list.indexOf(x) < 0) list.push(x); });
    return list;
  }
  function question(key, prompt, choices, answer, why, hint, order) {
    if (order) choices = order.filter(function (x) { return choices.indexOf(x) >= 0; });
    return { key: key, prompt: prompt, choices: choices, answer: choices.indexOf(answer), why: why, hint: hint };
  }
  function numberChoices(correct, pool) {
    var near = pool.slice().sort(function (a, b) { return Math.abs(a - correct) - Math.abs(b - correct); });
    return options(correct, near, 4).sort(function (a, b) { return a - b; });
  }

  var SIZE_WORDS = {
    small: 'A small bet (up to about a third of the pot) usually means a draw or a weak hand.',
    medium: 'A medium bet (half to three quarters of the pot) is usually a normal value bet.',
    large: 'A large bet (pot or more) is very strong or a bluff, and the style decides which.'
  };
  var PRE_READS = ['Big pairs and big aces', 'Good hands: pairs, aces, big cards', 'Almost anything'];
  var READS = ['Two pair or better', 'A good pair', 'A weaker pair', 'A draw', 'Nothing much, a bluff'];
  var READ_OF = { monster: 0, strong: 1, medium: 2, draw: 3, air: 4 };

  function readQuestion(t, hero, ctx, key) {
    var bet = lastAggressor(t, hero);
    if (!bet) return null;
    var p = t.players[hero], range = B.rangeFor(t, bet.seat, p.hole.concat(t.board), believed(t, bet.seat, ctx));
    var total = 0, mass, answer, choices, why;
    range.forEach(function (r) { total += r.w; });
    if (t.street === 0) {
      mass = [0, 0, 0];
      range.forEach(function (r) { var q = B.percentile(r.cards); mass[q <= 0.08 ? 0 : q <= 0.25 ? 1 : 2] += r.w / total; });
      choices = PRE_READS;
      answer = mass[0] > 0.45 ? 0 : mass[0] + mass[1] > 0.6 ? 1 : 2;
      why = habit(t, bet.seat, ctx) + basis(t, [bet.seat], ctx);
    } else {
      mass = [0, 0, 0, 0, 0];
      range.forEach(function (r) { mass[READ_OF[B.classify(r.cards, t.board)]] += r.w / total; });
      choices = t.street === 3 ? READS.filter(function (x) { return x !== 'A draw'; }) : READS;
      answer = mass.indexOf(Math.max.apply(null, mass));
      why = SIZE_WORDS[B.sizeBucket(bet.sizeOfPot)] + ' ' + habit(t, bet.seat, ctx) + ' My estimate: ' +
        READS.map(function (name, i) { return mass[i] >= 0.05 ? name.toLowerCase() + ' ' + pct(mass[i]) : ''; }).filter(Boolean).join(', ') + '.' + basis(t, [bet.seat], ctx);
    }
    var label = t.street === 0 ? PRE_READS[answer] : READS[answer];
    var verb = t.street === 0 ? 'raised' : bet.type === 'bet' ? 'bet' : 'raised';
    var q = question(key, who(t, bet.seat, ctx) + ' ' + verb + ' to ' + money(bet.to) + '. What do they most likely hold?',
      choices.slice(), label, why, 'Think about how big the bet is, then how often this player bets at all.');
    q.read = bet.seat;
    return q;
  }

  /* The quiz before a move. Each question has a key so it is asked once. */
  function questions(t, hero, ctx) {
    var p = t.players[hero], L = t.legal(), out = [], s = t.street;
    var at = 's' + s, facing = at + 'b' + t.currentBet;
    if (s === 0) {
      var q = B.percentile(p.hole), strength = strengthName(q);
      out.push(question(at + 'strength', 'How strong are your two cards?', ['Premium', 'Strong', 'Playable', 'Weak'], strength,
        'These are in the top ' + Math.max(1, Math.round(q * 100)) + '% of starting hands. Pairs, high cards, matching suits and close ranks make a hand stronger.',
        'Look for a pair, high cards, the same suit, or ranks next to each other.'));
      var pos = position(t, hero), POS = { early: 'Early (act first)', middle: 'Middle', late: 'Late (act near last)', blinds: 'In the blinds' };
      out.push(question(at + 'seat', 'Where are you sitting this hand?', [POS.early, POS.middle, POS.late, POS.blinds], POS[pos],
        'The later you act, the more you have seen before deciding, so you can play more hands. In the blinds you have money in already but act first after the flop.',
        'Find the dealer button and the two blinds.'));
      var pre = readQuestion(t, hero, ctx, facing + 'read');
      if (pre) out.push(pre);
      return out;
    }
    var board = t.board, hand = E.describe(p.hole, board), cat = E.category(E.evaluate(p.hole.concat(board)));
    var NAMES = ['High card (nothing yet)'].concat(E.CATEGORY.slice(1));
    out.push(question(at + 'have', 'What do you have right now?', options(NAMES[cat], [NAMES[cat + 1], NAMES[cat - 1], NAMES[1], NAMES[0], NAMES[4], NAMES[5]].filter(Boolean), 4), NAMES[cat],
      'You have ' + hand + '.', 'Use your two cards with the shared cards to make the best five.', NAMES));
    if (s === 1) {
      var tex = E.texture(board);
      out.push(question(at + 'texture', 'Is this flop wet or dry?', ['Wet: many draws possible', 'Dry: few draws possible'],
        tex === 'wet' ? 'Wet: many draws possible' : 'Dry: few draws possible',
        tex === 'wet' ? 'Matching suits or close ranks here let others have straight and flush draws.' : 'The ranks are spread out and the suits differ, so few hands can be drawing.',
        'Check the suits, and how close the ranks are.'));
    }
    var outs = 0;
    if (s < 3 && cat < 4) {
      var d = E.draws(p.hole, board);
      outs = d.outs.length;
      var kinds = [d.flush ? 'a flush draw' : '', d.openEnded ? 'an open-ended straight draw' : '', d.gutshot ? 'a gutshot straight draw' : ''].filter(Boolean).join(' and ');
      out.push(question(at + 'outs', 'How many outs do you have to a straight or flush?', numberChoices(outs, [0, 4, 8, 9, 12, 15]).map(String), String(outs),
        outs ? 'You have ' + kinds + ': ' + outs + ' cards make it (' + d.outs.map(C.label).join(' ') + ').' : 'No single next card gives you a straight or flush with your cards.',
        'A flush draw is usually 9 outs, open-ended 8, a gutshot 4.'));
    }
    if (outs) {
      var factor = s === 1 ? 4 : 2, unseen = 52 - 2 - board.length;
      var exact = E.hitChance(outs, unseen, s === 1 ? 2 : 1);
      var rough = outs * factor;
      out.push(question(at + 'chance', 'Roughly what is your chance to hit' + (s === 1 ? ' by the river?' : ' on the river?'),
        numberChoices(rough, [rough / 2, rough * 2, rough + 15, rough - 12].filter(function (x) { return x > 0 && x < 100; })).map(function (x) { return x + '%'; }), rough + '%',
        'Outs x ' + factor + ': ' + outs + ' x ' + factor + ' = ' + rough + '%. The exact figure is ' + (exact * 100).toFixed(1) + '%.',
        'Rule of thumb: outs x 4 on the flop, outs x 2 on the turn.'));
    }
    if (L.toCall) {
      var advice = advise(t, hero, ctx), price = Math.round(advice.price * 100);
      out.push(question(facing + 'price', 'Calling costs ' + money(L.toCall) + ' and the pot is ' + money(t.pot()) + '. What is the price (your share of the pot after calling)?',
        numberChoices(price, [price * 2, Math.round(price / 2), price + 15, price + 28, price - 12].filter(function (x) { return x > 0 && x < 100; })).map(function (x) { return x + '%'; }), price + '%',
        'Price = call / (pot + call) = ' + money(L.toCall) + ' / ' + money(t.pot() + L.toCall) + ' = ' + price + '%.',
        'Divide the call by the pot plus the call.'));
      var worth = advice.best !== 'fold';
      out.push(question(facing + 'worth', 'Is your chance of winning worth that price?', ['Yes, carry on', 'No, fold'], worth ? 'Yes, carry on' : 'No, fold',
        'You win about ' + pct(advice.equity) + ' against their likely hands and need ' + price + '%.' + basis(t, advice.odds.seats, ctx), 'Compare your chance of winning with the price.'));
    }
    if (s === 3) {
      var nuts = E.nuts(board);
      out.push(question(at + 'nuts', 'What is the best hand anyone could have on this board?',
        options(E.CATEGORY[nuts.category], [E.CATEGORY[nuts.category - 1], E.CATEGORY[nuts.category + 1], 'Flush', 'Straight', 'Three of a kind', 'Full house', 'Two pair'].filter(Boolean), 4),
        E.CATEGORY[nuts.category], 'The best is ' + E.name(nuts.score) + ', for example with ' + nuts.hole.map(C.label).join(' ') + '.',
        'Look for a paired board (full house), three of a suit (flush), then straights.', E.CATEGORY));
      if (!L.toCall) {
        var river = advise(t, hero, ctx), bet = river.best === 'raise' && !river.bluff;
        out.push(question(at + 'plan', 'No one has bet. Bet for value, or check?', ['Bet for value', 'Check'], bet ? 'Bet for value' : 'Check',
          river.why, 'Bet only if worse hands would call you.'));
      }
    }
    var read = readQuestion(t, hero, ctx, facing + 'read');
    if (read) out.push(read);
    return out;
  }

  var GLOSSARY = {
    outs: 'Cards still unseen that would complete your hand.',
    price: 'What a call costs compared with the pot: call / (pot + call). Also called pot odds.',
    kicker: 'Your side card. It decides ties between equal pairs.',
    blinds: 'Forced bets the two players after the button put in to start the pot.',
    button: 'The dealer marker. The button acts last after the flop.',
    flop: 'The first three shared cards.', turn: 'The fourth shared card.', river: 'The fifth and last shared card.',
    bluff: 'Betting a weak hand to make a better one fold.',
    draw: 'A hand that needs one more card to become a straight or flush.',
    gutshot: 'A straight draw missing a middle card: 4 outs.',
    'open-ended': 'Four in a row that either end completes: 8 outs.',
    overpair: 'A pocket pair higher than every card on the board.',
    set: 'Three of a kind made from a pocket pair.',
    limping: 'Just calling the big blind before the flop instead of raising.',
    value: 'A value bet is one that worse hands will call.'
  };

  PC.coach = { questions: questions, advise: advise, grade: grade, position: position, strengthName: strengthName, GLOSSARY: GLOSSARY, odds: odds,
    TIGHT: TIGHT, PASSIVE: PASSIVE, newSeen: newSeen, observe: observe, read: read, evidence: evidence };
})(window.PC = window.PC || {});
