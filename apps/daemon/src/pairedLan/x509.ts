import { createPrivateKey, randomBytes, webcrypto } from 'node:crypto';
import * as x509 from '@peculiar/x509';

/** Certificate encoding only. Keys and signatures come from Node's own WebCrypto.
 * Stock macOS ships LibreSSL, which cannot certify a public key without a request
 * signed by its private half, and Node has no certificate builder. */
type Provider = Parameters<typeof x509.cryptoProvider.set>[0] & object;
type SigningKey = Parameters<typeof x509.X509CertificateGenerator.create>[0] extends infer P
  ? P extends { signingKey: infer K } ? K : never : never;
const provider = webcrypto as unknown as Provider;
const curve = { name: 'ECDSA', namedCurve: 'P-256' } as const;

export async function lanSigningKey(pem: string | Buffer): Promise<SigningKey> {
  const der = createPrivateKey(pem).export({ format: 'der', type: 'pkcs8' });
  return await webcrypto.subtle.importKey('pkcs8', der, curve, false, ['sign']) as unknown as SigningKey;
}

export async function signLanCertificate(options: {
  role: 'ca' | 'server' | 'client';
  subject: string;
  issuer: string;
  /** DER SubjectPublicKeyInfo. */
  publicKey: Buffer;
  signingKey: SigningKey;
  notBefore: Date;
  notAfter: Date;
  hostname?: string;
}) {
  const ca = options.role === 'ca';
  const extensions = [
    new x509.BasicConstraintsExtension(ca, ca ? 0 : undefined, true),
    new x509.KeyUsagesExtension(ca ? x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign
      : x509.KeyUsageFlags.digitalSignature, true),
    ...(ca ? [] : [new x509.ExtendedKeyUsageExtension([options.role === 'server'
      ? x509.ExtendedKeyUsage.serverAuth : x509.ExtendedKeyUsage.clientAuth])]),
    ...(options.hostname ? [new x509.SubjectAlternativeNameExtension([{ type: 'dns', value: options.hostname }])] : []),
  ];
  const certificate = await x509.X509CertificateGenerator.create({
    serialNumber: '01' + randomBytes(16).toString('hex'),
    subject: options.subject, issuer: options.issuer,
    notBefore: options.notBefore, notAfter: options.notAfter,
    publicKey: new x509.PublicKey(new Uint8Array(options.publicKey)),
    signingKey: options.signingKey,
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    extensions,
  }, provider);
  return certificate.toString('pem');
}

/** The issuer's subject exactly as the library parses it. */
export function lanSubject(certificate: Buffer) {
  return new x509.X509Certificate(new Uint8Array(certificate)).subject;
}
