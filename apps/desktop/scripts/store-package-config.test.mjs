import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { storePackageConfig, validateStoreIdentity } from './store-package-config.mjs';

const identity = { identityName: 'OpenCore.Lucidity.Acceptance', publisher: 'CN=Lucidity Acceptance',
  publisherDisplayName: 'Lucidity Acceptance', packageVersion: '1.0.0.0' };

test('Store identity is explicit and preserves exact assigned publisher values', () => {
  assert.deepEqual(validateStoreIdentity(identity), identity);
  for (const invalid of [undefined, {}, { ...identity, unexpected: true }, { ...identity, publisher: 'OpenCore' },
    { ...identity, publisherDisplayName: '' }, { ...identity, identityName: ' name ' },
    { ...identity, identityName: 'CON' }, { ...identity, identityName: 'bad/name' },
    { ...identity, publisher: 'CN=Name\nInjected' }]) assert.throws(() => validateStoreIdentity(invalid));
});

test('Store version rules reject app semver, major zero, overflow and reserved revision', () => {
  for (const packageVersion of ['0.1.2.0', '1.2.3', '1.2.3-beta.0', '1.2.3.4', '1.65536.0.0', '01.2.3.0', '1.2.-1.0'])
    assert.throws(() => validateStoreIdentity({ ...identity, packageVersion }), /packageVersion/);
  assert.doesNotThrow(() => validateStoreIdentity({ ...identity, packageVersion: '65535.65535.65535.0' }));
});

test('Store conversion matches the pinned builder and cannot inherit NSIS delivery or automatic publication', async () => {
  const config = storePackageConfig({ identity, application: '/stage', resources: '/assets', output: '/output', electronVersion: '42.5.0' });
  assert.equal(config.win.target, 'appx');
  assert.equal(config.win.signExecutable, false);
  assert.equal(config.publish, null);
  assert.equal(config.nsis, undefined);
  assert.equal(config.appx.electronUpdaterAware, false);
  assert.equal(config.appx.setBuildNumber, false);
  assert.equal(config.appx.publisher, identity.publisher);
  assert.equal(config.appx.displayName, 'Lucidity Build');
  assert.equal(config.appx.applicationId, 'Lucidity');
  assert.deepEqual(config.appx.capabilities, ['internetClient', 'runFullTrust']);
  assert.equal(config.executableName, 'Lucidity Build');
  assert.equal(config.productName, config.appx.displayName);
  const require = createRequire(import.meta.url);
  const { validateConfiguration } = createRequire(require.resolve('electron-builder'))('app-builder-lib/out/util/config/config.js');
  await validateConfiguration(config, { debugLogger: { add() {} } });
});
