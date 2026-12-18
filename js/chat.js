/* Chat in friends' rooms: the box, the message list and the bubbles over the seats.
   The box is one <section id="chat"> beside #app, built once. render() replaces everything inside #app on
   every table message, which would empty a box in it and, on an iPhone, drop the keyboard (iOS opens it only
   from a tap, so a later focus() does not bring it back). Only the list and the typing line are rewritten.
   friends.js owns the room: it calls begin() and end() around a connection, receive() with what the dealer
   sends, bubbleOf() for each seat, and sync() (through render) so the box follows the screen. */
(function (PC) {
  'use strict';
  var kit = PC.ui.kit, esc = kit.esc, H = PC.chibi, app = document.getElementById('app');

  var THINK_FOR = 6000;   /* a bubble clears this long after the last typing signal */
  var SPEAK_FOR = 5000;   /* a message shows as a speech bubble this long */
  var RESEND_AFTER = 3000; /* typing is announced again at most this often while the text changes */
  var IDLE_AFTER = 5000;  /* no keystroke for this long ends typing */
  var KEEP = PC.room.CHAT_KEEP;
  var WIDE = 861;
  var ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4V5a1 1 0 0 1 1-1z" fill="currentColor"/></svg>';

  var room = null;        /* {send(message), me() -> {seat, name}} while a room is joined */
  var log = [], typing = {}, saying = {}, unread = 0, open = false, history = true, tellsOn = false;
  var lastSaid = '', sentAt = 0, idle = null, expiry = null, box = null;

  /* ---------- state from the dealer ---------- */

  function begin(link) {
    end();
    room = link;
    ensureBox();
  }
  function end() {
    stopTyping(true);
    room = null;
    log = []; typing = {}; saying = {}; unread = 0; open = false; history = true;
    clearTimeout(expiry);
    sync();
  }

  function keyOf(seat, name) { return seat >= 0 ? 's' + seat : 'n' + name; }

  function receive(m) {
    if (!room) return;
    var now = Date.now();
    if (m.t === 'typing') {
      var key = keyOf(m.seat, m.name);
      if (!m.on) delete typing[key];
      else if (typing[key]) typing[key].until = now + THINK_FOR;
      else typing[key] = { seat: m.seat, name: m.name, since: now, until: now + THINK_FOR };
    } else if (m.t === 'chat') {
      /* the first list after a connection is what was said since this person came: it is read, not spoken */
      var live = !history;
      history = false;
      var me = room.me();
      (m.list || []).forEach(function (e) {
        if (log.some(function (x) { return x.id === e.id; })) return;
        log.push(e);
        delete typing[keyOf(e.seat, e.name)];
        var mine = e.seat >= 0 ? e.seat === me.seat : e.name === me.name;
        if (live && e.seat >= 0) saying[e.seat] = { id: e.id, text: e.text, since: now, until: now + SPEAK_FOR };
        if (!mine && !visible()) unread++;
      });
      log.sort(function (a, b) { return a.id - b.id; });
      if (log.length > KEEP) log.splice(0, log.length - KEEP);
    } else if (m.t === 'closed') {
      /* a dropped connection must never leave dots up; what was said meanwhile comes with the next hello */
      typing = {};
      history = true;
    } else if (m.t === 'error' && (m.code === 'slow-down' || m.code === 'no-chat')) {
      /* a refused message comes back to the box, as long as nothing new was typed meanwhile */
      if (m.code === 'slow-down' && box && lastSaid && !input().value) input().value = lastSaid;
      notice(m.message);
      return true;
    }
    schedule();
    return false;
  }

  /* the bubble over a seat for the table to draw, or null; own dots are never shown */
  function bubbleOf(seat, mine) {
    var now = Date.now(), say = saying[seat];
    if (say && say.until > now) return { kind: 'speech', key: 'say' + say.id, text: say.text, age: now - say.since };
    var t = typing[keyOf(seat)];
    if (t && t.until > now && !mine) return { kind: 'think', key: 'think' + seat + ':' + t.since, age: now - t.since };
    return null;
  }

  /* Draws again when the next bubble runs out. */
  function schedule() {
    clearTimeout(expiry);
    var now = Date.now(), next = Infinity;
    Object.keys(typing).forEach(function (k) { next = Math.min(next, typing[k].until); });
    Object.keys(saying).forEach(function (k) { next = Math.min(next, saying[k].until); });
    if (next < Infinity) {
      expiry = setTimeout(function () {
        var t = Date.now();
        Object.keys(typing).forEach(function (k) { if (typing[k].until <= t) delete typing[k]; });
        Object.keys(saying).forEach(function (k) { if (saying[k].until <= t) delete saying[k]; });
        schedule();
        if (room) room.redraw();
      }, Math.max(0, next - now) + 20);
    }
  }

  function typingNames() {
    var me = room && room.me(), now = Date.now();
    return Object.keys(typing).map(function (k) { return typing[k]; })
      .filter(function (t) { return t.until > now && (t.seat < 0 || t.seat !== me.seat); })
      .map(function (t) { return t.name; });
  }

  /* ---------- the box ---------- */

  function ensureBox() {
    if (box) return;
    box = document.createElement('section');
    box.id = 'chat';
    box.hidden = true;
    box.setAttribute('aria-label', 'Chat');
    box.innerHTML = '<header><h2>Chat</h2><button type="button" class="btn ghost small" data-chat="close" aria-label="Close chat">Close</button></header>' +
      '<ul class="lines" role="log" aria-live="polite" aria-label="Messages"></ul>' +
      '<p class="typingline" aria-live="polite"></p>' +
      '<form class="say" autocomplete="off"><input type="text" maxlength="200" enterkeyhint="send" autocomplete="off" autocapitalize="sentences" placeholder="Say something to the table" aria-label="Message">' +
      '<button class="btn small charge">Send</button></form>';
    app.parentNode.insertBefore(box, app.nextSibling);
    box.querySelector('form').addEventListener('submit', function (ev) { ev.preventDefault(); send(); });
    box.querySelector('input').addEventListener('input', typed);
    box.querySelector('[data-chat="close"]').addEventListener('click', close);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && mode() === 'sheet' && open) close();
    });
    window.addEventListener('resize', function () { sync(); });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', lift);
      window.visualViewport.addEventListener('scroll', lift);
    }
  }
  function input() { return box.querySelector('input'); }

  /* Keeps the box above the iPhone keyboard: the keyboard covers the layout viewport's bottom. */
  function lift() {
    var v = window.visualViewport;
    var gap = v ? Math.max(0, window.innerHeight - v.height - v.offsetTop) : 0;
    box.style.setProperty('--kb', Math.round(gap) + 'px');
    box.style.setProperty('--vh', Math.round(v ? v.height : window.innerHeight) + 'px');
  }

  function line(e) {
    return '<li><span class="face">' + H.svg(e.character, 22, e.name) + '</span><div><strong>' + esc(e.name) + '</strong> ' + esc(e.text) + '</div></li>';
  }
  function draw() {
    var ul = box.querySelector('.lines');
    /* by message ids: an avatar's markup differs on every call, so the HTML never matches the last draw */
    var key = log.map(function (e) { return e.id; }).join(',');
    if (ul.getAttribute('data-ids') !== key) {
      var stuck = ul.scrollHeight - ul.scrollTop - ul.clientHeight < 40 || !ul.getAttribute('data-ids');
      ul.innerHTML = log.map(line).join('');
      ul.setAttribute('data-ids', key);
      if (stuck) ul.scrollTop = ul.scrollHeight;
    }
    var who = typingNames();
    var text = who.length ? who.join(', ') + (who.length > 1 ? ' are' : ' is') + ' typing…' : '';
    var p = box.querySelector('.typingline');
    /* every table redraw and friend's signal lands here; a notice keeps the line until its time is up */
    if (Date.now() < noticeUntil) return;
    if (p.textContent !== text) p.textContent = text;
  }
  var noticeUntil = 0;
  function notice(text) {
    if (!box) return;
    box.querySelector('.typingline').textContent = text;
    noticeUntil = Date.now() + 3000;
    setTimeout(function () { if (Date.now() >= noticeUntil) draw(); }, 3010);
  }

  /* ---------- where it sits ---------- */

  /* 'lobby' open at the bottom; 'column' under the coach on a wide screen; 'sheet' behind the Chat button;
     '' where there is no room to talk in */
  function mode() {
    if (!room || kit.screen() !== 'room') return '';
    if (app.querySelector('.lobby')) return 'lobby';
    if (!app.querySelector('.play')) return '';
    return window.innerWidth >= WIDE && app.querySelector('aside.coach') ? 'column' : 'sheet';
  }
  function visible() { var m = mode(); return m === 'lobby' || m === 'column' || (m === 'sheet' && open); }

  function sync() {
    if (!box) return;
    var m = mode();
    if (m === 'sheet' && !open) m = '';
    if (m === 'sheet' || m === 'lobby' || m === 'column') {
      var shown = box.hidden;
      if (box.hidden || box.className !== m) { box.hidden = false; box.className = m; }
      if (visible()) unread = 0;
      draw();
      /* a list hidden with display:none loses its scroll position, so a box coming into view shows the newest line */
      if (shown) { var ul = box.querySelector('.lines'); ul.scrollTop = ul.scrollHeight; }
      var actions = app.querySelector('.actions');
      box.style.setProperty('--above', m === 'sheet' && actions ? actions.offsetHeight + 'px' : '0px');
      lift();
    } else {
      if (!box.hidden && document.activeElement === input()) input().blur();
      box.hidden = true;
      box.className = '';
      stopTyping(true);
    }
    var body = document.body.classList;
    body.toggle('chatlobby', m === 'lobby');
    body.toggle('chatcolumn', m === 'column');
    /* the room bar holds an empty button; its label and count are written here so they change without redrawing the bar */
    var button = app.querySelector('[data-do="chat"]');
    if (button) {
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
      button.setAttribute('aria-label', 'Chat' + (unread ? ', ' + unread + ' unread' : ''));
      var html = ICON + ' Chat' + (unread ? ' <b class="unread">' + unread + '</b>' : '');
      if (button.getAttribute('data-html') !== html) { button.innerHTML = html; button.setAttribute('data-html', html); }
    }
  }

  /* The tap that opens the sheet focuses the box inside the same event, which is what makes iOS show its keyboard. */
  function toggle() {
    open = !open;
    if (open) unread = 0;
    else stopTyping(true);
    kit.render();
    if (open) input().focus();
    else focusButton();
  }
  function close() { if (open) toggle(); }
  function focusButton() {
    var b = app.querySelector('[data-do="chat"]');
    if (b) b.focus({ preventScroll: true });
  }

  /* ---------- sending ---------- */

  function typed() {
    if (!room) return;
    var has = input().value.trim() !== '';
    if (!has) return stopTyping(true);
    var now = Date.now();
    if (!tellsOn || now - sentAt >= RESEND_AFTER) { room.send({ t: 'typing', on: true }); sentAt = now; tellsOn = true; }
    clearTimeout(idle);
    idle = setTimeout(function () { stopTyping(true); }, IDLE_AFTER);
  }
  function stopTyping(tell) {
    clearTimeout(idle);
    if (tellsOn && tell && room) room.send({ t: 'typing', on: false });
    tellsOn = false;
  }
  function send() {
    if (!room) return;
    var text = input().value.trim();
    if (!text) return;
    /* the words stay unless the connection took them */
    if (!room.send({ t: 'say', text: text })) return notice('Not connected. Your message was not sent.');
    lastSaid = text;
    input().value = '';
    stopTyping(true);
    input().focus();
  }

  PC.chat = {
    begin: begin, end: end, receive: receive, bubbleOf: bubbleOf, sync: sync, toggle: toggle
  };
})(window.PC = window.PC || {});
