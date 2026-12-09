import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeAgentExecutor, isolatedClaudeEnv } from '@lucidity/runtime';
import { TOKEN_IDENTITY_LABEL } from '@lucidity/shared';
import { claudeCliSignedIn, claudeTokenAccepted, nativeAccountDriver } from './service.js';

/**
 * Smoke tests for everything we read from Claude, against a stand-in that prints what each Claude
 * answer has looked like. They need no network and no real Claude. When a Claude update changes an
 * answer's shape, the real shape goes into this file first, so the change shows up here and not in
 * someone's account page. Run the same checks against the installed binary with LUCIDITY_REAL_CLAUDE=1
 * (see realClaude.test.ts).
 */
const unix = { skip: process.platform === 'win32' };

type Answer = { stdout?: string; stderr?: string; code?: number };
type Script = { auth?: Answer; request?: Answer };

/** A `claude` that records how it was called, then answers `auth status` and the one-word request as scripted. */
function fakeClaude(script: Script) {
  const directory = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  const calls = join(directory, 'calls.jsonl'), binary = join(directory, 'claude');
  writeFileSync(join(directory, 'script.json'), JSON.stringify(script));
  writeFileSync(binary, `#!${process.execPath}
const fs = require('node:fs');
const script = JSON.parse(fs.readFileSync(${JSON.stringify(join(directory, 'script.json'))}, 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, token: process.env.CLAUDE_CODE_OAUTH_TOKEN, apiKey: process.env.ANTHROPIC_API_KEY, cwd: process.cwd() }) + '\\n');
const answer = (args[0] === 'auth' && args[1] === 'status' ? script.auth : args[0] === '-p' ? script.request : undefined) ?? { stderr: 'unexpected call', code: 2 };
if (answer.stdout) process.stdout.write(answer.stdout + '\\n');
if (answer.stderr) process.stderr.write(answer.stderr + '\\n');
process.exitCode = answer.code ?? 0;
`);
  chmodSync(binary, 0o755);
  return { binary, calls: () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '').split('\n').filter(Boolean).map(line => JSON.parse(line) as { args: string[]; token?: string; apiKey?: string; cwd: string }) };
}

const freshToken = () => `sk-ant-oat01-${randomUUID().replace(/-/g, '')}`;
const signedOut: Answer = { stdout: '{"loggedIn":false}', code: 1 };
const signedIn: Answer = { stdout: '{"loggedIn":true,"authMethod":"claude.ai","email":"person@example.com","subscriptionType":"max"}' };

/** A Claude that answers `accountInfo()` with what the SDK handed back, without starting a process. */
function accountInfo(info: Record<string, unknown>) {
  const query = (() => ({ accountInfo: async () => info, close() {}, return: async () => ({ done: true, value: undefined }) })) as never;
  return (options: ConstructorParameters<typeof ClaudeAgentExecutor>[0]) => new ClaudeAgentExecutor({ ...options, query });
}

function driver(info: Record<string, unknown>, claude: ReturnType<typeof fakeClaude>, token?: string) {
  return nativeAccountDriver(token, undefined, { binary: () => claude.binary, executor: accountInfo(info) });
}

// What `check` reads from accountInfo().

test('a signed-in account becomes an identity keyed by email and organization', unix, async () => {
  const claude = fakeClaude({ auth: signedIn });
  assert.deepEqual(await driver({ email: 'Person@Example.com', organization: 'Example Org', subscriptionType: 'Claude Max', apiProvider: 'firstParty' }, claude).check('claude', '/unused', false),
    { key: JSON.stringify(['person@example.com', 'Example Org']), label: 'Person@Example.com · Example Org', plan: 'Claude Max' });
  assert.deepEqual(await driver({ email: 'solo@example.com', subscriptionType: 'Claude Pro', apiProvider: 'firstParty' }, claude).check('claude', '/unused', false),
    { key: JSON.stringify(['solo@example.com', '']), label: 'solo@example.com', plan: 'Claude Pro' });
  assert.deepEqual(claude.calls(), [], 'a readable account asks nothing of the binary');
});

