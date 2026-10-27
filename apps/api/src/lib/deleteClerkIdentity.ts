import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  sign,
} from 'node:crypto';
import { z } from 'zod';

export type IdentityCleanup = {
  prepared: true;
  clientId?: string;
  tokens: string[];
};
export type CleanupCheckpoint = {
  state?: IdentityCleanup;
  save(state: IdentityCleanup): Promise<void>;
};

const failure = () => new Error('Identity cleanup unavailable; retry required');
function encryptionKey() {
  const encoded = process.env.APPLE_TOKEN_ENCRYPTION_KEY;
  const key = Buffer.from(encoded ?? '', 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded) throw failure();
  return key;
}

function seal(token: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([
    cipher.update(token, 'utf8'),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), ciphertext]
    .map((v) => v.toString('base64url'))
    .join('.');
}

function open(token: string, context: string) {
  const [iv, tag, ciphertext, extra] = token.split('.');
  if (!iv || !tag || !ciphertext || extra) throw failure();
  const cipher = createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    Buffer.from(iv, 'base64url'),
  );
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    cipher.update(Buffer.from(ciphertext, 'base64url')),
    cipher.final(),
  ]).toString('utf8');
}

function appleConfig(legacy: boolean) {
  const prefix = legacy ? 'APPLE_LEGACY_' : 'APPLE_';
  const clientId = process.env[`${prefix}CLIENT_ID`];
  const teamId = process.env[`${prefix}TEAM_ID`];
  const keyId = process.env[`${prefix}KEY_ID`];
  const privateKey = process.env[`${prefix}PRIVATE_KEY`]?.replaceAll(
    '\\n',
    '\n',
  );
  if (!clientId || !teamId || !keyId || !privateKey) throw failure();
  return { clientId, teamId, keyId, privateKey };
}

function clientSecret(config: ReturnType<typeof appleConfig>) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'ES256', kid: config.keyId })}.${encode({
    iss: config.teamId,
    iat: now,
    exp: now + 300,
    aud: 'https://appleid.apple.com',
    sub: config.clientId,
  })}`;
  return `${unsigned}.${sign('sha256', Buffer.from(unsigned), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')}`;
}

// Current mobile Apple sign-in uses Clerk's browser SSO flow and its Services ID.
// Persist sealed access tokens before revocation: a crash or lost response can
// retry Apple's idempotent endpoint without asking Clerk to refresh a revoked grant.
export async function deleteClerkIdentity(
  id: string,
  legacy: boolean,
  checkpoint: CleanupCheckpoint,
) {
  const key =
    process.env[legacy ? 'CLERK_LEGACY_SECRET_KEY' : 'CLERK_SECRET_KEY'];
  if (!key) throw failure();
  const url = `https://api.clerk.com/v1/users/${encodeURIComponent(id)}`;
  const headers = { Authorization: `Bearer ${key}` };
  const context = `apple-deletion:${legacy}:${id}`;
  let state = checkpoint.state;
  if (!state) {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return;
    if (!response.ok) throw failure();
    const user = z
      .object({
        external_accounts: z.array(z.object({ provider: z.string() })),
      })
      .parse(await response.json());
    state = { prepared: true, tokens: [] };
    if (
      user.external_accounts.some(
        (a) => a.provider === 'oauth_apple' || a.provider === 'apple',
      )
    ) {
      const config = appleConfig(legacy);
      // Check both secrets before requesting a provider token.
      clientSecret(config);
      encryptionKey();
      const response = await fetch(`${url}/oauth_access_tokens/oauth_apple`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw failure();
      const tokens = z
        .array(z.object({ token: z.string().min(1) }))
        .min(1)
        .parse(await response.json());
      state = {
        prepared: true,
        clientId: config.clientId,
        tokens: tokens.map((t) => seal(t.token, context)),
      };
    }
    await checkpoint.save(state);
  }
  if (state.tokens.length) {
    const config = appleConfig(legacy);
    if (config.clientId !== state.clientId) throw failure();
    while (state.tokens.length) {
      const response = await fetch('https://appleid.apple.com/auth/revoke', {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: clientSecret(config),
          token: open(state.tokens[0]!, context),
          token_type_hint: 'access_token',
        }),
      });
      if (!response.ok) throw failure();
      state = { ...state, tokens: state.tokens.slice(1) };
      await checkpoint.save(state);
    }
  }
  const response = await fetch(url, {
    method: 'DELETE',
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok && response.status !== 404) throw failure();
}
