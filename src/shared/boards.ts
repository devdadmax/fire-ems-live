/**
 * Static description of each board. The worker uses this for polling cadence and staleness,
 * the site uses it for page copy and attribution, so both stay in agreement.
 */
export interface Board {
  id: string;
  city: string;
  region: string;
  agency: string;
  timeZone: string;
  dataset: {
    title: string;
    publisher: string;
    pageUrl: string;
    license: string;
    licenseUrl: string | null;
    /** The publisher's own description of how often the dataset refreshes. */
    publishedCadence: string;
  };
  pollIntervalMinutes: number;
  /** If the newest call is older than this, the board is flagged as late. */
  staleAfterMinutes: number;
  /** Plain-English note shown next to the board about how current the data is. */
  latencyNote: string;
  /** Short description of what the feed does and does not contain. */
  coverageNote: string;
}

export const BOARDS = [
  {
    id: 'seattle-fire',
    city: 'Seattle',
    region: 'WA',
    agency: 'Seattle Fire Department',
    timeZone: 'America/Los_Angeles',
    dataset: {
      title: 'Seattle Real Time Fire 911 Calls',
      publisher: 'City of Seattle',
      pageUrl: 'https://data.seattle.gov/Public-Safety/Seattle-Real-Time-Fire-911-Calls/kzjm-xkqj',
      license: 'Public Domain',
      licenseUrl: null,
      publishedCadence: 'Updated every 5 minutes',
    },
    pollIntervalMinutes: 5,
    staleAfterMinutes: 60,
    latencyNote:
      'The city says it refreshes this feed every 5 minutes and this board checks it on the same schedule, so expect calls to show up several minutes after dispatch, and occasionally much later.',
    coverageNote:
      'One row per incident: the call type, time and location. The feed does not include unit assignments, narrative or outcome.',
  },
  {
    id: 'san-francisco-fire',
    city: 'San Francisco',
    region: 'CA',
    agency: 'San Francisco Fire Department',
    timeZone: 'America/Los_Angeles',
    dataset: {
      title: 'Fire Department and Emergency Medical Services Dispatched Calls for Service',
      publisher: 'City and County of San Francisco (DataSF)',
      pageUrl:
        'https://data.sfgov.org/Public-Safety/Fire-Department-and-Emergency-Medical-Services-Dis/nuek-vuh3',
      license: 'Open Data Commons Public Domain Dedication and License (PDDL) 1.0',
      licenseUrl: 'https://opendatacommons.org/licenses/pddl/1-0/',
      publishedCadence: 'Updated daily',
    },
    pollIntervalMinutes: 60,
    staleAfterMinutes: 48 * 60,
    latencyNote:
      'San Francisco publishes this dataset once a day, so the newest calls here are typically several hours to more than a day old. It is a recent-calls board, not a live one.',
    coverageNote:
      'One row per responding unit, which this board groups into one call with its list of units. Locations are published as intersections or call boxes.',
  },
] as const satisfies readonly Board[];

export type BoardId = (typeof BOARDS)[number]['id'];

export function getBoard(id: string): Board | undefined {
  return BOARDS.find((board) => board.id === id);
}

export function requireBoard(id: BoardId): Board {
  const board = getBoard(id);
  if (!board) throw new Error(`Unknown board: ${id}`);
  return board;
}

export function isBoardId(id: string): id is BoardId {
  return BOARDS.some((board) => board.id === id);
}
