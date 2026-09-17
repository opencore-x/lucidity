import { useApiNetworkStore } from '@/stores/apiNetworkStore';
import { Platform } from 'react-native';
import { API_URL } from '@/stores/envStore';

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

export type TokenGetter = () => Promise<string | null>;

let tokenGetter: TokenGetter | null = null;

export function setTokenGetter(getter: TokenGetter) {
  tokenGetter = getter;
}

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
  const token = tokenGetter ? await tokenGetter() : null;

  try {
    const response = await fetch(`${getApiUrl()}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...options.headers,
      },
    });
    useApiNetworkStore.setState({ status: 'online', checkedAt: Date.now() });
    return response;
  } catch (error) {
    if (!options.signal?.aborted)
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

export async function apiClient<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const response = await apiFetch(endpoint, options);

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(errorMessage(body, response.status));
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}
