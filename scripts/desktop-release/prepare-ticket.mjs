import { pathToFileURL } from 'node:url';

const maxInputBytes = 16 * 1024;
const maxLifetime = 600;

export function prepareTicket({ response, expectedUserId, expiresInSeconds }, now = Date.now() / 1000) {
  if (typeof expectedUserId !== 'string' || !/^user_[A-Za-z0-9]+$/.test(expectedUserId) ||
      response?.userId !== expectedUserId)
    throw Error('Ticket response does not match the expected Clerk user');
  const { token, createdAt } = response;
  if (typeof token !== 'string' || token.length > maxInputBytes || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    throw Error('Expected the token from the Clerk Backend SDK response');
  if (!Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > maxLifetime)
    throw Error('Use the actual requested lifetime in seconds, at most 600');
  if (!Number.isSafeInteger(createdAt) || createdAt <= 0)
    throw Error('Expected the SDK creation timestamp');
  const issued = [createdAt, createdAt / 1000].filter(time => time <= now && time > now - expiresInSeconds);
  if (issued.length !== 1) throw Error('Ticket is expired, future-dated or has an ambiguous creation timestamp');

  const issuedAt = Math.floor(issued[0]);
  let expiresAt = issuedAt + expiresInSeconds;
  // A JWT expiry can shorten the SDK lifetime. Clerk authenticates the token on redemption.
  const claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(token.split('.')[1], 'base64url')));
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw Error('Invalid ticket payload');
  if (Object.hasOwn(claims, 'exp')) {
    if (!Number.isSafeInteger(claims.exp) || claims.exp > Math.ceil(issued[0] + expiresInSeconds))
      throw Error('Ticket expiry contradicts the requested lifetime');
    expiresAt = Math.min(expiresAt, claims.exp);
  }
  if (expiresAt <= now) throw Error('Ticket expired before approval');
  return { ticket: token, userId: expectedUserId, issuedAt, expiresAt };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length !== 2 || process.stdin.isTTY || process.stdout.isTTY)
      throw Error('Use piped stdin and stdout');
    let bytes = 0;
    const chunks = [];
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > maxInputBytes) throw Error('Ticket input is too large');
      chunks.push(chunk);
    }
    const input = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    process.stdout.write(JSON.stringify(prepareTicket(JSON.parse(input))) + '\n');
  } catch {
    console.error('Ticket preparation failed. Check the SDK response, expected user, timestamp and requested lifetime.');
    process.exitCode = 1;
  }
}
