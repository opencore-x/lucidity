import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as https } from 'node:https';
import { createServer as tcp } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const directory = mkdtempSync(join(tmpdir(), 'ios-lan-'));
const run = (command, args) => execFileSync(command, args, { cwd: directory, stdio: 'pipe' });
const path = name => fileURLToPath(new URL(name, import.meta.url));
const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-pkeyopt', 'ec_param_enc:named_curve', '-nodes'];
const sockets = new Set();
let listener;
async function serve(server) {
  listener = server;
  listener.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  return listener.address().port;
}
async function close() {
  for (const socket of sockets) socket.destroy();
  await new Promise(resolve => listener.close(resolve));
  listener = undefined;
}

try {
  writeFileSync(join(directory, 'ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\n' +
    '[ca]\nbasicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign,cRLSign\n');
  run('openssl', ['req', '-x509', '-sha256', '-days', '1', ...key, '-subj', '/CN=Fixture CA',
    '-config', 'ca.cnf', '-keyout', 'ca.key', '-out', 'ca.pem']);
  for (const [name, usage] of [['host', 'serverAuth'], ['rotated', 'serverAuth'], ['client', 'clientAuth']]) {
    run('openssl', ['req', '-new', ...key, '-subj', '/CN=fixture.local', '-keyout', name + '.key', '-out', name + '.csr']);
    writeFileSync(join(directory, 'extensions'), 'basicConstraints=critical,CA:false\nkeyUsage=digitalSignature\n' +
      `extendedKeyUsage=${usage}\nsubjectAltName=DNS:fixture.local\n`);
    run('openssl', ['x509', '-req', '-sha256', '-days', '1', '-in', name + '.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
      '-CAcreateserial', '-extfile', 'extensions', '-out', name + '.pem']);
  }
  run('openssl', ['req', '-x509', '-sha256', '-days', '1', ...key, '-subj', '/CN=Other CA',
    '-config', 'ca.cnf', '-keyout', 'other.key', '-out', 'other.pem']);
  for (const name of ['ca', 'other', 'host', 'rotated', 'client']) {
    run('openssl', ['x509', '-in', name + '.pem', '-outform', 'DER', '-out', name + '.der']);
  }
  run('openssl', ['pkcs12', '-export', '-inkey', 'client.key', '-in', 'client.pem', '-out', 'client.p12', '-passout', 'pass:fixture']);
  const executable = join(directory, 'fixture');
  run('xcrun', ['swiftc', '-swift-version', '5', '-module-cache-path', join(directory, 'cache'),
    path('../ios/PairedLanCertificateValidity.swift'),
    path('../ios/PairedLanEnrollmentLookup.swift'),
    path('../ios/PairedLanHTTPS.swift'), path('IOSLoopbackFixture.swift'), '-o', executable]);
  const enrollments = join(directory, 'enrollments');
  run('xcrun', ['swiftc', '-swift-version', '5', '-module-cache-path', join(directory, 'cache'),
    ...['CertificateValidity', 'EnrollmentLookup', 'HTTPS', 'AppleIdentity', 'AppleEnrollment']
      .map(name => path(`../ios/PairedLan${name}.swift`)),
    path('IOSEnrollmentFixture.swift'), '-o', enrollments]);
  run(enrollments, [directory]);
  const read = name => readFileSync(join(directory, name));
  const settings = name => ({ key: read(name + '.key'), cert: read(name + '.pem'), ca: read('ca.pem'), minVersion: 'TLSv1.3' });
  let reads = 0;
  let withdraw = false;
  let expireCertificate = false;
  const handler = async (req, res) => {
    reads++;
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/paired-reads');
    for await (const _chunk of req) { /* consume the complete request */ }
    if (withdraw) writeFileSync(join(directory, 'withdrawn'), '');
    if (expireCertificate) writeFileSync(join(directory, 'certificate-expired'), '');
    res.writeHead(200, { 'Content-Length': 2, Connection: 'close' });
    res.end('{}');
  };
  const probe = async (port, mode = 'normal', expected = 'host', hostname = 'fixture.local') => {
    const result = await promisify(execFile)(executable, [directory, String(port), hostname, expected, mode], { timeout: 10000 });
    return result.stdout.trim();
  };

  let port = await serve(https({ ...settings('host'), requestCert: false }, handler));
  assert.equal(await probe(port), 'LAN_DENIED');
  assert.equal(reads, 0);
  await close();
  port = await serve(https({ ...settings('host'), requestCert: true, rejectUnauthorized: true }, handler));
  assert.equal(await probe(port, 'wrong-client'), 'LAN_DENIED');
  assert.equal(await probe(port, 'expired'), 'LAN_DENIED');
  assert.equal(await probe(port, 'normal', 'host', 'different.local'), 'LAN_DENIED');
  assert.equal(reads, 0);
  assert.equal(await probe(port), '200 {}');
  assert.equal(await probe(port, 'locked'), 'LAN_UNREACHABLE', 'a key that cannot sign is not a refusal');
  assert.equal(await probe(port, 'locked', 'rotated'), 'LAN_DENIED', 'a wrong server stays refused while locked');
  assert.equal(reads, 1);
  listener.setSecureContext(settings('rotated'));
  assert.equal(await probe(port), 'LAN_DENIED');
  assert.equal(await probe(port, 'normal', 'rotated'), '200 {}');
  assert.equal(reads, 2);
  expireCertificate = true;
  assert.equal(await probe(port, 'normal', 'rotated'), 'LAN_DENIED');
  assert.equal(reads, 3, 'certificate expiry occurred during a read');
  rmSync(join(directory, 'certificate-expired'));
  expireCertificate = false;
  withdraw = true;
  assert.equal(await probe(port, 'normal', 'rotated'), 'LAN_DENIED');
  rmSync(join(directory, 'withdrawn'));
  await close();
  assert.equal(await probe(port), 'LAN_UNREACHABLE');

  let accepted = 0;
  port = await serve(tcp(socket => { accepted++; socket.resume(); }));
  const started = Date.now();
  assert.equal(await probe(port), 'LAN_FAILED');
  assert.ok(Date.now() - started >= 5000, 'TCP budget must not end an established connection with stalled TLS');
  const cancelling = Date.now();
  assert.equal(await probe(port, 'cancel'), 'LAN_FAILED');
  assert.ok(Date.now() - cancelling < 5000, 'cancellation must stop the stalled connection before the TLS watchdog');
  assert.equal(accepted, 2);
  console.log('Apple enrollment checks and Network.framework loopback passed: certificate validity during lookup and reply, legacy date extraction, mutual TLS, denial, cancellation, rotation and withdrawal.');
} finally {
  if (listener) await close();
  rmSync(directory, { recursive: true, force: true });
}
