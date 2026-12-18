/* Screens: home, the table, settings. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator, S = PC.settings, B = PC.bots, K = PC.coach;
  var app = document.getElementById('app'), pop = document.getElementById('pop');
  var settings = S.load(), stats = S.loadStats();
  var session = null, screen = 'home', timer = null, rand = Math.random;
  var L = PC.lesson, progress = S.loadLessons(), run = null;
  var view = null; /* what the felt draws: the play session or a lesson run */
  var screens = {}; /* screens added by other files: name to a function returning its HTML */
  var betting = null; /* what the bet slider and its size buttons change: {state, currentBet} */

  /* The character saved in this browser, with the name shown to a room. */
  function me() {
    var saved = S.loadCharacter();
    var name = saved && typeof saved.name === 'string' ? saved.name : '';
    return Object.assign(PC.chibi.clean(saved), { name: name });
  }
  function chibi(spec, label) { return PC.chibi.svg(spec, 32, label); }

  /* The chances of everyone all-in, counted in short slices so the table stays live. to.odds is a list by
     seat index, or true while counting; done() is called once it is filled in. */
  function countOdds(table, to, done) {
    var board = PC.equity.allInBoard(table);
    if (!board) return;
    var seats = [], hands = [];
    table.players.forEach(function (p, i) { if (!p.out && !p.folded && p.hole.length === 2 && p.hole[0] !== null) { seats.push(i); hands.push(p.hole); } });
    if (seats.length < 2) return;
    var job = PC.equity.allIn(hands, board);
    to.odds = true;
    (function slice() {
      if (!job.step(30)) return setTimeout(slice);
      to.odds = [];
      seats.forEach(function (seat, k) { to.odds[seat] = { win: job.result.win[k], tie: job.result.tie[k] }; });
      done();
    })();
  }
  function percent(x) { return (x * 100).toFixed(1) + '%'; }
  function oddsText(o) { return percent(o.win) + ' to win' + (o.tie >= 0.0005 ? ', ' + percent(o.tie) + ' tie' : ''); }
  var ON_BOARD = { 0: 'before the flop', 3: 'on the flop', 4: 'on the turn' };
  function oddsReview(t, odds) {
    if (!odds) return '';
    if (odds === true) return '<p class="mute">Counting the all-in odds…</p>';
    var board = PC.equity.allInBoard(t);
    return '<h3>All-in ' + ON_BOARD[board.length] + '</h3><ul class="odds-list">' + t.players.map(function (p, i) {
      return odds[i] ? '<li><strong>' + esc(p.name) + '</strong> ' + p.hole.map(C.label).join(' ') + ': ' + oddsText(odds[i]) + '</li>' : '';
    }).join('') + '</ul>';
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function money(c) { return S.money(c); }

  /* Coach text with poker words made tappable. */
  var termPattern = new RegExp('\\b(' + Object.keys(K.GLOSSARY).join('|') + ')\\b', 'gi');
  function teach(text) {
    var seen = {};
    return esc(text).replace(termPattern, function (word) {
      var key = word.toLowerCase();
      if (seen[key]) return word;
      seen[key] = true;
      return '<button class="term" data-do="term" data-arg="' + key + '">' + word + '</button>';
    });
  }

  /* key names a card's place on the felt, so that dealCards() knows what that place showed before. */
  function cardHtml(c, cls, key) {
    cls = cls ? ' ' + cls : '';
    var at = key ? ' data-key="' + key + ':' + c + '"' : '';
    if (c === null) return '<span class="card back' + cls + '"' + at + ' role="img" aria-label="face-down card"></span>';
    if (c === undefined) return '<span class="card empty' + cls + '"></span>';
    var s = C.suit(c), sym = C.symbols[s];
    return '<span class="card' + (s === 1 || s === 2 ? ' red' : '') + cls + '"' + at + ' role="img" aria-label="' + C.label(c) + '">' +
      '<b>' + C.rankText(C.rank(c)) + '</b><i>' + sym + '</i><u>' + sym + '</u></span>';
  }
  /* A pale chip needs brass edge stripes: the usual card-stock ones would not show on it. */
  function isLight(color) { return parseInt(color.slice(1, 3), 16) + parseInt(color.slice(3, 5), 16) > 380; }
  function chipHtml(chip) {
    return '<i class="chip' + (isLight(chip.color) ? ' light' : '') + '" style="--c:' + esc(chip.color) + '" title="' + esc(chip.name) + ' ' + money(chip.value) + '"></i>';
  }
  function chipsHtml(list) {
    return '<div class="chips">' + list.filter(function (x) { return x.count; }).map(function (x) {
      return '<span>' + chipHtml(x.chip) + '×' + x.count + '</span>';
    }).join('') + '</div>';
  }

  /* ---------- session ---------- */
  function newSession() {
    var styles = [], n = settings.seats - 1;
    while (styles.length < n) styles = styles.concat(C.shuffle(B.ORDER.slice(), rand));
    var players = [{ name: 'You', stack: settings.buyIn }];
    for (var i = 0; i < n; i++) {
      players.push({ name: B.NAMES[i], style: styles[i], stack: settings.buyIn, seen: K.newSeen(), tag: '', confirmed: false });
    }
    var table = new PC.engine.Table(players, { smallBlind: settings.smallBlind, bigBlind: settings.bigBlind, unit: S.unit(settings), rand: rand, button: Math.floor(rand() * players.length) });
    return { table: table, notes: [], hand: null };
  }

  var ctx = {
    known: function (seat) {
      var p = session.table.players[seat];
      return settings.showStyles || p.confirmed;
    },
    seen: function (seat) { return session.table.players[seat].seen; },
    guess: function (seat) { return session.table.players[seat].tag; }
  };

  /* A phone scrolls the whole screen and render() keeps that place, so a new hand or lesson asks for the top. */
  function playToTop() {
    var page = app.querySelector('.play');
    if (page) page.scrollTop = 0;
  }

  function deal() {
    var t = session.table;
    playToTop();
    t.players.forEach(function (p, i) { if (i && p.stack <= 0) p.stack = settings.buyIn; });
    if (t.players[0].stack <= 0) t.players[0].stack = settings.buyIn; /* the Rebuy button */
    session.hand = { quiz: [], asked: {}, at: 0, picked: null, hint: false, moves: [], reads: {}, done: false, raiseTo: null };
    session.notes = [];
    session.deals = (session.deals || 0) + 1;
    session.odds = null;
    t.startHand({ deck: PC.deal.fresh() });
    step();
  }

  /* Plays on until it is the player's turn or the hand ends. */
  function step() {
    clearTimeout(timer);
    var t = session.table, h = session.hand;
    if (t.over) { if (!h.done) finishHand(); render(); return; }
    if (t.toAct === 0) { prepare(); render(); return; }
    render();
    if (screen !== 'play') return;
    timer = setTimeout(function () {
      t.act(B.decide(t, rand));
      step();
    }, t.players[0].folded ? 250 : 650);
  }

  function prepare() {
    var t = session.table, h = session.hand;
    h.raiseTo = null; h.hint = false;
    if (settings.coach !== 'quiz') return;
    /* count only the questions still to answer at this turn */
    h.quiz = h.quiz.slice(h.at); h.at = 0; h.picked = null;
    K.questions(t, 0, ctx).forEach(function (q) {
      if (!h.asked[q.key]) { h.asked[q.key] = true; h.quiz.push(q); }
    });
  }

  function pending() {
    var h = session.hand;
    return settings.coach === 'quiz' && h && h.at < h.quiz.length;
  }

  function heroAct(action) {
    var t = session.table, h = session.hand;
    if (t.over || t.toAct !== 0 || pending()) return;
    var advice = K.advise(t, 0, ctx);
    var before = { street: t.street, board: t.board.slice() };
    t.act(action);
    var entry = t.log.filter(function (e) { return e.seat === 0; }).pop();
    var g = K.grade(advice, entry.type);
    var what = entry.type === 'bet' || entry.type === 'raise' ? entry.type + ' to ' + money(entry.to) : entry.type === 'call' ? 'call ' + money(advice.toCall) : entry.type;
    h.moves.push({ street: before.street, what: what, grade: g.grade, reason: g.reason });
    step();
  }

  function finishHand() {
    var t = session.table, h = session.hand, me = t.players[0];
    h.done = true;
    stats.hands++;
    stats.moves += h.moves.length;
    stats.good += h.moves.filter(function (m) { return m.grade === 'Good'; }).length;
    stats.net += me.stack - me.startStack;
    S.saveStats(stats);
    t.players.forEach(function (p, i) {
      if (!i || p.out) return;
      K.observe(p.seen, t.log, i);
      checkTag(p);
    });
    var playing = session, no = session.deals;
    countOdds(t, playing, function () { if (session === playing && playing.deals === no && screen === 'play') render(); });
  }

  function checkTag(p) {
    if (!p.tag || p.confirmed || settings.showStyles || K.read(p.seen).state !== 'clear') return;
    p.confirmed = true;
    var label = B.STYLES[p.style].label;
    session.notes.push((p.tag === p.style
      ? 'You read ' + p.name + ' right: ' + label + '.'
      : p.name + ' is a ' + label + ', not a ' + B.STYLES[p.tag].label + '.') +
      ' Seen: ' + K.evidence(p.seen) + '. ' + B.STYLES[p.style].blurb);
  }

  /* ---------- table ---------- */
  function revealed(i) {
    var t = view.table, p = t.players[i];
    if (view.lesson) return t.over || view.done() || !!view.step().show;
    if (!t.over) return false;
    if (view.room) return p.hole[0] !== null; /* a room sends only the cards this player may see */
    return p.folded ? settings.showFolded : (t.result.showdown || settings.showFolded);
  }

  function statusText(i) {
    var t = view.table, p = t.players[i];
    if (p.out) return p.waiting || 'sitting out';
    if (t.over && p.won) return 'wins ' + money(p.won);
    if (p.folded) return 'folded';
    if (p.allIn) return 'all-in' + (p.bet ? ' ' + money(p.bet) : '');
    if (p.bet && !t.over) return 'bet ' + money(p.bet);
    if (p.away) return 'away';
    var last = t.log.filter(function (e) { return e.seat === i && e.street === t.street; }).pop();
    return !t.over && last && last.type === 'check' ? 'check' : ' ';
  }

  /* A bubble pops in only the first time it is drawn: redraws replace the whole table, so what the last draw
     showed is kept, as dealCards does for cards. The dots keep their place in the blink with a negative delay. */
  var bubblesSeen = {}, bubblesNow = {};
  function bubbleHtml(p) {
    var b = view.room && p.bubble;
    if (!b) return '';
    var pop = bubblesSeen[b.key] ? '' : ' pop';
    bubblesNow[b.key] = true;
    if (b.kind === 'speech') return '<span class="speech' + pop + '" aria-hidden="true">' + esc(b.text) + '</span>';
    var dots = [0, 1, 2].map(function (k) {
      return '<i style="animation-delay:' + (-(((b.age - k * 200) % 1200) + 1200) % 1200) + 'ms"></i>';
    }).join('');
    return '<span class="think' + pop + '" role="img" aria-label="' + esc(p.name) + ' is typing">' + dots + '</span>';
  }

  function seatHtml(i) {
    var t = view.table, p = t.players[i];
    var badge = i === t.button ? '<span class="pos d" title="dealer button">D</span>' :
      i === t.bbSeat ? '<span class="pos" title="big blind">BB</span>' :
      i === t.sbSeat ? '<span class="pos" title="small blind">SB</span>' : '';
    var shown = i === 0 || revealed(i);
    var cards = p.hole.map(function (c, k) {
      return cardHtml(shown ? c : null, i === 0 ? 'big' : shown ? 'mini' : '', 'seat' + i + '.' + k);
    }).join('');
    var cls = 'seat' + (i === 0 ? ' hero' : '') + (p.folded ? ' folded' : '') + (!t.over && t.toAct === i ? ' turn' : '');
    var tag = '';
    if (i && view.room) tag = p.bot ? '<span class="kind">Bot</span>' : '';
    else if (i && view.lesson) tag = '<span class="kind">' + B.STYLES[p.style].label + '</span>';
    else if (i) {
      var label = ctx.known(i) ? B.STYLES[p.style].label : p.tag ? B.STYLES[p.tag].label + '?' : 'Type?';
      tag = '<button class="tag" data-do="tag" data-arg="' + i + '">' + label + '</button>';
    }
    var status = statusText(i);
    var st = '<span class="st' + (p.bet && !t.over ? ' bet' : t.over && p.won ? ' won' : '') + '">' + status + '</span>';
    var odds = !view.lesson && t.over && view.odds && view.odds !== true && view.odds[i];
    if (odds) st += '<span class="odds" title="chance to win when all-in">' + percent(odds.win) + '</span>';
    if (view.clock && !t.over && t.toAct === i) st += '<span class="clock" aria-label="time left">' + view.clock() + '</span>';
    /* the lessons keep their letter discs */
    var face = view.lesson ? '' : chibi(i === 0 ? (p.character || me()) : p.character || PC.chibi.BOTS[B.NAMES.indexOf(p.name)], p.name);
    var stack = '<span class="stk">' + money(p.stack) + '</span>';
    var bet = p.bet && !t.over ? chipsHtml(S.breakdown(p.bet, settings.chips)) : '';
    var open = '<div class="' + cls + '" data-seat="' + i + '">' + badge + bubbleHtml(p);
    if (i === 0) {
      return open + '<div class="cards">' + cards + '</div><div class="line">' + (face ? '<span class="ava chibi">' + face + '</span>' : '') + '<span class="name">' + esc(p.name) + '</span>' + stack + '</div>' +
        st + bet + chipsHtml(S.rack(p.stack, settings.chips)) + '</div>';
    }
    return open + '<div class="' + (shown ? 'shown' : 'hole') + '">' + cards + '</div>' +
      (face ? '<div class="ava chibi">' + face + '</div>' : '<div class="ava" aria-hidden="true">' + esc(p.name.charAt(0)) + '</div>') + '<div class="who"><div class="name">' + esc(p.name) + '</div>' + stack + '</div>' +
      '<div class="foot">' + st + tag + '</div>' + bet + '</div>';
  }

  function logText(e) {
    var p = view.table.players[e.seat], you = e.seat === 0 && !view.room;
    var verb = { fold: 'fold', check: 'check', call: 'call', bet: 'bet', raise: 'raise' }[e.type];
    return p.name + ' ' + verb + (you ? '' : 's') + (e.to ? ' to ' + money(e.to) : '');
  }

  function feltHtml() {
    var t = view.table, n = t.players.length - 1;
    var seats = '';
    for (var i = 1; i <= n; i++) seats += seatHtml(i);
    var board = '';
    for (var k = 0; k < 5; k++) board += cardHtml(t.board[k], '', 'board' + k);
    var pot = t.pot();
    var middle = '<div class="middle"><div class="board">' + board + '</div>' +
      '<div class="pot"><small>Pot</small> ' + money(pot) + '</div>' + chipsHtml(S.breakdown(pot, settings.chips)) +
      '<div class="log">' + (t.log.slice(-3).map(function (e) { return '<div>' + esc(logText(e)) + '</div>'; }).join('') || 'Blinds ' + money(t.sb) + ' / ' + money(t.bb)) + '</div>' +
      (view.note ? '<div class="print">' + esc(view.note) + '</div>' : '') + '</div>';
    /* nine opponents go three to a row on a phone, so that their chips and names fit */
    var cols = n > 8 ? 3 : n > 6 ? 4 : Math.min(n, 5);
    return '<div class="tablewrap"><div class="felt' + (n >= 7 ? ' many' : '') + (n >= 9 ? ' full' : '') + '"><div class="opps" style="--cols:' + cols + '">' + seats + '</div>' + middle + seatHtml(0) + '</div></div>';
  }

  /* The bet controls of a table in play or of a room. o: {table: {currentBet, bb, unit, street, pot()},
     state (holds raiseTo), legal (null unless it is your turn), blocked, waiting (who to wait for),
     acts (the data-do prefix), aside (HTML shown after the waiting line)} */
  function betBar(o) {
    var t = o.table, h = o.state, L = o.legal, mine = !!L;
    var off = !mine || o.blocked ? ' disabled' : '';
    function clampTo(to) { return Math.max(L.minTo, Math.min(L.maxTo, Math.round(to / t.unit) * t.unit)); }
    if (mine && h.raiseTo === null) h.raiseTo = clampTo(t.street === 0 && t.currentBet <= t.bb ? t.bb * 3 : t.currentBet + (t.pot() + L.toCall) / 2);
    betting = { state: h, currentBet: t.currentBet };
    var call = mine && L.toCall ? 'Call ' + money(L.toCall) : 'Check';
    var raiseWord = t.currentBet ? 'Raise to ' : 'Bet ';
    var canRaise = mine && L.canRaise && !off;
    var html = '<div class="actions' + (mine && o.blocked ? ' waiting' : '') + '"><div class="main">' +
      '<button class="btn fold" data-do="' + o.acts + 'fold"' + off + '>Fold</button>' +
      '<button class="btn" data-do="' + o.acts + 'call"' + off + '>' + call + '</button>' +
      '<button class="btn charge" data-do="' + o.acts + 'raise"' + (canRaise ? '' : ' disabled') + ' id="raisebtn">' + (mine && L.canRaise ? raiseWord + money(h.raiseTo) : 'Raise') + '</button></div>';
    if (mine && L.canRaise) {
      var pot = t.pot() + L.toCall;
      var sizes = [['⅓', 1 / 3], ['½', 1 / 2], ['¾', 3 / 4], ['Pot', 1]].map(function (x) {
        return { label: x[0], to: clampTo(t.currentBet + pot * x[1]) };
      }).concat({ label: 'All-in', to: L.maxTo });
      html += '<div class="sizes">' + sizes.map(function (q) {
        return '<button class="size' + (q.to === h.raiseTo ? ' on' : '') + '" data-do="size" data-arg="' + q.to + '"' + off + '>' + q.label + '</button>';
      }).join('') + '<input type="range" id="slider" aria-label="Bet size" min="' + L.minTo + '" max="' + L.maxTo + '" step="' + t.unit + '" value="' + h.raiseTo + '"' + off + '></div>';
    } else {
      html += '<div class="sizes mute">' + (mine ? 'No raise is possible here.' : 'Waiting for ' + esc(o.waiting) + '…' + (o.aside || '')) + '</div>';
    }
    return html + '</div>';
  }

  function actionsHtml() {
    var t = session.table, h = session.hand;
    if (t.over) {
      var bust = t.players[0].stack <= 0;
      return '<div class="actions"><button class="btn charge wide" data-do="deal">' + (bust ? 'Rebuy ' + money(settings.buyIn) + ' and deal' : 'Next hand') + '</button></div>';
    }
    var mine = t.toAct === 0;
    return betBar({ table: t, state: h, legal: mine ? t.legal() : null, blocked: pending(), waiting: mine ? '' : t.players[t.toAct].name, acts: '' });
  }

  function notesHtml() {
    return session.notes.map(function (n) { return '<div class="note">' + teach(n) + '</div>'; }).join('');
  }

  function verdictHtml(right) {
    return '<p class="grade ' + (right ? 'Good">Right' : 'Mistake">Not quite') + '</p>';
  }

  function quizHtml() {
    var h = session.hand, q = h.quiz[h.at];
    var answered = h.picked !== null;
    var html = '<p class="kicker">Question ' + (h.at + 1) + ' of ' + h.quiz.length + '</p><p class="q">' + teach(q.prompt) + '</p><div class="choices">' +
      q.choices.map(function (c, i) {
        var cls = answered && i === q.answer ? 'right' : answered && i === h.picked ? 'wrong' : '';
        return '<button class="' + cls + '" data-do="pick" data-arg="' + i + '"' + (answered ? ' disabled' : '') + '>' + esc(c) + '</button>';
      }).join('') + '</div>';
    if (answered) {
      html += verdictHtml(h.picked === q.answer) + '<p>' + teach(q.why) + '</p><button class="btn charge" data-do="next">Continue</button>';
    } else {
      if (h.hint) html += '<p class="note">' + teach(q.hint) + '</p>';
      html += '<div class="row">' + (h.hint ? '' : '<button class="btn small" data-do="hint">Hint</button>') + '<button class="link" data-do="skip">Skip questions</button></div>';
    }
    return html;
  }

  var ON_STREET = ['before the flop', 'on the flop', 'on the turn', 'on the river'];

  function reviewHtml() {
    var t = session.table, h = session.hand, me = t.players[0];
    var delta = me.stack - me.startStack;
    var winners = t.players.filter(function (p) { return p.won; }).map(function (p) {
      var shown = t.result.showdown && !p.folded ? ' with ' + E.name(E.evaluate(p.hole.concat(t.board))) : '';
      return p.name + ' ' + (p === me ? 'take' : 'takes') + ' ' + money(p.won) + shown;
    });
    var html = '<h2>Hand review</h2><p>' + esc(winners.join('; ')) + '. Your result: ' + (delta >= 0 ? '+' : '') + money(delta) + '.</p>' + oddsReview(t, session.odds) +
      '<p><button class="btn small" data-do="openPlayground">Open in playground</button></p>';
    if (!h.moves.length) html += '<p class="mute">You had no move to make this hand.</p>';
    html += h.moves.map(function (m) {
      return '<div class="item"><div><span class="grade ' + m.grade + '">' + m.grade + '</span> <span class="mute">' + ON_STREET[m.street] + ':</span> ' + esc(m.what) + '</div><div>' + teach(m.reason) + '</div></div>';
    }).join('');
    html += '<h3>What they had, beside what you thought</h3>';
    html += t.players.map(function (p, i) {
      if (!i || p.out) return '';
      var cards = p.hole.map(function (c) { return cardHtml(revealed(i) ? c : null, 'mini'); }).join('');
      var hand = revealed(i) && t.board.length ? E.describe(p.hole, t.board) : '';
      var reads = (h.reads[i] || []).map(function (r) { return PC.engine.STREETS[r.street] + ': you said “' + r.said + '”' + (r.right ? ' (matches the estimate)' : ' (estimate: “' + r.answer + '”)'); });
      var style = ctx.known(i) ? B.STYLES[p.style].label : p.tag ? 'you guess ' + B.STYLES[p.tag].label : 'type not guessed';
      return '<div class="item"><div class="had">' + cards + '</div><div><strong>' + esc(p.name) + '</strong>, ' + style + (p.folded ? ', folded' : '') + (hand ? ', ' + hand : '') + '</div>' +
        reads.map(function (r) { return '<div class="mute">' + esc(r) + '</div>'; }).join('') + '</div>';
    }).join('');
    return html;
  }

  function coachHtml() {
    var t = session.table, h = session.hand;
    var when = ON_STREET[t.street];
    var head = t.over ? '' : '<p class="kicker">' + (t.toAct === 0 ? 'Your move ' + when : when.charAt(0).toUpperCase() + when.slice(1)) + '</p><h2>Coach</h2>';
    var html = notesHtml();
    if (session.deals === 1 && !t.over && !t.board.length) html += '<div class="note">You bought in for ' + money(settings.buyIn) + ':' + chipsHtml(S.startingStack(settings.buyIn, settings.chips)) + '</div>';
    if (session.deals === 1 && !settings.showStyles) html += '<div class="note">Each opponent keeps one type all session, tight or loose and passive or aggressive: tap Type? to guess.</div>';
    if (t.over) return html + reviewHtml();
    html = head + html;
    if (settings.coach === 'off') return html + '<p class="mute">The coach is quiet during hands. You still get a review at the end.</p>';
    if (t.toAct !== 0) return html + '<p class="mute">Watch what each player does. The size of a bet and who makes it both tell you something.</p>';
    if (pending()) return html + quizHtml();
    if (settings.coach === 'hints') {
      if (!h.hint) return html + '<p>Your move. Ask if you want help.</p><button class="btn small" data-do="hint">Hint</button>';
      var a = K.advise(t, 0, ctx);
      return html + '<p>' + teach(a.why) + '</p>';
    }
    return html + '<p>Your move.</p>';
  }

  /* ---------- screens ---------- */
  var RANKINGS = [
    ['Royal flush', 'As Ks Qs Js Ts'], ['Straight flush', '9h 8h 7h 6h 5h'], ['Four of a kind', 'Qs Qh Qd Qc 4s'],
    ['Full house', 'Ks Kh Kd 8c 8s'], ['Flush', 'Ad Jd 8d 5d 2d'], ['Straight', 'Ts 9h 8d 7c 6s'],
    ['Three of a kind', '7s 7h 7d Kc 3s'], ['Two pair', 'As Ah 9d 9c 4s'], ['One pair', 'Js Jh Ad 8c 3s'], ['High card', 'Ah Jd 9c 6s 2h']
  ];

  function trickHtml() {
    var riffle = '', sparks = '';
    for (var i = 0; i < 6; i++) {
      riffle += '<span class="card back r" style="transform:translateY(' + -i + 'px)"></span>';
      sparks += '<i class="spark"></i>';
    }
    return '<div class="stagebox" aria-hidden="true"><div class="trick"><span class="card back base"></span>' + riffle +
      '<span class="flip"><span class="card back"></span><span class="card charged"></span></span>' + sparks + '</div></div>';
  }

  function homeHtml() {
    var share = stats.moves ? Math.round(stats.good / stats.moves * 100) + '%' : '–';
    var net = (stats.net > 0 ? '+' : '') + money(stats.net);
    var fresh = PC.copy.ready ? '<div class="update" role="status"><span>A newer version is ready.</span><button class="btn small charge" data-do="reload">Reload</button></div>' : '';
    return '<div class="page home">' + fresh + trickHtml() +
      '<div class="lead"><h1>Poker coach</h1><p class="lede">Practise Texas Hold\'em against four kinds of player, with a coach asking the questions a good player asks. Play money only.</p>' +
      '<div class="menu"><button class="btn charge" data-do="play">Play</button><button class="btn friends" data-do="go" data-arg="friends">Play with friends</button><button class="btn" data-do="go" data-arg="lessons">Lessons</button><button class="btn" data-do="go" data-arg="playground">Playground</button><button class="btn" data-do="go" data-arg="settings">Settings</button></div>' +
      '<dl class="ledger" id="stats"><div><dt>Hands played</dt><dd>' + stats.hands + '</dd></div><div><dt>Moves graded Good</dt><dd>' + share + '</dd></div>' +
      '<div><dt>Net</dt><dd class="' + (stats.net > 0 ? 'up' : stats.net < 0 ? 'down' : '') + '">' + net + '</dd></div></dl></div>' +
      '<div class="rankings"><h2>Hand rankings, best first</h2><ol class="ranks">' + RANKINGS.map(function (r) {
        return '<li><span class="hand">' + r[0] + '</span><span class="five">' + C.parseAll(r[1]).map(function (c) { return cardHtml(c, 'mini'); }).join('') + '</span></li>';
      }).join('') + '</ol></div></div>';
  }

  /* A card trick on Home: riffle, turn over a random card, spin, vanish, found in the deck again. */
  var trickAnims = [], lastFace = null;
  var calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  var EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

  function dealFace(face) {
    var c;
    do { c = Math.floor(Math.random() * 52); } while (c === lastFace);
    lastFace = c;
    face.outerHTML = cardHtml(c, 'charged');
  }

  function stopTrick() {
    trickAnims.forEach(function (a) { a.cancel(); });
    trickAnims = [];
  }

  function playTrick() {
    stopTrick();
    var el = app.querySelector('.trick');
    if (!el || document.hidden) return;
    var still = calm.matches || !el.animate;
    el.classList.toggle('still', still);
    dealFace(el.querySelector('.flip .card + .card'));
    if (still) return;
    var w = el.offsetWidth, h = el.offsetHeight, T = 6400, lift = -Math.round(h * 0.55);
    function tf(x, y, scale, turn, flip) { return 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ') rotate(' + turn + 'deg) rotateY(' + flip + 'deg)'; }
    /* frames are [time in ms, transform, opacity?] */
    function animate(node, frames) {
      var anim = node.animate(frames.map(function (f) {
        var key = { offset: f[0] / T, transform: f[1], easing: EASE };
        if (f.length > 2) key.opacity = f[2];
        return key;
      }), { duration: T });
      trickAnims.push(anim);
      return anim;
    }
    el.querySelectorAll('.r').forEach(function (card, i) {
      var side = i % 2 ? 1 : -1, back = 760 + i * 110, home = tf(0, -i, 1, 0, 0), out = tf(side * Math.round(w * 0.72), -i - 6, 1, side * 10, 0);
      animate(card, [[0, home], [300, home], [700, out], [back, out], [back + 180, home], [T, home]]);
    });
    var top = tf(0, -7, 1, 0, 0), hid = tf(0, -7, 0, 0, 0);
    function up(scale, turn, flip) { return tf(0, lift, scale, turn, flip); }
    animate(el.querySelector('.flip'), [[0, hid], [1690, hid], [1700, top], [2150, up(1.1, 0, 0)], [2650, up(1.1, 0, 180)], [2850, up(1.1, 0, 180)],
      [3650, up(1.1, 360, 180)], [3900, up(1.1, 360, 180)], [4350, up(0, 540, 180)], [4990, hid], [5000, top], [5450, tf(0, -12, 1, 0, 180)],
      [5900, tf(0, -12, 1, 0, 180)], [6300, top], [T, top]]).onfinish = playTrick;
    el.querySelectorAll('.spark').forEach(function (spark, k) {
      var a = k * Math.PI / 3 + 0.3, at = 'translate(0px,' + lift + 'px)';
      var end = 'translate(' + Math.round(Math.cos(a) * w * 0.9) + 'px,' + Math.round(lift + Math.sin(a) * w * 0.9) + 'px) scale(.5)';
      animate(spark, [[0, at + ' scale(.3)', 0], [4150, at + ' scale(.3)', 0], [4200, at + ' scale(1)', 1], [4800, end, 0], [T, end, 0]]);
    });
  }

  /* ---------- lessons ---------- */
  function record(id) { return progress[id] || { picks: [], best: null }; }

  function lessonButton(l) {
    var r = record(l.id), n = L.decisions(l).length;
    var going = r.picks.length && r.picks.length < n ? r.picks.length + ' of ' + n + ' answered' : '';
    var best = r.best !== null ? 'Best ' + r.best + ' of ' + n : '';
    return '<li><button' + (best ? ' class="done"' : '') + ' data-do="lesson" data-arg="' + l.id + '"><span>' + esc(l.title) + '</span><span class="status">' +
      ([best, going].filter(Boolean).join(', ') || 'Not started') + '</span></button></li>';
  }

  /* A half-answered lesson comes first, then the first one not finished. */
  function suggested(list) {
    var open = list.filter(function (l) { return record(l.id).best === null; });
    return open.filter(function (l) { return record(l.id).picks.length; })[0] || open[0];
  }

  function lessonsHtml() {
    var here = false; /* the first level with something left is the one to take */
    return '<div class="page lessons"><button class="btn ghost small" data-do="go" data-arg="home">Home</button><h1>Lessons</h1><p class="lede">Every level is open. Progress is saved in this browser.</p>' +
      L.LEVELS.map(function (level) {
        var list = PC.lessons.filter(function (l) { return l.level === level.id; });
        var done = list.filter(function (l) { return record(l.id).best !== null; }).length;
        var next = suggested(list), main = next && !here;
        if (main) here = true;
        var html = '<section class="level" data-level="' + level.id + '"><header><h2>' + level.name + '</h2>' +
          (list.length ? '<span class="mute">' + done + ' of ' + list.length + ' done</span>' : '') + '</header>';
        if (!list.length) return html + '<p class="mute">No lessons at this level yet.</p></section>';
        /* one small card a lesson, face up once it is finished */
        html += '<div class="deckbar" aria-hidden="true">' + list.map(function (l) {
          return '<span class="' + (record(l.id).best !== null ? 'done' : '') + '"></span>';
        }).join('') + '</div>';
        html += next
          ? '<button class="suggest' + (main ? ' main' : '') + '" data-do="lesson" data-arg="' + next.id + '"><small>' + (main ? 'Suggested next' : 'Next here') + '</small><strong>' + esc(next.title) + '</strong></button>'
          : '<p class="mute">All lessons at this level are done.</p>';
        return html + '<div class="tracks">' + level.tracks.map(function (name) {
          var lessons = list.filter(function (l) { return l.track === name; });
          return lessons.length ? '<div class="track"><h3>' + name + '</h3><ul>' + lessons.map(lessonButton).join('') + '</ul></div>' : '';
        }).join('') + '</div></section>';
      }).join('') + '</div>';
  }

  function saveLesson() {
    var l = run.lesson, r = record(l.id), n = L.decisions(l).length;
    r.picks = run.picks.slice();
    if (r.picks.length === n) r.best = Math.max(r.best || 0, L.score(l, r.picks));
    progress[l.id] = r;
    S.saveLessons(progress);
  }

  function openLesson(id, again) {
    var l = PC.lessons.filter(function (x) { return x.id === id; })[0];
    var picks = record(id).picks;
    clearTimeout(timer);
    screen = 'lesson';
    run = !again && picks.length < L.decisions(l).length ? L.resume(l, picks) : new L.Run(l);
    playToTop();
    lessonStep();
    window.scrollTo(0, 0);
  }

  /* Scripted moves play on their own; narration and decisions wait for the player. */
  function lessonStep() {
    clearTimeout(timer);
    render();
    if (screen !== 'lesson' || run.done() || typeof run.step() !== 'string') return;
    /* a scripted move waits for the deal, so that a fold never hides a card still in the air */
    timer = setTimeout(function () { run.next(); lessonStep(); }, Math.max(500, landsAt - performance.now()));
  }

  function lessonCoachHtml() {
    var l = run.lesson, all = L.decisions(l), step = run.step();
    var level = L.LEVELS.filter(function (v) { return v.id === l.level; })[0];
    var html = '<p class="kicker">' + level.name + ', ' + l.track + '</p><h2>' + esc(l.title) + '</h2><p class="mute">' + teach(l.intro) + '</p>';
    if (run.done()) {
      var i = PC.lessons.indexOf(l), after = PC.lessons[i + 1];
      return html + '<p id="score">Lesson done: ' + L.score(l, run.picks) + ' of ' + all.length + ' right.</p><div class="next">' +
        (after ? '<button class="btn charge" data-do="lesson" data-arg="' + after.id + '">Next: ' + esc(after.title) + '</button>' : '') +
        '<button class="btn" data-do="again">Try again</button><button class="btn" data-do="go" data-arg="lessons">All lessons</button></div>';
    }
    if (typeof step === 'string') return html + '<p class="mute">Watch the table…</p>';
    if (step.say) return html + '<p>' + teach(step.say) + '</p><button class="btn charge" data-do="onward">Continue</button>';
    var answered = run.picked !== null;
    html += '<p class="kicker">Decision ' + (all.indexOf(step) + 1) + ' of ' + all.length + '</p><p class="q">' + teach(step.q) + '</p><div class="choices">' +
      run.order().map(function (i) {
        var cls = answered && i === step.a ? 'right' : answered && i === run.picked ? 'wrong' : '';
        return '<button class="' + cls + '" data-do="answer" data-arg="' + i + '"' + (answered ? ' disabled' : '') + '>' + esc(step.choices[i]) + '</button>';
      }).join('') + '</div>';
    if (answered) {
      html += verdictHtml(run.picked === step.a) + '<p>' + teach(step.why) + '</p><button class="btn charge" data-do="onward">Continue</button>';
    }
    return html;
  }

  function barHtml(to, label, t) {
    return '<div class="bar"><button class="btn ghost small" data-do="go" data-arg="' + to + '">' + label + '</button><span class="mute">Blinds <span class="num">' + money(t.sb) + ' / ' + money(t.bb) + '</span></span></div>';
  }

  function lessonHtml() {
    return '<div class="play"><div class="tablecol">' + barHtml('lessons', 'Lessons', run.table) +
      '<div class="scroll">' + feltHtml() + '</div></div><aside class="coach" aria-label="Coach">' + lessonCoachHtml() + '</aside></div>';
  }

  function field(label, html) { return '<label class="field"><span>' + label + '</span>' + html + '</label>'; }
  function moneyInput(key, value) { return '<input type="number" step="0.01" min="0" data-set="' + key + '" value="' + (value / 100).toFixed(2) + '">'; }
  function select(key, value, options) {
    return '<select data-set="' + key + '">' + options.map(function (o) {
      return '<option value="' + o[0] + '"' + (String(value) === String(o[0]) ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('') + '</select>';
  }

  var draft = null;
  function stackHtml(s) { return S.problem(s) ? '' : chipsHtml(S.startingStack(s.buyIn, s.chips)); }
  function settingsHtml() {
    var s = draft;
    return '<div class="page settings"><div class="head"><button class="btn ghost small" data-do="go" data-arg="home">Home</button><h1>Settings</h1><p class="lede">Changes save as you make them and start a new table.</p>' +
      '<p class="error" id="error" role="alert">' + esc(S.problem(s)) + '</p></div>' +
      '<section><h2>Money</h2>' + field('Buy-in ($)', moneyInput('buyIn', s.buyIn)) + field('Small blind ($)', moneyInput('smallBlind', s.smallBlind)) + field('Big blind ($)', moneyInput('bigBlind', s.bigBlind)) +
      '<h3>Chips: name, value, colour</h3>' + s.chips.map(function (c, i) {
        return '<div class="chiprow"><label class="chip swatch' + (isLight(c.color) ? ' light' : '') + '" style="--c:' + esc(c.color) + '"><input type="color" aria-label="Chip colour" data-chip="color" data-i="' + i + '" value="' + esc(c.color) + '"></label>' +
          '<input type="text" aria-label="Chip name" data-chip="name" data-i="' + i + '" value="' + esc(c.name) + '">' +
          '<input type="number" aria-label="Chip value in dollars" step="0.01" min="0.01" data-chip="value" data-i="' + i + '" value="' + (c.value / 100).toFixed(2) + '">' +
          '<button class="x" data-do="removeChip" data-arg="' + i + '" aria-label="Remove chip">×</button></div>';
      }).join('') + '<button class="btn small" data-do="addChip">Add chip</button>' +
      '<p class="stackline">Starting stack</p><div id="stack">' + stackHtml(s) + '</div></section>' +
      '<section><h2>Table</h2>' + field('Seats', select('seats', s.seats, [2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return [n, n]; }))) +
      field('Coach', select('coach', s.coach, [['quiz', 'Quiz every street'], ['hints', 'Hints when asked'], ['off', 'Off']])) +
      field('Opponent types', select('showStyles', s.showStyles, [[false, 'Hidden until guessed'], [true, 'Always shown']])) +
      field('Show folded hands', select('showFolded', s.showFolded, [[true, 'On'], [false, 'Off']])) +
      '<button class="btn small" data-do="reset">Reset to defaults</button></section>' +
      '<p class="mute offline" id="offline">' + (PC.copy.saved && PC.copy.savedAt ? 'Saved for offline on ' + esc(PC.copy.when(PC.copy.savedAt)) : 'Not saved for offline') + '</p></div>';
  }

  function commit() {
    if (S.problem(draft)) return;
    settings = JSON.parse(JSON.stringify(draft));
    S.save(settings);
    session = null;
  }

  function playHtml() {
    return '<div class="play"><div class="tablecol">' + barHtml('home', 'Home', session.table) +
      '<div class="scroll">' + feltHtml() + '</div>' + actionsHtml() + '</div><aside class="coach" aria-label="Coach">' + coachHtml() + '</aside></div>';
  }

  /* On a wide screen the opponents sit round the oval rail at equal distances, from lower left over the top to
     lower right, leaving the bottom to you. Elsewhere the stylesheet lays them in rows. */
  var oval = window.matchMedia('(min-width: 1100px) and (min-height: 640px)');
  function layoutSeats() {
    var felt = app.querySelector('.felt');
    if (!felt) return;
    var seats = felt.querySelector('.opps').children;
    if (!oval.matches) {
      [].forEach.call(seats, function (s) { s.style.left = s.style.top = ''; });
      return;
    }
    /* equal lengths of rail rather than equal angles, so the seats at the ends do not crowd */
    var w = felt.clientWidth, h = felt.clientHeight, points = [], lengths = [0], sweep = 280;
    for (var d = 0; d <= sweep; d++) {
      var a = (130 + d) * Math.PI / 180;
      points.push([50 + 50 * Math.cos(a), 50 + 50 * Math.sin(a)]);
      if (d) lengths.push(lengths[d - 1] + Math.hypot((points[d][0] - points[d - 1][0]) * w, (points[d][1] - points[d - 1][1]) * h));
    }
    /* Each seat is centred on its point by placing its corner: a transform would give the plate a layer of
       its own, and a card flying to it would pass under the plates drawn after it. */
    [].forEach.call(seats, function (seat, k) {
      var want = lengths[sweep] * (k + 0.5) / seats.length, j = 0;
      while (j < sweep && lengths[j] < want) j++;
      seat.style.left = 'calc(' + points[j][0] + '% - ' + seat.offsetWidth / 2 + 'px)';
      seat.style.top = 'calc(' + points[j][1] + '% - ' + seat.offsetHeight / 2 + 'px)';
    });
  }

  /* A new hand's hole cards fly from the dealer button, one to each seat starting on its left, then a second
     each, and the last lands within LAST ms at any table size, before a bot's first move. Cards turned up
     later, and the board, drop where they are.
     render() rebuilds the felt on every step, so each place on it remembers what it showed and when that
     animation began: a redraw part way through picks it up where it was. The memory is kept on the hand's own
     object, so that coming back to a table mid-hand moves nothing. */
  var DEAL = 220, STAGGER = 40, GAP = 60, LAST = 600, landsAt = 0;
  function dealCards() {
    var cards = [].slice.call(app.querySelectorAll('[data-key]'));
    if (!cards.length) return;
    var t = view.table, n = t.players.length, now = performance.now(), fresh = 0, flying = [];
    var hand = view.lesson ? view : view.room ? view.record : view.hand;
    var first = !hand.felt, felt = hand.felt = hand.felt || {};
    /* someone who first sees a hand once it is under way finds the cards in place */
    var late = first && (t.log.length > 0 || (view.lesson && view.i > 0));
    var places = cards.map(function (el) {
      var key = el.getAttribute('data-key').split(':'), slot = key[0], face = key[1];
      var hole = /^seat(\d+)\.(\d)$/.exec(slot);
      /* a room turns its seats to put yours first, and someone sitting down shifts the rest along */
      var seat = hole ? t.players[hole[1]].seat : -1, id = seat >= 0 ? 'room' + seat + '.' + hole[2] : slot;
      var was = felt[id];
      if (!was) {
        was = felt[id] = { face: face, at: late ? -Infinity : now, flies: first && !late && !!hole };
        if (was.flies) flying.push({ place: was, turn: (Number(hole[1]) - t.button - 1 + n) % n, round: Number(hole[2]) });
        else if (!late) was.at += STAGGER * fresh++;
      } else if (was.face !== face) {
        was.face = face;
        /* Your own faces can reach a room after their backs, and a card still in the air keeps its flight. */
        if (!(hole && hole[1] === '0') && !(was.flies && now < was.at + DEAL)) { was.at = now + STAGGER * fresh++; was.flies = false; }
      }
      return was;
    });
    if (flying.length) {
      var gap = Math.min(GAP, (LAST - DEAL) / (flying.length - 1));
      flying.sort(function (a, b) { return a.round - b.round || a.turn - b.turn; });
      flying.forEach(function (f, i) { f.place.at = now + gap * i; });
      landsAt = now + gap * (flying.length - 1) + DEAL;
    }
    var button = app.querySelector('.felt .pos.d');
    cards.forEach(function (el, i) {
      var place = places[i], wait = place.at - now;
      if (wait <= -DEAL) return;
      if (place.flies) flyFrom(el, button);
      el.classList.add('deal');
      el.style.animationDelay = Math.round(wait) + 'ms';
    });
  }
  /* Sets where the deal animation starts: from the dealer button to wherever the card now rests. */
  function flyFrom(el, button) {
    var from = button.getBoundingClientRect(), to = el.getBoundingClientRect();
    var dx = from.left + from.width / 2 - to.left - to.width / 2;
    el.style.setProperty('--dx', Math.round(dx) + 'px');
    el.style.setProperty('--dy', Math.round(from.top + from.height / 2 - to.top - to.height / 2) + 'px');
    el.style.setProperty('--turn', (dx < 0 ? -14 : 14) + 'deg');
    el.classList.add('fly');
  }

  /* Draws the felt alone, for what changes only on the felt (a bubble over a seat): the bet buttons, the slider
     and the coach stay as they are, so a friend's typing never cuts off a drag or a tap. False when there is no felt to draw into. */
  function paintFelt() {
    var scroll = app.querySelector('.scroll');
    if (screen !== 'room' || !scroll || !view || !view.room) return false;
    var top = scroll.scrollTop;
    bubblesNow = {};
    scroll.innerHTML = feltHtml();
    bubblesSeen = bubblesNow;
    layoutSeats();
    dealCards();
    scroll.scrollTop = top;
    return true;
  }

  var lastCoach = '';
  /* the chat box lives beside #app, so it follows the screen after each draw */
  function render() {
    paint();
    if (PC.chat) PC.chat.sync();
  }
  function paint() {
    var keep = {};
    ['.play', '.scroll', '.coach'].forEach(function (sel) { var el = app.querySelector(sel); if (el) keep[sel] = el.scrollTop; });
    view = screen === 'lesson' ? run : session;
    betting = null;
    stopTrick();
    bubblesNow = {};
    app.innerHTML = screens[screen] ? screens[screen]() : screen === 'play' ? playHtml() : screen === 'lesson' ? lessonHtml() : screen === 'settings' ? settingsHtml() : screen === 'lessons' ? lessonsHtml() : homeHtml();
    bubblesSeen = bubblesNow;
    layoutSeats();
    dealCards();
    if (screen === 'home') playTrick();
    if (screen !== 'play' && screen !== 'lesson') {
      if (screens[screen]) Object.keys(keep).forEach(function (sel) { var el = app.querySelector(sel); if (el) el.scrollTop = keep[sel]; });
      return;
    }
    /* a new question or review starts at the top of the coach panel */
    var h = session && session.hand;
    var now = screen === 'lesson' ? run.lesson.id + ':' + run.i : h.done + ':' + h.at + ':' + stats.hands;
    if (now !== lastCoach) keep['.coach'] = 0;
    lastCoach = now;
    Object.keys(keep).forEach(function (sel) { var el = app.querySelector(sel); if (el) el.scrollTop = keep[sel]; });
  }

  function go(name) {
    clearTimeout(timer);
    screen = name;
    if (name === 'settings') draft = JSON.parse(JSON.stringify(settings));
    render();
    window.scrollTo(0, 0);
  }

  function showPop(html) { pop.innerHTML = '<div class="box" role="dialog" aria-modal="true">' + html + '</div>'; pop.hidden = false; }
  function closePop() { pop.hidden = true; pop.innerHTML = ''; }

  /* Where each type sits on the grid: column by hands played, row by betting. */
  var CORNERS = { shark: [0, 0], maniac: [1, 0], rock: [0, 1], station: [1, 1] };

  /* The threshold of each share sits on the grid's middle line. */
  function place(share, cut) { return share < cut ? share / cut / 2 : 0.5 + (share - cut) / (1 - cut) / 2; }

  /* Fewer moves after the flop than this say too little to call a player passive or aggressive. */
  var FEW_MOVES = 10;
  function acted(seen) { return seen.bet + seen.raise + seen.call + seen.fold; }
  function how(col, row) { return (col ? 'loose' : 'tight') + ', ' + (row ? 'passive' : 'aggressive'); }

  function gridSvg(name, r, seen) {
    var out = '<svg class="grid" viewBox="0 0 340 214" role="img" aria-label="Grid of the four types: tight or loose across, passive or aggressive up' +
      (r.playShare === null ? '' : ', with a dot for ' + esc(name)) + '"><rect x="40" y="10" width="290" height="170"/><line x1="185" y1="10" x2="185" y2="180"/><line x1="40" y1="95" x2="330" y2="95"/>';
    B.ORDER.forEach(function (id) {
      var c = CORNERS[id], x = c[0] ? 322 : 48, anchor = c[0] ? ' text-anchor="end"' : '';
      out += '<text class="type" x="' + x + '" y="' + (c[1] ? 172 : 28) + '"' + anchor + '>' + B.STYLES[id].label + '</text>' +
        '<text x="' + x + '" y="' + (c[1] ? 156 : 44) + '"' + anchor + '>' + how(c[0], c[1]) + '</text>';
    });
    if (r.playShare !== null) {
      var px = 40 + 290 * place(r.playShare, K.TIGHT), py = acted(seen) < FEW_MOVES ? 95 : 134 - 78 * place(r.aggShare, K.PASSIVE); /* kept clear of the corner names */
      out += '<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="6"/>';
    }
    return out + '<text x="185" y="198" text-anchor="middle">plays few hands → plays many</text>' +
      '<text x="28" y="95" text-anchor="middle" transform="rotate(-90 28 95)">calls → bets</text></svg>';
  }

  function countsHtml(seen, r) {
    var pc = function (x) { return Math.round(x * 100) + '%'; };
    var moves = acted(seen);
    return '<ul class="counts"><li>Seen ' + seen.hands + ' hands</li>' +
      (seen.hands ? '<li>Plays ' + seen.played + ' of ' + seen.hands + ' (' + pc(r.playShare) + '): ' + (r.playShare < K.TIGHT ? 'tight' : 'loose') + '</li>' +
        '<li>Raises before the flop ' + seen.raised + ' of ' + seen.hands + ' (' + pc(seen.raised / seen.hands) + ')</li>' : '') +
      (moves ? '<li>After the flop: bets or raises ' + (seen.bet + seen.raise) + ', calls ' + seen.call + ', folds ' + seen.fold + ' (' + pc(r.aggShare) + ' bets or raises): ' +
        (moves < FEW_MOVES ? 'too few moves to tell' : r.aggShare < K.PASSIVE ? 'passive' : 'aggressive') + '</li>' : '<li>After the flop: nothing seen yet</li>') + '</ul>';
  }

  function tagPop(i) {
    var p = session.table.players[i], r = K.read(p.seen), known = ctx.known(i);
    var verdict = r.state === 'early' ? 'Too early to tell.' : r.state === 'leaning' ? 'Leaning one way, not clear yet.' : 'Clear.';
    var head = known ? '<h2>' + esc(p.name) + ': ' + B.STYLES[p.style].label + '</h2><p>' + esc(B.STYLES[p.style].blurb) + '</p>'
      : '<h2>What type of player is ' + esc(p.name) + '?</h2><p class="mute">Each opponent keeps one type all session. Types can repeat.</p>';
    var html = head + gridSvg(p.name, r, p.seen) + countsHtml(p.seen, r);
    if (!known) {
      html += '<p class="note">' + verdict + (r.state === 'clear' ? ' Pick a type and the coach checks it now.' : ' The coach checks your guess once it is clear.') + '</p><div class="choices types">' +
        B.ORDER.map(function (id) {
          return '<button data-do="guess" data-arg="' + i + ':' + id + '"' + (p.tag === id ? ' class="picked" aria-pressed="true"' : '') + '><b>' + B.STYLES[id].label + '</b><span>' + how(CORNERS[id][0], CORNERS[id][1]) + '</span></button>';
        }).join('') + '</div>';
    }
    showPop(html + '<button class="btn small" data-do="close">Close</button>');
  }

  var handlers = {
    reload: function () { location.reload(); },
    /* the hand just played, set up in the playground: the opponents whose cards were shown, the rest as any two cards */
    openPlayground: function () {
      var t = session.table, opps = [];
      t.players.forEach(function (p, i) { if (i && !p.out && !p.folded) opps.push(revealed(i) && p.hole.length === 2 && p.hole[0] !== null ? p.hole.slice() : null); });
      PC.playground.load({ you: t.players[0].hole.slice(), board: t.board.slice(), opps: opps });
      go('playground');
    },
    go: go,
    lesson: function (id) { openLesson(id); },
    again: function () { openLesson(run.lesson.id, true); },
    answer: function (i) { run.answer(Number(i)); saveLesson(); render(); },
    onward: function () { run.next(); lessonStep(); },
    play: function () {
      screen = 'play';
      if (!session) { session = newSession(); deal(); } else step();
    },
    deal: deal,
    fold: function () { heroAct({ type: 'fold' }); },
    call: function () { heroAct({ type: session.table.legal().toCall ? 'call' : 'check' }); },
    raise: function () { heroAct({ type: 'raise', to: session.hand.raiseTo }); },
    size: function (to) { betting.state.raiseTo = Number(to); render(); },
    pick: function (i) {
      var h = session.hand, q = h.quiz[h.at];
      h.picked = Number(i);
      if (q.read !== undefined) {
        (h.reads[q.read] = h.reads[q.read] || []).push({ street: session.table.street, said: q.choices[h.picked], answer: q.choices[q.answer], right: h.picked === q.answer });
      }
      render();
    },
    next: function () { var h = session.hand; h.at++; h.picked = null; h.hint = false; render(); },
    skip: function () { var h = session.hand; h.at = h.quiz.length; h.picked = null; h.hint = false; render(); },
    hint: function () { session.hand.hint = true; render(); },
    tag: function (i) { tagPop(Number(i)); },
    guess: function (arg) {
      var parts = arg.split(':'), p = session.table.players[Number(parts[0])];
      p.tag = parts[1];
      checkTag(p);
      closePop();
      render();
    },
    term: function (key) { showPop('<h2>' + esc(key.charAt(0).toUpperCase() + key.slice(1)) + '</h2><p>' + esc(K.GLOSSARY[key]) + '</p><button class="btn small" data-do="close">Close</button>'); },
    close: closePop,
    addChip: function () {
      var top = S.sorted(draft.chips).pop();
      draft.chips.push({ name: 'purple', value: top ? top.value * 2 : 5, color: '#6a3fb5' });
      commit();
      render();
    },
    removeChip: function (i) { draft.chips.splice(Number(i), 1); commit(); render(); },
    reset: function () { draft = S.defaults(); commit(); render(); }
  };

  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-do]');
    if (el && !el.disabled) handlers[el.getAttribute('data-do')](el.getAttribute('data-arg'));
    else if (ev.target === pop) closePop();
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closePop(); });
  document.addEventListener('input', function (ev) {
    if (ev.target.id !== 'slider') return;
    var to = betting.state.raiseTo = Number(ev.target.value);
    app.querySelectorAll('.size').forEach(function (b) { b.classList.toggle('on', Number(b.getAttribute('data-arg')) === to); });
    document.getElementById('raisebtn').textContent = (betting.currentBet ? 'Raise to ' : 'Bet ') + money(to);
  });
  document.addEventListener('change', function (ev) {
    var el = ev.target, key = el.getAttribute('data-set'), chip = el.getAttribute('data-chip');
    if (chip) {
      var c = draft.chips[Number(el.getAttribute('data-i'))];
      c[chip] = chip === 'value' ? Math.round(Number(el.value) * 100) : el.value;
      if (chip === 'color') {
        el.parentNode.style.setProperty('--c', el.value);
        el.parentNode.classList.toggle('light', isLight(el.value));
      }
    } else if (key) {
      if (key === 'coach') draft.coach = el.value;
      else if (key === 'seats') draft.seats = Number(el.value);
      else if (key === 'showStyles' || key === 'showFolded') draft[key] = el.value === 'true';
      else draft[key] = Math.round(Number(el.value) * 100);
    } else return;
    commit();
    /* redraw only what depends on the values, so focus stays in the form */
    document.getElementById('error').textContent = S.problem(draft);
    document.getElementById('stack').innerHTML = stackHtml(draft);
  });

  document.addEventListener('visibilitychange', function () { if (document.hidden) stopTrick(); else playTrick(); });
  calm.addEventListener('change', playTrick);
  window.addEventListener('resize', layoutSeats);

  /* a newer copy arrives, or the saved date is learned, after the screen was drawn */
  PC.copy.onChange(function () {
    if (screen === 'home') render();
    else if (screen === 'settings') {
      var line = document.getElementById('offline');
      if (line) line.textContent = PC.copy.saved && PC.copy.savedAt ? 'Saved for offline on ' + PC.copy.when(PC.copy.savedAt) : 'Not saved for offline';
    }
  });

  render();
  PC.ui = {
    session: function () { return session; },
    /* what friends.js draws its screens with */
    kit: {
      screens: screens, handlers: handlers, render: render, paintFelt: paintFelt, go: go, showPop: showPop, closePop: closePop,
      screen: function () { return screen; }, setView: function (v) { view = v; }, settings: function () { return settings; },
      esc: esc, money: money, cardHtml: cardHtml, teach: teach, feltHtml: feltHtml, betBar: betBar, playToTop: playToTop,
      me: me, countOdds: countOdds, oddsReview: oddsReview, verdicts: ON_STREET
    }
  };
})(window.PC = window.PC || {});
