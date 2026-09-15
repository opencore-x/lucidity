import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createGitHubCallbackCompleter,
  githubConnectionErrorMessage,
  githubContributionScope,
  parseGitHubCallback,
} from './githubConnection';

const state = 's'.repeat(43);
const callback = `lucidity://github-connect?code=returned-code&state=${state}`;

test('a valid callback carries only the authorization code and state', () => {
  assert.deepEqual(parseGitHubCallback(callback), { code: 'returned-code', state });
});

test('missing, duplicate, malformed, or unrelated callbacks cannot complete a connection', () => {
  for (const url of [
    'bad-url',
    'lucidity://github-connect',
    callback.replace('lucidity:', 'https:'),
    callback + '&code=another',
    callback + '#fragment',
    callback.replace(state, 'short'),
    callback + '&error=server_error',
  ]) {
    assert.throws(() => parseGitHubCallback(url), /Invalid GitHub callback/);
  }
});

test('denying GitHub access is explained without exposing provider details', () => {
  assert.throws(
    () => parseGitHubCallback('lucidity://github-connect?error=access_denied'),
    /not granted/
  );
  assert.equal(
    githubConnectionErrorMessage(new Error('private token=secret')),
    'Could not connect GitHub. Please try again.'
  );
  assert.equal(
    githubConnectionErrorMessage(new Error('GitHub connection is not available yet.')),
    'GitHub connection is not available yet.'
  );
});

test('browser and router callbacks complete once, but never share a result across Lucidity users', async () => {
  let calls = 0;
  const complete = createGitHubCallbackCompleter(async (data) => {
    calls++;
    return data;
  });
  const warm = complete('api:alice', callback);
  const cold = complete('api:alice', callback);
  assert.equal(warm, cold);
  await Promise.all([warm, cold]);
  assert.equal(calls, 1);
  await complete('api:bob', callback);
  assert.equal(calls, 2);
});

test('failed duplicate callbacks also share a single attempt', async () => {
  let calls = 0;
  const complete = createGitHubCallbackCompleter(async () => {
    calls++;
    throw new Error('failed');
  });
  await Promise.all([
    assert.rejects(complete('alice', callback)),
    assert.rejects(complete('alice', callback)),
  ]);
  assert.equal(calls, 1);
});

test('contribution storage is isolated by API, Lucidity user, and connection revision', () => {
  const a = githubContributionScope('dev', 'alice', 'github-one');
  assert.notEqual(a, githubContributionScope('prod', 'alice', 'github-one'));
  assert.notEqual(a, githubContributionScope('dev', 'bob', 'github-one'));
  assert.notEqual(a, githubContributionScope('dev', 'alice', 'github-two'));
  assert.equal(githubContributionScope('dev', 'alice', null), null);
  assert.equal(githubContributionScope('dev', null, 'github-one'), null);
});
