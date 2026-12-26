import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

export function pairedLanTestCertificates(t: TestContext, hostname: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'lucidity-paired-lan-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd, stdio: 'pipe' });
  const read = (filename: string) => readFileSync(join(cwd, filename));
  const newKey = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-pkeyopt', 'ec_param_enc:named_curve', '-nodes'];
  function ca(name: string) {
    writeFileSync(join(cwd, 'ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=ca\n[dn]\n' +
      '[ca]\nbasicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
    openssl('req', '-x509', '-sha256', ...newKey, '-days', '2',
      '-config', 'ca.cnf', '-subj', `/CN=${name}`, '-keyout', `${name}.key`, '-out', `${name}.pem`);
  }
  function issue(name: string, purpose: 'serverAuth' | 'clientAuth', issuer = 'paired-ca') {
    openssl('req', '-new', ...newKey,
      '-subj', `/CN=${purpose === 'serverAuth' ? hostname : name}`, '-keyout', `${name}.key`, '-out', `${name}.csr`);
    writeFileSync(join(cwd, 'extensions'), `basicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=${purpose}\n` +
      (purpose === 'serverAuth' ? `subjectAltName=DNS:${hostname}\n` : ''));
    openssl('x509', '-req', '-sha256', '-in', `${name}.csr`, '-CA', `${issuer}.pem`, '-CAkey', `${issuer}.key`,
      '-CAcreateserial', '-days', '2', '-extfile', 'extensions', '-out', `${name}.pem`);
    const cert = read(`${name}.pem`);
    return { key: read(`${name}.key`), cert, fingerprint: new X509Certificate(cert).fingerprint256 };
  }
  ca('paired-ca');
  ca('other-ca');
  return { ca: read('paired-ca.pem'), server: issue('host', 'serverAuth'), wrongServer: issue('wrong-host', 'serverAuth'),
    client: issue('client', 'clientAuth'), unknownClient: issue('unknown-client', 'clientAuth'),
    untrustedClient: issue('untrusted-client', 'clientAuth', 'other-ca') };
}
