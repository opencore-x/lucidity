import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { GITHUB_CONNECT_REDIRECT } from '@lucidity/shared';
import { z } from 'zod';
import { createError } from './errors.js';

const unavailable = () =>
  createError(
    'GITHUB_NOT_CONFIGURED',
    'GitHub connection is not available yet.',
    503,
  );
export const oauthFailure = () =>
  createError(
    'GITHUB_CONNECT_FAILED',
    'Could not connect GitHub. Please try again.',
    502,
  );

export function githubOAuthConfig() {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  const encodedKey = process.env.GITHUB_TOKEN_ENCRYPTION_KEY;
  const key = Buffer.from(encodedKey ?? '', 'base64');
  if (
    !clientId ||
    !clientSecret ||
    key.length !== 32 ||
    key.toString('base64') !== encodedKey
  )
    return null;
  return { clientId, clientSecret, key };
}

export function requireGitHubOAuthConfig() {
  const config = githubOAuthConfig();
  if (!config) throw unavailable();
  return config;
}

/** The context binds ciphertext to its Lucidity owner and its purpose. */
export function sealGitHubSecret(value: string, context: string): string {
  const { key } = requireGitHubOAuthConfig();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    data.toString('base64url'),
  ].join('.');
}

export function openGitHubSecret(value: string, context: string): string {
  const { key } = requireGitHubOAuthConfig();
  const [version, iv, tag, data, extra] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !data || extra) throw oauthFailure();
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export const hashGitHubState = (state: string) =>
  createHash('sha256').update(state).digest('hex');

export function newGitHubAuthorization() {
  const { clientId } = requireGitHubOAuthConfig();
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL('https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: GITHUB_CONNECT_REDIRECT,
    scope: 'read:user',
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return {
    state,
    verifier,
    authorizationUrl: url.toString(),
    redirectUrl: GITHUB_CONNECT_REDIRECT,
  };
}

const TokenResponse = z.object({
  access_token: z.string().min(1),
  token_type: z.literal('bearer'),
  expires_in: z.number().int().positive().optional(),
  refresh_token: z.string().min(1).optional(),
  refresh_token_expires_in: z.number().int().positive().optional(),
});
export const GitHubCredentialsSchema = z.object({
  accessToken: z.string().min(1),
  expiresAt: z.number().nullable(),
  refreshToken: z.string().nullable(),
  refreshExpiresAt: z.number().nullable(),
});
export type GitHubCredentials = z.infer<typeof GitHubCredentialsSchema>;

/** Never propagate provider bodies, tokens, or client secrets into errors/logs. */
export async function exchangeGitHubToken(
  parameters: Record<string, string>,
): Promise<GitHubCredentials> {
  const config = requireGitHubOAuthConfig();
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...parameters,
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw oauthFailure();
  });
  const body: unknown = await response.json().catch(() => null);
  if (
    response.ok &&
    body &&
    typeof body === 'object' &&
    'error' in body &&
    (body.error === 'bad_refresh_token' ||
      body.error === 'bad_verification_code')
  ) {
    throw createError(
      'GITHUB_REAUTHORIZE',
      'Connect GitHub again to continue.',
      400,
    );
  }
  const parsed = TokenResponse.safeParse(body);
  if (!response.ok || !parsed.success) throw oauthFailure();
  const token = parsed.data;
  const now = Date.now();
  return {
    accessToken: token.access_token,
    expiresAt: token.expires_in ? now + token.expires_in * 1000 : null,
    refreshToken: token.refresh_token ?? null,
    refreshExpiresAt: token.refresh_token_expires_in
      ? now + token.refresh_token_expires_in * 1000
      : null,
  };
}

export async function githubTokenOwner(accessToken: string) {
  const response = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Lucidity',
    },
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw oauthFailure();
  });
  const parsed = z
    .object({
      id: z.number().int().positive(),
      login: z.string().min(1).max(39),
    })
    .safeParse(await response.json().catch(() => null));
  if (!response.ok || !parsed.success) throw oauthFailure();
  return { id: String(parsed.data.id), login: parsed.data.login };
}
