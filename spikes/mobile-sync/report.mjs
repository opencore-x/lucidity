// Native evidence is optional: gh run download RUN_ID --dir .context/native-results
// node spikes/mobile-sync/report.mjs .context/native-results
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const root = import.meta.dirname;
const contract = read(join(root, 'acceptance.json'));
const candidates = ['powersync', 'watermelondb'];
const evidenceFiles = ['powersync/results/headless.json', 'watermelondb/results/acceptance.json'];
const reports = evidenceFiles.map(file => read(join(root, file)));
const states = reports.map(report => Array.isArray(report.results)
  ? Object.fromEntries(report.results.map(row => [row.id, row.state]))
  : Object.fromEntries(Object.entries(report.results).map(([id, row]) => [id, row.status])));

if (process.argv[2]) {
  const artifacts = resolve(process.argv[2]);
  candidates.forEach((candidate, index) => {
    for (const platform of ['ios', 'android']) {
      const file = join(artifacts, `native-${platform}-${candidate}`, platform, 'result.json');
      if (!existsSync(file)) continue;
      const result = read(file);
      assert.equal(result.candidate, candidate);
      assert.equal(result.platform, platform);
      if (result.status === 'passed') {
        assert.equal(result.first.restored, false);
        assert.equal(result.second.restored, true);
        assert.equal(result.first.markerId, result.second.markerId);
        assert(result.first.markerId);
        assert.equal(result.versions.expo, contract.runtime.expo);
        assert.equal(result.versions['react-native'], contract.runtime.reactNative);
      }
      states[index][`native-${platform}`] = result.status;
    }
  });
}

console.log('SDK results use synthetic data and real SQLite/Postgres. Native rows require separate build/launch/restart artifacts.\n');
console.log('| Acceptance case | PowerSync | WatermelonDB |');
console.log('| --- | --- | --- |');
for (const test of contract.cases) {
  const row = states.map(candidate => {
    const state = candidate[test.id];
    assert(contract.resultStates.includes(state), `Missing/invalid result: ${test.id}`);
    return state;
  });
  console.log(`| ${test.id} | ${row.join(' | ')} |`);
}
console.log('\nThese are prototype results, not acceptance of the shipped mobile app. Account switching, actual task UI, production API integration and phone performance remain separate rollout checks.');
