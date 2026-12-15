import type { BoardId } from './boards';
import type { CallCategory } from './types';

/**
 * A call type that has an explainer page. `aliases` lists the exact strings each agency
 * publishes for it; matching is case-insensitive and ignores repeated whitespace.
 */
export interface CallTypeDef {
  slug: string;
  title: string;
  category: CallCategory;
  aliases: Partial<Record<BoardId, readonly string[]>>;
}

export const CALL_TYPES = [
  {
    slug: 'aid-response',
    title: 'Aid Response',
    category: 'medical',
    aliases: {
      'seattle-fire': ['Aid Response', 'Aid Response Yellow', 'Aid Response Freeway'],
    },
  },
  {
    slug: 'medic-response',
    title: 'Medic Response',
    category: 'medical',
    aliases: {
      'seattle-fire': [
        'Medic Response',
        'Medic Response- Overdose',
        'Medic Response- 6 per Rule',
        'Medic Response- 7 per Rule',
        'Medic Response Freeway',
        'BC Medic Response- 6 per rule',
        'Med Resp- 6 Mem. Rule Freeway',
        'Single Medic Unit',
      ],
    },
  },
  {
    slug: 'medical-incident',
    title: 'Medical Incident',
    category: 'medical',
    aliases: { 'san-francisco-fire': ['Medical Incident'] },
  },
  {
    slug: 'automatic-medical-alarm',
    title: 'Automatic Medical Alarm',
    category: 'medical',
    aliases: { 'seattle-fire': ['Automatic Medical Alarm'] },
  },
  {
    slug: 'automatic-fire-alarm',
    title: 'Automatic Fire Alarm',
    category: 'alarm',
    aliases: {
      'seattle-fire': [
        'Auto Fire Alarm',
        'Automatic Fire Alarm Resd',
        'Automatic Fire Alarm False',
        'Alarm Bell',
        'Auto Alarm 1 + 1 + 1',
      ],
      'san-francisco-fire': ['Alarms'],
    },
  },
  {
    slug: 'carbon-monoxide-alarm',
    title: 'Carbon Monoxide Alarm',
    category: 'hazard',
    aliases: { 'seattle-fire': ['Activated CO Detector'] },
  },
  {
    slug: 'structure-fire',
    title: 'Structure Fire',
    category: 'fire',
    aliases: {
      'seattle-fire': ['Fire in Building'],
      'san-francisco-fire': ['Structure Fire / Smoke in Building', 'Structure Fire'],
    },
  },
  {
    slug: 'outside-fire',
    title: 'Outside Fire',
    category: 'fire',
    aliases: {
      'seattle-fire': [
        'Rubbish Fire',
        'Dumpster Fire',
        'Brush Fire',
        'Brush Fire Freeway',
        'Bark Fire',
        'Encampment Fire',
        'Illegal Burn',
      ],
      'san-francisco-fire': ['Outside Fire', 'Smoke Investigation (Outside)'],
    },
  },
  {
    slug: 'vehicle-fire',
    title: 'Vehicle Fire',
    category: 'fire',
    aliases: {
      'seattle-fire': ['Car Fire', 'Car Fire Freeway', 'RV Fire'],
      'san-francisco-fire': ['Vehicle Fire'],
    },
  },
  {
    slug: 'motor-vehicle-incident',
    title: 'Motor Vehicle Incident',
    category: 'vehicle',
    aliases: {
      'seattle-fire': [
        'MVI - Motor Vehicle Incident',
        'MVI Freeway',
        'MVI Medic',
        'MVI Freeway Medic',
      ],
      'san-francisco-fire': ['Traffic Collision'],
    },
  },
  {
    slug: 'elevator-rescue',
    title: 'Elevator Rescue',
    category: 'rescue',
    aliases: {
      'seattle-fire': ['Rescue Elevator'],
      'san-francisco-fire': ['Elevator / Escalator Rescue'],
    },
  },
  {
    slug: 'water-rescue',
    title: 'Water Rescue',
    category: 'rescue',
    aliases: {
      'seattle-fire': ['Water Rescue Response', 'Water Rescue Standby'],
      'san-francisco-fire': ['Water Rescue', 'Watercraft in Distress'],
    },
  },
  {
    slug: 'natural-gas',
    title: 'Natural Gas Odor or Leak',
    category: 'hazard',
    aliases: {
      'seattle-fire': ['Natural Gas Odor', 'Natural Gas Leak', 'Natural Gas Leak Major'],
      'san-francisco-fire': ['Gas Leak (Natural and LP Gases)'],
    },
  },
  {
    slug: 'hazardous-materials',
    title: 'Hazardous Materials',
    category: 'hazard',
    aliases: {
      'seattle-fire': [
        'Hazardous Mat- Spill-Leak',
        'HazMat Reduced',
        'HAZADV - Hazmat Advised',
        'Fuel Spill',
      ],
      'san-francisco-fire': ['HazMat', 'Fuel Spill'],
    },
  },
  {
    slug: 'electrical-hazard',
    title: 'Electrical Hazard',
    category: 'hazard',
    aliases: {
      'seattle-fire': ['Wires Down', 'Electrical Problem'],
      'san-francisco-fire': ['Electrical Hazard'],
    },
  },
  {
    slug: 'citizen-assist',
    title: 'Citizen Assist / Service Call',
    category: 'service',
    aliases: { 'san-francisco-fire': ['Citizen Assist / Service Call'] },
  },
] as const satisfies readonly CallTypeDef[];

