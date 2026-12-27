// node scripts/daemon-archives/retire.mjs CATALOG_CANDIDATE.json [--write]
// Run on the unsigned candidate before signing it. Marks supported: false on the Desktop
// entries that need an agent cleanup.mjs will delete. Dry run without --write.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keptVersions, planRetirement } from './plan.mjs';

export function retire(catalog) {
  const retiring = planRetirement(catalog);
  return { retiring, catalog: { ...catalog,
    clients: catalog.clients.map(client => retiring.includes(client) ? { ...client, supported: false } : client) } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, flag, ...extra] = process.argv.slice(2);
  try {
    assert(file && (flag === undefined || flag === '--write') && !extra.length,
      'Usage: node scripts/daemon-archives/retire.mjs CATALOG_CANDIDATE.json [--write]');
    const result = retire(JSON.parse(await readFile(file, 'utf8')));
    console.log(`keeping agents ${keptVersions(result.catalog.daemons).join(', ')}`);
    for (const client of result.retiring)
      console.log(`${flag ? 'retired' : 'would retire'} ${client.platform} ${client.appVersion} (${client.id}), needs ${client.recommendedDaemon}`);
    if (!result.retiring.length) console.log('nothing to retire');
    else console.log('A retired Desktop build cannot start new work with a paired computer until it is updated.');
    if (flag) await writeFile(file, JSON.stringify(result.catalog));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
