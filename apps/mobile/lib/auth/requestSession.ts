export type TokenGetter = () => Promise<string | null>;

type RequestSession = { getToken: TokenGetter };
let currentSession: RequestSession | null = null;

export class AuthSessionChangedError extends Error {
  constructor() {
    super('Your sign-in changed. Please try again.');
    this.name = 'AuthSessionChangedError';
  }
}

/** The cleanup only releases its own session, never a newer sign-in. */
export function setTokenGetter(getToken: TokenGetter): () => void {
  const session = { getToken };
  currentSession = session;
  return () => {
    if (currentSession === session) currentSession = null;
  };
}

function assertCurrent(
  session: RequestSession | null,
): asserts session is RequestSession {
  if (!session || currentSession !== session) {
    throw new AuthSessionChangedError();
  }
}

/** Keep a request and its response bound to the session that started it. */
export async function sessionFetch(
  url: string,
  options: RequestInit = {},
): Promise<Response> {
  return captureSessionFetch()(url, options);
}

/** A durable sender keeps the account that opened it, even between separate uploads. */
export function captureSessionFetch() {
  const session = currentSession;
  assertCurrent(session);
  return async (url: string, options: RequestInit = {}): Promise<Response> => {
    assertCurrent(session);
    const token = await session.getToken();
    assertCurrent(session);
    const headers = new Headers(options.headers);
    headers.set('Content-Type', 'application/json');
    if (token) headers.set('Authorization', `Bearer ${token}`);
    else headers.delete('Authorization');
    const response = await fetch(url, {
      ...options,
      headers,
      cache: 'no-store',
    });
    assertCurrent(session);
    return response;
  };
}
