import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { DaemonRelease } from '@lucidity/shared';
import { downloadDaemonRelease } from './download.js';

const bytes = randomBytes(512 * 1024 + 53);
const platform = `${process.platform}-${process.arch}` as DaemonRelease['platforms'][number];
const artifact = { archiveUrl: 'https://updates.example.com/runtime.tgz', bytes: bytes.length,
  integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` };
const release: DaemonRelease = {
  version: '1.0.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-1.0.0.tgz',
  bytes: 1, integrity: `sha512-${Buffer.alloc(64).toString('base64')}`, platforms: [platform],
  runtimeArchives: { [platform]: artifact }, nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1,
};

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'lucidity-download-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'runtime.tgz');
  await writeFile(path, 'previous');
  return { path, dir, checkPrevious: async () => {
    assert.equal(await readFile(path, 'utf8'), 'previous');
    assert.deepEqual(await readdir(dir), ['runtime.tgz']);
  } };
}

function range(offset: number) { return `bytes ${offset}-${bytes.length - 1}/${bytes.length}`; }

test('a broken HTTP stream resumes at the written byte across a temporary outage', async t => {
  const { path, dir } = await fixture(t);
  const prefix = 193_481;
  const ranges: (string | undefined)[] = [];
  const server = createServer((request, response) => {
    ranges.push(request.headers.range);
    if (ranges.length === 1) {
      response.writeHead(200, { 'Content-Length': bytes.length });
      response.write(bytes.subarray(0, prefix), () => setTimeout(() => response.destroy(), 30));
    } else if (ranges.length === 2) {
      response.writeHead(503).end();
    } else {
      response.writeHead(206, { 'Content-Range': range(prefix), 'Content-Length': bytes.length - prefix });
      response.end(bytes.subarray(prefix));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await downloadDaemonRelease(release, path, { assembled: true, fetch: async (url, init) => {
    assert.equal(url, artifact.archiveUrl);
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, 'error');
    assert.equal(await readFile(path, 'utf8'), 'previous');
    return fetch(`http://127.0.0.1:${address.port}/fixture`, init);
  } });
  assert.deepEqual(ranges, [undefined, `bytes=${prefix}-`, `bytes=${prefix}-`]);
  assert.deepEqual(await readFile(path), bytes);
  assert.deepEqual(await readdir(dir), ['runtime.tgz']);
});

test('a server ignoring Range replaces the prefix, even after another interruption', async t => {
  const { path } = await fixture(t);
  const ranges: (string | null)[] = [];
  await downloadDaemonRelease(release, path, { assembled: true, fetch: async (_, init) => {
    ranges.push(new Headers(init?.headers).get('Range'));
    if (ranges.length === 1) return new Response(Buffer.alloc(130));
    if (ranges.length === 2) return new Response(bytes.subarray(0, 37));
    return new Response(bytes.subarray(37), { status: 206, headers: { 'Content-Range': range(37) } });
  } });
  assert.deepEqual(ranges, [null, 'bytes=130-', 'bytes=37-']);
  assert.deepEqual(await readFile(path), bytes);
});

test('invalid ranges, lengths, encodings and corrupt joins cannot publish or trigger further retries', async t => {
  const { path, checkPrevious } = await fixture(t);
  const offset = 151;
  const remainder = bytes.subarray(offset);
  const partial = (value: string, headers: Record<string, string> = {}) =>
    new Response(remainder, { status: 206, headers: { 'Content-Range': value, ...headers } });
  for (const response of [
    () => new Response(remainder, { status: 206 }),
    () => partial(range(offset - 1)),
    () => partial(`bytes ${offset}-${bytes.length}/${bytes.length}`),
    () => partial(`bytes ${offset}-${bytes.length - 1}/*`),
    () => partial(`bytes ${offset}-${bytes.length - 1}/${bytes.length + 1}`),
    () => partial(range(offset), { 'Content-Length': String(bytes.length) }),
    () => partial(range(offset), { 'Content-Encoding': 'gzip' }),
    () => new Response(bytes, { headers: { 'Content-Range': range(offset) } }),
    () => new Response(null, { status: 416 }),
    () => new Response(Buffer.alloc(remainder.length), { status: 206, headers: { 'Content-Range': range(offset) } }),
  ]) {
    let calls = 0;
    await assert.rejects(downloadDaemonRelease(release, path, { assembled: true, fetch: async () =>
      ++calls === 1 ? new Response(bytes.subarray(0, offset)) : response() }), /range|size|encoding|expected archive|integrity/);
    assert.equal(calls, 2);
    await checkPrevious();
  }
});

