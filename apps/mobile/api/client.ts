import { Platform } from 'react-native';
import { API_URL } from '@/stores/envStore';

// Fixed by the build — there is no runtime environment switch any more, so this no
// longer has to be re-resolved per request.
const getApiUrl = () => {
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

  return fetch(`${getApiUrl()}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...options.headers,
    },
  });
}

export async function apiClient<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const response = await apiFetch(endpoint, options);

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `API Error: ${response.status}`);
  }

  // Handle 204 No Content
  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}
