import { create } from 'zustand';

/**
 * A search Fast AI was asked for, waiting for the Tasks screen to run it. The screen takes it, so
 * asking for the same words again is a new search even after the search bar has been cleared.
 */
export const useTaskSearchRequest = create<{ query: string | null }>()(() => ({ query: null }));

export const requestTaskSearch = (query: string) => useTaskSearchRequest.setState({ query });

export function takeTaskSearch(): string | null {
  const { query } = useTaskSearchRequest.getState();
  if (query !== null) useTaskSearchRequest.setState({ query: null });
  return query;
}
