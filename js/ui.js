/* Screens: home, the table, settings. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator, S = PC.settings, B = PC.bots, K = PC.coach;
  var app = document.getElementById('app'), pop = document.getElementById('pop');
  var settings = S.load(), stats = S.loadStats();
  var session = null, screen = 'home', timer = null, rand = Math.random;
    var L = PC.lesson, progress = S.loadLessons(), run = null;
  var view = null; /* what the felt draws: the play session or a lesson run */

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

  function cardHtml(c, cls) {
    cls = cls ? ' ' + cls : '';
    if (c === null) return '<span class="card back' + cls + '" aria-label="face-down card"></span>';
    if (c === undefined) return '<span class="card empty' + cls + '"></span>';
    var s = C.suit(c);
    return '<span class="card' + (s === 1 || s === 2 ? ' red' : '') + cls + '">' + C.label(c) + '</span>';
  }
  function chipHtml(chip) {
    var light = parseInt(chip.color.slice(1, 3), 16) + parseInt(chip.color.slice(3, 5), 16) > 380;
    return '<i class="chip' + (light ? ' light' : '') + '" style="background:' + chip.color + '" title="' + esc(chip.name) + ' ' + money(chip.value) + '"></i>';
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

  function deal() {
    var t = session.table;
    t.players.forEach(function (p, i) { if (i && p.stack <= 0) p.stack = settings.buyIn; });
    if (t.players[0].stack <= 0) t.players[0].stack = settings.buyIn; /* the Rebuy button */
    session.hand = { quiz: [], asked: {}, at: 0, picked: null, hint: false, moves: [], reads: {}, done: false, raiseTo: null };
    session.notes = [];
    session.deals = (session.deals || 0) + 1;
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
  var SLOTS = [
    [], ['1 2 2'], ['1 1 2', '1 3 2'], ['2 1 1', '1 2 2', '2 4 1'], ['2 1 1', '1 1 2', '1 3 2', '2 4 1'],
    ['3 1 1', '2 1 1', '1 2 2', '2 4 1', '3 4 1'], ['3 1 1', '2 1 1', '1 1 2', '1 3 2', '2 4 1', '3 4 1'],
    ['3 1 1', '2 1 1', '1 1 1', '1 2 2', '1 4 1', '2 4 1', '3 4 1'],
    ['3 1 1', '2 1 1', '1 1 1', '1 2 1', '1 3 1', '1 4 1', '2 4 1', '3 4 1']
  ];

  function revealed(i) {
    var t = view.table, p = t.players[i];
    if (view.lesson) return t.over || view.done() || !!view.step().show;
    if (!t.over) return false;
    return p.folded ? settings.showFolded : (t.result.showdown || settings.showFolded);
  }

  function statusText(i) {
    var t = view.table, p = t.players[i];
    if (p.out) return 'sitting out';
    if (t.over && p.won) return 'wins ' + money(p.won);
    if (p.folded) return 'folded';
    if (p.allIn) return 'all-in' + (p.bet ? ' ' + money(p.bet) : '');
    if (p.bet && !t.over) return 'bet ' + money(p.bet);
    var last = t.log.filter(function (e) { return e.seat === i && e.street === t.street; }).pop();
    return !t.over && last && last.type === 'check' ? 'check' : ' ';
  }

  function seatHtml(i, style) {
    var t = view.table, p = t.players[i];
    var badge = (i === t.button ? '<span class="badge" title="dealer button">D</span>' : '') +
      (i === t.sbSeat && i !== t.button ? '<span class="badge" title="small blind">SB</span>' : '') +
      (i === t.bbSeat ? '<span class="badge" title="big blind">BB</span>' : '');
    var cards = p.hole.map(function (c) {
      return cardHtml(i === 0 || revealed(i) ? c : null, i === 0 ? 'big' : 'small');
    }).join('');
    var cls = 'seat' + (i === 0 ? ' hero' : '') + (p.folded ? ' folded' : '') + (!t.over && t.toAct === i ? ' turn' : '');
    var tag = '';
    if (i && view.lesson) tag = '<div class="mute">' + B.STYLES[p.style].label + '</div>';
    else if (i) {
      var label = ctx.known(i) ? B.STYLES[p.style].label : p.tag ? B.STYLES[p.tag].label + '?' : 'Type?';
      tag = '<button data-do="tag" data-arg="' + i + '">' + label + '</button>';
    }
    var stack = i === 0
      ? '<div>' + money(p.stack) + '</div>' + chipsHtml(S.rack(p.stack, settings.chips))
      : '<div>' + money(p.stack) + '</div>';
    var bet = p.bet && !t.over ? chipsHtml(S.breakdown(p.bet, settings.chips)) : '';
    return '<div class="' + cls + '"' + (style || '') + ' data-seat="' + i + '"><div class="name">' + esc(p.name) + badge + '</div>' +
      '<div class="row">' + cards + '</div>' + stack + '<div>' + statusText(i) + '</div>' + bet + tag + '</div>';
  }

  function logText(e) {
    var p = view.table.players[e.seat], you = e.seat === 0;
    var verb = { fold: 'fold', check: 'check', call: 'call', bet: 'bet', raise: 'raise' }[e.type];
    return p.name + ' ' + verb + (you ? '' : 's') + (e.to ? ' to ' + money(e.to) : '');
  }

  function feltHtml() {
    var t = view.table, n = t.players.length - 1;
    var seats = '';
    for (var i = 1; i <= n; i++) {
      var s = SLOTS[n][i - 1].split(' ');
      seats += seatHtml(i, ' style="--r:' + s[0] + ';--c:' + s[1] + ';--s:' + s[2] + '"');
    }
    var board = '';
    for (var k = 0; k < 5; k++) board += cardHtml(t.board[k]);
    var pot = t.pot();
    var middle = '<div class="middle"><div class="board">' + board + '</div>' +
      '<div class="pot">Pot ' + money(pot) + '</div>' + chipsHtml(S.breakdown(pot, settings.chips)) +
      '<div class="log">' + (t.log.slice(-3).map(function (e) { return '<div>' + esc(logText(e)) + '</div>'; }).join('') || 'Blinds ' + money(t.sb) + ' / ' + money(t.bb)) + '</div></div>';
    return '<div class="felt">' + seats + middle + seatHtml(0) + '</div>';
  }

  function quickSizes(L) {
    var t = session.table, pot = t.pot() + L.toCall;
    return [['⅓', 1 / 3], ['½', 1 / 2], ['¾', 3 / 4], ['Pot', 1]].map(function (x) {
      return { label: x[0], to: clampTo(t.currentBet + pot * x[1], L) };
    }).concat({ label: 'All-in', to: L.maxTo });
  }
  function clampTo(to, L) {
    var u = session.table.unit;
    return Math.max(L.minTo, Math.min(L.maxTo, Math.round(to / u) * u));
  }

  function actionsHtml() {
    var t = session.table, h = session.hand;
    if (t.over) {
      var bust = t.players[0].stack <= 0;
      return '<div class="actions"><button class="primary" style="width:100%" data-do="deal">' + (bust ? 'Rebuy ' + money(settings.buyIn) + ' and deal' : 'Next hand') + '</button></div>';
    }
    var mine = t.toAct === 0;
    var L = mine ? t.legal() : null;
    var off = !mine || pending() ? ' disabled' : '';
    if (mine && h.raiseTo === null) h.raiseTo = clampTo(t.street === 0 && t.currentBet <= t.bb ? t.bb * 3 : t.currentBet + (t.pot() + L.toCall) / 2, L);
    var call = mine && L.toCall ? 'Call ' + money(L.toCall) : 'Check';
    var raiseWord = t.currentBet ? 'Raise to ' : 'Bet ';
    var canRaise = mine && L.canRaise && !off;
    var html = '<div class="actions' + (mine && pending() ? ' waiting' : '') + '"><div class="main">' +
      '<button data-do="fold"' + off + '>Fold</button>' +
      '<button data-do="call"' + off + '>' + call + '</button>' +
      '<button class="primary" data-do="raise"' + (canRaise ? '' : ' disabled') + ' id="raisebtn">' + (mine && L.canRaise ? raiseWord + money(h.raiseTo) : 'Raise') + '</button></div>';
    if (mine && L.canRaise) {
      html += '<div class="sizes">' + quickSizes(L).map(function (q) {
        return '<button data-do="size" data-arg="' + q.to + '"' + off + '>' + q.label + '</button>';
      }).join('') + '<input type="range" id="slider" aria-label="Bet size" min="' + L.minTo + '" max="' + L.maxTo + '" step="' + t.unit + '" value="' + h.raiseTo + '"' + off + '></div>';
    } else {
      html += '<div class="sizes mute">' + (mine ? 'No raise is possible here.' : 'Waiting for ' + esc(t.players[t.toAct].name) + '…') + '</div>';
    }
    return html + '</div>';
  }

  function notesHtml() {
    return session.notes.map(function (n) { return '<div class="note">' + teach(n) + '</div>'; }).join('');
  }

  function quizHtml() {
    var h = session.hand, q = h.quiz[h.at];
    var answered = h.picked !== null;
    var html = '<h3>Question ' + (h.at + 1) + ' of ' + h.quiz.length + '</h3><p>' + teach(q.prompt) + '</p><div class="choices">' +
      q.choices.map(function (c, i) {
        var cls = answered && i === q.answer ? 'right' : answered && i === h.picked ? 'wrong' : '';
        return '<button class="' + cls + '" data-do="pick" data-arg="' + i + '"' + (answered ? ' disabled' : '') + '>' + esc(c) + '</button>';
      }).join('') + '</div>';
    if (answered) {
      html += '<p class="grade ' + (h.picked === q.answer ? 'Good">Right' : 'Mistake">Not quite') + '</p><p>' + teach(q.why) + '</p><button class="primary" data-do="next">Continue</button>';
    } else {
      html += (h.hint ? '<p class="note">' + teach(q.hint) + '</p>' : '<button data-do="hint">Hint</button> ') + ' <button class="link" data-do="skip">Skip questions</button>';
    }
    return html;
  }

  function reviewHtml() {
    var t = session.table, h = session.hand, me = t.players[0];
    var delta = me.stack - me.startStack;
    var winners = t.players.filter(function (p) { return p.won; }).map(function (p) {
      var shown = t.result.showdown && !p.folded ? ' with ' + E.name(E.evaluate(p.hole.concat(t.board))) : '';
      return p.name + ' ' + (p === me ? 'take' : 'takes') + ' ' + money(p.won) + shown;
    });
    var html = '<h2>Hand review</h2><p>' + esc(winners.join('; ')) + '. Your result: ' + (delta >= 0 ? '+' : '') + money(delta) + '.</p>';
    if (!h.moves.length) html += '<p class="mute">You had no move to make this hand.</p>';
    html += h.moves.map(function (m) {
      return '<div class="item"><div><span class="grade ' + m.grade + '">' + m.grade + '</span> · ' + PC.engine.STREETS[m.street] + ': ' + esc(m.what) + '</div><div>' + teach(m.reason) + '</div></div>';
    }).join('');
    html += '<h3>What they had, beside what you thought</h3>';
    html += t.players.map(function (p, i) {
      if (!i || p.out) return '';
      var cards = p.hole.map(function (c) { return cardHtml(revealed(i) ? c : null, 'small'); }).join('');
      var hand = revealed(i) && t.board.length ? E.describe(p.hole, t.board) : '';
      var reads = (h.reads[i] || []).map(function (r) { return PC.engine.STREETS[r.street] + ': you said “' + r.said + '”' + (r.right ? ' (matches the estimate)' : ' (estimate: “' + r.answer + '”)'); });
      var style = ctx.known(i) ? B.STYLES[p.style].label : p.tag ? 'you guess ' + B.STYLES[p.tag].label : 'type not guessed';
      return '<div class="item"><div>' + cards + '</div><div>' + esc(p.name) + ' · ' + style + (p.folded ? ' · folded' : '') + (hand ? ' · ' + hand : '') + '</div>' +
        reads.map(function (r) { return '<div class="mute">' + esc(r) + '</div>'; }).join('') + '</div>';
    }).join('');
    return html;
  }

  function coachHtml() {
    var t = session.table, h = session.hand;
    var html = notesHtml();
    if (session.deals === 1 && !t.over && !t.board.length) html += '<div class="note">You bought in for ' + money(settings.buyIn) + ':' + chipsHtml(S.startingStack(settings.buyIn, settings.chips)) + '</div>';
    if (session.deals === 1 && !settings.showStyles) html += '<div class="note">Each opponent keeps one type all session, tight or loose and passive or aggressive: tap Type? to guess.</div>';
    if (t.over) return html + reviewHtml();
    html += '<h2>Coach · ' + PC.engine.STREETS[t.street] + '</h2>';
    if (settings.coach === 'off') return html + '<p class="mute">The coach is quiet during hands. You still get a review at the end.</p>';
    if (t.toAct !== 0) return html + '<p class="mute">Watch what each player does. The size of a bet and who makes it both tell you something.</p>';
    if (pending()) return html + quizHtml();
    if (settings.coach === 'hints') {
      if (!h.hint) return html + '<p>Your move. Ask if you want help.</p><button data-do="hint">Hint</button>';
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

  function homeHtml() {
    var share = stats.moves ? Math.round(stats.good / stats.moves * 100) + '%' : '–';
    return '<div class="page"><h1>Poker coach</h1><p class="mute">Practise Texas Hold\'em against four kinds of player, with a coach asking the questions a good player asks. Play money only.</p>' +
      '<div class="menu"><button class="primary" data-do="play">Play</button><button data-do="go" data-arg="lessons">Lessons</button><button data-do="go" data-arg="settings">Settings</button></div>' +
      '<p id="stats">Hands played: ' + stats.hands + ' · Moves graded Good: ' + share + ' · Net: ' + money(stats.net) + '</p>' +
      '<h2>Hand rankings, best first</h2><table>' + RANKINGS.map(function (r, i) {
        return '<tr><td>' + (i + 1) + '. ' + r[0] + '</td><td class="cards">' + C.parseAll(r[1]).map(function (c) { return cardHtml(c, 'small'); }).join('') + '</td></tr>';
      }).join('') + '</table></div>';
  }

  /* ---------- lessons ---------- */
  function record(id) { return progress[id] || { picks: [], best: null }; }

  function lessonButton(l) {
    var r = record(l.id), n = L.decisions(l).length;
    var going = r.picks.length && r.picks.length < n ? r.picks.length + ' of ' + n + ' answered' : '';
    var best = r.best !== null ? 'Done · best ' + r.best + ' of ' + n : '';
    return '<button data-do="lesson" data-arg="' + l.id + '"><b>' + esc(l.title) + '</b><span class="mute">' + ([best, going].filter(Boolean).join(' · ') || 'Not started') + '</span></button>';
  }

  /* A half-answered lesson comes first, then the first one not finished. */
  function suggested(list) {
    var open = list.filter(function (l) { return record(l.id).best === null; });
    return open.filter(function (l) { return record(l.id).picks.length; })[0] || open[0];
  }

  function lessonsHtml() {
    var here = false; /* the first level with something left is the one to take */
    return '<div class="page"><button data-do="go" data-arg="home">Home</button><h1>Lessons</h1><p class="mute">Every level is open. Progress is saved in this browser.</p>' +
      L.LEVELS.map(function (level) {
        var list = PC.lessons.filter(function (l) { return l.level === level.id; });
        var done = list.filter(function (l) { return record(l.id).best !== null; }).length;
        var next = suggested(list), main = next && !here;
        if (main) here = true;
        var html = '<section class="level" data-level="' + level.id + '"><h2><span>' + level.name + '</span>' +
          (list.length ? '<span class="mute">' + done + ' of ' + list.length + ' done</span>' : '') + '</h2>';
        if (!list.length) return html + '<p class="mute">No lessons at this level yet.</p></section>';
        html += next
          ? '<button class="suggest' + (main ? ' primary' : '') + '" data-do="lesson" data-arg="' + next.id + '">' + (main ? 'Suggested next: ' : 'Next here: ') + esc(next.title) + '</button>'
          : '<p class="mute">All lessons at this level are done.</p>';
        return html + level.tracks.map(function (name) {
          var lessons = list.filter(function (l) { return l.track === name; });
          return lessons.length ? '<h3>' + name + '</h3><div class="lessonlist">' + lessons.map(lessonButton).join('') + '</div>' : '';
        }).join('') + '</section>';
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
    lessonStep();
    window.scrollTo(0, 0);
  }

  /* Scripted moves play on their own; narration and decisions wait for the player. */
  function lessonStep() {
    clearTimeout(timer);
    render();
    if (screen !== 'lesson' || run.done() || typeof run.step() !== 'string') return;
    timer = setTimeout(function () { run.next(); lessonStep(); }, 500);
  }

  function lessonCoachHtml() {
    var l = run.lesson, all = L.decisions(l), step = run.step();
    var level = L.LEVELS.filter(function (v) { return v.id === l.level; })[0];
    var html = '<h3>' + level.name + ' · ' + l.track + '</h3><h2>' + esc(l.title) + '</h2><p class="mute">' + teach(l.intro) + '</p>';
    if (run.done()) {
      var i = PC.lessons.indexOf(l), after = PC.lessons[i + 1];
      return html + '<p id="score"><b>Lesson done: ' + L.score(l, run.picks) + ' of ' + all.length + ' right.</b></p><div class="choices">' +
        (after ? '<button class="primary" data-do="lesson" data-arg="' + after.id + '">Next: ' + esc(after.title) + '</button>' : '') +
        '<button data-do="again">Try again</button><button data-do="go" data-arg="lessons">All lessons</button></div>';
    }
    if (typeof step === 'string') return html + '<p class="mute">Watch the table…</p>';
    if (step.say) return html + '<p>' + teach(step.say) + '</p><button class="primary" data-do="onward">Continue</button>';
    var answered = run.picked !== null;
    html += '<h3>Decision ' + (all.indexOf(step) + 1) + ' of ' + all.length + '</h3><p>' + teach(step.q) + '</p><div class="choices">' +
      run.order().map(function (i) {
        var cls = answered && i === step.a ? 'right' : answered && i === run.picked ? 'wrong' : '';
        return '<button class="' + cls + '" data-do="answer" data-arg="' + i + '"' + (answered ? ' disabled' : '') + '>' + esc(step.choices[i]) + '</button>';
      }).join('') + '</div>';
    if (answered) {
      html += '<p class="grade ' + (run.picked === step.a ? 'Good">Right' : 'Mistake">Not quite') + '</p><p>' + teach(step.why) + '</p><button class="primary" data-do="onward">Continue</button>';
    }
    return html;
  }

  function lessonHtml() {
    var t = run.table;
    return '<div class="play"><div class="tablecol"><div class="bar"><button data-do="go" data-arg="lessons">Lessons</button><span class="mute">Blinds ' + money(t.sb) + ' / ' + money(t.bb) + '</span></div>' +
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
    return '<div class="page"><button data-do="go" data-arg="home">Home</button><h1>Settings</h1><p class="mute">Changes save as you make them and start a new table.</p>' +
      '<p class="error" id="error">' + esc(S.problem(s)) + '</p>' +
      '<h2>Money</h2>' + field('Buy-in ($)', moneyInput('buyIn', s.buyIn)) + field('Small blind ($)', moneyInput('smallBlind', s.smallBlind)) + field('Big blind ($)', moneyInput('bigBlind', s.bigBlind)) +
      '<h3>Chips: name, value, colour</h3>' + s.chips.map(function (c, i) {
        return '<div class="chiprow"><input type="text" aria-label="Chip name" data-chip="name" data-i="' + i + '" value="' + esc(c.name) + '">' +
          '<input type="number" aria-label="Chip value in dollars" step="0.01" min="0.01" data-chip="value" data-i="' + i + '" value="' + (c.value / 100).toFixed(2) + '">' +
          '<input type="color" aria-label="Chip colour" data-chip="color" data-i="' + i + '" value="' + c.color + '">' +
          '<button data-do="removeChip" data-arg="' + i + '" aria-label="Remove chip">×</button></div>';
      }).join('') + '<button data-do="addChip">Add chip</button>' +
      '<p class="mute">Starting stack:</p><div id="stack">' + stackHtml(s) + '</div>' +
      '<h2>Table</h2>' + field('Seats', select('seats', s.seats, [2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return [n, n]; }))) +
      field('Coach', select('coach', s.coach, [['quiz', 'Quiz every street'], ['hints', 'Hints when asked'], ['off', 'Off']])) +
      field('Opponent types', select('showStyles', s.showStyles, [[false, 'Hidden until guessed'], [true, 'Always shown']])) +
      field('Show folded hands', select('showFolded', s.showFolded, [[true, 'On'], [false, 'Off']])) +
      '<p><button data-do="reset">Reset to defaults</button></p></div>';
  }

  function commit() {
    if (S.problem(draft)) return;
    settings = JSON.parse(JSON.stringify(draft));
    S.save(settings);
    session = null;
  }

  function playHtml() {
    return '<div class="play"><div class="tablecol"><div class="bar"><button data-do="go" data-arg="home">Home</button><span class="mute">Blinds ' + money(session.table.sb) + ' / ' + money(session.table.bb) + '</span></div>' +
      '<div class="scroll">' + feltHtml() + '</div>' + actionsHtml() + '</div><aside class="coach" aria-label="Coach">' + coachHtml() + '</aside></div>';
  }

  var lastCoach = '';
  function render() {
    var keep = {};
    ['.scroll', '.coach'].forEach(function (sel) { var el = app.querySelector(sel); if (el) keep[sel] = el.scrollTop; });
    view = screen === 'lesson' ? run : session;
    app.innerHTML = screen === 'play' ? playHtml() : screen === 'lesson' ? lessonHtml() : screen === 'settings' ? settingsHtml() : screen === 'lessons' ? lessonsHtml() : homeHtml();
    if (screen !== 'play' && screen !== 'lesson') return;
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

  function showPop(html) { pop.innerHTML = '<div class="box">' + html + '</div>'; pop.hidden = false; }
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
          return '<button data-do="guess" data-arg="' + i + ':' + id + '"' + (p.tag === id ? ' class="right"' : '') + '>' + B.STYLES[id].label + '<span>' + how(CORNERS[id][0], CORNERS[id][1]) + '</span></button>';
        }).join('') + '</div>';
    }
    showPop(html + '<button data-do="close">Close</button>');
  }

  var handlers = {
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
    size: function (to) { session.hand.raiseTo = Number(to); render(); },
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
    term: function (key) { showPop('<h2>' + esc(key) + '</h2><p>' + esc(K.GLOSSARY[key]) + '</p><button data-do="close">Close</button>'); },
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
    session.hand.raiseTo = Number(ev.target.value);
    document.getElementById('raisebtn').textContent = (session.table.currentBet ? 'Raise to ' : 'Bet ') + money(session.hand.raiseTo);
  });
  document.addEventListener('change', function (ev) {
    var el = ev.target, key = el.getAttribute('data-set'), chip = el.getAttribute('data-chip');
    if (chip) {
      var c = draft.chips[Number(el.getAttribute('data-i'))];
      c[chip] = chip === 'value' ? Math.round(Number(el.value) * 100) : el.value;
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

  render();
  PC.ui = { session: function () { return session; } };
})(window.PC = window.PC || {});
