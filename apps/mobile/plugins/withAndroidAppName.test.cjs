const assert = require('node:assert/strict');
const test = require('node:test');
const { AndroidConfig } = require('@expo/config-plugins');
const withAndroidAppName = require('./withAndroidAppName');

test('the launcher label overrides Expo project branding without replacing other resources', async () => {
  // Expo registers its built-in name mod after the app plugins.
  const app = AndroidConfig.Name.withName(withAndroidAppName({ name: 'Lucidity' }, 'Lucidity Build'));
  const otherResource = { $: { name: 'keep_me' }, _: 'Existing resource' };
  const result = await app.mods.android.strings({
    ...app,
    modRequest: {},
    modResults: { resources: { string: [otherResource] } },
  });

  assert.equal(result.name, 'Lucidity');
  assert.deepEqual(result.modResults.resources.string.filter((item) => item.$.name === 'app_name'), [
    { $: { name: 'app_name' }, _: 'Lucidity Build' },
  ]);
  assert.deepEqual(result.modResults.resources.string.find((item) => item.$.name === 'keep_me'), otherResource);
});
