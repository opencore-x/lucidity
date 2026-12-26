import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { archiveUrl } from './plan.mjs';
import { checkPublicEdges, publishArchives } from './publish.mjs';
import { r2Client, signRequest } from './r2.mjs';

// Worked examples from the AWS Signature Version 4 documentation for S3.
test('requests are signed as S3 expects', () => {
  const credentials = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z') };
  const signature = (url, headers) => /Signature=(\w+)$/.exec(signRequest({ method: 'GET', url: new URL(url), headers, ...credentials }).authorization)[1];
  assert.equal(signature('https://examplebucket.s3.amazonaws.com/test.txt', { range: 'bytes=0-9' }),
    'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  assert.equal(signature('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'),
    '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
});

/** An S3 bucket in memory, behind the real client. */
function bucket({ dropParts = 0, loseCompleteReply = false } = {}) {
  const objects = new Map(), recorded = new Map(), uploads = new Map(), requests = [];
  let pending;
  const fetch = async (url, { method, headers, body }) => {
    const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/')), query = url.searchParams;
    requests.push(`${method} ${key} ${url.search}`);
    assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=id\//);
    if (method === 'GET') return new Response(`<ListBucketResult>${[...objects].map(([name, data]) =>
      `<Contents><Key>${name}</Key><Size>${data.length}</Size></Contents>`).join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`);
    if (method === 'HEAD') return new Response(null, objects.has(key)
      ? { headers: { 'content-length': String(objects.get(key).length), 'x-amz-meta-sha512': recorded.get(key) ?? '' } } : { status: 404 });
    if (query.has('uploads')) { uploads.set('u1', []); pending = headers['x-amz-meta-sha512']; return new Response('<r><UploadId>u1</UploadId></r>'); }
    if (method === 'PUT') {
      if (dropParts-- > 0) throw new TypeError('fetch failed');
      assert.equal(headers['content-md5'], createHash('md5').update(body).digest('base64'));
      uploads.get(query.get('uploadId'))[query.get('partNumber') - 1] = Buffer.from(body);
      return new Response('', { headers: { etag: `"part-${query.get('partNumber')}"` } });
    }
    if (method === 'DELETE') {
      if (query.has('uploadId')) uploads.delete(query.get('uploadId'));
      else objects.delete(key);
      return new Response(null, { status: 204 });
    }
    assert.equal(headers['if-none-match'], '*');
    if (objects.has(key)) return new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 412 });
    objects.set(key, Buffer.concat(uploads.get(query.get('uploadId'))));
    recorded.set(key, pending);
    uploads.delete(query.get('uploadId'));
    if (loseCompleteReply) { loseCompleteReply = false; throw new TypeError('fetch failed'); }
    return new Response('<CompleteMultipartUploadResult/>');
  };
  const client = r2Client({ accountId: 'a', bucket: 'b', accessKeyId: 'id', secretAccessKey: 'secret', fetch, wait: async () => {}, partBytes: 4 });
  return { objects, recorded, uploads, requests, client };
}

