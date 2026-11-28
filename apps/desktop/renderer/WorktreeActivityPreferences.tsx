import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

export type WorktreeActivityStyle = 'none' | 'orb' | 'shimmer';
const storageKey = 'lucidity.worktree-activity.v1';
const defaultStyle: WorktreeActivityStyle = 'shimmer';
const ActivityContext = createContext<{ style: WorktreeActivityStyle; setStyle: (style: WorktreeActivityStyle) => void }>({
  style: defaultStyle, setStyle: () => {},
});

export function WorktreeActivityProvider({ children }: { children: ReactNode }) {
  const [style, updateStyle] = useState<WorktreeActivityStyle>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved === 'none' || saved === 'orb' || saved === 'shimmer' ? saved : defaultStyle;
    } catch { return defaultStyle; }
  });
  const value = useMemo(() => ({ style, setStyle: (next: WorktreeActivityStyle) => {
    updateStyle(next);
    try { localStorage.setItem(storageKey, next); } catch { /* Keep the session choice. */ }
  } }), [style]);
  return <ActivityContext.Provider value={value}>{children}</ActivityContext.Provider>;
}

export const useWorktreeActivity = () => useContext(ActivityContext);
