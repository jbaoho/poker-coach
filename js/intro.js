/* The loading screen: a deck flies in from the right and shuffles right to left in a rainbow arc, then Home shows. */
(function (PC) {
  'use strict';
  /* A browser that cannot draw the cards goes straight to Home rather than sit behind a layer that stays empty. */
  if (!window.CanvasRenderingContext2D || !CanvasRenderingContext2D.prototype.roundRect) return;

  /* times in ms from the first frame */
  var N = 52, FLY = 450, THROW = 900, SLIDE = 260, RING_AFTER = 140, RING = 320, TITLE = 1800, HOME = 2900, STILL_HOME = 1600, FADE = 250;

  var app = document.getElementById('app');
  var layer = document.createElement('div');
  layer.className = 'intro';
  layer.innerHTML = '<button class="skip">Skip</button><canvas aria-hidden="true"></canvas>' +
    '<div class="title"><h1>Poker coach</h1><p>Play money only</p></div>';
  /* ahead of the app, so that Skip is the first control; Home stays out of reach until the layer leaves */
  document.body.insertBefore(layer, app);
  app.inert = true;

  var canvas = layer.querySelector('canvas'), g = canvas.getContext('2d'), title = layer.querySelector('.title');
  var still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var wide = window.matchMedia('(min-width: 900px)');

  var style = getComputedStyle(document.documentElement);
  function token(name) { return style.getPropertyValue(name).trim(); }

  /* seeded, so that every open plays the same shuffle */
  var rand = PC.cards.rng(7), cards = [], landsAt = 0;
  for (var i = 0; i < N; i++) {
    var card = { i: i, band: i % 3, t0: FLY + i * THROW / N, dur: 560 + rand() * 60, wobble: (rand() - 0.5) * 0.3 };
    cards.push(card);
    landsAt = Math.max(landsAt, card.t0 + card.dur);
  }
  var END = landsAt + RING_AFTER + RING; /* the last thing to move is the ring */

  /* a quintic ease-out, the shape of the stylesheet's --ease-out */
  function easeOut(x) { return 1 - Math.pow(1 - x, 5); }
  function clamp(x) { return Math.min(1, Math.max(0, x)); }

  var W, H, dpr, cw, ch, cx, baseY, rx, ry, red, black, faces;

  /* One picture per kind of card, with its glow, drawn once and then only copied. */
  var PAD = 18;
  function sprite(paint) {
    var c = document.createElement('canvas');
    c.width = (cw + PAD * 2) * dpr;
    c.height = (ch + PAD * 2) * dpr;
    var s = c.getContext('2d');
    s.scale(dpr, dpr);
    s.translate(PAD, PAD);
    s.shadowColor = s.fillStyle = token('--red');
    s.shadowBlur = 12;
    s.beginPath(); s.roundRect(-1, -1, cw + 2, ch + 2, 7); s.fill();
    s.shadowBlur = 0;
    s.beginPath(); s.roundRect(0, 0, cw, ch, 6);
    paint(s);
    return c;
  }

  function back(fill, lattice) {
    return sprite(function (s) {
      s.fillStyle = fill; s.fill();
      s.save(); s.clip();
      s.strokeStyle = lattice; s.lineWidth = 1;
      for (var d = -ch; d < cw + ch; d += 6) {
        s.beginPath(); s.moveTo(d, 0); s.lineTo(d + ch, ch); s.moveTo(d + ch, 0); s.lineTo(d, ch); s.stroke();
      }
      s.restore();
      s.strokeStyle = token('--brass-dim'); s.lineWidth = 1.5;
      s.beginPath(); s.roundRect(3, 3, cw - 6, ch - 6, 4); s.stroke();
    });
  }

  function face(rank, suit) {
    var C = PC.cards;
    return sprite(function (s) {
      s.fillStyle = token('--stock'); s.fill();
      s.fillStyle = token(suit === 1 || suit === 2 ? '--suit-red' : '--suit-ink');
      s.textBaseline = 'top';
      s.font = '800 ' + Math.round(ch * 0.26) + 'px ' + token('--display');
      s.fillText(rank, cw * 0.1, ch * 0.07);
      s.font = Math.round(ch * 0.17) + 'px ' + token('--body');
      s.fillText(C.symbols[suit], cw * 0.12, ch * 0.33);
      s.font = Math.round(ch * 0.36) + 'px ' + token('--body');
      s.textAlign = 'right'; s.textBaseline = 'bottom';
      s.fillText(C.symbols[suit], cw * 0.92, ch * 0.97);
    });
  }

  function layout() {
    W = layer.clientWidth;
    H = layer.clientHeight;
    var ratio = Math.min(2, window.devicePixelRatio || 1), width = wide.matches ? 70 : 52;
    canvas.width = W * ratio;
    canvas.height = H * ratio;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    cx = W / 2;
    baseY = H * 0.56;
    rx = W * (wide.matches ? 0.36 : 0.4);
    ry = H * 0.4;
    if (ratio === dpr && width === cw) return;
    dpr = ratio;
    cw = width;
    ch = Math.round(cw * 1.4);
    red = back(token('--back-red'), 'rgba(255,255,255,.22)');
    black = back(token('--ink2'), 'rgba(214,178,110,.3)');
    var suits = PC.cards.symbols;
    faces = [['A', '♠'], ['K', '♥'], ['Q', '♣'], ['J', '♦'], ['10', '♠'], ['9', '♥'], ['8', '♣'], ['7', '♦']].map(function (f) {
      return face(f[0], suits.indexOf(f[1]));
    });
  }

  function look(band, i) { return band === 0 ? red : band === 1 ? faces[i % faces.length] : black; }

  /* A place on the arc: angle 0 is its right end and pi its left. Bands share both ends and differ in height. */
  function place(band, angle, wobble) {
    var s = Math.sin(angle);
    return { x: cx + rx * Math.cos(angle), y: baseY - ry * (1 - 0.18 * band) * s, turn: ((Math.PI / 2 - angle) * 0.9 + wobble) * s };
  }

  function blit(picture, x, y, turn, alpha) {
    var w = picture.width / dpr, h = picture.height / dpr;
    g.save();
    g.globalAlpha = alpha;
    g.translate(x, y);
    g.rotate(turn);
    g.drawImage(picture, -w / 2, -h / 2, w, h);
    g.restore();
  }

  function pile(x, count, top) {
    if (count <= 0) return;
    var depth = Math.min(6, Math.ceil(count / 9));
    for (var j = 0; j < depth; j++) blit(red, x + j * 0.6, baseY - j * 1.2, 0, 1);
    blit(top, x + depth * 0.6, baseY - depth * 1.2, 0, 1);
  }

  /* a faint brass sunburst behind the cards */
  function rays(alpha) {
    var far = H * 1.2, half = far * Math.sin(0.03);
    g.clearRect(0, 0, W, H);
    g.save();
    g.globalAlpha = 0.06 * alpha;
    g.fillStyle = token('--brass');
    g.translate(cx, baseY);
    g.rotate(-Math.PI / 2 - Math.PI / 36);
    for (var r = 0; r < 18; r++) {
      g.rotate(Math.PI / 18);
      if (r % 2) { g.beginPath(); g.moveTo(0, 0); g.lineTo(-half, -far); g.lineTo(half, -far); g.fill(); }
    }
    g.restore();
  }

  function draw(t) {
    var sent = 0, landed = 0, top = red;
    rays(clamp(t / 400));
    cards.forEach(function (c) {
      if (t >= c.t0) sent++;
      if (t >= c.t0 + c.dur) { landed++; top = look(c.band, c.i); }
    });
    /* the deck flies in from past the right edge and waits at the right end of the arc */
    pile(cx + rx + (W * 0.5 + cw) * (1 - easeOut(clamp(t / FLY))), N - sent, red);
    /* landed cards pile up at the left end, and the pile slides to the middle once the last one is down */
    pile(cx - rx * (1 - easeOut(clamp((t - landsAt) / SLIDE))), landed, top);
    /* cards in flight, each with two fading copies behind it */
    cards.forEach(function (c) {
      var p = (t - c.t0) / c.dur;
      if (p <= 0 || p >= 1) return;
      for (var k = 2; k >= 0; k--) {
        var u = Math.max(0, p - k * 0.045), q = place(c.band, Math.PI * (0.5 - 0.5 * Math.cos(Math.PI * u)), c.wobble);
        blit(look(c.band, c.i), q.x, q.y, q.turn, k ? 0.2 / k : 1);
      }
    });
    var ring = (t - landsAt - RING_AFTER) / RING;
    if (ring > 0 && ring < 1) {
      g.save();
      g.globalAlpha = 0.6 * (1 - ring);
      g.strokeStyle = g.shadowColor = token('--red');
      g.lineWidth = 2;
      g.shadowBlur = 12;
      g.beginPath(); g.arc(cx, baseY, cw * (0.7 + ring * 1.3), 0, Math.PI * 2); g.stroke();
      g.restore();
    }
  }

  /* reduced motion: the rainbow held still over the squared deck */
  function drawStill() {
    rays(1);
    for (var band = 0; band < 3; band++) {
      for (var k = 0; k < 9; k++) {
        var q = place(band, Math.PI * (k + 1) / 10, 0);
        blit(look(band, k), q.x, q.y, q.turn, 1);
      }
    }
    pile(cx, N, red);
  }

  /* elapsed counts only the time the tab has been in view; from is the clock reading it is counted from */
  var elapsed = 0, from = 0, frameId = 0, timerId = 0, ready = false, leaving = false;

  function frame(now) {
    elapsed = Math.max(0, now - from);
    draw(Math.min(elapsed, END));
    if (elapsed > TITLE) title.classList.add('on');
    if (elapsed < END) frameId = requestAnimationFrame(frame);
    else { frameId = 0; holdThenLeave(); }
  }

  function holdThenLeave() {
    timerId = setTimeout(leave, Math.max(0, (still ? STILL_HOME : HOME) - elapsed));
  }

  function resume() {
    if (!ready || leaving || frameId || timerId || document.hidden) return;
    from = performance.now() - elapsed;
    if (still || elapsed >= END) holdThenLeave();
    else frameId = requestAnimationFrame(frame);
  }

  function halt() {
    /* while drawing, resume from the last frame drawn: a browser can stop frames before it says the tab is hidden */
    if (timerId) elapsed = performance.now() - from;
    cancelAnimationFrame(frameId);
    clearTimeout(timerId);
    frameId = timerId = 0;
  }

  function onVisibility() { if (document.hidden) halt(); else resume(); }

  function onResize() {
    if (!ready || leaving) return;
    layout();
    if (still) drawStill(); else draw(Math.min(elapsed, END));
  }

  function leave() {
    if (leaving) return;
    leaving = true;
    halt();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('resize', onResize);
    layer.classList.add('out'); /* it keeps catching presses until it has gone, so none reaches Home early */
    /* Home's card trick has been playing unseen since the page drew, so it starts over as Home comes into view */
    var trick = app.querySelector('.trick');
    if (trick) trick.getAnimations({ subtree: true }).forEach(function (a) { a.currentTime = 0; });
    setTimeout(function () {
      layer.remove();
      /* the held-key listener outlives the layer and keeps this scope alive, so the pictures are let go here */
      canvas.width = canvas.height = 0;
      red = black = faces = null;
      app.inert = false;
      var play = app.querySelector('[data-do="play"]');
      if (play) play.focus({ preventScroll: true });
    }, FADE);
  }

  /* The key that skips must not also press Play: not at once, and not by repeating while it is still held. */
  function onKey(ev) {
    if ((ev.key !== 'Escape' && ev.key !== 'Enter' && ev.key !== ' ') || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (leaving && !ev.repeat) {
      if (!layer.isConnected) document.removeEventListener('keydown', onKey);
      return;
    }
    ev.preventDefault();
    leave();
  }

  layer.addEventListener('click', leave);
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('resize', onResize);

  function start() {
    if (ready || leaving) return;
    ready = true;
    layout();
    if (still) {
      drawStill();
      void title.offsetWidth; /* the title's hidden style has to apply before it can fade from it */
      title.classList.add('on');
    }
    resume();
  }

  /* A canvas does not wait for a font, so the card ranks are drawn once it has loaded; a slow load does not hold the shuffle. */
  if (document.fonts) document.fonts.load('800 24px "Big Shoulders Display"').then(start, start);
  setTimeout(start, 300);
})(window.PC);
