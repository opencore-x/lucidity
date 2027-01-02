import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readCatalogs } from '../../scripts/desktop-release/hosted-distribution.mjs';
import { catalogOrigin, catalogPath } from './activate-internal-catalog.mjs';
import { fixtureKeys, rehearseCatalog } from './catalog-rehearsal.mjs';

test('the catalog Worker preserves one signed winner across competing writes and a lost response', { timeout: 30_000 }, async t => {
  const dependencies = process.env.CATALOG_REHEARSAL_NODE_MODULES;
  assert(dependencies && isAbsolute(dependencies), 'Set the absolute path to the fixture node_modules directory');
  const { Miniflare } = createRequire(join(dependencies, 'miniflare', 'package.json'))('miniflare');
  const token = randomBytes(32).toString('hex');
  const { privateKey } = generateKeyPairSync('ed25519');
  const runtime = new Miniflare({
    host: '127.0.0.1', cf: false,
    modules: true, scriptPath: fileURLToPath(new URL('./catalog-worker.mjs', import.meta.url)),
    compatibilityDate: '2026-01-15', compatibilityFlags: ['nodejs_compat'],
    r2Buckets: { CATALOG: 'fixture-catalog' }, r2Persist: false,
    bindings: { CATALOG_WRITE_TOKEN: token, CATALOG_PUBLIC_KEYS: JSON.stringify(fixtureKeys(privateKey)) },
  });
  t.after(() => runtime.dispose());
  const storage = await runtime.getR2Bucket('CATALOG');
  const origin = 'https://catalog-rehearsal.invalid';
  const routes = ['https://api.lucidity.build', 'https://api.lucidity.my', catalogOrigin].map(base => base + catalogPath);
  const reads = new Set();
  await rehearseCatalog({
    privateKey, token, guard() {},
    bucket: {
      async assertEmpty() { assert.deepEqual((await storage.list()).objects, []); },
      async get(key) { return (await storage.get(key))?.text(); },
      async create(key, value) {
        assert(await storage.put(key, value, { onlyIf: { etagDoesNotMatch: '*' } }));
      },
    },
    request: (path, options) => runtime.dispatchFetch(origin + path, options),
    read: () => readCatalogs((url, options) => {
      assert(routes.includes(url));
      reads.add(url);
      return runtime.dispatchFetch(origin + catalogPath, options);
    }),
  });
  assert.deepEqual(reads, new Set(routes));
});
