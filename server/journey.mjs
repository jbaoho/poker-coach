/* End to end: the page's client code over real WebSockets to the room server in Cloudflare's local
   runtime. Run it when the rooms, the connection or the server change:

     node server/journey.mjs [words in a step's name]

   It starts and stops its own `wrangler dev` (set WRANGLER to use an installed one). */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 8787;
const server = `ws://127.0.0.1:${port}`;
const CLOSE_AFTER_MS = 4000;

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
    '--var', `CLOSE_AFTER_MS:${CLOSE_AFTER_MS}`], { cwd: here, detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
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

step('a dropped player is folded, then returns to the same seat and cards', async () => {
  const first = await host({ clock: 0 });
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
  const dealt = players.map((p) => cardsFor(p, 1)[0]), fingerprint = first.table.hand.fingerprint;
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
  players.forEach((p) => p.room.close());
  return 'same cards, fingerprint and move log after 15 s idle and a restart; the hand finished and checked';
});

step('an empty room is closed and keeps nothing', async () => {
  const first = await host({});
  const code = first.code;
  first.room.close();
  await pause(CLOSE_AFTER_MS + 2000);
  const late = await friend({ code });
  same(errors(late), ['no-room'], 'joining the closed room');
  return `code ${code} answered "no room" after the ${CLOSE_AFTER_MS / 1000} s close delay`;
});

let failed = 0;
try {
  await startServer();
  for (const s of steps) {
    try { console.log('PASS', s.name, '—', await s.fn()); }
    catch (e) { failed++; console.log('FAIL', s.name, '—', e.message); }
    everyone.splice(0).forEach((p) => p.room.close());
  }
} finally {
  await stopServer();
  rmSync(stored, { recursive: true, force: true });
}
if (failed) console.log(serverLog.slice(-4000));
console.log(failed ? `${failed} of ${steps.length} steps failed` : `All ${steps.length} steps passed`);
process.exit(failed ? 1 : 0);
