import assert from 'node:assert/strict';
import test from 'node:test';
import { providerDrift } from './check-provider-updates.mjs';

const registry = (latest, versions) => ({ 'dist-tags': { latest }, versions: Object.fromEntries(versions.map(v => [v, {}])) });
test('counts actual stable releases across minor boundaries, excluding platform builds and prereleases', () => {
  const result = providerDrift('0.9.9', registry('0.10.2', ['0.9.9', '0.10.0', '0.10.1', '0.10.2', '0.10.2-darwin-arm64', '0.11.0-beta.1', '0.11.0']));
  assert.deepEqual(result, { pin: '0.9.9', latest: '0.10.2', releasesBehind: 3, needsReview: true });
});
test('up to two releases behind and an exact latest pin pass', () => {
  const source = registry('0.172.0', ['0.160.0', '0.171.0', '0.172.0']);
  assert.equal(providerDrift('0.160.0', source).needsReview, false);
  assert.equal(providerDrift('0.172.0', source).releasesBehind, 0);
});
test('missing registry evidence and non-exact pins cannot report freshness', () => {
  for (const [pin, source] of [['^0.1.0', registry('0.1.0', ['0.1.0'])], ['0.1.0', {}], ['0.1.0', registry('0.2.0', ['0.2.0'])]])
    assert.throws(() => providerDrift(pin, source), /exact pin/);
});
