import test from 'node:test';
import assert from 'node:assert/strict';
import { HOSTED_API_URL, LEGACY_HOSTED_API_URL, isHostedApiUrl } from './constants.js';

test('both names of the hosted API count as the hosted API', () => {
  assert.equal(HOSTED_API_URL, 'https://api.lucidity.build');
  for (const url of [HOSTED_API_URL, LEGACY_HOSTED_API_URL, `${HOSTED_API_URL}/`, `${LEGACY_HOSTED_API_URL}/`])
    assert.equal(isHostedApiUrl(url), true, url);
  for (const url of ['https://lucidity.build', 'http://api.lucidity.build', 'https://api.lucidity.build.example.com', 'http://localhost:3001'])
    assert.equal(isHostedApiUrl(url), false, url);
});
