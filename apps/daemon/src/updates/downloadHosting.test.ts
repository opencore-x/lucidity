import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const hasOpenssl = (() => { try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const run = promisify(execFile);

/** Runtime archives are served by an R2 custom domain. This checks the real downloader
 * over TLS against a server that answers the way R2 does. */
test('the downloader accepts an R2-style HTTPS host and resumes with a range', { skip: !hasOpenssl }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-hosting-'));
  const keyFile = join(directory, 'key.pem'), certFile = join(directory, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyFile, '-out', certFile,
    '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const archive = randomBytes(1024 * 1024);
  const requests: string[] = [];
  const server = createServer({ key: await readFile(keyFile), cert: await readFile(certFile) }, (request, response) => {
    const [, mode] = request.url!.split('/');
    const start = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
    requests.push(`${mode} ${request.headers.range ?? 'whole'} ${request.headers['accept-encoding']}`);
    if (mode === 'redirect') { response.writeHead(302, { location: '/ok/a.tgz' }).end(); return; }
    response.writeHead(start ? 206 : 200, {
      'content-type': 'application/gzip', 'content-length': archive.length - start, 'accept-ranges': 'bytes',
      'cache-control': 'public, max-age=31536000, immutable', etag: '"0123456789abcdef0123456789abcdef-4"',
      ...(start ? { 'content-range': `bytes ${start}-${archive.length - 1}/${archive.length}` } : {}),
      ...(mode === 'encoded' ? { 'content-encoding': 'gzip' } : {}),
    });
    if (mode === 'dropped' && !start) response.write(archive.subarray(0, archive.length / 2), () => response.socket!.destroy());
    else response.end(archive.subarray(start));
  });
  try {
    await new Promise<void>(resolve => server.listen(0, resolve));
    const script = `
      import { downloadDaemonRelease } from './src/updates/download.ts';
      import { readFile } from 'node:fs/promises';
      const [base, bytes, integrity, directory] = process.argv.slice(1);
      const platform = process.platform + '-' + process.arch;
      const results = {};
      for (const mode of ['ok', 'dropped', 'encoded', 'redirect']) {
        const release = { version: '0.20.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.20.0.tgz',
          integrity, bytes: Number(bytes), platforms: [platform], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1,
          runtimeArchives: { [platform]: { archiveUrl: base + '/' + mode + '/lucidity.tgz', bytes: Number(bytes), integrity } } };
        try {
          await downloadDaemonRelease(release, directory + '/' + mode, { assembled: true });
          results[mode] = (await readFile(directory + '/' + mode)).length;
        } catch (error) { results[mode] = error.message; }
      }
      console.log(JSON.stringify(results));`;
    const { stdout } = await run(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script,
      `https://localhost:${(server.address() as AddressInfo).port}`, String(archive.length),
      `sha512-${createHash('sha512').update(archive).digest('base64')}`, directory],
    { env: { ...process.env, NODE_EXTRA_CA_CERTS: certFile } });
    const results = JSON.parse(stdout);
    assert.equal(results.ok, archive.length);
    assert.equal(results.dropped, archive.length);
    assert.equal(results.encoded, 'Unexpected release download encoding');
    assert.match(String(results.redirect), /fetch failed|redirect/i);
    assert.deepEqual(requests.slice(0, 2), ['ok whole identity', 'dropped whole identity']);
    // Node repeats identity on range requests.
    assert.match(requests[2]!, /^dropped bytes=\d+- identity(, identity)?$/);
    assert.equal(requests.filter(request => request.startsWith('ok ')).length, 1, 'the redirect was not followed');
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(directory, { recursive: true, force: true });
  }
});