export type CallTypeSlug = (typeof CALL_TYPES)[number]['slug'];

export const CALL_TYPE_SLUGS = CALL_TYPES.map((t) => t.slug) as [CallTypeSlug, ...CallTypeSlug[]];

export function getCallType(slug: string): CallTypeDef | undefined {
  return CALL_TYPES.find((t) => t.slug === slug);
}

function key(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

const aliasIndex = new Map<string, CallTypeDef>();
for (const def of CALL_TYPES as readonly CallTypeDef[]) {
  for (const [board, aliases] of Object.entries(def.aliases)) {
    for (const alias of aliases) aliasIndex.set(`${board}|${key(alias)}`, def);
  }
}

/**
 * Keyword fallback for call types without an explainer. Order matters: the first match wins,
 * and medical goes first so that "Automatic Medical Alarm"-style names land on the safer side.
 */
const CATEGORY_RULES: readonly [CallCategory, RegExp][] = [
  ['medical', /\b(aid|medic|med resp|medical|overdose|acuity|poison|patient|crisis|violence)\b/i],
  ['alarm', /\b(alarm|detector)\b/i],
  ['fire', /\b(fire|burn|smoke|explosion|stove)\b/i],
  ['vehicle', /\b(mvi|collision|motor vehicle|train|rail|aircraft)\b/i],
  [
    'rescue',
    /\b(rescue|extrication|elevator|lock in|confined|collapse|high angle|industrial|entrapped)\b/i,
  ],
  ['hazard', /\b(hazmat|hazardous|gas|odor|fuel|spill|wires|electrical|co)\b/i],
  ['service', /\b(assist|service call|water job)\b/i],
];

export interface Classification {
  typeSlug: string | null;
  category: CallCategory;
}

export function classifyCallType(board: string, rawType: string): Classification {
  const def = aliasIndex.get(`${board}|${key(rawType)}`);
  if (def) return { typeSlug: def.slug, category: def.category };
  for (const [category, pattern] of CATEGORY_RULES) {
    if (pattern.test(rawType)) return { typeSlug: null, category };
  }
  return { typeSlug: null, category: 'other' };
}

/** Every raw type string an agency publishes for this explainer, grouped by board. */
export function aliasesFor(slug: string): { board: BoardId; aliases: readonly string[] }[] {
  const def = getCallType(slug);
  if (!def) return [];
  return Object.entries(def.aliases).map(([board, aliases]) => ({
    board: board as BoardId,
    aliases,
  }));
}