test('redirects, unsolicited partial responses and permanent HTTP errors fail on the first request', async t => {
  const { path, checkPrevious } = await fixture(t);
  for (const response of [
    new Response(null, { status: 307, headers: { Location: 'https://other.example.com' } }),
    Object.defineProperty(new Response(bytes), 'redirected', { value: true }),
    new Response(bytes, { status: 206, headers: { 'Content-Range': range(0) } }),
    new Response(null, { status: 403 }),
  ]) {
    let calls = 0;
    await assert.rejects(downloadDaemonRelease(release, path, { assembled: true, fetch: async () => {
      calls++;
      return response;
    } }));
    assert.equal(calls, 1);
    await checkPrevious();
  }
});

test('a stalled stream is cancelled and the next attempt uses only the committed prefix', async t => {
  const { path } = await fixture(t);
  let cancelled = false;
  const ranges: (string | null)[] = [];
  await downloadDaemonRelease(release, path, { assembled: true, idleTimeoutMs: 150, fetch: async (_, init) => {
    ranges.push(new Headers(init?.headers).get('Range'));
    if (ranges.length === 1) throw new TypeError('fetch failed');
    if (ranges.length === 2) return new Response(new ReadableStream({
      start(controller) { controller.enqueue(bytes.subarray(0, 4096)); },
      cancel() { cancelled = true; },
    }));
    return new Response(bytes.subarray(4096), { status: 206, headers: { 'Content-Range': range(4096) } });
  } });
  assert.equal(cancelled, true);
  assert.deepEqual(ranges, [null, null, 'bytes=4096-']);
  assert.deepEqual(await readFile(path), bytes);
});

test('transient failures exhaust one bounded budget and leave no partial', async t => {
  const { path, checkPrevious } = await fixture(t);
  let calls = 0;
  await assert.rejects(downloadDaemonRelease(release, path, { assembled: true, fetch: async () => {
    calls++;
    return new Response(null, { status: 502 });
  } }), /502/);
  assert.equal(calls, 4);
  await checkPrevious();
});

test('caller cancellation interrupts a pending read and excludes a concurrent writer until cleanup', async t => {
  const { path, checkPrevious } = await fixture(t);
  const controller = new AbortController();
  let waiting!: () => void;
  const reading = new Promise<void>(resolve => { waiting = resolve; });
  let calls = 0;
  const first = downloadDaemonRelease(release, path, { assembled: true, signal: controller.signal, fetch: async () => {
    calls++;
    return new Response(new ReadableStream({ pull() { waiting(); } }, { highWaterMark: 0 }));
  } });
  await reading;
  await assert.rejects(downloadDaemonRelease(release, path, { assembled: true, fetch: async () => new Response(bytes) }), /in progress/);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(calls, 1);
  await checkPrevious();
  await downloadDaemonRelease(release, path, { assembled: true, fetch: async () => new Response(bytes) });
  assert.deepEqual(await readFile(path), bytes);
});

test('an external deadline during backoff stops retries and never adopts a stale partial', async t => {
  const { dir, path } = await fixture(t);
  const stale = join(dir, 'runtime.tgz.stale.partial');
  await writeFile(stale, 'untrusted');
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(downloadDaemonRelease(release, path, { assembled: true, signal: controller.signal, fetch: async (_, init) => {
    calls++;
    assert.equal(new Headers(init?.headers).has('Range'), false);
    setImmediate(() => controller.abort(new DOMException('Deadline', 'TimeoutError')));
    return new Response(null, { status: 429 });
  } }), /abort|Deadline/i);
  assert.equal(calls, 1);
  assert.equal(await readFile(stale, 'utf8'), 'untrusted');
  assert.equal(await readFile(path, 'utf8'), 'previous');
  assert.deepEqual((await readdir(dir)).sort(), ['runtime.tgz', 'runtime.tgz.stale.partial']);
});