async function release(run, { url } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-publish-'));
  try {
    const data = Buffer.from('a runtime archive'), path = join(directory, 'runtime.tgz');
    await writeFile(path, data);
    const artifact = { archiveUrl: url ?? archiveUrl('0.20.0', 'darwin-arm64'), bytes: data.length,
      integrity: `sha512-${createHash('sha512').update(data).digest('base64')}` };
    const input = { release: { version: '0.20.0', platforms: ['darwin-arm64'], runtimeArchives: { 'darwin-arm64': artifact } },
      files: { '0.20.0:darwin-arm64': path }, log: () => {} };
    await run({ input, data, path, key: 'computer-releases/0.20.0/lucidity-0.20.0-darwin-arm64.tgz' });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

test('a dry run writes nothing', () => release(async ({ input }) => {
  const { client, requests } = bucket();
  await publishArchives({ ...input, client, verify: assert.fail, apply: false });
  assert.deepEqual(requests.map(request => request.split(' ')[0]), ['GET']);
}));

test('publishing uploads in parts through dropped connections, then verifies the public address', () => release(async ({ input, data, key }) => {
  const { client, objects, recorded } = bucket({ dropParts: 2 });
  const verified = [], lines = [];
  await publishArchives({ ...input, client, verify: async artifact => verified.push(artifact.archiveUrl), apply: true,
    log: line => lines.push(line) });
  assert.deepEqual(objects.get(key), data);
  assert.equal(recorded.get(key), input.release.runtimeArchives['darwin-arm64'].integrity);
  assert.deepEqual(verified, [input.release.runtimeArchives['darwin-arm64'].archiveUrl]);
  assert.match(lines.at(-1), /gh workflow run verify-daemon-archives\.yml -f version=0\.20\.0 -f digest=[0-9a-f]{64}/);
}));

test('a lost completion reply still ends in verification', () => release(async ({ input, data, key }) => {
  const { client, objects } = bucket({ loseCompleteReply: true });
  let verified = 0;
  await publishArchives({ ...input, client, verify: async () => verified++, apply: true });
  assert.deepEqual(objects.get(key), data);
  assert.equal(verified, 1);
}));

test('a rerun skips the upload and a different object is never replaced', () => release(async ({ input, data, key }) => {
  const { client, objects, recorded, requests } = bucket();
  objects.set(key, data);
  await assert.rejects(publishArchives({ ...input, client, verify: assert.fail, apply: true }), /never replaced/);
  recorded.set(key, input.release.runtimeArchives['darwin-arm64'].integrity);
  requests.length = 0;
  await publishArchives({ ...input, client, verify: async () => {}, apply: true });
  assert(requests.every(request => /^(GET|HEAD) /.test(request)));
  objects.set(key, Buffer.from('something else'));
  await assert.rejects(publishArchives({ ...input, client, verify: assert.fail, apply: true }), /never replaced/);
  assert.equal(objects.get(key).toString(), 'something else');
}));

test('an object that appears during the upload is left alone', () => release(async ({ input, key, path, data }) => {
  const { client, objects, uploads } = bucket();
  objects.set(key, Buffer.from('first writer'));
  await assert.rejects(client.upload(key, path, data.length, 'sha512-x'), /412 PreconditionFailed/);
  assert.equal(objects.get(key).toString(), 'first writer');
  assert.equal(uploads.size, 0);
}));

test('publishing stops before the bucket would pass 8 GB', () => release(async ({ input }) => {
  const client = { list: async () => [{ key: 'other', bytes: 8e9 }], upload: assert.fail };
  await assert.rejects(publishArchives({ ...input, client, verify: assert.fail, apply: true }), /would pass 8\.00 GB/);
}));

test('a declaration or file that does not match the plan is refused before any request', async () => {
  const client = { list: assert.fail };
  await release(async ({ input }) => assert.rejects(publishArchives({ ...input, client, apply: true }), /another address/),
    { url: 'https://api.lucidity.build/computer-releases/0.20.0/lucidity-0.20.0-darwin-arm64.tgz' });
  await release(async ({ input, path }) => {
    await writeFile(path, 'a runtime archivX');
    await assert.rejects(publishArchives({ ...input, client, apply: true }), /SHA-512 differs/);
  });
});

test('the public address is checked by its size and both ends, not a full download', () => release(async ({ input, data, path }) => {
  const artifact = input.release.runtimeArchives['darwin-arm64'];
  const serve = (body, extra = {}) => async (url, { headers, redirect }) => {
    assert.equal(redirect, 'manual');
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.range).map(Number);
    return new Response(body.subarray(start, end + 1), { status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${body.length}`, ...extra } });
  };
  const check = fetch => checkPublicEdges(artifact, path, { fetch, wait: async () => {} });
  await check(serve(data));
  await assert.rejects(check(serve(Buffer.from('a runtime archivX'))), /different bytes/);
  await assert.rejects(check(serve(Buffer.concat([data, data]))), /range bytes 0-16\/34/);
  await assert.rejects(check(serve(data, { 'content-encoding': 'gzip' })), /encoding gzip/);
  await assert.rejects(check(async () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.test/' } })), /HTTP 302/);
  await assert.rejects(check(async () => new Response(data)), /HTTP 200/);
}));
