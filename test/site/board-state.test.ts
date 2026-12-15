import { describe, expect, it } from 'vitest';
import {
  countByCategory,
  filterCalls,
  mergeCalls,
  newCallIds,
} from '../../site/src/lib/board-state';
import type { Call } from '../../src/shared/types';

function call(id: string, receivedAt: string, overrides: Partial<Call> = {}): Call {
  return {
    id,
    board: 'seattle-fire',
    sourceId: id,
    receivedAt,
    receivedLocal: receivedAt.slice(0, 19),
    rawType: 'Aid Response',
    typeSlug: 'aid-response',
    category: 'medical',
    address: '900 block of S Jackson St',
    lat: null,
    lon: null,
    units: [],
    firstSeenAt: receivedAt,
    updatedAt: receivedAt,
    ...overrides,
  };
}

const a = call('a', '2026-12-14T10:00:00.000Z');
const b = call('b', '2026-12-14T11:00:00.000Z', { category: 'fire' });
const c = call('c', '2026-12-14T12:00:00.000Z', { category: 'alarm' });

describe('mergeCalls', () => {
  it('sorts newest first and caps the list', () => {
    expect(mergeCalls([a], [c, b], 2).map((x) => x.id)).toEqual(['c', 'b']);
  });

  it('replaces a corrected call in place instead of duplicating it', () => {
    const corrected = { ...b, rawType: 'Fire in Building' };
    const merged = mergeCalls([a, b, c], [corrected], 10);
    expect(merged).toHaveLength(3);
    expect(merged.find((x) => x.id === 'b')?.rawType).toBe('Fire in Building');
  });

  it('orders calls received at the same moment consistently', () => {
    const twin = call('d', c.receivedAt);
    expect(mergeCalls([c], [twin], 10).map((x) => x.id)).toEqual(
      mergeCalls([twin], [c], 10).map((x) => x.id),
    );
  });
});

describe('newCallIds', () => {
  it('flags only calls that were not already shown', () => {
    expect([...newCallIds([a, b], [b, c])]).toEqual(['c']);
  });
});

describe('filterCalls', () => {
  it('hides the unchecked categories', () => {
    expect(filterCalls([a, b, c], new Set(['medical'])).map((x) => x.id)).toEqual(['b', 'c']);
    expect(filterCalls([a, b, c], new Set())).toHaveLength(3);
  });
});

describe('countByCategory', () => {
  it('counts calls per category', () => {
    expect(Object.fromEntries(countByCategory([a, b, c, a]))).toEqual({
      medical: 2,
      fire: 1,
      alarm: 1,
    });
  });
});
