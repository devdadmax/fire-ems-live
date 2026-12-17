import { DurableObject } from 'cloudflare:workers';
import type { LiveMessage } from '../shared/types';
import type { Env } from './env';

/** Keeps one busy board from exhausting a single object's memory. */
export const MAX_VIEWERS = 1000;
/** Enough for several tabs or people behind one address; stops one client taking every slot. */
export const MAX_VIEWERS_PER_CLIENT = 8;

/**
 * One instance per board. Browsers hold hibernatable WebSockets here and the ingest worker
 * calls `publish` after each poll. The object keeps no state of its own: viewers load a
 * snapshot over HTTP and only use the socket for what changed after that.
 */
export class BoardHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered by the runtime without waking the object, so idle boards stay hibernated.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected a WebSocket upgrade', { status: 426 });
    }
    if (this.ctx.getWebSockets().length >= MAX_VIEWERS) {
      return new Response('This board has too many viewers right now. Try again shortly.', {
        status: 503,
        headers: { 'Retry-After': '30' },
      });
    }
    // Tagged by address (kept with the connection, never written to storage) so the per-client
    // cap is one lookup.
    const client = request.headers.get('CF-Connecting-IP');
    const tag = client ? `client:${client}` : null;
    if (tag && this.ctx.getWebSockets(tag).length >= MAX_VIEWERS_PER_CLIENT) {
      return new Response('Too many live connections from this address.', {
        status: 429,
        headers: { 'Retry-After': '60' },
      });
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], tag ? [tag] : []);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async publish(message: LiveMessage): Promise<number> {
    const payload = JSON.stringify(message);
    let delivered = 0;
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(payload);
        delivered++;
      } catch {
        // The socket is already closing; the runtime cleans it up.
      }
    }
    return delivered;
  }

  viewerCount(): number {
    return this.ctx.getWebSockets().length;
  }

  override webSocketMessage(): void {
    // Viewers are read-only. Pings are handled by the auto-response above.
  }

  override webSocketClose(socket: WebSocket, code: number, reason: string): void {
    try {
      socket.close(code, reason);
    } catch {
      // Newer compatibility dates complete the close handshake automatically.
    }
  }
}
