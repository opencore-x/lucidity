import { GITHUB_CONNECT_REDIRECT, GitHubConnectCompleteSchema } from '@lucidity/shared';

const friendlyErrors = new Set([
  'GitHub connection is not available yet.',
  'Could not connect GitHub. Please try again.',
  'Connect GitHub again to continue.',
  'This GitHub connection attempt expired or was already used. Please try again.',
  'Invalid GitHub callback. Please try again.',
  'GitHub access was not granted. Please try again and allow access.',
]);

export function githubConnectionErrorMessage(error: unknown): string {
  return error instanceof Error && friendlyErrors.has(error.message)
    ? error.message
    : 'Could not connect GitHub. Please try again.';
}

export function parseGitHubCallback(callbackUrl: string) {
  let url: URL;
  try {
    url = new URL(callbackUrl);
  } catch {
    throw new Error('Invalid GitHub callback. Please try again.');
  }
  if (`${url.protocol}//${url.host}${url.pathname}` !== GITHUB_CONNECT_REDIRECT || url.hash)
    throw new Error('Invalid GitHub callback. Please try again.');
  if (url.searchParams.get('error') === 'access_denied')
    throw new Error('GitHub access was not granted. Please try again and allow access.');
  const result = GitHubConnectCompleteSchema.safeParse({
    code: url.searchParams.get('code'),
    state: url.searchParams.get('state'),
  });
  if (
    !result.success ||
    url.searchParams.has('error') ||
    url.searchParams.getAll('code').length !== 1 ||
    url.searchParams.getAll('state').length !== 1
  )
    throw new Error('Invalid GitHub callback. Please try again.');
  return result.data;
}

/** The auth browser and Expo Router can both receive the same return link. */
export function createGitHubCallbackCompleter<T>(
  complete: (data: { code: string; state: string }) => Promise<T>
) {
  const attempts = new Map<string, Promise<T>>();
  return (userScope: string, url: string): Promise<T> => {
    const data = parseGitHubCallback(url);
    const key = `${userScope}:${data.state}`;
    const existing = attempts.get(key);
    if (existing) return existing;
    const result = complete(data);
    attempts.set(key, result);
    if (attempts.size > 32) attempts.delete(attempts.keys().next().value!);
    return result;
  };
}

export const githubConnectionKey = (apiUrl: string, userId: string | null | undefined) =>
  ['githubConnection', apiUrl, userId] as const;
export const githubContributionScope = (
  apiUrl: string,
  userId: string | null | undefined,
  connectionId: string | null | undefined
) => (userId && connectionId ? `${apiUrl}:${userId}:${connectionId}` : null);
