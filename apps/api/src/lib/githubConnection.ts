import { randomUUID } from 'node:crypto';
import { and, eq, gt, githubConnections } from '@lucidity/db';
import {
  GITHUB_CONNECT_REDIRECT,
  type GitHubConnection,
} from '@lucidity/shared';
import { db } from './db.js';
import { badRequestError, isAppError } from './errors.js';
import { GitHubFetchError } from './githubContributions.js';
import {
  exchangeGitHubToken,
  githubOAuthConfig,
  githubTokenOwner,
  GitHubCredentialsSchema,
  hashGitHubState,
  newGitHubAuthorization,
  openGitHubSecret,
  requireGitHubOAuthConfig,
  sealGitHubSecret,
} from './githubOAuth.js';

const table = githubConnections;
const pendingCleared = {
  pendingStateHash: null,
  pendingVerifier: null,
  pendingExpiresAt: null,
};
const invalidAttempt = () =>
  badRequestError(
    'This GitHub connection attempt expired or was already used. Please try again.',
  );
type ConnectionRow = typeof table.$inferSelect;
const credentialContext = (userId: string, id: string) =>
  `github-token:${userId}:${id}`;

export async function storedGitHubConnection(userId: string) {
  // Existing Clerk connections keep working before the additive migration/config rollout.
  if (!githubOAuthConfig()) return null;
  const [row] = await db.select().from(table).where(eq(table.userId, userId));
  return row ?? null;
}

export function publicGitHubConnection(
  row: ConnectionRow,
): GitHubConnection | null {
  return row.connectionId && row.credentials && row.githubUserId
    ? { id: row.connectionId, login: row.login, source: 'github' }
    : null;
}

export async function startGitHubConnection(userId: string) {
  const { state, verifier, ...response } = newGitHubAuthorization();
  const pending = {
    pendingStateHash: hashGitHubState(state),
    pendingVerifier: sealGitHubSecret(verifier, `github-pkce:${userId}`),
    pendingExpiresAt: new Date(Date.now() + 10 * 60_000),
  };
  // One bounded pending attempt per user. Starting again invalidates older callbacks.
  await db
    .insert(table)
    .values({ userId, ...pending })
    .onConflictDoUpdate({ target: table.userId, set: pending });
  return response;
}

export async function completeGitHubConnection(
  userId: string,
  code: string,
  state: string,
) {
  requireGitHubOAuthConfig();
  const identity = and(
    eq(table.userId, userId),
    eq(table.pendingStateHash, hashGitHubState(state)),
  );
  // Atomic claim prevents replay across devices/processes. A different user cannot claim it.
  const [pending] = await db
    .update(table)
    .set({ pendingExpiresAt: new Date(0) })
    .where(and(identity, gt(table.pendingExpiresAt, new Date())))
    .returning({ verifier: table.pendingVerifier });
  if (!pending?.verifier) throw invalidAttempt();
  const verifier = openGitHubSecret(pending.verifier, `github-pkce:${userId}`);
  const credentials = await exchangeGitHubToken({
    code,
    redirect_uri: GITHUB_CONNECT_REDIRECT,
    code_verifier: verifier,
  });
  const owner = await githubTokenOwner(credentials.accessToken);
  const id = randomUUID();
  const [saved] = await db
    .update(table)
    .set({
      connectionId: id,
      githubUserId: owner.id,
      login: owner.login,
      credentials: sealGitHubSecret(
        JSON.stringify(credentials),
        credentialContext(userId, id),
      ),
      ...pendingCleared,
    })
    .where(identity)
    .returning();
  // A newer attempt or disconnect while GitHub was responding wins over this response.
  if (!saved) throw invalidAttempt();
  return publicGitHubConnection(saved)!;
}

export async function disconnectGitHubConnection(userId: string) {
  requireGitHubOAuthConfig();
  const disconnected = {
    connectionId: randomUUID(),
    githubUserId: null,
    login: null,
    credentials: null,
    ...pendingCleared,
  };
  // Retain a tombstone so disconnecting does not silently fall back to a Clerk sign-in token.
  await db
    .insert(table)
    .values({ userId, ...disconnected })
    .onConflictDoUpdate({ target: table.userId, set: disconnected });
}

/** Called only inside the contribution-cache lease, serializing refresh-token rotation. */
export async function connectedGitHubToken(
  row: ConnectionRow,
): Promise<string> {
  if (!row.connectionId || !row.credentials || !row.githubUserId)
    throw new GitHubFetchError(true);
  const context = credentialContext(row.userId, row.connectionId);
  let credentials;
  try {
    credentials = GitHubCredentialsSchema.parse(
      JSON.parse(openGitHubSecret(row.credentials, context)),
    );
  } catch {
    throw new GitHubFetchError(true);
  }
  if (!credentials.expiresAt || credentials.expiresAt > Date.now() + 60_000)
    return credentials.accessToken;
  if (
    !credentials.refreshToken ||
    (credentials.refreshExpiresAt && credentials.refreshExpiresAt <= Date.now())
  )
    throw new GitHubFetchError(true);
  try {
    const next = await exchangeGitHubToken({
      grant_type: 'refresh_token',
      refresh_token: credentials.refreshToken,
    });
    const owner = await githubTokenOwner(next.accessToken);
    if (owner.id !== row.githubUserId) throw new GitHubFetchError(true);
    const [saved] = await db
      .update(table)
      .set({
        credentials: sealGitHubSecret(JSON.stringify(next), context),
        login: owner.login,
      })
      .where(
        and(
          eq(table.userId, row.userId),
          eq(table.connectionId, row.connectionId),
          eq(table.credentials, row.credentials),
        ),
      )
      .returning({ userId: table.userId });
    if (!saved) throw new GitHubFetchError(true);
    return next.accessToken;
  } catch (error) {
    if (isAppError(error) && error.code === 'GITHUB_REAUTHORIZE')
      throw new GitHubFetchError(true);
    throw error;
  }
}
