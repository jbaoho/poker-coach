/* The playground: set your cards, each opponent's (or any two cards), the flop, turn and river, and see
   each player's chance with the counting written out. The counting is PC.equity.playground. */
(function (PC) {
  'use strict';
  var C = PC.cards, E = PC.evaluator, Q = PC.equity;
  var kit = PC.ui.kit, esc = kit.esc, teach = kit.teach;
  var MOST = 9;

  /* what is set up; it stays while the page is open */
  var st = { you: [null, null], opps: [{ cards: [null, null], any: false }], board: [null, null, null, null, null], at: 'y0', who: 0 };
  var run = null; /* the count in progress or finished: {job, key, result} */
  var open = {}; /* which How it's calculated sections are open */

  function slots() {
    var list = ['y0', 'y1'];
    st.opps.forEach(function (o, i) { if (!o.any) list.push('o' + i + '.0', 'o' + i + '.1'); });
    return list.concat(['b0', 'b1', 'b2', 'b3', 'b4']);
  }
  function get(slot) {
    if (slot[0] === 'y') return st.you[+slot[1]];
    if (slot[0] === 'b') return st.board[+slot[1]];
    var p = slot.slice(1).split('.');
    return st.opps[+p[0]].cards[+p[1]];
  }
  function put(slot, card) {
    if (slot[0] === 'y') st.you[+slot[1]] = card;
    else if (slot[0] === 'b') {
      var i = +slot[1];
      st.board[i] = card;
      if (card === null) for (var k = i + 1; k < 5; k++) st.board[k] = null; /* later streets need this one */
    } else { var p = slot.slice(1).split('.'); st.opps[+p[0]].cards[+p[1]] = card; }
  }
  /* the turn needs a full flop and the river a turn */
  function allowed(slot) {
    if (slot[0] !== 'b') return true;
    var i = +slot[1];
    return i < 3 || (i === 3 ? st.board[2] !== null : st.board[3] !== null);
  }
  function used() {
    var u = {};
    slots().forEach(function (s) { var c = get(s); if (c !== null) u[c] = true; });
    return u;
  }
  function nextEmpty(from) {
    var list = slots(), i = list.indexOf(from), k;
    for (k = 1; k <= list.length; k++) {
      var s = list[(i + k) % list.length];
      if (get(s) === null && allowed(s)) return s;
    }
    return from;
  }

  /* ---------- counting ---------- */
  function ready() {
    if (st.you.indexOf(null) >= 0) return false;
    return st.opps.every(function (o) { return o.any || o.cards.indexOf(null) < 0; });
  }
  /* the board as far as it is complete: nothing, the flop, the turn or the river */
  function boardNow() {
    var b = st.board;
    return b[0] === null || b[1] === null || b[2] === null ? [] : b.filter(function (c) { return c !== null; });
  }
  function start() {
    if (run) run.dead = true;
    run = null;
    if (!ready()) return;
    var me = { dead: false };
    var opps = st.opps.map(function (o) { return o.any ? null : o.cards.slice(); });
    me.job = Q.playground(st.you.slice(), opps, boardNow());
    me.board = boardNow();
    me.opps = opps;
    run = me;
    (function slice() {
      if (me.dead) return;
      if (!me.job.step(30)) { setProgress(me); return setTimeout(slice); }
      me.result = me.job.result;
      paintOut();
    })();
  }
  function setProgress(me) {
    var el = document.getElementById('pg-progress');
    if (el) el.textContent = 'Counting… ' + Math.round(me.job.progress() * 100) + '%';
  }

  /* ---------- drawing ---------- */
  function pct(x) { return (x * 100).toFixed(1) + '%'; }
  function num(x) { return x.toLocaleString('en-US'); }
  function who(i) { return i ? 'Opponent ' + i : 'You'; }
  var NAMES = { y0: 'your first card', y1: 'your second card', b0: 'the first flop card', b1: 'the second flop card', b2: 'the third flop card', b3: 'the turn', b4: 'the river' };
  function slotName(s) { return NAMES[s] || 'opponent ' + (+s.slice(1).split('.')[0] + 1) + ' card ' + (+s.split('.')[1] + 1); }

  function slotHtml(slot) {
    var c = get(slot), on = st.at === slot, ok = allowed(slot);
    var inner = c === null ? '<span class="card empty"></span>' : '<span class="card' + (C.suit(c) === 1 || C.suit(c) === 2 ? ' red' : '') + '"><b>' + C.rankText(C.rank(c)) + '</b><i>' + C.symbols[C.suit(c)] + '</i><u>' + C.symbols[C.suit(c)] + '</u></span>';
    return '<button class="pgslot' + (on ? ' on' : '') + '" data-do="pgSlot" data-arg="' + slot + '"' + (ok ? '' : ' disabled') + ' aria-pressed="' + on + '" aria-label="' + esc(slotName(slot)) + ': ' + (c === null ? 'empty' : C.label(c)) + '">' + inner + '</button>';
  }

  function oddsFor(i) {
    var r = run && run.result;
    return r ? { win: r.win[i], tie: r.tie[i] } : null;
  }
  function rowHtml(i) {
    var o = i ? st.opps[i - 1] : null, odds = oddsFor(i);
    var cards = i === 0 ? slotHtml('y0') + slotHtml('y1')
      : o.any ? '<span class="pganyname">Any two cards</span>' : slotHtml('o' + (i - 1) + '.0') + slotHtml('o' + (i - 1) + '.1');
    var right = odds ? '<span class="pgpct">' + pct(odds.win) + '<small>to win' + (odds.tie >= 0.0005 ? ', ' + pct(odds.tie) + ' tie' : '') + '</small></span>' : '<span class="pgpct"><small>&nbsp;</small></span>';
    var bar = odds ? '<div class="pgbar" aria-hidden="true"><b style="width:' + (odds.win * 100).toFixed(1) + '%"></b><i style="width:' + (odds.tie * 100).toFixed(1) + '%"></i></div>' : '<div class="pgbar" aria-hidden="true"></div>';
    var tools = i ? '<span class="pgtools"><button class="btn small" data-do="pgAny" data-arg="' + (i - 1) + '" aria-pressed="' + o.any + '">Any two</button>' +
      (st.opps.length > 1 ? '<button class="btn small" data-do="pgDrop" data-arg="' + (i - 1) + '" aria-label="Remove opponent ' + i + '">×</button>' : '') + '</span>' : '';
    return '<div class="pgrow"><div class="pgwho">' + who(i) + tools + '</div><div class="pgcards">' + cards + '</div>' + right + '</div>' + bar;
  }

  function pickerHtml() {
    var u = used(), cur = st.at;
    var html = '<p class="pghint" id="pg-hint">Choose ' + esc(slotName(cur)) + '. Tap a card again to put it back.</p>';
    html += '<div class="pgpick" role="group" aria-label="Cards">';
    for (var s = 0; s < 4; s++) {
      html += '<div class="pgsuit">';
      for (var r = 14; r >= 2; r--) {
        var c = ((r - 2) << 2) | s, red = s === 1 || s === 2, mine = get(cur) === c;
        html += '<button class="pgc' + (red ? ' red' : '') + (mine ? ' on' : '') + '" data-do="pgCard" data-arg="' + c + '"' + (u[c] && !mine ? ' disabled' : '') + ' aria-label="' + C.label(c) + '">' + C.rankText(r) + C.symbols[s] + '</button>';
      }
      html += '</div>';
    }
    return html + '</div>';
  }

  function setupHtml() {
    var html = '<div class="pgfelt">';
    for (var i = 0; i <= st.opps.length; i++) html += rowHtml(i);
    html += (st.opps.length < MOST ? '<button class="btn small pgadd" data-do="pgAdd">+ Add opponent</button>' : '<p class="mute">Nine opponents is the most.</p>') +
      '<div class="pgboard"><div><span class="pgk">Flop</span><div>' + slotHtml('b0') + slotHtml('b1') + slotHtml('b2') + '</div></div>' +
      '<div><span class="pgk">Turn</span><div>' + slotHtml('b3') + '</div></div><div><span class="pgk">River</span><div>' + slotHtml('b4') + '</div></div></div></div>';
    return html;
  }

  /* ---------- the counting, written out ---------- */
  function section(id, title, summary, body) {
    return '<details class="pgsec" data-id="' + id + '"' + (open[id] ? ' open' : '') + '><summary><span>' + title + '</span><small>' + summary + '</small></summary><div>' + body + '</div></details>';
  }

  function countText(r) {
    var res = r.result, board = r.board, need = 5 - board.length, left = 52 - 2 - board.length;
    var anyN = r.opps.filter(function (o) { return !o; }).length, lines = [], k;
    r.opps.forEach(function (o) { if (o) left -= 2; });
    var pool = left;
    r.opps.forEach(function (o, i) {
      if (o) return;
      lines.push(who(i + 1) + ' can hold any two of the ' + pool + ' unseen cards: ' + pool + ' × ' + (pool - 1) + ' ÷ 2 = ' + num(Q.choose(pool, 2)) + ' hands.');
      pool -= 2;
    });
    if (need) {
      var top = '', fact = 1;
      for (k = 0; k < need; k++) { top += (k ? ' × ' : '') + (pool - k); fact *= k + 1; }
      lines.push(pool + ' cards are unseen and ' + need + ' more come to the board, so there are ' + top + (need > 1 ? ' ÷ ' + fact : '') + ' = ' + num(Q.choose(pool, need)) + ' ways the ' +
        (board.length === 0 ? 'flop, turn and river' : board.length === 3 ? 'turn and river' : 'river') + ' can come.');
    } else lines.push('The board is complete, so there is one way it can come.');
    var html = lines.map(function (l) { return '<p>' + teach(l) + '</p>'; }).join('');
    var total = res.exact ? 'All ' + num(res.deals) + ' deals are counted, one by one.' :
      'That is too many to count (over ' + num(Q.EXACT_UP_TO) + '), so ' + num(res.deals) + ' deals are drawn at random from a fixed start. The same cards always give the same figures, within about 0.7 points.';
    var wins = res.wins[0], ties = res.ties[0], loses = res.deals - wins - ties;
    html += '<p>' + esc(total) + '</p>';
    if (anyN && res.exact && lines.length > 1) html += '<p>Together: ' + num(res.deals) + ' deals.</p>';
    html += '<div class="pgsplit" aria-hidden="true"><b class="w" style="flex:' + wins + '">' + (wins ? 'You win ' + num(wins) : '') + '</b><b class="t" style="flex:' + ties + '"></b><b class="l" style="flex:' + loses + '">' + (loses ? 'You lose ' + num(loses) : '') + '</b></div>';
    html += '<p>You win ' + num(wins) + ', tie ' + num(ties) + ' and lose ' + num(loses) + ' of ' + num(res.deals) + '. ' + num(wins) + ' ÷ ' + num(res.deals) + ' = <strong class="pgbig">' + pct(res.win[0]) + '</strong> to win' +
      (ties ? ', and ' + num(ties) + ' ÷ ' + num(res.deals) + ' = ' + pct(res.tie[0]) + ' to tie' : '; no ties') + '.</p>';
    return html;
  }

  function nextCardHtml(r) {
    var res = r.result, board = r.board, name = board.length === 3 ? 'turn' : 'river';
    var inUse = {};
    r.board.concat(st.you).forEach(function (c) { inUse[c] = true; });
    r.opps.forEach(function (o) { if (o) o.forEach(function (c) { inUse[c] = true; }); });
    var sum = 0, cnt = 0, html = '<p>' + teach('Each unseen card shows your chance once it lands as the ' + name + (name === 'turn' ? ' (the river still to come)' : '') + '. All of them are equally likely, so their average is your chance.') + '</p><div class="pgnext">';
    for (var s = 0; s < 4; s++) {
      html += '<div class="pgnrow"><span class="pgsym' + (s === 1 || s === 2 ? ' red' : '') + '">' + C.symbols[s] + '</span>';
      for (var rk = 2; rk <= 14; rk++) {
        var c = ((rk - 2) << 2) | s, t = res.next[c];
        if (inUse[c] || !t) { html += '<span class="pgn gone" title="' + C.label(c) + ' is already dealt">' + C.rankText(rk) + '</span>'; continue; }
        var p = t.win / t.n;
        sum += p; cnt++;
        html += '<span class="pgn ' + (p >= 0.5 ? 'up' : 'down') + '" title="' + C.label(c) + ' as the ' + name + ': you win ' + t.win + ' of ' + t.n + '">' + C.rankText(rk) + '<b>' + Math.round(p * 100) + '</b></span>';
      }
      html += '</div>';
    }
    html += '</div><p class="mute">Green: ahead. Red: behind. Hover or long-press a card for its count.</p>';
    return html + '<p>Average of the ' + cnt + ' cards: <strong>' + pct(sum / cnt) + '</strong>' + (res.exact ? ', the same as the count above.' : '.') + '</p>';
  }

  function outsHtml(r) {
    var res = r.result, board = r.board, hands = [st.you.slice()].concat(r.opps);
    var list = Q.outs(hands, board), unseen = 52 - 2 - 2 - board.length;
    var cardsToCome = board.length === 3 ? 2 : 1, mult = cardsToCome === 2 ? 4 : 2;
    if (!list.length) return '<p>' + esc('You are already ahead, so no card has to come for you.') + '</p>' + '<p>Your chance from the full count: <strong>' + pct(res.win[0]) + '</strong>.</p>';
    var groups = [], left = list.slice(), s;
    for (s = 0; s < 4; s++) {
      var inSuit = left.filter(function (c) { return C.suit(c) === s; });
      if (inSuit.length >= 4) { groups.push(inSuit.length + ' ' + ['spades', 'hearts', 'diamonds', 'clubs'][s]); left = left.filter(function (c) { return C.suit(c) !== s; }); }
    }
    var byRank = {};
    left.forEach(function (c) { byRank[C.rank(c)] = (byRank[C.rank(c)] || 0) + 1; });
    Object.keys(byRank).map(Number).sort(function (a, b) { return b - a; }).forEach(function (rk) { groups.push(byRank[rk] + ' ' + (byRank[rk] === 1 ? C.names[rk] : C.plural(rk))); });
    var exact = E.hitChance(list.length, unseen, cardsToCome);
    var rows = [['Rule of ' + mult, list.length + ' outs × ' + mult, Math.min(1, list.length * mult / 100), 'idle'],
      ['Exact chance an out comes', cardsToCome === 2 ? '1 − ' + (unseen - list.length) + '/' + unseen + ' × ' + (unseen - list.length - 1) + '/' + (unseen - 1) : list.length + '/' + unseen, exact, 'idle'],
      ['Your chance from the full count', num(res.wins[0]) + ' ÷ ' + num(res.deals), res.win[0], 'acc']];
    var gap = res.win[0] < exact - 0.005 ? 'The count is lower than the chance an out comes because some outs still lose to a better hand.' :
      res.win[0] > exact + 0.005 ? 'The count is higher because you can also win without an out.' : 'Here the three figures nearly agree.';
    return '<p>' + teach(list.length + ' cards would put you ahead on the next card: ' + groups.join(', ') + '. The rule of ' + mult + ' multiplies your outs by ' + mult + ' with ' + cardsToCome + ' card' + (cardsToCome > 1 ? 's' : '') + ' to come.') + '</p>' +
      rows.map(function (x) {
        return '<div class="pgbarrow"><div><span>' + x[0] + '</span><small>' + esc(x[1]) + '</small></div><div class="pgtrack"><b class="' + x[3] + '" style="width:' + (x[2] * 100).toFixed(1) + '%"></b></div><strong>' + pct(x[2]) + '</strong></div>';
      }).join('') + '<p>' + esc(gap) + '</p>';
  }

  function finishHtml(r) {
    var res = r.result, w = Math.min(st.who, r.opps.length), counts = res.ranks[w], total = res.deals;
    var html = '<div class="pgwhos" role="group" aria-label="Whose hands">';
    for (var i = 0; i <= r.opps.length; i++) html += '<button class="btn small" data-do="pgWho" data-arg="' + i + '" aria-pressed="' + (i === w) + '">' + who(i) + '</button>';
    html += '</div><p>' + teach('Each deal is sorted by the best five-card hand ' + (w ? who(w) : 'you') + (w ? ' ends' : ' end') + ' up with.') + '</p>';
    var max = Math.max.apply(null, counts) || 1;
    for (var k = 8; k >= 0; k--) {
      if (!counts[k]) continue;
      html += '<div class="pgbarrow fin"><div><span>' + E.CATEGORY[k] + '</span></div><div class="pgtrack"><b class="idle" style="width:' + (counts[k] / max * 100).toFixed(1) + '%"></b></div><strong>' + pct(counts[k] / total) + '</strong><small>' + num(counts[k]) + ' of ' + num(total) + '</small></div>';
    }
    return html;
  }

  function outHtml() {
    if (!ready()) {
      var anyOpen = st.opps.some(function (o) { return !o.any && o.cards.indexOf(null) >= 0; });
      return '<p class="mute">' + (st.you.indexOf(null) >= 0 ? 'Choose your two cards' : anyOpen ? 'Choose each opponent’s two cards, switch them to Any two, or remove them' : 'Set the cards') + ' and the chances appear here.</p>';
    }
    if (!run || !run.result) return '<p class="mute" id="pg-progress" role="status">Counting… 0%</p>';
    var r = run, res = r.result, bl = r.board.length, known1 = r.opps.every(Boolean);
    var line = res.exact ? 'Counted exactly: all ' + num(res.deals) + ' deals.' : 'Sampled: ' + num(res.deals) + ' deals from a fixed start, within about 0.7 points.';
    var html = '<p class="pgcount" role="status">' + esc(line) + '</p><h2 class="pgh">How it’s calculated</h2>';
    html += section('count', 'The count', num(res.deals) + ' deals', countText(r));
    if ((bl === 3 || bl === 4) && known1) {
      html += section('next', 'Each ' + (bl === 3 ? 'turn' : 'river') + ' card', 'next card', nextCardHtml(r));
      if (r.opps.length === 1) html += section('outs', 'Outs', Q.outs([st.you.slice()].concat(r.opps), r.board).length + ' cards', outsHtml(r));
    }
    html += section('finish', 'What you finish with', 'by hand rank', finishHtml(r));
    return html;
  }

  function paintOut() {
    var el = document.getElementById('pg-out');
    if (!el || kit.screen() !== 'playground') return;
    el.innerHTML = outHtml();
    var rows = document.getElementById('pg-setup');
    if (rows) { rows.innerHTML = setupHtml(); }
  }

  kit.screens.playground = function () {
    if (!run && ready()) start();
    return '<div class="page playground"><button class="btn ghost small" data-do="go" data-arg="home">Home</button><h1>Playground</h1>' +
      '<p class="lede">Set any cards. See each player’s chance and how it is counted.</p>' +
      '<div id="pg-setup">' + setupHtml() + '</div><div id="pg-out">' + outHtml() + '</div>' +
      '<div id="pg-pick">' + pickerHtml() + '</div>' +
      '<div class="pair"><button class="btn" data-do="pgDeal">Deal the rest</button><button class="btn ghost" data-do="pgClear">Clear all</button></div></div>';
  };

  /* redraw the parts a pick changes, leaving the page where it is */
  function changed() {
    document.getElementById('pg-setup').innerHTML = setupHtml();
    document.getElementById('pg-pick').innerHTML = pickerHtml();
    start();
    document.getElementById('pg-out').innerHTML = outHtml();
  }

  var H = kit.handlers;
  H.pgSlot = function (slot) {
    if (st.at === slot && get(slot) !== null) put(slot, null);
    st.at = slot;
    changed();
  };
  H.pgCard = function (arg) {
    var c = Number(arg);
    if (get(st.at) === c) { put(st.at, null); return changed(); }
    put(st.at, c);
    st.at = nextEmpty(st.at);
    changed();
  };
  H.pgAdd = function () {
    if (st.opps.length >= MOST) return;
    st.opps.push({ cards: [null, null], any: false });
    st.at = 'o' + (st.opps.length - 1) + '.0';
    changed();
  };
  H.pgDrop = function (i) {
    st.opps.splice(Number(i), 1);
    st.at = nextEmpty('y0');
    changed();
  };
  H.pgAny = function (i) {
    var o = st.opps[Number(i)];
    o.any = !o.any;
    if (o.any) o.cards = [null, null];
    if (slots().indexOf(st.at) < 0) st.at = nextEmpty('y0');
    changed();
  };
  H.pgWho = function (i) { st.who = Number(i); document.getElementById('pg-out').innerHTML = outHtml(); };
  H.pgDeal = function () {
    var u = used(), pool = C.shuffle(C.deck().filter(function (c) { return !u[c]; }), Math.random);
    if (st.board[0] === null || st.board[1] === null || st.board[2] === null) {
      for (var k = 0; k < 3; k++) if (st.board[k] === null) st.board[k] = pool.pop();
    }
    for (var j = 3; j < 5; j++) if (st.board[j] === null) st.board[j] = pool.pop();
    changed();
  };
  H.pgClear = function () {
    st.you = [null, null]; st.opps = [{ cards: [null, null], any: false }]; st.board = [null, null, null, null, null]; st.at = 'y0'; st.who = 0;
    changed();
  };

  document.addEventListener('toggle', function (ev) {
    var id = ev.target.getAttribute && ev.target.getAttribute('data-id');
    if (id) open[id] = ev.target.open;
  }, true);

  /* a solo hand, to study: your cards, its board and the opponents whose cards were shown (others hold
     any two cards). spec: {you: [a, b], board: [...], opps: [[a, b] | null, ...]} */
  PC.playground = {
    load: function (spec) {
      st.you = spec.you.slice();
      st.board = [null, null, null, null, null];
      spec.board.forEach(function (c, i) { st.board[i] = c; });
      st.opps = spec.opps.slice(0, MOST).map(function (o) { return o ? { cards: o.slice(), any: false } : { cards: [null, null], any: true }; });
      if (!st.opps.length) st.opps.push({ cards: [null, null], any: true });
      st.at = nextEmpty('y0'); st.who = 0;
      if (run) run.dead = true;
      run = null;
    }
  };
})(window.PC = window.PC || {});