test('a plan label the allow-list has not seen is accepted, and "unknown" is not shown as a plan', unix, async () => {
  const claude = fakeClaude({ auth: signedIn });
  const ultra = await driver({ email: 'a@example.com', subscriptionType: 'Claude Ultra', apiProvider: 'firstParty' }, claude).check('claude', '/unused', false);
  assert.equal(ultra?.plan, 'Claude Ultra');
  const unknown = await driver({ email: 'a@example.com', tokenSource: 'claude.ai', subscriptionType: 'unknown', apiProvider: 'firstParty' }, claude).check('claude', '/unused', false);
  assert.equal(unknown?.plan, undefined);
});

test('"Claude API" means no subscription: signed in is an error, signed out is a sign-in prompt', unix, async () => {
  const info = { email: 'a@example.com', subscriptionType: 'Claude API', apiProvider: 'firstParty' };
  await assert.rejects(driver(info, fakeClaude({ auth: signedIn })).check('claude', '/unused', false), /subscription authentication/);
  assert.equal(await driver(info, fakeClaude({ auth: signedOut })).check('claude', '/unused', false), null);
  // When even the status answer cannot be read, the account is neither accepted nor called signed out.
  await assert.rejects(driver(info, fakeClaude({ auth: { stdout: 'not json', code: 0 } })).check('claude', '/unused', false), /subscription authentication/);
});

test('an account that cannot be identified is an error, not a guess', unix, async () => {
  await assert.rejects(driver({ subscriptionType: 'Claude Max', apiProvider: 'firstParty' }, fakeClaude({ auth: signedIn })).check('claude', '/unused', false), /did not identify this account/);
  assert.equal(await driver({ subscriptionType: 'Claude Max', apiProvider: 'firstParty' }, fakeClaude({ auth: signedOut })).check('claude', '/unused', false), null);
});

test('a token with no profile is tried with one request: accepted is an identity, a 401 is a sign-in prompt, anything else is an error', unix, async () => {
  const info = { tokenSource: 'CLAUDE_CODE_OAUTH_TOKEN', apiProvider: 'firstParty', subscriptionType: 'Claude Max' };
  const accepted = freshToken(), accepting = fakeClaude({ request: { stdout: '{"type":"result","is_error":false,"result":"ok"}' } });
  assert.deepEqual(await driver(info, accepting, accepted).check('claude', '/unused', true),
    { key: JSON.stringify(['token', createHash('sha256').update(accepted).digest('hex').slice(0, 16)]), label: TOKEN_IDENTITY_LABEL, plan: 'Claude Max' });
  const rejecting = fakeClaude({ request: { stdout: '{"type":"result","is_error":true,"api_error_status":401,"result":"Invalid bearer token"}' } });
  assert.equal(await driver(info, rejecting, freshToken()).check('claude', '/unused', true), null);
  const offline = fakeClaude({ request: { stdout: '{"type":"result","is_error":true,"api_error_status":null,"result":"API Error: Unable to connect to API (ECONNREFUSED)"}' } });
  await assert.rejects(driver(info, offline, freshToken()).check('claude', '/unused', true), /could not be reached/);
  // A pasted token is checked the same way for a separate account.
  const pasted = freshToken();
  assert.ok(await driver(info, accepting, undefined).check('claude', '/unused', false, pasted));
  assert.equal(accepting.calls().at(-1)?.token, pasted);
});

// What `claude auth status --json` has printed.

test('auth status: signed in, signed out and a token with no profile', unix, async () => {
  const env = isolatedClaudeEnv();
  assert.equal(await claudeCliSignedIn(fakeClaude({ auth: signedIn }).binary, env), true);
  assert.equal(await claudeCliSignedIn(fakeClaude({ auth: signedOut }).binary, env), false);
  const token = { stdout: '{"loggedIn":true,"authMethod":"oauth_token","tokenSource":"CLAUDE_CODE_OAUTH_TOKEN","apiProvider":"firstParty","loginExpiresAt":null}' };
  assert.equal(await claudeCliSignedIn(fakeClaude({ auth: token }).binary, env), true, 'no email and no expiry is still signed in');
});

