/* Play with friends: your character, hosting and joining a room by code, and the room's table. The
   dealer is on the room server; this draws what it sends (js/room.js). Only a room uses the network. */
(function (PC) {
  'use strict';
  var R = PC.room, H = PC.chibi, K = PC.coach, S = PC.settings, C = PC.cards, E = PC.evaluator, A = PC.alerts;
  var P = PC.copy;
  var kit = PC.ui.kit, esc = kit.esc, money = kit.money;
  var app = document.getElementById('app');
  /* a link sent from a page opened from a file has to lead somewhere a friend can reach */
  var PUBLIC_PAGE = 'https://jbaoho.github.io/poker-coach/';
  var MOST = 10;

  var code = ''; /* what has been typed on the Join screen */
  var joinError = '';
  var hostError = '';
  var choices = { seats: 6, clock: 45, hints: true, bots: false };
  var back = 'friends'; /* where the designer's Done returns */
  var at = null; /* the room this page is in */
  var ticking = null;
  var coachShown = S.loadRoomCoach(); /* this player's own choice, kept across hands and visits */

  /* ---------- you ---------- */
  function save(change) { S.saveCharacter(Object.assign(kit.me(), change)); }
  function myName() { return kit.me().name.trim(); }
  function face(spec, size, label) { return H.svg(spec, size, label); }

  function head(to, label, title, lede) {
    return '<button class="btn ghost small" data-do="go" data-arg="' + to + '">' + label + '</button><h1>' + title + '</h1>' +
      (lede ? '<p class="lede">' + lede + '</p>' : '');
  }

  kit.screens.friends = function () {
    var me = kit.me();
    return '<div class="page narrow">' + head('home', 'Home', 'Play with friends', 'Up to 10 seats. Play money only.') +
      '<div class="you">' + face(me, 120, 'Your character') + '<button class="btn small" data-do="design">Edit character</button></div>' +
      '<label class="field"><span>Your name</span><input type="text" id="myname" maxlength="12" autocomplete="nickname" placeholder="Player" value="' + esc(me.name) + '"></label>' +
      '<div class="stack"><button class="btn charge" data-do="go" data-arg="host">Host a room</button><button class="btn" data-do="go" data-arg="join">Join with a code</button></div></div>';
  };

  /* ---------- designer ---------- */
  var NAMED = [['hair', 'Hair'], ['eyes', 'Eyes'], ['mouth', 'Mouth'], ['outfit', 'Outfit'], ['extra', 'Extra']];
  var SWATCHES = [['skin', 'Skin'], ['hairColor', 'Hair colour'], ['outfitColor', 'Outfit colour'], ['back', 'Background']];

  kit.screens.designer = function () {
    var me = kit.me();
    return '<div class="page narrow designer"><button class="btn ghost small" data-do="done">Done</button><h1>Your character</h1>' +
      '<div class="you">' + face(me, 150, 'Your character') + '</div>' +
      NAMED.map(function (x) {
        var part = x[0];
        return '<div class="stepper"><span>' + x[1] + '</span><button class="btn small" data-do="part" data-arg="' + part + ':-1" aria-label="Previous ' + x[1].toLowerCase() + '">‹</button>' +
          '<strong aria-live="polite">' + H.PARTS[part][me[part]] + '</strong><button class="btn small" data-do="part" data-arg="' + part + ':1" aria-label="Next ' + x[1].toLowerCase() + '">›</button></div>';
      }).join('') +
      SWATCHES.map(function (x) {
        var part = x[0];
        return '<fieldset class="swatches"><legend>' + x[1] + '</legend>' + H.COLORS[part].map(function (color, i) {
          return '<button style="--c:' + color + '" data-do="color" data-arg="' + part + ':' + i + '" aria-label="' + x[1] + ' ' + (i + 1) + '" aria-pressed="' + (me[part] === i) + '"></button>';
        }).join('') + '</fieldset>';
      }).join('') +
      '<div class="pair"><button class="btn" data-do="random">Random</button><button class="btn charge" data-do="done">Done</button></div></div>';
  };

  /* the pressed button is drawn anew, so focus goes back to it */
  function redraw() {
    var el = document.activeElement, act = el && el.getAttribute('data-do'), arg = el && el.getAttribute('data-arg');
    kit.render();
    if (act) {
      var again = app.querySelector('[data-do="' + act + '"]' + (arg === null ? '' : '[data-arg="' + arg + '"]'));
      if (again) again.focus({ preventScroll: true });
    }
  }

  /* ---------- hosting and joining ---------- */
  function roomSettings() {
    var s = kit.settings();
    return { seats: choices.seats, clock: choices.clock, hints: choices.hints, bots: choices.bots, buyIn: s.buyIn, smallBlind: s.smallBlind, bigBlind: s.bigBlind, unit: S.unit(s) };
  }
  function options(key, list) {
    return '<select id="room-' + key + '" data-room="' + key + '">' + list.map(function (o) {
      return '<option value="' + o[0] + '"' + (String(choices[key]) === String(o[0]) ? ' selected' : '') + '>' + o[1] + '</option>';
    }).join('') + '</select>';
  }
  kit.screens.host = function () {
    var s = kit.settings();
    var seats = [];
    for (var n = 2; n <= MOST; n++) seats.push([n, n]);
    return '<div class="page narrow">' + head('friends', 'Back', 'Host a room', 'These are fixed once the room is made.') +
      '<label class="field"><span>Seats</span>' + options('seats', seats) + '</label>' +
      '<label class="field"><span>Turn clock</span>' + options('clock', [[30, '30 seconds'], [45, '45 seconds'], [60, '60 seconds'], [0, 'No clock']]) + '</label>' +
      '<label class="field"><span>Coach hints</span>' + options('hints', [[true, 'On: anyone may ask'], [false, 'Off for everyone']]) + '</label>' +
      '<label class="field"><span>Empty seats</span>' + options('bots', [[false, 'Stay open'], [true, 'Filled by bots']]) + '</label>' +
      '<p class="mute fine">Buy-in ' + money(s.buyIn) + ', blinds ' + money(s.smallBlind) + ' / ' + money(s.bigBlind) + ', from Settings.</p>' +
      '<p class="error" role="alert">' + esc(R.cleanSettings(roomSettings()) ? hostError : 'A room cannot be played with these money settings.') + '</p>' +
      '<div class="stack"><button class="btn charge" data-do="create">Create room</button></div></div>';
  };

  kit.screens.join = function () {
    var me = kit.me(), boxes = '';
    for (var i = 0; i < 6; i++) {
      boxes += '<input type="text" data-box="' + i + '" aria-label="Code character ' + (i + 1) + ' of 6" autocomplete="off" autocapitalize="characters" spellcheck="false" value="' + esc(code.charAt(i).trim()) + '">';
    }
    return '<div class="page narrow">' + head('friends', 'Back', 'Join a room', 'Type the code your host shared, or paste their link.') +
      '<div class="boxes">' + boxes + '</div>' +
      '<p class="error" id="joinerror" role="alert">' + esc(joinError) + '</p>' +
      '<div class="as">' + face(me, 44, 'Your character') + '<div><label for="myname">Joining as</label><input type="text" id="myname" maxlength="12" placeholder="Player" value="' + esc(me.name) + '"></div>' +
      '<button class="btn small" data-do="design">Edit character</button></div>' +
      '<div class="stack"><button class="btn charge" id="joinbtn" data-do="join"' + (R.isCode(code) ? '' : ' disabled') + '>Join</button></div></div>';
  };

  /* ---------- the room ---------- */
  /* Before a room connects, look for a newer copy of this app: rooms never run old code. A newer one
     reloads onto this screen with the code kept; with no connection no socket is opened. */
  var checking = false;
  function goOnline(screen, typed, then) {
    if (checking) return;
    checking = true;
    hostError = '';
    P.fresh().then(function (verdict) {
      checking = false;
      if (verdict === 'reload') return P.reloadInto({ screen: screen, code: typed });
      if (verdict === 'offline') {
        if (screen === 'host') hostError = P.OFFLINE;
        else { joinError = P.OFFLINE; code = typed; }
        return kit.go(screen);
      }
      then();
    });
  }
  function enter(wanted) {
    leave();
    var room = { table: null, faces: {}, hand: null, last: null, clockEnds: null, lost: '', notice: '' };
    at = room;
    var link = R.connect({
      code: wanted, name: myName() || 'Player', character: H.clean(kit.me()), create: wanted ? undefined : roomSettings(),
      on: function (m) { if (at === room) receive(room, m); }
    });
    room.link = link;
    /* chat is wired here so a message from before the table appears is still kept */
    PC.chat.begin({
      send: function (m) { return at === room && link.send(m); },
      redraw: function () { if (at === room) showBubbles(); },
      me: function () { return { seat: room.table ? room.table.you.seat : -1, name: myName() || 'Player' }; }
    });
    joinError = '';
    ticking = setInterval(tick, 250);
    kit.go('room');
  }
  function leave() {
    if (!at) return;
    /* a seat this page gave up is not remembered, so a later alert for it cannot walk back into it */
    if (S.loadSeat() === at.link.code) S.saveSeat('');
    at.link.send({ t: 'leave' });
    at.link.close();
    at = null;
    PC.chat.end();
    clearInterval(ticking);
    try { if (location.hash) history.replaceState(null, '', location.href.split('#')[0]); } catch (e) { /* a file page may refuse */ }
  }

  function show() { if (kit.screen() === 'room') redraw(); }

  /* A typing signal or a bubble running out changes only the seats' bubbles and the chat box. */
  function showBubbles() {
    if (kit.screen() !== 'room' || !at) return;
    if (at.table && at.table.started) {
      kit.setView(view(at));
      if (!kit.paintFelt()) return redraw();
    }
    PC.chat.sync();
  }

  function receive(room, m) {
    if (m.t === 'typing' || m.t === 'chat' || m.t === 'closed' || m.code === 'slow-down' || m.code === 'no-chat') {
      if (PC.chat.receive(m)) return;
    }
    if (m.t === 'typing') return showBubbles();
    if (m.t === 'chat') return show();
    if (m.t === 'table') seeTable(room, m);
    else if (m.t === 'check') {
      var record = room.hand && room.hand.no === m.hand ? room.hand : room.last;
      if (record && record.no === m.hand) record.check = m;
    } else if (m.t === 'closed') {
      room.lost = m.elsewhere ? 'This room is now open in another tab or window.' : 'Connection lost. Reconnecting…';
    } else if (m.t === 'error') {
      if (m.code === 'no-room' || m.code === 'room-full' || m.code === 'bad-hello' || m.code === 'bad-settings') {
        if (S.loadSeat() === room.link.code) S.saveSeat('');
        code = room.link.code;
        leave();
        joinError = m.message;
        return kit.go('join');
      }
      if (m.code === 'removed') { S.saveSeat(''); room.lost = m.message; room.gone = true; }
      else if (m.code !== 'bad-action') room.notice = m.message;
    }
    show();
  }

  /* A seat is remembered by room code, so a tapped alert opens the room at the seat this browser holds. In a
     later no-clock room, an alert subscription this browser already holds is sent again with no prompt. */
  function rememberSeat(room, m) {
    if (m.you.seat < 0) return;
    if (S.loadSeat() !== room.link.code) S.saveSeat(room.link.code);
    if (!document.hidden) A.seen(room.link.code);
    if (m.settings.clock || !m.push || m.you.alerts || room.resent || !S.loadAlerts()) return;
    room.resent = true;
    A.existing(m.push.key).then(function (sub) {
      if (sub && at === room) room.link.send({ t: 'alerts', sub: sub });
      else if (!sub) S.saveAlerts(false);
    });
  }

  function seeTable(room, m) {
    var h = m.hand;
    room.table = m;
    rememberSeat(room, m);
    if (!room.gone) room.lost = '';
    if (m.started) room.notice = '';
    if (!h) return;
    if (!room.hand || room.hand.no !== h.no) {
      if (room.hand && room.hand.over) room.last = room.hand;
      room.hand = { no: h.no, people: {}, moves: [], raiseTo: null, hint: null, turn: '', odds: null, check: null, over: false };
      if (kit.screen() === 'room') kit.playToTop();
    }
    var record = room.hand;
    /* who was dealt in, kept: a seat can change hands as soon as the hand is over */
    if (h.phase !== 'over' || !Object.keys(record.people).length) {
      h.seats.forEach(function (i) { if (m.seats[i]) record.people[i] = m.seats[i]; });
    }
    room.clockEnds = h.phase === 'play' && h.left !== null && h.left !== undefined ? Date.now() + h.left : null;
    var turn = h.phase === 'play' ? h.log.length + ':' + h.toAct : '';
    if (turn !== record.turn) { record.turn = turn; record.raiseTo = null; record.hint = null; record.sent = false; }
    var earlier = record.shown;
    record.shown = JSON.stringify(h.shown || {});
    if (h.phase === 'over') {
      record.over = true;
      var drawn = view(room);
      record.final = drawn;
      if (!record.odds || earlier !== record.shown) {
        kit.countOdds(drawn.table, record, function () { if (at === room) show(); });
      }
    }
  }

  /* The room as the felt draws it: seats turned so that yours is first. */
  function view(room) {
    var m = room.table, h = m.hand, set = m.settings, record = room.hand;
    var dealt = h && h.players ? h : null, over = !dealt || h.phase === 'over';
    var mine = m.you.seat, order = [];
    for (var k = 0; k < m.seats.length; k++) {
      var s = (Math.max(mine, 0) + k) % m.seats.length;
      if (m.seats[s] || (dealt && h.seats.indexOf(s) >= 0)) order.push(s);
    }
    var cards = dealt && room.link.client.hands[h.no] && room.link.client.hands[h.no].mine;
    var players = order.map(function (s) {
      var inHand = !!dealt && h.seats.indexOf(s) >= 0;
      var who = (inHand && record.people[s]) || m.seats[s] || { name: 'Player', stack: 0 };
      var now = m.seats[s] && m.seats[s].name === who.name ? m.seats[s] : null;
      var p = { name: who.name, character: who.character, bot: who.bot, away: now && !now.online, seat: s };
      /* a seat that shows offline keeps no dots, whatever was last said about it */
      if (!who.bot) p.bubble = PC.chat.bubbleOf(s, s === mine);
      if (p.bubble && p.bubble.kind === 'think' && p.away) p.bubble = null;
      if (!inHand) {
        return Object.assign(p, {
          stack: who.stack, bet: 0, won: 0, hole: [], out: true, folded: false, allIn: false,
          waiting: who.stack <= 0 ? 'out of chips' : m.started ? 'joins next hand' : 'ready'
        });
      }
      var x = h.players[s];
      var hole = cards && cards.seat === s && s === mine ? cards.cards : (h.shown && h.shown[s]) || [null, null];
      return Object.assign(p, {
        stack: over && now ? now.stack : x.stack, bet: x.bet, folded: x.folded, allIn: x.allIn, won: x.won,
        startStack: x.stack, hole: hole, out: false
      });
    });
    var index = function (seat) { return order.indexOf(seat); };
    var table = {
      players: players, sb: set.smallBlind, bb: set.bigBlind, unit: set.unit, over: over,
      button: dealt ? index(h.button) : -1, sbSeat: dealt ? index(h.sb) : -1, bbSeat: dealt ? index(h.bb) : -1,
      board: dealt ? h.board : [], street: dealt ? h.street : 0, toAct: over ? -1 : index(h.toAct),
      log: dealt ? h.log.map(function (e) { return Object.assign({}, e, { seat: index(e.seat) }); }) : [],
      currentBet: dealt ? Math.max.apply(null, h.seats.map(function (s) { return h.players[s].bet; })) : 0,
      pot: function () { return dealt ? h.pot : 0; }, result: dealt && over ? { showdown: Object.keys(h.shown || {}).length > 1 } : null
    };
    return {
      room: true, table: table, record: record, odds: record && record.odds,
      note: h ? 'Deck fingerprint ' + h.fingerprint.slice(0, 12).replace(/(.{4})(?=.)/g, '$1 ') : '',
      clock: room.clockEnds === null ? null : clockText
    };
  }

  function clockText() {
    var left = Math.max(0, Math.ceil((at.clockEnds - Date.now()) / 1000));
    return Math.floor(left / 60) + ':' + ('0' + left % 60).slice(-2);
  }
  function tick() {
    var el = app.querySelector('.clock');
    if (el && at && at.clockEnds !== null) el.textContent = clockText();
  }

  /* ---------- hints ---------- */
  /* The advice for your turn, from your two cards, the board and the bets: what you can see yourself. */
  var FRIENDS = { friends: true };
  function advise(room) {
    var v = view(room), t = Object.assign(Object.create(PC.engine.Table.prototype), v.table);
    var legal = room.table.hand.legal;
    t.legal = function () { return legal; };
    t.pot = v.table.pot;
    return K.advise(t, 0, FRIENDS);
  }
  function myTurn(room) {
    var m = room.table, h = m && m.hand;
    return !!h && h.phase === 'play' && h.toAct === m.you.seat;
  }
  function act(type) {
    var room = at, h = room.table.hand, record = room.hand;
    if (!myTurn(room) || record.sent) return;
    var toCall = h.legal.toCall, to = record.raiseTo;
    if (type === 'call' && !toCall) type = 'check';
    if (room.table.settings.hints) {
      var advice = advise(room);
      var g = K.grade(advice, type);
      var what = type === 'raise' ? 'raise to ' + money(to) : type === 'call' ? 'call ' + money(toCall) : type;
      record.moves.push({ street: h.street, what: what, grade: g.grade, reason: g.reason });
    }
    record.sent = true;
    room.link.send({ t: 'act', hand: h.no, n: h.log.length, action: { type: type, to: type === 'raise' ? to : undefined } });
  }

  /* ---------- the room's panels ---------- */
  function settingsLine(set) {
    return 'Buy-in ' + money(set.buyIn) + ' · Blinds ' + money(set.smallBlind) + ' / ' + money(set.bigBlind) + ' · ' +
      (set.clock ? set.clock + ' s to act' : 'No turn clock') + ' · Coach hints ' + (set.hints ? 'on' : 'off') + (set.bots ? ' · Bots fill empty seats' : '');
  }
  function copyRow() {
    return '<div class="pair"><button class="btn" data-do="copy" data-arg="code">Copy code</button><button class="btn" data-do="copy" data-arg="link">Copy link</button></div>';
  }
  function seatList(m) {
    return '<ul class="roster">' + m.seats.map(function (seat, i) {
      if (!seat) return '<li class="open"><span class="hole-seat"></span><span>Open seat</span></li>';
      var status = [i === m.host ? 'host' : '', i === m.you.seat ? 'you' : '', seat.bot ? 'bot' : seat.online ? 'ready' : 'reconnecting…',
        seat.leaving ? 'leaving after this hand' : ''].filter(Boolean).join(', ');
      return '<li>' + face(seat.character, 36, seat.name) + '<strong>' + esc(seat.name) + '</strong><span class="status">' + status + '</span>' +
        (m.you.host && i !== m.you.seat && !seat.leaving ? '<button class="btn small" data-do="remove" data-arg="' + i + '" aria-label="Remove ' + esc(seat.name) + '">Remove</button>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function canStart(m) {
    var people = m.seats.filter(function (s) { return s && s.stack > 0; }).length;
    return people >= 2 || (m.settings.bots && people >= 1);
  }

  function lobbyHtml(room) {
    var m = room.table, taken = m.seats.filter(Boolean).length;
    return '<div class="page narrow lobby"><button class="btn ghost small" data-do="leave">Leave room</button>' +
      '<p class="mute center">Room code</p><h1 class="code">' + room.link.code + '</h1>' + copyRow() +
      '<p class="error" role="status">' + esc(room.lost || room.notice) + '</p>' +
      '<h2>Seats · ' + taken + ' of ' + m.seats.length + ' taken</h2>' + seatList(m) +
      '<p class="mute fine">' + settingsLine(m.settings) + '</p>' +
      '<div class="stack">' + (m.you.host
        ? '<button class="btn charge" data-do="start"' + (canStart(m) ? '' : ' disabled') + '>Start the game</button>' + (canStart(m) ? '' : '<p class="mute center">Waiting for a second player.</p>')
        : '<p class="mute center">Waiting for the host to start.</p>') + '</div></div>';
  }

  function barHtml(room) {
    var set = room.table.settings;
    /* on a wide screen a hidden coach is shown again from here; a phone has its own button below the table */
    var show = set.hints && !coachShown ? '<button class="btn ghost small showcoach" data-do="coachview">Show coach</button>' : '';
    var m = room.table, bell = !set.clock && A.available && m.you.seat >= 0
      ? '<button class="btn ghost small alerts" data-do="alerts" aria-pressed="' + !!m.you.alerts + '"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zm-2 15a2 2 0 0 0 4 0z" fill="currentColor"/></svg> Alerts ' + (m.you.alerts ? 'on' : 'off') + '</button>' : '';
    var unread = PC.chat.unread();
    var chat = '<button class="btn ghost small chatbtn" data-do="chat" aria-expanded="' + PC.chat.isOpen() + '" aria-label="Chat' + (unread ? ', ' + unread + ' unread' : '') + '">' +
      '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4V5a1 1 0 0 1 1-1z" fill="currentColor"/></svg> Chat' +
      (unread ? ' <b class="unread">' + unread + '</b>' : '') + '</button>';
    return '<div class="bar"><button class="btn ghost small" data-do="leave">Leave room</button><span class="mute blinds">Blinds <span class="num">' + money(set.smallBlind) + ' / ' + money(set.bigBlind) + '</span></span>' +
      '<span class="barend">' + show + bell + chat + '<button class="btn ghost small" data-do="roominfo">Room <span class="num">' + room.link.code + '</span></button></span></div>';
  }

  /* In a room with no clock, who the table is waiting for when they are away, and the host's way past them. */
  function awayLine(room) {
    var m = room.table, h = m.hand, seat = h && h.phase === 'play' && m.seats[h.toAct];
    if (m.settings.clock || !seat || seat.bot || !seat.away || h.toAct === m.you.seat) return '';
    return ' <span class="away">away' + (seat.alerted ? ', alert sent' : '') + '</span>' + (m.you.host
      ? ' <button class="btn small" data-do="skipturn">Play ' + esc(seat.name) + '\'s turn</button>' : '');
  }

  function actionsHtml(room, v) {
    var m = room.table, h = m.hand, t = v.table, mine = m.you.seat;
    var seat = m.seats[mine];
    function wide(html) { return '<div class="actions">' + html + '</div>'; }
    if (room.gone || !seat) return wide('<button class="btn charge wide" data-do="leave">Back</button>');
    var record = room.hand;
    if (h && h.phase === 'play' && h.seats.indexOf(mine) >= 0) {
      return kit.betBar({
        table: t, state: record, legal: myTurn(room) ? h.legal : null, blocked: record.sent,
        waiting: t.toAct >= 0 ? t.players[t.toAct].name : '', acts: 'r', aside: awayLine(room)
      });
    }
    if (h && h.phase === 'play' && awayLine(room)) return wide('<p class="mute center">Waiting for ' + esc(m.seats[h.toAct].name) + '…' + awayLine(room) + '</p>');
    if (h && h.phase !== 'over') return wide('<p class="mute center">' + (h.seats.indexOf(mine) >= 0 ? 'Shuffling…' : 'A hand is under way. You join at the next one.') + '</p>');
    var buttons = '';
    if (seat.stack <= 0) buttons += '<button class="btn charge wide" data-do="rebuy">Rebuy ' + money(m.settings.buyIn) + '</button>';
    if (h && record.people[mine] && h.seats.indexOf(mine) >= 0 && !(h.shown && h.shown[mine])) buttons += '<button class="btn wide" data-do="showcards">Show my cards</button>';
    return wide(buttons + '<p class="mute center">' + (canStart(m) ? 'The next hand starts in a few seconds.' : 'Waiting for a second player with chips.') + '</p>');
  }

  function reviewHtml(room, record) {
    var v = record.final, t = v.table, set = room.table.settings;
    var winners = t.players.filter(function (p) { return p.won; }).map(function (p) {
      var shown = t.result.showdown && !p.folded && p.hole[0] !== null ? ' with ' + E.name(E.evaluate(p.hole.concat(t.board))) : '';
      return p.name + ' takes ' + money(p.won) + shown;
    });
    var html = '<h2>Hand review</h2><p>' + esc(winners.join('; ')) + '.</p>';
    html += record.check
      ? '<p class="deckcheck ' + (record.check.ok ? 'good">' : 'bad">') + esc(record.check.text) + (record.check.ok ? '' : ': ' + esc(record.check.why)) + '</p>'
      : '';
    html += kit.oddsReview(t, record.odds);
    if (set.hints) {
      html += record.moves.map(function (x) {
        return '<div class="item"><div><span class="grade ' + x.grade + '">' + x.grade + '</span> <span class="mute">' + kit.verdicts[x.street] + ':</span> ' + esc(x.what) + '</div><div>' + kit.teach(x.reason) + '</div></div>';
      }).join('');
    }
    var shown = t.players.filter(function (p) { return !p.out && p.hole[0] !== null; });
    html += '<h3>Cards you may see</h3>' + shown.map(function (p) {
      return '<div class="item"><div class="had">' + p.hole.map(function (c) { return kit.cardHtml(c, 'mini'); }).join('') + '</div><div><strong>' + esc(p.name) + '</strong>' +
        (p.folded ? ', folded' : '') + (t.board.length ? ', ' + E.describe(p.hole, t.board) : '') + '</div></div>';
    }).join('');
    return html;
  }

  function panelHtml(room) {
    var m = room.table, h = m.hand, record = room.hand;
    var html = room.lost || room.notice ? '<p class="note" role="status">' + esc(room.lost || room.notice) + '</p>' : '';
    if (record && record.over && record.final) return html + reviewHtml(room, record);
    if (h && h.phase === 'play' && m.settings.hints && h.seats.indexOf(m.you.seat) >= 0) {
      html += '<h2>Coach</h2>';
      if (!myTurn(room)) html += '<p class="mute">Ask for a hint on your turn.</p>';
      else if (!record.hint) html += '<p>Your move. Ask if you want help; only you see it.</p><button class="btn small" data-do="rhint">Hint</button>';
      else html += '<p>' + kit.teach(record.hint) + '</p>';
    }
    else if (!m.settings.hints) html += '<p class="mute">Coach hints are off in this room. The hand review appears here when the hand ends.</p>';
    if (room.last && room.last.final) html += '<details class="lasthand"><summary>Last hand</summary>' + reviewHtml(room, room.last) + '</details>';
    return html;
  }

  kit.screens.room = function () {
    var room = at;
    if (!room || !room.table) {
      return '<div class="page narrow"><button class="btn ghost small" data-do="leave">Cancel</button><h1>Connecting…</h1>' +
        '<p class="lede" role="status">' + (room && room.lost ? 'Couldn\'t reach the room server yet. Still trying.' : 'Reaching the room.') + '</p></div>';
    }
    if (!room.table.started) return lobbyHtml(room);
    var v = view(room);
    kit.setView(v);
    /* The host's Coach hints decides whether this table has a coach; each player may still hide it for themselves. */
    if (room.table.settings.hints && !coachShown) {
      /* the table takes the room, and only a connection notice stays */
      var notice = room.lost || room.notice ? '<p class="note roomnote" role="status">' + esc(room.lost || room.notice) + '</p>' : '';
      return '<div class="play nocoach"><div class="tablecol">' + barHtml(room) + notice + '<div class="scroll">' + kit.feltHtml() + '</div>' + actionsHtml(room, v) + '</div>' +
        '<div class="coachoff"><button class="btn ghost small" data-do="coachview">Show coach</button></div></div>';
    }
    var panel = (room.table.settings.hints ? '<button class="btn ghost small hidecoach" data-do="coachview">Hide coach</button>' : '') + panelHtml(room);
    return '<div class="play"><div class="tablecol">' + barHtml(room) + '<div class="scroll">' + kit.feltHtml() + '</div>' + actionsHtml(room, v) + '</div>' +
      '<aside class="coach" aria-label="' + (room.table.settings.hints ? 'Coach' : 'Hand review') + '">' + panel + '</aside></div>';
  };

  /* ---------- what the buttons do ---------- */
  function copy(text, button) {
    function done(ok) { button.textContent = ok ? 'Copied' : text; }
    function byHand() {
      var box = document.createElement('textarea');
      box.value = text;
      document.body.appendChild(box);
      box.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { /* the text is shown instead */ }
      box.remove();
      done(ok);
    }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { done(true); }, byHand);
    else byHand();
  }

  Object.assign(kit.handlers, {
    design: function () { back = kit.screen(); kit.go('designer'); },
    done: function () { kit.go(back); },
    part: function (arg) {
      var parts = arg.split(':'), part = parts[0], n = H.PARTS[part].length, change = {};
      change[part] = (kit.me()[part] + Number(parts[1]) + n) % n;
      save(change);
      redraw();
    },
    color: function (arg) {
      var parts = arg.split(':'), change = {};
      change[parts[0]] = Number(parts[1]);
      save(change);
      redraw();
    },
    random: function () { save(H.random()); redraw(); },
    create: function () { if (R.cleanSettings(roomSettings())) goOnline('host', '', function () { enter(''); }); },
    join: function () { if (R.isCode(code)) goOnline('join', code, function () { enter(code); }); },
    leave: function () { kit.closePop(); S.saveSeat(''); leave(); kit.go('friends'); },
    skipturn: function () {
      var h = at.table.hand;
      if (h && h.phase === 'play') at.link.send({ t: 'skip', hand: h.no, n: h.log.length });
    },
    alerts: function () {
      var room = at, m = room.table;
      if (m.you.alerts) {
        room.link.send({ t: 'alerts', sub: null });
        S.saveAlerts(false);
        return A.turnOff();
      }
      /* started inside the tap: iOS shows its permission prompt only from one */
      A.turnOn(m.push && m.push.key).then(function (r) {
        if (at !== room) return;
        if (r.sub) { S.saveAlerts(true); room.link.send({ t: 'alerts', sub: r.sub }); }
        else kit.showPop('<h2>Turn alerts</h2><p>' + esc(r.note) + '</p><button class="btn small" data-do="close">Close</button>');
      });
    },
    chat: function () { PC.chat.toggle(); },
    start: function () { at.link.send({ t: 'start' }); },
    rebuy: function () { at.link.send({ t: 'rebuy' }); },
    showcards: function () { at.link.send({ t: 'show', hand: at.table.hand.no }); },
    remove: function (seat) { at.link.send({ t: 'remove', seat: Number(seat) }); kit.closePop(); },
    roominfo: function () {
      kit.showPop('<h2>Room <span class="code">' + at.link.code + '</span></h2>' + copyRow() + seatList(at.table) +
        '<p class="mute fine">' + settingsLine(at.table.settings) + '</p><button class="btn small" data-do="close">Close</button>');
    },
    copy: function (what) {
      var page = location.protocol === 'file:' ? PUBLIC_PAGE : location.href;
      var button = document.querySelector('[data-do="copy"][data-arg="' + what + '"]');
      copy(what === 'code' ? at.link.code : R.link(at.link.code, page), button);
    },
    rfold: function () { act('fold'); kit.render(); },
    rcall: function () { act('call'); kit.render(); },
    rraise: function () { act('raise'); kit.render(); },
    rhint: function () { at.hand.hint = advise(at).why; redraw(); },
    coachview: function () {
      var pressed = document.activeElement && document.activeElement.getAttribute('data-do') === 'coachview';
      coachShown = !coachShown;
      S.saveRoomCoach(coachShown);
      kit.render();
      /* focus moves to the button that turns it back, the one this screen width shows */
      var next = [].filter.call(app.querySelectorAll('[data-do="coachview"]'), function (b) { return b.offsetParent !== null; })[0];
      if (pressed && next) next.focus({ preventScroll: true });
    }
  });

  /* ---------- typing ---------- */
  function boxes() { return app.querySelectorAll('[data-box]'); }
  /* Puts what was typed or pasted, a code or a link, into the boxes from one of them on. */
  function type(from, text) {
    var link = /#room=([^&\s]*)/i.exec(text);
    if (link) { from = 0; text = link[1]; }
    var letters = text.toUpperCase().split('').filter(function (c) { return R.ALPHABET.indexOf(c) >= 0; });
    var all = boxes(), i = from;
    if (!letters.length) all[from].value = '';
    letters.forEach(function (c) { if (i < 6) all[i++].value = c; });
    code = [].map.call(all, function (b) { return b.value || ' '; }).join('').replace(/ +$/, '');
    if (letters.length) all[Math.min(i, 5)].focus();
    document.getElementById('joinbtn').disabled = !R.isCode(code);
    joinError = '';
    document.getElementById('joinerror').textContent = '';
  }
  document.addEventListener('input', function (ev) {
    var el = ev.target, box = el.getAttribute('data-box');
    if (box !== null) type(Number(box), el.value);
    else if (el.id === 'myname') save({ name: el.value });
  });
  document.addEventListener('paste', function (ev) {
    var box = ev.target.getAttribute('data-box');
    if (box === null) return;
    ev.preventDefault();
    type(Number(box), ev.clipboardData.getData('text'));
  });
  document.addEventListener('keydown', function (ev) {
    var box = ev.target.getAttribute && ev.target.getAttribute('data-box');
    if (box === null || box === undefined) return;
    if (ev.key === 'Enter') return kit.handlers.join();
    if (ev.key === 'Backspace' && !ev.target.value && Number(box) > 0) {
      ev.preventDefault();
      boxes()[box - 1].focus();
      type(box - 1, '');
    }
  });
  /* a box holds one character: typing over it replaces it */
  document.addEventListener('focusin', function (ev) { if (ev.target.getAttribute('data-box') !== null) ev.target.select(); });
  document.addEventListener('change', function (ev) {
    var key = ev.target.getAttribute('data-room');
    if (!key) return;
    var value = ev.target.value;
    choices[key] = key === 'hints' || key === 'bots' ? value === 'true' : Number(value);
  });

  /* a #room= link opens Join with the code filled in; for the room this browser last sat in, the table */
  function follow() {
    openRoom(R.codeFromHash(location.hash));
  }
  function openRoom(found) {
    if (!found) return;
    if (at && at.link.code === found) return kit.go('room');
    leave();
    code = found;
    joinError = '';
    try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) { /* a file page may refuse */ }
    kit.go('join');
    /* the link only fills in the code, but a newer copy is wanted before anyone joins */
    P.fresh().then(function (verdict) {
      if (verdict === 'reload') P.reloadInto({ screen: 'join', code: found });
      else if (verdict === 'offline') { joinError = P.OFFLINE; if (kit.screen() === 'join') kit.go('join'); }
      else if (S.loadSeat() === found && kit.screen() === 'join') enter(found);
    });
  }
  window.addEventListener('hashchange', follow);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && at && at.table && at.table.you.seat >= 0) A.seen(at.link.code);
  });
  /* a tapped alert reaches an open page through the worker */
  if (A.available) {
    navigator.serviceWorker.addEventListener('message', function (ev) {
      if (!ev.data || ev.data.t !== 'open-room' || !R.isCode(ev.data.code)) return;
      /* an alert for another room never takes a player out of the one they are in */
      if (at && at.link.code !== ev.data.code) return;
      openRoom(ev.data.code);
    });
  }
  follow();
  var resume = P.resumed();
  if (resume && resume.screen === 'host') kit.go('host');
  else if (resume && resume.screen === 'join' && R.isCode(resume.code)) {
    code = resume.code;
    kit.go('join');
    /* the copy was just refreshed, so the table can open now */
    if (S.loadSeat() === resume.code) enter(resume.code);
  }
})(window.PC = window.PC || {});
