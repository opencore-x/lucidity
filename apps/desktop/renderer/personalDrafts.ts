import { useRef, useState } from 'react';

// Failed writes remain retryable even after a detail panel unmounts.
const pending = new Map<string, string>();
export function savedDrafts(prefix: string): { key: string; value: unknown }[] {
  const result = new Map<string, string>();
  try { for (let n = 0; n < localStorage.length; n++) { const key = localStorage.key(n)!; if (key.startsWith(`personal-draft:${prefix}`)) result.set(key, localStorage.getItem(key)!); } } catch { /* in-memory drafts remain available */ }
  for (const [key, value] of pending) if (key.startsWith(`personal-draft:${prefix}`)) result.set(key, value);
  return [...result].flatMap(([key, text]) => { try { return [{ key: key.slice(`personal-draft:${prefix}`.length), value: JSON.parse(text) }]; } catch { return []; } });
}
export function flushPersonalDrafts() {
  for (const [key, value] of pending) { localStorage.setItem(key, value); pending.delete(key); }
}
export function useDraft<T>(key: string, initial: T, parse: (value: unknown) => T) {
  const storageKey = `personal-draft:${key}`;
  const [value, setValue] = useState<T>(() => {
    try { const saved = pending.get(storageKey) ?? localStorage.getItem(storageKey); return saved === null ? initial : parse(JSON.parse(saved)); }
    catch { return initial; }
  });
  const current = useRef(value); current.current = value;
  const [error, setError] = useState('');
  const update = (next: T | ((previous: T) => T)) => {
    const resolved = typeof next === 'function' ? (next as (previous: T) => T)(current.current) : next;
    current.current = resolved; setValue(resolved);
    const serialized = JSON.stringify(resolved); pending.set(storageKey, serialized);
    try { localStorage.setItem(storageKey, serialized); pending.delete(storageKey); setError(''); }
    catch { setError('Draft is only in memory. Save it or free space before closing.'); }
  };
  const clear = (next: T) => {
    update(next);
    try { localStorage.removeItem(storageKey); pending.delete(storageKey); } catch { /* the saved clean value remains recoverable */ }
  };
  return [value, update, error, clear] as const;
}
