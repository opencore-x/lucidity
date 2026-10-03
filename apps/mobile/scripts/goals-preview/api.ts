import { Platform } from 'react-native';
export const getApiUrl = () =>
  `http://${Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1'}:3127`;
export async function apiFetch(endpoint: string, options: RequestInit = {}) {
  const response = await fetch(getApiUrl() + endpoint, {
    ...options,
    headers: {
      Authorization: 'Bearer luc_harness_alice_000000',
      'Content-Type': 'application/json',
    },
  });
  return response;
}
export async function apiClient<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const response = await apiFetch(endpoint, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Preview API ${response.status}`);
  return body;
}