test('auth status that cannot be read is an error, never "signed out"', unix, async () => {
  const env = isolatedClaudeEnv();
  for (const answer of [{ stdout: '{"loggedIn":false}', code: 0 }, { stdout: '', code: 1 }, { stdout: 'not json', code: 0 }, { stdout: '{"loggedIn":"yes"}', code: 0 },
    { stdout: '{"loggedIn":true}', code: 2 }, { stderr: 'boom', code: 3 }])
    await assert.rejects(claudeCliSignedIn(fakeClaude({ auth: answer }).binary, env), /Could not check the existing Claude Code sign-in/, JSON.stringify(answer));
});

test('auth status is asked with the flags the CLI documents and without the daemon\'s own token', unix, async () => {
  const claude = fakeClaude({ auth: signedIn });
  const before = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'sk-ant-oat01-must-not-leak';
  try { await claudeCliSignedIn(claude.binary, isolatedClaudeEnv()); }
  finally { if (before === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN; else process.env.CLAUDE_CODE_OAUTH_TOKEN = before; }
  assert.deepEqual(claude.calls().map(call => call.args), [['auth', 'status', '--json']]);
  assert.equal(claude.calls()[0]!.token, undefined);
});

// What the one-word request has answered.

test('the one-word request: accepted, a 401 or 403 is rejected, and the answer is cached briefly', unix, async () => {
  const token = freshToken(), claude = fakeClaude({ request: { stdout: '{"type":"result","is_error":false,"result":"ok"}' } });
  assert.equal(await claudeTokenAccepted(claude.binary, token), true);
  assert.equal(await claudeTokenAccepted(claude.binary, token), true);
  assert.equal(claude.calls().length, 1, 'a token that was just accepted is not sent again');
  for (const status of [401, 403])
    assert.equal(await claudeTokenAccepted(fakeClaude({ request: { stdout: `{"is_error":true,"api_error_status":${status}}` } }).binary, freshToken()), false);
});

test('the one-word request cannot reach Claude: every shape of that is an error, never a rejection', unix, async () => {
  const answers: Answer[] = [
    { stdout: '{"is_error":true,"api_error_status":null,"result":"API Error: Unable to connect to API (EPROTO)"}' },
    { stdout: '{"is_error":true,"api_error_status":529}' },
    { stdout: '{"is_error":true,"api_error_status":500}' },
    { stdout: '{"is_error":true}' },
    { stderr: 'API Error: getaddrinfo ENOTFOUND api.anthropic.com', code: 1 },
    { code: 137 },
    { stdout: 'Invalid API key', code: 1 },
    { stdout: '' },
  ];
  for (const answer of answers) {
    const outcome = await claudeTokenAccepted(fakeClaude({ request: answer }).binary, freshToken()).then(value => ({ value }), (error: Error) => ({ error: error.message }));
    assert.ok('error' in outcome, `${JSON.stringify(answer)} must not read as accepted or rejected, got ${JSON.stringify(outcome)}`);
  }
  await assert.rejects(claudeTokenAccepted(fakeClaude({ request: { stdout: '{"is_error":true,"api_error_status":null}' } }).binary, freshToken()), /could not be reached/);
  await assert.rejects(claudeTokenAccepted(fakeClaude({ request: { stdout: 'not json' } }).binary, freshToken()), /Could not read Claude/);
});

test('the one-word request is made with the token, the haiku model and JSON output, and no API key', unix, async () => {
  const token = freshToken(), claude = fakeClaude({ request: { stdout: '{"is_error":false}' } });
  const before = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-api03-must-not-leak';
  try { await claudeTokenAccepted(claude.binary, token); }
  finally { if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before; }
  const [call] = claude.calls();
  assert.equal(call!.args[0], '-p');
  for (const pair of [['--model', 'haiku'], ['--output-format', 'json'], ['--max-turns', '1']])
    assert.equal(call!.args[call!.args.indexOf(pair[0]!) + 1], pair[1], `${pair[0]} ${pair[1]}`);
  assert.equal(call!.token, token);
  assert.equal(call!.apiKey, undefined, 'API-key billing must stay off');
});
