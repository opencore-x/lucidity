import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from 'node:crypto';

const audience = 'lucidity-sync';
const tokenLifetimeSeconds = 300;

export function powerSyncConfig() {
  const endpoint = process.env.POWERSYNC_URL;
  const pem = process.env.POWERSYNC_PRIVATE_KEY;
  if (!endpoint || !pem) return null;
  const url = new URL(endpoint);
  const developmentHttp =
    process.env.NODE_ENV !== 'production' && url.protocol === 'http:';
  if (url.protocol !== 'https:' && !developmentHttp) {
    throw new Error('PowerSync requires HTTPS outside local development.');
  }
  if (url.username || url.password || url.search || url.hash)
    throw new Error('Invalid PowerSync endpoint.');
  const key = createPrivateKey(pem.replaceAll('\\n', '\n'));
  if (
    key.asymmetricKeyType !== 'rsa' ||
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
  ) {
    throw new Error(
      'PowerSync requires an RSA signing key of at least 2048 bits.',
    );
  }
  const publicKey = createPublicKey(key);
  const kid = createHash('sha256')
    .update(publicKey.export({ format: 'der', type: 'spki' }))
    .digest('base64url');
  return {
    endpoint: url.href.replace(/\/$/, ''),
    key,
    jwk: {
      ...publicKey.export({ format: 'jwk' }),
      kid,
      alg: 'RS256',
      use: 'sig',
    },
  };
}

export function issuePowerSyncCredentials(
  config: NonNullable<ReturnType<typeof powerSyncConfig>>,
  userId: string,
  now = Date.now(),
) {
  const issuedAt = Math.floor(now / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: config.jwk.kid }),
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      aud: audience,
      iat: issuedAt,
      exp: issuedAt + tokenLifetimeSeconds,
    }),
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(unsigned),
    config.key,
  ).toString('base64url');
  return {
    userId,
    endpoint: config.endpoint,
    token: `${unsigned}.${signature}`,
    expiresAt: new Date((issuedAt + tokenLifetimeSeconds) * 1000).toISOString(),
  };
}
