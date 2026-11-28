import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { importAttachment } from './artifacts.js';
import { localDaemonRequest } from '../localDaemon.js';

const attachment = { id: '0192f3a0-0000-7000-8000-000000000001', name: 'shot.png', mediaType: 'image/png', size: 7, sha256: 'a'.repeat(64), origin: 'generated' as const };

test('attach_file imports through the local daemon and returns an attachment receipt', async () => {
  const calls: unknown[] = [];
  const receipt = await importAttachment({ path: '/repo/shot.png', caption: 'After the fix' }, async (endpoint, body) => { calls.push([endpoint, body]); return { attachment }; });
  assert.deepEqual(receipt, { type: 'lucidity.attachment', attachment });
  assert.deepEqual(calls, [['attachments/import', { path: '/repo/shot.png', caption: 'After the fix' }]]);
  await assert.rejects(importAttachment({ path: '/repo/x' }, async () => ({ attachment: { ...attachment, name: '../escape' } })), /name/i);
  await assert.rejects(importAttachment({ path: '/repo/x' }, async () => { throw new Error('Copy this output into the coding checkout before attaching it.'); }), /coding checkout/);
});

test('imports carry the paired computer id to the loopback route and report missing endpoint identity without assuming daemon shutdown', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-mcp-attach-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.json');
  const prior = { ...process.env };
  t.after(() => {
    for (const key of ['LUCIDITY_API_KEY', 'LUCIDITY_API_URL']) {
      if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key];
    }
  });
  const apiKey = 'test';
  Object.assign(process.env, { LUCIDITY_API_KEY: apiKey, LUCIDITY_API_URL: 'https://fixture.invalid' });
  writeFileSync(path, JSON.stringify({ chatPort: 12345, apiUrl: 'https://fixture.invalid', apiKey }));
  writeFileSync(join(dir, 'chat-token'), 'test-local-token');
  writeFileSync(join(dir, 'editor-endpoint.json'), JSON.stringify({ version: 1, computerId: 'paired', port: 12345 }));
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:12345/attachments/import');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer test-local-token');
    assert.equal(headers.get('X-Lucidity-Computer'), 'paired');
    assert.equal(headers.get('X-Lucidity-Account'), createHash('sha256').update(`https://fixture.invalid\n${apiKey}`).digest('hex'), 'the pairing key digest proves the account');
    assert.deepEqual(JSON.parse(String(options?.body)), { path: '/repo/shot.png' });
    return Response.json({ attachment });
  };
  assert.deepEqual(await localDaemonRequest('attachments/import', { path: '/repo/shot.png' }, path, request), { attachment });
  rmSync(join(dir, 'editor-endpoint.json'));
  await assert.rejects(localDaemonRequest('attachments/import', { path: '/repo/shot.png' }, path, request), /endpoint identity could not be read/);
});

test('an import rejects an account change before copying and before returning its receipt', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-mcp-attach-account-'));
  const prior = { ...process.env };
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const key of ['LUCIDITY_API_KEY', 'LUCIDITY_API_URL']) {
      if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key];
    }
  });
  const config = { apiKey: 'fixture', apiUrl: 'https://fixture.invalid' };
  const path = join(dir, 'config.json');
  Object.assign(process.env, { LUCIDITY_API_KEY: config.apiKey, LUCIDITY_API_URL: config.apiUrl });
  writeFileSync(join(dir, 'chat-token'), 'local-token');
  writeFileSync(join(dir, 'editor-endpoint.json'), JSON.stringify({ version: 1, computerId: 'paired' }));
  let calls = 0;
  const request: typeof fetch = async () => { calls++; return Response.json({ attachment }); };
  writeFileSync(path, JSON.stringify({ ...config, apiUrl: 'https://other.invalid' }));
  await assert.rejects(localDaemonRequest('attachments/import', {}, path, request), /another account/);
  assert.equal(calls, 0);
  writeFileSync(path, JSON.stringify(config));
  await assert.rejects(localDaemonRequest('attachments/import', {}, path, async () => {
    writeFileSync(path, JSON.stringify({ ...config, apiKey: 'new-account' }));
    return Response.json({ attachment });
  }), /another account/);
});
