import { memo, useEffect, useRef, useState } from 'react';
import { GitBranch, House, TriangleAlert, Workflow } from 'lucide-react';
import { ThinkingOrb } from './ThinkingOrb';
import { WorktreeTitle } from './WorktreeTitle';
import { observeVisibility } from './visibility';
import { useWorktreeActivity } from './WorktreeActivityPreferences';

/** Activity lasts for the whole running turn, including tool execution and gaps between events. */
export const WorkspaceLabel = memo(function WorkspaceLabel({ name, isolated, branch, working, failed, readyForReview, orchestrator }: {
  name: string; isolated: boolean; branch?: string; working: boolean; failed?: boolean; readyForReview?: boolean; orchestrator?: boolean;
}) {
  const { style } = useWorktreeActivity();
  const root = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => working && style === 'shimmer' && root.current
    ? observeVisibility(root.current, setVisible) : undefined, [working, style]);
  const glyph = orchestrator && <Workflow className="workspace-orchestrator-icon" size={13} />;
  const title = <WorktreeTitle name={name} />;
  return <span ref={root} className={`workspace-label${working && style === 'shimmer' ? ' workspace-label-shimmer' : ''}`}
    style={{ animationPlayState: visible ? 'running' : 'paused' }} aria-hidden="true">
    <span className={`workspace-icon${readyForReview ? ' workspace-icon-ready' : ''}`}>
      {failed ? <TriangleAlert size={14} className="workspace-turn-warning" />
        : working && style === 'orb' ? <ThinkingOrb state="working" /> : isolated ? <GitBranch size={14} /> : <House size={14} />}
    </span>
    {isolated ? (orchestrator ? <span className="workspace-orchestrator-title">{title}{glyph}</span> : title) : <span className="worktree-title main-worktree-label">
      <span className="worktree-descriptive-name">Main</span>
      {glyph}
      {branch && <><span className="main-branch-separator">·</span><span className="main-branch"><GitBranch size={13} /><span>{branch}</span></span></>}
    </span>}
  </span>;
});
