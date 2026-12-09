import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { ClaudeAgentExecutor, claudeLoginBinary, isolatedClaudeEnv } from '@lucidity/runtime';
import { claudeCliSignedIn, claudeTokenAccepted, nativeAccountDriver } from './service.js';

/**
 * The same questions fakeClaude.test.ts asks, put to the Claude installed with the Agent SDK. Run
 * them after a Claude or SDK update, on the computer that is signed in:
 *
 *   LUCIDITY_REAL_CLAUDE=1 node --import tsx --test src/providerAccounts/realClaude.test.ts
 *
 * Nothing here starts a model request, except the last test, which makes the one-word request and
 * only runs when CLAUDE_CODE_OAUTH_TOKEN is also set in the environment. No token is read from the
 * daemon's configuration, and none is printed.
 */
const real = process.env.LUCIDITY_REAL_CLAUDE === '1' ? {} : { skip: 'set LUCIDITY_REAL_CLAUDE=1 to run against the installed claude' };
const run = promisify(execFile);

test('auth status --json still has the shape and exit code we read', real, async () => {
  const binary = claudeLoginBinary(), env = isolatedClaudeEnv();
  const answer = await run(binary, ['auth', 'status', '--json'], { env, cwd: homedir(), timeout: 10_000 })
    .then(({ stdout }) => ({ stdout, code: 0 }), (error: { stdout?: string; code?: number }) => ({ stdout: error.stdout ?? '', code: error.code }));
  const status = JSON.parse(answer.stdout) as { loggedIn?: unknown };
  assert.equal(typeof status.loggedIn, 'boolean', 'auth status must keep reporting loggedIn as a boolean');
  assert.equal(answer.code, status.loggedIn ? 0 : 1, 'signed in exits 0 and signed out exits 1');
  assert.equal(typeof await claudeCliSignedIn(binary, env), 'boolean');
});

test('the account the SDK reports still satisfies the subscription check and becomes an identity', real, async t => {
  if (!await claudeCliSignedIn(claudeLoginBinary(), isolatedClaudeEnv()).catch(() => false)) return t.skip('this computer is not signed in to Claude');
  const executor = new ClaudeAgentExecutor();
  try {
    const account = await executor.account();
    assert.equal(account.apiProvider, 'firstParty');
    assert.match(account.subscriptionType ?? '', /^Claude \S/, 'the plan label is "Claude <plan>"');
  } finally { await executor.dispose(); }
  const identity = await nativeAccountDriver().check('claude', homedir(), true);
  assert.ok(identity && identity.key && identity.label, 'a signed-in computer must come back as an identity');
});

test('the one-word request still answers a token we hold', { skip: real.skip ?? (process.env.CLAUDE_CODE_OAUTH_TOKEN ? false : 'set CLAUDE_CODE_OAUTH_TOKEN as well to make the request') }, async () => {
  assert.equal(await claudeTokenAccepted(claudeLoginBinary(), process.env.CLAUDE_CODE_OAUTH_TOKEN!), true);
});
