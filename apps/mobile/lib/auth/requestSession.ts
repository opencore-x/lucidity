export type TokenGetter = (options?: { skipCache: boolean }) => Promise<string | null>;

type TokenLookup = {
  promise: Promise<string | null>;
  settled: boolean;
  invalidated: boolean;
};
type RequestSession = {
  getToken: TokenGetter;
  lookup?: TokenLookup;
  forceNextToken: boolean;
};
let currentSession: RequestSession | null = null;

export class AuthSessionChangedError extends Error {
  constructor() {
    super('Your sign-in changed. Please try again.');
    this.name = 'AuthSessionChangedError';
  }
}

/** The cleanup only releases its own session, never a newer sign-in. */
export function setTokenGetter(getToken: TokenGetter): () => void {
  const session: RequestSession = { getToken, forceNextToken: false };
  currentSession = session;
  return () => {
    if (currentSession === session) currentSession = null;
  };
}

const cancelled = () => Object.assign(new Error('Request cancelled.'), { name: 'AbortError' });

function assertNotAborted(signal: AbortSignal | null | undefined) {
  if (signal?.aborted) throw cancelled();
}

/** A timed-out SDK lookup may remain in its token cache until explicitly bypassed. */
function requestToken(session: RequestSession, signal?: AbortSignal | null) {
  assertNotAborted(signal);
  if (!session.lookup) {
    const force = session.forceNextToken;
    const lookup: TokenLookup = {
      settled: false,
      invalidated: false,
      promise: Promise.resolve().then(() => {
        assertCurrent(session);
        if (lookup.invalidated) throw cancelled();
        // Expo's session-JWT-cache fallback requires the default call to have no arguments.
        return force ? session.getToken({ skipCache: true }) : session.getToken();
      }),
    };
    session.lookup = lookup;
    const settle = (succeeded: boolean) => {
      lookup.settled = true;
      if (session.lookup !== lookup) return;
      session.lookup = undefined;
      if (succeeded) session.forceNextToken = false;
    };
    // Retain rejection handling even after every waiting request has been cancelled.
    void lookup.promise.then(() => settle(true), () => settle(false));
  }
  const lookup = session.lookup;
  if (!signal) return lookup.promise;
  return new Promise<string | null>((resolve, reject) => {
    const abort = () => {
      if (!lookup.settled && session.lookup === lookup) {
        lookup.invalidated = true;
        session.lookup = undefined;
        session.forceNextToken = true;
      }
      reject(cancelled());
    };
    signal.addEventListener('abort', abort, { once: true });
    void lookup.promise.then(
      (token) => { signal.removeEventListener('abort', abort); resolve(token); },
      (error) => { signal.removeEventListener('abort', abort); reject(error); },
    );
  });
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
    const token = await requestToken(session, options.signal);
    assertCurrent(session);
    assertNotAborted(options.signal);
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
    assertNotAborted(options.signal);
    return response;
  };
}
