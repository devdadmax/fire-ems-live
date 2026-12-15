import { describe, expect, it } from 'vitest';
import { BOARDS } from '../../src/shared/boards';
import { CALL_TYPES, aliasesFor, classifyCallType } from '../../src/shared/call-types';

describe('classifyCallType', () => {
  it('matches published aliases to explainers', () => {
    expect(classifyCallType('seattle-fire', 'Aid Response')).toEqual({
      typeSlug: 'aid-response',
      category: 'medical',
    });
    expect(classifyCallType('seattle-fire', 'Medic Response- Overdose')).toEqual({
      typeSlug: 'medic-response',
      category: 'medical',
    });
    expect(classifyCallType('san-francisco-fire', 'Alarms')).toEqual({
      typeSlug: 'automatic-fire-alarm',
      category: 'alarm',
    });
  });

  it('ignores case and extra whitespace', () => {
    expect(classifyCallType('seattle-fire', '  aid   response ').typeSlug).toBe('aid-response');
  });

  it('scopes aliases to their board', () => {
    // "Medical Incident" is San Francisco's term; Seattle never publishes it.
    expect(classifyCallType('seattle-fire', 'Medical Incident').typeSlug).toBeNull();
    expect(classifyCallType('seattle-fire', 'Medical Incident').category).toBe('medical');
  });

  it.each([
    ['Low Acuity Response', 'medical'],
    ['Scenes Of Violence 7', 'medical'],
    ['Chimney Fire', 'fire'],
    ['Rescue Lock In/Out', 'rescue'],
    ['Unk Odor', 'hazard'],
    ['Water Job Minor', 'service'],
    ['Investigate Out Of Service', 'other'],
    ['1RED 1 Unit', 'other'],
  ])('falls back to keywords for %s', (rawType, category) => {
    expect(classifyCallType('seattle-fire', rawType)).toEqual({ typeSlug: null, category });
  });
});

describe('call type catalog', () => {
  it('has unique slugs', () => {
    const slugs = CALL_TYPES.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('only references known boards', () => {
    const boardIds = new Set<string>(BOARDS.map((b) => b.id));
    for (const type of CALL_TYPES) {
      for (const { board } of aliasesFor(type.slug)) expect(boardIds).toContain(board);
    }
  });

  it('never maps one published string to two explainers', () => {
    const seen = new Map<string, string>();
    for (const type of CALL_TYPES) {
      for (const { board, aliases } of aliasesFor(type.slug)) {
        for (const alias of aliases) {
          const key = `${board}|${alias.toLowerCase()}`;
          expect(seen.get(key), key).toBeUndefined();
          seen.set(key, type.slug);
        }
      }
    }
  });
});
