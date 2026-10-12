import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { Platform } from 'react-native';
import { API_URL } from '@/stores/envStore';
import { AuthSessionChangedError, sessionFetch } from '@/lib/auth/requestSession';

export { setTokenGetter, type TokenGetter } from '@/lib/auth/requestSession';

// Fixed by the build — there is no runtime environment switch any more, so this no
// longer has to be re-resolved per request.
export const getApiUrl = () => {
  const baseUrl = API_URL;
  // Android emulator uses 10.0.2.2 to access host machine's localhost
  if (Platform.OS === 'android' && baseUrl.includes('localhost')) {
    return baseUrl.replace('localhost', '10.0.2.2');
  }
  return baseUrl;
};

/**
 * The authenticated request, handing back the raw `Response`.
 *
 * `apiClient` collapses every failure into an `Error` with a message string, which is the
 * right shape for React Query — a hook only needs something to show. A retry queue needs
 * more: whether a failure is worth retrying is entirely a question of the status code, and
 * "the payload is malformed" and "the server is having a bad minute" must not be treated
 * alike. Parsing that back out of `API Error: 429` would be a string-matching contract
 * nobody would maintain.
 */
export async function apiFetch(endpoint: string, options: RequestInit = {}): Promise<Response> {
  try {
    const response = await sessionFetch(`${getApiUrl()}${endpoint}`, options);
    useApiNetworkStore.setState({ status: 'online', checkedAt: Date.now() });
    return response;
  } catch (error) {
    if (!(error instanceof AuthSessionChangedError) && !options.signal?.aborted)
      useApiNetworkStore.setState({ status: 'offline', checkedAt: Date.now() });
    throw error;
  }
}

/**
 * Pull something a person can read out of a failed response.
 *
 * The API answers `{ error, code }` — the message is under `error`, not
 * `message`, and reading the wrong key is why every failure in the app showed
 * "API Error: 403" while the server was busy saying "Make someone else an owner
 * first". A generic status code is the least useful thing we could show, given
 * the useful thing arrived in the same payload.
 *
 * Validation failures are the exception: those put a Zod flatten object under
 * `error` rather than a string, so the first field error is the readable part.
 */
function errorMessage(body: unknown, status: number): string {
  const b = body as { error?: unknown; message?: unknown } | null;

  if (typeof b?.error === 'string') return b.error;
  if (typeof b?.message === 'string') return b.message;

  const flat = b?.error as
    | { formErrors?: string[]; fieldErrors?: Record<string, string[]> }
    | undefined;
  const fromForm = flat?.formErrors?.find(Boolean);
  if (fromForm) return fromForm;
  const fromField = Object.values(flat?.fieldErrors ?? {})
    .flat()
    .find(Boolean);
  if (fromField) return fromField;

  return `API Error: ${status}`;
}

/** A failed response, keeping the server's machine-readable `code` beside the message. */
export class ApiError extends Error {
  readonly code?: string;
  constructor(message: string, readonly status: number, code?: unknown) {
    super(message);
    this.name = 'ApiError';
    if (typeof code === 'string') this.code = code;
  }
}

export async function apiClient<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const response = await apiFetch(endpoint, options);

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(errorMessage(body, response.status), response.status, (body as { code?: unknown } | null)?.code);
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}
