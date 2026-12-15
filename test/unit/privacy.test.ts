import { describe, expect, it } from 'vitest';
import { coarsen, protectLocation, toBlockLevel } from '../../src/worker/privacy';

describe('toBlockLevel', () => {
  it.each([
    ['913 S Jackson St', '900 block of S Jackson St'],
    ['2615 Sw Barton St', '2600 block of Sw Barton St'],
    ['45 Pike St', '0 block of Pike St'],
    ['1417A Queen Anne Ave N', '1400 block of Queen Anne Ave N'],
    ['500 Pine St #1205', '500 block of Pine St'],
    ['500 Pine St Apt 3', '500 block of Pine St'],
  ])('generalizes %s', (input, expected) => {
    expect(toBlockLevel(input)).toBe(expected);
  });

  it.each(['4th Ave / Jefferson St', '07TH ST/BRANNAN ST', 'Pike Place Market', ''])(
    'leaves %j alone',
    (input) => {
      expect(toBlockLevel(input)).toBe(input);
    },
  );
});

describe('coarsen', () => {
  it('rounds to three decimal places', () => {
    expect(coarsen(47.59919)).toBe(47.599);
    expect(coarsen(-122.320841)).toBe(-122.321);
    expect(coarsen(null)).toBeNull();
  });
});

describe('protectLocation', () => {
  const exact = { address: '913 S Jackson St', lat: 47.59919, lon: -122.320841 };

  it('generalizes medical calls', () => {
    expect(protectLocation('medical', exact)).toEqual({
      address: '900 block of S Jackson St',
      lat: 47.599,
      lon: -122.321,
    });
  });

  it('treats unclassified calls like medical calls', () => {
    expect(protectLocation('other', exact).address).toBe('900 block of S Jackson St');
  });

  it('keeps fire calls as published', () => {
    expect(protectLocation('fire', exact)).toEqual(exact);
  });
});
