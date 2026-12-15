/* The room server: one Durable Object per room, running the same game files as the page. */
import './globals.js';
import '../js/cards.js';
import '../js/evaluator.js';
import '../js/engine.js';
import '../js/bots.js';
import '../js/deal.js';
import '../js/chibi.js';
import '../js/room.js';

const PC = globalThis.PC;
const MOST_CONNECTIONS = 30;
const LONGEST_MESSAGE = 2048;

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
    ctx.blockConcurrencyWhile(async () => { this.state = (await ctx.storage.get('room')) || null; });
  }

  fetch() {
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
    await this.save(dealer);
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
  }

  async alarm() {
    const dealer = this.dealer();
    if (dealer.alarm() === 'close') {
      this.state = null;
      for (const ws of this.ctx.getWebSockets()) ws.close(1000, 'room closed');
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.save(dealer);
  }
}
