/* The room server: one Durable Object per room, running the same game files as the page. */
import './globals.js';
import '../js/cards.js';
import '../js/evaluator.js';
import '../js/engine.js';
import '../js/bots.js';
import '../js/deal.js';
import '../js/chibi.js';
import '../js/room.js';
import { makeSigningKey, vapidToken, send } from './push.js';

const PC = globalThis.PC;
const MOST_CONNECTIONS = 30;
const LONGEST_MESSAGE = 2048;
/* the public page named in every alert's VAPID token, so a push service can tell whom to contact */
const SENDER = 'https://jbaoho.github.io/poker-coach/';
const TOKEN_LIFE = 12 * 60 * 60; /* s */
const TOKEN_REUSE_UNTIL = 60 * 60; /* s before it runs out; Apple asks for no more than one new token an hour */

export default {
  fetch(request, env) {
    const found = /^\/room\/([^/]+)$/.exec(new URL(request.url).pathname);
    if (!found || !PC.room.isCode(found[1])) return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    return env.ROOMS.get(env.ROOMS.idFromName(found[1])).fetch(request);
  }
};

/* Between messages the object may be evicted while its sockets stay open (hibernation), so the room
   lives in storage and each socket carries its player's id. */
export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.outbox = [];
    /* the last typing signal per person: typing is never saved, so this is all the memory it has */
    this.memory = {};
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get('room')) || null;
      this.code = (await ctx.storage.get('code')) || '';
      /* the last messages live under their own key so a message never rewrites the table and a move never rewrites the chat */
      this.chat = (await ctx.storage.get('chat')) || { list: [], seq: 0, since: {}, said: {} };
      this.keys = null;
      /* only a room with no clock sends alerts; a failed read leaves the room playing without them */
      if (!this.state || !this.state.settings.clock) {
        try { this.keys = await (await env.KEYS.get(env.KEYS.idFromName('signing')).fetch('https://keys/')).json(); } catch (e) { console.log('alert key not read:', e && e.message); }
      }
    });
  }

  async fetch(request) {
    const code = new URL(request.url).pathname.split('/').pop();
    if (code !== this.code) { this.code = code; await this.ctx.storage.put('code', code); }
    if (this.ctx.getWebSockets().length >= MOST_CONNECTIONS) return new Response('Too many connections', { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ id: null });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  playerOf(ws) { return (ws.deserializeAttachment() || {}).id || null; }

  dealer() {
    const send = (ws, message) => {
      try { ws.send(JSON.stringify(message)); } catch (e) { /* closing: its close event follows */ }
    };
    return new PC.room.Dealer(this.state, {
      now: () => Date.now(),
      random: Math.random,
      closeAfter: Number(this.env.CLOSE_AFTER_MS) || 0,
      vapid: this.keys && this.keys.publicKey,
      pushHosts: String(this.env.PUSH_HOSTS || '').split(',').filter(Boolean),
      chat: this.chat,
      memory: this.memory,
      alert: (id, alert) => this.outbox.push(Object.assign({ id }, alert)),
      reply: (conn, message) => send(conn.ws, message),
      send: (id, message) => {
        for (const ws of this.ctx.getWebSockets()) if (this.playerOf(ws) === id) send(ws, message);
      },
      bind: (conn, id) => {
        /* a player has one connection: opening the room again moves the seat to the new one */
        for (const other of this.ctx.getWebSockets()) {
          if (other !== conn.ws && this.playerOf(other) === id) {
            other.serializeAttachment({ id: null });
            other.close(PC.room.ELSEWHERE, 'opened elsewhere');
          }
        }
        conn.id = id;
        conn.ws.serializeAttachment({ id });
      }
    });
  }

  async save(dealer) {
    this.state = dealer.state;
    if (!this.state) return;
    const at = dealer.nextAlarm();
    await this.ctx.storage.put('room', this.state);
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(at);
  }

  async webSocketMessage(ws, text) {
    if (typeof text !== 'string' || text.length > LONGEST_MESSAGE) return ws.close(1009, 'message too long');
    let message;
    try { message = JSON.parse(text); } catch (e) { return ws.close(1007, 'not JSON'); }
    const dealer = this.dealer();
    dealer.receive({ ws, id: this.playerOf(ws) }, message);
    /* a typing signal is passed on and never written; a message writes only the chat */
    if (dealer.scope === 'room') await this.save(dealer);
    if (dealer.chatDirty) await this.ctx.storage.put('chat', this.chat);
    if (dealer.scope !== 'none') await this.deliver();
  }

  /* One request per alert. A push service that no longer knows the subscription (404 or 410) loses it;
     any other failure is logged once and not retried. */
  async deliver() {
    const alerts = this.outbox.splice(0);
    if (!this.keys) return;
    for (const alert of alerts) {
      try {
        const { sub } = alert;
        const audience = new URL(sub.endpoint).origin;
        const status = await send(sub, { title: 'Your turn in room ' + this.code, body: alert.body, code: this.code }, {
          token: await this.token(audience), publicKey: this.keys.publicKey, ttl: alert.ttl, topic: this.code
        });
        if (status === 404 || status === 410) {
          const dealer = this.dealer();
          if (dealer.state) { dealer.forgetPush(alert.id, sub.endpoint); await this.save(dealer); }
        } else if (status < 200 || status > 299) console.log('push service answered', status, 'for', audience);
      } catch (e) { console.log('alert not sent:', e && e.message); }
    }
  }

  /* One token per push service, kept in the room's storage and reused until an hour before it expires. */
  async token(audience) {
    const now = Math.floor(Date.now() / 1000);
    const kept = await this.ctx.storage.get('token:' + audience);
    if (kept && kept.expires - TOKEN_REUSE_UNTIL > now) return kept.token;
    const expires = now + TOKEN_LIFE;
    const token = await vapidToken(this.keys.jwk, audience, SENDER, expires);
    await this.ctx.storage.put('token:' + audience, { token, expires });
    return token;
  }

  async webSocketClose(ws, code) {
    /* 1005 and 1006 report a missing code and cannot be sent back */
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch (e) { /* already closed */ }
    await this.gone(ws);
  }

  async webSocketError(ws) { await this.gone(ws); }

  async gone(ws) {
    const id = this.playerOf(ws);
    if (!id || this.ctx.getWebSockets().some((other) => other !== ws && this.playerOf(other) === id)) return;
    const dealer = this.dealer();
    dealer.disconnect(id);
    await this.save(dealer);
    await this.deliver();
  }

  async alarm() {
    const dealer = this.dealer();
    if (dealer.alarm() === 'close') {
      this.state = null;
      this.chat = { list: [], seq: 0, since: {}, said: {} };
      for (const ws of this.ctx.getWebSockets()) ws.close(1000, 'room closed');
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.save(dealer);
    await this.deliver();
  }
}

/* The signing key for alerts, made the first time any room needs it and kept here for good. It has no
   route from outside: rooms reach it through the KEYS binding only. */
export class Keys {
  constructor(ctx) {
    ctx.blockConcurrencyWhile(async () => {
      this.key = await ctx.storage.get('key');
      if (!this.key) { this.key = await makeSigningKey(); await ctx.storage.put('key', this.key); }
    });
  }

  fetch() { return Response.json(this.key); }
}
