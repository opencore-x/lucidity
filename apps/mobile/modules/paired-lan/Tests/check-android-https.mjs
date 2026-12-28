import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const directory = mkdtempSync(join(tmpdir(), 'paired-lan-https-fixture-'));
const java = command => process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', command) : command;
const run = (command, args) => execFileSync(command, args, { cwd: directory, stdio: 'pipe' });
const resolve = path => fileURLToPath(new URL(path, import.meta.url));
const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-pkeyopt', 'ec_param_enc:named_curve', '-nodes'];
let server;
try {
  writeFileSync(join(directory, 'ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\n' +
    '[ca]\nbasicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign,cRLSign\n');
  run('openssl', ['req', '-x509', '-sha256', '-days', '1', ...key, '-subj', '/CN=Fixture CA', '-config', 'ca.cnf',
    '-keyout', 'ca.key', '-out', 'ca.pem']);
  run('openssl', ['req', '-x509', '-sha256', '-days', '1', ...key, '-subj', '/CN=Other CA', '-config', 'ca.cnf',
    '-keyout', 'other-ca.key', '-out', 'other-ca.pem']);
  for (const [name, usage] of [
    ['host', 'serverAuth'], ['rotated', 'serverAuth'], ['phone', 'clientAuth'], ['other-phone', 'clientAuth'],
  ]) {
    run('openssl', ['req', '-new', ...key, '-subj', '/CN=fixture.local', '-keyout', name + '.key', '-out', name + '.csr']);
    writeFileSync(join(directory, 'extensions'), 'basicConstraints=critical,CA:false\nkeyUsage=digitalSignature\n' +
      `extendedKeyUsage=${usage}\nsubjectAltName=DNS:fixture.local\n`);
    run('openssl', ['x509', '-req', '-sha256', '-days', '1', '-in', name + '.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
      '-CAcreateserial', '-extfile', 'extensions', '-out', name + '.pem']);
    if (usage === 'clientAuth') {
      run('openssl', ['pkcs8', '-topk8', '-nocrypt', '-outform', 'DER', '-in', name + '.key', '-out', name + '.der']);
    }
  }
  run(java('javac'), ['-d', directory, resolve('AndroidHttpsFixture.java'),
    resolve('../android/src/main/java/my/lucidity/pairedlan/PairedLanEnrollmentChecks.java'),
    resolve('../android/src/main/java/my/lucidity/pairedlan/PairedLanEnrollmentLookup.java'),
    resolve('../android/src/main/java/my/lucidity/pairedlan/PairedLanHttps.java')]);
  run(java('java'), ['-cp', directory, 'my.lucidity.pairedlan.AndroidHttpsFixture', directory]);
  const read = name => readFileSync(join(directory, name));
  const options = name => ({ key: read(name + '.key'), cert: read(name + '.pem'), ca: read('ca.pem'), minVersion: 'TLSv1.3' });
  let reads = 0;
  let writes = 0;
  let withdrawOnReply = false;
  let expireCertificate = false;
  async function serve(requestCert) {
    const listener = createServer({ ...options('host'), requestCert, rejectUnauthorized: true }, async (req, res) => {
      assert.equal(req.method, 'POST');
      if (requestCert) assert.equal(req.socket.authorized, true);
      if (req.url === '/v1/paired-writes') {
        writes++;
        let length = 0;
        for await (const chunk of req) length += chunk.length;
        assert.ok(length > 16 * 1024);
      } else {
        assert.equal(req.url, '/v1/paired-reads');
        reads++;
        for await (const _chunk of req) { /* consume fixed-length probe */ }
      }
      if (withdrawOnReply) writeFileSync(join(directory, 'withdrawn'), '');
      if (expireCertificate) writeFileSync(join(directory, 'certificate-expired'), '');
      res.writeHead(200, { 'Content-Length': 2, Connection: 'close' });
      res.end('{}');
    });
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    return listener;
  }
  let port;
  const probe = async (expected, hostname = 'fixture.local', client = 'phone', kind = 'read') => {
    const { stdout } = await promisify(execFile)(java('java'),
      ['-cp', directory, 'my.lucidity.pairedlan.AndroidHttpsFixture', directory, expected, hostname, String(port), client, kind],
      { timeout: 10000 });
    return stdout.trim();
  };

  server = await serve(false);
  port = server.address().port;
  const missingIdentity = await probe('host');
  assert.equal(missingIdentity, 'LAN_DENIED', 'the peer must request the enrolled client certificate');
  assert.equal(reads, 0, 'a server that omits client authentication must receive zero HTTP requests');
  await new Promise(resolve => server.close(resolve));

  server = await serve(true);
  port = server.address().port;
  assert.equal(await probe('host', 'fixture.local', 'other-phone'), 'LAN_DENIED');
  assert.equal(reads, 0, 'a different client leaf under the same CA must send zero HTTP requests');
  assert.equal(await probe('host'), '200 {}');
  assert.equal(await probe('host', 'fixture.local', 'phone', 'write'), '200 {}');
  assert.equal(writes, 1);
  assert.equal(await probe('host', 'other.local'), 'LAN_DENIED');
  server.setSecureContext(options('rotated'));
  assert.equal(await probe('host'), 'LAN_DENIED');
  assert.equal(await probe('rotated'), '200 {}');
  assert.equal(reads, 2);
  expireCertificate = true;
  assert.equal(await probe('rotated'), 'LAN_DENIED');
  assert.equal(reads, 3, 'certificate expiry occurred during a read');
  rmSync(join(directory, 'certificate-expired'));
  expireCertificate = false;
  withdrawOnReply = true;
  assert.equal(await probe('rotated', 'fixture.local', 'phone', 'write'), '200 {}',
    'the delivery owner receives the authenticated write outcome after local withdrawal');
  rmSync(join(directory, 'withdrawn'));
  assert.equal(await probe('rotated'), 'LAN_DENIED');
  await new Promise(resolve => server.close(resolve));
  server = undefined;
  rmSync(join(directory, 'withdrawn'));
  assert.equal(await probe('rotated'), 'LAN_UNREACHABLE');
  console.log('Android JVM fixtures passed: enrollment validation and withdrawal, mutual TLS, certificate expiry, rotation, framing and TCP refusal.');
} finally {
  server?.closeAllConnections();
  server?.close();
  rmSync(directory, { recursive: true, force: true });
}
