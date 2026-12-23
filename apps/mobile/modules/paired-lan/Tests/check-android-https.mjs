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
  for (const [name, usage] of [['host', 'serverAuth'], ['rotated', 'serverAuth'], ['phone', 'clientAuth']]) {
    run('openssl', ['req', '-new', ...key, '-subj', '/CN=fixture.local', '-keyout', name + '.key', '-out', name + '.csr']);
    writeFileSync(join(directory, 'extensions'), 'basicConstraints=critical,CA:false\nkeyUsage=digitalSignature\n' +
      `extendedKeyUsage=${usage}\nsubjectAltName=DNS:fixture.local\n`);
    run('openssl', ['x509', '-req', '-sha256', '-days', '1', '-in', name + '.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key',
      '-CAcreateserial', '-extfile', 'extensions', '-out', name + '.pem']);
  }
  run('openssl', ['pkcs8', '-topk8', '-nocrypt', '-outform', 'DER', '-in', 'phone.key', '-out', 'phone.der']);
  run(java('javac'), ['-d', directory, resolve('AndroidHttpsFixture.java'),
    resolve('../android/src/main/java/my/lucidity/pairedlan/PairedLanHttps.java')]);
  const read = name => readFileSync(join(directory, name));
  const options = name => ({ key: read(name + '.key'), cert: read(name + '.pem'), ca: read('ca.pem'), minVersion: 'TLSv1.3' });
  let reads = 0;
  let withdrawOnReply = false;
  server = createServer({ ...options('host'), requestCert: true, rejectUnauthorized: true }, async (req, res) => {
    reads++;
    assert.equal(req.method, 'POST');
    assert.equal(req.url, '/v1/paired-reads');
    assert.equal(req.socket.authorized, true);
    for await (const _chunk of req) { /* consume fixed-length probe */ }
    if (withdrawOnReply) writeFileSync(join(directory, 'withdrawn'), '');
    res.writeHead(200, { 'Content-Length': 2, Connection: 'close' });
    res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const probe = async (expected, hostname = 'fixture.local') => {
    const { stdout } = await promisify(execFile)(java('java'),
      ['-cp', directory, 'my.lucidity.pairedlan.AndroidHttpsFixture', directory, expected, hostname, String(port)],
      { timeout: 10000 });
    return stdout.trim();
  };
  assert.equal(await probe('host'), '200 {}');
  assert.equal(await probe('host', 'other.local'), 'LAN_DENIED');
  server.setSecureContext(options('rotated'));
  assert.equal(await probe('host'), 'LAN_DENIED');
  assert.equal(await probe('rotated'), '200 {}');
  assert.equal(reads, 2);
  withdrawOnReply = true;
  assert.equal(await probe('rotated'), 'LAN_DENIED');
  await new Promise(resolve => server.close(resolve));
  server = undefined;
  rmSync(join(directory, 'withdrawn'));
  assert.equal(await probe('rotated'), 'LAN_UNREACHABLE');
  console.log('Android HTTPS source fixture passed: scope, TLS, peer rotation, late revocation, framing and TCP refusal.');
} finally {
  server?.closeAllConnections();
  server?.close();
  rmSync(directory, { recursive: true, force: true });
}
