import type { CallCategory } from '../shared/types';

const HOUSE_NUMBER = /^(\d+)[A-Za-z]?\s+(.+)$/;
const UNIT_SUFFIX = /\s*(#|\b(apt|unit|ste|suite)\b).*$/i;

/** Categories whose locations are generalized. Unclassified calls are treated like medical. */
export const BLOCK_LEVEL_CATEGORIES: ReadonlySet<CallCategory> = new Set(['medical', 'other']);

/**
 * Turns "913 S Jackson St" into "900 block of S Jackson St". Intersections, landmarks and
 * anything else without a leading house number pass through unchanged.
 */
export function toBlockLevel(address: string): string {
  const trimmed = address.trim().replace(UNIT_SUFFIX, '');
  const match = HOUSE_NUMBER.exec(trimmed);
  if (!match) return trimmed;
  const [, number, street] = match;
  const block = Math.floor(Number(number) / 100) * 100;
  return `${block} block of ${street}`;
}

/** Rounds to three decimal places, roughly 100 m, which is about one city block. */
export function coarsen(value: number | null): number | null {
  if (value === null) return null;
  return Math.round(value * 1000) / 1000;
}

export interface Location {
  address: string;
  lat: number | null;
  lon: number | null;
}

export function protectLocation(category: CallCategory, location: Location): Location {
  if (!BLOCK_LEVEL_CATEGORIES.has(category)) return location;
  return {
    address: toBlockLevel(location.address),
    lat: coarsen(location.lat),
    lon: coarsen(location.lon),
  };
}
