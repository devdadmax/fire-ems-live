import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveMessage } from '../../src/shared/types';
import { MAX_VIEWERS_PER_CLIENT } from '../../src/worker/hub';
import { ingestPayload } from '../../src/worker/ingest';
import { seattleAdapter } from '../../src/worker/sources/seattle';
import seattleFixture from '../fixtures/seattle-fire.json';
import { clearDatabase } from '../helpers/db';

const rows = seattleFixture as Record<string, string>[];
const now = new Date('2026-12-15T02:34:00Z');

function upgrade(board: string, client?: string) {
  const headers: Record<string, string> = { Upgrade: 'websocket' };
  if (client) headers['CF-Connecting-IP'] = client;
  return exports.default.fetch(`https://fire-ems-live.test/api/boards/${board}/live`, { headers });
}

async function connect(board: string, client?: string) {
  const response = await upgrade(board, client);
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const messages: LiveMessage[] = [];
  const raw: string[] = [];
  socket.addEventListener('message', (event) => {
    const data = String(event.data);
    raw.push(data);
    if (data.startsWith('{')) messages.push(JSON.parse(data) as LiveMessage);
  });
  socket.accept();
  return { socket, messages, raw };
}

beforeEach(clearDatabase);

describe('live fan-out', () => {
  it('pushes newly ingested calls and the feed status to every viewer of that board', async () => {
    const a = await connect('seattle-fire');
    const b = await connect('seattle-fire');
    await ingestPayload(env, seattleAdapter, rows.slice(0, 10), now);

    for (const viewer of [a, b]) {
      await vi.waitFor(() =>
        expect(viewer.messages.map((m) => m.type)).toEqual(['calls', 'status']),
      );
      const calls = viewer.messages[0]!;
      expect(calls.type === 'calls' && calls.calls).toHaveLength(10);
    }
    a.socket.close();
    b.socket.close();
  });

  it('only sends what changed on later polls', async () => {
    await ingestPayload(env, seattleAdapter, rows.slice(0, 10), now);
    const viewer = await connect('seattle-fire');
    await ingestPayload(env, seattleAdapter, rows.slice(0, 12), now);

    await vi.waitFor(() => expect(viewer.messages).toHaveLength(2));
    const first = viewer.messages[0]!;
    expect(first.type).toBe('calls');
    if (first.type === 'calls') {
      expect(first.calls.map((c) => c.sourceId).sort()).toEqual(
        rows
          .slice(10, 12)
          .map((r) => r['incident_number'])
          .sort(),
      );
    }
    viewer.socket.close();
  });

  it('does not leak calls across boards', async () => {
    const other = await connect('san-francisco-fire');
    const seattle = await connect('seattle-fire');
    await ingestPayload(env, seattleAdapter, rows.slice(0, 3), now);
    await vi.waitFor(() => expect(seattle.messages).toHaveLength(2));
    expect(other.messages).toHaveLength(0);
    other.socket.close();
    seattle.socket.close();
  });

  it('sends only a status update when nothing changed', async () => {
    await ingestPayload(env, seattleAdapter, rows.slice(0, 5), now);
    const viewer = await connect('seattle-fire');
    await ingestPayload(env, seattleAdapter, rows.slice(0, 5), now);
    await vi.waitFor(() => expect(viewer.messages.map((m) => m.type)).toEqual(['status']));
    viewer.socket.close();
  });

  it('answers keep-alive pings', async () => {
    const viewer = await connect('seattle-fire');
    viewer.socket.send('ping');
    await vi.waitFor(() => expect(viewer.raw).toContain('pong'));
    viewer.socket.close();
  });

  it('counts connected viewers', async () => {
    const stub = env.BOARD_HUB.get(env.BOARD_HUB.idFromName('seattle-fire'));
    const before = await stub.viewerCount();
    const viewer = await connect('seattle-fire');
    expect(await stub.viewerCount()).toBe(before + 1);
    viewer.socket.close();
  });

  it('caps live connections per client address on each board', async () => {
    const viewers = [];
    for (let i = 0; i < MAX_VIEWERS_PER_CLIENT; i++) {
      viewers.push(await connect('san-francisco-fire', '203.0.113.7'));
    }
    const refused = await upgrade('san-francisco-fire', '203.0.113.7');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('Retry-After')).toBe('60');

    // Other addresses and other boards are unaffected.
    const neighbour = await connect('san-francisco-fire', '203.0.113.8');
    const elsewhere = await connect('seattle-fire', '203.0.113.7');

    // A closed connection frees its slot.
    viewers.pop()!.socket.close();
    await vi.waitFor(async () =>
      expect((await upgrade('san-francisco-fire', '203.0.113.7')).status).toBe(101),
    );
    for (const viewer of [...viewers, neighbour, elsewhere]) viewer.socket.close();
  });
});
