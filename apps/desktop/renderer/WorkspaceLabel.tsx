import { useEffect, useRef, useState } from 'react';
import { GitBranch, House, TriangleAlert } from 'lucide-react';
import { ThinkingOrb } from './ThinkingOrb';
import { WorktreeTitle } from './WorktreeTitle';
import { observeVisibility } from './visibility';
import { useWorktreeActivity } from './WorktreeActivityPreferences';

/** Activity lasts for the whole running turn, including tool execution and gaps between events. */
export function WorkspaceLabel({ name, isolated, branch, working, failed, readyForReview }: {
  name: string; isolated: boolean; branch?: string; working: boolean; failed?: boolean; readyForReview?: boolean;
}) {
  const { style } = useWorktreeActivity();
  const root = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => working && style === 'shimmer' && root.current
    ? observeVisibility(root.current, setVisible) : undefined, [working, style]);
  return <span ref={root} className={`workspace-label${working && style === 'shimmer' ? ' workspace-label-shimmer' : ''}`}
    style={{ animationPlayState: visible ? 'running' : 'paused' }} aria-hidden="true">
    <span className={`workspace-icon${readyForReview ? ' workspace-icon-ready' : ''}`}>
      {failed ? <TriangleAlert size={14} className="workspace-turn-warning" />
        : working && style === 'orb' ? <ThinkingOrb state="working" /> : isolated ? <GitBranch size={14} /> : <House size={14} />}
    </span>
    {isolated ? <WorktreeTitle name={name} /> : <span className="worktree-title main-worktree-label">
      <span className="worktree-descriptive-name">Main</span>
      {branch && <><span className="main-branch-separator">·</span><span className="main-branch"><GitBranch size={13} /><span>{branch}</span></span></>}
    </span>}
  </span>;
}
