import * as React from 'react';

import { useWorktrees } from '@/hooks/useWorktrees';

type Worktrees = ReturnType<typeof useWorktrees>;

const WorktreesContext = React.createContext<Worktrees | null>(null);

/** Persistent worktree state outlives the selected conversation. */
export function WorktreesProvider({ children }: { children: React.ReactNode }) {
  const worktrees = useWorktrees();
  return <WorktreesContext.Provider value={worktrees}>{children}</WorktreesContext.Provider>;
}

export function useWorktreesState(): Worktrees {
  const v = React.useContext(WorktreesContext);
  if (!v) throw new Error('useWorktreesState must be used within a WorktreesProvider');
  return v;
}
