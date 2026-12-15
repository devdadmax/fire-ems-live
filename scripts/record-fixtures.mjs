// Re-records the feed fixtures used by the contract tests. Run by hand when a feed changes
// format on purpose; tests themselves never touch the network.
//
//   node scripts/record-fixtures.mjs
import { writeFile } from 'node:fs/promises';

const USER_AGENT = 'fire-ems-live/0.1';

async function get(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
  });
  if (!response.ok) throw new Error(`${url} responded ${response.status}`);
  return response.json();
}

function query(domain, dataset, params) {
  const url = new URL(`https://${domain}/resource/${dataset}.json`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(`$${key}`, value);
  return url;
}

/** Floating timestamp `hours` before `local`, in Socrata's format. */
function hoursBefore(local, hours) {
  const shifted = new Date(Date.parse(`${local.slice(0, 19)}Z`) - hours * 3_600_000);
  return shifted.toISOString().slice(0, 19);
}

async function record(name, domain, dataset, columns, timeColumn, hours) {
  const [{ newest }] = await get(
    query(domain, dataset, { select: `max(${timeColumn}) as newest` }),
  );
  const rows = await get(
    query(domain, dataset, {
      select: columns.join(','),
      where: `${timeColumn} > '${hoursBefore(newest, hours)}'`,
      order: `${timeColumn} ASC`,
      limit: '5000',
    }),
  );
  await writeFile(`test/fixtures/${name}.json`, `${JSON.stringify(rows, null, 1)}\n`);
  console.log(`${name}: ${rows.length} rows, newest ${newest}`);
}

await record(
  'seattle-fire',
  'data.seattle.gov',
  'kzjm-xkqj',
  ['incident_number', 'type', 'datetime', 'address', 'latitude', 'longitude'],
  'datetime',
  24,
);
await record(
  'san-francisco-fire',
  'data.sfgov.org',
  'nuek-vuh3',
  [
    'call_number',
    'unit_id',
    'call_type',
    'received_dttm',
    'address',
    'case_location',
    'unit_sequence_in_call_dispatch',
  ],
  'received_dttm',
  12,
);
