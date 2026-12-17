/* End to end: the page's client code over real WebSockets to the room server in Cloudflare's local
   runtime. Run it when the rooms, the connection or the server change:

     node server/journey.mjs [words in a step's name]

   It starts and stops its own `wrangler dev` (set WRANGLER to use an installed one). */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { b64u, encrypt, join as concat, unb64u } from './push.js';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 8787;
const server = `ws://127.0.0.1:${port}`;
const CLOSE_AFTER_MS = 4000;
const pushPort = port + 100;

const page = { crypto, WebSocket, setTimeout, clearTimeout, setInterval, clearInterval };
page.window = page;
vm.createContext(page);
for (const name of ['cards', 'evaluator', 'engine', 'bots', 'deal', 'chibi', 'room']) {
  vm.runInContext(readFileSync(join(here, '..', 'js', name + '.js'), 'utf8'), page, { filename: name + '.js' });
}
const PC = page.PC;

const stored = mkdtempSync(join(tmpdir(), 'rooms-'));
let worker = null;
let serverLog = '';

async function startServer() {
  if (await fetch(`http://127.0.0.1:${port}/`).catch(() => null)) throw new Error(`port ${port} is in use: another server is running`);
  const [program, ...args] = process.env.WRANGLER ? [process.env.WRANGLER] : ['npx', '--yes', 'wrangler@4.173.1'];
  worker = spawn(program, [...args, 'dev', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', stored,
    '--var', `CLOSE_AFTER_MS:${CLOSE_AFTER_MS}`, '--var', `PUSH_HOSTS:127.0.0.1:${pushPort}`], { cwd: here, detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  worker.stdout.on('data', (d) => { serverLog += d; });
  worker.stderr.on('data', (d) => { serverLog += d; });
  await until(async () => (await fetch(`http://127.0.0.1:${port}/`).catch(() => null))?.status === 404, 'the server to listen', 60000);
}
async function stopServer() {
  if (!worker) return;
  const gone = new Promise((done) => worker.once('exit', done));
  process.kill(-worker.pid, 'SIGTERM');
  await gone;
  worker = null;
}

/* wrangler runs in its own process group, which outlives this script unless stopped with it */
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => {
    if (worker) process.kill(-worker.pid, 'SIGTERM');
    process.exit(1);
  });
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(test, what, ms = 15000) {
  const end = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > end) throw new Error('timed out waiting for ' + what);
    await pause(25);
  }
}
function same(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

/* A stand-in push service on this machine: it records each POST and answers 410 for paths ending in /gone. */
const posts = [];
const pushService = createServer((request, response) => {
  const chunks = [];
  request.on('data', (c) => chunks.push(c));
  request.on('end', () => {
    posts.push({ path: request.url, headers: request.headers, body: new Uint8Array(Buffer.concat(chunks)) });
    response.statusCode = request.url.endsWith('/gone') ? 410 : 201;
    response.end();
  });
});
const text = new TextDecoder();
const subtle = crypto.subtle;
const ecdh = { name: 'ECDH', namedCurve: 'P-256' };

/* A browser's end of a push subscription: its own key pair and auth secret, and the endpoint it was given. */
async function subscription(path) {
  const pair = await subtle.generateKey(ecdh, true, ['deriveBits']);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const pub = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  return { pair, auth, pub, endpoint: `http://127.0.0.1:${pushPort}${path}`, send: { endpoint: `http://127.0.0.1:${pushPort}${path}`, p256dh: b64u(pub), auth: b64u(auth) } };
}
async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}
/* What a browser does with a push body (RFC 8291 section 3.4): the message, or a throw when it does not open. */
async function decrypt(body, sub) {
  const salt = body.slice(0, 16), idLength = body[20], asPublic = body.slice(21, 21 + idLength), sealed = body.slice(21 + idLength);
  const theirs = await subtle.importKey('raw', asPublic, ecdh, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: theirs }, sub.pair.privateKey, 256));
  const te = new TextEncoder();
  const ikm = await hkdf(sub.auth, shared, concat(te.encode('WebPush: info\0'), sub.pub, asPublic), 32);
  const key = await subtle.importKey('raw', await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12) }, key, sealed));
  let end = plain.length;
  while (plain[end - 1] === 0) end--;
  if (plain[end - 1] !== 2) throw new Error('the last record is not marked as the last');
  return JSON.parse(text.decode(plain.slice(0, end - 1)));
}
/* The VAPID header's token, verified with the key the room told the page about. */
async function checkVapid(post, publicKey, origin) {
  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(post.headers.authorization) || [];
  same(key, publicKey, 'the key named beside the token');
  const [head, claims, signature] = token.split('.');
  const verifying = await subtle.importKey('raw', unb64u(publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifying, unb64u(signature), new TextEncoder().encode(head + '.' + claims));
  same(valid, true, 'the token verifies with the room\'s public key');
  const c = JSON.parse(text.decode(unb64u(claims)));
  same([JSON.parse(text.decode(unb64u(head))), c.aud, c.sub], [{ typ: 'JWT', alg: 'ES256' }, origin, 'https://jbaoho.github.io/poker-coach/'], 'token header, audience and sender');
  const left = c.exp - Date.now() / 1000;
  if (left < 11 * 3600 || left > 12 * 3600 + 60) throw new Error('the token expires in ' + left + ' s, not about 12 hours');
}

const everyone = [];
let made = 0;
/* A player at a room. `play` picks a move whenever it is their turn; without it they sit still. */
function enter(options) {
  const p = { id: (++made).toString(16).padStart(32, '0'), got: [], events: [], play: null, moved: '', ...options };
  p.open = () => {
    p.room = PC.room.connect({
      server, id: p.id, code: p.code, name: p.name || 'P' + made, create: p.create,
      on: (m) => {
        p.events.push(m);
        if (m.t !== 'closed' && m.t !== 'check') p.got.push(m);
        if (m.t === 'table') { p.table = m; p.maybeMove(); }
      }
    });
    p.code = p.room.code;
    return p;
  };
  p.maybeMove = () => {
    const h = p.table?.hand;
    if (!p.play || !h || h.phase !== 'play' || h.toAct !== p.table.you.seat) return;
    const turn = h.no + ':' + h.log.length;
    if (p.moved === turn) return;
    p.moved = turn;
    p.room.send({ t: 'act', hand: h.no, n: h.log.length, action: p.play(h.legal) });
  };
  everyone.push(p);
  return p.open();
}
const call = (legal) => ({ type: legal.canCheck ? 'check' : 'call' });
const jam = (legal) => (legal.canRaise ? { type: 'raise', to: legal.maxTo } : call(legal));
const SETTINGS = { seats: 6, buyIn: 1000, smallBlind: 5, bigBlind: 10, unit: 5 };
const cardsFor = (p, hand) => p.got.filter((m) => m.t === 'cards' && m.hand === hand).map((m) => m.cards);
const checks = (p) => p.events.filter((e) => e.t === 'check');
const over = (p, no) => p.table?.hand?.no === no && p.table.hand.phase === 'over';
const errors = (p) => p.got.filter((m) => m.t === 'error').map((m) => m.code);

async function host(create, code) {
  const p = enter({ create: { ...SETTINGS, ...create }, code });
  await until(() => p.table, 'the room to open');
  return p;
}
async function friend(room, extra) {
  const p = enter({ code: room.code, ...extra });
  await until(() => p.table || errors(p).length, 'the join to be answered');
  return p;
}

const steps = [];
function step(name, fn) {
  if (name.includes(process.argv[2] || '')) steps.push({ name, fn });
}

step('ten players play 20 hands; each sees only their own cards and the deck checks out', async () => {
  const first = await host({ seats: 10, hints: false });
  const players = [first];
  for (let n = 1; n < 10; n++) players.push(await friend(first));
  same(players.map((p) => p.table.you.seat), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 'seats');
  same(errors(await friend(first)), ['room-full'], 'the eleventh player');
  const dealtTo = [];
  for (let hand = 1; hand <= 20; hand++) {
    players.forEach((p) => {
      p.play = hand % 4 === 0 ? jam : call;
      if (p.table.seats[p.table.you.seat].stack === 0) p.room.send({ t: 'rebuy' });
    });
    /* one folds in the last hand, so there is a sealed hand to show afterwards */
    if (hand === 20) players[1].play = () => ({ type: 'fold' });
    await pause(50);
    first.room.send({ t: 'start' });
    await until(() => players.every((p) => over(p, hand) && checks(p).some((c) => c.hand === hand)), 'hand ' + hand);
    const seats = first.table.hand.seats;
    dealtTo.push(seats.length);
    const dealt = players.map((p) => cardsFor(p, hand));
    same(dealt.map((c) => c.length), players.map((_, n) => (seats.includes(n) ? 1 : 0)), 'one cards message each');
    const all = dealt.flat(2);
    same(new Set(all).size, all.length, 'no card dealt to two players');
    /* at a showdown, the cards shown are the ones their owner was dealt */
    for (const [seat, shown] of Object.entries(first.table.hand.shown)) same(shown, dealt[seat][0], 'shown cards of seat ' + seat);
  }
  for (const p of players) {
    same(checks(p).filter((c) => c.ok).length, 20, 'deck checks that matched');
    for (const m of p.got) {
      const text = JSON.stringify(m);
      for (const q of players) if (q !== p && text.includes(q.id)) throw new Error('a player was told another\'s browser id');
      if (m.t === 'table' && m.hand) {
        if (/"(hole|deck|secret)"/.test(text)) throw new Error('a table message holds hidden data');
        if (m.hand.phase !== 'over' && m.hand.shown && Object.keys(m.hand.shown).length) throw new Error('cards shown early');
      }
    }
  }
  const seen = first.room.client.hands[20];
  const changed = { ...seen, mine: { ...seen.mine, cards: [(seen.mine.cards[0] + 1) % 52, seen.mine.cards[1]] } };
  same([PC.deal.verify(seen), PC.deal.verify(changed)], ['', 'the cards are not the ones that were sealed'], 'the last deal, then with one card changed');
  const folder = players[1];
  same(folder.table.you.seat in first.table.hand.shown, false, 'the folded hand before it is shown');
  folder.room.send({ t: 'show', hand: 20 });
  await until(() => players.every((p) => folder.table.you.seat in p.table.hand.shown && checks(p).length === 21), 'the shown cards');
  same(players.map((p) => checks(p)[20].ok), players.map(() => true), 'deck checks of the shown cards');
  same(first.table.hand.shown[folder.table.you.seat], cardsFor(folder, 20)[0], 'the cards shown');
  players.forEach((p) => p.room.close());
  return `20 hands, ${dealtTo.reduce((a, b) => a + b, 0)} dealt hands, ${players.reduce((a, p) => a + checks(p).filter((c) => c.ok).length, 0)} matching deck checks; eleventh player refused; changed card did not match; a hand shown afterwards reached everyone`;
});

step('the host\'s hints, clock and bot choices reach whoever joins', async () => {
  const out = [];
  for (const choice of [{ hints: false, clock: 0 }, { hints: true, clock: 60 }, {}]) {
    const first = await host(choice);
    const guest = await friend(first);
    out.push([guest.table.settings.hints, guest.table.settings.clock]);
    first.room.close();
    guest.room.close();
  }
  same(out, [[false, 0], [true, 60], [true, 45]], 'hints and clock seen by the guest');
  const lonely = await host({ seats: 3 });
  lonely.room.send({ t: 'start' });
  await until(() => errors(lonely).length, 'the refusal');
  same(errors(lonely), ['need-two'], 'starting alone without bots');
  lonely.room.close();
  const withBots = await host({ seats: 3, bots: true });
  withBots.play = call;
  withBots.room.send({ t: 'start' });
  await until(() => over(withBots, 1), 'a hand against bots', 30000);
  same(withBots.table.seats.map((s) => s.bot), [false, true, true], 'bots in the empty seats');
  withBots.room.close();
  return 'guests saw ' + JSON.stringify(out) + '; alone without bots refused; with bots a hand completed';
});

step('with a clock, a dropped player is folded, then returns to the same seat and cards', async () => {
  const first = await host({ clock: 30 });
  const players = [first, await friend(first), await friend(first)];
  first.room.send({ t: 'start' });
  await until(() => players.every((p) => cardsFor(p, 1).length), 'the deal');
  const away = players.find((p) => p.table.you.seat === first.table.hand.toAct);
  const seat = away.table.you.seat, mine = cardsFor(away, 1)[0], watcher = players.find((p) => p !== away);
  const dropped = Date.now();
  away.room.close();
  await until(() => watcher.table.hand.log.length === 1, 'the absent player to be folded');
  const waited = Date.now() - dropped;
  same([watcher.table.hand.log[0].seat, watcher.table.hand.log[0].type, watcher.table.seats[seat].online], [seat, 'fold', false], 'the move made for them');
  away.got = [];
  away.table = null;
  away.open();
  await until(() => cardsFor(away, 1).length, 'the cards again');
  same([away.table.you.seat, cardsFor(away, 1)[0], away.table.seats.filter(Boolean).length], [seat, mine, 3], 'seat, cards, players');
  players.forEach((p) => p.room.close());
  return `folded ${(waited / 1000).toFixed(1)} s after the socket closed; same seat and cards on return`;
});

step('opening the room again on a second connection moves the seat there and it stays', async () => {
  const first = await host({});
  const guest = await friend(first);
  const again = enter({ id: guest.id, code: first.code });
  await until(() => again.table && guest.events.some((e) => e.t === 'closed'), 'the seat to move');
  await pause(3000); /* longer than the first reconnect delay */
  same([guest.events.filter((e) => e.t === 'closed').map((e) => e.elsewhere), again.events.filter((e) => e.t === 'closed').length, again.table.you.seat, first.table.seats[1].online],
    [[true], 0, 1, true], 'the old connection stays closed');
  [first, guest, again].forEach((p) => p.room.close());
  return 'the earlier connection closed once and did not reconnect; the new one holds seat 1';
});

step('a 30-second clock that runs out folds the player who owes a call', async () => {
  const first = await host({ clock: 30 });
  const second = await friend(first);
  first.room.send({ t: 'start' });
  await until(() => first.table.hand?.phase === 'play', 'the deal');
  const start = Date.now(), left = first.table.hand.left;
  await until(() => over(first, 1), 'the clock', 40000);
  const waited = Date.now() - start;
  same(first.table.hand.log.map((e) => e.type), ['fold'], 'the move made for them');
  if (waited < 29000 || waited > 33000) throw new Error('the clock ran ' + waited + ' ms');
  first.room.close();
  second.room.close();
  return `${left} ms announced, folded after ${(waited / 1000).toFixed(1)} s`;
});

step('the hand survives an idle spell and a server restart', async () => {
  const first = await host({ clock: 0 });
  const players = [first, await friend(first)];
  first.room.send({ t: 'start' });
  await until(() => players.every((p) => cardsFor(p, 1).length), 'the deal');
  const dealt = players.map((p) => cardsFor(p, 1)[0]), fingerprint = first.table.hand.fingerprint, signingKey = first.table.push.key;
  await pause(15000); /* past the runtime's 10 seconds before an idle object may be evicted */
  const actor = () => players.find((p) => p.table.you.seat === p.table.hand.toAct);
  actor().play = call;
  actor().maybeMove();
  await until(() => first.table.hand.log.length === 1, 'a move after the idle spell');
  players.forEach((p) => { p.play = null; p.got = []; });
  await stopServer();
  await startServer();
  await until(() => players.every((p) => cardsFor(p, 1).length), 'both to reconnect', 30000);
  same([players.map((p) => cardsFor(p, 1)[0]), first.table.hand.fingerprint, first.table.hand.log.length], [dealt, fingerprint, 1], 'the hand after the restart');
  players.forEach((p) => { p.play = call; p.maybeMove(); });
  await until(() => players.every((p) => over(p, 1) && checks(p).length), 'the hand to finish', 30000);
  same(players.map((p) => checks(p).pop().text), ['Deck check: matches', 'Deck check: matches'], 'deck checks');
  same([typeof signingKey, first.table.push.key], ['string', signingKey], 'the alerts\' signing key after the restart');
  players.forEach((p) => p.room.close());
  return 'same cards, fingerprint, signing key and move log after 15 s idle and a restart; the hand finished and checked';
});

step('an empty room, with or without a clock, is closed and keeps nothing', async () => {
  const codes = [];
  for (const choice of [{}, { clock: 0 }]) {
    const first = await host(choice);
    codes.push(first.code);
    first.room.close();
  }
  await pause(CLOSE_AFTER_MS + 2000);
  for (const code of codes) same(errors(await friend({ code })), ['no-room'], 'joining the closed room ' + code);
  return `codes ${codes.join(' and ')} answered "no room" after the ${CLOSE_AFTER_MS / 1000} s close delay (24 hours and 30 minutes without the test variable)`;
});

step('push encryption reproduces the worked example in RFC 8291', async () => {
  /* typed from RFC 8291, Appendix A */
  const message = await encrypt(unb64u('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24'), {
    p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg'
  }, {
    asPublic: unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'),
    asPrivate: unb64u('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw')
  });
  /* the RFC prints the header and the ciphertext separately; 86 header bytes do not end on a base64 boundary */
  const expected = concat(unb64u('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'),
    unb64u('8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ'));
  same(b64u(message), b64u(expected), 'the whole message');
  return `${message.length} bytes, identical to the RFC's`;
});

step('a no-clock room waits for an away player and sends one alert that opens with the subscription\'s key', async () => {
  const first = await host({ clock: 0 });
  const guest = await friend(first);
  const sub = await subscription('/ok');
  posts.length = 0;
  guest.room.send({ t: 'alerts', sub: sub.send });
  await until(() => guest.table.you.alerts, 'the subscription to be kept');
  const told = JSON.stringify(guest.got) + JSON.stringify(first.got);
  if (told.includes(sub.endpoint) || told.includes(sub.send.auth)) throw new Error('a subscription was sent back to a page');
  guest.room.send({ t: 'looking', looking: false });
  first.play = call;
  first.room.send({ t: 'start' });
  await until(() => posts.length >= 1, 'the alert', 20000);
  const [post] = posts;
  const code = first.code;
  same([post.headers['content-encoding'], post.headers.urgency, post.headers.topic, post.headers.ttl], ['aes128gcm', 'high', code, String(CLOSE_AFTER_MS / 1000)], 'headers');
  const message = await decrypt(post.body, sub);
  same([message.title, message.code], ['Your turn in room ' + code, code], 'title and room');
  if (!/^(New hand · you're (first to act|in the (big|small) blind)|\w+ (called|checked|bet \$[\d,.]+|raised to \$[\d,.]+) · pot \$[\d,.]+)$/.test(message.body)) throw new Error('unexpected text: ' + message.body);
  if (JSON.stringify(message).match(/\b[2-9TJQKA][shdc]\b/)) throw new Error('the alert names a card');
  await checkVapid(post, first.table.push.key, `http://127.0.0.1:${pushPort}`);
  const hand = first.table.hand, moves = hand.log.length;
  for (let n = 0; n < 3; n++) guest.room.send({ t: 'looking', looking: false });
  guest.room.send({ t: 'skip', hand: hand.no, n: moves });
  await pause(6500); /* longer than the 5 seconds a clock room waits */
  same([posts.length, first.table.hand.log.length, errors(guest), first.table.seats[1].alerted, first.table.seats[1].away], [1, moves, ['not-host'], true, true], 'one alert, nobody played their turn, the guest\'s skip refused');
  first.room.send({ t: 'skip', hand: hand.no, n: moves });
  await until(() => first.table.hand.log.length === moves + 1, 'the host to play their turn');
  same(first.table.hand.log[moves].seat, 1, 'the move was the guest\'s');
  return `one alert (${message.body}); the table waited 6.5 s; the host's skip moved ${first.table.hand.log[moves].type} for the guest; a guest's skip was refused`;
});

step('a player who is connected and looking gets no alert', async () => {
  const first = await host({ clock: 0 });
  const guest = await friend(first);
  posts.length = 0;
  guest.room.send({ t: 'alerts', sub: (await subscription('/ok')).send });
  await until(() => guest.table.you.alerts, 'the subscription to be kept');
  first.play = guest.play = call;
  first.room.send({ t: 'start' });
  await until(() => over(first, 1), 'the hand');
  await pause(1500);
  same(posts.length, 0, 'alerts for a player who was looking');
  return 'a whole hand with the guest connected and looking: no POST';
});

step('a 410 from the push service deletes the subscription and no second alert follows', async () => {
  const first = await host({ clock: 0 });
  const guest = await friend(first);
  posts.length = 0;
  guest.room.send({ t: 'alerts', sub: (await subscription('/gone')).send });
  await until(() => guest.table.you.alerts, 'the subscription to be kept');
  guest.room.send({ t: 'looking', looking: false });
  first.play = call;
  first.room.send({ t: 'start' });
  await until(() => posts.length === 1, 'the alert');
  await until(() => guest.table.you.alerts === false, 'the subscription to be deleted');
  /* the host plays the guest's turns (checks are free, so the hand runs on) until the hand is over */
  let played = -1;
  await until(() => {
    const h = first.table.hand;
    if (h.no !== 1 || h.phase !== 'play') return true;
    if (h.toAct === 1 && h.log.length !== played) { played = h.log.length; first.room.send({ t: 'skip', hand: 1, n: played }); }
    return false;
  }, 'the first hand to end', 30000);
  await until(() => first.table.hand.no === 2 && first.table.hand.toAct === 1, 'the guest\'s turn in the next hand', 30000).catch((e) => {
    throw new Error(e.message + ' ' + JSON.stringify([first.table.hand.no, first.table.hand.phase, first.table.hand.toAct, first.table.hand.log.length]));
  });
  await pause(1500);
  same(posts.length, 1, 'POSTs to the gone endpoint');
  return 'one POST answered 410; the guest\'s switch showed off; the next turn sent nothing';
});

step('an endpoint on a host that is not a push service is refused', async () => {
  const first = await host({ clock: 0 });
  const guest = await friend(first);
  posts.length = 0;
  guest.room.send({ t: 'alerts', sub: { ...(await subscription('/ok')).send, endpoint: 'https://evil.example/ok' } });
  await until(() => errors(guest).length, 'the refusal');
  same([errors(guest), guest.table.you.alerts, posts.length], [['bad-alerts'], false, 0], 'refusal');
  const timed = await host({ clock: 30 });
  timed.room.send({ t: 'alerts', sub: (await subscription('/ok')).send });
  await until(() => errors(timed).length, 'the refusal in a room with a clock');
  same(errors(timed), ['no-alerts'], 'alerts in a room with a clock');
  return 'unlisted host refused; alerts refused in a clock room';
});

step('with no clock, a dropped player is not folded and returns to the same seat and cards', async () => {
  const first = await host({ clock: 0 });
  const players = [first, await friend(first), await friend(first)];
  first.room.send({ t: 'start' });
  await until(() => players.every((p) => cardsFor(p, 1).length), 'the deal');
  const away = players.find((p) => p.table.you.seat === first.table.hand.toAct);
  const seat = away.table.you.seat, mine = cardsFor(away, 1)[0], watcher = players.find((p) => p !== away);
  away.room.close();
  await pause(8000); /* a clock room folds them after 5 */
  same([watcher.table.hand.log.length, watcher.table.seats[seat].online], [0, false], 'moves made for them');
  away.got = [];
  away.table = null;
  away.open();
  await until(() => cardsFor(away, 1).length, 'the cards again');
  same([away.table.you.seat, cardsFor(away, 1)[0]], [seat, mine], 'seat and cards');
  return 'nothing played for 8 s after the drop; same seat and cards on return';
});

const said = (p) => p.got.filter((m) => m.t === 'chat').flatMap((m) => m.list.map((e) => e.text));
const heard = (p, t) => p.got.filter((m) => m.t === t);

step('chat: when one player types, the other gets typing with the right seat, and the table is not touched', async () => {
  const first = await host({});
  const guest = await friend(first);
  const tables = first.got.filter((m) => m.t === 'table').length;
  guest.room.send({ t: 'typing', on: true });
  await until(() => heard(first, 'typing').length, 'the typing signal');
  same(heard(first, 'typing').map(({ seat, on }) => [seat, on]), [[guest.table.you.seat, true]], 'what the host heard');
  await pause(300);
  same([heard(guest, 'typing').length, first.got.filter((m) => m.t === 'table').length], [0, tables], 'the sender is not told and no table is sent');
  return 'the host heard typing for seat 1; the guest heard nothing; no table message followed';
});

step('chat: a say reaches both players, and a sixth in ten seconds is refused', async () => {
  const first = await host({});
  const guest = await friend(first);
  guest.room.send({ t: 'say', text: '  hello <b>table</b>  ' });
  await until(() => said(first).length && said(guest).length, 'the message in both');
  same([said(first), said(guest)], [['hello <b>table</b>'], ['hello <b>table</b>']], 'text in both');
  for (let n = 2; n <= 6; n++) guest.room.send({ t: 'say', text: 'm' + n });
  await until(() => errors(guest).length, 'the refusal');
  same([said(first).length, errors(guest)], [5, ['slow-down']], 'five delivered, the sixth refused');
  return 'both players got the cleaned text; the sixth message answered slow-down';
});

step('chat: a player who drops and reconnects gets what they missed, and a late friend starts fresh', async () => {
  const first = await host({});
  const guest = await friend(first);
  first.room.send({ t: 'say', text: 'one' });
  await until(() => said(guest).includes('one'), 'the first message');
  guest.room.close();
  first.room.send({ t: 'say', text: 'two' });
  await pause(300);
  guest.got = [];
  guest.table = null;
  guest.open();
  await until(() => said(guest).length === 2, 'the history');
  same(said(guest), ['one', 'two'], 'what the returning guest read');
  const late = await friend(first);
  await until(() => heard(late, 'chat').length, 'the late friend\'s chat');
  same(said(late), [], 'what the late friend read');
  first.room.send({ t: 'say', text: 'three' });
  await until(() => said(late).length, 'the next message');
  same(said(late), ['three'], 'the late friend reads only what follows');
  return 'the returning guest read one and two; the late friend read only three';
});

let failed = 0;
try {
  await new Promise((done) => pushService.listen(pushPort, '127.0.0.1', done));
  await startServer();
  for (const s of steps) {
    try { console.log('PASS', s.name, '—', await s.fn()); }
    catch (e) { failed++; console.log('FAIL', s.name, '—', e.message); }
    everyone.splice(0).forEach((p) => p.room.close());
  }
} finally {
  await stopServer();
  pushService.close();
  rmSync(stored, { recursive: true, force: true });
}
if (failed) console.log(serverLog.slice(-4000));
console.log(failed ? `${failed} of ${steps.length} steps failed` : `All ${steps.length} steps passed`);
process.exit(failed ? 1 : 0);
