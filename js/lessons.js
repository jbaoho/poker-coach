/* The scenario lessons, as data, and the few lines that play one on the engine.
   Seat 0 is the player. Money is in cents; blinds are $0.05/$0.10 and every stack is $10.00,
   unless a lesson sets blinds: [small, big] and stacks: one amount, or one per seat.
   The Advanced lessons are in lessons-advanced.js.
   A lesson takes its level from its track. A decision's `a` indexes `choices` as written here:
   the screen shuffles them, and saved picks keep the written index.
   Steps: 'seat:move' is a scripted move (f fold, k check, c call, r60 bet or raise to 60);
   {say} is narration; {q, choices, a, why} is a decision, {move} the move made after it.
   {show} turns every card up for a decision; {fact} holds what it states, checked against the
   evaluator and outs calculator in tests.html. */
(function (PC) {
  'use strict';
  var C = PC.cards;

  var LEVELS = [
    { id: 'novice', name: 'Novice', tracks: ['Basics', 'Your cards', 'The board'] },
    { id: 'intermediate', name: 'Intermediate', tracks: ['Price and odds', 'Reading players', 'Whole hands'] },
    { id: 'advanced', name: 'Advanced', tracks: ['Preflop like a pro', 'Ranges, combos and blockers', 'Bet sizing',
      'Stacks and implied odds', 'Bluffing math', 'How pros and players really play'] }
  ];
  var TRACKS = [];
  LEVELS.forEach(function (v) { TRACKS = TRACKS.concat(v.tracks); });
  var lessons = [];
  function levelOf(track) { return LEVELS.filter(function (v) { return v.tracks.indexOf(track) >= 0; })[0]; }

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

  /* rand orders the choices, afresh for every try. */
  function Run(lesson, rand) {
    var names = PC.bots.NAMES;
    var blinds = lesson.blinds || [5, 10];
    function stack(seat) { return [].concat(lesson.stacks || 1000)[Array.isArray(lesson.stacks) ? seat : 0]; }
    var players = [{ name: 'You', stack: stack(0) }].concat(lesson.styles.map(function (s, i) { return { name: names[i], style: s, stack: stack(i + 1) }; }));
    var n = players.length;
    this.lesson = lesson;
    this.table = new PC.engine.Table(players, { smallBlind: blinds[0], bigBlind: blinds[1], unit: Math.min(5, blinds[0]), button: (lesson.button + n - 1) % n });
    this.orders = lesson.steps.map(function (s) {
      return s.q ? C.shuffle(s.choices.map(function (c, i) { return i; }), rand || Math.random) : null;
    });
    this.table.startHand({ deck: deckFor(lesson) });
    this.i = 0;
    this.picks = [];
    this.picked = null;
  }
  Run.prototype.step = function () { return this.lesson.steps[this.i]; };
  /* The order to show this decision's choices in, as indexes into the written list. */
  Run.prototype.order = function () { return this.orders[this.i]; };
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
  PC.lesson = { LEVELS: LEVELS, TRACKS: TRACKS, track: track, Run: Run, resume: resume, decisions: decisions, score: score };

  function track(name, list) {
    var level = levelOf(name).id;
    list.forEach(function (l) { l.track = name; l.level = level; lessons.push(l); });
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
        { show: true, q: 'Ava holds K-Q and Ben holds 7-7. Who wins?', choices: ['You, with the flush', 'Ava, with a straight', 'Ben, with two sevens'], a: 0,
          why: 'Ava has a straight, king high, and Ben only a pair of sevens. A flush ranks above a straight, so the pot is yours.', fact: { hand: 'a flush, ace high', winners: [0] } },
        '1:k', '2:k', '0:k'] },
    { id: 'seats', title: 'Seats, blinds and betting order', intro: 'Six players. The D marks the dealer button, and SB and BB mark the two blinds.',
      styles: ['rock', 'shark', 'station', 'maniac', 'rock'], button: 3, holes: ['Kc 8d', '9s 4h', 'Qd 3c', 'As Js', '7h 6h', 'Td 2s'], board: '5c Jd 2h 8s 4c',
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
        { show: true, q: 'Ava shows A-Q. Who is ahead between you two?', choices: ['Ava, because a queen came first', 'You, because your king beats the queen', 'Nobody, you both have aces'], a: 1,
          why: 'You both have a pair of aces, so the next highest card decides. Your king beats Ava\'s queen.', fact: { hand: 'top pair, king kicker' } },
        { show: true, q: 'Ben shows A-K, the same ranks as you. What happens to the pot?', choices: ['The first to bet takes it', 'Spades beat diamonds', 'You and Ben split it'], a: 2,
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

  track('Your cards', [
    { id: 'ak-early', title: 'Ace-king first to act', intro: 'You are first to speak at a six-player table.',
      styles: ['rock', 'shark', 'station', 'maniac', 'shark'], button: 3, holes: ['As Kd', '9s 4h', 'Qd 3c', '8s 5d', '7h 2c', 'Td 6s'], board: '5c Jd 2h 8c 4c',
      steps: [
        { q: 'How strong is ace-king?', choices: ['Weak', 'Playable', 'Premium'], a: 2,
          why: 'Two top cards make the best pair with the best kicker when they hit. Only the biggest pairs are clearly ahead of it.' },
        { q: 'You act first. What do you do?', choices: ['Raise to $0.30', 'Call $0.10', 'Fold'], a: 0,
          why: 'Raise, even from the earliest seat. It builds the pot while you are likely ahead and pushes out weak hands that could outdraw you.', move: '0:r30' },
        '1:f', '2:f', '3:f', '4:f', '5:f',
        { say: 'Everyone folds and you take the blinds. Winning a small pot without a flop is a fine result.' }] },
    { id: 'seven-two', title: 'Seven-two on the button', intro: 'You have the best seat at the table and the worst starting hand.',
      styles: ['station', 'shark', 'maniac', 'rock', 'station'], button: 0, holes: ['7c 2d', '9s 4h', 'Qd 3c', 'As Js', 'Kh 9d', 'Td 8s'], board: '5c Jd 2h 8c 4c',
      steps: ['3:c', '4:f', '5:f',
        { q: 'How strong is 7-2 of different suits?', choices: ['Weak', 'Playable', 'Strong'], a: 0,
          why: 'Both cards are low, the suits differ and they are too far apart for an easy straight. It is the worst starting hand in the game.' },
        { q: 'One player has called. You are on the button. What do you do?', choices: ['Call, the seat is good', 'Fold', 'Raise to scare them off'], a: 1,
          why: 'A good seat cannot rescue this hand. Fold and wait; the money you do not lose counts as much as the money you win.', move: '0:f' },
        '1:c', '2:k'] },
    { id: 'eights', title: 'Eights against a Rock raise', intro: 'Cal is a Rock, who raises only with big hands. You hold a small pair.',
      styles: ['station', 'shark', 'rock', 'maniac', 'shark'], button: 0, holes: ['8s 8d', '9s 4h', 'Qd 3c', 'Ah Kh', '7h 2c', 'Td 6s'], board: 'Kc 8h 4d 2s 3h',
      steps: ['3:r30', '4:f', '5:f',
        { q: 'The Rock raised to $0.30. What do you do with two eights?', choices: ['Fold, the Rock has it', 'Raise to $0.90', 'Call, hoping to flop a third eight'], a: 2,
          why: 'This is set mining: call a small amount and hope for three of a kind, which comes about 1 time in 8. If it does, a Rock with a big pair often pays you a lot.', move: '0:c' },
        '1:f', '2:f',
        '3:r40',
        { q: 'The flop brings an eight and Cal bets $0.40. What do you have?', choices: ['A set of eights', 'A pair of eights under the king', 'Two pair'], a: 0,
          why: 'Your pair plus the eight on the board is a set. It is well hidden and beats every pair and two pair.', fact: { hand: 'a set of eights' } },
        { q: 'How do you play it?', choices: ['Fold to the big card', 'Raise to $1.20', 'Fold, a Rock only bets the best'], a: 1,
          why: 'You beat ace-king and aces, exactly what a Rock raises with. Raise and get paid while Cal likes the hand.', move: '0:r120', fact: { hand: 'a set of eights' } },
        '3:c'] },
    { id: 'jt-suited', title: 'Jack-ten suited, late', intro: 'Two players have called before you and you act late.',
      styles: ['shark', 'rock', 'station', 'maniac', 'station'], button: 0, holes: ['Jh Th', '9s 4h', 'Qd 3c', 'As 5s', '7d 7c', 'Kd 6s'], board: '9h 8c 2h 3s 4d',
      steps: ['3:c', '4:c', '5:f',
        { q: 'Two players called. What do you do with J-10 of hearts on the button?', choices: ['Call $0.10', 'Fold', 'Go all-in'], a: 0,
          why: 'Suited, connected cards play well cheaply against several players, where a straight or flush gets paid. You act last after the flop, so call.', move: '0:c' },
        '1:f', '2:k', '2:k', '3:k', '4:k',
        { q: 'The flop is 9-8-2 with two hearts. How many outs do you have to a straight or flush?', choices: ['8', '9', '15'], a: 2,
          why: 'There are 9 hearts and 8 queens or sevens, and two of those are hearts, so 15 outs. By the river you hit 54.1% of the time.', fact: { outs: 15, chance: '54.1%' } },
        '0:k'] }
  ]);

  track('The board', [
    { id: 'nut-flush', title: 'The nut flush draw', intro: 'You raised with ace-queen of hearts and one player called.',
      styles: ['shark'], button: 0, holes: ['Ah Qh', 'Ks Jd'], board: 'Kh 7h 2c 9s 3d',
      steps: ['0:r30', '1:c', '1:r30',
        { q: 'Ava bets on K-7-2 with two hearts. How many cards complete your flush?', choices: ['4', '9', '13'], a: 1,
          why: 'There are 13 hearts, and you see 4 of them, so 9 outs. It is the nut flush draw because no flush can beat one with your ace, and 3 aces may also win.', fact: { outs: 9 } },
        { q: 'What is your chance of making the flush by the river?', choices: ['About 18%', 'About 70%', 'About 35%'], a: 2,
          why: 'On the flop, multiply outs by 4: 9 x 4 is about 36%. The exact figure is 35.0%, and Ava asks for only 25% of the pot.', fact: { outs: 9, chance: '35.0%', price: 25 }, move: '0:c' },
        { say: 'You call. The price was well under your chance, even before counting the aces.' }] },
    { id: 'open-ended', title: 'The open-ended straight draw', intro: 'You called a raise with queen-jack.',
      styles: ['shark'], button: 0, holes: ['Qc Jd', 'As Th'], board: 'Ts 9d 3c 4h 2s',
      steps: ['0:c', '1:r30', '0:c', '1:r30',
        { q: 'The flop is 10-9-3. Which cards make your straight?', choices: ['Kings and eights', 'Only kings', 'Aces and sevens'], a: 0,
          why: 'You hold four in a row, Q-J-10-9, so a king or an eight completes it. That is 4 of each, or 8 outs.', fact: { outs: 8 } },
        { q: 'What is your chance of making it by the river?', choices: ['About 16%', 'About 32%', 'About 50%'], a: 1,
          why: 'Outs x 4 on the flop: 8 x 4 is 32%. The exact figure is 31.5%, more than the 25% this bet asks, so call.', fact: { outs: 8, chance: '31.5%', price: 25 }, move: '0:c' },
        { say: 'With two ways to hit, this is one of the better draws to hold.' }] },
    { id: 'paired', title: 'A paired board', intro: 'Two nines arrive on the flop.',
      styles: ['station'], button: 0, holes: ['Kd Qs', 'Ac 4d'], board: '9h 9c 4s Ks 2d',
      steps: ['0:c', '1:k', '1:k',
        { q: 'The flop is 9-9-4. What do you have?', choices: ['Two pair of your own', 'Only the pair of nines everyone shares', 'Three nines'], a: 1,
          why: 'The pair sits on the board, so every player has it. All you add is your king and queen as high cards.', fact: { hand: 'only the pair on the board' } },
        '0:k', '1:k',
        { q: 'A king comes on the turn. What do you have now?', choices: ['A full house', 'Three of a kind', 'Two pair, kings and nines'], a: 2,
          why: 'Your king pairs, giving two pair with the nines. It is strong, but no longer safe from a nine.', fact: { hand: 'two pair, kings and nines' } },
        { q: 'On a paired board, which single card in an opponent\'s hand beats your two pair?', choices: ['A nine', 'A four', 'A queen'], a: 0,
          why: 'A nine makes three of a kind, which beats two pair. A paired board also makes full houses possible, so go carefully if someone raises.' },
        '0:r15', '1:c'] },
    { id: 'board-straight', title: 'A straight that is not the best', intro: 'You see the flop with a small pair and the board runs toward a straight.',
      styles: ['rock'], button: 0, holes: ['4d 4h', 'Tc 9s'], board: '5d 6c 7h 8s 2c',
      steps: ['0:c', '1:k', '1:k', '0:k', '1:k', '0:k', '1:r20',
        { q: 'The board is 5-6-7-8-2. What do you have?', choices: ['A pair of fours', 'A straight, eight high', 'A straight, nine high'], a: 1,
          why: 'Your four plus 5-6-7-8 is a straight. It is the lowest straight this board allows.', fact: { hand: 'a straight, eight high' } },
        { q: 'What is the best hand anyone could hold here?', choices: ['Your straight', 'A nine for a nine-high straight', '10-9 for a ten-high straight'], a: 2,
          why: 'With 10-9, the straight runs from six to ten. Any single nine also beats you with a nine-high straight.', fact: { nuts: 'a straight, ten high' } },
        { q: 'The Rock bets $0.20 into $0.20. What do you do?', choices: ['Fold', 'Raise to $1.00', 'Go all-in'], a: 0,
          why: 'A Rock rarely bets big without a big hand, and any nine beats you. Fold a straight that is only the bottom one.', move: '0:f', fact: { price: 33 } },
        { say: 'Ben had 10-9, the best possible hand. Read the board first, then your own cards.' }] }
  ]);

  track('Price and odds', [
    { id: 'flush-rock', title: 'A flush draw against a Rock', intro: 'You have a flush draw on the turn and a Rock bets half the pot.',
      styles: ['rock'], button: 0, holes: ['Qh Jh', 'As Ks'], board: 'Kh 8h 4c 2s 5d',
      steps: ['0:r30', '1:c', '1:k', '0:k', '1:r30',
        { q: 'The pot is $0.90 with Ava\'s bet and calling costs $0.30. What is the price?', choices: ['25%', '33%', '50%'], a: 0,
          why: 'Price is the call divided by the pot after calling: 30 / 120 is 25%. You need to win at least that often.', fact: { price: 25 } },
        { q: 'You have 9 outs with one card to come. Call or fold?', choices: ['Call, a flush is strong', 'Fold', 'Raise to $1.00'], a: 1,
          why: 'Outs x 2 is 18%, and the exact figure is 19.6%, under the 25% price. A Rock rarely pays off when the third heart arrives, so fold.', move: '0:f', fact: { outs: 9, chance: '19.6%', price: 25 } }] },
    { id: 'flush-station', title: 'The same draw against a Station', intro: 'The same cards and the same bet, but this time the bettor calls almost anything.',
      styles: ['station'], button: 0, holes: ['Qh Jh', 'Kd 9s'], board: 'Kh 8h 4c 2s 5h',
      steps: ['0:r30', '1:c', '1:k', '0:k', '1:r30',
        { q: 'The price is still 25% and you still have 9 outs. What do you do?', choices: ['Fold, the price is too high', 'Raise to $1.00', 'Call'], a: 2,
          why: 'Your 19.6% chance is a little under the 25% price now. A Station will call a river bet, so the money you win when you hit makes up the gap.', move: '0:c', fact: { outs: 9, chance: '19.6%', price: 25 } },
        '1:k',
        { q: 'The river is a heart and Ava checks. What now?', choices: ['Bet $0.90', 'Check', 'Fold'], a: 0,
          why: 'You made a king-high flush, which beats what a Station calls with. Bet big: this is the payment your call was for.', move: '0:r90', fact: { hand: 'a flush, king high' } },
        '1:c'] },
    { id: 'gutshot', title: 'A gutshot against a big bet', intro: 'You have queen-jack and only one rank can make your straight.',
      styles: ['shark'], button: 0, holes: ['Qc Jd', 'As 9h'], board: '9s 8d 3c 2h 5s',
      steps: ['0:r30', '1:c', '1:k', '0:k', '1:r60',
        { q: 'On 9-8-3-2, how many outs make your straight?', choices: ['8', '4', '2'], a: 1,
          why: 'Only a ten fills Q-J-10-9-8, so 4 outs. A straight missing a middle card is called a gutshot.', fact: { outs: 4 } },
        { q: 'Ava bets the whole pot, $0.60. Call or fold?', choices: ['Fold', 'Call', 'Raise'], a: 0,
          why: 'The price is 33% and your chance is 8.7%. That gap is far too wide, so fold.', move: '0:f', fact: { outs: 4, chance: '8.7%', price: 33 } }] },
    { id: 'oesd-small', title: 'A draw against a small bet', intro: 'You have nine-eight and the flop gives you a draw at both ends.',
      styles: ['shark'], button: 0, holes: ['9s 8d', 'Ah 7c'], board: '7h 6c 2d Ks 3h',
      steps: ['0:c', '1:r30', '0:c', '1:r20',
        { q: 'Ava bets $0.20, a third of the pot. What is the price?', choices: ['33%', '20%', '10%'], a: 1,
          why: 'You pay $0.20 to play for a $1.00 pot: 20%. Small bets give you a cheap look.', fact: { price: 20 } },
        { q: 'A ten or a five makes your straight. Call or fold?', choices: ['Fold', 'Go all-in', 'Call'], a: 2,
          why: 'You have 8 outs, a 31.5% chance by the river, well above the 20% price. Call.', move: '0:c', fact: { outs: 8, chance: '31.5%', price: 20 } }] }
  ]);

  track('Reading players', [
    { id: 'read-rock', title: 'When the Rock bets big', intro: 'You have top pair and a Rock suddenly bets the pot on the river.',
      styles: ['rock'], button: 0, holes: ['As Jd', 'Ks Kd'], board: 'Jh 7c 4d 2s 9h',
      steps: ['0:r30', '1:c', '1:k', '0:r30', '1:c', '1:k', '0:k', '1:r120',
        { q: 'The Rock bets $1.20 into $1.20. What do they most likely hold?', choices: ['A bluff', 'A hand that beats one pair of jacks', 'A small pair'], a: 1,
          why: 'A Rock plays few hands and hardly ever bluffs. A big bet from this player means a big hand.' },
        { q: 'You have top pair, ace kicker. What do you do?', choices: ['Fold', 'Call', 'Raise'], a: 0,
          why: 'Top pair looks good, but it loses to everything a Rock bets this big. Folding here saves $1.20.', move: '0:f', fact: { hand: 'top pair, ace kicker', price: 33 } },
        { say: 'Ava had a pair of kings. The bet told you before the cards did.' }] },
    { id: 'read-maniac', title: 'Calling down a Maniac', intro: 'A Maniac bets every street. You have the middle pair.',
      styles: ['maniac'], button: 0, holes: ['9s 8s', 'Qd Jd'], board: 'Kd 8h 3c 4s 2h',
      steps: ['0:c', '1:k', '1:r15',
        { q: 'Ava bets the flop. What does a Maniac\'s bet tell you?', choices: ['Ava surely has a king', 'Very little: this player bets with almost anything', 'Ava has a set'], a: 1,
          why: 'A Maniac bets good hands, draws and nothing at all. You have middle pair, which beats much of that.', fact: { hand: 'middle pair, nine kicker' } },
        '0:c', '1:r35', '0:c', '1:r90',
        { q: 'Ava has now bet all three streets. What do you do with your pair of eights?', choices: ['Fold, three bets means strength', 'Raise', 'Call'], a: 2,
          why: 'Against this style, call with a decent hand and let the bluffs keep coming. Raising only folds out the hands you beat.', move: '0:c', fact: { hand: 'middle pair, nine kicker' } },
        { say: 'Ava had queen-jack and nothing else. Your pair wins the pot.' }] },
    { id: 'read-station', title: 'Value betting a Station', intro: 'A Station calls with almost anything and rarely raises.',
      styles: ['station'], button: 0, holes: ['Ad Kc', '9c 8c'], board: 'Kh 9d 5s 3c 2h',
      steps: ['0:r30', '1:c', '1:k',
        { q: 'You have top pair, ace kicker, and Ava checks. What do you do?', choices: ['Check to be safe', 'Bet $0.40', 'Fold'], a: 1,
          why: 'Worse hands will call, so bet. That is a value bet, and it is how you beat a Station.', move: '0:r40', fact: { hand: 'top pair, ace kicker' } },
        '1:c', '1:k', '0:k', '1:k',
        { q: 'The river changes nothing and Ava checks again. What now?', choices: ['Bet $0.80', 'Check, one call was enough', 'Fold'], a: 0,
          why: 'Ava still calls with any nine or worse king. Checking would leave money behind.', move: '0:r80', fact: { hand: 'top pair, ace kicker' } },
        '1:c',
        { q: 'Suppose you had missed a draw instead. Would you bluff this player?', choices: ['Yes, with a big bet', 'Yes, with a small bet', 'No, never'], a: 2,
          why: 'A bluff needs a fold, and a Station does not fold. Save your bets for hands that are ahead.' }] },
    { id: 'read-trapper', title: 'A check-raise means strength', intro: 'A Shark checks, lets you bet, and then raises.',
      styles: ['shark'], button: 0, holes: ['Ah Qd', '7s 7c'], board: 'Qs 7d 3c 5h 2d',
      steps: ['0:r30', '1:c', '1:k', '0:r30', '1:c', '1:k', '0:r60', '1:r200',
        { q: 'Ava checked, you bet, and now Ava raises to $2.00. What do they most likely hold?', choices: ['Two pair or better', 'A missed bluff', 'A weaker queen'], a: 0,
          why: 'A check is not always weak. A Shark who checks and then raises your turn bet usually holds two pair or better.' },
        { q: 'You have top pair, ace kicker. What do you do?', choices: ['Go all-in', 'Fold', 'Call and hope'], a: 1,
          why: 'One pair is rarely good against this raise. Fold and keep the rest of your stack.', move: '0:f', fact: { hand: 'top pair, ace kicker' } },
        { say: 'Ava had three sevens all along.' }] }
  ]);

  track('Whole hands', [
    { id: 'queens-ace', title: 'Queens when an ace lands', intro: 'You have a big pair against a Shark. Play it through the turn.',
      styles: ['shark'], button: 0, holes: ['Qs Qh', 'Ac Kc'], board: '8d 5c 2s Ad 3h',
      steps: [
        { q: 'What do you do with a pair of queens?', choices: ['Call', 'Raise to $0.30', 'Fold'], a: 1,
          why: 'Queens are a premium pair. Raise while you are ahead.', move: '0:r30' },
        '1:c', '1:k',
        { q: 'The flop is 8-5-2 and Ava checks. What now?', choices: ['Bet $0.40', 'Check', 'Fold'], a: 0,
          why: 'Your overpair beats every pair on this board. Bet so that weaker pairs and high cards pay.', move: '0:r40', fact: { hand: 'an overpair, queens' } },
        '1:c', '1:r90',
        { q: 'An ace lands and the Shark bets $0.90. What do you do?', choices: ['Raise', 'Go all-in', 'Fold'], a: 2,
          why: 'A Shark who called twice and now bets very often has an ace. Your queens went from best to second best, so let them go.', move: '0:f', fact: { hand: 'a pocket pair under the board, queens' } },
        { say: 'Ava had ace-king. A good hand before the flop can be a fold later.' }] },
    { id: 'draw-maniac', title: 'A flush draw against a Maniac', intro: 'You have ace-ten of hearts and the Maniac keeps betting.',
      styles: ['maniac'], button: 0, holes: ['Ah Th', 'Ks 7d'], board: 'Kh 6h 2c 8d 4h',
      steps: ['0:r30', '1:c', '1:r30',
        { q: 'Ava bets $0.30 on a flop with two hearts. What do you do?', choices: ['Call', 'Fold', 'Check'], a: 0,
          why: 'You have 9 outs, 35.0% by the river, against a 25% price. Call.', move: '0:c', fact: { outs: 9, chance: '35.0%', price: 25 } },
        '1:r60',
        { q: 'The turn misses and Ava bets $0.60 into $1.20. The price is 25%. Do you continue?', choices: ['Fold, the draw missed', 'Call', 'Go all-in'], a: 1,
          why: 'With one card left you hit 19.6% of the time. Your ace may also be good against a Maniac, and a heart will be paid, so call.', move: '0:c', fact: { outs: 9, chance: '19.6%', price: 25 } },
        '1:r100',
        { q: 'The river is a heart and Ava bets $1.00. What do you do?', choices: ['Call', 'Fold', 'Raise to $3.00'], a: 2,
          why: 'You have a flush with the ace, the best hand on this board. Raise: a Maniac often calls or raises again.', move: '0:r300', fact: { hand: 'a flush, ace high', nuts: 'a flush, ace high' } },
        '1:c'] },
    { id: 'set-station', title: 'A set on a wet board', intro: 'You flop three sevens, but the board offers straights and flushes.',
      styles: ['station'], button: 0, holes: ['7s 7d', 'Jh 9d'], board: '7h 9h 8c 2s Kc',
      steps: ['0:r30', '1:c', '1:k',
        { q: 'The flop is 7-9-8 with two hearts. What do you do with your set?', choices: ['Check and hope nobody draws', 'Bet $0.50', 'Fold'], a: 1,
          why: 'You are ahead now, but many cards could change that. Bet big so draws pay to chase, and a Station will pay.', move: '0:r50', fact: { hand: 'a set of sevens' } },
        '1:c', '1:k',
        { q: 'The turn is a harmless two and Ava checks. What now?', choices: ['Bet $1.20', 'Check', 'Fold'], a: 0,
          why: 'No draw arrived, so charge them again. A Station calls with a single pair.', move: '0:r120', fact: { hand: 'a set of sevens' } },
        '1:c', '1:k',
        { q: 'The river is a king and no flush came. Ava checks. What now?', choices: ['Check behind', 'Fold', 'Bet $2.00'], a: 2,
          why: 'Only a straight beats you, and this player would usually have raised one. Bet for value.', move: '0:r200', fact: { hand: 'a set of sevens' } },
        '1:c'] },
    { id: 'river-bluff', title: 'One river, two opponents', intro: 'Your draw misses. Whether to bluff depends on who is across from you.',
      styles: ['shark'], button: 0, holes: ['Jc Tc', '8d 8h'], board: '9c 4c 2d Kh As',
      steps: ['0:r30', '1:c', '1:k', '0:r40', '1:c', '1:k', '0:k', '1:k',
        { q: 'You missed, and the river is an ace. The Shark checks. What do you do?', choices: ['Check and give up', 'Bet $1.00', 'Fold'], a: 1,
          why: 'Your ace-high is shared by everyone, so checking rarely wins. Your raise makes an ace believable, and a Shark can fold a middle pair.', move: '0:r100', fact: { hand: 'ace high' } },
        '1:f',
        { q: 'Same cards, but the player is a Station. What is the right river move?', choices: ['Bet $1.00 again', 'Go all-in', 'Check'], a: 2,
          why: 'A Station calls with any pair, so the bluff only loses money. The cards are the same; the player changes the answer.' }] }
  ]);

})(window.PC = window.PC || {});
