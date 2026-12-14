/* The 24 scenario lessons, as data, and the few lines that play one on the engine.
   Seat 0 is the player. Money is in cents; blinds are $0.05/$0.10 and every stack is $10.00.
   Steps: 'seat:move' is a scripted move (f fold, k check, c call, r60 bet or raise to 60);
   {say} is narration; {q, choices, a, why} is a decision, {move} the move made after it.
   {fact} holds what the decision states, checked against the evaluator in tests.html. */
(function (PC) {
  'use strict';
  var C = PC.cards;

  var TRACKS = ['Basics', 'Your cards', 'The board', 'Price and odds', 'Reading players', 'Whole hands'];
  var lessons = [];

  /* ---------- running a lesson ---------- */
  function deckFor(lesson) {
    var n = lesson.holes.length, first = [], second = [], used = {};
    for (var k = 1; k <= n; k++) {
      var cards = C.parseAll(lesson.holes[(lesson.button + k) % n]);
      first.push(cards[0]); second.push(cards[1]);
    }
    var deck = first.concat(second, C.parseAll(lesson.board));
    deck.forEach(function (c) { used[c] = true; });
    return deck.concat(C.deck().filter(function (c) { return !used[c]; }));
  }

  function Run(lesson) {
    var names = PC.bots.NAMES;
    var players = [{ name: 'You', stack: 1000 }].concat(lesson.styles.map(function (s, i) { return { name: names[i], style: s, stack: 1000 }; }));
    var n = players.length;
    this.lesson = lesson;
    this.table = new PC.engine.Table(players, { smallBlind: 5, bigBlind: 10, unit: 5, button: (lesson.button + n - 1) % n });
    this.table.startHand({ deck: deckFor(lesson) });
    this.i = 0;
    this.picks = [];
    this.picked = null;
  }
  Run.prototype.step = function () { return this.lesson.steps[this.i]; };
  Run.prototype.done = function () { return this.i >= this.lesson.steps.length; };
  Run.prototype.move = function (code) {
    var t = this.table, parts = code.split(':'), m = parts[1];
    if (t.over || Number(parts[0]) !== t.toAct) throw new Error(this.lesson.id + ': it is not seat ' + parts[0] + "'s turn at " + code);
    if (m[0] === 'r') t.act({ type: 'raise', to: Number(m.slice(1)) });
    else t.act({ type: { f: 'fold', k: 'check', c: 'call' }[m] });
  };
  Run.prototype.answer = function (i) {
    if (this.picked !== null) return;
    this.picked = i;
    this.picks.push(i);
  };
  /* Leaves the current step, making its move. */
  Run.prototype.next = function () {
    var s = this.step();
    if (typeof s === 'string') this.move(s);
    else if (s.q) {
      if (this.picked === null) return;
      if (s.move) this.move(s.move);
    }
    this.picked = null;
    this.i++;
  };

  function decisions(lesson) { return lesson.steps.filter(function (s) { return s.q; }); }
  function score(lesson, picks) {
    return decisions(lesson).filter(function (d, i) { return picks[i] === d.a; }).length;
  }
  /* A run brought back to where the saved answers stop. */
  function resume(lesson, picks) {
    var run = new Run(lesson), used = 0;
    while (used < picks.length && !run.done()) {
      if (run.step().q) run.answer(picks[used++]);
      run.next();
    }
    return run;
  }

  PC.lessons = lessons;
  PC.lesson = { TRACKS: TRACKS, Run: Run, resume: resume, decisions: decisions, score: score };

  function track(name, list) {
    list.forEach(function (l) { l.track = name; lessons.push(l); });
  }

  /* ---------- tracks ---------- */
  track('Basics', [
    { id: 'showdown', title: 'Which hand wins', intro: 'Two players see all five shared cards with you. Name each hand and find the winner.',
      styles: ['shark', 'station'], button: 0, holes: ['Ah 9h', 'Ks Qd', '7c 7d'], board: 'Jh Th 4s 9c 2h',
      steps: ['0:c', '1:c', '2:k',
        { q: 'The flop is down. What do you have right now?', choices: ['A pair', 'Only ace high, with a flush draw', 'A flush'], a: 1,
          why: 'You have ace high: nothing is paired yet. Three hearts are in view between your cards and the board, so two more would make a flush.', fact: { hand: 'ace high' } },
        '1:k', '2:k', '0:k', '1:k', '2:k', '0:k',
        { q: 'All five cards are out. What is your best five-card hand?', choices: ['A pair of nines', 'A straight', 'A flush, ace high'], a: 2,
          why: 'Your two hearts and three on the board make a flush, ace high. It beats your pair of nines, and only your best five cards count.', fact: { hand: 'a flush, ace high' } },
        { q: 'Ava holds K-Q and Ben holds 7-7. Who wins?', choices: ['You, with the flush', 'Ava, with a straight', 'Ben, with two sevens'], a: 0,
          why: 'Ava has a straight, king high, and Ben only a pair of sevens. A flush ranks above a straight, so the pot is yours.', fact: { hand: 'a flush, ace high', winners: [0] } },
        '1:k', '2:k', '0:k'] },
    { id: 'seats', title: 'Seats, blinds and betting order', intro: 'Six players. The D marks the dealer button, and SB and BB mark the two blinds.',
      styles: ['rock', 'shark', 'station', 'maniac', 'trapper'], button: 3, holes: ['Kc 8d', '9s 4h', 'Qd 3c', 'As Js', '7h 6h', 'Td 2s'], board: '5c Jd 2h 8s 4c',
      steps: [
        { q: 'The blinds are in. Who acts first before the flop?', choices: ['The small blind', 'You, just after the big blind', 'The button'], a: 1,
          why: 'Before the flop the action starts left of the big blind, which is you. The blinds have already put money in, so they act last this round.' },
        { q: 'You are first to act with K-8 of different suits. What do you do?', choices: ['Fold', 'Call $0.10', 'Raise to $0.30'], a: 0,
          why: 'Five players still act after you and K-8 is weak. Fold: it costs nothing from this seat.', move: '0:f' },
        '1:f', '2:f', '3:c', '4:c', '5:k',
        { q: 'The flop is out. Who acts first now?', choices: ['Eli, the big blind', 'Cal, the button', 'Dee, the small blind'], a: 2,
          why: 'After the flop the action starts with the first player left of the button who is still in. That is the small blind here.' },
        { q: 'Who acts last on this flop, having seen what everyone else did?', choices: ['Cal, on the button', 'Dee, in the small blind', 'Eli, in the big blind'], a: 0,
          why: 'The button acts last on every street after the flop. That extra information is why the late seats can play more hands.' },
        '4:k', '5:k', '3:k'] },
    { id: 'split', title: 'Split pots and kickers', intro: 'Three players hold an ace. The side card decides what happens.',
      styles: ['station', 'shark'], button: 0, holes: ['As Kd', 'Ah Qc', 'Ad Ks'], board: 'Ac 9h 6d 4s 2c',
      steps: ['0:c', '1:c', '2:k',
        { q: 'What do you have on this flop?', choices: ['Top pair with a king kicker', 'Two pair', 'Three aces'], a: 0,
          why: 'You pair the ace on the board, the highest card there. Your king is the kicker, the side card that breaks ties between equal pairs.', fact: { hand: 'top pair, king kicker' } },
        '1:k', '2:k', '0:k', '1:k', '2:k', '0:k',
        { q: 'Ava shows A-Q. Who is ahead between you two?', choices: ['Ava, because a queen came first', 'You, because your king beats the queen', 'Nobody, you both have aces'], a: 1,
          why: 'You both have a pair of aces, so the next highest card decides. Your king beats Ava\'s queen.', fact: { hand: 'top pair, king kicker' } },
        { q: 'Ben shows A-K, the same ranks as you. What happens to the pot?', choices: ['The first to bet takes it', 'Spades beat diamonds', 'You and Ben split it'], a: 2,
          why: 'Your best five cards and Ben\'s are equal, so you split the pot. Suits never rank one hand above another.', fact: { winners: [0, 2] } },
        '1:k', '2:k', '0:k'] },
    { id: 'fullhand', title: 'One hand from start to finish', intro: 'Follow one whole hand: the deal, four betting rounds and the showdown.',
      styles: ['station', 'rock'], button: 0, holes: ['As Kh', 'Kc Td', '9s 4d'], board: 'Ks 8d 3c 5h 2d',
      steps: [
        { say: 'Each player gets two private cards, and the two blinds are already in. You hold ace-king, one of the best starting hands.' },
        { q: 'You act first before the flop. What do you do with A-K?', choices: ['Fold', 'Call $0.10', 'Raise to $0.30'], a: 2,
          why: 'A strong hand should raise: worse hands pay more to continue. Calling lets weak hands in cheaply.', move: '0:r30' },
        '1:c', '2:f',
        { say: 'Ava calls and Ben folds. The dealer now turns three shared cards, the flop, and a new betting round starts.' },
        '1:k',
        { q: 'You have top pair with the best kicker and Ava checks. What now?', choices: ['Bet $0.40', 'Check', 'Fold'], a: 0,
          why: 'You are very likely ahead, so bet for value. A Station calls with worse kings, eights and draws.', move: '0:r40', fact: { hand: 'top pair, ace kicker' } },
        '1:c',
        { say: 'The fourth card is the turn. It changes little, and both players check.' },
        '1:k', '0:k',
        { say: 'The fifth card is the river. No more cards come, so what you have now is final.' },
        '1:k', '0:r60', '1:c',
        { say: 'You bet once more and Ava calls. At the showdown your pair of kings with an ace beats Ava\'s pair of kings with a ten.' }] }
  ]);

})(window.PC = window.PC || {});
