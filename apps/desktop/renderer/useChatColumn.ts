import { useCallback, useState } from 'react';
import { chatColumnKey, readChatColumn } from '../src/chatColumn';

export function useChatColumn() {
  const [width, setWidth] = useState(() => readChatColumn(localStorage));
  const update = useCallback((next?: number) => {
    setWidth(next);
    try { if (next === undefined) localStorage.removeItem(chatColumnKey); else localStorage.setItem(chatColumnKey, String(next)); }
    catch { /* Keep the session choice. */ }
  }, []);
  return [width, update] as const;
}
