import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchReleaseCatalog, releaseFeedUrl } from './feed.js';

const url = 'https://updates.example.com/stable.json';
test('feed accepts only credential-free HTTPS bootstrap URLs', () => {
  assert.equal(releaseFeedUrl(url).href, url);
  for (const value of ['http://updates.example.com', 'file:///tmp/catalog', 'https://user:secret@example.com',
    `${url}?token=secret`, `${url}#fragment`, 'invalid']) assert.throws(() => releaseFeedUrl(value));
});

test('feed disables credentials and redirects and preserves signed UTF-8 bytes across chunks', async () => {
  const bytes = Buffer.from('{"label":"café"}');
  const result = await fetchReleaseCatalog(url, { fetch: async (input, options) => {
    assert.equal(String(input), url);
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
    assert.ok(options?.signal);
    return new Response(new ReadableStream({ start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    } }));
  } });
  assert.equal(result, bytes.toString('utf8'));
});

test('feed rejects advertised oversize, HTTP failure and unexpected redirects, cancelling bodies', async () => {
  for (const kind of ['oversize', 'failure', 'redirect']) {
    let cancelled = false;
    const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
      status: kind === 'failure' ? 503 : 200,
      headers: kind === 'oversize' ? { 'content-length': String(128 * 1024 + 1) } : {},
    });
    if (kind === 'redirect') Object.defineProperty(response, 'redirected', { value: true });
    await assert.rejects(fetchReleaseCatalog(url, { fetch: async () => response }), /unavailable/);
    assert.equal(cancelled, true);
  }
});

test('feed bounds streamed data even when content length lies', async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); },
    cancel() { cancelled = true; },
  }), { headers: { 'content-length': '1' } });
  await assert.rejects(fetchReleaseCatalog(url, { fetch: async () => response }), /size limit/);
  assert.equal(cancelled, true);
});

test('feed allows the exact byte limit and rejects empty responses', async () => {
  assert.equal((await fetchReleaseCatalog(url, { fetch: async () => new Response('a'.repeat(128 * 1024)) })).length, 128 * 1024);
  await assert.rejects(fetchReleaseCatalog(url, { fetch: async () => new Response(null) }), /unavailable/);
});

test('shutdown abort propagates to the feed and prevents an already-cancelled fetch', async () => {
  const controller = new AbortController();
  const pending = fetchReleaseCatalog(url, { signal: controller.signal, fetch: async (_input, options) => {
    return new Promise<Response>((_resolve, reject) => {
      options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason), { once: true });
    });
  } });
  controller.abort(new Error('stopping'));
  await assert.rejects(pending, /stopping/);
  await assert.rejects(fetchReleaseCatalog(url, { signal: controller.signal, fetch: async () => {
    assert.fail('already-aborted fetch must not run');
  } }), /stopping/);
});
